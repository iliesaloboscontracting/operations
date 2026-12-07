import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { recostClosedDays, recostInputError } from "@/lib/dayRecost";

// POST /api/day-close/recost { from, to, reason } -> every CLOSED day in the range has its costs worked out again from
// today's rates (7 Dec 2026, Ilies). Admin only, like re-opening a day; a reason is required and kept in each day's
// history. Open days are left alone. Reply: which days were re-costed, which now have more costed allocations.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guard("ADMIN");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ error: "Only an Admin can re-cost closed days." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const problem = recostInputError(body?.from, body?.to, body?.reason);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  const out = await recostClosedDays(body.from, body.to, String(body.reason), { id: user.id, name: user.name });
  return NextResponse.json(out);
});
