// Fleetlog (truck GPS), READ ONLY - the plain rules: reading Fleetlog's answers defensively, Sydney day bounds
// (daylight saving!), matching Fleetlog vehicles to our trucks by rego, and comparing a truck's trips with the truck-QR
// sign-ins. No database, no network - `npm test` (fleetlog.test.ts). Information only: nothing here changes a sign-in,
// timesheet, JobActual, hours or cost (constitution rule 5).

// ---------- limits ----------
export const MATCH_TOLERANCE_MIN = 15; // both ends within 15 minutes -> "Confirmed by Fleetlog"
export const PAGE_LIMIT = 100; // Fleetlog's max per page
export const MAX_PAGES = 20; // per list read - 2000 trips a day is far beyond our fleet
export const REQUESTS_PER_RUN = 80;
export const MONTHLY_CAP = 3000; // well under Fleetlog's 5000 a month
export const CATCH_UP_DAYS = 7;
// FL-002: Fleetlog can still add trips to a day after it ends (late uploads from a truck out of coverage), so a day is
// final only when it was read at least 24 h after it ended - and yesterday and the day before are always read again.
export const FINAL_AFTER_MS = 24 * 3_600_000;
export const ALWAYS_REREAD_DAYS = 2;
export const NIGHTLY_HOUR = 3; // 3am Sydney: after the 1:30 backup, Xero (2am) and the document index (2:30am)
export const REFRESH_GAP_MS = 15 * 60_000; // "Refresh now" at most every 15 minutes
export const RETRY_WAIT_MS = 5_000; // Fleetlog: on 429 pause 5 s, then resend
export const MAX_429_RETRIES = 2;

// ---------- Sydney days ----------
const SYD = "Australia/Sydney";
export function sydneyOffsetMin(at: Date): number {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-AU", { timeZone: SYD, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(at).map((x) => [x.type, x.value]),
  );
  return Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at.getTime()) / 60_000);
}
const offsetText = (min: number) => `${min < 0 ? "-" : "+"}${String(Math.floor(Math.abs(min) / 60)).padStart(2, "0")}:${String(Math.abs(min) % 60).padStart(2, "0")}`;
// The moment of a Sydney wall-clock time on a day (two passes settle the daylight-saving edges).
export function sydneyMoment(day: string, h: number, m: number, s = 0): Date {
  const [y, mo, d] = day.split("-").map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, m, s);
  let t = asUtc - sydneyOffsetMin(new Date(asUtc)) * 60_000;
  t = asUtc - sydneyOffsetMin(new Date(t)) * 60_000;
  return new Date(t);
}
// A Sydney day as Fleetlog's from_datetime / to_datetime, each with the offset in force at that moment (+10:00 or
// +11:00 - a daylight-saving day has one of each), and as instants.
export function sydneyDayBounds(day: string) {
  const start = sydneyMoment(day, 0, 0, 0);
  const end = sydneyMoment(day, 23, 59, 59);
  return {
    from: `${day}T00:00:00${offsetText(sydneyOffsetMin(start))}`,
    to: `${day}T23:59:59${offsetText(sydneyOffsetMin(end))}`,
    startMs: start.getTime(),
    endMs: end.getTime() + 999,
  };
}
export const sydneyDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: SYD, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
export const sydneyHour = (d: Date) => Number(new Intl.DateTimeFormat("en-AU", { timeZone: SYD, hour: "numeric", hourCycle: "h23" }).format(d));
export const sydneyMonth = (d: Date) => sydneyDay(d).slice(0, 7);
export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const sydneyClock = (d: Date) => new Intl.DateTimeFormat("en-AU", { timeZone: SYD, hour: "numeric", minute: "2-digit" }).format(d);

// ---------- reading Fleetlog's answers (defensive - the docs' examples aren't always consistent) ----------
export type FlVehicle = { fleetlogId: number; name: string; licence: string | null };
export type FlTrip = {
  fleetlogId: number; fleetlogVehicleId: number; startAt: Date; endAt: Date | null; finished: boolean;
  startAddress: string | null; endAddress: string | null; distanceKm: number | null; driveSeconds: number | null; idleSeconds: number | null;
};
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// FL-005: an id must fit the database's 32-bit Int - anything over 2147483647 isn't read (the row counts as unreadable).
export const MAX_ID = 2_147_483_647;
const int = (v: unknown): number | null => {
  const n = typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n > 0 && n <= MAX_ID ? n : null;
};
const numOrNull = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : null);
const text = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  // Plain text only: control / format / bidi characters out, trimmed and capped.
  const t = v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g, " ").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
};
// FL-001: a date-time must say which moment it is - an explicit Z or +hh:mm / -hh:mm offset. One without (read as the
// SERVER's local time) or with a space instead of the T is not read: the row is counted as unreadable instead.
const when = (v: unknown): Date | null => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
// A list answer: { status, data: [...] } (or a bare array, just in case). Anything else -> null (BAD_RESPONSE).
export function listOf(body: unknown): unknown[] | null {
  if (Array.isArray(body)) return body;
  const o = obj(body);
  return o && Array.isArray(o.data) ? (o.data as unknown[]) : null;
}
export function readVehicle(v: unknown): FlVehicle | null {
  const o = obj(v);
  const id = int(o?.id);
  if (!o || !id) return null;
  return { fleetlogId: id, name: text(o.name, 120) ?? `Vehicle ${id}`, licence: text(o.licence, 20) };
}
// Times: start_position / last_position first (the docs say the top-level fields are deprecated), else the top-level
// start_datetime / end_datetime. An unfinished trip may have no end yet.
export function readTrip(t: unknown): FlTrip | null {
  const o = obj(t);
  if (!o) return null;
  const id = int(o.id);
  const veh = int(obj(o.vehicle)?.id ?? o.vehicle_id);
  const sp = obj(o.start_position), lp = obj(o.last_position);
  const startAt = when(sp?.datetime) ?? when(o.start_datetime);
  if (!id || !veh || !startAt) return null;
  let endAt = when(lp?.datetime) ?? when(o.end_datetime);
  if (endAt && endAt.getTime() < startAt.getTime()) endAt = null;
  const secs = (v: unknown) => { const n = numOrNull(v); return n != null && n >= 0 ? Math.round(n) : null; };
  return {
    fleetlogId: id, fleetlogVehicleId: veh, startAt, endAt, finished: o.finished === true || o.finished === 1,
    startAddress: text(sp?.address ?? o.start_address, 200), endAddress: text(lp?.address ?? o.end_address, 200),
    distanceKm: numOrNull(o.distance), driveSeconds: secs(o.time), idleSeconds: secs(o.idling_time),
  };
}

// A page of trips: the rows read, and how many rows couldn't be read (FL-001 - a day with any is never "complete" and
// never shows "No Fleetlog trips").
export function readTrips(items: unknown[]): { trips: FlTrip[]; unreadable: number } {
  const trips = items.map(readTrip).filter((t): t is FlTrip => !!t);
  return { trips, unreadable: items.length - trips.length };
}

// ---------- our trucks ----------
export const normRego = (s: string | null | undefined) => (s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// A truck's rego: its register identifier, or the rego at the end of its name ("Tipper - DD50LV") - as receipts do.
export const truckRego = (t: { identifier: string | null; name: string }) => normRego(t.identifier || t.name.split(" - ").pop());
// Fleetlog vehicle -> our truck: exactly one active VEHICLE resource with the same rego; none or two -> not matched.
export function autoMatch(v: { licence: string | null; name: string }, trucks: { id: string; identifier: string | null; name: string }[]): string | null {
  const r = normRego(v.licence) || normRego(v.name.split(" - ").pop());
  if (r.length < 3) return null;
  const hits = trucks.filter((t) => truckRego(t) === r);
  return hits.length === 1 ? hits[0].id : null;
}
export const NOT_OURS = "NONE"; // the office's override: "not one of our trucks"
export const effectiveResource = (v: { autoResourceId: string | null; overrideResourceId: string | null }) =>
  v.overrideResourceId === NOT_OURS ? null : v.overrideResourceId ?? v.autoResourceId;

// ---------- matching trips to sign-ins ----------
export type FleetlogBadge = { status: "CONFIRMED" | "CHECK" | "NO_TRIPS" | "OPEN" | "UNCLEAR"; text: string; on: string | null; off: string | null };
export const UNCLEAR_BADGE: FleetlogBadge = { status: "UNCLEAR", text: "Fleetlog data unclear", on: null, off: null };
export const UNCLEAR_NOTE = " (Fleetlog data unclear)";
export type SignInSpan = { id: string; signInAt: Date; signOutAt: Date | null };
export type TripSpan = { startAt: Date; endAt: Date | null };

// The trips of one truck on one day are shared out between that truck's sign-ins that day: each trip goes to the
// sign-in its time overlaps most, else the nearest one (one sign-in -> every trip of the day is its). Then each
// sign-in compares its first trip start and last trip end with its sign-in / sign-out:
//   both within 15 min -> CONFIRMED "Confirmed by Fleetlog"; else CHECK "Check: Fleetlog truck on 6:42am - off 3:10pm";
//   no sign-out yet -> OPEN "Fleetlog: truck on 6:42am" (or CHECK if the start is already out by more than 15 min);
//   no trips -> NO_TRIPS "No Fleetlog trips".
// `dayEnd` closes an open sign-in's window for sharing trips out. `unclear` (FL-001): Fleetlog sent rows for that day
// that couldn't be read, so "no trips" can't be said - "Fleetlog data unclear" instead; CHECK and OPEN get
// " (Fleetlog data unclear)" added (FL-011); CONFIRMED stays as it is.
export function badgesFor(signIns: SignInSpan[], trips: TripSpan[], dayEnd: Date, tolMin = MATCH_TOLERANCE_MIN, unclear = false): Map<string, FleetlogBadge> {
  const out = new Map<string, FleetlogBadge>();
  const tol = tolMin * 60_000;
  const mine = new Map<string, TripSpan[]>(signIns.map((s) => [s.id, []]));
  for (const tr of trips) {
    const ts = tr.startAt.getTime(), te = (tr.endAt ?? tr.startAt).getTime();
    let best: string | null = null, bestScore = -Infinity;
    for (const s of signIns) {
      const ss = s.signInAt.getTime(), se = (s.signOutAt ?? dayEnd).getTime();
      // Overlapping: the overlap (bigger is better). Apart: minus the gap (nearer is better).
      const score = Math.min(te, se) - Math.max(ts, ss);
      if (score > bestScore) { bestScore = score; best = s.id; }
    }
    if (best) mine.get(best)!.push(tr);
  }
  for (const s of signIns) {
    const ts = mine.get(s.id)!;
    if (!ts.length) { out.set(s.id, unclear ? UNCLEAR_BADGE : { status: "NO_TRIPS", text: "No Fleetlog trips", on: null, off: null }); continue; }
    const first = new Date(Math.min(...ts.map((t) => t.startAt.getTime())));
    const ends = ts.map((t) => (t.endAt ?? t.startAt).getTime());
    const last = new Date(Math.max(...ends));
    const on = sydneyClock(first), off = sydneyClock(last);
    const startOk = Math.abs(first.getTime() - s.signInAt.getTime()) <= tol;
    // FL-011: on a day with unreadable rows a missing trip could be what's out - say so on CHECK / OPEN.
    const note = unclear ? UNCLEAR_NOTE : "";
    if (!s.signOutAt) {
      out.set(s.id, startOk
        ? { status: "OPEN", text: `Fleetlog: truck on ${on} (no sign-out yet)${note}`, on, off: null }
        : { status: "CHECK", text: `Check: Fleetlog truck on ${on}${note}`, on, off: null });
      continue;
    }
    const endOk = Math.abs(last.getTime() - s.signOutAt.getTime()) <= tol;
    out.set(s.id, startOk && endOk
      ? { status: "CONFIRMED", text: "Confirmed by Fleetlog", on, off }
      : { status: "CHECK", text: `Check: Fleetlog truck on ${on} - off ${off}${note}`, on, off });
  }
  return out;
}

// Which days a pull reads, newest first, at most CATCH_UP_DAYS back from `today` (today itself only on a Refresh):
// yesterday and the day before ALWAYS (FL-002), and any older day not yet final (read >= 24 h after it ended, with no
// unreadable rows).
export function daysToPull(today: string, complete: Set<string>, opts: { includeToday: boolean }): string[] {
  const out: string[] = [];
  if (opts.includeToday) out.push(today);
  for (let i = 1; i <= CATCH_UP_DAYS; i++) {
    const d = addDays(today, -i);
    if (i <= ALWAYS_REREAD_DAYS || !complete.has(d)) out.push(d);
  }
  return out;
}
