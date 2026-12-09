import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { isOwner } from "@/lib/owner";
import { withErrorHandling } from "@/lib/apiHandler";
import { isISODate } from "@/lib/dateRules";
import { assertNoMoney } from "@/lib/moneyGuard";
import { alertsOff, stripFor } from "@/lib/coordinatorBoardAlerts/store";

// GET /api/board/coordinator-changes?date=YYYY-MM-DD (9 Dec 2026, Ilies: "just let me know when alex has made changes to
// the board so theres no cross over") -> { off, changes: [{ by, count, last, text, lines }] }: the coordinator's changes
// to that board day in the last 2 hours, for the strip on the owner's board. THE OWNER ONLY (by email) - every other
// login 403, no login 401. Names and times only, amounts taken out. COORDINATOR_BOARD_ALERTS=off -> { off: true, changes: [] }.
// AB-005: never cached (no-store) - the owner's strip is always fresh and never left in a shared cache.
const NO_STORE = { headers: { "Cache-Control": "no-store" } };
export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!isOwner(user.email)) return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!isISODate(date)) return NextResponse.json({ error: "date must be a real YYYY-MM-DD date" }, { status: 400 });
  if (alertsOff()) return NextResponse.json({ off: true, changes: [] }, NO_STORE);
  const changes = await stripFor(date);
  const body = { off: false, changes };
  // The lines are made amount-free; this is the backstop - never send a "$" figure, drop the lines instead.
  if (!assertNoMoney(JSON.stringify(body))) return NextResponse.json({ off: false, changes: changes.map((c) => ({ ...c, lines: [] })) }, NO_STORE);
  return NextResponse.json(body, NO_STORE);
});
