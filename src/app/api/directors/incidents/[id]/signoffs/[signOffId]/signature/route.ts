import { NextRequest, NextResponse } from "next/server";
import { guardIncidentReaders } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { signOffSignature } from "@/lib/siteDocs/incidentSign";
import { pngReply } from "@/lib/siteDocs/replies";

// GET -> a person's / witness's signature on an incident report (PNG) - the owner, DIRECTOR and COORDINATOR logins only (guardIncidentReaders).
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string; signOffId: string }> }) => {
  const g = await guardIncidentReaders();
  if ("denied" in g) return g.denied;
  const { id, signOffId } = await paramsP;
  const png = await signOffSignature(id, signOffId);
  if (!png) return NextResponse.json({ error: "not found" }, { status: 404 });
  return pngReply(png);
});
