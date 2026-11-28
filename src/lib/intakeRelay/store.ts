// The relay's log and counts (IntakeRelayCall, append-only: create and count only - no update or delete anywhere).
// Counts come from the table, not memory, so a restart doesn't reset the caps. Never the body, the token or a header
// value - time, outcome, status, a fixed reason code and the source IP only.
import { prisma } from "../prisma";
import { pushToUsers } from "../push";
import { OWNER_EMAIL } from "../owner";
import { oneAtATime } from "../uploadCaps";
import { ALERT_REASONS, REFUSED_LOG_PER_DAY, journalThrottle, sydneyDayStart, type Reason } from "./rules";

// Calls that went upstream (answered or not) count towards the caps. CLIENT_GONE (IR-008) is a REFUSED row: nothing
// reached Estimating, and the caps are there to limit what reaches Estimating.
const SENT = ["FORWARDED", "UPSTREAM_ERROR"];

export async function sentCounts(now = new Date()): Promise<{ lastMinute: number; today: number }> {
  const [lastMinute, today] = await Promise.all([
    prisma.intakeRelayCall.count({ where: { outcome: { in: SENT }, at: { gte: new Date(now.getTime() - 60_000) } } }),
    prisma.intakeRelayCall.count({ where: { outcome: { in: SENT }, at: { gte: sydneyDayStart(now) } } }),
  ]);
  return { lastMinute, today };
}

// IR-003: journal lines for refusals and upstream errors, at most 60 a minute, then a summary (in memory).
const g = globalThis as unknown as { __intakeRelayJournal?: ReturnType<typeof journalThrottle> };
const throttle = (g.__intakeRelayJournal ??= journalThrottle(60));
function journal(line: string) {
  const { print, summary } = throttle(Date.now());
  if (summary) console.warn(summary);
  if (print) console.warn(line);
}

// `reason` is a fixed code, plus Estimating's own `code` on a 5xx (IR-004: replyCode() - plain characters, never its
// message).
export async function logSent(outcome: "FORWARDED" | "UPSTREAM_ERROR", status: number, reason: Reason | null, ip: string | null, code?: string | null) {
  const full = reason && code ? `${reason}:${code}` : reason;
  try {
    await prisma.intakeRelayCall.create({ data: { outcome, status, reason: full, ip } });
  } catch (e) {
    console.error("[intake-relay] log failed", (e as { code?: string })?.code ?? "error");
  }
  if (outcome === "UPSTREAM_ERROR") journal(`[intake-relay] upstream error: ${full} (from ${ip ?? "unknown"})`);
}

// A journal line for every refusal (throttled); a row only while today's refused rows are under the cap (a flood can't
// fill the DB). IR-003: the first BAD_TOKEN / WRONG_ACCESS_APP of each Sydney day always gets its row - past the cap
// too - and one push to the owner. That row is the once-a-day mark, so a restart doesn't alert again.
export async function logRefused(reason: Reason, status: number, ip: string | null, now = new Date()) {
  journal(`[intake-relay] refused: ${reason} (from ${ip ?? "unknown"})`);
  const since = sydneyDayStart(now);
  try {
    const alert = ALERT_REASONS[reason];
    if (alert) {
      const first = await oneAtATime("intake-relay-alert", async () => {
        const seen = await prisma.intakeRelayCall.count({ where: { outcome: "REFUSED", reason, at: { gte: since } } });
        if (seen > 0) return false;
        await prisma.intakeRelayCall.create({ data: { outcome: "REFUSED", status, reason, ip } });
        return true;
      });
      if (first) { await alertOwner(alert); return; }
    }
    const n = await prisma.intakeRelayCall.count({ where: { outcome: "REFUSED", at: { gte: since } } });
    if (n >= REFUSED_LOG_PER_DAY) return;
    await prisma.intakeRelayCall.create({ data: { outcome: "REFUSED", status, reason, ip } });
  } catch (e) {
    console.error("[intake-relay] log failed", (e as { code?: string })?.code ?? "error");
  }
}

// The owner's phone only (OWNER_EMAIL, active), like the other owner-only alerts. No amounts, no request detail.
async function alertOwner(title: string) {
  try {
    const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
    if (!owner) return;
    await pushToUsers([owner.id], { title, body: "Once a day. Check the laptop's e-mail check and the Cloudflare relay app.", url: "/", tag: "intake-relay" });
  } catch {
    console.error("[intake-relay] owner alert failed");
  }
}
