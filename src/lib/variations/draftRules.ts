// Variation docket drafts (Ilies, 14 Dec 2026: "allow drafts varitation dockets to be filled out incase the buiklder is
// unavailable.. allow unlimited amount of drafts" - "the builder" is the client who signs on the supervisor's phone). The
// plain rules: no server imports, so the phone screen, the server and `npm test` (drafts.test.ts) read the same ones.
//
// - A draft is what's filled in so far, however incomplete - only the job is needed. It has no docket number, makes no
//   alert and no office to-do, and touches no hours or costs. It becomes a docket only when it's signed and sent
//   (store.ts sendDocket - the same checks as any docket).
// - NO SIGNATURE IS EVER KEPT IN A DRAFT: the content below is built field by field from a fixed list, so anything else
//   a phone sends (a signature included) is left out. Both people sign when the docket is finished.
// - No limit on how many a person can have waiting. What's limited: each request, and how many NEW ones a person starts in
//   a Sydney day (500 - a stuck phone or a leaked link, not a person; the owner is told once at more than 100) - VDR-004.
// - Amounts are refused, as on a docket. Draft text is untrusted data - shown as text, never acted on.
import { UNSAFE_TEXT } from "../unsafeText";
import { linkLabel, stripMoney } from "../dailyLog/money";
import { isOwner } from "../owner";
import { assertNoMoney } from "../moneyGuard";
import type { SignLinkStateDTO } from "./signLinkRules";
import { LIMITS, LOADS, MONEY_REFUSED, TICKS, UNITS, clockMinutes, hasMoney, line, lines, parseDocketNo, r2, tickLabel, type LinkJobDTO } from "./rules";

export const DRAFT_LIMITS = {
  bodyBytes: 128 * 1024, // one save: every box full is about 25,000 characters - well under this even in a 3-byte script
  sendBytes: 1024 * 1024, // a docket's Send (VDR-011): the words and two signatures (200 KB each, about 270 KB as sent) - under 700 KB at the very most
  changesPerMinute: 60, // start / save / discard, per person - a person saves by hand, a few a minute at most
  readsPerMinute: 120, // list / show more / open, per person
  startedPerDay: 500, // NEW drafts a person a Sydney day (VDR-004, Ilies approved 14 Dec 2026) - saving one that exists, and sending a docket, never count
  tellOwnerOver: 100, // started in a day by one person: the owner is told, once that day
  page: 20, // drafts shown at a time - "Show more" for the rest, and the screen says how many there are
} as const;

export const DRAFT_STATUSES = ["OPEN", "SENT", "DISCARDED"] as const;

// ---------- the words ----------

export const DRAFT_CHANGED = "This draft was changed on another phone - open it again.";
export const DRAFT_GONE = "That draft isn't on this link.";
export const DRAFT_DISCARDED = "This draft was discarded.";
export const draftSent = (number: string | null) => (number ? `This draft has already been sent - it's ${number}.` : "This draft has already been sent.");
export const docketSent = (number: string) => `That docket has already been sent - it's ${number}.`;
export const DRAFT_DAY_FULL = "That's 500 new drafts today - call the office. Drafts you already have still save and send.";
// The phone's mark for this form can't be used again (VDR-006): the phone takes a new one and tries once more by itself.
export const FORM_KEY_USED = "That didn't go through - tap it again.";
export const JOB_CANCELLED = "This job was cancelled.";
export const DRAFT_JOB_FIXED = "This draft stays on its own job now. Start a new docket for a different job.";
export const DRAFT_NOT_ALLOWED = "That job isn't one you can start a docket for today.";
export const DRAFT_TOO_BIG = "That's too much for one draft - shorten it, or call the office.";
export const DRAFT_TOO_FAST = "Too many tries - wait a minute. What you typed is still here.";
export const DRAFT_PHOTO_GONE = "A photo couldn't be found - take it off and add it again.";

// ---------- what's in one ----------

export type DraftTask = { description: string; men: number | null; start: string | null; finish: string | null; hours: number | null }; // hours: only when typed by hand
export type DraftItem = { quantity: number | null; unit: string; type: string; comment: string };
export type DraftContent = {
  v: 1; ticks: string[]; otherText: string; tasks: DraftTask[]; items: DraftItem[]; note: string; photoIds: string[];
  customerName: string; customerPosition: string; lobosPosition: string; replaces: number | null;
};
const ID = /^[a-z0-9]{10,40}$/;
export const isDraftId = (v: unknown): v is string => typeof v === "string" && ID.test(v);
// The phone's own mark for one opening of the form. The same first save sent twice is one draft; and a form whose save
// got through but whose reply didn't isn't told "changed on another phone" about its own save.
export const formKeyOf = (v: unknown): string | null => (typeof v === "string" && /^[A-Za-z0-9-]{16,64}$/.test(v) ? v : null);

const obj = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const blank = (v: unknown) => v == null || v === "";
const isUnit = (u: unknown): u is string => u === LOADS || UNITS.some((x) => x.key === u);
const clock = (v: unknown) => (typeof v === "string" && clockMinutes(v) !== null ? v.trim().padStart(5, "0") : null);

// Hidden characters (zero-width, bidi marks - they come along with text pasted from a message) taken out, so nothing a
// person can't see stops a save. The phone does this before it sends; the server refuses any that are left.
export const tidyHidden = (s: string) => s.replace(new RegExp(UNSAFE_TEXT.source, "gu"), "");

// A draft from the phone, checked. Unlike a docket, anything may be missing and a number may be one the docket won't
// take yet (99 men) - Send says so. What IS there is never quietly cut or dropped: too long, an amount or a hidden
// character is refused by name, and the phone keeps what was typed.
export function parseDraft(b: Record<string, unknown>): DraftContent | { error: string } {
  const typed: string[] = [];
  let bad: string | null = null;
  const fail = (e: string) => { bad ??= e; };
  const text = (v: unknown, label: string, max: number, multi = false): string => {
    if (blank(v)) return "";
    if (typeof v !== "string") { fail(`${label}: words only.`); return ""; }
    if (UNSAFE_TEXT.test(v)) { fail(`${label}: there's a hidden character in it - clear that box and type it again.`); return ""; }
    const s = (multi ? lines : line)(v, max + 1);
    if (s.length > max) { fail(`${label}: at most ${max} characters.`); return ""; }
    typed.push(s);
    return s;
  };
  const number = (v: unknown, label: string, max: number, whole = false): number | null => {
    if (blank(v)) return null;
    const n = num(v);
    if (n === null || n < 0 || n > max || (whole && !Number.isInteger(n))) { fail(`${label}: a ${whole ? "whole " : ""}number.`); return null; }
    return r2(n);
  };
  const time = (v: unknown, label: string): string | null => {
    if (blank(v)) return null;
    const t = clock(v);
    if (!t) fail(`${label}: a time like 07:30.`);
    return t;
  };
  const list = (v: unknown, max: number, error: string): unknown[] => {
    const xs = Array.isArray(v) ? v : [];
    if (xs.length > max) fail(error);
    return xs.slice(0, max);
  };

  const rawTicks = list(b.ticks, 50, "Tick from the list.");
  if (rawTicks.some((t) => !TICKS.some((x) => x.key === t))) fail("Tick from the list.");
  const tasks = list(b.tasks, LIMITS.tasks, `At most ${LIMITS.tasks} task rows.`).map((x, i): DraftTask => {
    const t = obj(x), row = `Task ${i + 1}`;
    return {
      description: text(t.description, row, LIMITS.description, true), men: number(t.men, `${row}, men`, 99, true),
      start: time(t.start, `${row}, start`), finish: time(t.finish, `${row}, finish`), hours: number(t.hours, `${row}, total hours`, 999_999),
    };
  });
  const items = list(b.items, LIMITS.items, `At most ${LIMITS.items} load rows.`).map((x, i): DraftItem => {
    const t = obj(x), row = `Load row ${i + 1}`;
    const unit = blank(t.unit) ? LOADS : t.unit;
    if (!isUnit(unit)) fail(`${row}: that unit isn't on the list.`);
    return { quantity: number(t.quantity, `${row}, how many`, 999_999_999), unit: isUnit(unit) ? unit : LOADS, type: text(t.type, `${row}, material`, LIMITS.type), comment: text(t.comment, `${row}, comments`, LIMITS.comment) };
  });
  const rawPhotos = list(b.photoIds, 100, `At most ${LIMITS.photos} photos.`);
  if (rawPhotos.some((p) => !isDraftId(p))) fail(DRAFT_PHOTO_GONE);
  const photoIds = [...new Set(rawPhotos.filter(isDraftId))];
  if (photoIds.length > LIMITS.photos) fail(`At most ${LIMITS.photos} photos.`);
  const replaces = blank(b.replaces) ? null : parseDocketNo(b.replaces);
  if (!blank(b.replaces) && replaces === null) fail("Which docket does it replace? e.g. V-0012");

  const out: DraftContent = {
    v: 1, ticks: TICKS.map((t) => t.key).filter((k) => rawTicks.includes(k)), otherText: text(b.otherText, "\"Other\"", LIMITS.otherText), tasks, items,
    note: text(b.note, "The note", LIMITS.note, true), photoIds,
    customerName: text(b.customerName, "The client's name", LIMITS.name), customerPosition: text(b.customerPosition, "The client's position", LIMITS.position),
    lobosPosition: text(b.lobosPosition, "Your position", LIMITS.position), replaces,
  };
  if (bad) return { error: bad };
  if (typed.some(hasMoney)) return { error: MONEY_REFUSED };
  return out;
}

// A saved draft read back, cleaned again: never throws, never hands back an amount or a hidden character, and only the
// fields above. (What the app saved comes back exactly as it was saved.)
export function readDraft(json: string): DraftContent {
  let b: Record<string, unknown> = {};
  try { b = obj(JSON.parse(json)); } catch { /* unreadable = an empty draft on its job */ }
  const text = (v: unknown, max: number, multi = false) => {
    if (typeof v !== "string") return "";
    const s = (multi ? lines : line)(tidyHidden(v), max);
    return hasMoney(s) ? stripMoney(s).text.replace(/[$＄﹩]/g, "").slice(0, max) : s;
  };
  const number = (v: unknown, max: number) => { const n = num(v); return n === null || n < 0 || n > max ? null : r2(n); };
  const arr = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);
  return {
    v: 1, ticks: TICKS.map((t) => t.key).filter((k) => Array.isArray(b.ticks) && b.ticks.includes(k)), otherText: text(b.otherText, LIMITS.otherText),
    tasks: arr(b.tasks, LIMITS.tasks).map((t) => ({ description: text(t.description, LIMITS.description, true), men: number(t.men, 99), start: clock(t.start), finish: clock(t.finish), hours: number(t.hours, 999_999) })),
    items: arr(b.items, LIMITS.items).map((t) => ({ quantity: number(t.quantity, 999_999_999), unit: isUnit(t.unit) ? t.unit : LOADS, type: text(t.type, LIMITS.type), comment: text(t.comment, LIMITS.comment) })),
    note: text(b.note, LIMITS.note, true), photoIds: Array.isArray(b.photoIds) ? b.photoIds.filter(isDraftId).slice(0, LIMITS.photos) : [],
    customerName: text(b.customerName, LIMITS.name), customerPosition: text(b.customerPosition, LIMITS.position), lobosPosition: text(b.lobosPosition, LIMITS.position),
    replaces: parseDocketNo(b.replaces),
  };
}

// One line for the list: "Extra partition wall, level 2 · 2 tasks · 1 load row · 3 photos".
export function draftSummary(c: DraftContent): string {
  const n = (k: number, one: string, many = `${one}s`) => (k ? `${k} ${k === 1 ? one : many}` : "");
  const first = c.tasks.map((t) => t.description.split("\n")[0].trim()).find(Boolean) ?? "";
  const what = first.length > 70 ? `${first.slice(0, 67).trimEnd()}...` : first || c.ticks.map(tickLabel).join(", ");
  return [what, n(c.tasks.length, "task"), n(c.items.length, "load row"), n(c.photoIds.length, "photo")].filter(Boolean).join(" · ") || "Nothing filled in yet";
}

// ---------- whose it is ----------

// Started on a hand-over link (a one-day link): who may finish it if the stand-in has no supervisor link of their own.
// `people` = the people on that job who hold a live SUPERVISOR link. The one who handed over is the narrowest answer
// (lib/signin.ts createHandover keeps "<name> (site)" when a supervisor did it); when the office handed over, it's the
// job's own supervisor(s). Never the stand-in, and never anyone who isn't on that job.
export function backupsFor(people: { id: string; name: string }[], standInId: string | null, handedOverBy: string | null): string[] {
  const others = people.filter((p) => p.id !== standInId);
  const gave = others.filter((p) => handedOverBy === `${p.name} (site)`);
  return [...new Set((gave.length ? gave : others).map((p) => p.id))];
}

// ---------- the list's place ----------

// "Show more": the last row shown - newest saved first, then by id.
export const cursorOf = (r: { savedAt: Date; id: string }) => `${r.savedAt.getTime()}_${r.id}`;
export function parseCursor(v: unknown): { at: Date; id: string } | null {
  const m = typeof v === "string" ? /^(\d{10,15})_([a-z0-9]{10,40})$/.exec(v) : null;
  return m ? { at: new Date(Number(m[1])), id: m[2] } : null;
}

// ---------- what a link gets back ----------

// signLink: the draft's latest "Send to client to sign" link (signLinkRules.ts) - WITH_CLIENT locks it. null = none.
export type DraftRowDTO = { id: string; version: number; projectKey: string; project: string; day: string; night: boolean; savedAt: string; summary: string; startedBy: string | null; signLink: SignLinkStateDTO | null };
export type DraftListDTO = { rows: DraftRowDTO[]; total: number; next: string | null };
export type DraftSavedDTO = { id: string; version: number; savedAt: string };
export type DraftOpenDTO = DraftSavedDTO & {
  job: LinkJobDTO; jobLocked: boolean; // locked: the job is outside the days a docket can be started for - it can't be switched
  startedBy: string | null; // another person's (a hand-over's) - else null
  startedAt: string; jobCancelled: boolean; content: DraftContent; // jobCancelled: it can still be signed and sent (VDR-007)
  signLink: SignLinkStateDTO | null; // WITH_CLIENT: read only on the phone until the link is cancelled or answered
};
export const personLabel = (name: string) => linkLabel(name, "the stand-in");

// ---------- the office ----------

// "Unsigned drafts" on /variations (Ilies, 14 Dec 2026: "yes to all 4"): the owner and the project coordinator, nobody
// else - not a Manager, not another Admin, never the Building Agent login (whatever role it has).
export const maySeeDrafts = (u: { role: string; email: string }, agentEmail: string) =>
  u.email.trim().toLowerCase() !== agentEmail.toLowerCase() && (isOwner(u.email) || u.role === "COORDINATOR");

const SYDNEY_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" });
// How many days ago it was started, by the Sydney calendar (today = 0).
export const draftAge = (started: Date, now: Date) => Math.max(0, Math.round((Date.parse(SYDNEY_DAY.format(now)) - Date.parse(SYDNEY_DAY.format(started))) / 86_400_000));

export type OfficeDraftRowDTO = {
  // version + projectKey: for "Send to client to sign" (one project a link); signLink: its latest link, null = none
  id: string; version: number; projectKey: string; signLink: SignLinkStateDTO | null; project: string; day: string; night: boolean; supervisor: string; standIn: boolean; // standIn: started on a hand-over link
  savedBy: string; startedAt: string; savedAt: string; ageDays: number; summary: string;
  office: boolean; // prepared in the office (16 Dec 2026) - the owner / coordinator open and change it; supervisor = "Prepared in the office by <name>"
};
export type OfficeDraftListDTO = { rows: OfficeDraftRowDTO[]; total: number; next: string | null; signLinks: boolean; signer?: string; officeDrafts?: boolean }; // officeDrafts: "New variation docket" in the office is on // signLinks: "Send to client to sign" is on
export type OfficeDraftDTO = OfficeDraftRowDTO & Omit<DraftContent, "v" | "photoIds" | "replaces" | "tasks"> & {
  job: LinkJobDTO; jobCancelled: boolean; photos: number; replaces: string | null; hours: number; tasks: (DraftTask & { hoursCalc: number | null; edited: boolean })[];
};

// ---------- the reminder ----------

// One reminder a draft, ever (Ilies, 14 Dec 2026: "3 days is fine"): 3 full days after it was last saved, 7am to 5pm
// Sydney. Sending it is draftReminder.ts. VARIATION_DRAFT_REMINDER=off stops it.
export const REMIND_AFTER_MS = 3 * 24 * 3_600_000;
export const draftRemindersOn = (env: Record<string, string | undefined> = process.env) => (env.VARIATION_DRAFT_REMINDER ?? "").trim().toLowerCase() !== "off";
export function inReminderHours(now: Date): boolean {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Sydney", hour: "2-digit", hourCycle: "h23" }).format(now));
  return h >= 7 && h < 17;
}
export type DraftAlert = { title: string; body: string; url: string; tag: string };
// The words on the lock screen: the project and the day, never what was typed in the docket, never an amount.
export function reminderAlert(due: { projectName: string; day: string }[]): DraftAlert | null {
  if (!due.length) return null;
  const msg = (body: string): DraftAlert => ({ title: "Variation docket not signed yet", body: body.slice(0, 170), url: "?go=variation", tag: "variation-drafts" });
  const on = new Date(`${due[0].day}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
  const name = linkLabel(due[0].projectName, "");
  const one = msg(`${name ? `${name.slice(0, 80)} - variation` : "A variation"} docket from ${on} still needs the client's signature.`);
  const m = due.length > 1 ? msg(`${due.length} variation dockets still need the client's signature`) : one;
  return assertNoMoney(JSON.stringify(m)) && !hasMoney(m.body) ? m : msg("A variation docket still needs the client's signature.");
}

// VDR-004: the owner's one alert a day about a person starting a lot of drafts. Their name and a count - no amounts.
export function manyDraftsAlert(name: string): DraftAlert {
  const m: DraftAlert = { title: "A lot of variation docket drafts", body: `${linkLabel(name, "Someone").slice(0, 80)} has started more than ${DRAFT_LIMITS.tellOwnerOver} drafts today.`, url: "/variations#unsigned-drafts", tag: "variation-drafts-many" };
  return assertNoMoney(JSON.stringify(m)) && !hasMoney(m.body) ? m : { ...m, body: `Someone has started more than ${DRAFT_LIMITS.tellOwnerOver} drafts today.` };
}

// "Draft started 14/12/2026, signed 16/12/2026" - only when the draft was started on an earlier day than it was signed.
export const startedEarlier = (startedDay: string, signedDay: string) => startedDay < signedDay;
