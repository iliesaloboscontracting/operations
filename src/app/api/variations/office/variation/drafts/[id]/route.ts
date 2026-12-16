import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { officeGate } from "@/lib/variations/officeDraftRoute";
import { openOfficeDraft, saveOfficeDraft } from "@/lib/variations/officeDrafts";
import { draftBody, draftOutcome } from "@/lib/variations/draftRoute";

// One office draft (16 Dec 2026). A phone's draft is a 404 here (it stays read-only on the unsigned list).
// GET  -> { draft } with everything filled in.  POST { version, formKey?, jobId, ... } -> { draft: { id, version, savedAt } };
// 409 { conflict } when it changed since, 409 with the words when it is with the client on a live sign link.
type Ctx = { params: Promise<{ id: string }> };
export const GET = withErrorHandling(async (_req: NextRequest, { params }: Ctx) => {
  const g = await officeGate("read");
  if ("denied" in g) return g.denied;
  return draftOutcome(await openOfficeDraft(g.user, (await params).id));
});
export const POST = withErrorHandling(async (req: NextRequest, { params }: Ctx) => {
  const g = await officeGate("change");
  if ("denied" in g) return g.denied;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await saveOfficeDraft(g.user, (await params).id, read.b));
});
