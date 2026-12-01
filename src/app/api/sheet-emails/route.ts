import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guard, type AuthUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { isOperationsAi } from "@/lib/infoRequests/rules";
import { addSummary } from "@/lib/sheetEmails/rules";
import { addSheetEmails, removeSheetEmail, SheetEmailError, sheetEmailList } from "@/lib/sheetEmails/store";
import { prisma } from "@/lib/prisma";
import { pushToUsers } from "@/lib/push";
import { OWNER_EMAIL } from "@/lib/owner";

// The allocation email list (Ilies, 20 Nov 2026) - the addresses the board's "Open in email" puts in To, every day.
// Managers and Admins only, on every method: the coordinator, Viewers, the yard, accounts, timesheets, director
// logins and site links get nothing. Workers' personal emails - never logged, never on a link.
//   GET  -> { active: [...], removed: [...], max }
//   POST { action: "add", text }        - a pasted block (one per line, or comma / semicolon separated)
//   POST { action: "remove", id, reason? } - soft remove (the row is kept forever; add it again to put it back)
// SE-002 (Ilies, 23 Nov 2026): the Building Agent login (Operations AI) is a Manager but never reads the list or removes an
// address; since 1 Dec 2026 it may ADD (Ilies: "AI can add, you get an alert") - the owner is pushed every time.
async function allowed(agentMayAdd = false): Promise<{ denied: NextResponse } | { user: AuthUser }> {
  const denied = await guard("MANAGER");
  if (denied) return { denied };
  const user = await getCurrentUser();
  if (!user || (isOperationsAi(user.email, user.role) && !agentMayAdd))
    return { denied: NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 }) };
  return { user };
}

// The owner's phone, every time the Building Agent adds addresses (owner only; quiet otherwise).
async function alertOwnerAgentAdd(emails: string[]) {
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
  if (!owner) return;
  const list = emails.slice(0, 5).join(", ") + (emails.length > 5 ? ` and ${emails.length - 5} more` : "");
  await pushToUsers([owner.id], {
    title: "Allocation email list",
    body: `Operations AI added ${list} - remove it on the day sheet's email list if you didn't ask for this.`,
    url: "/",
    tag: "sheet-emails-agent-add",
  }, "high");
}

export const GET = withErrorHandling(async () => {
  const a = await allowed();
  if ("denied" in a) return a.denied;
  return NextResponse.json(await sheetEmailList(), { headers: { "Cache-Control": "no-store" } });
});

export const POST = withErrorHandling(async (req: NextRequest) => {
  const body = await req.json().catch(() => ({}));
  // SE-002 changed (Ilies, 1 Dec 2026: "these changes when requested by me need to be made" -> "AI can add, you get an
  // alert"): the Building Agent login may ADD addresses - never read the list or remove one - and every add it makes
  // pushes the owner, with the addresses, so a stranger slipped in can't go unnoticed.
  const a = await allowed(body?.action === "add");
  if ("denied" in a) return a.denied;
  const user = a.user;
  const byAgent = isOperationsAi(user.email, user.role);
  try {
    if (body?.action === "add") {
      const r = await addSheetEmails(body.text, user);
      if (byAgent && r.addedEmails.length) void alertOwnerAgentAdd(r.addedEmails).catch(() => {});
      const { addedEmails, ...out } = r;
      return NextResponse.json({ ok: true, ...out, ...(byAgent ? { addedEmails } : {}), message: addSummary(r) });
    }
    if (body?.action === "remove") {
      const r = await removeSheetEmail(body.id, body.reason, user);
      return NextResponse.json({ ok: true, id: r.id });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  } catch (e) {
    if (e instanceof SheetEmailError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
