import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { mergeLooseJob } from "@/lib/jobMerge";
import { prisma } from "@/lib/prisma";
import { coordinatorAttachProblem } from "@/lib/coordinatorAttach";

// POST /api/jobs/:id/merge-into { targetJobId, reason } -> a job with no project is merged into its project's job for
// the same day and shift (18 Nov 2026, lib/jobMerge.ts): allocations, sign-ins and Day Review rows move, the loose
// job is cancelled (kept, with the reason) - one transaction, nothing deleted. Managers and Admins, and the coordinator
// since 10 Dec 2026 (Ilies: "unrestricted access to allocations" - attach / merge a job into a project). Sign-in TIMES are
// not changed by a merge - the rows move with the job - but their HOURS can change: hours take the job's project's
// unpaid break, and a loose job has none. AB-007 option B (Ilies approved 10 Dec 2026): for the coordinator a merge of a
// job with sign-ins into a project with a break is refused (409, lib/coordinatorAttach.ts); a Manager's merge unchanged.
export const POST = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const targetJobId = typeof body?.targetJobId === "string" ? body.targetJobId : "";
  const reason = typeof body?.reason === "string" ? body.reason : "";
  if (user.role === "COORDINATOR" && targetJobId) {
    const target = await prisma.job.findUnique({ where: { id: targetJobId }, select: { projectId: true } });
    const problem = target?.projectId ? await coordinatorAttachProblem(params.id, target.projectId) : null;
    if (problem) return NextResponse.json({ error: problem.error }, { status: problem.status });
  }
  const out = await mergeLooseJob(params.id, targetJobId, { id: user.id, name: user.name }, reason);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out);
});
