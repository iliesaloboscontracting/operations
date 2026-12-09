import { NextRequest, NextResponse } from "next/server";
import { guardIncidentReaders } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { mediaResponse } from "@/lib/media/serve";
import { mediaRef } from "@/lib/media/rules";
import { incidentHasPhoto } from "@/lib/siteDocs/incidents";

// GET -> one of an incident report's photos (a no-store redirect to a 5-minute signed read) - only a photo that report
// cites, and only for the owner, DIRECTOR and COORDINATOR logins (guardIncidentReaders).
export const GET = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string; mediaId: string }> }) => {
  const g = await guardIncidentReaders();
  if ("denied" in g) return g.denied;
  const { id, mediaId } = await paramsP;
  if (!(await incidentHasPhoto(id, mediaId))) return NextResponse.json({ error: "not found" }, { status: 404 });
  const res = await mediaResponse(mediaRef(mediaId), req);
  res.headers.set("Cache-Control", "no-store"); // SD-004
  return res;
});