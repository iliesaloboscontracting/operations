import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { isISODate } from "@/lib/dateRules";
import { todaySydney } from "@/lib/today";
import { weekEnd, weekStartOf } from "@/lib/timesheets";
import { guardFleetlog } from "@/lib/fleetlog/guard";
import { badgesForRange } from "@/lib/fleetlog/store";

// GET /api/fleetlog/week?week=YYYY-MM-DD -> the /timesheets page's Fleetlog marks for the week's truck sign-ins, by
// attendance id. Information only (Managers / Admins): a locked week's snapshot, hours and approvals are untouched.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await guardFleetlog();
  if ("denied" in g) return g.denied;
  const q = req.nextUrl.searchParams.get("week");
  const weekStart = weekStartOf(q && isISODate(q) ? q : todaySydney());
  return NextResponse.json({ weekStart, badges: await badgesForRange(weekStart, weekEnd(weekStart)) }, { headers: { "Cache-Control": "no-store" } });
});
