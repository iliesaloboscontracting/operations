// Site documents, the link side (Ilies approved 25 Nov 2026). Which jobs a link can use (the daily log's own list:
// today's jobs the person is on, until midday yesterday's too - a night shift; a hand-over link only its one job), the
// crew picker (that job's own sign-ins today, people only), the plans and the SWMS to read, SWMS sign-ons, pre-start
// meetings and toolbox talks (with late sign-ons), the topic of the week, and the truck / plant pre-starts on the job.
// Nothing here updates or deletes a file, a record, a signature or a version - there is no such path (siteDocs.test.ts
// scans for one). Sign-ins are only READ (to list the crew): nothing touches sign-ins, timesheets, JobActual or costs.
// Every typed word is untrusted data - stored and shown as text, never acted on. No price anywhere.
// Subcontractors added by name (3 Dec 2026, Ilies: "Add by name") sign the SWMS, a pre-start or a toolbox talk with no
// sign-in: a SUBCONTRACTOR signature row and nothing else - no SiteAttendance, no hours, no phone binding.
// SS-004: a name refused as Lobos staff (or a Lobos company) is a SubbieRefusal row (append-only, no typed text) and
// counts toward the link's 60 added by name a day - checkSubbieOnLink lets the phone check a name before anyone signs.
import { prisma } from "../prisma";
import { resolveLink, type ResolvedLink } from "../siteLinks";
import { NOT_RUN, loggableJobs } from "../dailyLog/store";
import { isNotASite } from "../findings/config";
import { linkLabel, nameWithoutAmounts } from "../dailyLog/money";
import { fromSydneyLocal } from "../shiftTimes";
import { mediaOn } from "../media/store";
import { MEDIA_LIMITS } from "../media/rules";
import { readSiteDocFile } from "./files";
import { readSignature, type Signature } from "./checks";
import {
  LIMITS, SAME_SIGNATURE, SUBBIE_CAP, SUBBIE_DONE, SUBBIE_ROLE, allDifferent, allocateNumber, alreadySigned, crewList, currentSwms, lateSignOnJobs, linkMayUse, mondayOf,
  checkSubbie, overSubbieCap, parseRecord, parseSignOn, parseSubbie, personKey, pickCrew, recordLabel, refusalCounts, signerKeys, subbieKey, sydneyDay, topicLabel,
  FOR_DATE_DAYS, OWN_LINK_LABEL, attendanceNote, displayLabel, forDateAfterJob, forText, pickProjectCrew, projectCrewList, projectCrewWindow, recordWeek, storedForDate,
  type CrewRow, type SeqRow, type PrestartInput, type ProjectCrew, type SubbieInput, type SubbieRefusalCode, type ToolboxInput,
} from "./rules";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
export const sydneyMidnight = (day: string) => fromSydneyLocal(`${day}T00:00`) ?? new Date(`${day}T00:00:00.000Z`);
const clock = (d: Date | null) => (d ? d.toLocaleTimeString("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" }) : null);
const dayText = (day: string) => new Date(`${day}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
export const jsonList = (s: string | null | undefined): string[] => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };
type Fail = { error: string; status: number };

// One write at a time on this server (the day's caps, the "Pre-start 2" number, the INC- number and the one-a-person
// checks are each read and written together). The unique indexes are the backstop across processes.
const shared = globalThis as unknown as { __siteDocsChain?: Promise<unknown> };
export function serial<T>(f: () => Promise<T>): Promise<T> {
  const run = (shared.__siteDocsChain ?? Promise.resolve()).then(f, f);
  shared.__siteDocsChain = run.catch(() => undefined);
  return run;
}

// ---------- the link ----------

// A link that can use site documents: a person's SUPERVISOR link, or a HANDOVER link (its one job). resolveLink never
// accepts DRIVER or POSTER; OFFICE (and the yard's shared link) are refused here.
export async function resolveSiteDocsLink(token: unknown): Promise<ResolvedLink | null> {
  const link = await resolveLink(token);
  return link && linkMayUse(link) ? link : null;
}

export async function docJobs(link: ResolvedLink, now = new Date()) {
  const jobs = await loggableJobs(link, now);
  return jobs.map((j) => ({
    id: j.id, projectId: j.projectId ?? null, day: isoDay(j.date), night: j.shift === "NIGHT",
    projectName: j.project?.name ?? j.title, jobNo: j.project?.jobNo ?? null,
  }));
}
export type DocJob = Awaited<ReturnType<typeof docJobs>>[number];
export async function docJob(link: ResolvedLink, jobId: unknown, now = new Date()): Promise<DocJob | null> {
  if (typeof jobId !== "string") return null;
  return (await docJobs(link, now)).find((j) => j.id === jobId) ?? null;
}

const CREW_SELECT = { id: true, jobId: true, resourceId: true, workerName: true, company: true, place: true, status: true, removedAt: true, signInAt: true, signOutAt: true } as const;
type Crew = CrewRow & { signInAt: Date; signOutAt: Date | null };
// The job's own sign-ins (read only), as the crew picker's list: one a person, never the link's own person.
export async function crewOf(jobId: string, selfId: string | null): Promise<Crew[]> {
  const rows = await prisma.siteAttendance.findMany({ where: { jobId, place: null, removedAt: null, status: { not: "REJECTED" } }, select: CREW_SELECT, orderBy: { signInAt: "asc" }, take: 300 });
  return crewList(rows, jobId, selfId);
}
const crewName = (c: { workerName: string }) => nameWithoutAmounts(c.workerName) || "Crew member";

// ---------- Lobos crew not signed in (Ilies, 15 Dec 2026) ----------

// The Labour-register people (PERSONNEL, active) on this job's project in the 30 days up to today (Sydney) - allocated on
// the board to one of its jobs (not cancelled), or signed in on one (not removed / rejected) - less the link's own
// person and anyone signed in today on any of the link's jobs on that project (SFD-001 - signedIn). A job with no
// project: that job only. Jobs not running (inactive, stood down, cancelled - the daily log's NOT_RUN, SFD-006) and
// cancelled ones don't count. Names and ids only (READ only: assignments and sign-ins are never written here).
export async function projectCrewOf(job: { id: string; projectId: string | null }, selfId: string | null, signedIn: Iterable<string>, now = new Date()): Promise<ProjectCrew[]> {
  const w = projectCrewWindow(sydneyDay(now));
  const jobWhere = { ...(job.projectId ? { projectId: job.projectId } : { id: job.id }), cancelledAt: null, status: { notIn: NOT_RUN } };
  const person = { type: "PERSONNEL", active: true };
  const [booked, signed] = await Promise.all([
    prisma.assignment.findMany({
      where: { job: { ...jobWhere, date: { gte: new Date(`${w.from}T00:00:00.000Z`), lte: new Date(`${w.to}T00:00:00.000Z`) } }, resource: person },
      select: { resourceId: true, resource: { select: { name: true, type: true, active: true } } }, take: 3000,
    }),
    prisma.siteAttendance.findMany({
      where: { job: jobWhere, date: { gte: w.from, lte: w.to }, place: null, removedAt: null, status: { not: "REJECTED" }, resourceId: { not: null }, resource: person },
      select: { resourceId: true, resource: { select: { name: true, type: true, active: true } } }, take: 3000,
    }),
  ]);
  const rows = [...booked, ...signed].flatMap((r) => (r.resourceId && r.resource ? [{ resourceId: r.resourceId, name: r.resource.name, type: r.resource.type, active: r.resource.active }] : []));
  return projectCrewList(rows, { selfId, signedIn }).map((p) => ({ id: p.id, name: nameWithoutAmounts(p.name) || "Crew member" }));
}
const signedInIds = (crew: { resourceId: string | null }[]) => crew.map((c) => c.resourceId).filter((x): x is string => !!x);
// SFD-001: the Labour-register people signed in today on ANY of the link's jobs on this job's project (this job alone
// with no project) - they're picked from a crew list, never offered as "not signed in". SFD-007: the same DAY too -
// before midday the link also has yesterday's jobs, and a sign-in there is not "signed in today".
const sameSite = (a: { id: string; projectId: string | null }, b: { id: string; projectId: string | null }) => (a.projectId ? a.projectId === b.projectId : a.id === b.id);
export const sameSiteSameDay = (a: { id: string; projectId: string | null; day: string }, b: { id: string; projectId: string | null; day: string }) => sameSite(a, b) && a.day === b.day;
async function signedInOnSite(link: ResolvedLink, job: { id: string; projectId: string | null; day: string }, now: Date): Promise<Set<string>> {
  const jobs = (await docJobs(link, now)).filter((j) => sameSiteSameDay(job, j));
  if (!jobs.some((j) => j.id === job.id)) jobs.push({ id: job.id, projectId: job.projectId } as DocJob);
  const crews = await Promise.all(jobs.map((j) => crewOf(j.id, link.person.id)));
  return new Set(signedInIds(crews.flat()));
}

// ---------- catch-up talks on a recent project (Ilies, 15 Dec 2026: "it needs to be signed tonight ... like now on the
// app ... just make a tempory path for this to happen") ----------
//
// (A) On a SUPERVISOR link (never HANDOVER) the person may start a toolbox talk / pre-start FOR AN EARLIER DAY on a
// project they were on in the last 30 days (board or sign-in; the same rules as projectCrewOf - not stood down /
// inactive / cancelled, never the Yard / TEST). It goes on their most recent job of that project in the window;
// forDate is required (within 30 days, not after that job's day); crew come from the project list only (or subbies by
// name), none needed. (B) The same link lists such records (forDate set, made in the last 7 days, on one of those
// projects) that its person hasn't signed - they read it and sign on their own phone, as THEMSELVES only (R:<id>,
// viaLinkId = the link). Nothing else is touched: no sign-in, allocation, hours or cost.
export type CatchUpJob = DocJob;
async function recentProjectJobs(link: ResolvedLink, now: Date): Promise<CatchUpJob[]> {
  if (link.kind !== "SUPERVISOR" || !link.person.id) return [];
  const w = projectCrewWindow(sydneyDay(now));
  const base = { projectId: { not: null }, cancelledAt: null, status: { notIn: NOT_RUN }, date: { gte: new Date(`${w.from}T00:00:00.000Z`), lte: new Date(`${w.to}T00:00:00.000Z`) } };
  const select = { id: true, projectId: true, date: true, shift: true, title: true, project: { select: { name: true, jobNo: true } } } as const;
  const [a, b] = await Promise.all([
    prisma.job.findMany({ where: { ...base, assignments: { some: { resourceId: link.person.id } } }, select, take: 500 }),
    prisma.job.findMany({ where: { ...base, attendances: { some: { resourceId: link.person.id, place: null, removedAt: null, status: { not: "REJECTED" } } } }, select, take: 500 }),
  ]);
  const latest = new Map<string, (typeof a)[number]>();
  for (const j of [...a, ...b]) {
    if (!j.projectId || isNotASite(j.project?.name ?? j.title)) continue;
    const cur = latest.get(j.projectId);
    if (!cur || j.date > cur.date || (j.date.getTime() === cur.date.getTime() && j.id > cur.id)) latest.set(j.projectId, j);
  }
  return [...latest.values()].map((j) => ({ id: j.id, projectId: j.projectId, day: isoDay(j.date), night: j.shift === "NIGHT", projectName: j.project?.name ?? j.title, jobNo: j.project?.jobNo ?? null }))
    .sort((x, y) => (x.day < y.day ? 1 : x.day > y.day ? -1 : 0));
}
export async function catchUpJob(link: ResolvedLink, projectId: unknown, now = new Date()): Promise<CatchUpJob | null> {
  if (typeof projectId !== "string") return null;
  return (await recentProjectJobs(link, now)).find((j) => j.projectId === projectId) ?? null;
}
export const CATCH_UP_WAIT_DAYS = 7;
const WAIT_SELECT = { id: true, kind: true, seq: true, jobId: true, day: true, forDate: true, projectId: true, projectName: true, createdAt: true, content: true, notes: true, topicId: true, topicTitle: true, supervisorName: true } as const;
type WaitRow = { id: string; kind: string; seq: number; jobId: string; day: string; forDate: string | null; projectId: string | null; projectName: string; createdAt: Date; content: string; notes: string | null; topicId: string | null; topicTitle: string | null; supervisorName: string };
export type WaitingDTO = {
  id: string; kind: string; label: string; forText: string | null; projectName: string; runBy: string; title: string | null;
  topics: { label: string; notes: string | null }[]; officePoints: string[]; points: string | null; sitePoints: string | null; notes: string | null; topicId: string | null;
};
// The records this link's person may sign on their own phone: forDate set, made in the last 7 days, on a project they
// were on in the last 30 days. signed: whether R:<them> is already on it (the list shows only the unsigned).
async function waitingRows(link: ResolvedLink, now: Date, onlyId?: string): Promise<WaitRow[]> {
  if (link.kind !== "SUPERVISOR" || !link.person.id) return [];
  const pids = [...new Set((await recentProjectJobs(link, now)).map((j) => j.projectId).filter((x): x is string => !!x))];
  if (!pids.length) return [];
  return prisma.siteDocRecord.findMany({
    where: { ...(onlyId ? { id: onlyId } : { signatures: { none: { personKey: `R:${link.person.id}` } } }), projectId: { in: pids }, forDate: { not: null }, createdAt: { gte: new Date(now.getTime() - CATCH_UP_WAIT_DAYS * 864e5) } },
    select: WAIT_SELECT, orderBy: { createdAt: "desc" }, take: 20,
  });
}
function waitingDTO(r: WaitRow, labels: Map<string, string>): WaitingDTO {
  const label = labels.get(r.id) ?? recordLabel(r.kind, r.seq);
  let c: unknown = null;
  try { c = JSON.parse(r.content); } catch { c = null; }
  const tb = r.kind === "TOOLBOX" && c && typeof c === "object" && !Array.isArray(c) ? (c as { title?: string; officePoints?: unknown; points?: string; sitePoints?: string | null }) : null;
  const topics = r.kind === "PRESTART" && Array.isArray(c) ? (c as { key?: string; notes?: string | null }[]).filter((t) => typeof t.key === "string").map((t) => ({ label: topicLabel(t.key!), notes: t.notes ? linkLabel(t.notes, "") || null : null })) : [];
  return {
    id: r.id, kind: r.kind, label, forText: forText(label, r.forDate, r.createdAt), projectName: linkLabel(r.projectName, "Job"), runBy: linkLabel(r.supervisorName, "Supervisor"),
    title: tb ? linkLabel(tb.title ?? r.topicTitle ?? "", "Toolbox talk") : null, topics,
    officePoints: tb && Array.isArray(tb.officePoints) ? tb.officePoints.filter((x): x is string => typeof x === "string").map((x) => linkLabel(x, "")).filter(Boolean) : [],
    points: tb?.points ? linkLabel(tb.points, "") || null : null, sitePoints: tb?.sitePoints ? linkLabel(tb.sitePoints, "") || null : null,
    notes: r.notes ? linkLabel(r.notes, "") || null : null, topicId: r.topicId,
  };
}
export async function waitingFor(link: ResolvedLink, now = new Date()): Promise<WaitingDTO[]> {
  const rows = await waitingRows(link, now);
  const labels = await recordLabels(rows);
  return rows.map((r) => waitingDTO(r, labels));
}
const SELF_FIELDS = ["attendanceId", "resourceId", "subcontractor", "supervisor", "personKey", "name", "company"];
// POST on the link: the link's own person signs a waiting catch-up talk - as themselves, never anyone else.
export async function selfSign(link: ResolvedLink, recordId: string, body: Record<string, unknown>, now = new Date()): Promise<{ signed: { id: string; label: string; note: string } } | Fail> {
  if (link.kind !== "SUPERVISOR" || !link.person.id) return { error: "Sign it on your own supervisor link.", status: 403 };
  if (!/^[a-z0-9]{10,40}$/.test(recordId)) return { error: "not found", status: 404 };
  if (SELF_FIELDS.some((k) => body[k] !== undefined)) return { error: "You can only sign for yourself.", status: 400 };
  if (body.understood !== true) return { error: "Tick \"I understand\" first.", status: 400 };
  const [rec] = await waitingRows(link, now, recordId);
  if (!rec) return { error: "That talk isn't waiting for you.", status: 404 };
  const me = { id: link.person.id, name: link.person.name.slice(0, 80) };
  const sig = readSignature(body.signature, me.name);
  if ("error" in sig) return { error: sig.error, status: 400 };
  const key = `R:${me.id}`;
  const done = await serial(async (): Promise<true | Fail> => {
    if (await overCap("lateSignOns", link.id, now)) return { error: CAP_MESSAGE, status: 429 };
    const on = await prisma.siteDocSignature.findMany({ where: { recordId: rec.id }, select: { personKey: true, sha256: true } });
    if (alreadySigned(on.map((x) => x.personKey), key)) return { error: "You've already signed this.", status: 409 };
    if (on.some((x) => x.sha256 === sig.sha256)) return { error: SAME_SIGNATURE, status: 400 };
    try {
      await prisma.siteDocSignature.create({
        data: { recordId: rec.id, role: "CREW", personKey: key, resourceId: me.id, attendanceId: null, name: me.name, company: null, trade: null, understood: true, late: true, notSignedIn: null, viaLinkId: link.id, png: sig.png, bytes: sig.bytes, sha256: sig.sha256, siteLinkId: link.id },
      });
    } catch (e) {
      if (isClash(e)) return { error: "You've already signed this.", status: 409 };
      throw e;
    }
    return true;
  });
  if (done !== true) return done;
  const labels = await recordLabels([rec]);
  return { signed: { id: rec.id, label: labels.get(rec.id) ?? recordLabel(rec.kind, rec.seq), note: OWN_LINK_LABEL } };
}
const crewCompany = (c: { resourceId: string | null; company: string | null }) => (c.resourceId ? null : c.company ? nameWithoutAmounts(c.company) || null : null);

// ---------- subcontractors added by name (3 Dec 2026) ----------

// The ACTIVE Labour-register people's names - a typed name that matches one is refused (staff sign in on the QR).
async function staffNames(): Promise<string[]> {
  return (await prisma.resource.findMany({ where: { type: "PERSONNEL", active: true }, select: { name: true }, take: 5000 })).map((r) => r.name);
}
// People this link added by name today (Sydney), across SWMS sign-ons and pre-start / toolbox talk signatures, plus
// the add-by-name attempts refused as staff / a Lobos company (SS-004).
async function subbiesToday(linkId: string, now: Date) {
  const since = { gte: sydneyMidnight(sydneyDay(now)) };
  const [a, b, c] = await Promise.all([
    prisma.swmsSignature.count({ where: { siteLinkId: linkId, role: SUBBIE_ROLE, createdAt: since } }),
    prisma.siteDocSignature.count({ where: { siteLinkId: linkId, role: SUBBIE_ROLE, createdAt: since } }),
    prisma.subbieRefusal.count({ where: { siteLinkId: linkId, createdAt: since } }),
  ]);
  return a + b + c;
}
type SubbieArea = "SWMS" | "RECORD" | "LATE" | "CHECK";
// A refused add-by-name: SELF / DONE just answer; STAFF / LOBOS are written down (one at a time, counted toward the 60)
// and answer 400 - or 429 once the day's 60 are used up (then nothing more is written).
function refuseSubbie(linkId: string, r: { code: SubbieRefusalCode; error: string }, area: SubbieArea, now: Date): Promise<Fail> {
  if (!refusalCounts(r.code)) return Promise.resolve({ error: r.error, status: r.code === "DONE" ? 409 : 400 });
  return serial(async (): Promise<Fail> => {
    if (overSubbieCap(await subbiesToday(linkId, now), 1)) return { error: SUBBIE_CAP, status: 429 };
    await prisma.subbieRefusal.create({ data: { siteLinkId: linkId, reason: r.code, area } });
    return { error: r.error, status: 400 };
  });
}
// The row fields for a subcontractor added by name: no sign-in, no resource - nothing else in Operations is touched.
const subbieFields = (s: SubbieInput) => ({
  role: SUBBIE_ROLE, personKey: subbieKey(s), resourceId: null, attendanceId: null,
  name: s.name.slice(0, LIMITS.subbieName), company: s.company.slice(0, LIMITS.subbieCompany), trade: s.trade?.slice(0, LIMITS.subbieTrade) ?? null,
});

// ---------- the SWMS / plans for a project ----------

async function archivedIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const ev = await prisma.siteDocFileEvent.findMany({ where: { fileId: { in: ids }, action: "ARCHIVED" }, select: { fileId: true } });
  return new Set(ev.map((e) => e.fileId));
}
export async function projectSwms(projectId: string) {
  const versions = await prisma.siteDocFile.findMany({ where: { projectId, kind: "SWMS" }, select: { id: true, title: true, version: true, createdAt: true }, orderBy: { version: "desc" }, take: LIMITS.swmsVersions });
  const archived = await archivedIds(versions.map((v) => v.id));
  return { versions, archived, current: currentSwms(versions, archived) };
}
async function projectPlans(projectIds: string[]) {
  if (!projectIds.length) return [];
  const rows = await prisma.siteDocFile.findMany({ where: { projectId: { in: projectIds }, kind: "PLAN" }, select: { id: true, projectId: true, title: true, mime: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: LIMITS.plansPerProject });
  const archived = await archivedIds(rows.map((r) => r.id));
  return rows.filter((r) => !archived.has(r.id));
}
// The office's topic of the week (the newest row for the week), or null.
export async function topicFor(week: string) {
  return prisma.siteDocTopic.findFirst({ where: { week }, orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true, week: true, title: true, points: true, fileId: true } });
}

// ---------- the view ----------

export type LinkCrewDTO = { id: string; name: string; company: string | null; staff: boolean; in: string | null; out: string | null; swmsSigned: boolean };
// forDate / forText: the earlier day it's for ("Toolbox talk for Fri 4 Dec 2026 - signed Tue 15 Dec 2026"), else null.
// signedPeople: the Labour-register ids already on it (so the not-signed-in list greys them out).
export type LinkRecordDTO = {
  id: string; kind: string; label: string; day: string; forDate: string | null; forText: string | null; sentAt: string; title: string | null;
  // note: SFD-001's attendance words ("Not signed in on site when they signed", "Signed in on site Tue 15 Dec"), or null.
  signed: { name: string; late: boolean; notSignedIn: boolean; note: string | null }[]; signedCrew: string[]; signedPeople: string[];
};
export type LinkJobDTO = {
  id: string; label: string; day: string; night: boolean; projectName: string; jobNo: string | null; hasProject: boolean;
  crew: LinkCrewDTO[];
  // Lobos crew on this project in the last 30 days who aren't on today's sign-ins (15 Dec 2026) - names and ids only.
  projectCrew: ProjectCrew[];
  plans: { id: string; title: string; kind: "pdf" | "image" }[];
  // subbies: the subcontractors added by name who have signed this version ("<name> (<company> - subcontractor)").
  swms: { id: string; title: string; version: number; supervisorSigned: boolean; signedCount: number; subbies: string[] } | null;
  // prestarts: today's (on its own day); earlier: records on this job for an earlier day that aren't in toolboxes.
  prestarts: LinkRecordDTO[]; toolboxes: LinkRecordDTO[]; toolboxDone: boolean; earlier: LinkRecordDTO[];
  // A catch-up job (15 Dec 2026): a recent project's latest job - the talk needs a day it's for; project crew only.
  catchUp?: boolean; catchUpProjectId?: string;
};
export type LinkViewDTO = {
  on: true; supervisor: string; jobs: LinkJobDTO[];
  topic: { id: string; week: string; title: string; points: string[]; hasPdf: boolean } | null;
  incidents: { number: string; day: string; type: string; sentAt: string }[];
  week: string; today: string; limits: { crewPerSend: number; photos: number; people: number; forDateDays: number };
  // SUPERVISOR links only (15 Dec 2026): recent projects for a catch-up talk, and talks waiting for this person's signature.
  catchUp: LinkJobDTO[]; waiting: WaitingDTO[];
  media: { on: true; photoMaxBytes: number } | { on: false };
};

const RECORD_SELECT = {
  id: true, kind: true, seq: true, day: true, forDate: true, createdAt: true, topicTitle: true, content: true, jobId: true, projectId: true, week: true,
  signatures: { select: { name: true, company: true, late: true, notSignedIn: true, attendanceId: true, role: true, personKey: true, createdAt: true, viaLinkId: true }, orderBy: { createdAt: "asc" } },
} as const;
type RecRow = {
  id: string; kind: string; seq: number; jobId: string; day: string; forDate: string | null; createdAt: Date; topicTitle: string | null; content: string;
  signatures: { name: string; company: string | null; late: boolean; notSignedIn: boolean | null; attendanceId: string | null; role: string; personKey: string; createdAt: Date; viaLinkId: string | null }[];
};
// SFD-005: each record's label ("Pre-start 2") counted among the records of its job + kind + the day it's for. One read
// of the sibling rows (seq / forDate only) for every job given.
export async function recordLabels(rows: (SeqRow & { id: string })[]): Promise<Map<string, string>> {
  const jobIds = [...new Set(rows.map((r) => r.jobId))];
  const sib = jobIds.length ? await prisma.siteDocRecord.findMany({ where: { jobId: { in: jobIds } }, select: { jobId: true, kind: true, seq: true, forDate: true }, take: 20000 }) : [];
  return new Map(rows.map((r) => [r.id, displayLabel(r, sib)]));
}
// How a signer reads on the link: "<name> (supervisor)", "<name> (<company> - subcontractor)", or the crew member's name.
const signerLabel = (s: { role: string; name: string; company: string | null }) =>
  s.role === "SUPERVISOR" ? `${linkLabel(s.name, "Supervisor")} (supervisor)`
    : s.role === SUBBIE_ROLE ? `${linkLabel(s.name, "Subcontractor")} (${s.company ? `${linkLabel(s.company, "")} - ` : ""}subcontractor)`
      : linkLabel(s.name, "Crew member");
// signedCrew: the ids of the crew list (today's sign-ins on the job) of the people already on it - matched by person
// (a hire worker who already signed by name as a subcontractor counts as on it).
function linkRecord(r: RecRow, crew: CrewRow[], labels: Map<string, string>): LinkRecordDTO {
  const keys = r.signatures.map((s) => s.personKey);
  let title: string | null = null;
  if (r.kind === "TOOLBOX") { try { title = (JSON.parse(r.content) as { title?: string }).title ?? r.topicTitle; } catch { title = r.topicTitle; } }
  const label = labels.get(r.id) ?? recordLabel(r.kind, r.seq);
  return {
    id: r.id, kind: r.kind, label, day: r.day, forDate: r.forDate, forText: forText(label, r.forDate, r.createdAt), sentAt: r.createdAt.toISOString(), title: title ? linkLabel(title, "Toolbox talk") : null,
    signed: r.signatures.map((s) => ({ name: signerLabel(s), late: s.late, notSignedIn: s.notSignedIn === true, note: attendanceNote(s, r.forDate, sydneyDay(s.createdAt)) })),
    signedCrew: crew.filter((c) => alreadySigned(keys, personKey(c))).map((c) => c.id),
    signedPeople: keys.filter((k) => k.startsWith("R:")).map((k) => k.slice(2)),
  };
}

// GET on the link: its jobs (crew, plans, the current SWMS and who's signed it, today's pre-starts, this week's
// toolbox talks), the topic of the week, its own incident reports (number, date and type ONLY), the limits.
export async function linkView(link: ResolvedLink, now = new Date()): Promise<LinkViewDTO> {
  const jobs = await docJobs(link, now);
  const week = mondayOf(sydneyDay(now));
  const pids = [...new Set(jobs.map((j) => j.projectId).filter((x): x is string => !!x))];
  const since = sydneyMidnight(addDays(sydneyDay(now), -LIMITS.sentDays));
  const [plans, topic, incidents, swmsBy] = await Promise.all([
    projectPlans(pids),
    topicFor(week),
    prisma.incidentReport.findMany({ where: { siteLinkId: link.id, createdAt: { gte: since } }, select: { number: true, day: true, type: true, createdAt: true }, orderBy: { number: "desc" }, take: 30 }),
    Promise.all(pids.map(async (pid) => [pid, await projectSwms(pid)] as const)).then((xs) => new Map(xs)),
  ]);
  const out: LinkJobDTO[] = [];
  const crews = new Map(await Promise.all(jobs.map(async (j) => [j.id, await crewOf(j.id, link.person.id)] as const)));
  for (const j of jobs) {
    const crew = crews.get(j.id) ?? [];
    // SFD-001: not anyone signed in today on any of this link's jobs on the project.
    const onSite = jobs.filter((x) => sameSiteSameDay(j, x)).flatMap((x) => signedInIds(crews.get(x.id) ?? []));
    const projectCrew = await projectCrewOf(j, link.person.id, onSite, now);
    const sw = j.projectId ? swmsBy.get(j.projectId)?.current ?? null : null;
    const signed = sw ? await prisma.swmsSignature.findMany({ where: { fileId: sw.id }, select: { personKey: true, role: true, name: true, company: true }, orderBy: { createdAt: "asc" } }) : [];
    const signedKeys = new Set(signed.flatMap((s) => signerKeys(s.personKey)));
    // Today's pre-starts on this job (on its own day); this week's toolbox talks on its project (or this job, with no
    // project) - a talk for an earlier day this week counts, one for an earlier week doesn't (its week is that week's);
    // and what was sent on this job for an earlier day (15 Dec 2026).
    const [pre, tbx, back] = await Promise.all([
      prisma.siteDocRecord.findMany({ where: { jobId: j.id, kind: "PRESTART", forDate: null }, select: RECORD_SELECT, orderBy: { seq: "asc" }, take: 10 }),
      prisma.siteDocRecord.findMany({ where: { kind: "TOOLBOX", week: mondayOf(j.day), ...(j.projectId ? { projectId: j.projectId } : { jobId: j.id }) }, select: RECORD_SELECT, orderBy: { createdAt: "asc" }, take: 10 }),
      prisma.siteDocRecord.findMany({ where: { jobId: j.id, forDate: { not: null } }, select: RECORD_SELECT, orderBy: { createdAt: "asc" }, take: 20 }),
    ]);
    const inTbx = new Set(tbx.map((r) => r.id));
    const labels = await recordLabels([...pre, ...tbx, ...back]);
    out.push({
      id: j.id, day: j.day, night: j.night, label: `${linkLabel(j.projectName, "Job")}${j.night ? " (night)" : ""} · ${dayText(j.day)}`,
      projectName: linkLabel(j.projectName, "Job"), jobNo: j.jobNo ? linkLabel(j.jobNo, "") || null : null, hasProject: !!j.projectId,
      crew: crew.map((c) => ({ id: c.id, name: crewName(c), company: crewCompany(c), staff: !!c.resourceId, in: clock(c.signInAt), out: clock(c.signOutAt), swmsSigned: signedKeys.has(personKey(c)) })),
      projectCrew,
      plans: plans.filter((p) => p.projectId === j.projectId).map((p) => ({ id: p.id, title: linkLabel(p.title, "Plan"), kind: p.mime === "application/pdf" ? "pdf" : "image" })),
      swms: sw ? { id: sw.id, title: linkLabel(sw.title, "SWMS"), version: sw.version ?? 1, supervisorSigned: !!link.person.id && signedKeys.has(`R:${link.person.id}`), signedCount: signed.length, subbies: signed.filter((s) => s.role === SUBBIE_ROLE).map(signerLabel) } : null,
      prestarts: pre.map((r) => linkRecord(r, crew, labels)), toolboxes: tbx.map((r) => linkRecord(r, crew, labels)), toolboxDone: tbx.length > 0,
      earlier: back.filter((r) => !inTbx.has(r.id)).map((r) => linkRecord(r, crew, labels)),
    });
  }
  const todayPids = new Set(jobs.map((j) => j.projectId));
  const recent = (await recentProjectJobs(link, now)).filter((j) => !todayPids.has(j.projectId));
  const catchUp: LinkJobDTO[] = await Promise.all(recent.map(async (j) => ({
    id: j.id, day: j.day, night: j.night, label: `${linkLabel(j.projectName, "Job")}${j.night ? " (night)" : ""} · last on ${dayText(j.day)}`,
    projectName: linkLabel(j.projectName, "Job"), jobNo: j.jobNo ? linkLabel(j.jobNo, "") || null : null, hasProject: true,
    crew: [], projectCrew: await projectCrewOf(j, link.person.id, [], now), plans: [], swms: null, prestarts: [], toolboxes: [], toolboxDone: false, earlier: [], catchUp: true, catchUpProjectId: j.projectId ?? undefined,
  })));
  return {
    catchUp, waiting: await waitingFor(link, now),
    on: true, supervisor: linkLabel(link.person.name, "Supervisor"), jobs: out, week, today: sydneyDay(now),
    topic: topic ? { id: topic.id, week: topic.week, title: linkLabel(topic.title, "Topic of the week"), points: jsonList(topic.points).map((p) => linkLabel(p, "")).filter(Boolean), hasPdf: !!topic.fileId } : null,
    incidents: incidents.map((i) => ({ number: `INC-${String(i.number).padStart(4, "0")}`, day: i.day, type: i.type, sentAt: i.createdAt.toISOString() })),
    limits: { crewPerSend: LIMITS.crewPerSend, photos: LIMITS.photos, people: LIMITS.people, forDateDays: FOR_DATE_DAYS },
    media: mediaOn() ? { on: true, photoMaxBytes: MEDIA_LIMITS.photoMaxBytes } : { on: false },
  };
}

// The tile on the link's home: "Toolbox talk done this week ✓" or "Due this week" (any of its jobs without one).
export async function tileState(link: ResolvedLink, now = new Date()): Promise<{ toolboxDue: boolean; jobs: number }> {
  const jobs = await docJobs(link, now);
  let due = false;
  for (const j of jobs) {
    const n = await prisma.siteDocRecord.count({ where: { kind: "TOOLBOX", week: mondayOf(j.day), ...(j.projectId ? { projectId: j.projectId } : { jobId: j.id }) } });
    if (!n) { due = true; break; }
  }
  return { toolboxDue: due, jobs: jobs.length };
}

// ---------- files to read ----------

// A plan (not archived) or the CURRENT SWMS of a project this link has a job on today - or null. Never another
// project's file, never a superseded or archived one, never a topic file (see topicFile).
export async function linkFile(link: ResolvedLink, fileId: string, now = new Date(), read = true) {
  if (!/^[a-z0-9]{10,40}$/.test(fileId)) return null;
  const f = await prisma.siteDocFile.findUnique({ where: { id: fileId }, select: { id: true, projectId: true, kind: true, title: true, fileName: true, mime: true } });
  if (!f || !f.projectId || (f.kind !== "PLAN" && f.kind !== "SWMS")) return null;
  const jobs = await docJobs(link, now);
  if (!jobs.some((j) => j.projectId === f.projectId)) return null;
  if ((await archivedIds([f.id])).size) return null;
  if (f.kind === "SWMS" && (await projectSwms(f.projectId)).current?.id !== f.id) return null;
  return { ...f, bytes: read ? await readSiteDocFile(f.fileName) : Buffer.alloc(0) };
}
// This week's topic PDF only (any link that may use site documents - the topic is for every site).
export async function topicFile(topicId: string, now = new Date(), read = true) {
  if (!/^[a-z0-9]{10,40}$/.test(topicId)) return null;
  const t = await topicFor(mondayOf(sydneyDay(now)));
  if (!t || t.id !== topicId || !t.fileId) return null;
  const f = await prisma.siteDocFile.findUnique({ where: { id: t.fileId }, select: { kind: true, title: true, fileName: true, mime: true } });
  if (!f || f.kind !== "TOPIC") return null;
  return { ...f, bytes: read ? await readSiteDocFile(f.fileName) : Buffer.alloc(0) };
}

// SD-001: the link a document ticket was made for, by its id - the same rules as resolveLink (lib/siteLinks.ts): not
// switched off, a hand-over link not past its day and with its job, a person's link whose person is still active, and
// only SUPERVISOR / HANDOVER (linkMayUse). Never by the secret - the ticket address doesn't carry it.
export async function linkById(id: string): Promise<ResolvedLink | null> {
  if (!/^[a-z0-9]{10,40}$/.test(id)) return null;
  const l = await prisma.siteLink.findUnique({ where: { id }, select: { id: true, kind: true, revokedAt: true, jobId: true, expiresAt: true, resource: { select: { id: true, name: true, active: true } } } });
  if (!l || l.revokedAt || !l.resource || !l.resource.active) return null;
  if (l.kind !== "SUPERVISOR" && l.kind !== "HANDOVER") return null;
  if (l.kind === "HANDOVER" && (!l.expiresAt || l.expiresAt < new Date() || !l.jobId)) return null;
  const link: ResolvedLink = { id: l.id, kind: l.kind, jobId: l.jobId, person: { id: l.resource.id, name: l.resource.name }, shared: false, toolboxes: [] };
  return linkMayUse(link) ? link : null;
}
// May this link open this file right now? (Before a ticket is made, and again when it's used.)
export async function linkMayOpen(link: ResolvedLink, kind: "F" | "T", id: string, now = new Date(), read = true) {
  return kind === "F" ? linkFile(link, id, now, read) : topicFile(id, now, read);
}
// ---------- caps ----------

async function todayCount(kind: keyof typeof LIMITS.perLinkDay, linkId: string, now: Date) {
  if (kind === "subbies") return subbiesToday(linkId, now);
  const since = { gte: sydneyMidnight(sydneyDay(now)) };
  if (kind === "swms") return prisma.swmsSignature.count({ where: { siteLinkId: linkId, createdAt: since } });
  if (kind === "records") return prisma.siteDocRecord.count({ where: { siteLinkId: linkId, createdAt: since } });
  if (kind === "lateSignOns") return prisma.siteDocSignature.count({ where: { siteLinkId: linkId, late: true, createdAt: since } });
  return prisma.incidentReport.count({ where: { siteLinkId: linkId, createdAt: since } });
}
export async function overCap(kind: keyof typeof LIMITS.perLinkDay, linkId: string, now: Date, adding = 1) {
  return (await todayCount(kind, linkId, now)) + adding > LIMITS.perLinkDay[kind];
}
const CAP_MESSAGE = "That's a lot for one day on this link - call the office.";
const isClash = (e: unknown) => (e as { code?: string } | null)?.code === "P2002";

// ---------- a SWMS sign-on ----------

// POST on the link: one person signs the current SWMS of the job's project - picked from today's crew on that job
// (or the supervisor themselves), ticked, signed. One a person a version.
export async function signSwms(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<{ signed: { name: string; version: number } } | Fail> {
  if (!linkMayUse(link)) return { error: "This link can't do that.", status: 403 };
  const job = await docJob(link, body.jobId, now);
  if (!job) return { error: "That job isn't one of yours today.", status: 403 };
  if (!job.projectId) return { error: "This job has no project, so it has no SWMS.", status: 400 };
  const sw = (await projectSwms(job.projectId)).current;
  if (!sw || sw.id !== body.fileId) return { error: "That isn't the current SWMS any more - go back and open it again.", status: 409 };
  const p = parseSignOn(body, { allowSupervisor: true });
  if ("error" in p) return { error: p.error, status: 400 };
  let who: { key: string; resourceId: string | null; attendanceId: string | null; name: string; company: string | null; trade: string | null; role: "CREW" | "SUPERVISOR" | typeof SUBBIE_ROLE };
  if (p.supervisor) who = { key: `R:${link.person.id}`, resourceId: link.person.id, attendanceId: null, name: link.person.name, company: null, trade: null, role: "SUPERVISOR" };
  else if (p.sub) {
    // A subcontractor added by name (3 Dec 2026): not staff, not this link's own person - no sign-in is made.
    const no = checkSubbie(p.sub, { staffNames: await staffNames(), selfName: link.person.name, signedKeys: [] });
    if (no) return refuseSubbie(link.id, no, "SWMS", now);
    const f = subbieFields(p.sub);
    who = { key: f.personKey, resourceId: null, attendanceId: null, name: f.name, company: f.company, trade: f.trade, role: SUBBIE_ROLE };
  } else {
    const c = pickCrew(await crewOf(job.id, link.person.id), p.attendanceId);
    if ("error" in c) return { error: c.error, status: 400 };
    who = { key: personKey(c), resourceId: c.resourceId, attendanceId: c.id, name: crewName(c), company: crewCompany(c), trade: null, role: "CREW" };
  }
  const sig = readSignature(p.signature, who.name);
  if ("error" in sig) return { error: sig.error, status: 400 };
  return serial(async () => {
    if (await overCap("swms", link.id, now)) return { error: CAP_MESSAGE, status: 429 };
    if (who.role === SUBBIE_ROLE && overSubbieCap(await subbiesToday(link.id, now), 1)) return { error: SUBBIE_CAP, status: 429 };
    const already = await prisma.swmsSignature.findMany({ where: { fileId: sw.id }, select: { personKey: true, sha256: true } });
    if (alreadySigned(already.map((a) => a.personKey), who.key)) return { error: who.role === SUBBIE_ROLE ? SUBBIE_DONE(who.name) : `${who.name} has already signed this version.`, status: 409 };
    if (already.some((a) => a.sha256 === sig.sha256)) return { error: SAME_SIGNATURE, status: 400 };
    try {
      await prisma.swmsSignature.create({
        data: {
          fileId: sw.id, projectId: job.projectId!, version: sw.version ?? 1, role: who.role, personKey: who.key, resourceId: who.resourceId, attendanceId: who.attendanceId,
          name: who.name.slice(0, 80), company: who.company?.slice(0, 80) ?? null, trade: who.trade, understood: true, png: sig.png, bytes: sig.bytes, sha256: sig.sha256,
          jobId: job.id, siteLinkId: link.id, linkKind: link.kind, runBy: link.person.name.slice(0, 80),
        },
      });
    } catch (e) {
      if (isClash(e)) return { error: `${who.name} has already signed this version.`, status: 409 };
      throw e;
    }
    return { signed: { name: linkLabel(who.name, "Crew member"), version: sw.version ?? 1 } };
  });
}

// ---------- a pre-start meeting / toolbox talk ----------

// The signature row's "who" fields: a crew member from the day's sign-ins, Lobos crew from the project who isn't signed
// in (15 Dec 2026 - notSignedIn, no sign-in made), or a subcontractor added by name (3 Dec 2026). The time is never
// here: createdAt is the database's own now().
type SignerFields = { role: string; personKey: string; resourceId: string | null; attendanceId: string | null; name: string; company: string | null; trade: string | null; notSignedIn: boolean | null };
const crewFields = (c: Crew): SignerFields => ({ role: "CREW", personKey: personKey(c), resourceId: c.resourceId, attendanceId: c.id, name: crewName(c).slice(0, 80), company: crewCompany(c)?.slice(0, 80) ?? null, trade: null, notSignedIn: null });
const projectCrewFields = (p: ProjectCrew): SignerFields => ({ role: "CREW", personKey: `R:${p.id}`, resourceId: p.id, attendanceId: null, name: p.name.slice(0, 80), company: null, trade: null, notSignedIn: true });
type CheckedCrew = { fields: SignerFields; sig: Signature };
async function checkCrewSigs(job: { id: string; projectId: string | null }, self: { id: string | null; name: string }, list: { attendanceId: string | null; resourceId: string | null; sub: SubbieInput | null; signature: string }[], onSite: Set<string>, now: Date, crewOverride?: Crew[]): Promise<CheckedCrew[] | { error: string; refused?: { code: SubbieRefusalCode; error: string } }> {
  // A catch-up talk (crewOverride = []): no crew list from sign-ins - project crew and subcontractors only.
  const crew = crewOverride ?? await crewOf(job.id, self.id);
  const staff = list.some((x) => x.sub) ? await staffNames() : [];
  const project = list.some((x) => x.resourceId) ? await projectCrewOf(job, self.id, onSite, now) : [];
  const out: CheckedCrew[] = [];
  for (const x of list) {
    if (x.sub) {
      const no = checkSubbie(x.sub, { staffNames: staff, selfName: self.name, signedKeys: [] });
      if (no) return { error: no.error, refused: no };
      const sig = readSignature(x.signature, x.sub.name);
      if ("error" in sig) return sig;
      out.push({ fields: { ...subbieFields(x.sub), notSignedIn: null }, sig });
      continue;
    }
    if (x.resourceId) {
      // Signed in today on this job, or another of the link's jobs on the project (SFD-001)? Pick them from a crew list.
      if (onSite.has(x.resourceId) || crew.some((c) => c.resourceId === x.resourceId)) return { error: "They're signed in today - pick them from today's crew." };
      const p = pickProjectCrew(project, x.resourceId);
      if ("error" in p) return p;
      const sig = readSignature(x.signature, p.name);
      if ("error" in sig) return sig;
      out.push({ fields: projectCrewFields(p), sig });
      continue;
    }
    const c = pickCrew(crew, x.attendanceId);
    if ("error" in c) return c;
    const sig = readSignature(x.signature, crewName(c));
    if ("error" in sig) return sig;
    out.push({ fields: crewFields(c), sig });
  }
  // Once a person: a hire worker picked from the crew and the same name + company added by name are one person; a
  // Labour-register person is R:<id> whichever list they came from.
  const seen = new Set<string>();
  for (const x of out) {
    const ks = signerKeys(x.fields.personKey);
    if (ks.some((k) => seen.has(k))) return { error: "Someone is on the list twice." };
    ks.forEach((k) => seen.add(k));
  }
  return out;
}

// POST on the link: Send a pre-start meeting or a toolbox talk - checked in full first (the job is this link's today,
// every crew member is one of that job's sign-ins today and ticked, every signature's bytes, the topic of the week is
// this week's), then one at a time: the day's cap, its number on the job ("Pre-start 2") and the one create with every
// signature. Locked once sent.
export async function sendRecord(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<{ record: LinkRecordDTO } | Fail> {
  if (!linkMayUse(link)) return { error: "This link can't do that.", status: 403 };
  // A catch-up talk (15 Dec 2026): a recent project of this SUPERVISOR link's person - on their latest job of it.
  let catchUp: CatchUpJob | null = null;
  if (body.catchUpProjectId !== undefined) {
    if (link.kind !== "SUPERVISOR") return { error: "Catch-up talks are on your own supervisor link.", status: 403 };
    catchUp = await catchUpJob(link, body.catchUpProjectId, now);
    if (!catchUp) return { error: "You weren't on that project in the last 30 days.", status: 403 };
    body = { ...body, jobId: catchUp.id };
  }
  const p = parseRecord(body, sydneyDay(now));
  if ("error" in p) return { error: p.error, status: 400 };
  if (catchUp && !p.forDate) return { error: "Pick the day the talk was for.", status: 400 };
  if (catchUp && p.crew.some((x) => x.attendanceId)) return { error: "In a catch-up talk, pick people from the project list.", status: 400 };
  const job = catchUp ?? await docJob(link, p.jobId, now);
  if (!job) return { error: "That job isn't one of yours today.", status: 403 };
  // "This talk is for" (15 Dec 2026): an earlier day, or null for the job's own day. The record stays on this job.
  // SFD-002: never later than the job's own day (yesterday's night shift, "today" picked).
  if (p.forDate && p.forDate > job.day) return { error: forDateAfterJob(job.day), status: 400 };
  // A catch-up talk always keeps its day (it's how it's found to sign) - even the job's own day.
  const forDate = catchUp ? p.forDate : storedForDate(p.forDate, job.day);
  const week = recordWeek(job.day, forDate);
  const onSite = catchUp || !p.crew.some((x) => x.resourceId) ? new Set<string>() : await signedInOnSite(link, job, now);
  const crew = await checkCrewSigs(job, { id: link.person.id, name: link.person.name }, p.crew, onSite, now, catchUp ? [] : undefined);
  if ("error" in crew) return crew.refused ? refuseSubbie(link.id, crew.refused, "RECORD", now) : { error: crew.error, status: 400 };
  const sup = readSignature(p.supervisorSignature, "Supervisor");
  if ("error" in sup) return { error: sup.error, status: 400 };
  if (!allDifferent([...crew.map((x) => x.sig), sup])) return { error: SAME_SIGNATURE, status: 400 };
  let content: string, topicId: string | null = null, topicTitle: string | null = null;
  if (p.kind === "PRESTART") content = JSON.stringify((p as PrestartInput).topics.map((t) => ({ key: t.key, label: topicLabel(t.key), notes: t.notes })));
  else {
    const t = p as ToolboxInput;
    let officePoints: string[] = [];
    let title = t.title;
    if (t.source === "OFFICE") {
      // The topic of the week is this week's - a talk for an earlier week types its own topic.
      if (week !== mondayOf(sydneyDay(now))) return { error: "The topic of the week is this week's - for an earlier week, type the topic.", status: 400 };
      const cur = await topicFor(mondayOf(sydneyDay(now)));
      if (!cur || cur.id !== t.topicId) return { error: "The topic of the week has changed - go back and open it again.", status: 409 };
      topicId = cur.id; topicTitle = cur.title; title = cur.title; officePoints = jsonList(cur.points);
    }
    content = JSON.stringify({ source: t.source, title, officePoints, points: t.points, sitePoints: t.sitePoints });
    topicTitle = topicTitle ?? title;
  }
  const made = await serial(async (): Promise<{ id: string } | Fail> => {
    if (await overCap("records", link.id, now)) return { error: CAP_MESSAGE, status: 429 };
    const subs = crew.filter((x) => x.fields.role === SUBBIE_ROLE).length;
    if (subs && overSubbieCap(await subbiesToday(link.id, now), subs)) return { error: SUBBIE_CAP, status: 429 };
    const { row } = await allocateNumber(
      async () => (await prisma.siteDocRecord.aggregate({ where: { jobId: job.id, kind: p.kind }, _max: { seq: true } }))._max.seq ?? 0,
      (seq) => prisma.siteDocRecord.create({
        data: {
          kind: p.kind, seq, jobId: job.id, projectId: job.projectId, day: job.day, week, forDate, projectName: job.projectName.slice(0, 200), jobNo: job.jobNo,
          content, notes: p.notes, topicId, topicTitle: topicTitle?.slice(0, 200) ?? null, supervisorName: link.person.name.slice(0, 80), supervisorResourceId: link.person.id,
          siteLinkId: link.id, linkKind: link.kind,
          signatures: {
            create: [
              ...crew.map(({ fields, sig }) => ({
                ...fields, understood: true, late: false, png: sig.png, bytes: sig.bytes, sha256: sig.sha256, siteLinkId: link.id,
              })),
              { role: "SUPERVISOR", personKey: `R:${link.person.id}`, resourceId: link.person.id, attendanceId: null, name: link.person.name.slice(0, 80), company: null, understood: true, late: false, png: sup.png, bytes: sup.bytes, sha256: sup.sha256, siteLinkId: link.id },
            ],
          },
        },
        select: { id: true },
      }),
    );
    return row;
  });
  if ("error" in made) return made;
  const r = await prisma.siteDocRecord.findUnique({ where: { id: made.id }, select: RECORD_SELECT });
  return { record: linkRecord(r!, catchUp ? [] : await crewOf(job.id, link.person.id), await recordLabels([r!])) };
}

// POST on the link: a late arrival signs on to a sent pre-start / toolbox talk - an added signature (late), never an
// edit. A pre-start: its own job, one of this link's today (same day). A toolbox talk (SD-010, Ilies 26 Nov 2026: "any
// day that week"): any day of that Sydney week, on that job's project, while this link has a job there that day. The
// person: one of that day's sign-ins on it, not already on the record.
export async function lateSignOn(link: ResolvedLink, recordId: string, body: Record<string, unknown>, now = new Date()): Promise<{ record: LinkRecordDTO } | Fail> {
  if (!linkMayUse(link)) return { error: "This link can't do that.", status: 403 };
  if (!/^[a-z0-9]{10,40}$/.test(recordId)) return { error: "not found", status: 404 };
  const rec = await prisma.siteDocRecord.findUnique({ where: { id: recordId }, select: { id: true, jobId: true, kind: true, projectId: true, week: true, forDate: true } });
  if (!rec) return { error: "not found", status: 404 };
  const jobs = lateSignOnJobs(rec, await docJobs(link, now));
  if (!jobs.length) return { error: rec.kind === "TOOLBOX" && !rec.forDate ? "That toolbox talk isn't on one of your jobs this week." : "That isn't one of your jobs today.", status: 403 };
  const p = parseSignOn(body, { allowSupervisor: false, allowProjectCrew: true });
  if ("error" in p) return { error: p.error, status: 400 };
  let job = jobs[0];
  // Who: one of the crew on one of those jobs - or a subcontractor added by name (3 Dec 2026; no sign-in is made).
  let fields: SignerFields;
  if (p.sub) {
    const no = checkSubbie(p.sub, { staffNames: await staffNames(), selfName: link.person.name, signedKeys: [] });
    if (no) return refuseSubbie(link.id, no, "LATE", now);
    fields = { ...subbieFields(p.sub), notSignedIn: null };
  } else if (p.resourceId) {
    // Lobos crew from the project's last 30 days, not signed in (15 Dec 2026) - not anyone signed in today on any of the
    // link's jobs on that project (SFD-001) or on the jobs the record takes late sign-ons from.
    const crews = await Promise.all(jobs.map((j) => crewOf(j.id, link.person.id)));
    const onSite = await signedInOnSite(link, job, now);
    signedInIds(crews.flat()).forEach((id) => onSite.add(id));
    if (onSite.has(p.resourceId)) return { error: "They're signed in today - pick them from today's crew.", status: 400 };
    const pc = pickProjectCrew(await projectCrewOf(job, link.person.id, onSite, now), p.resourceId);
    if ("error" in pc) return { error: pc.error, status: 400 };
    fields = projectCrewFields(pc);
  } else {
    let c: Awaited<ReturnType<typeof crewOf>>[number] | { error: string } = { error: "Pick the person from today's crew." };
    for (const j of jobs) {
      c = pickCrew(await crewOf(j.id, link.person.id), p.attendanceId);
      if (!("error" in c)) { job = j; break; }
    }
    if ("error" in c) return { error: c.error, status: 400 };
    fields = crewFields(c);
  }
  const sig = readSignature(p.signature, fields.name);
  if ("error" in sig) return { error: sig.error, status: 400 };
  const isSub = fields.role === SUBBIE_ROLE;
  const twice = isSub ? SUBBIE_DONE(fields.name) : `${fields.name} has already signed on.`;
  const done = await serial(async (): Promise<true | Fail> => {
    if (await overCap("lateSignOns", link.id, now)) return { error: CAP_MESSAGE, status: 429 };
    if (isSub && overSubbieCap(await subbiesToday(link.id, now), 1)) return { error: SUBBIE_CAP, status: 429 };
    const on = await prisma.siteDocSignature.findMany({ where: { recordId: rec.id }, select: { personKey: true, sha256: true } });
    if (alreadySigned(on.map((s) => s.personKey), fields.personKey)) return { error: twice, status: 409 };
    if (on.some((s) => s.sha256 === sig.sha256)) return { error: SAME_SIGNATURE, status: 400 };
    try {
      await prisma.siteDocSignature.create({
        data: { recordId: rec.id, ...fields, understood: true, late: true, png: sig.png, bytes: sig.bytes, sha256: sig.sha256, siteLinkId: link.id },
      });
    } catch (e) {
      if (isClash(e)) return { error: twice, status: 409 };
      throw e;
    }
    return true;
  });
  if (done !== true) return done;
  const r = await prisma.siteDocRecord.findUnique({ where: { id: rec.id }, select: RECORD_SELECT });
  return { record: linkRecord(r!, await crewOf(job.id, link.person.id), await recordLabels([r!])) };
}

// ---------- checking a name before anyone signs (3 Dec 2026) ----------

// POST on the link: { subcontractor, recordId? | jobId + fileId? } - the same rules as the sign-on itself (fields, not
// this link's person, not a Lobos company, not staff, not already on that record / SWMS version, the day's 60), so the
// phone can say "no" before the person reads and signs. Staff / Lobos refusals are counted exactly as at Send. Nothing
// is signed or saved here except that refusal row; Send and the sign-ons check everything again.
export async function checkSubbieOnLink(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<{ ok: true; subcontractor: SubbieInput } | Fail> {
  if (!linkMayUse(link)) return { error: "This link can't do that.", status: 403 };
  const s = parseSubbie(body.subcontractor);
  if ("error" in s) return { error: s.error, status: 400 };
  let signedKeys: string[] = [];
  if (body.recordId !== undefined) {
    const recordId = typeof body.recordId === "string" ? body.recordId : "";
    if (!/^[a-z0-9]{10,40}$/.test(recordId)) return { error: "not found", status: 404 };
    const rec = await prisma.siteDocRecord.findUnique({ where: { id: recordId }, select: { id: true, jobId: true, kind: true, projectId: true, week: true, forDate: true } });
    if (!rec) return { error: "not found", status: 404 };
    if (!lateSignOnJobs(rec, await docJobs(link, now)).length) return { error: "That isn't one of your jobs.", status: 403 };
    signedKeys = (await prisma.siteDocSignature.findMany({ where: { recordId: rec.id }, select: { personKey: true } })).map((x) => x.personKey);
  } else if (body.fileId !== undefined) {
    const job = await docJob(link, body.jobId, now);
    if (!job) return { error: "That job isn't one of yours today.", status: 403 };
    const sw = job.projectId ? (await projectSwms(job.projectId)).current : null;
    if (!sw || sw.id !== body.fileId) return { error: "That isn't the current SWMS any more - go back and open it again.", status: 409 };
    signedKeys = (await prisma.swmsSignature.findMany({ where: { fileId: sw.id }, select: { personKey: true } })).map((x) => x.personKey);
  }
  const no = checkSubbie(s, { staffNames: await staffNames(), selfName: link.person.name, signedKeys });
  if (no) return refuseSubbie(link.id, no, "CHECK", now);
  if (overSubbieCap(await subbiesToday(link.id, now), 1)) return { error: SUBBIE_CAP, status: 429 };
  return { ok: true, subcontractor: s };
}

// ---------- F. truck & plant pre-starts on the job today (read only) ----------

// The trucks and Lobos-owned machines booked on this job (its board allocations), with today's pre-start / post-check
// from the existing checks (lib/prestart/): who did it (first name), when, how many faults. Words and times only -
// money-free (no rates, no hire figures).
export async function jobPrestarts(link: ResolvedLink, jobId: string, now = new Date()) {
  const job = await docJob(link, jobId, now);
  if (!job) return null;
  const booked = await prisma.assignment.findMany({
    where: { jobId: job.id, resource: { OR: [{ type: "VEHICLE" }, { type: "EQUIPMENT", ownership: "OWNED" }] } },
    select: { resourceId: true, resource: { select: { name: true, type: true } } },
    take: 60,
  });
  const ids = booked.map((b) => b.resourceId);
  const [truckIns, sessions] = ids.length ? await Promise.all([
    prisma.siteAttendance.findMany({ where: { place: "VEHICLE", vehicleId: { in: ids }, date: job.day, removedAt: null, status: { not: "REJECTED" } }, select: { id: true, vehicleId: true } }),
    prisma.plantCheckSession.findMany({ where: { resourceId: { in: ids }, day: job.day }, select: { id: true } }),
  ]) : [[], []];
  const checks = truckIns.length || sessions.length ? await prisma.prestartCheck.findMany({
    where: { OR: [...(truckIns.length ? [{ attendanceId: { in: truckIns.map((t) => t.id) } }] : []), ...(sessions.length ? [{ sessionId: { in: sessions.map((s) => s.id) } }] : [])] },
    select: { resourceId: true, kind: true, personName: true, faultCount: true, createdAt: true }, orderBy: { createdAt: "asc" },
  }) : [];
  const first = (n: string) => nameWithoutAmounts(n).split(/\s+/)[0] || "Someone";
  return booked.map((b) => {
    const mine = checks.filter((c) => c.resourceId === b.resourceId);
    const pre = mine.filter((c) => c.kind === "PRE"), post = mine.filter((c) => c.kind === "POST");
    return {
      machine: linkLabel(b.resource.name, b.resource.type === "VEHICLE" ? "Truck" : "Machine"), truck: b.resource.type === "VEHICLE",
      pre: pre.length ? { by: first(pre[0].personName), at: clock(pre[0].createdAt), faults: pre.reduce((a, c) => a + c.faultCount, 0) } : null,
      post: post.length ? { by: first(post[post.length - 1].personName), at: clock(post[post.length - 1].createdAt), faults: post.reduce((a, c) => a + c.faultCount, 0) } : null,
    };
  }).sort((a, b) => Number(!!a.pre) - Number(!!b.pre) || a.machine.localeCompare(b.machine));
}
