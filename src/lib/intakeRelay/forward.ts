// The relay's one upstream call (28 Nov 2026): POST the record, unchanged, to Estimating's /api/tenders/intake on
// 127.0.0.1 with only content-type and x-lobos-intake (lib/estimatingClient.ts estimatingPostExact). Takes the raw
// text and the config - never the incoming request - so no cookie, x-lobos-user, cf-* or laptop header can go on.
// IR-004 (Ilies approved 28 Nov 2026): Estimating's 5xx comes back as a fixed 502 (its `code` logged, never its
// message); below 500 only result / tenderId / reviewId / error / code (strings, 300 characters) go back.
import { estimatingPostExact } from "../estimatingClient";
import { MAX_REPLY_BYTES, UPSTREAM_TIMEOUT_MS, replyCode, safeReply, upstreamRequest, type Reason } from "./rules";

export type Forwarded =
  | { ok: true; status: number; json: Record<string, string> }
  | { ok: false; reason: Extract<Reason, "UNREACHABLE" | "REPLY_NOT_JSON" | "REPLY_TOO_LARGE" | "REPLY_SERVER_ERROR">; code?: string | null };

export async function forwardRecord(raw: string, cfg: { secret: string; upstreamUrl: string }): Promise<Forwarded> {
  const r = upstreamRequest(raw, cfg);
  const res = await estimatingPostExact(r.url, r.headers, r.body, { timeoutMs: UPSTREAM_TIMEOUT_MS, maxReplyBytes: MAX_REPLY_BYTES });
  if (!res) return { ok: false, reason: "UNREACHABLE" };
  if (res.tooLarge || res.text === null) return { ok: false, reason: "REPLY_TOO_LARGE" };
  let json: unknown = null;
  try { json = JSON.parse(res.text); } catch { /* not JSON */ }
  if (res.status >= 500 && res.status <= 599) return { ok: false, reason: "REPLY_SERVER_ERROR", code: replyCode(json) };
  if (res.status < 200 || res.status > 499) return { ok: false, reason: "REPLY_NOT_JSON" };
  if (json === null || typeof json !== "object" || Array.isArray(json)) return { ok: false, reason: "REPLY_NOT_JSON" };
  return { ok: true, status: res.status, json: safeReply(json) };
}
