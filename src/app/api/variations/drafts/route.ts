import { NextRequest } from "next/server";
import { guardUnsignedDrafts } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { officeDraftList } from "@/lib/variations/draftOffice";
import { draftReply } from "@/lib/variations/draftRoute";

// GET /api/variations/drafts?after= -> variation docket drafts still waiting for the client's signature, oldest first, 20 at
// a time with the total (Ilies, 14 Dec 2026). The owner and the coordinator only. Read only. Money-guarded, never cached.
export const GET = withErrorHandling(async (req: NextRequest) => {
  const g = await guardUnsignedDrafts();
  if ("denied" in g) return g.denied;
  // signer: who signs for Lobos when this login sends a docket to the client (16 Dec 2026) - their own name.
  return draftReply({ ...(await officeDraftList(req.nextUrl.searchParams.get("after"))), signer: g.user.name });
});
