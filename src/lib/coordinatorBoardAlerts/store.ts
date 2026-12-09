// Coordinator board alerts - the database side of ./rules.ts (9 Dec 2026, Ilies: "just let me know when alex has made
// changes to the board so theres no cross over"). Reads the board's own history (BoardEdit - every live-board write
// records who made it) for the COORDINATOR logins' changes; nothing new is written about the board itself. Each alert
// sent leaves one ShiftReminder row (jobId "<userId>|<date>", kind "COORD_BOARD:<n>") - claimed BEFORE the push, so
// a restart never repeats an alert and never loses the changes since (the next alert counts from that row's time).
// Owner only, amount-free, never the owner's own changes or any other login's. COORDINATOR_BOARD_ALERTS=off stops it.
// AB-002 (10 Dec 2026): his project changes (RecordChange, model Project, by his id) and off-hires (HireOffHireEvent, by
// his name) are read alongside - see ./rules.ts projectEdits / offHireEdits. AB-001: at most 3 alerts a tick, then one
// summary. Note: the board's history writer (lib/boardGuard/store.ts logBoardEdit) swallows its own failure - a board
// change whose history line failed to save is not seen here, so no alert is sent for it (boardOps.ts left as it is).
import { prisma } from "../prisma";
import { pushToUsers } from "../push";
import { OWNER_EMAIL, isOwner } from "../owner";
import {
  MARKER_KIND, SESSION_GAP_MS, SETTLE_MS, STRIP_LIST_MAX, STRIP_WINDOW_MS, alertText, alertsOffIn, firstName, listLine,
  markerKey, markerKind, contactEdits, dayCloseEdits, offHireEdits, planTick, projectEdits, stripText, summaryText, type DatedEdit, type Edit, type Group, type Marked,
} from "./rules";

export const alertsOff = () => alertsOffIn(process.env);

// The coordinator logins (any, active or not - a change he made still counts), never the owner's own account.
async function coordinators(ownerId: string) {
  const rows = await prisma.user.findMany({ where: { role: "COORDINATOR" }, select: { id: true, name: true, email: true, active: true } });
  return rows.filter((u) => u.id !== ownerId && !isOwner(u.email));
}
const activeOwner = () => prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });

// His changes between two times, as dated lines: the board's history, his project saves and his off-hires (AB-002).
async function changesOf(coords: { id: string; name: string; active: boolean }[], from: Date, to: Date, date?: string): Promise<(DatedEdit & { userId: string })[]> {
  const ids = coords.map((u) => u.id);
  const board = await prisma.boardEdit.findMany({
    where: { userId: { in: ids }, at: { gt: from, lte: to }, ...(date ? { date } : {}) },
    select: { userId: true, date: true, at: true, action: true, detail: true }, orderBy: { at: "asc" }, take: 5000,
  });
  const out: (DatedEdit & { userId: string })[] = board.map((r) => ({ userId: r.userId ?? "", date: r.date, at: r.at, action: r.action, detail: r.detail }));
  const proj = await prisma.recordChange.findMany({
    where: { model: "Project", changedById: { in: ids }, changedAt: { gt: from, lte: to } },
    select: { recordId: true, field: true, changedAt: true, source: true, changedById: true }, orderBy: { changedAt: "asc" }, take: 2000,
  });
  if (proj.length) {
    const names = new Map((await prisma.project.findMany({ where: { id: { in: [...new Set(proj.map((r) => r.recordId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    for (const u of coords) for (const e of projectEdits(proj.filter((r) => r.changedById === u.id), names)) out.push({ ...e, userId: u.id });
  }
  // AB-009: his project-contact adds / changes and his day closes.
  const contacts = await prisma.recordChange.findMany({
    where: { model: "ProjectContact", changedById: { in: ids }, changedAt: { gt: from, lte: to } }, select: { recordId: true, changedAt: true, changedById: true }, take: 1000,
  });
  if (contacts.length) {
    const rowsC = await prisma.projectContact.findMany({ where: { id: { in: [...new Set(contacts.map((r) => r.recordId))] } }, select: { id: true, projectId: true, project: { select: { name: true } } } });
    const projectOf = new Map(rowsC.map((r) => [r.id, { projectId: r.projectId, name: r.project.name }]));
    for (const u of coords) for (const e of contactEdits(contacts.filter((r) => r.changedById === u.id), projectOf)) out.push({ ...e, userId: u.id });
  }
  const closes = await prisma.recordChange.findMany({
    where: { model: "DayClose", source: "Close day", changedById: { in: ids }, changedAt: { gt: from, lte: to } }, select: { recordId: true, changedAt: true, changedById: true }, take: 500,
  });
  if (closes.length) {
    const dates = new Map((await prisma.dayClose.findMany({ where: { id: { in: [...new Set(closes.map((r) => r.recordId))] } }, select: { id: true, date: true } })).map((d) => [d.id, d.date]));
    for (const u of coords) for (const e of dayCloseEdits(closes.filter((r) => r.changedById === u.id), dates)) out.push({ ...e, userId: u.id });
  }
  // AB-010: HireOffHireEvent keeps a name, not an id - matched against ACTIVE coordinator logins only.
  const activeCoords = coords.filter((u) => u.active);
  const hire = await prisma.hireOffHireEvent.findMany({
    where: { by: { in: activeCoords.map((u) => u.name) }, at: { gt: from, lte: to } }, select: { resourceId: true, action: true, day: true, at: true, by: true }, orderBy: { at: "asc" }, take: 1000,
  });
  if (hire.length) {
    const items = new Map((await prisma.resource.findMany({ where: { id: { in: [...new Set(hire.map((r) => r.resourceId))] } }, select: { id: true, name: true, hireProject: { select: { name: true } } } }))
      .map((r) => [r.id, { name: r.name, site: r.hireProject?.name ?? null }]));
    for (const u of activeCoords) for (const e of offHireEdits(hire.filter((h) => h.by === u.name), items)) out.push({ ...e, userId: u.id });
  }
  return (date ? out.filter((e) => e.date === date) : out).sort((x, y) => x.at.getTime() - y.at.getTime());
}

let running = false;
export type TickSent = { userId: string; date: string; kind: "FIRST" | "MORE" | "SUMMARY"; changes: number; title: string; body: string };

// From the instrumentation tick (every minute). Returns what it sent (for the release check) - a summarised day as
// kind SUMMARY with the summary's words.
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
    const rows = await changesOf(coords, new Date(now.getTime() - SESSION_GAP_MS), cutoff);
    const groups = new Map<string, Group>();
    for (const r of rows) {
      const k = markerKey(r.userId, r.date);
      const g = groups.get(k) ?? { userId: r.userId, date: r.date, edits: [] };
      g.edits.push({ at: r.at, action: r.action, detail: r.detail });
      groups.set(k, g);
    }
    const marked = new Map<string, Marked>();
    for (const key of groups.keys()) {
      const markers = await prisma.shiftReminder.findMany({ where: { jobId: key, kind: { startsWith: `${MARKER_KIND}:` } }, select: { sentAt: true } });
      marked.set(key, { count: markers.length, lastSentAt: markers.reduce<Date | null>((m, r) => (!m || r.sentAt > m ? r.sentAt : m), null) });
    }
    const { singles, summarised } = planTick([...groups.values()], marked, now);
    // Claim first - the n-th alert for this key; (jobId, kind) is unique, so a second tick or a second server deciding
    // the same thing loses the race and sends nothing. A restart never repeats an alert.
    const claim = (p: { key: string; n: number; pending: Edit[] }) =>
      prisma.shiftReminder.create({ data: { jobId: p.key, kind: markerKind(p.n), sentAt: cutoff, people: p.pending.length } }).then(() => true).catch(() => false);
    const sent: TickSent[] = [];
    for (const p of singles) {
      if (!(await claim(p))) continue;
      const text = alertText(p.kind, names.get(p.userId) ?? "", p.date, p.pending);
      await pushToUsers([owner.id], { ...text, url: `/command?date=${p.date}`, tag: `coord-board-${p.date}` }).catch(() => 0);
      sent.push({ userId: p.userId, date: p.date, kind: p.kind, changes: p.pending.length, ...text });
    }
    // AB-001: the rest in ONE summary - each day's marker claimed first, so it isn't sent again next tick.
    const claimed = [];
    for (const p of summarised) if (await claim(p)) claimed.push(p);
    if (claimed.length) {
      const text = summaryText(claimed.map((p) => names.get(p.userId) ?? ""), claimed.map((p) => p.date));
      await pushToUsers([owner.id], { ...text, url: `/command?date=${claimed[0].date}`, tag: "coord-board-summary" }).catch(() => 0);
      for (const p of claimed) sent.push({ userId: p.userId, date: p.date, kind: "SUMMARY", changes: p.pending.length, ...text });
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
  // AB-002: his project saves (under the day he made them) and off-hires (under their day) too.
  const rows = (await changesOf(coords, new Date(now.getTime() - STRIP_WINDOW_MS - 1), now, date)).reverse().slice(0, 500);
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
