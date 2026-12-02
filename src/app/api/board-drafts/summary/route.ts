import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { viewJson } from "@/lib/coordinatorView";
import { isDay } from "@/lib/boardDraft/rules";
import { draftGuard } from "@/lib/boardDraft/guard";
import { draftSummary } from "@/lib/boardDraft/store";

// Board drafts: the coordinator's dashboard card and the owner's "draft waiting" banner on the board. GET [?date=] ->
// open drafts from today on and the ones decided in the last 3 days (one day with ?date). Coordinator and owner only.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await draftGuard("read");
  if ("denied" in g) return g.denied;
  const date = req.nextUrl.searchParams.get("date");
  if (date && !isDay(date)) return NextResponse.json({ error: "Pick a real day (YYYY-MM-DD)." }, { status: 400 });
  return viewJson({ drafts: await draftSummary(date) }, { headers: { "cache-control": "no-store" } });
});
