import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { deleteAssignment, patchAssignment } from "@/lib/boardOps";
import { boardReply } from "@/lib/coordinatorView";
import { coordinatorAssignmentProblem } from "@/lib/coordinatorBoard";
import { completedJobRefusal } from "@/lib/coordinatorBoardServer";
import { prisma } from "@/lib/prisma";

// CL-002 (6 Dec 2026): for the coordinator, an allocation on a completed job (either end of a move) is a Manager's.
async function completedForHim(id: string, target?: unknown) {
  const a = await prisma.assignment.findUnique({ where: { id }, select: { jobId: true } });
  return completedJobRefusal([a?.jobId, target]);
}

// PATCH /api/assignments/:id
//  - { role }  -> change the role for this job assignment
//  - { jobId } -> move the resource to another job (drag chip between rows)
//    Days-a-week limit (12 Nov 2026, lib/dayLimit): a move onto a new date over the person's limit is refused (409);
//    an Admin may go over it with { overrideReason } (kept in the board history). Same date, or a date already counted: fine.
// The work itself is lib/boardOps.ts (2 Dec 2026) - the same code a confirmed board draft goes through.
// The COORDINATOR login works the live board too (Ilies, 6 Dec 2026) - same rules, a money-free reply.
export const PATCH = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const body = await req.json();
  if (user?.role === "COORDINATOR") {
    const bad = coordinatorAssignmentProblem(body);
    if (bad) return NextResponse.json({ error: bad.error }, { status: bad.status });
    const done = await completedForHim(params.id, body?.jobId);
    if (done) return done;
  }
  return boardReply(await patchAssignment(user, params.id, body), user?.role);
});

// DELETE /api/assignments/:id -> unassign (drag off / remove chip)
export const DELETE = withErrorHandling(async (
  _req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (user?.role === "COORDINATOR") {
    const done = await completedForHim(params.id);
    if (done) return done;
  }
  return deleteAssignment(user, params.id);
});
