import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { siteDocsOn } from "@/lib/siteDocs/rules";
import { resolveSiteDocsLink, selfSign } from "@/lib/siteDocs/store";
import { dead, off, safe } from "@/lib/siteDocs/replies";

// POST { understood: true, signature } -> 201 { signed } - the SUPERVISOR link's own person signs a catch-up talk that's
// waiting for them (15 Dec 2026: a record for an earlier day, made in the last 7 days, on a project they were on in the
// last 30 days). Always as themselves (R:<their id>) - any other "who" in the body is refused. An added signature,
// never an edit. Shown to the office "Signed on their own phone (own link)".
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string; id: string }> }) => {
  if (!siteDocsOn()) return off();
  const { token, id } = await paramsP;
  const link = await resolveSiteDocsLink(token);
  if (!link) return dead();
  const read = await readJsonBody(req, "That's too big to send - clear the signature and sign again.");
  if ("denied" in read) return read.denied;
  const out = await selfSign(link, id, read.b);
  if ("error" in out) return safe({ error: out.error }, out.status);
  return safe(out, 201);
});
