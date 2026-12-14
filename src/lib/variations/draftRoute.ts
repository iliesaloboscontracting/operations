// What the draft routes (and the docket's Send) share (Ilies, 14 Dec 2026): a capped body, a requests-a-minute limit no person meets, and replies
// that pass the money guard and are never cached.
import { NextResponse } from "next/server";
import { readCapped } from "../dailyLog/voiceBody";
import { hit } from "../myHours/rules";
import { linkSafe } from "./rules";
import { DRAFT_LIMITS, DRAFT_TOO_BIG, DRAFT_TOO_FAST } from "./draftRules";

const NO_STORE = { "Cache-Control": "no-store" };
export const draftReply = (x: unknown, status = 200) =>
  linkSafe(x) ? NextResponse.json(x, { status, headers: NO_STORE }) : NextResponse.json({ error: "Something went wrong - call the office." }, { status: 500, headers: NO_STORE });
// A { draft } / { ok } reply, or a refusal with its own status (and whether it was changed elsewhere / already sent).
export function draftOutcome(out: object, status = 200) {
  if (!("error" in out)) return draftReply(out, status);
  const { status: refused, ...rest } = out as { error: string; status: number };
  return draftReply(rest, refused);
}

// In memory, per person (a second link doesn't double it); a restart forgets it.
const g = globalThis as unknown as { __variationDraftHits?: Map<string, { n: number; at: number }> };
const hits = (g.__variationDraftHits ??= new Map());
export function tooFast(kind: "change" | "read", personId: string | null): NextResponse | null {
  const max = kind === "change" ? DRAFT_LIMITS.changesPerMinute : DRAFT_LIMITS.readsPerMinute;
  return hit(hits, `${kind}:${personId}`, max) ? null : draftReply({ error: DRAFT_TOO_FAST }, 429);
}

// The body, never read past the cap. Unreadable or not an object = 400; too big = 413.
export const draftBody = (req: Request) => cappedBody(req, DRAFT_LIMITS.bodyBytes, DRAFT_TOO_BIG);
export async function cappedBody(req: Request, max: number, tooBig: string): Promise<{ b: Record<string, unknown> } | { denied: NextResponse }> {
  const big = () => ({ denied: draftReply({ error: tooBig }, 413) });
  if (Number(req.headers.get("content-length") ?? 0) > max) return big();
  const bytes = await readCapped(req.body, max);
  if (bytes === "TOO_BIG") return big();
  try {
    const b = JSON.parse(new TextDecoder().decode(bytes));
    if (b && typeof b === "object" && !Array.isArray(b)) return { b };
  } catch { /* below */ }
  return { denied: draftReply({ error: "That didn't come through - try again." }, 400) };
}

// Send from an old open page carries both signatures, which are never kept: what would be kept as a draft is held to a draft's
// own limit (VDR-011).
export function oldPageTooBig(b: Record<string, unknown>): NextResponse | null {
  const { customerSignature: _c, lobosSignature: _l, ...words } = b;
  return Buffer.byteLength(JSON.stringify(words)) > DRAFT_LIMITS.bodyBytes ? draftReply({ error: DRAFT_TOO_BIG }, 413) : null;
}
