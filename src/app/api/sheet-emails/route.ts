import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guard, type AuthUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { isOperationsAi } from "@/lib/infoRequests/rules";
import { addSummary, AGENT_DAILY_ADDS, agentAddAlert, MAX_AGENT_PASTE_CHARS, parseEmailBlock, type AgentAlert } from "@/lib/sheetEmails/rules";
import { addSheetEmails, confirmSheetEmail, removeSheetEmail, SheetEmailError, sheetEmailList } from "@/lib/sheetEmails/store";
import { prisma } from "@/lib/prisma";
import { pushToUsers } from "@/lib/push";
import { OWNER_EMAIL } from "@/lib/owner";

// The allocation email list (Ilies, 20 Nov 2026) - the addresses the board's "Open in email" puts in To, every day.
// Managers and Admins only, on every method: the coordinator, Viewers, the yard, accounts, timesheets, director
// logins and site links get nothing. Workers' personal emails - never logged, never on a link.
//   GET  -> { active: [...], removed: [...], max }
//   POST { action: "add", text }        - a pasted block (one per line, or comma / semicolon separated)
//   POST { action: "remove", id, reason? } - soft remove (the row is kept forever; add it again to put it back)
//   POST { action: "confirm", id }      - SE-013: a Manager / Admin checks an address Operations AI added
// SE-002 (Ilies, 23 Nov 2026): the Building Agent login (Operations AI) is a Manager but never reads the list, removes or
// confirms an address; since 1 Dec 2026 it may ADD (Ilies: "AI can add, you get an alert") - SE-010..SE-013 (approved
// 2 Dec 2026): 5 a Sydney day, no list size in its replies, and the owner is pushed on every attempt.
async function allowed(agentMayAdd = false): Promise<{ denied: NextResponse } | { user: AuthUser }> {
  const denied = await guard("MANAGER");
  if (denied) return { denied };
  const user = await getCurrentUser();
  if (!user || (isOperationsAi(user.email, user.role) && !agentMayAdd))
    return { denied: NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 }) };
  return { user };
}

// The owner's phone (owner only), on every add Operations AI tries - each alert its own (SE-010: agentAddAlert's tag).
async function alertOwner(alert: AgentAlert) {
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
  if (!owner) return;
  await pushToUsers([owner.id], alert, "high");
}

// What Operations AI tried, for the owner's alert when nothing went on: every valid address it pasted (a paste too long
// to read is named as such - nothing in it was read or added).
function attempted(text: unknown) {
  if (typeof text !== "string" || text.length > MAX_AGENT_PASTE_CHARS) return { emails: [] as string[], invalid: 0, tooLong: typeof text === "string" };
  const p = parseEmailBlock(text);
  return { emails: p.entries.map((e) => e.email), invalid: p.invalid.length, tooLong: p.tooMany };
}

export const GET = withErrorHandling(async () => {
  const a = await allowed();
  if ("denied" in a) return a.denied;
  return NextResponse.json(await sheetEmailList(), { headers: { "Cache-Control": "no-store" } });
});

export const POST = withErrorHandling(async (req: NextRequest) => {
  const body = await req.json().catch(() => ({}));
  // SE-002 changed (Ilies, 1 Dec 2026: "these changes when requested by me need to be made" -> "AI can add, you get an
  // alert"): the Building Agent login may ADD addresses - never read the list, remove or confirm one - and every add it
  // tries pushes the owner, with the addresses, so a stranger slipped in (or a probe) can't go unnoticed.
  const a = await allowed(body?.action === "add");
  if ("denied" in a) return a.denied;
  const user = a.user;
  const byAgent = isOperationsAi(user.email, user.role);
  try {
    if (body?.action === "add") {
      const r = await addSheetEmails(body.text, user, { agent: byAgent });
      if (byAgent) {
        if (r.addedEmails.length) void alertOwner(agentAddAlert(r.addedEmails, r.addedIds[0])).catch(() => {});
        else {
          const t = attempted(body.text);
          void alertOwner(agentAddAlert(t.emails, randomUUID(), { added: false, why: t.emails.length ? "already on the list" : null, invalid: t.invalid })).catch(() => {});
        }
        // SE-011: Operations AI gets back only what it added - never the list's size or what was already on it.
        return NextResponse.json({ ok: true, added: r.added, addedEmails: r.addedEmails, invalid: r.invalid, message: `Added ${r.added}` });
      }
      return NextResponse.json({ ok: true, added: r.added, already: r.already, invalid: r.invalid, total: r.total, message: addSummary(r) });
    }
    if (body?.action === "remove") {
      const r = await removeSheetEmail(body.id, body.reason, user);
      return NextResponse.json({ ok: true, id: r.id });
    }
    if (body?.action === "confirm") {
      const r = await confirmSheetEmail(body.id, user);
      return NextResponse.json({ ok: true, id: r.id });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    if (e instanceof SheetEmailError) {
      if (byAgent && body?.action === "add") {
        const t = attempted(body.text);
        const why = t.tooLong ? "a paste too long to read" : e.status === 429 ? `today's limit of ${AGENT_DAILY_ADDS} reached` : e.status === 409 ? "the list is full" : null;
        void alertOwner(agentAddAlert(t.emails, randomUUID(), { added: false, why, invalid: t.invalid })).catch(() => {});
      }
      return NextResponse.json({ error: e.message }, { status: e.status });
    }
    throw e;
  }
});
