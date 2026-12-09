import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardFleetlog } from "@/lib/fleetlog/guard";
import { fleetlogStatus } from "@/lib/fleetlog/store";

// GET /api/fleetlog -> the Fleetlog panel (Managers / Admins; never the coordinator, accounts, Operations AI or any
// other login): connection status (Not set up / Off / OK / last error TYPE), the last run, this month's requests, the
// vehicle <-> truck links and the trucks not linked. Never the token, a body from Fleetlog or a position.
export const GET = withErrorHandling(async () => {
  const g = await guardFleetlog();
  if ("denied" in g) return g.denied;
  return NextResponse.json(await fleetlogStatus(), { headers: { "Cache-Control": "no-store" } });
});
