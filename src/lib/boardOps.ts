// The allocations board's writes, as functions (2 Dec 2026). These are the bodies of the live board's routes - POST
// /api/assignments, PATCH / DELETE /api/assignments/:id, POST /api/jobs, PATCH / DELETE /api/jobs/:id - moved here
// unchanged so that a board draft the owner confirms (lib/boardDraft) goes through exactly the same code: the
// days-a-week limit (lib/dayLimit), off-hired gear, assertDateOpen, the one-job-per-slot rule, the cancel rules and the
// board history (logBoardEdit / logBoardRemoval). Each takes the signed-in user (the route has already guarded) and
// returns the route's own response. Nothing here checks who may call it - the routes and the draft confirm do.
import { NextResponse } from "next/server";
import { prisma } from "./prisma";
import type { AuthUser } from "./auth";
import { sanitizeAssignment, sanitizeJobs } from "./serializeResource";
import { assertDateOpen } from "./dayLock";
import { isoDay, logBoardEdit, logBoardRemoval, siteName } from "./boardGuard/store";
import { ASSIGNMENT_FOR_SNAPSHOT, allocationSnapshot } from "./boardGuard/snapshot";
import { updateTracked, writeLock } from "./history/store";
import { offHiredBefore, offHireStop } from "./hireEstimate";
import { fmtDay } from "./dates";
import { checkBoardDay, recordOverride } from "./dayLimit/store";
import { liveJobFields } from "./jobs";
import { checkJobDate } from "./dateRulesServer";
import { cancelJob, reviveJob } from "./jobCancel";
import { timeTextProblem } from "./shiftTimes";

type User = AuthUser | null;
type Body = Record<string, any>;

// ---------- allocations ----------

// POST /api/assignments -> drag a resource onto a job
// body: { jobId, resourceId, role?, overrideReason? }
// Days-a-week limit (12 Nov 2026, lib/dayLimit): a new date over the person's limit is refused (409) - an Admin may
// go over it with overrideReason (kept in the board history). A second job on a date they're already on is fine.
export async function addAssignment(user: User, body: Body): Promise<NextResponse> {
  if (!body.jobId || !body.resourceId) {
    return NextResponse.json(
      { error: "jobId and resourceId are required" },
      { status: 400 }
    );
  }

  const job = await prisma.job.findFirst({ where: { id: body.jobId, cancelledAt: null }, select: { date: true, title: true, shift: true } });
  if (!job) return NextResponse.json({ error: "not found" }, { status: 404 });
  const locked = await assertDateOpen(job.date.toISOString().slice(0, 10));
  if (locked) return locked;

  const resource = await prisma.resource.findUnique({
    where: { id: body.resourceId },
  });
  // Off-hired gear can't go on a day after it was called off (Ilies, 5 Nov 2026).
  if (resource && resource.type === "HIRE" && resource.category !== "LABOUR" && offHiredBefore(resource, isoDay(job.date))) {
    const stop = offHireStop(resource);
    return NextResponse.json(
      { error: `${resource.name} was off-hired${stop ? ` on ${fmtDay(stop, { weekday: "short", day: "numeric", month: "short" })}` : ""} - put it back on hire on the Hire page first.` },
      { status: 400 },
    );
  }

  const day = isoDay(job.date);
  const limit = resource ? await checkBoardDay([resource], day, user?.role, body) : ({ ok: true, override: null } as const);
  if (!limit.ok) return NextResponse.json(limit.body, { status: limit.status });

  const upsert = {
    where: {
      jobId_resourceId: { jobId: body.jobId, resourceId: body.resourceId },
    },
    create: {
      jobId: body.jobId,
      resourceId: body.resourceId,
      role: body.role ?? resource?.role ?? null,
    },
    update: {
      role: body.role ?? resource?.role ?? null,
    },
    include: { resource: true as const },
  };
  // An Admin's override is kept with the allocation, in one go.
  const assignment = limit.override && user
    ? await prisma.$transaction(async (tx) => {
        const a = await tx.assignment.upsert(upsert);
        await recordOverride(tx, user, day, limit.override!);
        return a;
      })
    : await prisma.assignment.upsert(upsert);

  await logBoardEdit(user, isoDay(job.date), "ASSIGN", `${assignment.resource.name} -> ${siteName(job)}`);
  sanitizeAssignment(assignment, user?.role ?? null);
  return NextResponse.json(assignment, { status: 201 });
}

const JOB = { select: { date: true, title: true, shift: true } } as const;

// PATCH /api/assignments/:id
//  - { role }  -> change the role for this job assignment
//  - { jobId } -> move the resource to another job (drag chip between rows)
//    Days-a-week limit (12 Nov 2026, lib/dayLimit): a move onto a new date over the person's limit is refused (409);
//    an Admin may go over it with { overrideReason } (kept in the board history). Same date, or a date already counted: fine.
export async function patchAssignment(user: User, id: string, body: Body): Promise<NextResponse> {
  if (body.jobId) {
    const current = await prisma.assignment.findUnique({
      where: { id },
      include: { job: JOB, resource: { select: { id: true, name: true, type: true, category: true, hireStatus: true, offHiredOn: true, offHireDate: true, maxDaysPerWeek: true } } },
    });
    if (!current) return NextResponse.json({ error: "not found" }, { status: 404 });
    if (current.jobId === body.jobId) return NextResponse.json(current);

    const sourceLocked = await assertDateOpen(current.job.date.toISOString().slice(0, 10));
    if (sourceLocked) return sourceLocked;
    const targetJob = await prisma.job.findFirst({ where: { id: body.jobId, cancelledAt: null }, ...JOB });
    if (!targetJob) return NextResponse.json({ error: "not found" }, { status: 404 });
    const targetLocked = await assertDateOpen(targetJob.date.toISOString().slice(0, 10));
    if (targetLocked) return targetLocked;
    // Off-hired gear can't be moved onto a day after it was called off either (OH-005).
    const r = current.resource;
    if (r.type === "HIRE" && r.category !== "LABOUR" && offHiredBefore(r, isoDay(targetJob.date))) {
      const stop = offHireStop(r);
      return NextResponse.json(
        { error: `${r.name} was off-hired${stop ? ` on ${fmtDay(stop, { weekday: "short", day: "numeric", month: "short" })}` : ""} - put it back on hire on the Hire page first.` },
        { status: 400 },
      );
    }
    const limit = await checkBoardDay([r], isoDay(targetJob.date), user?.role, body, { assignmentIds: [id] });
    if (!limit.ok) return NextResponse.json(limit.body, { status: limit.status });
    // Noted once the move has gone through (BG-006), on both days when it crosses days.
    const logMove = async () => {
      const note = `${current.resource.name}: ${siteName(current.job)} -> ${siteName(targetJob)}`;
      for (const d of new Set([isoDay(current.job.date), isoDay(targetJob.date)])) await logBoardEdit(user, d, "MOVE", note);
    };

    // Already on the target job? Just drop the source so we don't violate the unique pair.
    const existing = await prisma.assignment.findUnique({
      where: { jobId_resourceId: { jobId: body.jobId, resourceId: current.resourceId } },
    });
    if (existing) {
      // Keep forever (10 Nov 2026): the source row goes only with a full snapshot of it, in the same transaction.
      if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
      await prisma.$transaction(async (tx) => {
    await writeLock(tx); // write lock first, then read what is removed (no deadlock with another writer)
        const row = await tx.assignment.findUniqueOrThrow({ where: { id }, include: ASSIGNMENT_FOR_SNAPSHOT });
        await tx.assignment.delete({ where: { id } });
        await logBoardRemoval(tx, user, isoDay(current.job.date), "MOVE",
          `${current.resource.name}: ${siteName(current.job)} -> ${siteName(targetJob)} (already there - this tile removed)`,
          { v: 1, kind: "MOVE_DUPLICATE", allocations: [allocationSnapshot(row)] });
      });
      if (isoDay(current.job.date) !== isoDay(targetJob.date)) await logBoardEdit(user, isoDay(targetJob.date), "MOVE", `${current.resource.name}: ${siteName(current.job)} -> ${siteName(targetJob)}`);
      return NextResponse.json(existing);
    }
    const move = { where: { id }, data: { jobId: body.jobId as string }, include: { resource: true as const } };
    // An Admin's override is kept with the move, in one go.
    const moved = limit.override && user
      ? await prisma.$transaction(async (tx) => {
          const m = await tx.assignment.update(move);
          await recordOverride(tx, user, isoDay(targetJob.date), limit.override!);
          return m;
        })
      : await prisma.assignment.update(move);
    await logMove();
    sanitizeAssignment(moved, user?.role ?? null);
    return NextResponse.json(moved);
  }

  const roleTarget = await prisma.assignment.findUnique({ where: { id }, include: { job: JOB, resource: { select: { name: true } } } });
  if (!roleTarget) return NextResponse.json({ error: "not found" }, { status: 404 });
  const roleLocked = await assertDateOpen(roleTarget.job.date.toISOString().slice(0, 10));
  if (roleLocked) return roleLocked;

  const assignment = await prisma.assignment.update({
    where: { id },
    data: { role: body.role ?? null },
    include: { resource: true },
  });
  await logBoardEdit(user, isoDay(roleTarget.job.date), "ROLE", `${roleTarget.resource.name} at ${siteName(roleTarget.job)}: ${roleTarget.role ?? "no role"} -> ${body.role ?? "no role"}`);
  sanitizeAssignment(assignment, user?.role ?? null);
  return NextResponse.json(assignment);
}

// DELETE /api/assignments/:id -> unassign (drag off / remove chip)
export async function deleteAssignment(user: User, id: string): Promise<NextResponse> {
  const current = await prisma.assignment.findUnique({ where: { id }, include: { job: JOB, resource: { select: { name: true } } } });
  if (!current) return NextResponse.json({ error: "not found" }, { status: 404 });
  const locked = await assertDateOpen(current.job.date.toISOString().slice(0, 10));
  if (locked) return locked;
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  // Keep forever (Ilies, 10 Nov 2026): the allocation row is deleted (costing reads the live rows) but never without a
  // full snapshot of it in BoardEdit, in the same transaction.
  await prisma.$transaction(async (tx) => {
    await writeLock(tx); // write lock first, then read what is removed (no deadlock with another writer)
    const row = await tx.assignment.findUniqueOrThrow({ where: { id }, include: ASSIGNMENT_FOR_SNAPSHOT });
    await tx.assignment.delete({ where: { id } });
    await logBoardRemoval(tx, user, isoDay(current.job.date), "REMOVE", `${current.resource.name} off ${siteName(current.job)}`,
      { v: 1, kind: "REMOVE", allocations: [allocationSnapshot(row)] });
  });
  return NextResponse.json({ ok: true });
}

// ---------- jobs ----------

// POST /api/jobs -> create a new job (optionally from a project)
export async function createJob(user: User, body: Body): Promise<NextResponse> {
  if (!body.title || !body.date) {
    return NextResponse.json(
      { error: "title and date are required" },
      { status: 400 }
    );
  }
  // SR-010: start / finish times are short words (16 characters at most).
  const timeProblem = timeTextProblem(body);
  if (timeProblem) return NextResponse.json({ error: timeProblem }, { status: 400 });

  const dateLocked = await assertDateOpen(body.date);
  if (dateLocked) return dateLocked;

  // A stood-down placeholder isn't a working day, so only running jobs get
  // the soft date warnings - the format check still applies to both.
  const dateProblem = await checkJobDate(
    body.date,
    body.projectId,
    body.notRunning ? "stood down" : body.dateCheckNote
  );
  if (dateProblem) return dateProblem;

  // One job per project per date+shift (see the @@unique on Job in
  // schema.prisma for why) - checked explicitly here so the error actually
  // explains what happened, rather than falling through to the constraint
  // itself and a generic "That already exists".
  if (body.projectId) {
    const existing = await prisma.job.findFirst({
      where: { projectId: body.projectId, date: new Date(body.date), shift: body.shift ?? "DAY" },
      select: { id: true, status: true, cancelledAt: true },
    });
    // Keep forever (10 Nov 2026): a cancelled job for the same project / day / shift is brought back with these
    // fields (the change kept in its history) - the one-job-per-slot rule still holds.
    if (existing?.cancelledAt) {
      const job = await reviveJob(existing.id, jobData(body), user, "Job added again (board)");
      const full = await prisma.job.findUniqueOrThrow({ where: { id: (job as { id: string }).id }, include: { assignments: { include: { resource: true } } } });
      await logBoardEdit(user, body.date, "JOB_ADD", `${siteName(full)} (brought back - it had been cancelled)`);
      sanitizeJobs([full], user?.role ?? null);
      return NextResponse.json(full, { status: 201 });
    }
    if (existing) {
      return NextResponse.json(
        {
          error:
            existing.status === "COMPLETED"
              ? "This project already has a completed job for that date and shift - reopen it from the Completed page instead of creating a new one."
              : "This project already has a job for that date and shift.",
        },
        { status: 409 }
      );
    }
  }

  const job = await prisma.job.create({
    data: { projectId: body.projectId ?? null, ...jobData(body) },
    include: { assignments: { include: { resource: true } } },
  });

  await logBoardEdit(user, body.date, "JOB_ADD", siteName(job));
  sanitizeJobs([job], user?.role ?? null);
  return NextResponse.json(job, { status: 201 });
}

// The fields a new job is made with (and a cancelled one brought back with). CANCELLED is never a status to create with.
function jobData(body: Body) {
  return {
    title: body.title,
    client: body.client ?? null,
    siteCode: body.siteCode ?? null,
    siteAddress: body.siteAddress ?? null,
    date: new Date(body.date),
    shift: body.shift ?? "DAY",
    startTime: body.startTime ?? null,
    endTime: body.endTime ?? null,
    status: body.status && body.status !== "CANCELLED" ? body.status : "ACTIVE",
    dayBrief: body.dayBrief ?? null,
    dateCheckNote: typeof body.dateCheckNote === "string" && body.dateCheckNote.trim() ? body.dateCheckNote.trim() : null,
    colorTag: body.colorTag ?? (body.shift === "NIGHT" ? "purple" : "orange"),
    notRunning: body.notRunning ?? false,
    sortOrder: body.sortOrder ?? 50,
  };
}

const JOB_INCLUDE = {
  project: { select: { name: true, client: true, jobNo: true, address: true } },
  assignments: { include: { resource: true } },
} as const;
const loadJob = (id: string) => prisma.job.findUniqueOrThrow({ where: { id }, include: JOB_INCLUDE });

// PATCH /api/jobs/:id -> update job fields
export async function patchJob(user: User, id: string, body: Body): Promise<NextResponse> {
  // SR-010: start / finish times are short words (16 characters at most).
  const timeProblem = timeTextProblem(body ?? {});
  if (timeProblem) return NextResponse.json({ error: timeProblem }, { status: 400 });

  const current = await prisma.job.findUnique({
    where: { id },
    select: { date: true, projectId: true, shift: true, cancelledAt: true },
  });
  if (!current || current.cancelledAt) return NextResponse.json({ error: "not found" }, { status: 404 });
  const currentLocked = await assertDateOpen(current.date.toISOString().slice(0, 10));
  if (currentLocked) return currentLocked;
  if ("date" in body) {
    const targetLocked = await assertDateOpen(body.date);
    if (targetLocked) return targetLocked;
    // Moving a job to a new day gets the same date checks as creating one.
    if (body.date !== current.date.toISOString().slice(0, 10)) {
      const dateProblem = await checkJobDate(body.date, current.projectId, body.dateCheckNote);
      if (dateProblem) return dateProblem;
    }
  }

  // Attach a job with no project to one (18 Nov 2026, Ilies "approve all"): only a job that has NO project - a job is
  // never moved from one project to another here. If the project already has its job for that day and shift, the
  // answer is 409 "job-clash" with that job's id, and the board offers to merge (POST /api/jobs/:id/merge-into); a
  // cancelled one there refuses (a merge never brings a cancelled job back - see lib/jobMerge.ts).
  let attachTo: { id: string; name: string } | null = null;
  if ("projectId" in body && (body.projectId || null) !== current.projectId) {
    if (current.projectId) {
      return NextResponse.json({ error: "This job is already on a project - a job can't be moved from one project to another." }, { status: 400 });
    }
    const p = typeof body.projectId === "string" ? await prisma.project.findUnique({ where: { id: body.projectId }, select: { id: true, name: true } }) : null;
    if (!p) return NextResponse.json({ error: "Pick a project." }, { status: 400 });
    attachTo = p;
    const targetDate = "date" in body ? new Date(body.date) : current.date;
    const targetShift = "shift" in body ? body.shift : current.shift;
    const there = await prisma.job.findFirst({
      where: { projectId: p.id, date: targetDate, shift: targetShift, id: { not: id } },
      select: { id: true, cancelledAt: true },
    });
    if (there) {
      const when = `${targetShift === "NIGHT" ? "night" : "day"} job on ${isoDay(targetDate)}`;
      return NextResponse.json(
        there.cancelledAt
          ? { code: "job-clash-cancelled", error: `${p.name} has a cancelled ${when}, kept on record - this job can't be attached to it. Add ${p.name}'s job again from the board first, then attach this one and merge.` }
          : { code: "job-clash", targetJobId: there.id, error: `This project already has a ${when} - merge into it?` },
        { status: 409 }
      );
    }
  }

  // Moving a job's date/shift can collide with an existing job for the same
  // project the same way creating a brand new one can (see POST /api/jobs
  // and the @@unique on Job in schema.prisma) - checked explicitly here too,
  // so the error explains what happened instead of falling through to a
  // generic "That already exists".
  if (current.projectId && ("date" in body || "shift" in body)) {
    const targetDate = "date" in body ? new Date(body.date) : current.date;
    const targetShift = "shift" in body ? body.shift : current.shift;
    const conflict = await prisma.job.findFirst({
      where: { projectId: current.projectId, date: targetDate, shift: targetShift, id: { not: id } },
      select: { status: true, cancelledAt: true },
    });
    if (conflict) {
      return NextResponse.json(
        {
          error:
            conflict.cancelledAt
              ? "A cancelled job for this project is kept on that date and shift - add a job there from the board to bring it back, or pick another day."
              : conflict.status === "COMPLETED"
              ? "This project already has a completed job for that date and shift - reopen it from the Completed page instead."
              : "This project already has a job for that date and shift - edit that one instead, or change this job's project first.",
        },
        { status: 409 }
      );
    }
  }

  // Days-a-week limit (12 Nov 2026, lib/dayLimit): moving a job to another day moves its crew - anyone it would take over
  // their limit that week is refused (409) unless an Admin goes over it with { overrideReason } (kept in the history).
  let limitOverride: string | null = null;
  if ("date" in body && body.date !== isoDay(current.date)) {
    const crew = await prisma.assignment.findMany({ where: { jobId: id, resource: { type: "PERSONNEL", maxDaysPerWeek: { not: null } } }, select: { resource: { select: { id: true, name: true, type: true, maxDaysPerWeek: true } } } });
    const limit = await checkBoardDay(crew.map((c) => c.resource), body.date, user?.role, body, { jobId: id });
    if (!limit.ok) return NextResponse.json(limit.body, { status: limit.status });
    limitOverride = limit.override;
  }

  const data: Record<string, unknown> = {};
  for (const key of [
    "title",
    "client",
    "siteCode",
    "siteAddress",
    "shift",
    "startTime",
    "endTime",
    "status",
    "dayBrief",
    "colorTag",
    "notRunning",
    "sortOrder",
  ]) {
    if (key in body) data[key] = body[key];
  }
  // Cancelling is its own action (DELETE, with a reason) - never through an edit.
  if (data.status === "CANCELLED") return NextResponse.json({ error: "Use Cancel job to cancel it." }, { status: 400 });
  if ("date" in body) data.date = new Date(body.date);
  if (typeof body.dateCheckNote === "string" && body.dateCheckNote.trim()) data.dateCheckNote = body.dateCheckNote.trim();
  if (attachTo) data.projectId = attachTo.id;

  // Every field that changed is kept in the job's history (keep forever, 10 Nov 2026), in the same transaction.
  const job = await updateTracked<Awaited<ReturnType<typeof loadJob>> & object>("Job", id, data, { by: user, source: attachTo ? "Attach to project (board)" : "Job edit (board)" }, {
    include: JOB_INCLUDE,
  });
  // Field names only (a day brief's words stay out of the history); a job moved to another day is noted on both days.
  const fields = Object.keys(data).filter((k) => k !== "dateCheckNote" && k !== "projectId");
  const note = attachTo ? `${siteName(job)}: attached to ${attachTo.name}${fields.length ? `; ${fields.join(", ")}` : ""}` : `${siteName(job)}: ${fields.join(", ") || "saved"}`;
  for (const d of new Set([isoDay(current.date), isoDay(job.date)])) await logBoardEdit(user, d, "JOB_EDIT", note);
  if (limitOverride && user) await recordOverride(prisma, user, isoDay(job.date), limitOverride);
  const { project, ...rest } = job;
  sanitizeJobs([rest], user?.role ?? null);

  return NextResponse.json({
    ...rest,
    ...liveJobFields({ title: job.title, client: job.client, siteCode: job.siteCode, siteAddress: job.siteAddress, project }),
  });
}

// DELETE /api/jobs/:id { reason } -> CANCEL the job (keep forever, Ilies 10 Nov 2026): it is kept, hidden from the
// board and every list and total, its allocations taken off with a full snapshot (lib/jobCancel.ts). A reason is needed.
export async function cancelBoardJob(user: User, id: string, body: Body): Promise<NextResponse> {
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const current = await prisma.job.findUnique({ where: { id }, select: { date: true, cancelledAt: true } });
  if (!current || current.cancelledAt) return NextResponse.json({ error: "not found" }, { status: 404 });
  const locked = await assertDateOpen(current.date.toISOString().slice(0, 10));
  if (locked) return locked;
  const reason = typeof body?.reason === "string" ? body.reason : "";
  const out = await cancelJob(id, { id: user.id, name: user.name }, reason);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json({ ok: true, cancelled: true });
}
