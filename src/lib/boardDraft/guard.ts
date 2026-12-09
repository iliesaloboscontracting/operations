// Who reaches the board-draft routes (Ilies, 2 Dec 2026). Read: the COORDINATOR login (his drafts) and the owner (by
// email). Draft (add / take back a change, "Ready for Ilies"): the coordinator only. Decide (confirm / send back /
// discard): the owner only - never another Admin, a Manager, a director or the Building Agent login. "waiting" (BD-009,
// the board's warning): the coordinator, the owner and every ADMIN / MANAGER login - the route gives the last two only
// the date, count and status, never the draft's contents. Switched off (the default since 9 Dec 2026, Ilies: "remove his
// board draft tab" - BOARD_DRAFTS=on brings it back): every route 503 - after the login checks, so a login that was
// never allowed still gets 401 / 403.
import { NextResponse } from "next/server";
import { getCurrentUser, type AuthUser } from "../auth";
import { OWNER_EMAIL } from "../owner";
import { mayDecide, mayDraft, mayRead, maySeeWaiting } from "./rules";
import { draftsOff } from "./store";

export const OFF_TEXT = "Board drafts are switched off.";

export async function draftGuard(mode: "read" | "draft" | "decide" | "waiting"): Promise<{ user: AuthUser } | { denied: NextResponse }> {
  const user = await getCurrentUser();
  if (!user) return { denied: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };
  const ok = mode === "read" ? mayRead(user, OWNER_EMAIL) : mode === "waiting" ? mayRead(user, OWNER_EMAIL) || maySeeWaiting(user.role) : mode === "draft" ? mayDraft(user.role) : mayDecide(user.email, OWNER_EMAIL);
  if (!ok) {
    const error = mode === "decide" ? "Only Ilies decides a board draft." : mode === "draft" ? "Only the coordinator drafts the board." : "You don't have permission to do that";
    return { denied: NextResponse.json({ error }, { status: 403 }) };
  }
  if (draftsOff()) return { denied: NextResponse.json({ error: OFF_TEXT, off: true }, { status: 503 }) };
  return { user };
}

export const failJson = (f: { error: string; status: number; code?: string; warnings?: unknown; clashes?: unknown }) =>
  NextResponse.json({ error: f.error, ...(f.code ? { code: f.code } : {}), ...(f.warnings ? { warnings: f.warnings } : {}), ...(f.clashes ? { clashes: f.clashes } : {}) }, { status: f.status });
