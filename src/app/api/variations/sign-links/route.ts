import { NextRequest } from "next/server";
import { guardUnsignedDrafts } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { cappedBody, draftOutcome, draftReply } from "@/lib/variations/draftRoute";
import { sendFromOffice } from "@/lib/variations/signLinks";
import { SIGN_LINKS_OFF, SIGN_LINK_LIMITS, signLinksOn } from "@/lib/variations/signLinkRules";
import { SIGN_LINKS_NOT_SET_UP, vsignBase, vsignUrl } from "@/lib/variations/signLinkRoute";

// "Send to client to sign" from the office (Ilies, 16 Dec 2026: "i want the ability to send to client from the office as
// well. myself and alex"; "myself or alex" sign for Lobos). The owner and the coordinator only (guardUnsignedDrafts) - every
// other login 403. POST { drafts: [{ id, version }], includePhotos, lobosPosition, lobosSignature } -> 201 { url, ... }.
// POST only (no list here - the drafts' links show on GET /api/variations/drafts).
export const POST = withErrorHandling(async (req: NextRequest) => {
  const g = await guardUnsignedDrafts();
  if ("denied" in g) return g.denied;
  if (!signLinksOn()) return draftReply({ error: SIGN_LINKS_OFF, off: true }, 503);
  const base = vsignBase(); // VSL-007: no https photos address = no link (never this request's host)
  if (!base) return draftReply({ error: SIGN_LINKS_NOT_SET_UP }, 503);
  const read = await cappedBody(req, SIGN_LINK_LIMITS.sendBodyBytes, "Too large - clear your signature and sign again.");
  if ("denied" in read) return read.denied;
  const out = await sendFromOffice(g.user, read.b, req.headers.get("cf-connecting-ip"));
  if ("error" in out) return draftOutcome(out);
  return draftReply({ url: vsignUrl(base, out.secret), ...out.sent }, 201);
});
