import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { viewJson } from "@/lib/coordinatorView";
import { isDay } from "@/lib/boardDraft/rules";
import { mayRead } from "@/lib/boardDraft/rules";
import { draftGuard } from "@/lib/boardDraft/guard";
import { draftSummary, draftWaitingSummary } from "@/lib/boardDraft/store";
import { OWNER_EMAIL } from "@/lib/owner";

// Board drafts: the coordinator's dashboard card and the owner's "draft waiting" banner on the board. GET [?date=] ->
// open drafts from today on and the ones decided in the last 3 days (one day with ?date). Coordinator and owner: the
// full summary. BD-009 (Ilies, 3 Dec 2026: "warning for all Admins"): every other ADMIN / MANAGER login gets only the
// open drafts' date, change count, status and who drafted it (first name) - the board's warning, never the contents.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await draftGuard("waiting");
  if ("denied" in g) return g.denied;
  const date = req.nextUrl.searchParams.get("date");
  if (date && !isDay(date)) return NextResponse.json({ error: "Pick a real day (YYYY-MM-DD)." }, { status: 400 });
  if (!mayRead(g.user, OWNER_EMAIL)) return NextResponse.json({ drafts: await draftWaitingSummary(date), full: false }, { headers: { "cache-control": "no-store" } });
  return viewJson({ drafts: await draftSummary(date), full: true }, { headers: { "cache-control": "no-store" } });
});
