import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { resolveCollectorLink } from "@/lib/siteLinks";
import { linkSafe } from "@/lib/yard/collect";
import { collectionsFor } from "@/lib/yard/collectStore";

// GET /api/site/:token/collections - "Collections for you" (yard collections, Ilies 30 Nov 2026): the yard jobs the
// owner allocated to this link's person - at the yard, on the way, or delivered in the last 2 days. A supervisor's or a
// DRIVER link only (HANDOVER, OFFICE and POSTER links 404). Never a price: the reply goes through the money guard.
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ token: string }> }) => {
  const link = await resolveCollectorLink((await paramsP).token);
  if (!link) return NextResponse.json({ error: "This link isn't active. Ask the office for a new one." }, { status: 404 });
  const body = { collections: await collectionsFor(link.person.id) };
  return linkSafe(body) ? NextResponse.json(body) : NextResponse.json({ error: "Something went wrong - call the office." }, { status: 500 });
});
