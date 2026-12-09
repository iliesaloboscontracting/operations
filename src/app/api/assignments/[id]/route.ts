import { NextRequest } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { coordinatorCut } from "@/lib/coordinatorView";
import { deleteAssignment, patchAssignment } from "@/lib/boardOps";

// PATCH /api/assignments/:id
//  - { role }  -> change the role for this job assignment
//  - { jobId } -> move the resource to another job (drag chip between rows)
//    Days-a-week limit (12 Nov 2026, lib/dayLimit): a move onto a new date over the person's limit is refused (409);
//    an Admin may go over it with { overrideReason } (kept in the board history). Same date, or a date already counted: fine.
// The work itself is lib/boardOps.ts (2 Dec 2026) - the same code a confirmed board draft goes through.
// The COORDINATOR login works the live board too (Ilies, 6 Dec 2026) - exactly as a Manager since 10 Dec 2026 (a
// completed job too; CL-002 lifted).
export const PATCH = withErrorHandling(async (
  req: NextRequest,
  { params: paramsP }: { params: Promise<{ id: string }> }
) => {
  const params = await paramsP;
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const body = await req.json();
  return coordinatorCut(await patchAssignment(user, params.id, body), user?.role); // AB-008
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
  return coordinatorCut(await deleteAssignment(user, params.id), user?.role); // AB-008
});
