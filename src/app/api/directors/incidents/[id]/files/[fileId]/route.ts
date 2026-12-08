import { NextRequest } from "next/server";
import { guardIncidents } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { incidentFileBytes } from "@/lib/siteDocs/incidentFiles";
import { fileReply, notFound } from "@/lib/siteDocs/replies";

// GET -> the incident report PDF (inline, nosniff, no-store, CSP) - the owner and DIRECTOR logins only.
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string; fileId: string }> }) => {
  const g = await guardIncidents();
  if ("denied" in g) return g.denied;
  const { id, fileId } = await paramsP;
  const f = await incidentFileBytes(id, fileId);
  return f ? fileReply(f.bytes, "application/pdf", f.fileName) : notFound();
});
