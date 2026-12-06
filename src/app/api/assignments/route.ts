import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { addAssignment } from "@/lib/boardOps";
import { boardReply } from "@/lib/coordinatorView";
import { coordinatorAssignmentProblem } from "@/lib/coordinatorBoard";
import { completedJobRefusal } from "@/lib/coordinatorBoardServer";

// POST /api/assignments -> drag a resource onto a job
// body: { jobId, resourceId, role?, overrideReason? }
// Days-a-week limit (12 Nov 2026, lib/dayLimit): a new date over the person's limit is refused (409) - an Admin may
// go over it with overrideReason (kept in the board history). A second job on a date they're already on is fine.
// The work itself is lib/boardOps.ts addAssignment (2 Dec 2026) - the same code a confirmed board draft goes through.
// The COORDINATOR login works the live board too (Ilies, 6 Dec 2026) - same rules, a money-free reply.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const body = await req.json();
  if (user?.role === "COORDINATOR") {
    const bad = coordinatorAssignmentProblem(body);
    if (bad) return NextResponse.json({ error: bad.error }, { status: bad.status });
    const done = await completedJobRefusal([body.jobId]); // CL-002
    if (done) return done;
  }
  return boardReply(await addAssignment(user, body), user?.role);
});
