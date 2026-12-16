// Whose draft is it, and what job is it for (variation docket drafts, Ilies, 14 Dec 2026) - the database side that both
// the drafts (drafts.ts) and Send (store.ts) use. A draft belongs to the PERSON, not to the link's secret, so a new link
// from the office still shows it.
//
// Which drafts a link sees (draftWhere - the only place that decides; everything else asks it):
//   SUPERVISOR link -> every open draft of its person, on any job; and a draft a stand-in started on a hand-over link
//                      when this person is its back-up (draftRules.ts backupsFor: whoever handed over, else that job's
//                      supervisors), that hand-over link has ended, and the stand-in has no live SUPERVISOR link of their own.
//   HANDOVER link   -> its person's drafts that were started on a hand-over link, on its own job's project only (whoever made
//                      that link could open it too, so it never shows the stand-in's own drafts - from their supervisor
//                      link, VDR-001 - or from other sites).
//   DRIVER, POSTER, OFFICE, the yard -> never (resolveVariationLink). Anything else is a 404.
//   An office draft (officeUserId set - Ilies, 16 Dec 2026: "no supervisors. come from office (alex r)") -> never, on any
//   link: every answer here carries officeUserId null, and its person / link columns are "office:<id>", which no link has.
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import type { Tx } from "../history/store";
import { liveLinks } from "../pushLinks";
import type { ResolvedLink } from "../siteLinks";
import { docketNo } from "./rules";
import { DRAFT_CHANGED, DRAFT_DISCARDED, DRAFT_GONE, DRAFT_JOB_FIXED, DRAFT_LIMITS, DRAFT_NOT_ALLOWED, DRAFT_PHOTO_GONE, FORM_KEY_USED, JOB_CANCELLED, backupsFor, cursorOf, docketSent, draftSent, draftSummary, formKeyOf, isDraftId, parseCursor, personLabel, readDraft, type DraftListDTO } from "./draftRules";
import { linkLabel } from "../dailyLog/money";
import { liveItemFor, signLinkStates } from "./signLinkLock";
import { DRAFT_WITH_CLIENT, projectKeyOf } from "./signLinkRules";

export type Draft = NonNullable<Awaited<ReturnType<typeof prisma.variationDraft.findFirst>>>;
// conflict: someone changed it since this phone opened it. sent: it's already a docket (its number). newKey: this form's mark
// can't be used again - the phone takes a new one and tries once more.
export type DraftFail = { error: string; status: number; conflict?: true; sent?: string; newKey?: true };
const KEY_USED: DraftFail = { error: FORM_KEY_USED, status: 409, newKey: true };
export type DocketJob = { cancelled?: boolean; id: string; projectId: string | null; day: string; night: boolean; projectName: string; jobNo: string | null; address: string | null; client: string | null };

// A job as it is now. One merged into its project's job (lib/jobMerge.ts cancels it and keeps where it went) -> that job.
const JOB_NOW = { id: true, projectId: true, title: true, client: true, siteAddress: true, siteCode: true, cancelledAt: true, mergedIntoId: true } as const;
async function jobNow(id: string) {
  const job = await prisma.job.findUnique({ where: { id }, select: JOB_NOW });
  const into = job?.cancelledAt && job.mergedIntoId ? await prisma.job.findUnique({ where: { id: job.mergedIntoId }, select: JOB_NOW }) : null;
  return into ?? job;
}
// For the office's docket page: "This job was cancelled.", or which job it was merged into. null = neither.
export async function jobNote(jobId: string): Promise<string | null> {
  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { cancelledAt: true, mergedIntoId: true } });
  if (!job?.cancelledAt) return null;
  const into = job.mergedIntoId ? await prisma.job.findUnique({ where: { id: job.mergedIntoId }, select: { title: true, project: { select: { name: true } } } }) : null;
  return into ? `This job was merged into ${linkLabel(into.project?.name ?? into.title, "the project")}'s job for that day.` : JOB_CANCELLED;
}

async function withSupervisorLink(ids: string[], now: Date): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await prisma.siteLink.findMany({ where: liveLinks({ kind: "SUPERVISOR", resourceId: { in: ids } }, now), distinct: ["resourceId"], select: { resourceId: true } });
  return rows.map((r) => r.resourceId!);
}

export async function draftWhere(link: ResolvedLink, now = new Date()): Promise<Prisma.VariationDraftWhereInput> {
  return { AND: [NOT_OFFICE, await linkDrafts(link, now)] };
}
export const NOT_OFFICE: Prisma.VariationDraftWhereInput = { officeUserId: null };
async function linkDrafts(link: ResolvedLink, now: Date): Promise<Prisma.VariationDraftWhereInput> {
  const me = link.person.id;
  if (!me) return { id: "-" };
  if (link.kind === "HANDOVER") {
    const job = await jobNow(link.jobId ?? "-");
    return { resourceId: me, linkKind: "HANDOVER", OR: [{ jobId: { in: [link.jobId ?? "-", job?.id ?? "-"] } }, ...(job?.projectId ? [{ projectId: job.projectId }] : [])] };
  }
  if (link.kind !== "SUPERVISOR") return { id: "-" };
  const backup = { linkKind: "HANDOVER", backupIds: { contains: JSON.stringify(me) } };
  const theirs = await prisma.variationDraft.findMany({ where: backup, distinct: ["resourceId", "siteLinkId"], select: { resourceId: true, siteLinkId: true } });
  if (!theirs.length) return { resourceId: me };
  const [own, live] = await Promise.all([
    withSupervisorLink([...new Set(theirs.map((s) => s.resourceId))], now),
    prisma.siteLink.findMany({ where: liveLinks({ id: { in: [...new Set(theirs.map((s) => s.siteLinkId))] } }, now), select: { id: true } }),
  ]);
  return { OR: [{ resourceId: me }, { ...backup, resourceId: { notIn: own }, siteLinkId: { notIn: live.map((l) => l.id) } }] };
}

// The people who may finish a stand-in's draft (hand-over links only).
export async function backupsForLink(link: ResolvedLink, now = new Date()): Promise<string[]> {
  if (link.kind !== "HANDOVER" || !link.jobId) return [];
  const [own, crew] = await Promise.all([
    prisma.siteLink.findUnique({ where: { id: link.id }, select: { createdBy: true } }),
    prisma.resource.findMany({
      where: { type: "PERSONNEL", active: true, assignments: { some: { jobId: link.jobId } }, siteLinks: { some: liveLinks({ kind: "SUPERVISOR" }, now) } },
      select: { id: true, name: true },
    }),
  ]);
  return backupsFor(crew, link.person.id, own?.createdBy ?? null);
}

// One of this link's drafts, whatever its state. null = not this link's (or not a draft).
export async function findDraft(link: ResolvedLink, id: unknown, now = new Date()): Promise<Draft | null> {
  if (!isDraftId(id)) return null;
  return prisma.variationDraft.findFirst({ where: { AND: [{ id }, await draftWhere(link, now)] } });
}

// Why this draft can't be changed any more, in plain words.
export async function closedReason(d: { status: string; docketId: string | null }): Promise<DraftFail> {
  if (d.status === "DISCARDED") return { error: DRAFT_DISCARDED, status: 409 };
  if (d.status === "SENT") {
    const docket = d.docketId ? await prisma.variationDocket.findUnique({ where: { id: d.docketId }, select: { number: true } }) : null;
    const number = docket ? docketNo(docket.number) : null;
    return { error: draftSent(number), status: 409, ...(number ? { sent: number } : {}) };
  }
  return { error: DRAFT_CHANGED, status: 409, conflict: true };
}

// An open draft of this link's that nobody else has changed since the phone loaded it: still the version the phone has, or
// last saved by this very form (its reply was lost). Else why not.
export async function draftToChange(link: ResolvedLink, id: unknown, seen: { version?: unknown; formKey?: unknown }, now = new Date()): Promise<{ draft: Draft } | DraftFail> {
  const draft = await findDraft(link, id, now);
  if (!draft) return { error: DRAFT_GONE, status: 404 };
  const formKey = formKeyOf(seen.formKey);
  const mine = draft.version === seen.version || (formKey !== null && draft.savedKey === formKey);
  if (draft.status !== "OPEN" || !mine) return closedReason(draft);
  // With the client on a live link (Ilies, 16 Dec 2026): not saved, discarded or sent the normal way until it comes back.
  if (await liveItemFor(draft.id, now)) return { error: DRAFT_WITH_CLIENT, status: 409 };
  return { draft };
}

// The draft's own job, whenever it's finished: the day it was filled in for never moves; the project's details are
// today's (as on any docket), or the ones kept on the draft when the job or project can't be read any more. A job cancelled
// since still counts (the work was done) and says so; one merged into its project's job -> that job (VDR-007).
export async function draftJob(d: Draft): Promise<DocketJob> {
  const job = await jobNow(d.jobId);
  const projectId = job?.projectId ?? d.projectId;
  const p = projectId ? await prisma.project.findUnique({ where: { id: projectId }, select: { name: true, client: true, address: true, jobNo: true } }) : null;
  return {
    id: job?.id ?? d.jobId, projectId, day: d.day, night: d.night, cancelled: !!job?.cancelledAt,
    projectName: p?.name ?? job?.title ?? d.projectName, jobNo: p?.jobNo ?? job?.siteCode ?? d.jobNo, address: p?.address ?? job?.siteAddress ?? d.address, client: p?.client ?? job?.client ?? d.client,
  };
}

// The job a save or a send is for. `allowed` = the jobs this link may start a docket on now (store.ts variationJobs).
// A draft keeps its own job on any later day; it can move to another only while its own is still one of those.
export async function jobForDraft(draft: Draft | null, jobId: unknown, allowed: DocketJob[]): Promise<DocketJob | DraftFail> {
  const own = draft ? await draftJob(draft) : null;
  if (own && (jobId === draft!.jobId || jobId === own.id)) return own; // the phone may still have the job it was merged from
  if (own && !allowed.some((j) => j.id === own.id)) return { error: DRAFT_JOB_FIXED, status: 403 };
  return allowed.find((j) => j.id === jobId) ?? { error: DRAFT_NOT_ALLOWED, status: 403 };
}

// The photos on a draft: checked docket photos for this job, sent from a link of this person - or already on the draft
// (checked when they were put on it), so they still work when it's finished on a new link or by the supervisor who handed
// over. A docket sent without a draft keeps its own, stricter rule (store.ts: this very link's).
export async function draftPhotoProblem(ids: string[], jobId: string, link: ResolvedLink, draft: Draft | null): Promise<DraftFail | null> {
  if (!ids.length) return null;
  const onDraft = draft ? readDraft(draft.content).photoIds : [];
  const from = await prisma.job.findMany({ where: { mergedIntoId: jobId }, select: { id: true } }); // a photo taken before the jobs were merged
  const rows = await prisma.mediaObject.findMany({ where: { id: { in: ids }, area: "VARIATION", state: "READY", kind: "PHOTO", jobId: { in: [jobId, ...from.map((j) => j.id)] } }, select: { id: true, siteLinkId: true } });
  const mine = new Set((await prisma.siteLink.findMany({ where: { id: { in: rows.map((r) => r.siteLinkId).filter((x): x is string => !!x) }, resourceId: link.person.id ?? "-" }, select: { id: true } })).map((l) => l.id));
  const ok = ids.every((id) => { const r = rows.find((x) => x.id === id); return !!r && (onDraft.includes(id) || (!!r.siteLinkId && mine.has(r.siteLinkId))); });
  return ok ? null : { error: DRAFT_PHOTO_GONE, status: 400 };
}

// The link's open drafts, newest saved first, a page at a time with how many there are in all - never cut short quietly.
export async function draftList(link: ResolvedLink, before: unknown = null, now = new Date()): Promise<DraftListDTO> {
  const mine: Prisma.VariationDraftWhereInput = { AND: [{ status: "OPEN" }, await draftWhere(link, now)] };
  const c = parseCursor(before);
  const [total, rows] = await Promise.all([
    prisma.variationDraft.count({ where: mine }),
    prisma.variationDraft.findMany({
      where: c ? { AND: [mine, { OR: [{ savedAt: { lt: c.at } }, { savedAt: c.at, id: { lt: c.id } }] }] } : mine,
      orderBy: [{ savedAt: "desc" }, { id: "desc" }], take: DRAFT_LIMITS.page + 1,
      select: { id: true, version: true, jobId: true, projectId: true, projectName: true, day: true, night: true, savedAt: true, content: true, resourceId: true, personName: true },
    }),
  ]);
  const page = rows.slice(0, DRAFT_LIMITS.page);
  const links = await signLinkStates(page.map((r) => r.id), now);
  return {
    rows: page.map((r) => ({
      id: r.id, version: r.version, projectKey: projectKeyOf({ id: r.jobId, projectId: r.projectId }), project: linkLabel(r.projectName, "Job"), day: r.day, night: r.night, savedAt: r.savedAt.toISOString(),
      summary: draftSummary(readDraft(r.content)), startedBy: r.resourceId === link.person.id ? null : personLabel(r.personName),
      signLink: links.get(r.id) ?? null,
    })),
    total, next: rows.length > page.length ? cursorOf(page[page.length - 1]) : null,
  };
}

// VDR-003 (Ilies approved 14 Dec 2026): has this form already been sent? The same Send arriving again (the first reply was
// lost), or a Save after it, is told the docket's number - never a second docket. Only its own person or link is told;
// anyone else's mark says nothing about a docket, just "take a new mark".
export async function sentWithKey(link: ResolvedLink, formKey: string | null, db: Tx = prisma): Promise<DraftFail | null> {
  const form = formKey ? await db.variationDocketForm.findUnique({ where: { formKey }, select: { docketId: true } }) : null;
  const d = form ? await db.variationDocket.findUnique({ where: { id: form.docketId }, select: { number: true, resourceId: true, siteLinkId: true } }) : null;
  if (!d) return null;
  if (d.siteLinkId !== link.id && (!link.person.id || d.resourceId !== link.person.id)) return KEY_USED;
  const number = docketNo(d.number);
  return { error: docketSent(number), status: 409, sent: number };
}

// The draft an earlier save of this very form made (the phone never heard back). VDR-006: discarded since, or not one this
// link can open -> the phone takes a new mark and goes again as new, with everything typed still on it.
export async function draftOfForm(link: ResolvedLink, formKey: string | null, now = new Date()): Promise<{ id: string } | DraftFail | null> {
  const own = formKey ? await prisma.variationDraft.findUnique({ where: { formKey }, select: { id: true, status: true } }) : null;
  if (!own) return null;
  return own.status !== "DISCARDED" && (await findDraft(link, own.id, now)) ? { id: own.id } : KEY_USED;
}

// Send (store.ts): the draft this docket is being sent from - by its id and the version on the phone; or, when the phone
// never heard back from its first save, by the phone's own mark for the form (formKey), so a draft it doesn't know it
// made isn't left behind to be sent again. null = an ordinary docket, no draft.
export async function draftForSend(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<{ draft: Draft | null } | DraftFail> {
  if (body.draftId != null && body.draftId !== "") return draftToChange(link, body.draftId, { version: body.draftVersion, formKey: body.formKey }, now);
  const formKey = formKeyOf(body.formKey);
  const own = await draftOfForm(link, formKey, now);
  if (!own) return { draft: null };
  return "error" in own ? own : draftToChange(link, own.id, { formKey }, now);
}

// Is this photo on a draft this link can open? (the preview route)
export async function draftHasPhoto(link: ResolvedLink, draftId: unknown, mediaId: string): Promise<boolean> {
  const d = await findDraft(link, draftId);
  return !!d && d.status === "OPEN" && readDraft(d.content).photoIds.includes(mediaId);
}
