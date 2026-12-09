import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { coordinatorCut } from "@/lib/coordinatorView";
import { cancelBoardJob, patchJob } from "@/lib/boardOps";
import { prisma } from "@/lib/prisma";
import { coordinatorJobWrite } from "@/lib/coordinatorBoard";
import { coordinatorAttachProblem } from "@/lib/coordinatorAttach";

// PATCH /api/jobs/:id -> update job fields. The work itself is lib/boardOps.ts patchJob (2 Dec 2026) - the same code a
// confirmed board draft goes through (times and day brief).
// The COORDINATOR login works the live board too (Ilies, 6 Dec 2026) - since 10 Dec 2026 exactly as a Manager does (every
// field, the job number, attaching to a project, Completed jobs; CL-001..CL-005 lifted). Only CL-011 stays his own: never
// a job named / renamed as the Yard or a test job (lib/coordinatorBoard.ts coordinatorJobWrite).
export const PATCH = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  let body = await req.json();
  if (user?.role === "COORDINATOR") {
    const stored = await prisma.job.findUnique({
      where: { id: params.id },
      select: { title: true },
    });
    if (!stored) return NextResponse.json({ error: "not found" }, { status: 404 });
    const ok = coordinatorJobWrite(body, stored);
    if ("error" in ok) return NextResponse.json({ error: ok.error }, { status: ok.status });
    body = ok.body;
    // AB-007: attaching a job with sign-ins to a project with another unpaid break changes their hours - a Manager's.
    if ("projectId" in body) {
      const pid = typeof body.projectId === "string" && body.projectId ? body.projectId : null;
      const problem = await coordinatorAttachProblem(params.id, pid);
      if (problem) return NextResponse.json({ error: problem.error }, { status: problem.status });
    }
  }
  return coordinatorCut(await patchJob(user, params.id, body), user?.role); // AB-008
});

// DELETE /api/jobs/:id { reason } -> CANCEL the job (keep forever, Ilies 10 Nov 2026): it is kept, hidden from the
// board and every list and total, its allocations taken off with a full snapshot (lib/jobCancel.ts). A reason is needed.
// The work itself is lib/boardOps.ts cancelBoardJob (2 Dec 2026). Managers, Admins and the coordinator (6 Dec 2026; the
// same rules as a Manager since 10 Dec 2026 - a completed job too).
export const DELETE = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  return coordinatorCut(await cancelBoardJob(user, params.id, body ?? {}), user?.role); // AB-008
});
