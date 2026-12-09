import { NextRequest, NextResponse } from "next/server";
import { guardIncidentReaders, guardIncidents } from "@/lib/auth";
import { withErrorHandling } from "@/lib/apiHandler";
import { isOwner } from "@/lib/owner";
import { createSignRequest, signRequests } from "@/lib/siteDocs/incidentSign";

// Signing links for an incident report (Ilies, 8 Dec 2026). GET -> { requests } (the owner, DIRECTOR and COORDINATOR logins).
// POST { name, role: PERSON | WITNESS } -> 201 { url, request } - the OWNER only; the address is shown once (only a
// hash of its secret is kept).
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidentReaders();
  if ("denied" in g) return g.denied;
  return NextResponse.json({ requests: await signRequests((await paramsP).id) }, { headers: { "Cache-Control": "no-store" } });
});

export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ id: string }> }) => {
  const g = await guardIncidents();
  if ("denied" in g) return g.denied;
  if (!isOwner(g.user.email)) return NextResponse.json({ error: "Only the owner makes signing links." }, { status: 403 });
  const raw = await req.json().catch(() => ({}));
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = await createSignRequest((await paramsP).id, g.user, body);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
  const base = (process.env.SITE_BASE_URL || req.nextUrl.origin).replace(/\/+$/, "");
  return NextResponse.json({ url: `${base}/site/sign/${out.secret}`, request: out.request }, { status: 201, headers: { "Cache-Control": "no-store" } });
});
