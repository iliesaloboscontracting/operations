import { NextRequest } from "next/server";
import { guardUnsignedDrafts } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { draftBody, draftOutcome, draftReply } from "@/lib/variations/draftRoute";
import { cancelFromOffice } from "@/lib/variations/signLinks";
import { SIGN_LINKS_OFF, signLinksOn } from "@/lib/variations/signLinkRules";

// Cancel a "Send to client to sign" link from the office: POST { reason } -> { ok }. The owner and the coordinator only.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardUnsignedDrafts();
  if ("denied" in g) return g.denied;
  if (!signLinksOn()) return draftReply({ error: SIGN_LINKS_OFF, off: true }, 503);
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await cancelFromOffice(g.user, (await params).id, read.b));
});
