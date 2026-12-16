import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { resolveVariationLink } from "@/lib/variations/store";
import { OFF_MESSAGE, variationsOn } from "@/lib/variations/rules";
import { cappedBody, draftOutcome, draftReply, tooFast } from "@/lib/variations/draftRoute";
import { sendFromLink } from "@/lib/variations/signLinks";
import { SIGN_LINKS_OFF, SIGN_LINK_LIMITS, signLinksOn } from "@/lib/variations/signLinkRules";
import { SIGN_LINKS_NOT_SET_UP, vsignBase, vsignUrl } from "@/lib/variations/signLinkRoute";

// "Send to client to sign" from a supervisor's (or hand-over) link (Ilies, 16 Dec 2026). POST { drafts: [{ id, version }],
// includePhotos, lobosPosition, lobosSignature } -> 201 { url, expiresAt, dockets, project }. Only drafts this link may
// finish, of one project; the supervisor signs for Lobos first. The address is shown once - only its hash is kept.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ token: string }> }) => {
  if (!variationsOn()) return draftReply({ error: OFF_MESSAGE, off: true }, 503);
  if (!signLinksOn()) return draftReply({ error: SIGN_LINKS_OFF, off: true }, 503);
  const base = vsignBase(); // VSL-007: no https photos address = no link (never this request's host)
  if (!base) return draftReply({ error: SIGN_LINKS_NOT_SET_UP }, 503);
  const link = await resolveVariationLink((await params).token);
  if (!link) return draftReply({ error: "This link isn't active. Ask the office for a new one." }, 404);
  const slow = tooFast("change", link.person.id);
  if (slow) return slow;
  const read = await cappedBody(req, SIGN_LINK_LIMITS.sendBodyBytes, "Too large - clear your signature and sign again.");
  if ("denied" in read) return read.denied;
  const out = await sendFromLink(link, read.b, req.headers.get("cf-connecting-ip"));
  if ("error" in out) return draftOutcome(out);
  return draftReply({ url: vsignUrl(base, out.secret), ...out.sent }, 201);
});
