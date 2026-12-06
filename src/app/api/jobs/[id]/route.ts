import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { cancelBoardJob, patchJob } from "@/lib/boardOps";
import { prisma } from "@/lib/prisma";
import { boardReply } from "@/lib/coordinatorView";
import { coordinatorCancelProblem, coordinatorJobWrite } from "@/lib/coordinatorBoard";
import { completedJobRefusal } from "@/lib/coordinatorBoardServer";

// PATCH /api/jobs/:id -> update job fields. The work itself is lib/boardOps.ts patchJob (2 Dec 2026) - the same code a
// confirmed board draft goes through (times and day brief).
// The COORDINATOR login works the live board too (Ilies, 6 Dec 2026): Active / Stand down only, and a text field
// holding an amount he only sees stripped stays the office's (lib/coordinatorBoard.ts coordinatorJobWrite). CL-001..004
// (Ilies approved 6 Dec 2026): only his fields (anything else 400, attaching to a project 400), no job number change, no
// days-a-week override (403), plain short times and date-check reason, and a completed job stays a Manager's (403).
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
      select: { title: true, client: true, siteCode: true, siteAddress: true, dayBrief: true, status: true },
    });
    if (!stored) return NextResponse.json({ error: "not found" }, { status: 404 });
    const ok = coordinatorJobWrite(body, stored);
    if ("error" in ok) return NextResponse.json({ error: ok.error }, { status: ok.status });
    body = ok.body;
  }
  return boardReply(await patchJob(user, params.id, body), user?.role);
});

// DELETE /api/jobs/:id { reason } -> CANCEL the job (keep forever, Ilies 10 Nov 2026): it is kept, hidden from the
// board and every list and total, its allocations taken off with a full snapshot (lib/jobCancel.ts). A reason is needed.
// The work itself is lib/boardOps.ts cancelBoardJob (2 Dec 2026). Managers, Admins and the coordinator (6 Dec 2026).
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
  if (user.role === "COORDINATOR") {
    // CL-002 / CL-004: never a completed job; the reason as a board draft's cancel (3-300 characters, plain, no amount).
    const done = await completedJobRefusal([params.id]);
    if (done) return done;
    const bad = coordinatorCancelProblem(body);
    if (bad) return NextResponse.json({ error: bad.error }, { status: bad.status });
  }
  return cancelBoardJob(user, params.id, body ?? {});
});
