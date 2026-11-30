import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { resolveCollectorLink } from "@/lib/siteLinks";
import { mediaTypeOf, readPhoto } from "@/lib/toolPhotos";
import { photoFileOf } from "@/lib/yard/collect";
import { findCollection } from "@/lib/yard/collectStore";

// GET /api/site/:token/collections/:id/photo?which=ready|collected|delivered - on the allocated person's own link only
// (yard collections, 30 Nov 2026): the yard's Ready photo (what to take), and their own Collected / Delivered photos.
// Anyone else's link - or a job no longer allocated to them - 404. Never the supervisor's own request photo.
export const GET = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ token: string; id: string }> }) => {
  const params = await paramsP;
  const link = await resolveCollectorLink(params.token);
  if (!link) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const which = req.nextUrl.searchParams.get("which") ?? "ready";
  const r = await findCollection(params.id, link.person.id);
  const file = ["ready", "collected", "delivered"].includes(which) ? photoFileOf(r, which) : null;
  if (!r || !file) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const bytes = await readPhoto(file).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "The photo file is missing." }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": mediaTypeOf(file), "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
});
