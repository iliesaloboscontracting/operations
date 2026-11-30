import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { guard } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { mediaTypeOf, readPhoto } from "@/lib/toolPhotos";
import { photoFileOf } from "@/lib/yard/collect";

// GET /api/requests/:id/photo - the photo sent with a site request (Manager+).
// ?which=ready (yard jobs, 4 Nov 2026): the yard's "ready for collection" photo.
// ?which=collected|delivered (yard collections, 30 Nov 2026): the collector's photos - the same guard.
export const GET = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const params = await paramsP;
  const denied = await guard("MANAGER");
  if (denied) return denied;
  const r = await prisma.siteRequest.findUnique({ where: { id: params.id }, select: { photoFile: true, readyPhotoFile: true, collectedPhotoFile: true, deliveredPhotoFile: true } });
  const file = photoFileOf(r, req.nextUrl.searchParams.get("which"));
  if (!file) return NextResponse.json({ error: "not found" }, { status: 404 });
  const bytes = await readPhoto(file).catch(() => null);
  if (!bytes) return NextResponse.json({ error: "The photo file is missing." }, { status: 404 });
  return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": mediaTypeOf(file), "Cache-Control": "private, max-age=86400" } });
});
