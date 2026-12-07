import { NextRequest, NextResponse } from "next/server";
import { guardSiteDocs } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { signoffFlags } from "@/lib/siteDocs/signoffStore";

// GET /api/site-documents/signoff/flags?date=YYYY-MM-DD -> { flags: { [jobId]: [resourceId...] } }: people on that day's
// board who haven't signed their project's current SWMS - the board's "SWMS" mark (information only, never blocks an
// allocation). Projects with no SWMS uploaded are left out. guardSiteDocs: Managers, Admins and the coordinator.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await guardSiteDocs();
  if ("denied" in g) return g.denied;
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "date=YYYY-MM-DD" }, { status: 400 });
  return NextResponse.json({ flags: await signoffFlags(date) }, { headers: { "cache-control": "no-store" } });
});
