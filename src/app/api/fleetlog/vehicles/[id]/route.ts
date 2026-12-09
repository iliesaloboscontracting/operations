import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { guardFleetlog } from "@/lib/fleetlog/guard";
import { setVehicleTruck } from "@/lib/fleetlog/store";
import { MAX_ID, NOT_OURS } from "@/lib/fleetlog/rules";

// PUT /api/fleetlog/vehicles/:fleetlogId { truckId: "<resource id>" | "NONE" | null, seen: <the link it had on screen> }
// (FL-006: conditional - changed since -> 409 "This vehicle just changed") -> link a Fleetlog vehicle to one
// of our trucks, mark it "not ours", or go back to matching by rego (null). Managers / Admins; kept in
// FleetlogVehicleEvent. Changes only our own Fleetlog tables - nothing is ever sent to Fleetlog.
export const PUT = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardFleetlog();
  if ("denied" in g) return g.denied;
  const { id } = await params;
  if (!/^\d{1,10}$/.test(id) || Number(id) > MAX_ID) return NextResponse.json({ error: "No such Fleetlog vehicle." }, { status: 404 }); // FL-005
  const body = await req.json().catch(() => ({}));
  const choice = body?.truckId;
  const ok = (x: unknown) => x === null || (typeof x === "string" && (x === NOT_OURS || /^[A-Za-z0-9_-]{1,40}$/.test(x)));
  if (!body || typeof body !== "object" || !("seen" in body) || !ok(body.seen))
    return NextResponse.json({ error: "Reload the page and choose again." }, { status: 400 }); // FL-006: what was seen is required
  if (choice !== null && (typeof choice !== "string" || !(choice === NOT_OURS || /^[A-Za-z0-9_-]{1,40}$/.test(choice))))
    return NextResponse.json({ error: "Pick one of our trucks, \"not ours\", or automatic." }, { status: 400 });
  const r = await setVehicleTruck(Number(id), choice, body.seen, { id: g.user.id, name: g.user.name });
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status });
  return NextResponse.json({ ok: true, changed: r.changed });
});
