// What the "Send to client to sign" routes share (16 Dec 2026): the address a link is shared as, the client page's
// requests-a-minute limits (per address and per link), and the capped body.
import { hit } from "../myHours/rules";
import { draftReply } from "./draftRoute";
import { CLIENT_TOO_FAST, SIGN_LINK_LIMITS } from "./signLinkRules";

// VSL-007 (Ilies approved 16 Dec 2026): the address the client opens is ONLY the photos address (SITE_BASE_URL - the
// office's own address is behind Cloudflare Access, so a client couldn't open it). Never the request's host. Unset or not
// https = null, and making a link is refused ("Signing links aren't set up"). The one exception is a loopback http address
// (127.0.0.1 / localhost - a test copy on this machine), which no client could ever reach.
export function vsignBase(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.SITE_BASE_URL ?? "").trim().replace(/\/+$/, "");
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.username || u.password || u.search || u.hash) return null;
  const loopback = u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  if (u.protocol !== "https:" && !loopback) return null;
  return raw;
}
export const SIGN_LINKS_NOT_SET_UP = "Signing links aren't set up";
export const vsignUrl = (base: string, secret: string) => `${base}/site/vsign/${secret}`;

// In memory; a restart forgets it. Keyed by cf-connecting-ip and - only once a real link was found - by the link's id
// (VSL-001: a made-up secret never adds a key). Hard cap: past MAX_KEYS the oldest keys go first (a Map keeps insertion
// order), so a flood of addresses can't grow it without end.
const MAX_KEYS = 10_000;
const g = globalThis as unknown as { __vsignHits?: Map<string, { n: number; at: number }> };
const hits = (g.__vsignHits ??= new Map());
function count(key: string, limit: number, now = Date.now()) {
  if (hits.size >= MAX_KEYS && !hits.has(key)) {
    for (const [k, v] of hits) if (now - v.at >= 60_000) hits.delete(k);
    for (const k of hits.keys()) { if (hits.size < MAX_KEYS) break; hits.delete(k); }
  }
  return hit(hits, key, limit, 60_000, now);
}
export const vsignHitKeys = () => hits.size; // for the tests

// Per address - checked FIRST, before anything is read; over it = 429 straight away.
export function ipTooFast(kind: "read" | "write", ip: string | null) {
  const perIp = kind === "read" ? SIGN_LINK_LIMITS.ipReadsPerMinute : SIGN_LINK_LIMITS.ipWritesPerMinute;
  return count(`${kind}:I:${ip ?? "none"}`, perIp) ? null : draftReply({ error: CLIENT_TOO_FAST }, 429);
}
// Per link - called by clientPage / clientAct once the link's hash was found (true = too fast).
export function linkTooFast(kind: "read" | "write", requestId: string) {
  const perLink = kind === "read" ? SIGN_LINK_LIMITS.readsPerMinute : SIGN_LINK_LIMITS.writesPerMinute;
  return !count(`${kind}:L:${requestId}`, perLink);
}
