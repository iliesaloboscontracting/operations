// Board drafts (Ilies, 2 Dec 2026) - the database side of lib/boardDraft/rules.ts. The coordinator's changes are stored
// (BoardDraft / BoardDraftOp, append-only but for withdrawnAt), never applied, until the owner confirms; then each runs
// through the live board's own code (lib/boardOps.ts) - the days-a-week limit, off-hired gear, closed days, the
// one-job-per-slot rule, the cancel rules and the board history. Every step is a BoardDraftEvent. Names only - no
// rate, cost or price is read for the coordinator.
import { NextResponse } from "next/server";
import type { BoardDraft } from "@prisma/client";
import { prisma } from "../prisma";
import type { AuthUser } from "../auth";
import { OWNER_EMAIL } from "../owner";
import { pushToUsers } from "../push";
import { todaySydney } from "../today";
import { assertDateOpen } from "../dayLock";
import { liveJobFields, LIVE_JOB } from "../jobs";
import { isOfficeStaff } from "../resource";
import { offHiredBefore, offHireStop } from "../hireEstimate";
import { fmtDay } from "../dates";
import { checkBoardDay } from "../dayLimit/store";
import { checkJobDate } from "../dateRulesServer";
import { fromSydneyLocal, projectHours } from "../shiftTimes";
import { addAssignment, cancelBoardJob, createJob, deleteAssignment, patchAssignment, patchJob } from "../boardOps";
import {
  DAILY_OP_CAP, DRAFT_IS_TODAY, MAX_OPS, confirmTodayText, needsTodayAck, sydneyNow, NOTE_MAX, NOTE_MIN, actorName, basedOnFor, buildOverlay, changesWord, cleanText, decidedAlert,
  dependents, describe, draftDateProblem, draftRef, draftSeqOf, draftsOffIn, findClashes, firstName, isLockedStatus, isOpenStatus,
  isStaleApply, mayDecide, mayDraft, parseOpInput, partWord, partialAlert, readyAlert, remapRefs, sentBackAlert, shouldRealert,
  type BasedOn, type DraftOp, type LiveDay, type OpPayload, type Problem, type ResourceInfo,
} from "./rules";

export const draftsOff = () => draftsOffIn(process.env);
export const isDraftOwner = (u: AuthUser | null) => !!u && mayDecide(u.email, OWNER_EMAIL);
export type Fail = { error: string; status: number; code?: string; warnings?: unknown; clashes?: Problem[] };
const fail = (status: number, error: string, extra: Partial<Fail> = {}): Fail => ({ status, error, ...extra });

const dayAt = (date: string) => new Date(`${date}T00:00:00.000Z`);
const json = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

// ---------- reading ----------

// The live board for a day as the draft sees it: the board's own list (not cancelled, not completed), names only.
export async function loadLiveDay(date: string): Promise<LiveDay> {
  const jobs = await prisma.job.findMany({
    where: { date: dayAt(date), status: { not: "COMPLETED" }, ...LIVE_JOB },
    orderBy: [{ notRunning: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true, projectId: true, title: true, client: true, siteCode: true, siteAddress: true, shift: true, startTime: true, endTime: true,
      dayBrief: true, notRunning: true, status: true,
      project: { select: { name: true, client: true, jobNo: true, address: true } },
      assignments: { orderBy: { createdAt: "asc" }, select: { id: true, resourceId: true, role: true, resource: { select: { name: true, type: true, category: true } } } },
    },
  });
  return {
    date,
    jobs: jobs.map((j) => ({
      id: j.id, projectId: j.projectId, title: liveJobFields(j).title, shift: j.shift, startTime: j.startTime, endTime: j.endTime,
      dayBrief: j.dayBrief, notRunning: j.notRunning, status: j.status,
      crew: j.assignments.map((a) => ({ assignmentId: a.id, resourceId: a.resourceId, name: a.resource.name, type: a.resource.type, category: a.resource.category, role: a.role })),
    })),
  };
}

// project|shift slots on the day held by a job that isn't cancelled (a completed one too - it isn't on the board).
async function slotsTaken(date: string) {
  const rows = await prisma.job.findMany({ where: { date: dayAt(date), ...LIVE_JOB, projectId: { not: null } }, select: { projectId: true, shift: true } });
  const set = new Set(rows.map((r) => `${r.projectId}|${r.shift}`));
  return (projectId: string, shift: string) => set.has(`${projectId}|${shift}`);
}

export const openDraftFor = (date: string) => prisma.boardDraft.findUnique({ where: { openDate: date } });

async function opsOf(draftId: string, withdrawn = false) {
  const rows = await prisma.boardDraftOp.findMany({ where: { draftId, ...(withdrawn ? {} : { withdrawnAt: null }) }, orderBy: { seq: "asc" } });
  return rows.map((r) => ({
    id: r.id, withdrawnAt: r.withdrawnAt,
    op: { seq: r.seq, payload: json(r.payload) as OpPayload, basedOn: (json(r.basedOn) ?? {}) as BasedOn, by: r.createdBy, at: r.createdAt.toISOString() } as DraftOp,
  }));
}

async function resourceInfo(ids: string[]): Promise<(id: string) => ResourceInfo | null> {
  const rows = ids.length ? await prisma.resource.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, type: true, category: true, role: true } }) : [];
  const m = new Map(rows.map((r) => [r.id, r]));
  return (id) => m.get(id) ?? null;
}

const draftDto = (d: BoardDraft) => ({
  id: d.id, date: d.date, status: d.status, createdBy: d.createdBy, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(),
  readyAt: d.readyAt?.toISOString() ?? null, note: d.note, decidedBy: d.decidedBy, decidedAt: d.decidedAt?.toISOString() ?? null,
});

// What a confirm has put on the live board so far: the applied change seqs, and the real job each applied ADD_JOB made.
async function appliedOf(draftId: string) {
  const rows = await prisma.boardDraftEvent.findMany({ where: { draftId, kind: "APPLIED" }, select: { opSeq: true, detail: true } });
  const seqs = new Set<number>();
  const jobIds = new Map<number, string>();
  for (const r of rows) {
    if (r.opSeq == null) continue;
    seqs.add(r.opSeq);
    const j = json(r.detail ?? "")?.jobId;
    if (typeof j === "string") jobIds.set(r.opSeq, j);
  }
  return { seqs, jobIds };
}

// The changes still to apply, laid over the live board as it is now (refs to a job the confirm already made swapped for
// the real one), and those already applied - what the overlay, the clash check and a carry-on confirm work from (BD-001).
function splitApplied(ops: DraftOp[], applied: { seqs: Set<number>; jobIds: Map<number, string> }) {
  const real = (s: number) => applied.jobIds.get(s);
  return {
    done: ops.filter((o) => applied.seqs.has(o.seq)).map((o) => remapRefs(o, real)),
    todo: ops.filter((o) => !applied.seqs.has(o.seq)).map((o) => remapRefs(o, real)),
  };
}

// The page's whole view of a day: the live board with the open draft laid over it, each change before -> after, and
// (for the owner) what would stop a confirm right now. Names, times and briefs only - never a rate or a cost. Changes a
// confirm already applied are on the live board, so they're left out of the overlay and the clash check but still listed
// ("applied") - also once the draft is closed (lastChanges, for the last confirmed / partly confirmed draft).
export async function draftView(date: string, viewer: AuthUser) {
  const today = todaySydney();
  const [live, draft] = await Promise.all([loadLiveDay(date), openDraftFor(date)]);
  const rows = draft ? await opsOf(draft.id, true) : [];
  const active = rows.filter((r) => !r.withdrawnAt).map((r) => r.op);
  const applied = draft ? await appliedOf(draft.id) : { seqs: new Set<number>(), jobIds: new Map<number, string>() };
  const { done, todo } = splitApplied(active, applied);
  const info = await resourceInfo(active.flatMap((o) => ("resourceId" in o.payload ? [o.payload.resourceId] : [])));
  const { jobs, problems } = buildOverlay(live, todo, info);
  const owner = isDraftOwner(viewer);
  const clashes = draft && owner && todo.length ? findClashes(live, todo, await slotsTaken(date), done) : [];
  const last = await prisma.boardDraft.findFirst({ where: { date, status: { in: ["CONFIRMED", "PARTIAL", "DISCARDED"] } }, orderBy: { decidedAt: "desc" } });
  let lastChanges: { seq: number; what: string; before: string; after: string; applied: boolean }[] = [];
  if (last && last.status !== "DISCARDED") {
    const lastOps = (await opsOf(last.id)).map((r) => r.op);
    const lastApplied = await appliedOf(last.id);
    const all = [...splitApplied(lastOps, lastApplied).done, ...splitApplied(lastOps, lastApplied).todo].sort((a, b) => a.seq - b.seq);
    lastChanges = all.map((o) => ({ ...describe(o, [], live), applied: lastApplied.seqs.has(o.seq) }));
  }
  const now = new Date();
  return {
    enabled: true, date, today, editable: date >= today && mayDraft(viewer.role) && (!draft || !isLockedStatus(draft.status)),
    owner, coordinator: mayDraft(viewer.role),
    draft: draft ? { ...draftDto(draft), stale: isStaleApply(draft.status, draft.updatedAt, now) } : null,
    appliedCount: applied.seqs.size, totalCount: active.length,
    lastDecided: last ? draftDto(last) : null,
    lastChanges,
    jobs, problems, clashes,
    changes: [...done, ...todo].sort((a, b) => a.seq - b.seq).map((o) => ({ ...describe(o, jobs, live), by: o.by ?? null, at: o.at ?? null, applied: applied.seqs.has(o.seq) })),
    withdrawn: rows.filter((r) => r.withdrawnAt).map((r) => ({ ...describe(r.op, jobs, live), withdrawnAt: r.withdrawnAt!.toISOString() })),
    opIds: Object.fromEntries(rows.filter((r) => !r.withdrawnAt && !applied.seqs.has(r.op.seq)).map((r) => [r.op.seq, r.id])),
  };
}

// The coordinator's card and the owner's banner: open drafts (today on) and the ones decided in the last 3 days.
// `applied` = how many changes are on the live board (a STOPPED / PARTIAL draft: "3 of 7 changes").
export async function draftSummary(date?: string | null) {
  const today = todaySydney();
  const since = new Date(Date.now() - 3 * 86_400_000);
  const drafts = await prisma.boardDraft.findMany({
    where: date ? { date, OR: [{ openDate: { not: null } }, { decidedAt: { gte: since } }] } : { OR: [{ openDate: { not: null }, date: { gte: today } }, { decidedAt: { gte: since }, date: { gte: today } }] },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    take: 40,
  });
  const ids = drafts.map((d) => d.id);
  const [counts, appliedRows] = ids.length
    ? await Promise.all([
      prisma.boardDraftOp.groupBy({ by: ["draftId"], where: { draftId: { in: ids }, withdrawnAt: null }, _count: { _all: true } }),
      prisma.boardDraftEvent.groupBy({ by: ["draftId"], where: { draftId: { in: ids }, kind: "APPLIED" }, _count: { _all: true } }),
    ])
    : [[], []];
  const n = new Map(counts.map((c) => [c.draftId, c._count._all]));
  const a = new Map(appliedRows.map((c) => [c.draftId, c._count._all]));
  return drafts.map((d) => ({ ...draftDto(d), changes: n.get(d.id) ?? 0, applied: a.get(d.id) ?? 0, open: isOpenStatus(d.status) }));
}

// BD-009: what every Admin / Manager login sees - that a draft is waiting for a day, never what's in it.
export async function draftWaitingSummary(date?: string | null) {
  return (await draftSummary(date))
    .filter((d) => d.open)
    .map((d) => ({ date: d.date, status: d.status, changes: d.changes, applied: d.applied, open: d.open, by: firstName(d.createdBy) }));
}

// ---------- the coordinator's changes ----------

// One drafted change: checked as the live board would check it (closed day, the job / person on the draft board,
// off-hired gear, the days-a-week limit - he can never go over it, the one-job-per-slot rule, the cancel rules, the
// job date checks), then stored - never applied.
export async function addOp(user: AuthUser, input: Record<string, unknown>): Promise<{ ok: true; seq: number } | Fail> {
  if (!mayDraft(user.role)) return fail(403, "Only the coordinator drafts the board.");
  const date = input?.date;
  const today = todaySydney();
  const dp = draftDateProblem(date, today);
  if (dp) return fail(400, dp);
  const day = date as string;
  const locked = await assertDateOpen(day);
  if (locked) return fail(409, `${day} is closed - it can't be drafted.`);
  const parsed = parseOpInput(input);
  if (!parsed.ok) return fail(400, parsed.error);
  const op = parsed.op;

  // BD-008: at most DAILY_OP_CAP changes a login drafts in a Sydney day (taken-back ones count - a runaway page can't
  // fill the table).
  const since = fromSydneyLocal(`${today}T00:00`) ?? new Date(Date.now() - 86_400_000);
  if ((await prisma.boardDraftOp.count({ where: { createdById: user.id, createdAt: { gte: since } } })) >= DAILY_OP_CAP)
    return fail(429, `That's ${DAILY_OP_CAP} drafted changes today - ask Ilies to look at what's there first.`);

  const draft = await openDraftFor(day);
  if (draft?.status === "APPLYING") return fail(409, "Ilies is confirming this draft right now - wait a moment.");
  if (draft?.status === "STOPPED") return fail(409, "Ilies stopped confirming this draft part way - it can't change until he finishes it.");
  const rows = draft ? await opsOf(draft.id) : [];
  if (rows.length >= MAX_OPS) return fail(429, `That's ${MAX_OPS} changes on one draft - ask Ilies to look at it first.`);
  const live = await loadLiveDay(day);
  const ops = rows.map((r) => r.op);
  const info = await resourceInfo(ops.flatMap((o) => ("resourceId" in o.payload ? [o.payload.resourceId] : [])));
  const { jobs } = buildOverlay(live, ops, info);
  const job = (ref: string) => jobs.find((j) => j.ref === ref) ?? null;
  const resourceOn = (ref: string, id: string) => job(ref)?.crew.find((c) => c.resourceId === id) ?? null;

  switch (op.kind) {
    case "ADD_ASSIGNMENT": {
      const r = await prisma.resource.findUnique({ where: { id: op.resourceId } });
      if (!r || !r.active || isOfficeStaff(r)) return fail(400, "Pick someone or something from the list.");
      if (r.type === "HIRE" && r.category !== "LABOUR" && offHiredBefore(r, day)) {
        const stop = offHireStop(r);
        return fail(400, `${r.name} was off-hired${stop ? ` on ${fmtDay(stop, { weekday: "short", day: "numeric", month: "short" })}` : ""} - it can't go on this day.`);
      }
      const limit = await checkBoardDay([r], day, user.role, {});
      if (!limit.ok) return fail(limit.status, limit.body.error, { code: limit.body.code });
      op.resourceName = r.name;
      op.role = r.role ?? null;
      break;
    }
    case "MOVE_ASSIGNMENT":
    case "REMOVE_ASSIGNMENT": {
      const from = op.kind === "MOVE_ASSIGNMENT" ? op.fromRef : op.jobRef;
      const tile = resourceOn(from, op.resourceId);
      if (!tile) return fail(400, "They aren't on that job in this draft - refresh the page.");
      op.resourceName = tile.name;
      break;
    }
    case "ADD_JOB": {
      const p = await prisma.project.findUnique({ where: { id: op.projectId }, select: { id: true, name: true, status: true, archived: true, dayStart: true, dayEnd: true, nightStart: true, nightEnd: true } });
      if (!p || p.archived || !["ACTIVE", "INACTIVE"].includes(p.status)) return fail(400, "Pick an active or inactive project.");
      op.title = p.name;
      // Left blank, a job takes the project's usual hours for the shift - as the board's New job form does.
      const usual = projectHours(p, op.shift);
      op.startTime ??= usual.start;
      op.endTime ??= usual.end;
      if ((await slotsTaken(day))(p.id, op.shift)) return fail(409, `${p.name} already has a ${op.shift === "NIGHT" ? "night" : "day"} job on this day.`);
      const dateProblem = await checkJobDate(day, p.id, op.dateCheckNote);
      if (dateProblem) {
        const b = await dateProblem.json().catch(() => ({}));
        return fail(dateProblem.status, b.error ?? "Check the date.", { code: b.code, warnings: b.warnings });
      }
      break;
    }
    case "CANCEL_JOB": {
      const j = job(op.jobRef);
      if (j?.liveId) {
        const [signIns, logs] = await Promise.all([prisma.siteAttendance.count({ where: { jobId: j.liveId } }), prisma.dailyLog.count({ where: { jobId: j.liveId } })]);
        if (signIns || logs) return fail(409, "Sign-ins or a daily log are recorded on this job, so it can't be cancelled - ask Ilies to stand it down.");
      }
      break;
    }
    case "SET_TIMES":
    case "SET_BRIEF":
      break;
  }

  // The change must fit the draft board as it is now (same rules as the overlay the page shows).
  // BD-006: the next number after every change the draft ever had (taken-back ones included - seq is unique per draft).
  const seq = (draft ? (await prisma.boardDraftOp.aggregate({ where: { draftId: draft.id }, _max: { seq: true } }))._max.seq ?? 0 : 0) + 1;
  const candidate: DraftOp = { seq, payload: op, basedOn: basedOnFor(op, live, jobs) };
  const check = buildOverlay(live, [...ops, candidate], info);
  const mine = check.problems.find((p) => p.seq === seq);
  if (mine) return fail(409, mine.text);

  try {
    const out = await prisma.$transaction(async (tx) => {
      let d = draft;
      if (!d) {
        d = await tx.boardDraft.create({ data: { date: day, openDate: day, status: "OPEN", createdById: user.id, createdBy: user.name } });
        await tx.boardDraftEvent.create({ data: { draftId: d.id, kind: "CREATED", byId: user.id, by: user.name } });
      }
      const top = await tx.boardDraftOp.aggregate({ where: { draftId: d.id }, _max: { seq: true } });
      const next = (top._max.seq ?? 0) + 1;
      if (next !== seq) throw new Error("DRAFT_CHANGED"); // another change landed between the check and the save
      await tx.boardDraftOp.create({
        data: { draftId: d.id, seq: next, kind: op.kind, payload: JSON.stringify(op), basedOn: JSON.stringify(candidate.basedOn), createdById: user.id, createdBy: user.name },
      });
      // Every change touches the draft (updatedAt) - the owner's confirm is conditional on the copy he saw.
      const touched = await tx.boardDraft.updateMany({ where: { id: d.id, status: { notIn: ["APPLYING", "STOPPED"] }, openDate: day }, data: { updatedAt: new Date() } });
      if (!touched.count) throw new Error("DRAFT_CHANGED");
      return { draft: d, seq: next };
    });
    await maybeRealert(out.draft.id);
    return { ok: true, seq: out.seq };
  } catch (e) {
    if (e instanceof Error && e.message === "DRAFT_CHANGED") return fail(409, "The draft just changed - refresh the page.");
    if ((e as { code?: string }).code === "P2002") return fail(409, "Two changes at once - try again.");
    throw e;
  }
}

// A change after "Ready for Ilies": the owner is told again, at most every 10 minutes.
async function maybeRealert(draftId: string) {
  const d = await prisma.boardDraft.findUnique({ where: { id: draftId } });
  if (!d || d.status !== "READY" || !shouldRealert(d.alertedAt, new Date())) return;
  await alertOwner(d);
}

async function alertOwner(d: BoardDraft) {
  const n = await prisma.boardDraftOp.count({ where: { draftId: d.id, withdrawnAt: null } });
  const claimed = await prisma.boardDraft.updateMany({ where: { id: d.id, alertedAt: d.alertedAt }, data: { alertedAt: new Date() } });
  if (!claimed.count) return; // another request alerted just now
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
  await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "ALERTED", byId: d.createdById, by: d.createdBy, note: changesWord(n) } });
  if (!owner) return;
  await pushToUsers([owner.id], { ...readyAlert(d.createdBy, d.date, n, todaySydney()), url: `/board-draft?date=${d.date}`, tag: `board-draft-${d.date}` })
    .catch((e) => console.error("board draft alert", e instanceof Error ? e.message : "failed"));
}

// Taking a change back: withdrawnAt set (the row is kept). A job this draft added takes the changes on it with it.
export async function withdrawOp(user: AuthUser, opId: string): Promise<{ ok: true; withdrawn: number[] } | Fail> {
  if (!mayDraft(user.role)) return fail(403, "Only the coordinator drafts the board.");
  const row = await prisma.boardDraftOp.findUnique({ where: { id: opId } });
  if (!row || row.withdrawnAt) return fail(404, "That change isn't on the draft.");
  const d = await prisma.boardDraft.findUnique({ where: { id: row.draftId } });
  if (!d || !d.openDate || isLockedStatus(d.status)) return fail(409, "Ilies has started confirming this draft - it can't change now.");
  const all = (await opsOf(d.id)).map((r) => r.op);
  const seqs = [row.seq, ...(row.kind === "ADD_JOB" ? dependents(all, row.seq) : [])];
  // BD-002: a change already on the live board can't be taken back.
  if (await prisma.boardDraftEvent.count({ where: { draftId: d.id, kind: "APPLIED", opSeq: { in: seqs } } }))
    return fail(409, "That change is already on the live board - it can't be taken back here.");
  const now = new Date();
  try {
    await prisma.$transaction(async (tx) => {
      // BD-002: only while the draft is still open and nothing of it is being applied (a confirm that starts in between
      // wins - 409 here, nothing taken back).
      const touched = await tx.boardDraft.updateMany({ where: { id: d.id, openDate: { not: null }, status: { notIn: ["APPLYING", "STOPPED"] } }, data: { updatedAt: now } });
      if (!touched.count) throw new Error("DRAFT_CHANGED");
      await tx.boardDraftOp.updateMany({ where: { draftId: d.id, seq: { in: seqs }, withdrawnAt: null }, data: { withdrawnAt: now, withdrawnById: user.id } });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "DRAFT_CHANGED") return fail(409, "Ilies has started confirming this draft - it can't change now.");
    throw e;
  }
  await maybeRealert(d.id);
  return { ok: true, withdrawn: seqs };
}

// "Ready for Ilies": the owner's phone, amount-free ("Alex's draft for Thu 3 Dec - 9 changes").
export async function markReady(user: AuthUser, draftId: string): Promise<{ ok: true } | Fail> {
  if (!mayDraft(user.role)) return fail(403, "Only the coordinator drafts the board.");
  const d = await prisma.boardDraft.findUnique({ where: { id: draftId } });
  if (!d || !d.openDate) return fail(404, "That draft has been decided.");
  if (isLockedStatus(d.status)) return fail(409, "Ilies has started confirming this draft - it can't change now.");
  const n = await prisma.boardDraftOp.count({ where: { draftId: d.id, withdrawnAt: null } });
  if (!n) return fail(400, "There are no changes on this draft.");
  if (d.status === "READY") return { ok: true };
  const moved = await prisma.boardDraft.updateMany({ where: { id: d.id, status: d.status }, data: { status: "READY", readyAt: new Date() } });
  if (!moved.count) return fail(409, "The draft just changed - refresh the page.");
  await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "READY", byId: user.id, by: user.name, note: changesWord(n) } });
  const fresh = await prisma.boardDraft.findUniqueOrThrow({ where: { id: d.id } });
  await alertOwner({ ...fresh, alertedAt: fresh.alertedAt });
  return { ok: true };
}

// ---------- the owner's decisions ----------
export type Seen = { status?: unknown; updatedAt?: unknown };

async function decidable(owner: AuthUser, draftId: string, seen: Seen): Promise<{ d: BoardDraft } | Fail> {
  if (!isDraftOwner(owner)) return fail(403, "Only Ilies decides a board draft.");
  const d = await prisma.boardDraft.findUnique({ where: { id: draftId } });
  if (!d) return fail(404, "That draft doesn't exist.");
  if (!d.openDate) return fail(409, `This draft was already ${d.status === "CONFIRMED" ? "confirmed" : d.status === "PARTIAL" ? "stopped part way" : "discarded"}.`);
  if (seen.status !== d.status || seen.updatedAt !== d.updatedAt.toISOString())
    return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });
  return { d };
}

// Send back / Discard only while nothing of the draft is on the live board (BD-001: a STOPPED draft is finished with
// "Carry on confirming" or "Stop here").
const lockedFail = (status: string) =>
  status === "STOPPED"
    ? fail(409, "Part of this draft is already on the live board - carry on confirming, or stop here.", { code: "STOPPED" })
    : fail(409, "This draft is being confirmed.");

export async function sendBack(owner: AuthUser, draftId: string, seen: Seen, noteIn: unknown): Promise<{ ok: true } | Fail> {
  const r = await decidable(owner, draftId, seen);
  if ("error" in r) return r;
  if (isLockedStatus(r.d.status)) return lockedFail(r.d.status);
  const note = cleanText(noteIn, "The note", NOTE_MAX, { min: NOTE_MIN, multiline: true });
  if (!note.ok) return fail(400, note.error.startsWith("The note is") ? "Say what to change." : note.error);
  const moved = await prisma.boardDraft.updateMany({ where: { id: r.d.id, status: r.d.status, updatedAt: r.d.updatedAt }, data: { status: "SENT_BACK", note: note.value } });
  if (!moved.count) return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });
  await prisma.boardDraftEvent.create({ data: { draftId: r.d.id, kind: "SENT_BACK", byId: owner.id, by: owner.name, note: note.value } });
  await pushToUsers([r.d.createdById], { ...sentBackAlert(owner.name, r.d.date, note.value!), url: `/board-draft?date=${r.d.date}`, tag: `board-draft-${r.d.date}` })
    .catch((e) => console.error("board draft sent back alert", e instanceof Error ? e.message : "failed"));
  return { ok: true };
}

export async function discard(owner: AuthUser, draftId: string, seen: Seen, noteIn: unknown): Promise<{ ok: true } | Fail> {
  const r = await decidable(owner, draftId, seen);
  if ("error" in r) return r;
  if (isLockedStatus(r.d.status)) return lockedFail(r.d.status);
  const note = cleanText(noteIn, "The note", NOTE_MAX, { multiline: true });
  if (!note.ok) return fail(400, note.error);
  const now = new Date();
  const moved = await prisma.boardDraft.updateMany({
    where: { id: r.d.id, status: r.d.status, updatedAt: r.d.updatedAt },
    data: { status: "DISCARDED", openDate: null, note: note.value ?? r.d.note, decidedAt: now, decidedById: owner.id, decidedBy: owner.name },
  });
  if (!moved.count) return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });
  await prisma.boardDraftEvent.create({ data: { draftId: r.d.id, kind: "DISCARDED", byId: owner.id, by: owner.name, note: note.value } });
  await pushToUsers([r.d.createdById], { ...decidedAlert(owner.name, r.d.date, "DISCARDED"), url: `/board-draft?date=${r.d.date}`, tag: `board-draft-${r.d.date}` })
    .catch((e) => console.error("board draft discarded alert", e instanceof Error ? e.message : "failed"));
  return { ok: true };
}

// The checks a confirm makes before anything is applied - the live board's own rules, for the changes still to apply at
// once: the clash check (changed on the live board since drafted - not counting a difference this draft's own applied
// changes explain), changes that no longer fit, a past or closed day, someone no longer on the board's lists (BD-004),
// off-hired gear, the days-a-week limit (the owner isn't asked to override here), the job date checks and the cancel
// rules. Any problem -> nothing more is applied. Runs again when a confirm that stopped part way carries on (BD-001).
async function preflight(owner: AuthUser, d: BoardDraft, todo: DraftOp[], done: DraftOp[]): Promise<Problem[]> {
  const live = await loadLiveDay(d.date);
  const info = await resourceInfo(todo.flatMap((o) => ("resourceId" in o.payload ? [o.payload.resourceId] : [])));
  const out: Problem[] = [...buildOverlay(live, todo, info).problems, ...findClashes(live, todo, await slotsTaken(d.date), done)];
  if (d.date < todaySydney()) out.push({ seq: 0, text: "That day has gone - it can't be confirmed now." });
  const locked = await assertDateOpen(d.date);
  if (locked) out.push({ seq: 0, text: `${d.date} is closed - re-open the day first.` });
  for (const op of todo) {
    const p = op.payload;
    if (p.kind === "ADD_ASSIGNMENT") {
      const r = await prisma.resource.findUnique({ where: { id: p.resourceId } });
      if (!r) { out.push({ seq: op.seq, text: `${p.resourceName} is no longer on the register.` }); continue; }
      if (!r.active || isOfficeStaff(r)) { out.push({ seq: op.seq, text: `${r.name} can't go on the board any more.` }); continue; }
      if (r.type === "HIRE" && r.category !== "LABOUR" && offHiredBefore(r, d.date)) out.push({ seq: op.seq, text: `${r.name} has been off-hired - put it back on hire first.` });
      const limit = await checkBoardDay([r], d.date, owner.role, {});
      if (!limit.ok) out.push({ seq: op.seq, text: limit.body.error });
    } else if (p.kind === "ADD_JOB") {
      const dp = await checkJobDate(d.date, p.projectId, p.dateCheckNote);
      if (dp) out.push({ seq: op.seq, text: ((await dp.json().catch(() => ({}))) as { error?: string }).error ?? "The job date needs checking." });
    } else if (p.kind === "CANCEL_JOB" && draftSeqOf(p.jobRef) == null) {
      const [s, l] = await Promise.all([prisma.siteAttendance.count({ where: { jobId: p.jobRef } }), prisma.dailyLog.count({ where: { jobId: p.jobRef } })]);
      if (s || l) out.push({ seq: op.seq, text: "Sign-ins or a daily log are now recorded on the job to cancel - stand it down instead." });
    }
  }
  return out;
}

// Confirm (and "Carry on confirming"): conditional on the copy the owner saw (status + updatedAt -> 409 if it changed),
// all-or-nothing by the preflight above over the changes still to apply; then each in order through lib/boardOps.ts -
// exactly what the live board's routes run - under the owner's login, named in the board history as
// "<owner> (<coordinator>'s draft)". Each applied change is an APPLIED event and touches the draft (BD-003 heartbeat).
// If one is refused part way (the board changed in the second between) or the code throws, it stops there: APPLY_FAILED,
// and the draft is STOPPED once anything of it is on the live board (BD-001) - the owner carries on or stops there.
export async function confirm(owner: AuthUser, draftId: string, seen: Seen, ackToday = false): Promise<{ ok: true; applied: number } | Fail> {
  const r = await decidable(owner, draftId, seen);
  if ("error" in r) return r;
  const d = r.d;
  // 3 Dec 2026: a draft for today (or an earlier day) needs "confirm anyway" - an old page can't skip the question.
  const today = todaySydney();
  if (needsTodayAck(d.date, today) && !ackToday)
    return fail(409, confirmTodayText(d.date, today, sydneyNow().minutes), { code: DRAFT_IS_TODAY });
  if (d.status === "APPLYING" && !isStaleApply(d.status, d.updatedAt, new Date())) return fail(409, "This draft is already being confirmed.");
  const ops = (await opsOf(d.id)).map((x) => x.op);
  if (!ops.length) return fail(400, "There are no changes on this draft - discard it instead.");
  const already = await appliedOf(d.id);
  const { done, todo } = splitApplied(ops, already);
  const settled = already.seqs.size ? "STOPPED" : d.status === "APPLYING" ? "READY" : d.status; // where it rests if this stops
  if (!todo.length) return finishConfirmed(owner, d, ops.length, 0);
  const problems = await preflight(owner, d, todo, done);
  if (problems.length) {
    await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "CONFIRM_REFUSED", byId: owner.id, by: owner.name, detail: JSON.stringify(problems.slice(0, 50)) } });
    if (d.status === "APPLYING") await prisma.boardDraft.updateMany({ where: { id: d.id, status: "APPLYING", updatedAt: d.updatedAt }, data: { status: settled } });
    const head = already.seqs.size ? `Nothing more was applied (${partWord(already.seqs.size, ops.length)})` : "Nothing was applied";
    return fail(409, `${head} - ${problems.length} change${problems.length === 1 ? "" : "s"} clash with the live board.`, { code: "CLASH", clashes: problems });
  }
  const claim = await prisma.boardDraft.updateMany({ where: { id: d.id, status: d.status, updatedAt: d.updatedAt }, data: { status: "APPLYING" } });
  if (!claim.count) return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });

  const actor: AuthUser = { ...owner, name: actorName(owner.name, d.createdBy) };
  const jobIds = new Map(already.jobIds); // draft-added job (seq) -> its real id
  const real = (ref: string) => { const s = draftSeqOf(ref); return s == null ? ref : jobIds.get(s) ?? null; };
  let applied = 0;
  const stop = async (seq: number, detail: Record<string, unknown>) => {
    await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "APPLY_FAILED", byId: owner.id, by: owner.name, opSeq: seq, detail: JSON.stringify(detail) } });
    await prisma.boardDraft.update({ where: { id: d.id }, data: { status: already.seqs.size + applied ? "STOPPED" : settled } });
  };
  let current = 0;
  try {
    for (const op of todo) {
      current = op.seq;
      const res = await applyOne(actor, d.date, op, real);
      if (res.ok) {
        if (res.jobId) jobIds.set(op.seq, res.jobId);
        await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "APPLIED", byId: owner.id, by: owner.name, opSeq: op.seq, detail: JSON.stringify(res.jobId ? { jobId: res.jobId } : {}) } });
        applied++;
        await prisma.boardDraft.update({ where: { id: d.id }, data: { updatedAt: new Date() } }); // BD-003 heartbeat
        continue;
      }
      await stop(op.seq, { status: res.status, error: res.error.slice(0, 300) });
      const total = already.seqs.size + applied;
      return fail(409, `Stopped at change ${op.seq}: ${res.error} ${total ? `${partWord(total, ops.length)} - carry on confirming, or stop here.` : "Nothing was applied."}`,
        { code: "APPLY_STOPPED", clashes: [{ seq: op.seq, text: res.error }] });
    }
  } catch (e) {
    // BD-003: whatever went wrong, the draft never stays APPLYING.
    console.error("board draft confirm", e instanceof Error ? e.message : "failed");
    await stop(current, { error: "The change couldn't be applied (server error)." }).catch(() => undefined);
    const total = already.seqs.size + applied;
    return fail(500, `Stopped at change ${current} - something went wrong. ${total ? `${partWord(total, ops.length)} - carry on confirming, or stop here.` : "Nothing was applied."}`, { code: "APPLY_STOPPED" });
  }
  return finishConfirmed(owner, d, ops.length, applied);
}

async function finishConfirmed(owner: AuthUser, d: BoardDraft, total: number, applied: number): Promise<{ ok: true; applied: number }> {
  const now = new Date();
  await prisma.boardDraft.update({ where: { id: d.id }, data: { status: "CONFIRMED", openDate: null, decidedAt: now, decidedById: owner.id, decidedBy: owner.name } });
  await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "CONFIRMED", byId: owner.id, by: owner.name, note: changesWord(total) } });
  await pushToUsers([d.createdById], { ...decidedAlert(owner.name, d.date, "CONFIRMED"), url: `/board-draft?date=${d.date}`, tag: `board-draft-${d.date}` })
    .catch((e) => console.error("board draft confirmed alert", e instanceof Error ? e.message : "failed"));
  return { ok: true, applied };
}

// "Stop here" (BD-001): a STOPPED draft is closed as PARTIAL - what's applied stays on the live board, the rest is not
// applied. The owner only, conditional on the copy he saw. Alex is told "N of M changes are on the live board".
export async function stopHere(owner: AuthUser, draftId: string, seen: Seen): Promise<{ ok: true; applied: number; total: number } | Fail> {
  const r = await decidable(owner, draftId, seen);
  if ("error" in r) return r;
  const d = r.d;
  if (d.status !== "STOPPED") return fail(409, "Only a draft stopped part way can be stopped here.");
  const total = await prisma.boardDraftOp.count({ where: { draftId: d.id, withdrawnAt: null } });
  const applied = (await appliedOf(d.id)).seqs.size;
  const now = new Date();
  const moved = await prisma.boardDraft.updateMany({
    where: { id: d.id, status: "STOPPED", updatedAt: d.updatedAt },
    data: { status: "PARTIAL", openDate: null, decidedAt: now, decidedById: owner.id, decidedBy: owner.name },
  });
  if (!moved.count) return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });
  await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "PARTIAL", byId: owner.id, by: owner.name, note: partWord(applied, total), detail: JSON.stringify({ applied, total }) } });
  await pushToUsers([d.createdById], { ...partialAlert(owner.name, d.date, applied, total), url: `/board-draft?date=${d.date}`, tag: `board-draft-${d.date}` })
    .catch((e) => console.error("board draft partial alert", e instanceof Error ? e.message : "failed"));
  return { ok: true, applied, total };
}

// One change, through the live board's own code.
async function applyOne(actor: AuthUser, date: string, op: DraftOp, real: (ref: string) => string | null): Promise<{ ok: true; jobId?: string } | { ok: false; status: number; error: string }> {
  const p = op.payload;
  const out = async (res: NextResponse, want: number[]) => {
    if (want.includes(res.status)) return { ok: true as const, body: await res.json().catch(() => ({})) };
    const b = await res.json().catch(() => ({}));
    return { ok: false as const, status: res.status, error: typeof b?.error === "string" ? b.error : `refused (${res.status})` };
  };
  const findTile = (jobId: string | null, resourceId: string) =>
    jobId ? prisma.assignment.findUnique({ where: { jobId_resourceId: { jobId, resourceId } }, select: { id: true } }) : Promise.resolve(null);
  const lost = { ok: false as const, status: 409, error: "The job isn't there any more." };
  switch (p.kind) {
    case "ADD_ASSIGNMENT": {
      const jobId = real(p.jobRef);
      if (!jobId) return lost;
      const r = await out(await addAssignment(actor, { jobId, resourceId: p.resourceId, ...(p.role ? { role: p.role } : {}) }), [201]);
      return r.ok ? { ok: true } : r;
    }
    case "MOVE_ASSIGNMENT": {
      const from = real(p.fromRef), to = real(p.toRef);
      const tile = await findTile(from, p.resourceId);
      if (!tile || !to) return { ok: false, status: 409, error: `${p.resourceName} isn't on that job any more.` };
      const r = await out(await patchAssignment(actor, tile.id, { jobId: to }), [200]);
      return r.ok ? { ok: true } : r;
    }
    case "REMOVE_ASSIGNMENT": {
      const tile = await findTile(real(p.jobRef), p.resourceId);
      if (!tile) return { ok: false, status: 409, error: `${p.resourceName} isn't on that job any more.` };
      const r = await out(await deleteAssignment(actor, tile.id), [200]);
      return r.ok ? { ok: true } : r;
    }
    case "ADD_JOB": {
      const proj = await prisma.project.findUnique({ where: { id: p.projectId }, select: { name: true, client: true, jobNo: true, address: true } });
      if (!proj) return { ok: false, status: 404, error: "The project isn't there any more." };
      // The same body the board's New job form sends for a project's job.
      const r = await out(await createJob(actor, {
        title: proj.name, client: proj.client ?? null, siteCode: proj.jobNo ?? null, siteAddress: proj.address ?? null,
        date,
        shift: p.shift, startTime: p.startTime, endTime: p.endTime, dayBrief: p.dayBrief, status: "ACTIVE", notRunning: false,
        projectId: p.projectId, dateCheckNote: p.dateCheckNote ?? undefined,
      }), [201]);
      return r.ok ? { ok: true, jobId: String(r.body?.id ?? "") || undefined } : r;
    }
    case "CANCEL_JOB": {
      const id = real(p.jobRef);
      if (!id) return lost;
      const r = await out(await cancelBoardJob(actor, id, { reason: p.reason }), [200]);
      return r.ok ? { ok: true } : r;
    }
    case "SET_TIMES": {
      const id = real(p.jobRef);
      if (!id) return lost;
      const r = await out(await patchJob(actor, id, { startTime: p.startTime, endTime: p.endTime }), [200]);
      return r.ok ? { ok: true } : r;
    }
    case "SET_BRIEF": {
      const id = real(p.jobRef);
      if (!id) return lost;
      const r = await out(await patchJob(actor, id, { dayBrief: p.dayBrief }), [200]);
      return r.ok ? { ok: true } : r;
    }
  }
}

export { draftRef };
