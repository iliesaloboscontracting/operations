import { NextRequest, NextResponse } from "next/server";
import { guardIncidentEditors, guardIncidentReaders } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { readJsonBody } from "@/lib/jsonBody";
import { UPLOAD_TOO_LARGE } from "@/lib/uploadLimits";
import { addIncidentFile, incidentFiles } from "@/lib/siteDocs/incidentFiles";

// The incident report PDF kept with the INC record (Ilies, 8 Dec 2026: "incident reports to also be stored on the
// system"). GET -> { files } (newest first; the first is the current report). POST { fileName, dataUrl } -> 201 { file }
// - a PDF, 7 MB at most; a newer one becomes current, the earlier ones are kept. GET: guardIncidentReaders; POST: guardIncidentEditors (owner, DIRECTOR, COORDINATOR).
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidentReaders();
  if ("denied" in g) return g.denied;
  return NextResponse.json({ files: await incidentFiles((await paramsP).id) }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidentEditors();
  if ("denied" in g) return g.denied;
  const body = await readJsonBody(req, UPLOAD_TOO_LARGE);
  if ("denied" in body) return body.denied;
  const out = await addIncidentFile((await paramsP).id, g.user, body.b);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out, { status: 201 });
});
