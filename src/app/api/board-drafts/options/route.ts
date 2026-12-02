import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { viewJson } from "@/lib/coordinatorView";
import { prisma } from "@/lib/prisma";
import { todaySydney } from "@/lib/today";
import { isOfficeStaff } from "@/lib/resource";
import { offHiredBefore } from "@/lib/hireEstimate";
import { isDay } from "@/lib/boardDraft/rules";
import { draftGuard } from "@/lib/boardDraft/guard";

// Board drafts: what the coordinator can pick for a day - who / what can go on the board (names, kind and register
// section only - never a rate, a pay field or a register detail) and the Active / Inactive projects (name, job number,
// usual hours). Coordinator and owner only.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await draftGuard("read");
  if ("denied" in g) return g.denied;
  const date = req.nextUrl.searchParams.get("date") || todaySydney();
  if (!isDay(date)) return NextResponse.json({ error: "Pick a real day (YYYY-MM-DD)." }, { status: 400 });
  const [rows, projects] = await Promise.all([
    prisma.resource.findMany({
      where: { active: true },
      orderBy: [{ type: "asc" }, { name: "asc" }],
      select: { id: true, name: true, type: true, category: true, role: true, offHireDate: true, offHiredOn: true, hireEnd: true },
    }),
    prisma.project.findMany({
      where: { archived: false, status: { in: ["ACTIVE", "INACTIVE"] } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, jobNo: true, status: true, dayStart: true, dayEnd: true, nightStart: true, nightEnd: true },
    }),
  ]);
  const resources = rows
    .filter((r) => !isOfficeStaff(r) && !(r.type === "HIRE" && r.category !== "LABOUR" && offHiredBefore(r, date)))
    .map((r) => ({ id: r.id, name: r.name, type: r.type, category: r.category, role: r.role }));
  return viewJson({ date, resources, projects }, { headers: { "cache-control": "no-store" } });
});
