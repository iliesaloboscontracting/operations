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
import { projectHours } from "../shiftTimes";
import { addAssignment, cancelBoardJob, createJob, deleteAssignment, patchAssignment, patchJob } from "../boardOps";
import {
  MAX_OPS, NOTE_MAX, NOTE_MIN, STALE_APPLY_MS, actorName, basedOnFor, buildOverlay, changesWord, cleanText, decidedAlert,
  dependents, describe, draftDateProblem, draftRef, draftSeqOf, draftsOffIn, findClashes, isOpenStatus, mayDecide, mayDraft,
  parseOpInput, readyAlert, sentBackAlert, shouldRealert,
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

// The page's whole view of a day: the live board with the open draft laid over it, each change before -> after, and
// (for the owner) what would stop a confirm right now. Names, times and briefs only - never a rate or a cost.
export async function draftView(date: string, viewer: AuthUser) {
  const today = todaySydney();
  const [live, draft] = await Promise.all([loadLiveDay(date), openDraftFor(date)]);
  const rows = draft ? await opsOf(draft.id, true) : [];
  const active = rows.filter((r) => !r.withdrawnAt).map((r) => r.op);
  const info = await resourceInfo(active.flatMap((o) => ("resourceId" in o.payload ? [o.payload.resourceId] : [])));
  const { jobs, problems } = buildOverlay(live, active, info);
  const owner = isDraftOwner(viewer);
  const clashes = draft && owner && active.length ? findClashes(live, active, await slotsTaken(date)) : [];
  const applied = draft ? await prisma.boardDraftEvent.findMany({ where: { draftId: draft.id, kind: "APPLIED" }, select: { opSeq: true } }) : [];
  const last = await prisma.boardDraft.findFirst({ where: { date, status: { in: ["CONFIRMED", "DISCARDED"] } }, orderBy: { decidedAt: "desc" } });
  return {
    enabled: true, date, today, editable: date >= today && mayDraft(viewer.role) && (!draft || draft.status !== "APPLYING"),
    owner, coordinator: mayDraft(viewer.role),
    draft: draft ? draftDto(draft) : null,
    lastDecided: last ? draftDto(last) : null,
    jobs, problems, clashes,
    changes: active.map((o) => ({ ...describe(o, jobs, live), by: o.by ?? null, at: o.at ?? null, applied: applied.some((a) => a.opSeq === o.seq) })),
    withdrawn: rows.filter((r) => r.withdrawnAt).map((r) => ({ ...describe(r.op, jobs, live), withdrawnAt: r.withdrawnAt!.toISOString() })),
    opIds: Object.fromEntries(rows.filter((r) => !r.withdrawnAt).map((r) => [r.op.seq, r.id])),
  };
}

// The coordinator's card and the owner's banner: open drafts (today on) and the ones decided in the last 3 days.
export async function draftSummary(date?: string | null) {
  const today = todaySydney();
  const since = new Date(Date.now() - 3 * 86_400_000);
  const drafts = await prisma.boardDraft.findMany({
    where: date ? { date, OR: [{ openDate: { not: null } }, { decidedAt: { gte: since } }] } : { OR: [{ openDate: { not: null }, date: { gte: today } }, { decidedAt: { gte: since }, date: { gte: today } }] },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }],
    take: 40,
  });
  const counts = drafts.length
    ? await prisma.boardDraftOp.groupBy({ by: ["draftId"], where: { draftId: { in: drafts.map((d) => d.id) }, withdrawnAt: null }, _count: { _all: true } })
    : [];
  const n = new Map(counts.map((c) => [c.draftId, c._count._all]));
  return drafts.map((d) => ({ ...draftDto(d), changes: n.get(d.id) ?? 0, open: isOpenStatus(d.status) }));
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

  const draft = await openDraftFor(day);
  if (draft?.status === "APPLYING") return fail(409, "Ilies is confirming this draft right now - wait a moment.");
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
  const seq = (rows.length ? Math.max(...(await prisma.boardDraftOp.findMany({ where: { draftId: draft!.id }, select: { seq: true } })).map((r) => r.seq)) : 0) + 1;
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
      const touched = await tx.boardDraft.updateMany({ where: { id: d.id, status: { not: "APPLYING" }, openDate: day }, data: { updatedAt: new Date() } });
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
  await pushToUsers([owner.id], { ...readyAlert(d.createdBy, d.date, n), url: `/board-draft?date=${d.date}`, tag: `board-draft-${d.date}` })
    .catch((e) => console.error("board draft alert", e instanceof Error ? e.message : "failed"));
}

// Taking a change back: withdrawnAt set (the row is kept). A job this draft added takes the changes on it with it.
export async function withdrawOp(user: AuthUser, opId: string): Promise<{ ok: true; withdrawn: number[] } | Fail> {
  if (!mayDraft(user.role)) return fail(403, "Only the coordinator drafts the board.");
  const row = await prisma.boardDraftOp.findUnique({ where: { id: opId } });
  if (!row || row.withdrawnAt) return fail(404, "That change isn't on the draft.");
  const d = await prisma.boardDraft.findUnique({ where: { id: row.draftId } });
  if (!d || !d.openDate || d.status === "APPLYING") return fail(409, "That draft has been decided - it can't change now.");
  const all = (await opsOf(d.id)).map((r) => r.op);
  const seqs = [row.seq, ...(row.kind === "ADD_JOB" ? dependents(all, row.seq) : [])];
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    await tx.boardDraftOp.updateMany({ where: { draftId: d.id, seq: { in: seqs }, withdrawnAt: null }, data: { withdrawnAt: now, withdrawnById: user.id } });
    await tx.boardDraft.update({ where: { id: d.id }, data: { updatedAt: now } });
  });
  await maybeRealert(d.id);
  return { ok: true, withdrawn: seqs };
}

// "Ready for Ilies": the owner's phone, amount-free ("Alex's draft for Thu 3 Dec - 9 changes").
export async function markReady(user: AuthUser, draftId: string): Promise<{ ok: true } | Fail> {
  if (!mayDraft(user.role)) return fail(403, "Only the coordinator drafts the board.");
  const d = await prisma.boardDraft.findUnique({ where: { id: draftId } });
  if (!d || !d.openDate) return fail(404, "That draft has been decided.");
  if (d.status === "APPLYING") return fail(409, "Ilies is confirming this draft right now.");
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
  if (!d.openDate) return fail(409, `This draft was already ${d.status === "CONFIRMED" ? "confirmed" : "discarded"}.`);
  if (seen.status !== d.status || seen.updatedAt !== d.updatedAt.toISOString())
    return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });
  return { d };
}

export async function sendBack(owner: AuthUser, draftId: string, seen: Seen, noteIn: unknown): Promise<{ ok: true } | Fail> {
  const r = await decidable(owner, draftId, seen);
  if ("error" in r) return r;
  if (r.d.status === "APPLYING") return fail(409, "This draft is being confirmed.");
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
  if (r.d.status === "APPLYING") return fail(409, "This draft is being confirmed.");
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

// The checks a confirm makes before anything is applied - the live board's own rules, for the whole draft at once: the
// clash check (changed on the live board since drafted), changes that no longer fit, a closed day, off-hired gear, the
// days-a-week limit (the owner isn't asked to override here - a person over their limit stops the confirm), the job
// date checks and the cancel rules. Any problem -> nothing is applied.
async function preflight(owner: AuthUser, d: BoardDraft, ops: DraftOp[]): Promise<Problem[]> {
  const live = await loadLiveDay(d.date);
  const info = await resourceInfo(ops.flatMap((o) => ("resourceId" in o.payload ? [o.payload.resourceId] : [])));
  const out: Problem[] = [...buildOverlay(live, ops, info).problems, ...findClashes(live, ops, await slotsTaken(d.date))];
  if (d.date < todaySydney()) out.push({ seq: 0, text: "That day has gone - discard the draft instead." });
  const locked = await assertDateOpen(d.date);
  if (locked) out.push({ seq: 0, text: `${d.date} is closed - re-open the day first.` });
  for (const op of ops) {
    const p = op.payload;
    if (p.kind === "ADD_ASSIGNMENT") {
      const r = await prisma.resource.findUnique({ where: { id: p.resourceId } });
      if (!r) { out.push({ seq: op.seq, text: `${p.resourceName} is no longer on the register.` }); continue; }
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

// Confirm: conditional on the copy the owner saw (status + updatedAt -> 409 if it changed), all-or-nothing by the
// preflight above; then each change in order through lib/boardOps.ts - exactly what the live board's routes run - under
// the owner's login, named in the board history as "<owner> (<coordinator>'s draft)". Each applied change is an APPLIED
// event; if one is refused part way (the board changed in the second between), it stops there, says which, and a second
// confirm carries on from it.
export async function confirm(owner: AuthUser, draftId: string, seen: Seen): Promise<{ ok: true; applied: number } | Fail> {
  const r = await decidable(owner, draftId, seen);
  if ("error" in r) return r;
  const d = r.d;
  if (d.status === "APPLYING" && Date.now() - d.updatedAt.getTime() < STALE_APPLY_MS) return fail(409, "This draft is already being confirmed.");
  const ops = (await opsOf(d.id)).map((x) => x.op);
  if (!ops.length) return fail(400, "There are no changes on this draft - discard it instead.");
  const done = await prisma.boardDraftEvent.findMany({ where: { draftId: d.id, kind: "APPLIED" }, select: { opSeq: true, detail: true } });
  const doneSeqs = new Set(done.map((x) => x.opSeq));
  const todo = ops.filter((o) => !doneSeqs.has(o.seq));
  const problems = doneSeqs.size ? [] : await preflight(owner, d, todo);
  if (problems.length) {
    await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "CONFIRM_REFUSED", byId: owner.id, by: owner.name, detail: JSON.stringify(problems.slice(0, 50)) } });
    return fail(409, `Nothing was applied - ${problems.length} change${problems.length === 1 ? "" : "s"} clash with the live board.`, { code: "CLASH", clashes: problems });
  }
  const back = d.status === "APPLYING" ? "READY" : d.status;
  const claim = await prisma.boardDraft.updateMany({ where: { id: d.id, status: d.status, updatedAt: d.updatedAt }, data: { status: "APPLYING" } });
  if (!claim.count) return fail(409, "The draft changed since you opened it - look again before deciding.", { code: "DRAFT_CHANGED" });

  const actor: AuthUser = { ...owner, name: actorName(owner.name, d.createdBy) };
  const jobIds = new Map<number, string>(); // draft-added job (seq) -> its real id
  for (const x of done) { const j = json(x.detail ?? "")?.jobId; if (x.opSeq != null && typeof j === "string") jobIds.set(x.opSeq, j); }
  const real = (ref: string) => { const s = draftSeqOf(ref); return s == null ? ref : jobIds.get(s) ?? null; };
  let applied = 0;
  for (const op of todo) {
    const res = await applyOne(actor, d.date, op, real);
    if (res.ok) {
      if (res.jobId) jobIds.set(op.seq, res.jobId);
      await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "APPLIED", byId: owner.id, by: owner.name, opSeq: op.seq, detail: JSON.stringify(res.jobId ? { jobId: res.jobId } : {}) } });
      applied++;
      continue;
    }
    await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "APPLY_FAILED", byId: owner.id, by: owner.name, opSeq: op.seq, detail: JSON.stringify({ status: res.status, error: res.error.slice(0, 300) }) } });
    await prisma.boardDraft.update({ where: { id: d.id }, data: { status: back } });
    return fail(409, `Stopped at change ${op.seq} (${applied} of ${todo.length} applied): ${res.error}`, { code: "APPLY_STOPPED", clashes: [{ seq: op.seq, text: res.error }] });
  }
  const now = new Date();
  await prisma.boardDraft.update({ where: { id: d.id }, data: { status: "CONFIRMED", openDate: null, decidedAt: now, decidedById: owner.id, decidedBy: owner.name } });
  await prisma.boardDraftEvent.create({ data: { draftId: d.id, kind: "CONFIRMED", byId: owner.id, by: owner.name, note: changesWord(ops.length) } });
  await pushToUsers([d.createdById], { ...decidedAlert(owner.name, d.date, "CONFIRMED"), url: `/board-draft?date=${d.date}`, tag: `board-draft-${d.date}` })
    .catch((e) => console.error("board draft confirmed alert", e instanceof Error ? e.message : "failed"));
  return { ok: true, applied };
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
