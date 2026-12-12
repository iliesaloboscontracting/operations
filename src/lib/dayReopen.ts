// Re-opening closed days (D2; several at once 12 Dec 2026, Ilies: "yes build it" - he re-opens, the hours go in, the
// days are closed again). One copy of the rule: the single-day route and "Re-open several days" both run reopenDay.
//
// Admin only, with a reason - the routes check that (Operations AI only on Ilies's word: lib/agentReopen.ts). Keep forever (10 Nov 2026): the close it replaces stays in the
// day's history (RecordChange) and the frozen ledger is marked superseded, never deleted; the day goes back to live
// costing. Several days go in ONE transaction: all of them or none. A day that isn't closed is left exactly as it is.
import { prisma } from "./prisma";
import { supersedeDayCosts } from "./dayClose";
import { recordChanges, writeLock, type Tx } from "./history/store";

type By = { id?: string | null; name: string };

// Inside the caller's transaction, with the write lock already taken.
export async function reopenDay(tx: Tx, date: string, reason: string, by: By, source = "Re-open day") {
  const before = await tx.dayClose.findUnique({ where: { date } });
  const change = { status: "OPEN", reopenedBy: by.name, reopenedAt: new Date(), reopenReason: reason };
  const row = await tx.dayClose.upsert({ where: { date }, create: { date, ...change }, update: change });
  await recordChanges(tx, "DayClose", row.id, before, row, { by, source, reason }, ["status", "reopenedBy", "reopenedAt", "reopenReason"]);
  await supersedeDayCosts(tx, date, `Re-opened by ${by.name}`);
  return row;
}

export type ReopenResult = { reopened: string[]; notClosed: string[] };

export async function reopenClosedDays(dates: string[], reason: string, by: By, source = "Re-open several days"): Promise<ReopenResult> {
  const days = Array.from(new Set(dates)).sort();
  return prisma.$transaction(async (tx) => {
    await writeLock(tx);
    const out: ReopenResult = { reopened: [], notClosed: [] };
    for (const date of days) {
      const now = await tx.dayClose.findUnique({ where: { date }, select: { status: true } });
      if (now?.status !== "CLOSED") { out.notClosed.push(date); continue; }
      await reopenDay(tx, date, reason.trim(), by, source);
      out.reopened.push(date);
    }
    return out;
  }, { timeout: 20_000 });
}
