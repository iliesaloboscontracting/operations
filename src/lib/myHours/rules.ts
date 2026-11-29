// "My hours" (Ilies, 30 Nov 2026: "approve the my hours plan with share"): a crew member's own week of hours on their own
// phone, from the sign-in screen. The plain rules - no server imports (types only), so the page, the route and `npm test`
// share them. The hours are NEVER worked out here: the staff week is the Timesheets page's own person row
// (lib/timesheets.ts timesheetWeek - the approved snapshot for a locked week), a hire worker's the labour hire
// timesheet's (lib/labourHire/week.ts hireWeek over store.ts hireLines). This only picks the person's row and narrows it.
// Words, times and hours only - never a rate, a pay basis, an id or another person.
import { personKeyFor } from "../dayHours";
import type { TimesheetLine, TimesheetPerson, TravelLine, TipRunLine } from "../timesheets";

// ---------- who the pass is for ----------
// `R:<resourceId>` (a Labour-register person) or `H:<name>|<company>` (a hire worker, tidied like lib/dayHours.ts
// personKeyFor - the key payroll and the day-hours rule group by).
export type Me = { resourceId: string } | { hire: { name: string; company: string } };
export function passKeyFor(me: unknown): string | null {
  if (!me || typeof me !== "object") return null;
  const m = me as { resourceId?: unknown; hire?: { name?: unknown; company?: unknown } };
  if (typeof m.resourceId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(m.resourceId)) return `R:${m.resourceId}`;
  const name = typeof m.hire?.name === "string" ? m.hire.name : "", company = typeof m.hire?.company === "string" ? m.hire.company : "";
  if (name.trim().length < 2 || company.trim().length < 2 || name.length > 60 || company.length > 60) return null;
  return `H:${personKeyFor(null, name, company).slice("hire:".length)}`;
}
// The pass key -> the person key sign-ins, timesheets and payroll use (lib/dayHours.ts personKeyFor).
export const personKeyOfPass = (passKey: string) => (passKey.startsWith("R:") ? passKey.slice(2) : `hire:${passKey.slice(2)}`);
export const isHirePass = (passKey: string) => passKey.startsWith("H:");
// A hire pass's tidied name and company ("H:sam smith|advanced labour hire").
export function hireOfPass(passKey: string): { name: string; company: string } | null {
  if (!isHirePass(passKey)) return null;
  const rest = passKey.slice(2);
  const i = rest.lastIndexOf("|");
  return i > 0 ? { name: rest.slice(0, i), company: rest.slice(i + 1) } : null;
}

// ---------- the claim ----------
// A pass is given out only for a CONFIRMED, not removed sign-in that this phone itself made (a scan: the supervisor's
// QR, a site poster the supervisor has since confirmed, an office / yard / truck point) - never a tick-in by a
// supervisor or one the office added, never a rejected or removed one. A claim looks back this many days.
export const CLAIM_DAYS = 14;
export const SCAN_METHODS = ["SUPERVISOR_QR", "POSTER", "POINT"] as const;
export function claimable(a: { status: string; removedAt: Date | null; signInMethod: string; deviceId: string | null; signInAt: Date }, deviceId: string, now = new Date()): boolean {
  return a.status === "CONFIRMED" && !a.removedAt && (SCAN_METHODS as readonly string[]).includes(a.signInMethod) && a.deviceId === deviceId
    && now.getTime() - a.signInAt.getTime() <= CLAIM_DAYS * 86_400_000 && a.signInAt.getTime() <= now.getTime() + 60_000;
}

// ---------- the weeks shown ----------
// This week (Monday - Sunday, Sydney) and the 4 before it; nothing older, nothing ahead.
export const WEEKS_BACK = 4;
const addDays = (date: string, n: number) => new Date(new Date(date + "T00:00:00.000Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const allowedWeeks = (currentWeekStart: string) => Array.from({ length: WEEKS_BACK + 1 }, (_, i) => addDays(currentWeekStart, -7 * i));
// The week asked for: nothing = this week; anything outside the window (or not one of its Mondays) = null (refused).
export function pickWeek(requested: unknown, currentWeekStart: string): string | null {
  if (requested == null || requested === "") return currentWeekStart;
  return typeof requested === "string" && allowedWeeks(currentWeekStart).includes(requested) ? requested : null;
}
export const WINDOW_REFUSED = "Only this week and the last 4 weeks are shown here.";
export const NO_PASS = "Sign in on your supervisor's QR to see your hours here.";

// ---------- the status line ----------
export type MyStatus = "OPEN" | "APPROVED";
export const STATUS_TEXT: Record<MyStatus, string> = {
  OPEN: "Open – the office can still change it",
  APPROVED: "Approved by the office",
};
export const QUERY_TEXT = "Accounts have a question about this week – see the office";
// locked: the week's timesheet is approved (TimesheetWeek, not reopened). review: the person's LATEST PayWeekReview
// status for the week (APPROVED / QUERY), if any.
export function statusOf(locked: boolean, review: string | null | undefined) {
  const status: MyStatus = locked ? "APPROVED" : "OPEN";
  return { status, statusText: STATUS_TEXT[status], queryText: review === "QUERY" ? QUERY_TEXT : null };
}

// ---------- the narrow reply ----------
export type MyFlag = "CHANGED_BY_OFFICE" | "NO_SIGN_OUT" | "STILL_ON" | "TO_CONFIRM" | "OVERLAP" | "CHECK";
export const FLAG_TEXT: Record<MyFlag, string> = {
  CHANGED_BY_OFFICE: "Changed by the office",
  NO_SIGN_OUT: "No sign-out – tell your supervisor",
  STILL_ON: "Still signed in",
  TO_CONFIRM: "Waiting for your supervisor to confirm",
  OVERLAP: "Overlapped another sign-in – counted once",
  CHECK: "The office needs to check this",
};
export type MyLine = { kind: "SITE" | "TIP_RUN"; place: string; in: string; out: string | null; lunchMinutes: number; hours: number | null; flags: MyFlag[] };
export type MyTravel = { direction: "OUT" | "HOME"; place: string; start: string; end: string | null; hours: number | null; flags: MyFlag[] };
export type MyDay = { date: string; lines: MyLine[]; travel: MyTravel[]; note: string | null };
export type MyWeek = {
  name: string;
  weekStart: string;
  weekEnd: string;
  days: MyDay[];
  total: number; // worked hours - exactly the timesheet row's total
  travelTotal: number | null; // register staff only (null for a hire worker)
  status: MyStatus;
  statusText: string;
  queryText: string | null;
  prevWeek: string | null; // within the window, else null
  nextWeek: string | null;
};

// "6:30 am" / "3:00 pm" (lib/signin.ts sydneyTime, en-AU) -> "6:30" / "15:00". Anything else is left as it is.
export function to24h(t: string | null): string | null {
  if (t == null) return null;
  const m = t.replace(/[\s  ]+/g, " ").trim().match(/^(\d{1,2}):(\d{2})\s?([ap])\.?\s?m\.?$/i);
  if (!m) return t;
  let h = Number(m[1]) % 12;
  if (m[3].toLowerCase() === "p") h += 12;
  return `${h}:${m[2]}`;
}

const lineFlags = (l: TimesheetLine): MyFlag[] => [
  ...(l.changedByOffice ? (["CHANGED_BY_OFFICE"] as const) : []),
  ...(!l.out ? [l.onSite ? ("STILL_ON" as const) : ("NO_SIGN_OUT" as const)] : []),
  ...(l.status === "TO_CONFIRM" ? (["TO_CONFIRM"] as const) : []),
  ...(l.overlap ? (["OVERLAP"] as const) : []),
];
const siteLine = (l: TimesheetLine, clean: (s: string) => string): MyLine => ({
  kind: "SITE", place: clean(l.site), in: to24h(l.in)!, out: to24h(l.out), lunchMinutes: l.breakMinutes ?? 0, hours: l.hours, flags: lineFlags(l),
});
const tipLine = (r: TipRunLine, clean: (s: string) => string): MyLine => ({
  kind: "TIP_RUN", place: clean(r.site), in: to24h(r.start)!, out: to24h(r.end), lunchMinutes: 0, hours: r.hours,
  flags: [...(r.changedByOffice ? (["CHANGED_BY_OFFICE"] as const) : []), ...(r.flag ? (["CHECK"] as const) : [])],
});
const travelLine = (t: TravelLine, clean: (s: string) => string): MyTravel => ({
  direction: t.direction, place: clean(t.site), start: to24h(t.start)!, end: to24h(t.end), hours: t.hours,
  flags: [...(t.changedByOffice ? (["CHANGED_BY_OFFICE"] as const) : []), ...(t.flag && t.flag !== "NO_DRIVER" ? (["CHECK"] as const) : [])],
});

// One person's week from their timesheet row (staff: timesheetWeek's people[], hire: hireWeek's people[]). `person`
// undefined = no sign-ins that week. `clean` takes any amount out of a place name (lib/dailyLog/money.ts
// nameWithoutAmounts) - the reply is still checked with linkSafe as a whole.
export function myWeek(input: {
  name: string; weekStart: string; dates: string[]; currentWeekStart: string; person: TimesheetPerson | undefined; hire: boolean;
  locked: boolean; review: string | null | undefined; clean?: (s: string) => string;
}): MyWeek {
  const clean = input.clean ?? ((s: string) => s);
  const p = input.person;
  const days: MyDay[] = input.dates.map((date) => ({
    date,
    lines: [...(p?.days[date] ?? []).map((l) => siteLine(l, clean)), ...(p?.tipRuns?.[date] ?? []).map((r) => tipLine(r, clean))],
    travel: input.hire ? [] : (p?.travel[date] ?? []).map((t) => travelLine(t, clean)),
    note: p?.absences?.[date]?.label ?? null,
  }));
  const weeks = allowedWeeks(input.currentWeekStart);
  const i = weeks.indexOf(input.weekStart);
  return {
    name: input.name,
    weekStart: input.weekStart,
    weekEnd: input.dates[input.dates.length - 1] ?? input.weekStart,
    days,
    total: p?.total ?? 0,
    travelTotal: input.hire ? null : p?.travelTotal ?? 0,
    ...statusOf(input.locked, input.review),
    prevWeek: i >= 0 && i < weeks.length - 1 ? weeks[i + 1] : null,
    nextWeek: i > 0 ? weeks[i - 1] : null,
  };
}

// ---------- words ----------
const DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dayLabel(date: string, withYear = false) {
  const d = new Date(date + "T12:00:00Z");
  return `${DAY[d.getUTCDay()]} ${d.getUTCDate()} ${MONTH[d.getUTCMonth()]}${withYear ? ` ${d.getUTCFullYear()}` : ""}`;
}
// 8 -> "8.0 h", 7.5 -> "7.5 h", 7.75 -> "7.75 h".
export const hoursText = (h: number) => `${Number.isInteger(h) ? h.toFixed(1) : String(h)} h`;
export const lunchText = (m: number) => `${m} min lunch`;
export const timesText = (from: string, to: string | null) => `${from}–${to ?? "no sign-out"}`;
// A line's times: someone still signed in reads "still on", not "no sign-out".
export const lineTimes = (l: Pick<MyLine, "in" | "out" | "flags">) => (!l.out && l.flags.includes("STILL_ON") ? `${l.in}–still on` : timesText(l.in, l.out));
const TRAVEL_WORD = { OUT: "Travel to", HOME: "Travel home from" } as const;

// "Share my week": plain text built on the phone from the reply above - nothing else goes in it.
export function shareText(w: MyWeek): string {
  const out = [`${w.name} – week of ${dayLabel(w.weekStart, true)}`];
  for (const d of w.days) {
    const label = dayLabel(d.date);
    if (!d.lines.length && !d.travel.length) {
      out.push(`${label}  ${d.note ?? "–"}`);
      continue;
    }
    for (const l of d.lines) {
      const place = l.kind === "TIP_RUN" ? `Tip run – ${l.place}` : l.place;
      const bits = [label, place, lineTimes(l),...(l.kind === "SITE" && l.out ? [lunchText(l.lunchMinutes)] : []), l.hours == null ? "no hours yet" : hoursText(l.hours)];
      const notes = l.flags.filter((f) => f === "CHANGED_BY_OFFICE" || f === "NO_SIGN_OUT").map((f) => FLAG_TEXT[f].toLowerCase());
      out.push(bits.join("  ") + (notes.length ? ` (${notes.join(", ")})` : ""));
    }
    for (const t of d.travel) out.push([label, `${TRAVEL_WORD[t.direction]} ${t.place}`, timesText(t.start, t.end).replace("no sign-out", "not ended"), t.hours == null ? "no hours" : hoursText(t.hours)].join("  "));
    if (d.note) out.push(`${label}  ${d.note}`);
  }
  out.push(`Total ${hoursText(w.total)}${w.travelTotal ? ` (travel ${hoursText(w.travelTotal)})` : ""}`);
  out.push(`Status: ${w.statusText}`);
  if (w.queryText) out.push(w.queryText);
  return out.join("\n");
}

// ---------- the rate limit ----------
// A plain fixed window per key (the hours route: 60 a minute per pass; claims: per phone / per address). In memory -
// a restart forgets it, as the login throttle does.
export function hit(store: Map<string, { n: number; at: number }>, key: string, limit: number, windowMs = 60_000, now = Date.now()): boolean {
  const w = store.get(key);
  if (!w || now - w.at >= windowMs) {
    if (store.size > 5000) for (const [k, v] of store) if (now - v.at >= windowMs) store.delete(k);
    store.set(key, { n: 1, at: now });
    return true;
  }
  w.n += 1;
  return w.n <= limit;
}
