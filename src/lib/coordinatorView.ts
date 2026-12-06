// A reply to one of the coordinator's view routes (2 Nov 2026): as everyone else gets it, but for the COORDINATOR
// login with every amount in free text taken out (lib/coordinatorHire.ts withoutAmounts) - his screen carries no
// dollar figure. Use in place of NextResponse.json on the GET routes he reaches.
// The YARD login (Ilies, 4 Nov 2026: the yard computer sees no money anywhere) gets the same treatment on the Tools
// routes it shares with him - the tool register has no price field, but notes are free text. Their writes go through
// lib/toolTextWrite.ts so a stripped note sent back never overwrites the stored one.
import { NextResponse } from "next/server";
import { getCurrentUser } from "./auth";
import { withoutAmounts } from "./coordinatorHire";
import { forCoordinatorBoard } from "./coordinatorBoard";
import { STRIPPED_ROLES, seesAmountsStripped } from "./toolTextWrite";

export { STRIPPED_ROLES };

export async function viewJson(body: unknown, init?: ResponseInit) {
  const user = await getCurrentUser();
  return NextResponse.json(seesAmountsStripped(user?.role) ? withoutAmounts(body) : body, init);
}

// The live board's replies for the COORDINATOR login (6 Dec 2026, lib/coordinatorBoard.ts): a reply the board's own code
// made (lib/boardOps.ts and the board routes) re-sent with every resource narrowed to a money-free tile and every amount
// in free text taken out - same status. Anyone else gets the reply untouched.
export async function boardReply(res: NextResponse, role: string | null | undefined): Promise<NextResponse> {
  if (role !== "COORDINATOR") return res;
  const body = await res.json().catch(() => null);
  return NextResponse.json(forCoordinatorBoard(body), { status: res.status });
}
