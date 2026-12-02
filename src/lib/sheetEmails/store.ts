// The allocation email list - the database side (SheetEmailRecipient, 20 Nov 2026). Managers / Admins only: the API
// route guards; nothing here is reachable from a site link. Keep forever: nothing is deleted - removing an address
// sets removedAt, and adding it again makes a new row, so the old row is its history.
import { prisma } from "../prisma";
import { writeLock, type Who } from "../history/store";
import { BUILDING_AGENT_EMAIL } from "../session";
import { fromSydneyLocal } from "../shiftTimes";
import {
  AGENT_DAILY_CAP, AGENT_LIST_FULL, AGENT_PASTE_TOO_LONG, MAX_AGENT_PASTE_CHARS, MAX_SHEET_EMAILS, overAgentDay, parseEmailBlock,
  planAdd, tidyReason,
} from "./rules";

export class SheetEmailError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const byName = (w: Who) => ((w?.name && w.name.trim()) || "Operations").slice(0, 120);

export type SheetEmailRow = {
  id: string; email: string; label: string | null; addedBy: string; addedAt: Date;
  removedBy: string | null; removedAt: Date | null; removedReason: string | null;
  // SE-013: added by the Building Agent login (Operations AI) - shown with a badge until a Manager / Admin confirms it.
  addedByAgent: boolean; confirmedAt: Date | null; confirmedBy: string | null;
};
const SELECT = {
  id: true, email: true, label: true, addedBy: true, addedById: true, addedAt: true, removedBy: true, removedAt: true, removedReason: true,
  confirmedAt: true, confirmedBy: true,
} as const;

// The Building Agent login's user id(s) - known by its email (which no one can change to or from: lib/userEmail.ts).
async function agentUserIds(): Promise<Set<string>> {
  const rows = await prisma.user.findMany({ where: { email: BUILDING_AGENT_EMAIL }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

// The moment the Sydney day of `now` began.
function sydneyDayStart(now: Date): Date {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(now);
  return fromSydneyLocal(`${day}T00:00`) ?? new Date(`${day}T00:00:00.000Z`);
}

// The addresses "Open in email" puts in To - the list's order (oldest first).
export async function activeSheetEmails(): Promise<string[]> {
  const rows = await prisma.sheetEmailRecipient.findMany({ where: { active: true }, orderBy: [{ addedAt: "asc" }, { id: "asc" }], select: { email: true } });
  return rows.map((r) => r.email);
}

// The list as the screen shows it: who's on it, and every removal (newest first) with who / when / why.
export async function sheetEmailList(): Promise<{ active: SheetEmailRow[]; removed: SheetEmailRow[]; max: number }> {
  const [active, removed, agents] = await Promise.all([
    prisma.sheetEmailRecipient.findMany({ where: { active: true }, orderBy: [{ addedAt: "asc" }, { id: "asc" }], select: SELECT }),
    prisma.sheetEmailRecipient.findMany({ where: { active: false }, orderBy: [{ removedAt: "desc" }, { id: "asc" }], select: SELECT, take: 300 }),
    agentUserIds(),
  ]);
  // The user id stays on the server; the screen gets only whether Operations AI added it.
  const shape = ({ addedById, ...r }: (typeof active)[number]): SheetEmailRow => ({ ...r, addedByAgent: !!addedById && agents.has(addedById) });
  // An address removed and later added again shows once - on the list - not also under "Removed".
  const on = new Set(active.map((r) => r.email));
  const seen = new Set<string>();
  const latestRemoved = removed.filter((r) => !on.has(r.email) && !seen.has(r.email) && seen.add(r.email));
  return { active: active.map(shape), removed: latestRemoved.map(shape), max: MAX_SHEET_EMAILS };
}

// Add a pasted block. Valid new addresses go on; ones already on the list (or pasted twice) are counted; invalid ones
// are named back. Over the cap nothing is added (409). Returns the counts for "added N, already on the list M, ...".
// `agent` (the Building Agent login, SE-011 / SE-012): a short paste only, fixed refusals with no count in them, and at
// most AGENT_DAILY_ADDS rows a Sydney day - counted from the rows it added (removed ones too) under the write lock, so
// two pastes at once can't both get through; a paste that would go over is refused whole (429).
export async function addSheetEmails(text: unknown, by: Who, opts: { agent?: boolean } = {}) {
  const agent = !!opts.agent;
  const agentId = by?.id ?? null;
  if (agent && !agentId) throw new SheetEmailError("You don't have permission to do that", 403);
  if (agent && typeof text === "string" && text.length > MAX_AGENT_PASTE_CHARS) throw new SheetEmailError(AGENT_PASTE_TOO_LONG);
  const parsed = parseEmailBlock(text);
  if (parsed.tooMany) throw new SheetEmailError(agent ? AGENT_PASTE_TOO_LONG : "That's too much to paste at once - 300 addresses at most.");
  return prisma.$transaction(async (tx) => {
    await writeLock(tx);
    const active = await tx.sheetEmailRecipient.findMany({ where: { active: true }, select: { email: true } });
    const plan = planAdd(active.map((r) => r.email), parsed);
    if (plan.overCap)
      throw new SheetEmailError(agent ? AGENT_LIST_FULL : `The list holds ${MAX_SHEET_EMAILS} addresses - this would make ${plan.total}. Remove some first.`, 409);
    if (agent && agentId && plan.toAdd.length) {
      const today = await tx.sheetEmailRecipient.count({ where: { addedById: agentId, addedAt: { gte: sydneyDayStart(new Date()) } } });
      if (overAgentDay(today, plan.toAdd.length)) throw new SheetEmailError(AGENT_DAILY_CAP, 429);
    }
    const addedIds: string[] = [];
    for (const e of plan.toAdd) {
      const row = await tx.sheetEmailRecipient.create({
        data: { email: e.email, activeEmail: e.email, label: e.label, addedBy: byName(by), addedById: by?.id ?? null },
        select: { id: true },
      });
      addedIds.push(row.id);
    }
    return {
      added: plan.toAdd.length, addedEmails: plan.toAdd.map((e) => e.email), addedIds, already: plan.already, invalid: parsed.invalid, total: plan.total,
    };
  });
}

// Take an address off the list (kept forever - the row stays, marked removed, with who, when and why).
export async function removeSheetEmail(id: unknown, reasonIn: unknown, by: Who) {
  if (typeof id !== "string" || !id || id.length > 64) throw new SheetEmailError("Unknown address.", 404);
  const reason = tidyReason(reasonIn);
  return prisma.$transaction(async (tx) => {
    await writeLock(tx);
    const row = await tx.sheetEmailRecipient.findUnique({ where: { id }, select: { id: true, active: true } });
    if (!row) throw new SheetEmailError("Unknown address.", 404);
    if (!row.active) throw new SheetEmailError("That address is already off the list.", 409);
    await tx.sheetEmailRecipient.update({
      where: { id },
      data: { active: false, activeEmail: null, removedAt: new Date(), removedBy: byName(by), removedById: by?.id ?? null, removedReason: reason },
    });
    return { id };
  });
}

// SE-013: a Manager / Admin confirms an address Operations AI added (the route refuses the agent itself). Only an
// active, not yet confirmed row the agent added - checked again in the write itself, so two confirms can't both land.
// Who and when are kept on the row, forever.
export async function confirmSheetEmail(id: unknown, by: Who) {
  if (typeof id !== "string" || !id || id.length > 64) throw new SheetEmailError("Unknown address.", 404);
  const agents = await agentUserIds();
  return prisma.$transaction(async (tx) => {
    await writeLock(tx);
    const row = await tx.sheetEmailRecipient.findUnique({ where: { id }, select: { id: true, active: true, addedById: true, confirmedAt: true } });
    if (!row) throw new SheetEmailError("Unknown address.", 404);
    if (!row.active) throw new SheetEmailError("That address is off the list.", 409);
    if (!row.addedById || !agents.has(row.addedById)) throw new SheetEmailError("Only addresses Operations AI added need checking.", 409);
    if (row.confirmedAt) throw new SheetEmailError("That address is already confirmed.", 409);
    const done = await tx.sheetEmailRecipient.updateMany({
      where: { id, active: true, confirmedAt: null, addedById: row.addedById },
      data: { confirmedAt: new Date(), confirmedBy: byName(by), confirmedById: by?.id ?? null },
    });
    if (done.count !== 1) throw new SheetEmailError("That address just changed - reload the list.", 409);
    return { id };
  });
}
