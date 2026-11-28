// The relay's one upstream call (28 Nov 2026): POST the record, unchanged, to Estimating's /api/tenders/intake on
// 127.0.0.1 with only content-type and x-lobos-intake (lib/estimatingClient.ts estimatingPostExact). Takes the raw
// text and the config - never the incoming request - so no cookie, x-lobos-user, cf-* or laptop header can go on.
import { estimatingPostExact } from "../estimatingClient";
import { MAX_REPLY_BYTES, UPSTREAM_TIMEOUT_MS, upstreamRequest, type Reason } from "./rules";

export type Forwarded =
  | { ok: true; status: number; json: Record<string, unknown> | unknown[] }
  | { ok: false; reason: Extract<Reason, "UNREACHABLE" | "REPLY_NOT_JSON" | "REPLY_TOO_LARGE"> };

export async function forwardRecord(raw: string, cfg: { secret: string; upstreamUrl: string }): Promise<Forwarded> {
  const r = upstreamRequest(raw, cfg);
  const res = await estimatingPostExact(r.url, r.headers, r.body, { timeoutMs: UPSTREAM_TIMEOUT_MS, maxReplyBytes: MAX_REPLY_BYTES });
  if (!res) return { ok: false, reason: "UNREACHABLE" };
  if (res.tooLarge || res.text === null) return { ok: false, reason: "REPLY_TOO_LARGE" };
  if (res.status < 200 || res.status > 599) return { ok: false, reason: "REPLY_NOT_JSON" };
  let json: unknown;
  try { json = JSON.parse(res.text); } catch { return { ok: false, reason: "REPLY_NOT_JSON" }; }
  if (json === null || typeof json !== "object") return { ok: false, reason: "REPLY_NOT_JSON" };
  return { ok: true, status: res.status, json: json as Record<string, unknown> };
}
