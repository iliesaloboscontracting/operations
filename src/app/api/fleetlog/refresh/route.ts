import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardFleetlog } from "@/lib/fleetlog/guard";
import { refreshFleetlog } from "@/lib/fleetlog/store";

// POST /api/fleetlog/refresh -> "Refresh now": read today's trips so far (and any recent day not read in full) from
// Fleetlog - GET only, through lib/fleetlog/client.ts. Managers / Admins, never Operations AI; at most every 15 min.
// The answer is the outcome and error TYPE only.
export const POST = withErrorHandling(async () => {
  const g = await guardFleetlog();
  if ("denied" in g) return g.denied;
  const r = await refreshFleetlog({ id: g.user.id, name: g.user.name });
  if (r.ok) return NextResponse.json({ ok: true, days: r.days, trips: r.trips, requests: r.requests });
  if (r.type === "NOT_SET_UP" || r.type === "OFF") return NextResponse.json({ error: r.type === "OFF" ? "Fleetlog is switched off (FLEETLOG=off)." : "Fleetlog isn't set up yet - the token hasn't been added on the server.", type: r.type }, { status: 503 });
  if (r.type === "TOO_SOON") return NextResponse.json({ error: "Fleetlog was refreshed in the last 15 minutes - try again shortly.", type: r.type, nextAt: r.nextAt }, { status: 429 });
  if (r.type === "BUSY") return NextResponse.json({ error: "A Fleetlog read is already running.", type: r.type }, { status: 409 });
  return NextResponse.json({ error: `Fleetlog read didn't finish (${r.type}).`, type: r.type }, { status: 502 });
});
