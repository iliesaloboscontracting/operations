// The Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1"; Estimating finding TREG-03). The
// weekday e-mail check on Ilies's laptop POSTs one short tender record at a time to
// https://ops.lobostools.com.mx/api/relay/estimating-intake. Cloudflare Access lets only the laptop's service token
// through on that one path (docs/relay/ESTIMATING-INTAKE-RELAY.md); this route then checks the laptop's own token and
// passes the body, unchanged, to Lobos Estimating's POST /api/tenders/intake on 127.0.0.1 with the intake key.
//
// Plain rules only (no database, no network) so `npm test` covers them. The route is
// src/app/api/relay/estimating-intake/route.ts; the counts and the log are in ./store.ts; the upstream call in ./forward.ts.
import { createHash, timingSafeEqual } from "node:crypto";
import { fromSydneyLocal } from "../shiftTimes";

export const MAX_BODY_BYTES = 16 * 1024; // one record is well under 2 KB
export const MAX_REPLY_BYTES = 64 * 1024;
export const PER_MINUTE = 20;
export const PER_DAY = 200; // forwarded records a Sydney day
export const REFUSED_LOG_PER_DAY = 500; // refused-call rows a Sydney day; past that the journal only
export const UPSTREAM_PATH = "/api/tenders/intake";
export const UPSTREAM_TIMEOUT_MS = 15_000;
export const DEFAULT_ESTIMATING = "http://127.0.0.1:4310";

// The fixed reasons written to IntakeRelayCall.reason and the journal - never anything from the request.
export type Reason =
  | "OFF" | "NO_ACCESS_HEADER" | "WRONG_ACCESS_APP" | "BAD_TOKEN" | "NOT_JSON_TYPE" | "TOO_LARGE" | "BAD_JSON" | "NOT_OBJECT"
  | "MINUTE_CAP" | "DAY_CAP" | "CLIENT_GONE" | "UNREACHABLE" | "REPLY_NOT_JSON" | "REPLY_TOO_LARGE" | "REPLY_SERVER_ERROR";

// What the laptop is told for each refusal: a status and a short plain message. Never echoes input.
export const REFUSAL: Record<Reason, { status: number; error: string }> = {
  OFF: { status: 503, error: "Relay not switched on" },
  NO_ACCESS_HEADER: { status: 401, error: "Not through Cloudflare Access" },
  WRONG_ACCESS_APP: { status: 401, error: "Not through the relay's Cloudflare Access app" }, // IR-002
  BAD_TOKEN: { status: 401, error: "Not allowed" },
  // IR-008: the laptop hung up while waiting its turn - nothing sent upstream. 499 is logged only; nobody receives it.
  CLIENT_GONE: { status: 499, error: "Gone" },
  REPLY_SERVER_ERROR: { status: 502, error: "Estimating didn't answer" }, // IR-004: Estimating's 5xx
  NOT_JSON_TYPE: { status: 415, error: "Send application/json" },
  TOO_LARGE: { status: 413, error: "Too large (16 KB per record)" },
  BAD_JSON: { status: 400, error: "Not valid JSON" },
  NOT_OBJECT: { status: 400, error: "Send one record (a JSON object)" },
  MINUTE_CAP: { status: 429, error: "Too many records this minute - try again in a minute" },
  DAY_CAP: { status: 429, error: "Too many records today - try again tomorrow" },
  UNREACHABLE: { status: 502, error: "Estimating didn't answer" },
  REPLY_NOT_JSON: { status: 502, error: "Estimating didn't answer" },
  REPLY_TOO_LARGE: { status: 502, error: "Estimating didn't answer" },
};

export type RelayConfig =
  | { on: true; tokenSha256: string; secret: string; upstreamUrl: string; accessAud: string }
  | { on: false; why: string };

const HEX64 = /^[0-9a-f]{64}$/;
// IR-002: the relay Access application's AUD tag (Cloudflare shows it as 64 hex; not a secret). Plain characters only.
const AUD = /^[A-Za-z0-9_-]{16,128}$/;

// Estimating's own address: loopback http only (it binds 127.0.0.1). Anything else = the relay stays off, so a mistyped
// ESTIMATING_URL can never send the intake key off this machine.
export function loopbackBase(raw: string | undefined): string | null {
  const v = (raw ?? "").trim() || DEFAULT_ESTIMATING;
  let u: URL;
  try { u = new URL(v); } catch { return null; }
  if (u.protocol !== "http:") return null;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) return null;
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return null;
  return `http://${u.host}`;
}

// On only when INTAKE_RELAY isn't "off" AND the laptop token's sha256 (64 hex), the intake key (32+ chars) and the
// relay Access app's AUD tag (IR-002) are set.
export function relayConfig(env: Record<string, string | undefined>): RelayConfig {
  if ((env.INTAKE_RELAY ?? "").trim().toLowerCase() === "off") return { on: false, why: "INTAKE_RELAY=off" };
  const tokenSha256 = (env.RELAY_LAPTOP_TOKEN_SHA256 ?? "").trim().toLowerCase();
  if (!HEX64.test(tokenSha256)) return { on: false, why: "RELAY_LAPTOP_TOKEN_SHA256 not set (64 hex)" };
  const secret = (env.ESTIMATING_INTAKE_SECRET ?? "").trim();
  if (secret.length < 32 || /[\r\n]/.test(secret)) return { on: false, why: "ESTIMATING_INTAKE_SECRET not set (32+ characters)" };
  const accessAud = (env.RELAY_ACCESS_AUD ?? "").trim();
  if (!AUD.test(accessAud)) return { on: false, why: "RELAY_ACCESS_AUD not set (the relay Access app's AUD tag)" };
  const base = loopbackBase(env.ESTIMATING_URL);
  if (!base) return { on: false, why: "ESTIMATING_URL is not a loopback http address" };
  return { on: true, tokenSha256, secret, upstreamUrl: base + UPSTREAM_PATH, accessAud };
}

// Cloudflare Access adds cf-access-jwt-assertion to every request it lets through. We check it is there and shaped
// like a JWT but do NOT verify its signature (that would need Cloudflare's key endpoint - a new outbound host).
// Accepted limitation: the app binds 127.0.0.1 behind the tunnel, so only cloudflared can reach it, and the laptop
// token below is still needed.
export function hasAccessHeader(value: string | null | undefined): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > 16_384) return false;
  return /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

// IR-002: which Access application let the request in. The JWT's payload (base64url, middle part) is decoded - NOT
// signature-checked (same limitation as above) - and its `aud` (a string or a list) must include the relay app's AUD
// tag, so a token issued by "Operations office" (a staff browser's) never counts. aud only: the service-token claim
// shape (common_name, no email) is not required - verify it on a real request first if it is ever added.
export function accessAudMatches(value: string, aud: string): boolean {
  const part = value.split(".")[1];
  if (!part || part.length > 12_000) return false;
  let claims: unknown;
  try { claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")); } catch { return false; }
  if (!claims || typeof claims !== "object" || Array.isArray(claims)) return false;
  const a = (claims as { aud?: unknown }).aud;
  if (typeof a === "string") return a === aud;
  return Array.isArray(a) && a.some((x) => x === aud);
}

// IR-003: refusal journal lines - at most `perMinute` a minute, then one summary line. In memory (journal only).
export function journalThrottle(perMinute = 60) {
  let windowStart = 0, lines = 0, dropped = 0;
  return (now: number): { print: boolean; summary: string | null } => {
    let summary: string | null = null;
    if (now - windowStart >= 60_000) {
      if (dropped > 0) summary = `[intake-relay] ${dropped} more refusals in the last minute not logged line by line`;
      windowStart = now; lines = 0; dropped = 0;
    }
    if (lines < perMinute) { lines++; return { print: true, summary }; }
    if (dropped === 0) summary = "[intake-relay] over 60 refusals this minute - the rest are counted, not logged line by line";
    dropped++;
    return { print: false, summary };
  };
}

// IR-003: the refusals that alert the owner's phone - the first of each Sydney day only, no amounts, no detail.
export const ALERT_REASONS: Partial<Record<Reason, string>> = {
  BAD_TOKEN: "Intake relay refused a call with a wrong laptop token",
  WRONG_ACCESS_APP: "Intake relay refused a call from the wrong Cloudflare app",
};

// IR-004: what of Estimating's reply (below 500) goes back to the laptop: these keys, string values, 300 characters
// each - everything else is dropped.
export const REPLY_KEYS = ["result", "tenderId", "reviewId", "error", "code"] as const;
export function safeReply(json: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!json || typeof json !== "object" || Array.isArray(json)) return out;
  for (const k of REPLY_KEYS) {
    const v = (json as Record<string, unknown>)[k];
    if (typeof v === "string" && v.length <= 300) out[k] = v;
  }
  return out;
}
// Estimating's `code` on a 5xx, for the log only (plain characters, 40 max) - never its message.
export function replyCode(json: unknown): string | null {
  const c = json && typeof json === "object" && !Array.isArray(json) ? (json as { code?: unknown }).code : null;
  return typeof c === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(c) ? c : null;
}

// The laptop's own token (x-lobos-laptop). Only its sha256 is on the server; compared in constant time.
export function tokenMatches(presented: string | null | undefined, expectedSha256: string): boolean {
  if (typeof presented !== "string" || presented.length < 16 || presented.length > 512) return false;
  if (!HEX64.test(expectedSha256)) return false;
  const got = createHash("sha256").update(presented, "utf8").digest();
  const want = Buffer.from(expectedSha256, "hex");
  if (got.length !== want.length) return false;
  return timingSafeEqual(got, want);
}

export function isJsonType(contentType: string | null | undefined): boolean {
  return (contentType ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

// Reads a body stream as UTF-8 text, stopping as soon as it passes `max` bytes (the rest is never read).
export async function readCapped(
  body: ReadableStream<Uint8Array> | null, max: number,
): Promise<{ ok: true; text: string } | { ok: false; reason: "TOO_LARGE" | "BAD_JSON" }> {
  if (!body) return { ok: true, text: "" };
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        reader.cancel().catch(() => {});
        return { ok: false, reason: "TOO_LARGE" };
      }
      parts.push(value);
    }
  } catch {
    return { ok: false, reason: "BAD_JSON" };
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  try {
    return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(all) };
  } catch {
    return { ok: false, reason: "BAD_JSON" };
  }
}

// One record = one plain JSON object (not an array, not null, not a string). Estimating checks the fields.
export function checkRecord(text: string): null | "BAD_JSON" | "NOT_OBJECT" {
  let v: unknown;
  try { v = JSON.parse(text); } catch { return "BAD_JSON"; }
  if (v === null || typeof v !== "object" || Array.isArray(v)) return "NOT_OBJECT";
  return null;
}

export function capReason(counts: { lastMinute: number; today: number }): null | "MINUTE_CAP" | "DAY_CAP" {
  if (counts.today >= PER_DAY) return "DAY_CAP";
  if (counts.lastMinute >= PER_MINUTE) return "MINUTE_CAP";
  return null;
}

// The moment the Sydney day of `now` began.
export function sydneyDayStart(now: Date): Date {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(now);
  return fromSydneyLocal(`${day}T00:00`) ?? new Date(`${day}T00:00:00.000Z`);
}

// cf-connecting-ip as Cloudflare gives it; anything not shaped like an IP is dropped.
export function sourceIp(value: string | null | undefined): string | null {
  const v = (value ?? "").trim();
  return /^[0-9A-Fa-f:.]{2,45}$/.test(v) ? v : null;
}

// The ONLY request that goes upstream: the one URL, two headers, the body as received. Built from the config and the
// raw text alone - the incoming request's headers are never passed in, so nothing of theirs can reach Estimating.
export function upstreamRequest(raw: string, cfg: { secret: string; upstreamUrl: string }) {
  return {
    url: cfg.upstreamUrl,
    headers: { "content-type": "application/json", "x-lobos-intake": cfg.secret } as Record<string, string>,
    body: raw,
  };
}
