import { NextRequest, NextResponse } from "next/server";
import { guard, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { cancelBoardJob, patchJob } from "@/lib/boardOps";

// PATCH /api/jobs/:id -> update job fields. The work itself is lib/boardOps.ts patchJob (2 Dec 2026) - the same code a
// confirmed board draft goes through (times and day brief).
export const PATCH = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guard("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const body = await req.json();
  return patchJob(user, params.id, body);
});

// DELETE /api/jobs/:id { reason } -> CANCEL the job (keep forever, Ilies 10 Nov 2026): it is kept, hidden from the
// board and every list and total, its allocations taken off with a full snapshot (lib/jobCancel.ts). A reason is needed.
// The work itself is lib/boardOps.ts cancelBoardJob (2 Dec 2026).
export const DELETE = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guard("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  return cancelBoardJob(user, params.id, body ?? {});
});
