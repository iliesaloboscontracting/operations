import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { boardViewRole, coordinatorJobWrite, cutBoardReply } from "@/lib/coordinatorBoard";
import { withErrorHandling } from "@/lib/apiHandler";
import { coordinatorCut } from "@/lib/coordinatorView";
import { liveJobFields } from "@/lib/jobs";
import { sanitizeJobs } from "@/lib/serializeResource";
import { todaySydney } from "@/lib/today";
import { matchHireSignIns } from "@/lib/labourHireMatch";
import { jobsWithNoSignInWay } from "@/lib/signinAlerts";
import { createJob } from "@/lib/boardOps";

// GET /api/jobs?date=YYYY-MM-DD  -> jobs for that date, with assignments+resource included
// The COORDINATOR login works the live board (Ilies, 6 Dec 2026) and since 10 Dec 2026 sees it as a Manager does
// ("Let him see and change money" - lib/coordinatorBoard.ts boardViewRole).
export const GET = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("VIEWER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const dateParam = req.nextUrl.searchParams.get("date");
  // Dates are calendar days stored as UTC midnight (YYYY-MM-DD).
  // No date given = Sydney's today, not the server's UTC day.
  const date = new Date(dateParam ?? todaySydney());
  date.setUTCHours(0, 0, 0, 0);
  const nextDay = new Date(date);
  nextDay.setUTCDate(nextDay.getUTCDate() + 1);

  const jobs = await prisma.job.findMany({
    // Completed jobs come off the board entirely - see /completed.
    where: { date: { gte: date, lt: nextDay }, status: { not: "COMPLETED" }, cancelledAt: null }, // never a cancelled job (10 Nov 2026)
    orderBy: [{ notRunning: "asc" }, { sortOrder: "asc" }, { createdAt: "asc" }],
    include: {
      project: { select: { name: true, client: true, jobNo: true, address: true, regional: true, status: true } },
      assignments: {
        include: { resource: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  sanitizeJobs(jobs, boardViewRole(user?.role ?? null));
  if (user?.role === "COORDINATOR") cutBoardReply(jobs); // AB-008: no contact details / free text on his resources

  // Who signed in to fill each labour hire tile (lib/labourHireMatch.ts) -
  // names only, shown on the tile.
  const hireSignIns = await prisma.siteAttendance.findMany({
    where: { jobId: { in: jobs.map((j) => j.id) }, resourceId: null, status: { not: "REJECTED" } },
    select: { id: true, jobId: true, workerName: true, company: true, signInAt: true, status: true },
  });
  const filledBy = new Map<string, string>(); // assignment id -> "Name (Company)"
  for (const j of jobs) {
    const tiles = j.assignments.filter((a) => a.resource.type === "HIRE" && a.resource.category === "LABOUR");
    if (!tiles.length) continue;
    const mine = hireSignIns.filter((s) => s.jobId === j.id);
    matchHireSignIns(tiles.map((a) => ({ id: a.resource.id, name: a.resource.name })), mine).forEach((tile, attendanceId) => {
      const s = mine.find((x) => x.id === attendanceId)!;
      const a = tiles.find((x) => x.resource.id === tile.id)!;
      if (!filledBy.has(a.id)) filledBy.set(a.id, s.company ? `${s.workerName} (${s.company})` : s.workerName);
    });
  }

  // Fix 3 (2 Nov 2026): today's and later jobs with crew but no way to sign in (no supervisor link held by anyone
  // on it, no hand-over, no site poster) - the board shows a warning on the row.
  const dayStr = date.toISOString().slice(0, 10);
  const noWay = dayStr >= todaySydney() ? new Set((await jobsWithNoSignInWay(dayStr)).map((x) => x.jobId)) : new Set<string>();

  // JobDTO.date is documented (and used, e.g. in a <input type="date">) as YYYY-MM-DD.
  const out = jobs.map(({ project, ...j }) => ({
    ...j,
    assignments: j.assignments.map((a) => ({ ...a, signedInAs: filledBy.get(a.id) ?? null })),
    ...liveJobFields({ title: j.title, client: j.client, siteCode: j.siteCode, siteAddress: j.siteAddress, project }),
    regional: !!project?.regional, // the Regional badge on the board (2 Nov 2026)
    projectStatus: project?.status ?? null, // the board's "Project completed" flag (18 Nov 2026)
    ...(noWay.has(j.id) ? { noSignInWay: true } : {}),
    date: j.date.toISOString().slice(0, 10),
  }));
  return NextResponse.json(out);
});

// POST /api/jobs -> create a new job (optionally from a project). The work itself is lib/boardOps.ts createJob
// (2 Dec 2026) - the same code a confirmed board draft goes through. The coordinator too (6 Dec 2026; as a Manager since
// 10 Dec 2026): only never a job named as the Yard or a test job (CL-011, lib/coordinatorBoard.ts coordinatorJobWrite).
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  let body = await req.json();
  if (user?.role === "COORDINATOR") {
    const ok = coordinatorJobWrite(body, null);
    if ("error" in ok) return NextResponse.json({ error: ok.error }, { status: ok.status });
    body = ok.body;
  }
  return coordinatorCut(await createJob(user, body), user?.role); // AB-008
});
