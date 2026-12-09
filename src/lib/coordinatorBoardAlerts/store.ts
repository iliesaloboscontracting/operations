// Coordinator board alerts - the database side of ./rules.ts (9 Dec 2026, Ilies: "just let me know when alex has made
// changes to the board so theres no cross over"). Reads the board's own history (BoardEdit - every live-board write
// records who made it) for the COORDINATOR logins' changes; nothing new is written about the board itself. Each alert
// sent leaves one ShiftReminder row (jobId "<userId>|<date>", kind "COORD_BOARD:<n>") - claimed BEFORE the push, so
// a restart never repeats an alert and never loses the changes since (the next alert counts from that row's time).
// Owner only, amount-free, never the owner's own changes or any other login's. COORDINATOR_BOARD_ALERTS=off stops it.
import { prisma } from "../prisma";
import { pushToUsers } from "../push";
import { OWNER_EMAIL, isOwner } from "../owner";
import {
  MARKER_KIND, SESSION_GAP_MS, SETTLE_MS, STRIP_LIST_MAX, STRIP_WINDOW_MS, alertText, alertsOffIn, firstName, listLine,
  markerKey, markerKind, planAlert, sinceFor, stripText, type Edit,
} from "./rules";

export const alertsOff = () => alertsOffIn(process.env);

// The coordinator logins (any, active or not - a change he made still counts), never the owner's own account.
async function coordinators(ownerId: string) {
  const rows = await prisma.user.findMany({ where: { role: "COORDINATOR" }, select: { id: true, name: true, email: true } });
  return rows.filter((u) => u.id !== ownerId && !isOwner(u.email));
}
const activeOwner = () => prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });

let running = false;
export type TickSent = { userId: string; date: string; kind: "FIRST" | "MORE"; changes: number; title: string; body: string };

// From the instrumentation tick (every minute). Returns what it sent (for the release check).
export async function coordinatorBoardTick(now = new Date()): Promise<TickSent[]> {
  if (alertsOff() || running) return [];
  running = true;
  try {
    const owner = await activeOwner();
    if (!owner) return [];
    const coords = await coordinators(owner.id);
    if (!coords.length) return [];
    const names = new Map(coords.map((u) => [u.id, u.name]));
    const cutoff = new Date(now.getTime() - SETTLE_MS);
    const rows = await prisma.boardEdit.findMany({
      where: { userId: { in: coords.map((u) => u.id) }, at: { gt: new Date(now.getTime() - SESSION_GAP_MS), lte: cutoff } },
      select: { userId: true, date: true, at: true, action: true, detail: true }, orderBy: { at: "asc" }, take: 5000,
    });
    const groups = new Map<string, { userId: string; date: string; edits: Edit[] }>();
    for (const r of rows) {
      const k = markerKey(r.userId, r.date);
      const g = groups.get(k) ?? { userId: r.userId, date: r.date, edits: [] };
      g.edits.push({ at: r.at, action: r.action, detail: r.detail });
      groups.set(k, g);
    }
    const sent: TickSent[] = [];
    for (const [key, g] of groups) {
      const markers = await prisma.shiftReminder.findMany({ where: { jobId: key, kind: { startsWith: `${MARKER_KIND}:` } }, select: { sentAt: true } });
      const lastSentAt = markers.reduce<Date | null>((m, r) => (!m || r.sentAt > m ? r.sentAt : m), null);
      const since = sinceFor(lastSentAt, now);
      const pending = g.edits.filter((e) => e.at > since);
      const kind = planAlert(pending.length, lastSentAt, now);
      if (!kind) continue;
      // Claim first - the (markers + 1)-th alert for this key; (jobId, kind) is unique, so a second tick or a second
      // server deciding the same thing loses the race and sends nothing. A restart never repeats an alert.
      const claimed = await prisma.shiftReminder.create({ data: { jobId: key, kind: markerKind(markers.length + 1), sentAt: cutoff, people: pending.length } }).catch(() => null);
      if (!claimed) continue;
      const text = alertText(kind, names.get(g.userId) ?? "", g.date, pending);
      await pushToUsers([owner.id], { ...text, url: `/command?date=${g.date}`, tag: `coord-board-${g.date}` }).catch(() => 0);
      sent.push({ userId: g.userId, date: g.date, kind, changes: pending.length, ...text });
    }
    return sent;
  } finally {
    running = false;
  }
}

// The strip on the owner's board for one day: each coordinator who changed it in the last 2 hours - how many times,
// when last, and the lines (newest first, amounts out). Off -> nothing.
export type StripRow = { by: string; count: number; last: string; text: string; lines: string[] };
export async function stripFor(date: string, now = new Date()): Promise<StripRow[]> {
  if (alertsOff()) return [];
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL }, select: { id: true } });
  const coords = await coordinators(owner?.id ?? "");
  if (!coords.length) return [];
  const rows = await prisma.boardEdit.findMany({
    where: { date, userId: { in: coords.map((u) => u.id) }, at: { gte: new Date(now.getTime() - STRIP_WINDOW_MS) } },
    select: { userId: true, at: true, action: true, detail: true }, orderBy: { at: "desc" }, take: 500,
  });
  const out: StripRow[] = [];
  for (const u of coords) {
    const mine = rows.filter((r) => r.userId === u.id);
    if (!mine.length) continue;
    out.push({
      by: firstName(u.name), count: mine.length, last: mine[0].at.toISOString(),
      text: stripText(u.name, mine.length, mine[0].at),
      lines: mine.slice(0, STRIP_LIST_MAX).map((e) => listLine({ at: e.at, action: e.action, detail: e.detail })),
    });
  }
  return out;
}
