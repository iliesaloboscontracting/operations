// Server side of lib/coordinatorBoard.ts (the COORDINATOR login on the live board, 6 Dec 2026). CL-002 (Ilies approved
// 6 Dec 2026): a completed job - or an allocation on one, either end of a move - stays a Manager's. Coordinator-only:
// the routes call it for him; lib/boardOps.ts (also what a confirmed board draft runs as the owner) is untouched.
import { NextResponse } from "next/server";
import { prisma } from "./prisma";
import { JOB_COMPLETED_REFUSED } from "./coordinatorBoard";

export async function completedJobRefusal(jobIds: unknown[]): Promise<NextResponse | null> {
  const ids = jobIds.filter((x): x is string => typeof x === "string" && x.length > 0);
  if (!ids.length) return null;
  const n = await prisma.job.count({ where: { id: { in: ids }, status: "COMPLETED" } });
  return n ? NextResponse.json({ error: JOB_COMPLETED_REFUSED }, { status: 403 }) : null;
}
