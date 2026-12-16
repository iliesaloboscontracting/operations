import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { officeGate } from "@/lib/variations/officeDraftRoute";
import { startOfficeDraft } from "@/lib/variations/officeDrafts";
import { draftBody, draftOutcome } from "@/lib/variations/draftRoute";

// POST /api/variations/office/variation/drafts { jobId, formKey?, ...what's filled in } -> 201 { draft: { id, version, savedAt } }
// - a new office draft (16 Dec 2026). The owner and the COORDINATOR only. 128 KB; the phone draft's checks; never a signature.
export const POST = withErrorHandling(async (req: NextRequest) => {
  const g = await officeGate("change");
  if ("denied" in g) return g.denied;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await startOfficeDraft(g.user, read.b), 201);
});
