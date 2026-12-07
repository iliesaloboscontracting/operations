import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser, guard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { BUILDING_AGENT_EMAIL } from "@/lib/session";
import { approveDayFromOffice } from "@/lib/payroll/store";

// POST /api/attendance/approve-hours { jobId, date, note? } - the office approves a job's hours for a day, the same as
// the supervisor's "Approve hours" on their link (7 Dec 2026, Ilies: "i need a button to be able to approve hours from
// the office aswell"). Managers / Admins; never the Operations AI login - approving hours is a person's decision.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const denied = await guard("MANAGER");
  if (denied) return denied;
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  if (user.email?.toLowerCase() === BUILDING_AGENT_EMAIL) return NextResponse.json({ error: "Hours are approved by a person, not Operations AI." }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const out = await approveDayFromOffice({ id: user.id, name: user.name }, body && typeof body === "object" ? body : {});
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out);
});
