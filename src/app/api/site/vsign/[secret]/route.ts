import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { cappedBody, draftOutcome, draftReply } from "@/lib/variations/draftRoute";
import { clientAct, clientPage, isVSignSecret } from "@/lib/variations/signLinks";
import { LINK_NOT_VALID, SIGN_LINK_LIMITS } from "@/lib/variations/signLinkRules";
import { ipTooFast, linkTooFast } from "@/lib/variations/signLinkRoute";

// The client's page (Ilies, 16 Dec 2026: "they sign and the links closes"). No login - the one-off secret is the key and
// only its hash is stored. GET -> { page } (the dockets, or just the link's state once closed / cancelled / run out).
// POST { action: "SIGN", n, mark, name, position, ack, signature } -> 201 { signed: "V-0012" }, or
// { action: "DECLINE", n, mark, reason } -> { declined: true }. The link's shape is checked before anything is read; the
// body is capped at 400 KB; a cap per address (checked first - VSL-001), then 60 reads / 20 writes a minute a link
// (counted only for a link that exists). Every reply passes the money
// guard and is never cached. Everything the client types is untrusted data.
const ipOf = (req: NextRequest) => req.headers.get("cf-connecting-ip");

export const GET = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ secret: string }> }) => {
  const secret = (await params).secret;
  if (!isVSignSecret(secret)) return draftReply({ error: LINK_NOT_VALID }, 404);
  const slow = ipTooFast("read", ipOf(req)); // VSL-001: the address first, before anything is read
  if (slow) return slow;
  return draftOutcome(await clientPage(secret, new Date(), (id) => linkTooFast("read", id)));
});

export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ secret: string }> }) => {
  const secret = (await params).secret;
  if (!isVSignSecret(secret)) return draftReply({ error: LINK_NOT_VALID }, 404);
  const slow = ipTooFast("write", ipOf(req));
  if (slow) return slow;
  const read = await cappedBody(req, SIGN_LINK_LIMITS.signBodyBytes, "Too large - clear the signature and sign again.");
  if ("denied" in read) return read.denied;
  const out = await clientAct(secret, read.b, ipOf(req), new Date(), (id) => linkTooFast("write", id));
  return draftOutcome(out, "signed" in out ? 201 : 200);
});
