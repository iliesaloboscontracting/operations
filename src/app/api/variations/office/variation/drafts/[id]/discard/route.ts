import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { officeGate } from "@/lib/variations/officeDraftRoute";
import { discardOfficeDraft } from "@/lib/variations/officeDrafts";
import { draftBody, draftOutcome } from "@/lib/variations/draftRoute";

// "Discard draft" on an office draft (16 Dec 2026): POST { version } -> { ok }. Off the list, kept forever.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await officeGate("change");
  if ("denied" in g) return g.denied;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await discardOfficeDraft(g.user, (await params).id, read.b));
});
