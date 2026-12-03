import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { siteDocsOn } from "@/lib/siteDocs/rules";
import { checkSubbieOnLink, resolveSiteDocsLink } from "@/lib/siteDocs/store";
import { dead, off, safe } from "@/lib/siteDocs/replies";

// POST { subcontractor: { name, company, trade? }, recordId? | jobId + fileId? } -> 200 { ok, subcontractor } - checks a
// person added by name BEFORE they read and sign (3 Dec 2026): the same rules as the sign-on (not this link's person,
// not a Lobos company, not Lobos staff, not already signed, the day's 60 a link). 400 / 409 / 429 with the reason.
// Nothing is signed here; a staff / Lobos refusal is counted toward the 60 (SS-004). Send re-checks everything.
export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string }> }) => {
  if (!siteDocsOn()) return off();
  const link = await resolveSiteDocsLink((await paramsP).token);
  if (!link) return dead();
  const read = await readJsonBody(req, "That's too big to send.");
  if ("denied" in read) return read.denied;
  const out = await checkSubbieOnLink(link, read.b);
  if ("error" in out) return safe({ error: out.error }, out.status);
  return safe(out, 200);
});
