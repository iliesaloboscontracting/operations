import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { mediaResponse } from "@/lib/media/serve";
import { clientPhoto } from "@/lib/variations/signLinks";

// A docket photo on the client's page - only when the sender ticked "Include photos". The address holds a 10-minute
// ticket for that link, docket and photo (never the link's secret or a bare id); everything is checked again here.
export const GET = withErrorHandling(async (req: NextRequest, { params }: { params: Promise<{ ticket: string }> }) => {
  const name = await clientPhoto((await params).ticket);
  if (!name) return NextResponse.json({ error: "not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return mediaResponse(name, req);
});
