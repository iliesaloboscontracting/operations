import { NextResponse } from "next/server";
import { guardSiteDocs } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { signoffBoard } from "@/lib/siteDocs/signoffStore";

// GET /api/site-documents/signoff -> the Documents page's "SWMS sign-off" tab (Ilies, 8 Dec 2026): every project with
// running jobs today and the next 7 days - its current SWMS (or none), who is booked and hasn't signed it, who has.
// Managers, Admins (the owner) and the coordinator only (guardSiteDocs). Names, sites and days - no money.
export const GET = withErrorHandling(async () => {
  const g = await guardSiteDocs();
  if ("denied" in g) return g.denied;
  return NextResponse.json(await signoffBoard(), { headers: { "cache-control": "no-store" } });
});
