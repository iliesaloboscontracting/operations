import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { viewJson } from "@/lib/coordinatorView";
import { withErrorHandling } from "@/lib/apiHandler";
import { assertNoMoney } from "@/lib/moneyGuard";
import { handoverOn, mayDecide, mayReadHandover } from "@/lib/handover/rules";
import { listHandover, syncHandover } from "@/lib/handover/store";

// GET /api/calendar/handover[?all=1] -> "New jobs to set up": the won-job folders from SharePoint's "Hand over
// (Operations ready)" that nobody has dealt with yet (all=1: the decided ones too), the last laptop scan, and whether
// this login may decide. Managers and Admins; the coordinator reads it (lib/handover/rules.ts). Folder and file names
// are untrusted text - shown as data. HANDOVER_SYNC=off -> { on: false }.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (!mayReadHandover(user.role)) return NextResponse.json({ error: "You don't have permission to do that" }, { status: 403 });
  if (!handoverOn()) return viewJson({ on: false, canDecide: false, folders: [], counts: {}, lastScan: null });
  await syncHandover().catch((e) => console.error("handover sync", e instanceof Error ? e.message : "failed"));
  const out = await listHandover({ all: req.nextUrl.searchParams.get("all") === "1" });
  const body = { on: true, canDecide: mayDecide(user.role), ...out };
  if (!assertNoMoney(JSON.stringify(body))) return NextResponse.json({ error: "Couldn't show the list" }, { status: 500 }); // names are cleaned on the way in
  return viewJson(body);
});
