// The relay's log and counts (IntakeRelayCall, append-only: create and count only - no update or delete anywhere).
// Counts come from the table, not memory, so a restart doesn't reset the caps. Never the body, the token or a header
// value - time, outcome, status, a fixed reason code and the source IP only.
import { prisma } from "../prisma";
import { REFUSED_LOG_PER_DAY, sydneyDayStart, type Reason } from "./rules";

// Calls that went upstream (answered or not) count towards the caps.
const SENT = ["FORWARDED", "UPSTREAM_ERROR"];

export async function sentCounts(now = new Date()): Promise<{ lastMinute: number; today: number }> {
  const [lastMinute, today] = await Promise.all([
    prisma.intakeRelayCall.count({ where: { outcome: { in: SENT }, at: { gte: new Date(now.getTime() - 60_000) } } }),
    prisma.intakeRelayCall.count({ where: { outcome: { in: SENT }, at: { gte: sydneyDayStart(now) } } }),
  ]);
  return { lastMinute, today };
}

export async function logSent(outcome: "FORWARDED" | "UPSTREAM_ERROR", status: number, reason: Reason | null, ip: string | null) {
  try {
    await prisma.intakeRelayCall.create({ data: { outcome, status, reason, ip } });
  } catch (e) {
    console.error("[intake-relay] log failed", (e as { code?: string })?.code ?? "error");
  }
  if (outcome === "UPSTREAM_ERROR") console.warn(`[intake-relay] upstream error: ${reason} (from ${ip ?? "unknown"})`);
}

// A journal line for every refusal; a row only while today's refused rows are under the cap (a flood can't fill the DB).
export async function logRefused(reason: Reason, status: number, ip: string | null, now = new Date()) {
  console.warn(`[intake-relay] refused: ${reason} (from ${ip ?? "unknown"})`);
  try {
    const n = await prisma.intakeRelayCall.count({ where: { outcome: "REFUSED", at: { gte: sydneyDayStart(now) } } });
    if (n >= REFUSED_LOG_PER_DAY) return;
    await prisma.intakeRelayCall.create({ data: { outcome: "REFUSED", status, reason, ip } });
  } catch (e) {
    console.error("[intake-relay] log failed", (e as { code?: string })?.code ?? "error");
  }
}
