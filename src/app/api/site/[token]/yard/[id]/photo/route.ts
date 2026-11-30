import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { resolveLink } from "@/lib/siteLinks";
import { mediaTypeOf, readPhoto } from "@/lib/toolPhotos";
import { isYardLink } from "@/lib/yard/rules";
import { findListedYardJob } from "@/lib/yard/store";
import { photoFileOf } from "@/lib/yard/collect";

// GET /api/site/:token/yard/:id/photo?which=request|ready|collected|delivered - a yard job's photos, on the
// yard's shared link only: the supervisor's own photo (what they need) and the yard's
// "ready" photo (and, 30 Nov 2026, the collector's Collected / Delivered photos). YD-006 (Ilies approved 4 Nov 2026): only jobs on the yard's list now - with
// the yard, ready, or collected in the last 7 days; a pulled-back one is 404.
export const GET = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string; id: string }> }) => {
  const params = await paramsP;
  const link = await resolveLink(params.token);
  if (!link || !isYardLink(link)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const r = await findListedYardJob(params.id);
  const file = photoFileOf(r, req.nextUrl.searchParams.get("which"));
  if (!r || !file) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const bytes = await readPhoto(file).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "The photo file is missing." }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": mediaTypeOf(file), "Cache-Control": "private, max-age=86400" } });
});
