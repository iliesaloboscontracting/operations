import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { isOp, mediaPost } from "@/lib/media/routes";
import { mediaResponse } from "@/lib/media/serve";
import { mediaRef } from "@/lib/media/rules";
import { officeGate } from "@/lib/variations/officeDraftRoute";
import { officeMayLook, officeMediaParty } from "@/lib/variations/officeDrafts";

// Photos on an office variation docket (16 Dec 2026) - the phone's large-upload path (lib/media/protocol.ts), area VARIATION,
// photos only (the object's first bytes are checked before READY), the same size caps, the office login's own day caps.
// POST start { jobId, draftId?, kind: PHOTO, mime, size, sha256? } | parts { mediaId } | complete { mediaId } -> { ref: "media:<id>" }
// GET  <media id>[?draft=<id>] -> the preview: an office upload, or a photo on an office draft.
export const POST = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ op: string }> }) => {
  const { op } = await params;
  if (!isOp(op)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const g = await officeGate("change");
  if ("denied" in g) return g.denied;
  return mediaPost(req, op, officeMediaParty(g.user));
});
export const GET = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ op: string }> }) => {
  const { op: id } = await params;
  const g = await officeGate("read");
  if ("denied" in g) return g.denied;
  if (!(await officeMayLook(id, new URL(req.url).searchParams.get("draft")))) return NextResponse.json({ error: "not found" }, { status: 404 });
  return mediaResponse(mediaRef(id), req);
});
