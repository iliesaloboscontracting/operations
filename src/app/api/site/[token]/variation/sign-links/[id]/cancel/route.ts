import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { resolveVariationLink } from "@/lib/variations/store";
import { OFF_MESSAGE, variationsOn } from "@/lib/variations/rules";
import { draftBody, draftOutcome, draftReply, tooFast } from "@/lib/variations/draftRoute";
import { cancelFromLink } from "@/lib/variations/signLinks";
import { SIGN_LINKS_OFF, signLinksOn } from "@/lib/variations/signLinkRules";

// Cancel a "Send to client to sign" link from the phone: POST { reason } -> { ok }. The sender, or a supervisor link that may
// finish a docket on it. The dockets still on it can be changed again.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ token: string; id: string }> }) => {
  if (!variationsOn()) return draftReply({ error: OFF_MESSAGE, off: true }, 503);
  if (!signLinksOn()) return draftReply({ error: SIGN_LINKS_OFF, off: true }, 503);
  const { token, id } = await params;
  const link = await resolveVariationLink(token);
  if (!link) return draftReply({ error: "This link isn't active. Ask the office for a new one." }, 404);
  const slow = tooFast("change", link.person.id);
  if (slow) return slow;
  const read = await draftBody(req);
  return "denied" in read ? read.denied : draftOutcome(await cancelFromLink(link, id, read.b));
});
