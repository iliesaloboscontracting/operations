// Site sign-in / sign-out (19 Oct 2026) - the shared rules.
//
// Two ways a crew member's phone gets to the sign-in page:
//   - the supervisor's QR: a code made from (job, link, 30-second window)
//     and signed with AUTH_SECRET. It changes every 30 seconds, so a photo of
//     it is useless a minute later - scanning it proves they were there.
//   - the site poster's QR: a fixed secret (only its hash is stored, like
//     every other link). Anyone with a photo of it could use it, so those
//     sign-ins wait for the site supervisor to confirm.
// Scanning either gives the phone a short "ticket" (15 minutes) to pick their
// name and sign in or out with - the QR itself has usually changed by then.
import { createHmac, timingSafeEqual } from "crypto";
import { prisma } from "./prisma";
import { todaySydney } from "./today";
import { hashSecret, newLinkSecret } from "./siteLinks";
import { fromSydneyLocal, parseClock, TIME_TEXT_MAX } from "./shiftTimes";
import { jobStartAt } from "./signinFlags";

const WINDOW_MS = 30_000;
const TICKET_MS = 15 * 60_000;

function key() {
  const s = process.env.AUTH_SECRET;
  if (!s || s.length < 16) throw new Error("AUTH_SECRET is missing or too short.");
  return `${s}:site-signin`;
}
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const unb64 = (s: string) => Buffer.from(s, "base64url").toString("utf8");
const mac = (s: string) => createHmac("sha256", key()).update(s).digest("base64url").slice(0, 22);
function sign(payload: string) {
  return `${b64(payload)}.${mac(payload)}`;
}
function unsign(token: unknown): string | null {
  if (typeof token !== "string" || token.length > 400) return null;
  const [p, m] = token.split(".");
  if (!p || !m) return null;
  const payload = unb64(p);
  const want = Buffer.from(mac(payload));
  const got = Buffer.from(m);
  return want.length === got.length && timingSafeEqual(want, got) ? payload : null;
}

// --- the supervisor's changing QR --------------------------------------------
export function rotatingCode(jobId: string, linkId: string, now = Date.now()) {
  return sign(`Q|${jobId}|${linkId}|${Math.floor(now / WINDOW_MS)}`);
}
// Accepts this window and the two before it (up to ~90s old), so a scan just
// as the code changes still works.
export function readRotatingCode(code: unknown, now = Date.now()) {
  const p = unsign(code);
  if (!p) return null;
  const [kind, jobId, linkId, w] = p.split("|");
  if (kind !== "Q" || !jobId || !linkId) return null;
  const age = Math.floor(now / WINDOW_MS) - Number(w);
  return age >= 0 && age <= 2 ? { jobId, linkId } : null;
}
export const ROTATE_SECONDS = WINDOW_MS / 1000;

// --- the ticket a scan gives the phone --------------------------------------
// POINT: a fixed office / yard / truck QR - no job; the ticket's one "job id"
// is the point's link id.
export type Method = "SUPERVISOR_QR" | "POSTER" | "POINT";
export type Ticket = { jobIds: string[]; method: Method; linkId: string };
export function makeTicket(t: Ticket, now = Date.now()) {
  return sign(`T|${t.jobIds.join(",")}|${t.method}|${t.linkId}|${now + TICKET_MS}`);
}
export function readTicket(ticket: unknown, now = Date.now()): Ticket | null {
  const p = unsign(ticket);
  if (!p) return null;
  const [kind, jobs, method, linkId, exp] = p.split("|");
  if (kind !== "T" || !jobs || (method !== "SUPERVISOR_QR" && method !== "POSTER" && method !== "POINT") || Number(exp) < now) return null;
  return { jobIds: jobs.split(","), method, linkId };
}

// --- the odometer photo after a truck sign-in (Receipts R1, 26 Oct 2026) -----
// Signing in on a truck's QR returns this token, tied to the new sign-in; the
// next screen sends the odometer photo (or "Can't now") with it. 30 minutes.
const ODOMETER_MS = 30 * 60_000;
export function makeOdometerToken(attendanceId: string, now = Date.now()) {
  return sign(`O|${attendanceId}|${now + ODOMETER_MS}`);
}
export function readOdometerToken(token: unknown, now = Date.now()): string | null {
  const p = unsign(token);
  if (!p) return null;
  const [kind, attendanceId, exp] = p.split("|");
  return kind === "O" && attendanceId && Number(exp) >= now ? attendanceId : null;
}

// --- the pre-start / post-check after a truck sign-in / sign-out (8 Nov 2026) -
// Signing in on a truck's QR returns a PRE token, signing out there a POST token, each tied to that sign-in; the
// checklist screen (and its photos) send it back. 2 hours - "Do it later" just lets it run out. Only VEHICLE points.
// Ilies, 23 Nov 2026: the truck's first pre-start of the day can't be skipped - reopening the QR on the phone that signed
// in gets a fresh PRE token in the STATUS reply's body while it's still needed (never in an address - PS-005; never after
// sign-out - PS-006, linkContext refuses it).
const PRESTART_MS = 2 * 3_600_000;
export type PrestartKind = "PRE" | "POST";
export function makePrestartToken(attendanceId: string, kind: PrestartKind, now = Date.now()) {
  return sign(`S|${attendanceId}|${kind}|${now + PRESTART_MS}`);
}
export function readPrestartToken(token: unknown, now = Date.now()): { attendanceId: string; kind: PrestartKind } | null {
  const p = unsign(token);
  if (!p) return null;
  const [k, attendanceId, kind, exp] = p.split("|");
  return k === "S" && attendanceId && (kind === "PRE" || kind === "POST") && Number(exp) >= now ? { attendanceId, kind } : null;
}

// --- messages after a sign-in (Message at sign-in, 23 Nov 2026) --------------
// A sign-in's reply carries this token, tied to that sign-in; the phone then asks for the person's messages with it
// (header / body only, never the address) and sends "Got it" with it. So the messages come after - and apart from -
// the sign-in, and only someone whose sign-in was actually saved sees them. 3 hours (a pre-start can come first).
const MESSAGE_MS = 3 * 3_600_000;
export function makeMessageToken(attendanceId: string, now = Date.now()) {
  return sign(`M|${attendanceId}|${now + MESSAGE_MS}`);
}
export function readMessageToken(token: unknown, now = Date.now()): string | null {
  const p = unsign(token);
  if (!p) return null;
  const [kind, attendanceId, exp] = p.split("|");
  return kind === "M" && attendanceId && Number(exp) >= now ? attendanceId : null;
}

// --- plant QR stickers (stage 2, Ilies 10 Nov 2026) - never a sign-in ----------
// Scanning a machine's PLANT QR gives the phone a 15-minute ticket tied to that QR (its link) and machine - only for
// picking a name and starting a check, never for signing in (readTicket wants "T"). Starting a check makes a check
// session (who, PRE / POST, the Sydney day) and a 2-hour check token tied to that session and kind.
const PLANT_TICKET_MS = 15 * 60_000;
export function makePlantTicket(linkId: string, resourceId: string, now = Date.now()) {
  return sign(`PT|${linkId}|${resourceId}|${now + PLANT_TICKET_MS}`);
}
export function readPlantTicket(ticket: unknown, now = Date.now()): { linkId: string; resourceId: string } | null {
  const p = unsign(ticket);
  if (!p) return null;
  const [k, linkId, resourceId, exp] = p.split("|");
  return k === "PT" && linkId && resourceId && Number(exp) >= now ? { linkId, resourceId } : null;
}
export function makePlantCheckToken(sessionId: string, kind: PrestartKind, now = Date.now()) {
  return sign(`PC|${sessionId}|${kind}|${now + PRESTART_MS}`);
}
export function readPlantCheckToken(token: unknown, now = Date.now()): { sessionId: string; kind: PrestartKind } | null {
  const p = unsign(token);
  if (!p) return null;
  const [k, sessionId, kind, exp] = p.split("|");
  return k === "PC" && sessionId && (kind === "PRE" || kind === "POST") && Number(exp) >= now ? { sessionId, kind } : null;
}

// --- the travel pass: this phone is this worker (regional travel, 2 Nov 2026) --
// Travel starts before anyone is at a site QR, so the phone needs to say who it is without a scan. A real sign-in
// or sign-out (a scan) gives a Labour-register person's phone this pass, tied to the person and the phone's device
// id; the travel page sends it back. Same strength as today's "phone remembers your name", but nobody can start
// travel for someone else without that person's phone having signed in as them. 120 days, renewed on every scan.
const PASS_MS = 120 * 86_400_000;
export function makeTravelPass(resourceId: string, deviceId: string, now = Date.now()) {
  return sign(`P|${resourceId}|${deviceId}|${now + PASS_MS}`);
}
export function readTravelPass(pass: unknown, deviceId: unknown, now = Date.now()): string | null {
  return readTravelPassIssued(pass, deviceId, now)?.resourceId ?? null;
}
// The same check, plus when the pass was made (Message at sign-in, SM-001: a pass made before a sign-in shows the phone
// was already this person's).
export function readTravelPassIssued(pass: unknown, deviceId: unknown, now = Date.now()): { resourceId: string; issuedAt: number } | null {
  const p = unsign(pass);
  if (!p || typeof deviceId !== "string" || !deviceId) return null;
  const [kind, resourceId, dev, exp] = p.split("|");
  return kind === "P" && resourceId && dev === deviceId.slice(0, 64) && Number(exp) >= now ? { resourceId, issuedAt: Number(exp) - PASS_MS } : null;
}

// --- the "my hours" pass: this phone may read this person's own hours (Ilies, 30 Nov 2026: "approve the my hours
// plan with share") ---------------------------------------------------------------------------------------------------
// Its own kind ("MH"), so it and the travel pass ("P") can never stand in for each other. Tied to a Labour-register
// person (`R:<resourceId>` - typed-name labour hire never get one, Ilies 30 Nov 2026) and the phone's device id; 120
// days. Given out only for a sign-in of that person from that phone on a supervisor's live QR (Ilies, 30 Nov 2026:
// "supervisor QR only for the hours pass" - the sign-in reply, or a claim afterwards - lib/myHours/store.ts); the hours
// route checks it on every call.
const HOURS_PASS_MS = 120 * 86_400_000;
const PASS_KEY_RE = /^R:[A-Za-z0-9_-]{1,64}$/;
export const validDeviceId = (d: unknown): d is string => typeof d === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(d);
export function makeHoursPass(passKey: string, deviceId: string, now = Date.now()): { pass: string; expires: number } | null {
  if (!validDeviceId(deviceId) || !PASS_KEY_RE.test(passKey)) return null;
  const expires = now + HOURS_PASS_MS;
  return { pass: sign(`MH|${b64(passKey)}|${deviceId}|${expires}`), expires };
}
export function readHoursPass(pass: unknown, deviceId: unknown, now = Date.now()): { passKey: string; expires: number } | null {
  const p = unsign(pass);
  if (!p || !validDeviceId(deviceId)) return null;
  const parts = p.split("|");
  if (parts.length !== 4) return null;
  const [kind, key, dev, exp] = parts;
  const e = Number(exp);
  if (kind !== "MH" || !key || dev !== deviceId || !Number.isFinite(e) || e < now || e - now > HOURS_PASS_MS) return null;
  const passKey = unb64(key);
  return PASS_KEY_RE.test(passKey) ? { passKey, expires: e } : null;
}

// --- site documents: a short-lived ticket to open one file (SD-001, Ilies approved 26 Nov 2026) ---------------------
// A supervisor's phone asks for it on its link (POST .../documents/files/:id/ticket); the file then opens at
// /api/site/doc/<ticket> - an address WITHOUT the link's secret in it, so a forwarded or remembered file address
// never gives the link away. Bound to the kind (F = a plan / SWMS, T = this week's topic PDF), the file and the link,
// 10 minutes. The GET re-checks everything (the link still active, the file still current) - this only says who asked.
const DOC_TICKET_MS = 10 * 60_000;
export const DOC_TICKET_MAX_MS = 15 * 60_000;
export function makeDocTicket(kind: "F" | "T", fileId: string, linkId: string, now = Date.now()) {
  return sign(`SD|${kind}|${fileId}|${linkId}|${now + DOC_TICKET_MS}`);
}
export function readDocTicket(ticket: unknown, now = Date.now()): { kind: "F" | "T"; fileId: string; linkId: string } | null {
  const p = unsign(ticket);
  if (!p) return null;
  const [k, kind, fileId, linkId, exp] = p.split("|");
  const e = Number(exp);
  if (k !== "SD" || (kind !== "F" && kind !== "T") || !fileId || !linkId || !Number.isFinite(e)) return null;
  return e >= now && e - now <= DOC_TICKET_MAX_MS ? { kind, fileId, linkId } : null;
}
// --- a client's variation docket photo (Ilies, 16 Dec 2026: "Send to client to sign", photos "an option") ------------
// The client's page gets one ticket per photo: bound to that link's request, that docket on it and that photo, 10
// minutes. /api/site/vsign/photo/<ticket> re-checks everything (the link still open, photos ticked, the photo in that
// docket's snapshot) - the ticket only says which. The link's secret is never in the address.
export function makeVSignPhotoTicket(requestId: string, itemId: string, mediaId: string, now = Date.now()) {
  return sign(`VS|${requestId}|${itemId}|${mediaId}|${now + DOC_TICKET_MS}`);
}
export function readVSignPhotoTicket(ticket: unknown, now = Date.now()): { requestId: string; itemId: string; mediaId: string } | null {
  const p = unsign(ticket);
  if (!p) return null;
  const [k, requestId, itemId, mediaId, exp] = p.split("|");
  const e = Number(exp);
  const id = (s: string | undefined) => !!s && /^[a-z0-9]{10,40}$/.test(s);
  if (k !== "VS" || !id(requestId) || !id(itemId) || !id(mediaId) || !Number.isFinite(e)) return null;
  return e >= now && e - now <= DOC_TICKET_MAX_MS ? { requestId, itemId, mediaId } : null;
}
// --- which jobs are open for sign-in -----------------------------------------
// Today's running jobs, plus last night's night shift (crew sign out after
// midnight). Stood-down / inactive / completed jobs don't take sign-ins.
// A job also stays open - for signing OUT only - while anyone on it is still
// signed in from the last 20 hours (21 Oct 2026): a late crew on a job the
// board has as a day shift could otherwise never sign out after midnight.
export function signinDates(today = todaySydney()) {
  const d = new Date(today + "T00:00:00.000Z");
  const yesterday = new Date(d.getTime() - 86_400_000).toISOString().slice(0, 10);
  return { today, yesterday };
}
export const jobDateWhere = () => {
  const { today, yesterday } = signinDates();
  return {
    status: "ACTIVE",
    cancelledAt: null,
    OR: [{ date: new Date(today + "T00:00:00.000Z") }, { date: new Date(yesterday + "T00:00:00.000Z"), shift: "NIGHT" }],
  };
};
export const STILL_ON_HOURS = 20;
// Shift rollover (19 Nov 2026): signed out of a night shift within this long, a new sign-in asks first whether it's
// the same shift or a new one (lib/shiftRollover.ts).
export const SAME_SHIFT_ASK_HOURS = 6;
const stillOnWhere = () => ({
  attendances: {
    some: { signOutAt: null, status: { not: "REJECTED" }, signInAt: { gte: new Date(Date.now() - STILL_ON_HOURS * 3_600_000) } },
  },
});
const openWhere = () => ({ cancelledAt: null, OR: [jobDateWhere(), stillOnWhere()] });

// Sydney date, hour and minute of a moment.
export function sydneyNow(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
}
// 18 Nov 2026 (Mt Hutton): last night's night shift takes new sign-ins only until 2pm - a driver back after a rest for
// the morning tip run carries on last night's shift; from 2pm the next night's crew can't land on it by mistake.
export const LAST_NIGHT_UNTIL_HOUR = 14;

// 19 Nov 2026 (Calwell, shift rollover): tonight's night shift takes new sign-ins only from 12 noon Sydney - a crew
// finishing last night's shift at 5am could otherwise land on tonight's by mistake (Sun 15 Nov: out of Sunday night at
// 4:51am, the same minute signed in to Monday night until 2:16pm). Day shifts are unchanged.
export const TONIGHT_FROM_HOUR = 12;

// SR-007 (19 Nov 2026): a night shift starting early opens an hour before its start, if that is before noon.
// SR-010: the board's start time read with the app's one clock parser (lib/shiftTimes.ts parseClock - no
// backtracking regex) on at most 16 characters; minutes after midnight, or null when it doesn't read as a time.
export const START_TIME_MAX = TIME_TEXT_MAX;
export function startMinutes(t: string | null | undefined): number | null {
  return parseClock((t ?? "").slice(0, START_TIME_MAX));
}
type ShiftJob = { date: Date; shift: string; startTime?: string | null };
// When today's night shift opens for new sign-ins (minutes after midnight on its date): the earlier of 12 noon and an
// hour before it starts. SR-009: the start is placed the way the rest of the app places it (lib/signinFlags.ts
// jobStartAt) - a night shift's start before noon is the NEXT morning ("12:30am" = 00:30 tomorrow), so only a start
// between 12:00 and 12:59 pm opens before noon. An unreadable start: noon.
export function tonightOpensAt(job: ShiftJob) {
  const day = job.date.toISOString().slice(0, 10);
  const start = jobStartAt(day, job.shift, (job.startTime ?? "").slice(0, START_TIME_MAX));
  const noon = fromSydneyLocal(`${day}T12:00`);
  if (!start || !noon) return TONIGHT_FROM_HOUR * 60;
  const open = new Date(start.getTime() - 3_600_000);
  if (open.getTime() >= noon.getTime()) return TONIGHT_FROM_HOUR * 60;
  const s = sydneyNow(open);
  return s.date === day ? s.hour * 60 + s.minute : TONIGHT_FROM_HOUR * 60;
}
const clock = (mins: number) => (mins === 12 * 60 ? "12 noon" : `${((Math.floor(mins / 60) + 11) % 12) + 1}${mins % 60 ? `:${String(mins % 60).padStart(2, "0")}` : ""} ${mins < 12 * 60 ? "am" : "pm"}`);

// True for today's jobs (today's night shift from noon; last night's night shift until 2pm) - the only ones new
// sign-ins go to. False for an earlier job kept open just for signing out. Signing OUT is never checked against this.
export function takesSignIns(job: ShiftJob, now = new Date()) {
  return signInRefusal(job, now) === null;
}
// Tonight's night shift before it opens (12 noon, or earlier for an early start): not open for new sign-ins yet.
export function opensAtNoon(job: ShiftJob, now = new Date()) {
  const { date: todayS, hour, minute } = sydneyNow(now);
  return job.shift === "NIGHT" && job.date.toISOString().slice(0, 10) === todayS && hour * 60 + minute < tonightOpensAt(job);
}
export const OPENS_AT_NOON = "Sign-ins for tonight's shift open at 12 noon - signing out still works.";
// The words for a night shift not open yet (its own opening time).
export const notYetText = (job: ShiftJob) => `Sign-ins for tonight's shift open at ${clock(tonightOpensAt(job))} - signing out still works.`;
// Why a new sign-in on this job is refused now (null = it isn't): the words a sign-in screen shows.
export function signInRefusal(job: ShiftJob, now = new Date()): string | null {
  const { date: todayS, hour, minute } = sydneyNow(now);
  const { today, yesterday } = signinDates(todayS);
  const d = job.date.toISOString().slice(0, 10);
  if (d === today) {
    if (job.shift !== "NIGHT" || hour * 60 + minute >= tonightOpensAt(job)) return null;
    return `Tonight's night shift (${nightSpan(job.date)}) takes sign-ins from ${clock(tonightOpensAt(job))}. Still on last night's shift? Sign in or out on that one.`;
  }
  if (d === yesterday && job.shift === "NIGHT" && hour < LAST_NIGHT_UNTIL_HOUR) return null;
  return "That shift has finished - sign in to today's job.";
}

// Which shift a supervisor's page opens on (18 Nov 2026 - replaces the 17 Nov order, which in the evening put LAST
// night's shift first and sent Tuesday night's Mt Hutton sign-ins to Monday's job).
//  - Before noon: a shift with crew still signed in (they sign out there), then last night's night shift (the tip-run
//    driver carries it on), then the rest, newest first.
//  - From noon: today's shifts first, newest first; last night's never comes first.
export function shiftOrder<J extends { id: string; date: Date; shift: string }>(jobs: J[], onSite: (id: string) => boolean, now = new Date()): J[] {
  const { date: todayS, hour } = sydneyNow(now);
  const { today, yesterday } = signinDates(todayS);
  const day = (j: J) => j.date.toISOString().slice(0, 10);
  const rank = (j: J) => hour < 12
    ? (onSite(j.id) ? 0 : j.shift === "NIGHT" && day(j) === yesterday ? 1 : 2)
    : (day(j) === today ? 0 : 1);
  return [...jobs].sort((a, b) => rank(a) - rank(b) || b.date.getTime() - a.date.getTime());
}

export const jobSelect = {
  id: true,
  date: true,
  shift: true,
  title: true,
  startTime: true,
  endTime: true,
  project: { select: { id: true, name: true, unpaidBreakMinutes: true } },
  assignments: {
    where: { resource: { type: "PERSONNEL" } },
    select: { resource: { select: { id: true, name: true } } },
    orderBy: { resource: { name: "asc" } },
  },
} as const;

export const jobLabel = (j: { title: string; shift: string; project: { name: string } | null }) =>
  `${j.project?.name ?? j.title}${j.shift === "NIGHT" ? " (night)" : ""}`;

// A supervisor's job list with the day on night shifts (17 Nov 2026, Mt Hutton): in the morning last night's shift
// and tonight's are both open, and "(night)" alone made them look the same.
// 19 Nov 2026 (Ilies, shift rollover): said plainly on every sign-in screen - "Night shift Mon 16 → Tue 17 – hours
// count to Mon 16": a night shift is its start day's shift from start to finish, after midnight included.
const dayName = (iso: string) => new Date(iso + "T12:00:00.000Z").toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric" });
const nextDay = (iso: string) => new Date(new Date(iso + "T12:00:00.000Z").getTime() + 86_400_000).toISOString().slice(0, 10);
// "Mon 16 → Tue 17" for a night shift dated Mon 16.
export const nightSpan = (date: Date) => {
  const d = date.toISOString().slice(0, 10);
  return `${dayName(d)} → ${dayName(nextDay(d))}`;
};
// "hours count to Mon 16" - the day a shift's hours belong to (its start date).
export const countsTo = (date: Date) => dayName(date.toISOString().slice(0, 10));
export const shiftLabel = (j: { title: string; shift: string; date: Date; project: { name: string } | null }) => {
  if (j.shift !== "NIGHT") return jobLabel(j);
  return `${j.project?.name ?? j.title} – Night shift ${nightSpan(j.date)} – hours count to ${countsTo(j.date)}`;
};

// Jobs a person (supervisor link) runs sign-in for: the open jobs they're
// allocated to.
export function openJobsFor(resourceId: string) {
  return prisma.job.findMany({
    where: { AND: [openWhere(), { assignments: { some: { resourceId } } }] },
    select: jobSelect,
    orderBy: [{ date: "desc" }, { shift: "asc" }],
  });
}
// 9 Dec 2026 (Ilies - Tom ticked himself and Rio in on the Finley job, was moved to Buckenderra on the board and the
// Finley job was marked Completed, so it left his link and nobody could sign them out): a job the supervisor's OWN
// sign-in is still open on (last STILL_ON_HOURS, not removed) stays on his link even when he's no longer allocated or
// the job is finished - for signing OUT only: no QR, no new sign-ins, no hand-over (the sign-in route enforces it).
export function outOnlyJobsFor(resourceId: string, exclude: string[]) {
  return prisma.job.findMany({
    where: {
      cancelledAt: null,
      id: { notIn: exclude },
      attendances: { some: { resourceId, removedAt: null, signOutAt: null, status: { not: "REJECTED" }, signInAt: { gte: new Date(Date.now() - STILL_ON_HOURS * 3_600_000) } } },
    },
    select: jobSelect,
    orderBy: [{ date: "desc" }, { shift: "asc" }],
  });
}
export const OUT_ONLY_TEXT = "This job has finished or you've been moved off it - you can only sign people out here.";
export function openJobsAtProject(projectId: string) {
  return prisma.job.findMany({ where: { AND: [openWhere(), { projectId }] }, select: jobSelect, orderBy: [{ date: "desc" }, { shift: "asc" }] });
}
export function openJob(jobId: string) {
  return prisma.job.findFirst({ where: { AND: [openWhere(), { id: jobId }] }, select: jobSelect });
}

// The poster link for a secret (not switched off): a site poster
// (projectId) or a fixed sign-in point (place).
export async function resolvePoster(secret: unknown) {
  if (typeof secret !== "string" || !/^[A-Za-z0-9_-]{20,64}$/.test(secret)) return null;
  const link = await prisma.siteLink.findUnique({
    where: { tokenHash: hashSecret(secret) },
    select: { id: true, kind: true, projectId: true, place: true, revokedAt: true, resource: { select: { id: true, name: true } } },
  });
  if (!link || link.revokedAt || link.kind !== "POSTER") return null;
  if (link.place) {
    const point = pointOf(link);
    return point ? ({ type: "POINT", id: link.id, ...point } as const) : null;
  }
  return link.projectId ? ({ type: "SITE", id: link.id, projectId: link.projectId } as const) : null;
}

// --- fixed sign-in points: the office, the yard, a Lobos truck (20 Oct 2026)
export type Place = "OFFICE" | "YARD" | "VEHICLE";
export const PLACE_LABEL: Record<Place, string> = { OFFICE: "Office", YARD: "Yard", VEHICLE: "Truck" };
export function pointOf(link: { id: string; place: string | null; resource: { id: string; name: string } | null }) {
  if (link.place === "OFFICE" || link.place === "YARD") return { place: link.place as Place, vehicleId: null, label: PLACE_LABEL[link.place as Place] };
  if (link.place === "VEHICLE" && link.resource) return { place: "VEHICLE" as Place, vehicleId: link.resource.id, label: link.resource.name };
  return null;
}
// Who's listed first on a point's sign-in page: the office staff at the
// office, truck drivers at a truck. The yard lists nobody (anyone searches).
export function pointCrew(place: Place) {
  if (place === "YARD") return Promise.resolve([] as { id: string; name: string }[]);
  return prisma.resource.findMany({
    where: { type: "PERSONNEL", active: true, category: place === "OFFICE" ? "Office" : "Truck Driver" },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
// Sign-in points have no job's break to go by - the standard 30 minutes.
export const POINT_BREAK_MINUTES = 30;

// --- hours -------------------------------------------------------------------
// Signed-in time less the site's unpaid break (same break costing uses),
// rounded to the nearest quarter hour. Null until they've signed out.
export function signedHours(signInAt: Date, signOutAt: Date | null, breakMinutes: number | null | undefined) {
  if (!signOutAt) return null;
  const gross = (signOutAt.getTime() - signInAt.getTime()) / 3_600_000;
  if (gross <= 0) return 0;
  return Math.max(0, Math.round((gross - (breakMinutes ?? 0) / 60) * 4) / 4);
}

export const sydneyTime = (d: Date | null) =>
  d ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" }).format(d) : null;


// --- handing sign-in over to another lead for a day -------------------------
// A one-day link for the stand-in: it only runs sign-in for that one job and
// stops working at the end of that shift's day. A new hand-over for the same
// job switches the previous one off.
export async function createHandover(jobId: string, resourceId: string, createdBy: string | null) {
  const [job, person] = await Promise.all([
    prisma.job.findFirst({ where: { id: jobId, cancelledAt: null }, select: { id: true, date: true, shift: true } }),
    prisma.resource.findUnique({ where: { id: resourceId }, select: { id: true, type: true, name: true } }),
  ]);
  if (!job) return { ok: false, error: "That job isn't on the board." } as const;
  if (!person || person.type !== "PERSONNEL") return { ok: false, error: "Pick someone from the Personnel register." } as const;
  // job.date is midnight UTC of the job's day. Day shift: until midnight
  // Sydney at the end of that day (13:00 UTC, AEDT). Night shift: until
  // midday Sydney the next day (01:00 UTC the next day). In winter (AEST)
  // both land an hour earlier - 11pm / 11am - which is fine for a hand-over.
  const expiresAt = new Date(job.date.getTime() + (job.shift === "NIGHT" ? 25 : 13) * 3_600_000);
  if (expiresAt < new Date()) return { ok: false, error: "That job's day is over." } as const;
  const secret = newLinkSecret();
  await prisma.$transaction([
    prisma.siteLink.updateMany({ where: { kind: "HANDOVER", jobId, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.siteLink.create({ data: { tokenHash: hashSecret(secret), kind: "HANDOVER", resourceId, jobId, expiresAt, createdBy } }),
  ]);
  return { ok: true, secret, name: person.name } as const;
}

// An office-entered time (ISO string from the browser) or null.
export function parseTime(v: unknown) {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}
