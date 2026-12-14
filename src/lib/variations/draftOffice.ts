// The office's "Unsigned drafts" list (Ilies, 14 Dec 2026: "yes to all 4"): variation docket drafts still waiting for the
// client's signature, so nobody has to remember them. READ ONLY - no change, send, discard or price here, and only drafts
// that are still OPEN. The owner and the project coordinator only (guardUnsignedDrafts; draftRules.ts maySeeDrafts).
// Oldest first, a page at a time with the total. The words and hours only: photos are counted, never shown. Amounts are
// taken out on the way out (readDraft) and the routes run the money guard over every reply (draftReply). Draft text was
// typed on a site phone: untrusted, shown as words, never followed.
import type { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { linkLabel } from "../dailyLog/money";
import { docketNo, r2, taskHours } from "./rules";
import { cursorOf, draftAge, draftSummary, isDraftId, parseCursor, readDraft, type OfficeDraftDTO, type OfficeDraftListDTO, type OfficeDraftRowDTO } from "./draftRules";
import { closedReason, draftJob, type Draft, type DraftFail } from "./draftAccess";
import { linkJob } from "./store";

export const OFFICE_DRAFT_PAGE = 20;
const OPEN: Prisma.VariationDraftWhereInput = { status: "OPEN" };
const who = (name: string) => linkLabel(name, "the supervisor");

export const unsignedDrafts = () => prisma.variationDraft.count({ where: OPEN });

type RowFrom = Pick<Draft, "id" | "projectName" | "day" | "night" | "personName" | "linkKind" | "savedBy" | "savedAt" | "createdAt" | "content">;
const row = (d: RowFrom, now: Date): OfficeDraftRowDTO => ({
  id: d.id, project: linkLabel(d.projectName, "Job"), day: d.day, night: d.night, supervisor: who(d.personName), standIn: d.linkKind === "HANDOVER",
  savedBy: who(d.savedBy), startedAt: d.createdAt.toISOString(), savedAt: d.savedAt.toISOString(), ageDays: draftAge(d.createdAt, now), summary: draftSummary(readDraft(d.content)),
});

// after: the last row shown (started at + id).
export async function officeDraftList(after: unknown = null, now = new Date()): Promise<OfficeDraftListDTO> {
  const c = parseCursor(after);
  const [total, rows] = await Promise.all([
    unsignedDrafts(),
    prisma.variationDraft.findMany({
      where: c ? { AND: [OPEN, { OR: [{ createdAt: { gt: c.at } }, { createdAt: c.at, id: { gt: c.id } }] }] } : OPEN,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: OFFICE_DRAFT_PAGE + 1,
      select: { id: true, projectName: true, day: true, night: true, personName: true, linkKind: true, savedBy: true, savedAt: true, createdAt: true, content: true },
    }),
  ]);
  const page = rows.slice(0, OFFICE_DRAFT_PAGE);
  const last = page[page.length - 1];
  return { rows: page.map((r) => row(r, now)), total, next: rows.length > page.length ? cursorOf({ savedAt: last.createdAt, id: last.id }) : null };
}

// One draft's words and hours. Sent or discarded since the list was loaded -> says so (409).
export async function officeDraft(id: unknown, now = new Date()): Promise<{ draft: OfficeDraftDTO } | DraftFail> {
  const d = isDraftId(id) ? await prisma.variationDraft.findUnique({ where: { id } }) : null;
  if (!d) return { error: DRAFT_GONE_OFFICE, status: 404 };
  if (d.status !== "OPEN") return closedReason(d);
  const { photoIds, replaces, v: _v, tasks, ...words } = readDraft(d.content);
  const job = await draftJob(d);
  return {
    draft: {
      ...row(d, now), job: linkJob(job), jobCancelled: !!job.cancelled, ...words, photos: photoIds.length, replaces: replaces === null ? null : docketNo(replaces),
      tasks: tasks.map((t) => { const hoursCalc = taskHours(t); return { ...t, hours: t.hours ?? hoursCalc, hoursCalc, edited: t.hours !== null && t.hours !== hoursCalc }; }),
      hours: r2(tasks.reduce((a, t) => a + (t.hours ?? taskHours(t) ?? 0), 0)),
    },
  };
}
const DRAFT_GONE_OFFICE = "That draft isn't there any more.";
