// "My hours" (Ilies, 30 Nov 2026: "approve the my hours plan with share"): a crew member's own week of hours on their own
// phone, from the sign-in screen. The plain rules - no server imports (types only), so the page, the route and `npm test`
// share them. The hours are NEVER worked out here: the week is the Timesheets page's own person row (lib/timesheets.ts
// timesheetWeek - the approved snapshot for a locked week). This only picks the person's row and narrows it.
// Words, times and hours only - never a rate, a pay basis, an id or another person.
//
// Who (Ilies, 30 Nov 2026): every Labour-register person - "Anyone within the system is considered Lobos staff,
// irrespective of how they're employed" (employees, ABN contractors, salaried, office staff, drivers - nothing here
// filters by engagement, pay basis or category). Labour hire who type their name and company (no register person) never
// get My hours: "the hire worker is never going to have access to the app ... they will never see those timesheets".
import type { TimesheetLine, TimesheetPerson, TravelLine, TipRunLine } from "../timesheets";

// ---------- who the pass is for ----------
// `R:<resourceId>` - a Labour-register person only. A typed-name hire worker (no resourceId) has no pass key.
export function passKeyFor(me: unknown): string | null {
  if (!me || typeof me !== "object") return null;
  const id = (me as { resourceId?: unknown }).resourceId;
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? `R:${id}` : null;
}
// The pass key -> the register person's id.
export const resourceIdOfPass = (passKey: string) => (/^R:[A-Za-z0-9_-]{1,64}$/.test(passKey) ? passKey.slice(2) : null);

// ---------- the claim ----------
// Ilies, 30 Nov 2026: "supervisor QR only for the hours pass". A pass is given out only for a sign-in this phone made by
// scanning a supervisor's live QR (the supervisor / hand-over link's 30-second code - signInMethod SUPERVISOR_QR), not
// removed or rejected. Never an office / yard / truck point or a site poster (fixed QRs - a photo of one is enough), even
// once confirmed; never a tick-in by a supervisor or one the office added. A claim looks back this many days.
// MH-002 (Ilies, 30 Nov 2026: "approve MH-002"): (a) only a sign-in where the person was on that job's board
// allocation (`allocated` - the travel pass's rule too); (b) no pass for a phone that signed in MORE than 2 different
// people on supervisor QRs in the last 30 days, this person included. The sign-in itself is never affected.
export const CLAIM_DAYS = 14;
export const PASS_METHOD = "SUPERVISOR_QR";
export const DEVICE_PEOPLE_DAYS = 30;
export const DEVICE_PEOPLE_MAX = 2;
// A sign-in that can stand behind a pass: CONFIRMED, not removed, on a supervisor's QR, allocated, from this phone.
export const passSignIn = (a: { status: string; removedAt: Date | null; signInMethod: string; deviceId: string | null; allocated: boolean }, deviceId: string) =>
  a.status === "CONFIRMED" && !a.removedAt && a.signInMethod === PASS_METHOD && a.allocated === true && a.deviceId === deviceId;
// ...and recent enough to claim a pass from.
export function claimable(a: { status: string; removedAt: Date | null; signInMethod: string; deviceId: string | null; allocated: boolean; signInAt: Date }, deviceId: string, now = new Date()): boolean {
  return passSignIn(a, deviceId) && now.getTime() - a.signInAt.getTime() <= CLAIM_DAYS * 86_400_000 && a.signInAt.getTime() <= now.getTime() + 60_000;
}
// (b): the different people (person keys - lib/dayHours.ts personKeyFor) this phone signed in on supervisor QRs in the
// last DEVICE_PEOPLE_DAYS days, with this person added - more than DEVICE_PEOPLE_MAX = a shared phone, no pass.
export const tooManyPeopleOnPhone = (personKeys: readonly string[], thisPerson: string) =>
  new Set([...personKeys, thisPerson]).size > DEVICE_PEOPLE_MAX;
// The sign-in reply's decision, all in one place (the database only supplies the phone's people).
export function mayGetPass(s: { method: string; resourceId: string | null; deviceIdOk: boolean; allocated: boolean; phonePeople: readonly string[] }): boolean {
  return s.method === PASS_METHOD && !!s.resourceId && s.deviceIdOk && s.allocated === true && !tooManyPeopleOnPhone(s.phonePeople, s.resourceId);
}

// MH-010 (Ilies approved 30 Nov 2026: "approve MH-009, MH-010"): a fresh device id per sign-in would get round the
// per-phone rule, so ONE scan's ticket (lib/signin.ts makeTicket - 15 minutes) gives hours passes to at most 2 different
// people. Counted per sha256 of the ticket (never per address - site wifi and phone carriers share one), in memory. The
// sign-in itself is always saved; only the pass is held back. Entries go once the ticket's life is over.
export const TICKET_PEOPLE_MAX = 2;
export const TICKET_LIFE_MS = 15 * 60_000;
export type TicketPeople = Map<string, { people: Set<string>; at: number }>;
// true = this person may have a pass on this ticket (and is now counted on it); false = the ticket already gave passes to
// 2 other people. The same person again is always fine.
export function ticketAllows(store: TicketPeople, ticketHash: string, person: string, now = Date.now()): boolean {
  for (const [k, v] of store) if (now - v.at > TICKET_LIFE_MS) store.delete(k); // bounded: only live tickets stay
  const e = store.get(ticketHash);
  if (!e) {
    store.set(ticketHash, { people: new Set([person]), at: now });
    return true;
  }
  if (e.people.has(person)) return true;
  if (e.people.size >= TICKET_PEOPLE_MAX) return false;
  e.people.add(person);
  return true;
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
  travelTotal: number; // regional travel - its own total, never in `total`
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

// One person's week from their timesheet row (timesheetWeek's people[]). `person` undefined = no sign-ins that week.
// `clean` takes any amount out of a place name (lib/dailyLog/money.ts nameWithoutAmounts) - the reply is still checked
// with linkSafe as a whole.
export function myWeek(input: {
  name: string; weekStart: string; dates: string[]; currentWeekStart: string; person: TimesheetPerson | undefined;
  locked: boolean; review: string | null | undefined; clean?: (s: string) => string;
}): MyWeek {
  const clean = input.clean ?? ((s: string) => s);
  const p = input.person;
  const days: MyDay[] = input.dates.map((date) => ({
    date,
    lines: [...(p?.days[date] ?? []).map((l) => siteLine(l, clean)), ...(p?.tipRuns?.[date] ?? []).map((r) => tipLine(r, clean))],
    travel: (p?.travel[date] ?? []).map((t) => travelLine(t, clean)),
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
    travelTotal: p?.travelTotal ?? 0,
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
// A plain fixed window per key (the hours route: reads per pass and per address, claims per phone and per address -
// MH-004). In memory -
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
