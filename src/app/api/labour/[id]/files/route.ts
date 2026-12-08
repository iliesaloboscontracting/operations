import { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { UPLOAD_TOO_LARGE } from "@/lib/uploadLimits";
import { guardPeople, reply } from "@/lib/people/access";
import { addPersonFile } from "@/lib/people/store";

// POST /api/labour/:id/files { ticketId, dataUrl, originalName } -> the office adds a photo / PDF to one of the person's
// tickets - straight on (Ilies, 8 Dec 2026: "also let the office add photos"). 7 MB, PDF / JPEG / PNG / WebP.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const g = await guardPeople();
  if ("denied" in g) return g.denied;
  const r = await readJsonBody(req, UPLOAD_TOO_LARGE);
  if ("denied" in r) return r.denied;
  const out = await addPersonFile(g.user, (await params).id, r.b);
  return "error" in out ? reply({ error: out.error }, out.status) : reply(out);
});
