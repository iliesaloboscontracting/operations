import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { reopenClosedDays } from "@/lib/dayReopen";
import { reopenInputError } from "@/lib/reopenInput";

// POST /api/day-close/reopen { dates: ["YYYY-MM-DD", ...], reason } -> re-opens every CLOSED day named, all or none
// (12 Dec 2026, Ilies). Admin only and a reason, exactly as re-opening one day. Days that aren't closed are left alone
// and named in the reply: { reopened, notClosed }.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guard("ADMIN");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user || user.role !== "ADMIN") return NextResponse.json({ error: "Only an Admin can re-open a closed day" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const problem = reopenInputError(body?.dates, body?.reason);
  if (problem) return NextResponse.json({ error: problem }, { status: 400 });
  return NextResponse.json(await reopenClosedDays(body.dates, body.reason, { id: user.id, name: user.name }));
});
