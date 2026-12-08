import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/apiHandler";
import { safe } from "@/lib/siteDocs/replies";
import { isSecret, signIncident, signPage } from "@/lib/siteDocs/incidentSign";

// IS-004: the link's shape is checked before anything is read, and the body is capped (a 200 KB signature + 2000
// characters fits well inside it).
const MAX_BODY = 400 * 1024;
// Reads at most max bytes of the body (stops reading past it) -> the text, or null when it's bigger.
async function readCapped(req: NextRequest, max: number): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (done || !value) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => undefined); return null; }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}
const NOT_VALID = { error: "This signing link isn't valid. Ask the office for a new one." };

// The person's phone (no login - the one-off secret is the key; only its hash is stored). GET -> { page } (the report,
// or just its state once signed / cancelled / run out). POST { name, agrees, statement?, ack, signature } -> 201
// { number }. Every reply passes the money guard and is never cached.
export const GET = withErrorHandling(async (_req: NextRequest, { params: paramsP }: { params: Promise<{ secret: string }> }) => {
  const out = await signPage((await paramsP).secret);
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status, headers: { "Cache-Control": "no-store" } });
  return safe(out);
});

export const POST = withErrorHandling(async (req: NextRequest, { params: paramsP }: { params: Promise<{ secret: string }> }) => {
  const secret = (await paramsP).secret;
  if (!isSecret(secret)) return NextResponse.json(NOT_VALID, { status: 404, headers: { "Cache-Control": "no-store" } });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return NextResponse.json({ error: "Too large - clear the signature and sign again." }, { status: 413 });
  const text = await readCapped(req, MAX_BODY);
  if (text === null) return NextResponse.json({ error: "Too large - clear the signature and sign again." }, { status: 413 });
  let raw: unknown = {};
  try { raw = JSON.parse(text); } catch { raw = {}; }
  const body = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const out = await signIncident(secret, body, req.headers.get("cf-connecting-ip"));
  if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status, headers: { "Cache-Control": "no-store" } });
  return safe(out, 201);
});
