import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { isISODate } from "@/lib/dateRules";
import { todaySydney } from "@/lib/today";
import { guardFleetlog } from "@/lib/fleetlog/guard";
import { badgesForRange } from "@/lib/fleetlog/store";

// GET /api/fleetlog/signins?date=YYYY-MM-DD -> the Sign-ins page's Fleetlog marks: { badges: { <attendanceId>: { status,
// text, on, off } } } for that day's truck sign-ins. Information only (Managers / Admins) - it changes nothing.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await guardFleetlog();
  if ("denied" in g) return g.denied;
  const q = req.nextUrl.searchParams.get("date");
  const date = q && isISODate(q) ? q : todaySydney();
  return NextResponse.json({ date, badges: await badgesForRange(date, date) }, { headers: { "Cache-Control": "no-store" } });
});
