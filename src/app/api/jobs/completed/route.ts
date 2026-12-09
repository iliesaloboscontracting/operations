import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { boardViewRole, cutBoardReply } from "@/lib/coordinatorBoard";
import { withErrorHandling } from "@/lib/apiHandler";
import { liveJobFields } from "@/lib/jobs";
import { sanitizeJobs } from "@/lib/serializeResource";

// GET /api/jobs/completed -> every job marked Completed, newest first.
// This is the "Completed" folder: jobs land here once their status is set to
// Completed (and leave the Command Centre board), and moving one back to Active
// returns it to the board for its date. The coordinator too since 10 Dec 2026 (he reopens jobs as a Manager does) -
// cut as a Manager's (lib/coordinatorBoard.ts boardViewRole).
export const GET = withErrorHandling(async () => {
  const denied = await guardOrCoordinator("VIEWER");
  if (denied) return denied;
  const user = await getCurrentUser();

  const jobs = await prisma.job.findMany({
    where: { status: "COMPLETED", cancelledAt: null },
    orderBy: { date: "desc" },
    include: {
      project: { select: { name: true, client: true, jobNo: true, address: true, status: true } },
      assignments: { include: { resource: true }, orderBy: { createdAt: "asc" } },
    },
  });

  sanitizeJobs(jobs, boardViewRole(user?.role ?? null));
  if (user?.role === "COORDINATOR") cutBoardReply(jobs); // AB-008: no contact details / free text on his resources

  const out = jobs.map(({ project, ...j }) => ({
    ...j,
    ...liveJobFields({ title: j.title, client: j.client, siteCode: j.siteCode, siteAddress: j.siteAddress, project }),
    // The Completed page lists a completed project once; its job-days only show separately when the project isn't
    // Completed (lib/projectLists.ts completedPageRows, 18 Nov 2026).
    projectStatus: project?.status ?? null,
    date: j.date.toISOString().slice(0, 10),
  }));
  return NextResponse.json(out);
});
