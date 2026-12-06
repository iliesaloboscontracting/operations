import { NextRequest, NextResponse } from "next/server";
import { guardOrCoordinator, getCurrentUser } from "@/lib/auth";
import { viewJson } from "@/lib/coordinatorView";
import { withErrorHandling } from "@/lib/apiHandler";
import { isISODate } from "@/lib/dateRules";
import { boardCheck } from "@/lib/boardGuard/store";

// GET /api/board/check?date=YYYY-MM-DD&purpose=edit|send|status (allocation guard, 2 Nov 2026) -> { prompt, sent }.
// prompt: "did you mean another day?" before the first change to a day (edit) or before its sheet goes out (send), or
// null. sent: the day's last sheet sent - when, by whom - and what has changed on the board since. status: sent only
// (the banner, after each change - BG-005). Anyone who can open the board (Viewers export sheets too); one-page logins
// (Timesheets, Director, Accounts, Yard) are refused. The coordinator works the live board too (Ilies, 6 Dec 2026) - he
// gets the "did you mean <day>?" check like anyone; he never sends the sheet (POST /api/board/sends refuses him).
export const GET = withErrorHandling(async (req: NextRequest) => {
  const denied = await guardOrCoordinator("VIEWER");
  if (denied) return denied;
  const user = await getCurrentUser();
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!isISODate(date)) return NextResponse.json({ error: "date must be a real YYYY-MM-DD date" }, { status: 400 });
  const p = req.nextUrl.searchParams.get("purpose");
  const purpose = p === "send" ? "send" : p === "status" ? "status" : "edit";
  return viewJson(await boardCheck(user!.id, date, purpose));
});
