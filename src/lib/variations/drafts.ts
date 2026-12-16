// Starting, saving, opening and discarding a variation docket draft (Ilies, 14 Dec 2026) - from a supervisor's or a
// hand-over link. Sending one is store.ts sendDocket (a draft is only marked SENT there, with its docket). Which drafts a
// link sees and what job one is for: draftAccess.ts. The rules and words: draftRules.ts.
//
// A draft is changed in place, always on condition that it's still open and still the version the phone loaded - two
// phones can't write over each other without being told. Nothing is deleted: Discard marks it. No alert, no docket
// number, no hours, no cost. Draft text is never logged.
import { prisma } from "../prisma";
import type { ResolvedLink } from "../siteLinks";
import { isUniqueClash, linkMayFill } from "./rules";
import { DRAFT_DAY_FULL, DRAFT_GONE, DRAFT_LIMITS, formKeyOf, parseDraft, personLabel, readDraft, type DraftContent, type DraftOpenDTO, type DraftSavedDTO } from "./draftRules";
import { backupsForLink, closedReason, draftJob, draftOfForm, draftPhotoProblem, draftToChange, findDraft, jobForDraft, sentWithKey, type DocketJob, type Draft, type DraftFail } from "./draftAccess";
import { dayStart, linkJob, variationJobs } from "./store";
import { serial } from "./serial";
import { tellOwnerManyDrafts } from "./draftWatch";
import { OLD_PAGE, signedMark } from "./signedMark";
import { signLinkStates } from "./signLinkLock";

type Saved = { draft: DraftSavedDTO };
const NO: DraftFail = { error: "This link can't keep variation dockets.", status: 403 };
const jobColumns = (j: DocketJob) => ({ jobId: j.id, projectId: j.projectId, day: j.day, night: j.night, projectName: j.projectName.slice(0, 200), jobNo: j.jobNo, address: j.address, client: j.client });
const saver = (link: ResolvedLink, now: Date) => ({ savedById: link.person.id!, savedBy: link.person.name.slice(0, 80), savedLinkId: link.id, savedAt: now });
const saved = (id: string, version: number, now: Date): Saved => ({ draft: { id, version, savedAt: now.toISOString() } });

// What the phone sent, checked against the link's jobs and photos.
async function check(link: ResolvedLink, draft: Draft | null, body: Record<string, unknown>, now: Date): Promise<{ content: DraftContent; job: DocketJob } | DraftFail> {
  const content = parseDraft(body);
  if ("error" in content) return { error: content.error, status: 400 };
  if (typeof body.jobId !== "string" || !body.jobId) return { error: "Which job is it for?", status: 400 };
  const job = await jobForDraft(draft, body.jobId, await variationJobs(link, now));
  if ("error" in job) return job;
  const photos = await draftPhotoProblem(content.photoIds, job.id, link, draft);
  return photos ?? { content, job };
}

// "Save draft" on a new docket. Only on a job the link may start a docket for now. formKey: the phone's own mark for
// this form - the same save arriving twice (the first reply was lost) saves the draft it already made, and one that was
// already SENT is told its docket's number (VDR-003: looked up again after the row is written, in the same transaction, so a
// Send and a late Save of one form can't both stand). VDR-010: the write waits its turn with the sends (serial.ts) - only the
// write, so nothing here calls serial() from inside it. VDR-004: 500 new ones a person a Sydney day, counted in the database.
class NotStarted extends Error { constructor(public fail: DraftFail) { super("not started"); } }
export async function startDraft(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<Saved | DraftFail> {
  if (!linkMayFill(link)) return NO;
  const formKey = formKeyOf(body.formKey);
  const again = async (): Promise<Saved | DraftFail | null> => {
    const prior = await draftOfForm(link, formKey, now);
    return !prior ? null : "error" in prior ? prior : saveDraft(link, prior.id, { ...body, version: undefined }, now);
  };
  const prior = (await sentWithKey(link, formKey)) ?? (await again());
  if (prior) return prior;
  const c = await check(link, null, body, now);
  if ("error" in c) return c;
  const backupIds = await backupsForLink(link, now);
  try {
    const { row, today } = await serial(() => prisma.$transaction(async (tx) => {
      const row = await tx.variationDraft.create({
        data: {
          resourceId: link.person.id!, personName: link.person.name.slice(0, 80), siteLinkId: link.id, linkKind: link.kind, backupIds: JSON.stringify(backupIds),
          ...jobColumns(c.job), content: JSON.stringify(c.content), formKey, savedKey: formKey, createdAt: now, ...saver(link, now),
        },
        select: { id: true, version: true },
      });
      const sent = await sentWithKey(link, formKey, tx);
      if (sent) throw new NotStarted(sent);
      const today = await tx.variationDraft.count({ where: { resourceId: link.person.id!, createdAt: { gte: dayStart(now) } } });
      if (today > DRAFT_LIMITS.startedPerDay) throw new NotStarted({ error: DRAFT_DAY_FULL, status: 429 });
      return { row, today };
    }));
    // Never holds up (or fails) the save.
    if (today > DRAFT_LIMITS.tellOwnerOver) void tellOwnerManyDrafts({ id: link.person.id!, name: link.person.name }, now).catch(() => undefined);
    return saved(row.id, row.version, now);
  } catch (e) {
    if (e instanceof NotStarted) return e.fail;
    const twice = isUniqueClash(e) ? await again() : null; // the same save, twice at once
    if (twice) return twice;
    throw e;
  }
}

// Who may finish a stand-in's draft goes with its job (VDR-002): moved to another job -> that job's, not the old one's. On a
// hand-over link it's worked out again; on a supervisor link nobody but its own person - or, when the person moving it IS
// the one finishing it for the stand-in, that person (else it would vanish from the phone that just saved it).
const backupsAfterMove = async (link: ResolvedLink, d: Draft, now: Date) =>
  link.kind === "HANDOVER" ? backupsForLink(link, now) : link.person.id === d.resourceId ? [] : [link.person.id!];

// "Save draft" on one that's open. `version` = the one this phone loaded.
export async function saveDraft(link: ResolvedLink, id: string, body: Record<string, unknown>, now = new Date()): Promise<Saved | DraftFail> {
  if (!linkMayFill(link)) return NO;
  const d = await draftToChange(link, id, body, now);
  if ("error" in d) return d;
  const c = await check(link, d.draft, body, now);
  if ("error" in c) return c;
  const moved = c.job.id !== (await draftJob(d.draft)).id;
  const done = await prisma.variationDraft.updateMany({
    where: { id: d.draft.id, status: "OPEN", version: d.draft.version },
    data: { ...jobColumns(c.job), ...(moved ? { backupIds: JSON.stringify(await backupsAfterMove(link, d.draft, now)) } : {}), content: JSON.stringify(c.content), version: { increment: 1 }, savedKey: formKeyOf(body.formKey), ...saver(link, now) },
  });
  return done.count === 1 ? saved(d.draft.id, d.draft.version + 1, now) : lost(d.draft.id);
}

// Send from a page opened before the client's signature was tied to the docket (it sends no mark - signedMark.ts). Nothing
// is sent, and nothing typed is lost: the words are saved as a draft first (the signatures never are), then the page is
// told to reload. Tapping Send again on that page saves the same draft, not another one.
export async function keepFromOldPage(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<DraftFail> {
  let kept = typeof body.draftId === "string" && body.draftId
    ? await saveDraft(link, body.draftId, { ...body, version: body.draftVersion }, now)
    : await startDraft(link, { ...body, formKey: formKeyOf(body.formKey) ?? `old-page-${signedMark(body)}-${link.person.id ?? ""}`.slice(0, 64) }, now);
  if ("error" in kept && kept.newKey) kept = await startDraft(link, { ...body, formKey: null }, now); // an old page can't take a new mark itself
  return "error" in kept ? kept : { error: OLD_PAGE, status: 409 };
}

// Open one on the phone, with everything filled in.
export async function openDraft(link: ResolvedLink, id: string, now = new Date()): Promise<{ draft: DraftOpenDTO } | DraftFail> {
  const d = await findDraft(link, id, now);
  if (!d) return { error: DRAFT_GONE, status: 404 };
  if (d.status !== "OPEN") return closedReason(d);
  const [job, allowed, links] = await Promise.all([draftJob(d), variationJobs(link, now), signLinkStates([d.id], now)]);
  return {
    draft: {
      id: d.id, version: d.version, savedAt: d.savedAt.toISOString(), startedAt: d.createdAt.toISOString(),
      job: linkJob(job), jobLocked: !allowed.some((j) => j.id === job.id), jobCancelled: !!job.cancelled,
      startedBy: d.resourceId === link.person.id ? null : personLabel(d.personName), content: readDraft(d.content),
      signLink: links.get(d.id) ?? null,
    },
  };
}

// "Discard draft": off the list, kept forever.
export async function discardDraft(link: ResolvedLink, id: string, seen: { version?: unknown; formKey?: unknown }, now = new Date()): Promise<{ ok: true } | DraftFail> {
  if (!linkMayFill(link)) return NO;
  const d = await draftToChange(link, id, seen, now);
  if ("error" in d) return d;
  const done = await prisma.variationDraft.updateMany({
    where: { id: d.draft.id, status: "OPEN", version: d.draft.version },
    data: { status: "DISCARDED", closedAt: now, version: { increment: 1 }, savedKey: null, ...saver(link, now) },
  });
  return done.count === 1 ? { ok: true } : lost(d.draft.id);
}

// Someone got in between the read and the write: say what happened to it.
async function lost(id: string): Promise<DraftFail> {
  const d = await prisma.variationDraft.findUnique({ where: { id }, select: { status: true, docketId: true } });
  return d ? closedReason(d) : { error: DRAFT_GONE, status: 404 };
}
