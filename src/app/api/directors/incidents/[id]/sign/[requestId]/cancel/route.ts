import { NextRequest, NextResponse } from "next/server";
import { guardIncidents } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { isOwner } from "@/lib/owner";
import { cancelSignRequest } from "@/lib/siteDocs/incidentSign";

// POST -> { ok } - cancel an unsigned signing link (the OWNER only). Already signed / cancelled -> 409.
export const POST = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string; requestId: string }> }) => {
  const g = await guardIncidents();
  if ("denied" in g) return g.denied;
  if (!isOwner(g.user.email)) return NextResponse.json({ error: "Only the owner cancels signing links." }, { status: 403 });
  const { id, requestId } = await paramsP;
  const out = await cancelSignRequest(id, requestId);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  return NextResponse.json(out);
});
