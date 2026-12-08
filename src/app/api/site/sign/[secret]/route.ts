import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { safe } from "@/lib/siteDocs/replies";
import { signIncident, signPage } from "@/lib/siteDocs/incidentSign";

// The person's phone (no login - the one-off secret is the key; only its hash is stored). GET -> { page } (the report,
// or just its state once signed / cancelled / run out). POST { name, agrees, statement?, ack, signature } -> 201
// { number }. Every reply passes the money guard and is never cached.
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ secret: string }> }) => {
  const out = await signPage((await paramsP).secret);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status, headers: { "Cache-Control": "no-store" } });
  return safe(out);
});

export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ secret: string }> }) => {
  const raw = await req.json().catch(() => ({}));
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = await signIncident((await paramsP).secret, body, req.headers.get("cf-connecting-ip"));
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status, headers: { "Cache-Control": "no-store" } });
  return safe(out, 201);
});
