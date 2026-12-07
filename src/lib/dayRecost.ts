// Re-cost closed days (7 Dec 2026, Ilies: "build the re-cost button and deploy").
//
// When a rate is filled in after its days were closed, the frozen ledger still holds those allocations as "rate
// missing". An Admin picks a date range and gives one reason; every CLOSED day in it gets its costs worked out again
// from today's rates and written as a new frozen set, in one transaction per day - the same as re-opening and closing
// it again, without the day ever being open. Nothing is deleted: the earlier set is marked superseded (kept), and the
// day's history (RecordChange on DayClose) records who, when and why. Open days in the range are left alone.
import { prisma } from "./prisma";
import { dayFingerprint, planDayCosts, writeDayCosts } from "./dayClose";
import { recordChanges, writeLock } from "./history/store";

export const RECOST_MAX_DAYS = 120;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Plain checks on what the Admin sent; null = fine.
export function recostInputError(from: unknown, to: unknown, reason: unknown): string | null {
  if (typeof from !== "string" || typeof to !== "string" || !ISO.test(from) || !ISO.test(to)) return "Pick the first and last day.";
  if (Number.isNaN(Date.parse(from + "T00:00:00Z")) || Number.isNaN(Date.parse(to + "T00:00:00Z"))) return "Pick the first and last day.";
  if (from > to) return "The first day must be on or before the last day.";
  const days = (Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z")) / 86_400_000 + 1;
  if (days > RECOST_MAX_DAYS) return `At most ${RECOST_MAX_DAYS} days at a time.`;
  const r = typeof reason === "string" ? reason.trim() : "";
  if (r.length < 3) return "Say why, in a few words (this is recorded).";
  if (r.length > 300) return "Keep the reason under 300 characters.";
  return null;
}

type Who = { id: string; name: string };
export type RecostResult = { recosted: string[]; changed: string[]; skipped: string[]; nowCosted: number };

export async function recostClosedDays(from: string, to: string, reason: string, user: Who): Promise<RecostResult> {
  const why = reason.trim().slice(0, 300);
  const closed = await prisma.dayClose.findMany({ where: { status: "CLOSED", date: { gte: from, lte: to } }, orderBy: { date: "asc" }, select: { date: true } });
  const out: RecostResult = { recosted: [], changed: [], skipped: [], nowCosted: 0 };
  for (const { date } of closed) {
    const missingBefore = await prisma.allocationCost.count({ where: { date, supersededAt: null, amount: null } });
    let done = false;
    for (let attempt = 0; attempt < 2 && !done; attempt++) {
      const plan = await planDayCosts(date);
      done = await prisma.$transaction(async (tx) => {
        await writeLock(tx);
        if ((await dayFingerprint(tx, date)) !== plan.fingerprint) return false;
        const before = await tx.dayClose.findUnique({ where: { date } });
        if (!before || before.status !== "CLOSED") return true; // re-opened meanwhile - leave it to whoever opened it
        const row = await tx.dayClose.update({ where: { date }, data: { closedBy: user.name, closedAt: new Date() } });
        await recordChanges(tx, "DayClose", row.id, before, row, { by: user, source: "Re-cost closed day", reason: why }, ["closedBy", "closedAt"]);
        await writeDayCosts(tx, date, plan.rows, `Re-costed by ${user.name}`);
        return true;
      });
    }
    if (!done) { out.skipped.push(date); continue; }
    out.recosted.push(date);
    const missingAfter = await prisma.allocationCost.count({ where: { date, supersededAt: null, amount: null } });
    if (missingAfter < missingBefore) { out.changed.push(date); out.nowCosted += missingBefore - missingAfter; }
  }
  return out;
}
