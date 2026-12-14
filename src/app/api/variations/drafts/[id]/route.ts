import { NextRequest } from "next/server";
import { guardUnsignedDrafts } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { officeDraft } from "@/lib/variations/draftOffice";
import { draftOutcome } from "@/lib/variations/draftRoute";

// GET /api/variations/drafts/:id -> one unsigned draft's words and hours, to read (how many photos, never the photos). Sent
// or discarded since -> 409 with what happened. The owner and the coordinator only. Nothing here changes, sends or
// discards it - that stays with the supervisor's own link.
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardUnsignedDrafts();
  if ("denied" in g) return g.denied;
  return draftOutcome(await officeDraft((await paramsP).id));
});
