import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { isISODate } from "@/lib/dateRules";
import { todaySydney } from "@/lib/today";
import { guardFleetlog } from "@/lib/fleetlog/guard";
import { tripsForDay } from "@/lib/fleetlog/store";

// GET /api/fleetlog/trips?date=YYYY-MM-DD -> that Sydney day's Fleetlog trips per truck, as read in (Managers / Admins).
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await guardFleetlog();
  if ("denied" in g) return g.denied;
  const q = req.nextUrl.searchParams.get("date");
  return NextResponse.json(await tripsForDay(q && isISODate(q) ? q : todaySydney()), { headers: { "Cache-Control": "no-store" } });
});
