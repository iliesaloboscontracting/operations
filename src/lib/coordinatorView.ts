// A reply to one of the coordinator's view routes (2 Nov 2026): as everyone else gets it, but for the COORDINATOR
// login with every amount in free text taken out (lib/coordinatorHire.ts withoutAmounts) - his screen carries no
// dollar figure. Use in place of NextResponse.json on the GET routes he reaches.
// The YARD login (Ilies, 4 Nov 2026: the yard computer sees no money anywhere) gets the same treatment on the Tools
// routes it shares with him - the tool register has no price field, but notes are free text. Their writes go through
// lib/toolTextWrite.ts so a stripped note sent back never overwrites the stored one.
import { NextResponse } from "next/server";
import { getCurrentUser } from "./auth";
import { withoutAmounts } from "./coordinatorHire";
import { cutBoardReply } from "./coordinatorBoard";
import { STRIPPED_ROLES, seesAmountsStripped } from "./toolTextWrite";

export { STRIPPED_ROLES };

export async function viewJson(body: unknown, init?: ResponseInit) {
  const user = await getCurrentUser();
  return NextResponse.json(seesAmountsStripped(user?.role) ? withoutAmounts(body) : body, init);
}

// The live board and projects (10 Dec 2026): the coordinator sees them as a Manager does - their replies are no longer
// cut for him (lib/coordinatorBoard.ts boardViewRole). The other view routes above still take amounts out for him.

// AB-008 (10 Dec 2026): a board write reply (lib/boardOps.ts - the same for everyone) with each resource's contact
// details and free text taken off for the coordinator (lib/coordinatorBoard.ts cutBoardReply). Everyone else: unchanged.
export async function coordinatorCut(res: NextResponse, role: string | null | undefined): Promise<NextResponse> {
  if (role !== "COORDINATOR") return res;
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { return new NextResponse(text, { status: res.status, headers: res.headers }); }
  return NextResponse.json(cutBoardReply(body), { status: res.status });
}
