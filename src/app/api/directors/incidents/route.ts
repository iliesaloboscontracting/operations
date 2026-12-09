import { NextResponse } from "next/server";
import { guardIncidentReaders } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { incidentList } from "@/lib/siteDocs/incidents";

// GET /api/directors/incidents -> every incident report, newest first, with its follow-up status. The owner, DIRECTOR and
// COORDINATOR logins ONLY (guardIncidentReaders; Alex since 9 Dec 2026) - never a Manager, another Admin (even with the
// director tick), accounts, the yard, a viewer or the Building Agent. Health details never go to any AI.
export const GET = withErrorHandling(async () => {
  const g = await guardIncidentReaders();
  if ("denied" in g) return g.denied;
  // SD-004: never kept by a browser or anything shared on the way.
  return NextResponse.json(await incidentList(), { headers: { "Cache-Control": "no-store" } });
});