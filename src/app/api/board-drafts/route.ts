import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { withoutAmounts } from "@/lib/coordinatorHire";
import { assertNoMoney } from "@/lib/moneyGuard";
import { todaySydney } from "@/lib/today";
import { isDay } from "@/lib/boardDraft/rules";
import { draftGuard } from "@/lib/boardDraft/guard";
import { draftView } from "@/lib/boardDraft/store";

// Board drafts (Ilies, 2 Dec 2026; lib/boardDraft/). GET ?date=YYYY-MM-DD -> the live board for that day with the open
// draft laid over it, each change before -> after, and (for the owner) what would stop a confirm. The coordinator and the
// owner only. Names, times and briefs - never a rate or a cost (checked before it goes out).
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await draftGuard("read");
  if ("denied" in g) return g.denied;
  const date = req.nextUrl.searchParams.get("date") || todaySydney();
  if (!isDay(date)) return NextResponse.json({ error: "Pick a real day (YYYY-MM-DD)." }, { status: 400 });
  // BD-007: amounts in free text (a live day brief, say) are taken out for every viewer first, then the whole reply is
  // checked - a "$450" in a brief never stops the page, and never reaches the coordinator.
  const view = withoutAmounts(await draftView(date, g.user));
  if (!assertNoMoney(JSON.stringify(view))) return NextResponse.json({ error: "This draft can't be shown." }, { status: 500 });
  return NextResponse.json(view, { headers: { "cache-control": "no-store" } });
});
