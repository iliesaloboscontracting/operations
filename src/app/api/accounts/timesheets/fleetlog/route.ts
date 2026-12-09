import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { isISODate } from "@/lib/dateRules";
import { todaySydney } from "@/lib/today";
import { weekEnd, weekStartOf } from "@/lib/timesheets";
import { guardAccountsFleetlog } from "@/lib/fleetlog/guard";
import { badgesForRange } from "@/lib/fleetlog/store";

// GET /api/accounts/timesheets/fleetlog?week=YYYY-MM-DD -> the same Fleetlog marks for accounts' timesheets view (the
// ACCOUNTS login and Admins - that page's own audience). Marks only: no trips, addresses or positions.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await guardAccountsFleetlog();
  if ("denied" in g) return g.denied;
  const q = req.nextUrl.searchParams.get("week");
  const weekStart = weekStartOf(q && isISODate(q) ? q : todaySydney());
  return NextResponse.json({ weekStart, badges: await badgesForRange(weekStart, weekEnd(weekStart)) }, { headers: { "Cache-Control": "no-store" } });
});
