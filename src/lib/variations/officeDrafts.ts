// Office drafts - the server side (Ilies, 16 Dec 2026: the owner and Alex fill in a variation docket in the office, on any job
// of the last 30 days "regardless of allocations", with "no supervisors. come from office (alex r)"). The rules and words:
// officeDraftRules.ts. The same form, checks and limits as a phone draft (draftRules.ts parseDraft - no "$", no hidden
// characters, the row limits; 128 KB a save, the route), saved as an OPEN VariationDraft changed in place on condition of its
// version. It is sent only by "Send to client to sign" from the office (signLinks.ts sendFromOffice) - no Lobos signature.
//
// It belongs to the office login that made it (officeUserId / officeUserName); its resourceId and siteLinkId are
// "office:<user id>" and its linkKind OFFICE, so no site link query can ever match it, and draftAccess.ts draftWhere also asks
// for officeUserId null. The owner and every COORDINATOR login can open, change and discard any office draft. A draft on a
// live sign link can't be changed (the same lock as the phone's). No signature is ever in a draft.
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { BUILDING_AGENT_EMAIL } from "../session";
import { NOT_RUN } from "../dailyLog/store";
import { mediaOn } from "../media/store";
import { MEDIA_LIMITS, mediaRef } from "../media/rules";
import type { Party } from "../media/protocol";
import { isUniqueClash, LIMITS, variationItemMode } from "./rules";
import { DRAFT_CHANGED, DRAFT_DAY_FULL, DRAFT_JOB_FIXED, DRAFT_LIMITS, DRAFT_PHOTO_GONE, FORM_KEY_USED, formKeyOf, isDraftId, parseDraft, readDraft, type DraftContent, type DraftOpenDTO, type DraftSavedDTO } from "./draftRules";
import { closedReason, draftJob, type DocketJob, type Draft, type DraftFail } from "./draftAccess";
import { dayStart, linkJob, sydneyDay } from "./store";
import { serial } from "./serial";
import { tellOwnerManyDrafts } from "./draftWatch";
import { liveItemFor, signLinkStates } from "./signLinkLock";
import { DRAFT_WITH_CLIENT, signLinksOn } from "./signLinkRules";
import { OFFICE_JOB_NOT_ALLOWED, OFFICE_KIND, OFFICE_NO_REPLACE, mayWorkOfficeDrafts, officeJobOk, officeJobWindow, officeKey } from "./officeDraftRules";

export type OfficeUser = { id: string; name: string; email: string; role: string };
type Saved = { draft: DraftSavedDTO };
const NO: DraftFail = { error: "You don't have permission to do that", status: 403 };
const GONE: DraftFail = { error: "That draft isn't there any more.", status: 404 };
const KEY_USED: DraftFail = { error: FORM_KEY_USED, status: 409, newKey: true };
const may = (u: OfficeUser) => mayWorkOfficeDrafts(u, BUILDING_AGENT_EMAIL);
const dateOnly = (day: string) => new Date(`${day}T00:00:00.000Z`);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const OFFICE_DRAFT: Prisma.VariationDraftWhereInput = { officeUserId: { not: null } };

// ---------- jobs ----------

const JOB = {
  id: true, date: true, shift: true, status: true, cancelledAt: true, title: true, projectId: true, client: true, siteAddress: true, siteCode: true,
  project: { select: { name: true, client: true, address: true, jobNo: true } },
} as const;
type JobRow = Prisma.JobGetPayload<{ select: typeof JOB }>;
const toDocketJob = (j: JobRow): DocketJob => ({
  id: j.id, projectId: j.projectId ?? null, day: isoDay(j.date), night: j.shift === "NIGHT",
  projectName: j.project?.name ?? j.title, jobNo: j.project?.jobNo ?? j.siteCode ?? null, address: j.project?.address ?? j.siteAddress ?? null, client: j.project?.client ?? j.client ?? null,
});
const okNow = (j: JobRow, now: Date) => officeJobOk({ day: isoDay(j.date), status: j.status, cancelled: !!j.cancelledAt, name: j.project?.name ?? j.title }, sydneyDay(now), NOT_RUN);

// Every job the office may start a docket for now - today back 30 days, newest first. Who was allocated or signed in plays no
// part (Ilies: "regardless of allocations").
export async function officeJobs(now = new Date()): Promise<DocketJob[]> {
  const w = officeJobWindow(sydneyDay(now));
  const rows = await prisma.job.findMany({
    where: { date: { gte: dateOnly(w.from), lte: dateOnly(w.to) }, status: { notIn: NOT_RUN }, cancelledAt: null },
    select: JOB, orderBy: [{ date: "desc" }, { shift: "asc" }, { title: "asc" }], take: 3000,
  });
  return rows.filter((j) => okNow(j, now)).map(toDocketJob).sort((a, b) => b.day.localeCompare(a.day) || a.projectName.localeCompare(b.projectName) || Number(a.night) - Number(b.night));
}
// One job, if the office may start a docket for it now.
export async function officeJob(jobId: unknown, now = new Date()): Promise<DocketJob | null> {
  if (typeof jobId !== "string" || !/^[a-z0-9]{10,40}$/.test(jobId)) return null;
  const j = await prisma.job.findUnique({ where: { id: jobId }, select: JOB });
  return j && okNow(j, now) ? toDocketJob(j) : null;
}
// The job a save is for: an office draft keeps its own job on any later day; it moves only while its own is still in the window.
async function jobFor(draft: Draft | null, jobId: unknown, now: Date): Promise<DocketJob | DraftFail> {
  const own = draft ? await draftJob(draft) : null;
  if (own && (jobId === draft!.jobId || jobId === own.id)) return own;
  if (own && !(await officeJob(own.id, now))) return { error: DRAFT_JOB_FIXED, status: 403 };
  return (await officeJob(jobId, now)) ?? { error: OFFICE_JOB_NOT_ALLOWED, status: 403 };
}

// ---------- the form's view ----------

// What the office form needs - the phone's own shape (rules.ts LinkViewDTO), so it is the same form: the jobs, who it's
// prepared by, no sent list (a correction stays the supervisor's), photos, the limits and the row kind.
export async function officeView(user: OfficeUser, now = new Date()) {
  if (!may(user)) return NO;
  const jobs = await officeJobs(now);
  return {
    on: true, jobs: jobs.map(linkJob), personId: officeKey(user.id), lobosName: user.name, office: true,
    drafts: { rows: [], total: 0, next: null }, sent: [], sentToday: 0, perDay: LIMITS.perLinkDay,
    media: mediaOn() ? { on: true as const, kinds: ["PHOTO"], photoMaxBytes: MEDIA_LIMITS.photoMaxBytes } : { on: false as const },
    limits: { tasks: LIMITS.tasks, items: LIMITS.items, photos: LIMITS.photos }, itemMode: variationItemMode(), signLinks: signLinksOn(),
  };
}

// ---------- the drafts ----------

export async function findOfficeDraft(id: unknown): Promise<Draft | null> {
  if (!isDraftId(id)) return null;
  return prisma.variationDraft.findFirst({ where: { id, ...OFFICE_DRAFT } });
}
// An open office draft nobody else changed since this page loaded it, and not with the client on a live link.
async function toChange(id: unknown, seen: { version?: unknown; formKey?: unknown }, now: Date): Promise<{ draft: Draft } | DraftFail> {
  const draft = await findOfficeDraft(id);
  if (!draft) return GONE;
  const formKey = formKeyOf(seen.formKey);
  const mine = draft.version === seen.version || (formKey !== null && draft.savedKey === formKey);
  if (draft.status !== "OPEN" || !mine) return closedReason(draft);
  if (await liveItemFor(draft.id, now)) return { error: DRAFT_WITH_CLIENT, status: 409 };
  return { draft };
}
// Office photos: checked docket photos for this job (or the one merged into it) uploaded from the office, or already on the draft.
async function photoProblem(ids: string[], jobId: string, draft: Draft | null): Promise<DraftFail | null> {
  if (!ids.length) return null;
  const onDraft = draft ? readDraft(draft.content).photoIds : [];
  const from = await prisma.job.findMany({ where: { mergedIntoId: jobId }, select: { id: true } });
  const rows = await prisma.mediaObject.findMany({ where: { id: { in: ids }, area: "VARIATION", state: "READY", kind: "PHOTO", jobId: { in: [jobId, ...from.map((j) => j.id)] } }, select: { id: true, userId: true } });
  const ok = ids.every((id) => { const r = rows.find((x) => x.id === id); return !!r && (onDraft.includes(id) || !!r.userId); });
  return ok ? null : { error: DRAFT_PHOTO_GONE, status: 400 };
}
async function check(draft: Draft | null, body: Record<string, unknown>, now: Date): Promise<{ content: DraftContent; job: DocketJob } | DraftFail> {
  const content = parseDraft(body);
  if ("error" in content) return { error: content.error, status: 400 };
  if (content.replaces !== null) return { error: OFFICE_NO_REPLACE, status: 400 };
  if (typeof body.jobId !== "string" || !body.jobId) return { error: "Which job is it for?", status: 400 };
  const job = await jobFor(draft, body.jobId, now);
  if ("error" in job) return job;
  return (await photoProblem(content.photoIds, job.id, draft)) ?? { content, job };
}
const jobColumns = (j: DocketJob) => ({ jobId: j.id, projectId: j.projectId, day: j.day, night: j.night, projectName: j.projectName.slice(0, 200), jobNo: j.jobNo, address: j.address, client: j.client });
const saver = (u: OfficeUser, now: Date) => ({ savedById: u.id, savedBy: u.name.slice(0, 80), savedLinkId: officeKey(u.id), savedAt: now });
const saved = (id: string, version: number, now: Date): Saved => ({ draft: { id, version, savedAt: now.toISOString() } });

// The same form saved again after a lost reply: the draft it already made. Anything else with that mark -> take a new one.
async function draftOfForm(formKey: string | null): Promise<{ id: string } | DraftFail | null> {
  if (!formKey) return null;
  const [own, form] = await Promise.all([
    prisma.variationDraft.findUnique({ where: { formKey }, select: { id: true, status: true, officeUserId: true, docketId: true } }),
    prisma.variationDocketForm.findUnique({ where: { formKey }, select: { docketId: true } }),
  ]);
  if (form || (own && (!own.officeUserId || own.status === "DISCARDED"))) return KEY_USED;
  if (own && own.status !== "OPEN") return closedReason(own);
  return own ? { id: own.id } : null;
}

class NotStarted extends Error { constructor(public fail: DraftFail) { super("not started"); } }
// "Save draft" on a new office docket. VDR-004: the day's new drafts are counted per office login (500 a Sydney day; the owner
// is told past 100). The write waits its turn with the sends (serial.ts).
export async function startOfficeDraft(user: OfficeUser, body: Record<string, unknown>, now = new Date()): Promise<Saved | DraftFail> {
  if (!may(user)) return NO;
  const formKey = formKeyOf(body.formKey);
  const again = async (): Promise<Saved | DraftFail | null> => {
    const prior = await draftOfForm(formKey);
    return !prior ? null : "error" in prior ? prior : saveOfficeDraft(user, prior.id, { ...body, version: undefined }, now);
  };
  const prior = await again();
  if (prior) return prior;
  const c = await check(null, body, now);
  if ("error" in c) return c;
  const key = officeKey(user.id);
  try {
    const { row, today } = await serial(() => prisma.$transaction(async (tx) => {
      const row = await tx.variationDraft.create({
        data: {
          resourceId: key, personName: user.name.slice(0, 80), siteLinkId: key, linkKind: OFFICE_KIND, backupIds: "[]", officeUserId: user.id, officeUserName: user.name.slice(0, 80),
          ...jobColumns(c.job), content: JSON.stringify(c.content), formKey, savedKey: formKey, createdAt: now, ...saver(user, now),
        },
        select: { id: true, version: true },
      });
      const today = await tx.variationDraft.count({ where: { officeUserId: user.id, createdAt: { gte: dayStart(now) } } });
      if (today > DRAFT_LIMITS.startedPerDay) throw new NotStarted({ error: DRAFT_DAY_FULL, status: 429 });
      return { row, today };
    }));
    if (today > DRAFT_LIMITS.tellOwnerOver) void tellOwnerManyDrafts({ id: key, name: user.name }, now).catch(() => undefined);
    return saved(row.id, row.version, now);
  } catch (e) {
    if (e instanceof NotStarted) return e.fail;
    const twice = isUniqueClash(e) ? await again() : null;
    if (twice) return twice;
    throw e;
  }
}

export async function saveOfficeDraft(user: OfficeUser, id: string, body: Record<string, unknown>, now = new Date()): Promise<Saved | DraftFail> {
  if (!may(user)) return NO;
  const d = await toChange(id, body, now);
  if ("error" in d) return d;
  const c = await check(d.draft, body, now);
  if ("error" in c) return c;
  const done = await prisma.variationDraft.updateMany({
    where: { id: d.draft.id, status: "OPEN", version: d.draft.version, ...OFFICE_DRAFT },
    data: { ...jobColumns(c.job), content: JSON.stringify(c.content), version: { increment: 1 }, savedKey: formKeyOf(body.formKey), ...saver(user, now) },
  });
  return done.count === 1 ? saved(d.draft.id, d.draft.version + 1, now) : lost(d.draft.id);
}

export async function openOfficeDraft(user: OfficeUser, id: string, now = new Date()): Promise<{ draft: DraftOpenDTO } | DraftFail> {
  if (!may(user)) return NO;
  const d = await findOfficeDraft(id);
  if (!d) return GONE;
  if (d.status !== "OPEN") return closedReason(d);
  const [job, inWindow, links] = await Promise.all([draftJob(d), officeJob(d.jobId, now), signLinkStates([d.id], now)]);
  return {
    draft: {
      id: d.id, version: d.version, savedAt: d.savedAt.toISOString(), startedAt: d.createdAt.toISOString(),
      job: linkJob(job), jobLocked: !inWindow, jobCancelled: !!job.cancelled,
      startedBy: d.officeUserId === user.id ? null : d.officeUserName, content: readDraft(d.content), signLink: links.get(d.id) ?? null,
    },
  };
}

export async function discardOfficeDraft(user: OfficeUser, id: string, seen: { version?: unknown; formKey?: unknown }, now = new Date()): Promise<{ ok: true } | DraftFail> {
  if (!may(user)) return NO;
  const d = await toChange(id, seen, now);
  if ("error" in d) return d;
  const done = await prisma.variationDraft.updateMany({
    where: { id: d.draft.id, status: "OPEN", version: d.draft.version, ...OFFICE_DRAFT },
    data: { status: "DISCARDED", closedAt: now, version: { increment: 1 }, savedKey: null, ...saver(user, now) },
  });
  return done.count === 1 ? { ok: true } : lost(d.draft.id);
}
async function lost(id: string): Promise<DraftFail> {
  const d = await prisma.variationDraft.findUnique({ where: { id }, select: { status: true, docketId: true } });
  return d ? (d.status === "OPEN" ? { error: DRAFT_CHANGED, status: 409, conflict: true } : closedReason(d)) : GONE;
}

// ---------- photos ----------

// The phone's large-upload path (lib/media/protocol.ts: signed addresses, the object's size and first bytes checked before READY),
// area VARIATION, photos only, for a job the office may start a docket for now - or an office draft's own job. The office
// login is the source: its own day caps (Source.userId), the same size caps as a link's photos.
export function officeMediaParty(user: OfficeUser, now = new Date()): Party {
  return {
    source: { userId: user.id, takenBy: user.name },
    owns: (row) => row.userId === user.id && row.area === "VARIATION",
    async prepare(body, kind) {
      if (!may(user)) return NO;
      if (body.area !== undefined && body.area !== "VARIATION") return { error: "That upload isn't for a docket.", status: 400 };
      if (kind !== "PHOTO") return { error: "Only photos here.", status: 400 };
      let job: { id: string } | null = await officeJob(body.jobId, now);
      if (!job && body.draftId) {
        const d = await findOfficeDraft(body.draftId);
        if (!d || d.status !== "OPEN") return GONE;
        const own = await jobFor(d, body.jobId, now);
        if ("error" in own) return own;
        job = own;
      }
      if (!job) return { error: OFFICE_JOB_NOT_ALLOWED, status: 403 };
      return { area: "VARIATION", fields: { jobId: job.id } };
    },
    async attach(row) { return { reply: { ref: mediaRef(row.id) } }; },
    async replyFor(row) { return { ref: mediaRef(row.id) }; },
  };
}
// The office form's preview: an office upload, or a photo on an office draft.
export async function officeMayLook(mediaId: string, draftId: unknown): Promise<boolean> {
  if (!/^[a-z0-9]{10,40}$/.test(mediaId)) return false;
  const row = await prisma.mediaObject.findUnique({ where: { id: mediaId }, select: { state: true, area: true, kind: true, userId: true } });
  if (!row || row.state !== "READY" || row.area !== "VARIATION" || row.kind !== "PHOTO") return false;
  if (row.userId) return true;
  const d = await findOfficeDraft(draftId);
  return !!d && d.status === "OPEN" && readDraft(d.content).photoIds.includes(mediaId);
}
