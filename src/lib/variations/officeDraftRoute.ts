// What the office draft routes share (16 Dec 2026): the owner / COORDINATOR login check first (401 / 403 - everyone else,
// the Building Agent included), then the switches (VARIATION_DOCKETS=off or VARIATION_OFFICE_DRAFTS=off -> 503), then the
// drafts' own requests-a-minute limit per office login. Every reply is money-guarded and never cached (draftRoute.ts).
import type { NextResponse } from "next/server";
import { guardUnsignedDrafts } from "../auth";
import { draftReply, tooFast } from "./draftRoute";
import { OFFICE_DRAFTS_OFF, officeDraftsOn, officeKey } from "./officeDraftRules";
import type { OfficeUser } from "./officeDrafts";

export async function officeGate(kind: "change" | "read"): Promise<{ denied: NextResponse } | { user: OfficeUser }> {
  const g = await guardUnsignedDrafts();
  if ("denied" in g) return g;
  if (!officeDraftsOn()) return { denied: draftReply({ error: OFFICE_DRAFTS_OFF, off: true }, 503) };
  const slow = tooFast(kind, officeKey(g.user.id));
  if (slow) return { denied: slow };
  return { user: { id: g.user.id, name: g.user.name, email: g.user.email, role: g.user.role } };
}
