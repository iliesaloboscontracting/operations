// Calendar events (Ilies approved 1 Dec 2026: "i need to be able to manually enter jobs in the calender or events" ->
// "Events that aren't jobs"; who adds / edits: "Managers, Admins + Alex"). The plain rules - no server imports, so the
// calendar page, the API routes and `npm test` (rules.test.ts) read the same lists and checks.
//
// - An event is a site visit, dilapidation, induction, meeting, delivery, inspection or something else on a day. Any
//   number a day. No crew, no cost - it never goes on the board, a day sheet, Day Review, sign-ins or Tracking.
// - Who: Managers, Admins (the owner is one) and the coordinator add, change, cancel and restore. Everyone who reads
//   the calendar (Viewer and up, the coordinator) sees them.
// - Never deleted: cancelled with a reason, and can be restored. Every change is kept (CalendarEventChange).
// - No dollar figure anywhere - Viewers and the coordinator read the calendar: a "$" or a money phrase is refused.
import { assertNoMoney } from "../moneyGuard";
import { stripMoney } from "../dailyLog/money";
import { parseClock, TIME_TEXT_MAX } from "../shiftTimes";
import { UNSAFE_TEXT } from "../unsafeText";

export const EVENT_KINDS = ["SITE_VISIT", "DILAPIDATION", "INDUCTION", "MEETING", "DELIVERY", "INSPECTION", "OTHER"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];
export const KIND_LABEL: Record<EventKind, string> = {
  SITE_VISIT: "Site visit",
  DILAPIDATION: "Dilapidation",
  INDUCTION: "Induction",
  MEETING: "Meeting",
  DELIVERY: "Delivery",
  INSPECTION: "Inspection",
  OTHER: "Other",
};
export const isKind = (k: unknown): k is EventKind => typeof k === "string" && (EVENT_KINDS as readonly string[]).includes(k);

// Who may add / change / cancel / restore: exactly these roles, by name (the Building Agent is a MANAGER login).
export const EVENT_EDITOR_ROLES: readonly string[] = ["ADMIN", "MANAGER", "COORDINATOR"];
export const mayEditEvents = (role: string | null | undefined) => !!role && EVENT_EDITOR_ROLES.includes(role);

export const TITLE_MIN = 2;
export const TITLE_MAX = 120;
export const ADDRESS_MAX = 200;
export const NOTE_MAX = 1000;
export const REASON_MIN = 2;
export const REASON_MAX = 300;
export const DAYS_BACK = 366; // about a year back
export const DAYS_AHEAD = 731; // about two years ahead
export const CREATES_PER_DAY = 300; // per login per Sydney day - a runaway script can't fill the calendar

const DOLLAR = /[$＄﹩]/;
export const hasMoney = (s: string) => DOLLAR.test(s) || stripMoney(s).removed || !assertNoMoney(s);
export const MONEY_REFUSED = "Leave prices and amounts off - the calendar is seen by the whole office and the coordinator.";
// CE-001 (Ilies approved 1 Dec 2026): control, C1, zero-width, bidi and other invisible characters are refused before
// anything is tidied (lib/unsafeText.ts - the joiner U+200D is allowed so emoji work). A pasted tab or newline in a
// one-line box is tidied into a space.
export const UNSAFE_REFUSED = (label: string) => `${label} has characters that can't be saved (hidden or control characters).`;

export const isDay = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const dayWindow = (today: string) => ({ from: addDays(today, -DAYS_BACK), to: addDays(today, DAYS_AHEAD) });

// The fields a person sets - the snapshot the history compares.
export interface EventFields {
  date: string; // YYYY-MM-DD
  startTime: string | null;
  endTime: string | null;
  kind: EventKind;
  title: string;
  projectId: string | null;
  address: string | null;
  note: string | null;
}
export const FIELD_KEYS: readonly (keyof EventFields)[] = ["date", "startTime", "endTime", "kind", "title", "projectId", "address", "note"];
export const FIELD_LABEL: Record<keyof EventFields, string> = {
  date: "Date", startTime: "Start", endTime: "Finish", kind: "Type", title: "Title", projectId: "Project", address: "Address", note: "Note",
};

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const fail = (error: string) => ({ ok: false as const, error });

function oneLine(v: unknown, label: string, max: number, min = 0): Result<string | null> {
  if (v == null || v === "") return min > 0 ? fail(`${label} is needed.`) : { ok: true, value: null };
  if (typeof v !== "string") return fail(`${label} must be text.`);
  if (UNSAFE_TEXT.test(v)) return fail(UNSAFE_REFUSED(label));
  const t = v.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return min > 0 ? fail(`${label} is needed.`) : { ok: true, value: null };
  if (t.length < min) return fail(`${label} needs at least ${min} characters.`);
  if (t.length > max) return fail(`${label} is too long (${max} characters at most).`);
  if (hasMoney(t)) return fail(MONEY_REFUSED);
  return { ok: true, value: t };
}

function multiLine(v: unknown, label: string, max: number): Result<string | null> {
  if (v == null || v === "") return { ok: true, value: null };
  if (typeof v !== "string") return fail(`${label} must be text.`);
  if (UNSAFE_TEXT.test(v)) return fail(UNSAFE_REFUSED(label));
  const t = v.replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim();
  if (!t) return { ok: true, value: null };
  if (t.length > max) return fail(`${label} is too long (${max} characters at most).`);
  if (hasMoney(t)) return fail(MONEY_REFUSED);
  return { ok: true, value: t };
}

function time(v: unknown, label: string): Result<string | null> {
  if (v == null || v === "") return { ok: true, value: null };
  if (typeof v !== "string") return fail(`${label} time must be text, like "7am" or "3:30pm".`);
  const t = v.trim();
  if (!t) return { ok: true, value: null };
  if (t.length > TIME_TEXT_MAX) return fail(`${label} time is too long - use something like "7am" or "3:30pm".`);
  if (parseClock(t) == null) return fail(`${label} time isn't clear - use something like "7am", "3:30pm" or "15:30".`);
  return { ok: true, value: t };
}

// A whole event from a create body: every field checked; the project's existence is checked by the store.
export function checkEvent(body: Record<string, unknown>, today: string): Result<EventFields> {
  const date = body.date;
  if (!isDay(date)) return fail("Pick a date.");
  const w = dayWindow(today);
  if (date < w.from || date > w.to) return fail("That date is too far away - events go from a year back to two years ahead.");
  if (!isKind(body.kind)) return fail("Pick what kind of event it is.");
  const title = oneLine(body.title, "Title", TITLE_MAX, TITLE_MIN);
  if (!title.ok) return title;
  const start = time(body.startTime, "Start");
  if (!start.ok) return start;
  const end = time(body.endTime, "Finish");
  if (!end.ok) return end;
  if (start.value && end.value && parseClock(start.value) === parseClock(end.value)) return fail("The finish is the same as the start - leave the finish blank, or change it.");
  if (end.value && !start.value) return fail("Add a start time too, or leave the finish blank.");
  const address = oneLine(body.address, "Address", ADDRESS_MAX);
  if (!address.ok) return address;
  const note = multiLine(body.note, "Note", NOTE_MAX);
  if (!note.ok) return note;
  const projectId = body.projectId == null || body.projectId === "" ? null : body.projectId;
  if (projectId !== null && (typeof projectId !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(projectId))) return fail("That project isn't one we know.");
  return {
    ok: true,
    value: { date, startTime: start.value, endTime: end.value, kind: body.kind, title: title.value!, projectId, address: address.value, note: note.value },
  };
}

// An edit: the current values with what was sent laid over them, checked as a whole. Only the keys in FIELD_KEYS.
export function checkEdit(current: EventFields, body: Record<string, unknown>, today: string): Result<EventFields> {
  const merged: Record<string, unknown> = { ...current };
  for (const k of FIELD_KEYS) if (k in body) merged[k] = body[k];
  // An event already in the past more than a year ago keeps its date if the date isn't being changed.
  if (!("date" in body)) {
    const r = checkEvent({ ...merged, date: today }, today);
    return r.ok ? { ok: true, value: { ...r.value, date: current.date } } : r;
  }
  return checkEvent(merged, today);
}

// The fields that differ, as { before, after } of just those keys - null when nothing changed.
export function diffFields(before: EventFields, after: EventFields): { before: Partial<EventFields>; after: Partial<EventFields> } | null {
  const b: Partial<EventFields> = {}, a: Partial<EventFields> = {};
  let n = 0;
  for (const k of FIELD_KEYS) {
    if ((before[k] ?? null) !== (after[k] ?? null)) {
      (b as Record<string, unknown>)[k] = before[k] ?? null;
      (a as Record<string, unknown>)[k] = after[k] ?? null;
      n++;
    }
  }
  return n ? { before: b, after: a } : null;
}

export function checkReason(v: unknown): Result<string> {
  const r = oneLine(v, "Reason", REASON_MAX, REASON_MIN);
  if (!r.ok) return r;
  return { ok: true, value: r.value! };
}

// The conditional write's guard: the edit was made against what the person last saw.
export const sameStamp = (expected: unknown, actual: Date) => typeof expected === "string" && expected === actual.toISOString();
export const CHANGED = "This event just changed - it has been reloaded. Check it and try again.";

// What the page gets for an event. No money, no crew, no cost.
export interface CalendarEventDTO {
  id: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  kind: EventKind;
  kindLabel: string;
  title: string;
  projectId: string | null;
  projectName: string | null;
  address: string | null;
  note: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  cancelled: boolean;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
}
export interface CalendarEventChangeDTO {
  id: string;
  at: string;
  byName: string;
  action: "CREATED" | "EDITED" | "CANCELLED" | "RESTORED";
  before: Partial<EventFields> | null;
  after: Partial<EventFields> | null;
  reason: string | null;
}

// Earliest first on a day: timed events by their start, then untimed ones, then by title.
export function sortEvents<T extends { date: string; startTime: string | null; title: string }>(list: readonly T[]): T[] {
  const mins = (e: T) => parseClock(e.startTime) ?? 24 * 60 + 1;
  return [...list].sort((a, b) => a.date.localeCompare(b.date) || mins(a) - mins(b) || a.title.localeCompare(b.title));
}

// "7am", "7am - 9am" or "" - the time words shown on a pill.
export const timeWords = (e: { startTime: string | null; endTime: string | null }) =>
  e.startTime ? (e.endTime ? `${e.startTime} – ${e.endTime}` : e.startTime) : "";
