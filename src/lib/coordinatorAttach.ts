// AB-007 option B (Ilies approved 10 Dec 2026) - the database side of lib/coordinatorBoard.ts attachChangesHours: the
// coordinator's attach (PATCH /api/jobs/:id { projectId }) or merge (POST /api/jobs/:id/merge-into) of a job whose
// sign-ins (not removed) would get a different unpaid break -> 409. Read-only; Managers never come here.
import { prisma } from "./prisma";
import { ATTACH_HOURS_REFUSED, attachChangesHours } from "./coordinatorBoard";

// `newProjectId` = the project the job's sign-ins would count under afterwards (null = no project).
export async function coordinatorAttachProblem(jobId: string, newProjectId: string | null): Promise<{ error: string; status: number } | null> {
  const job = await prisma.job.findUnique({ where: { id: jobId }, select: { projectId: true, project: { select: { unpaidBreakMinutes: true } } } });
  if (!job || job.projectId === newProjectId) return null; // the route's own rules answer a missing job; no change = no change
  const signIns = await prisma.siteAttendance.count({ where: { jobId, removedAt: null, status: { not: "REJECTED" } } });
  if (!signIns) return null;
  const next = newProjectId ? await prisma.project.findUnique({ where: { id: newProjectId }, select: { unpaidBreakMinutes: true } }) : null;
  if (newProjectId && !next) return null; // an unknown project - the route's own rules refuse it
  return attachChangesHours(signIns, job.project?.unpaidBreakMinutes ?? null, next?.unpaidBreakMinutes ?? null) ? { error: ATTACH_HOURS_REFUSED, status: 409 } : null;
}
