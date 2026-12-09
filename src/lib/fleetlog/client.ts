// Fleetlog (truck GPS), READ ONLY - the constitution in code (CLAUDE.md "Fleetlog (truck GPS), READ ONLY", Ilies,
// 9 Dec 2026). Outbound connection #9. This file is the ONLY code that calls Fleetlog, and it can only:
//   1. send HTTP GET - any other method is refused here, before anything else happens (no URL built, no fetch);
//   2. reach https://api.fleetlog.com.au/v2/ and only the allow-listed paths (users, places, sensors, hooks /
//      subscriptions, token ... are refused in code); redirects are refused, 20 s timeout;
//   3. use the token from FLEETLOG_TOKEN (the server's .env) - unset, or FLEETLOG=off, means OFF: no call at all;
//   4. answer with a status + an error TYPE only - never a body, a header or the token (nothing here logs).
// The fetch is passed in, so tests run against a stand-in and never reach Fleetlog. No server imports.
// Changing any of this needs Ilies's explicit approval first, then a security review (constitution rule 6).

export const FLEETLOG_HOST = "api.fleetlog.com.au";
export const FLEETLOG_BASE = `https://${FLEETLOG_HOST}/v2/`;
export const TIMEOUT_MS = 20_000;
// FL-008: an answer over 5 MB is never parsed (a list page of 100 trips is a few tens of KB).
export const MAX_BODY_BYTES = 5 * 1024 * 1024;
export class FleetlogTooLarge extends Error {
  constructor() { super("Fleetlog answer over the size cap"); this.name = "FleetlogTooLarge"; }
}

// Rule 2's paths, exactly. A path is matched whole - no leading slash, no "..", no query, ids digits only.
// Note (9 Dec 2026): Fleetlog's docs list usage as `applications/usage`, which is NOT on rule 2's list - so usage is
// counted here (FleetlogRun.requests) and that path is never called. Adding it needs Ilies's approval (rule 6).
export const ALLOWED_PATHS: readonly RegExp[] = [
  /^vehicles$/,
  /^vehicles\/positions$/,
  /^vehicles\/\d{1,12}$/,
  /^vehicles\/\d{1,12}\/position$/,
  /^trips$/,
  /^trips\/\d{1,12}$/,
  /^trips\/\d{1,12}\/coordinates$/,
  /^usage$/,
];
// Query parameters the reads use (Fleetlog v2 docs). Anything else is refused - nothing can ride along in a query.
export const ALLOWED_QUERY = new Set(["limit", "offset", "order", "order_by", "vehicle_id", "from_datetime", "to_datetime", "finished", "exclusive_datetime"]);

export const pathAllowed = (path: string) => typeof path === "string" && ALLOWED_PATHS.some((re) => re.test(path));

// Thrown for a refusal that is a programming error (a write, a path or query off the list). Its message never holds
// the token or a URL with a query.
export class FleetlogRefused extends Error {
  constructor(why: string) {
    super(`Fleetlog refused in code: ${why}`);
    this.name = "FleetlogRefused";
  }
}

export type FleetlogSetup = { ok: true; token: string } | { ok: false; reason: "NOT_SET_UP" | "OFF" };
// OFF unless FLEETLOG_TOKEN is set; FLEETLOG=off is the kill switch. Nothing here calls out.
export function fleetlogSetup(env: Record<string, string | undefined> = process.env): FleetlogSetup {
  if ((env.FLEETLOG ?? "").trim().toLowerCase() === "off") return { ok: false, reason: "OFF" };
  const token = (env.FLEETLOG_TOKEN ?? "").trim();
  if (!token || /\s/.test(token)) return { ok: false, reason: "NOT_SET_UP" };
  return { ok: true, token };
}

// The exact address for an allowed read, or a FleetlogRefused. Re-checked after building: https, the one host, no
// credentials or port, the /v2/ prefix.
export function fleetlogUrl(path: string, query: Record<string, string | number | boolean | undefined> = {}): string {
  if (!pathAllowed(path)) throw new FleetlogRefused("path not on the allow-list");
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (!ALLOWED_QUERY.has(k)) throw new FleetlogRefused(`query parameter "${k}" not on the allow-list`);
    if (v === undefined) continue;
    q.set(k, String(v));
  }
  const qs = q.toString();
  const url = `${FLEETLOG_BASE}${path}${qs ? `?${qs}` : ""}`;
  const u = new URL(url);
  if (u.protocol !== "https:" || u.hostname !== FLEETLOG_HOST || u.port || u.username || u.password || u.pathname !== `/v2/${path}`)
    throw new FleetlogRefused("address check failed");
  return url;
}

export type FleetlogFetch = (
  url: string,
  init: { method: "GET"; headers: Record<string, string>; redirect: "error"; signal?: AbortSignal },
) => Promise<{ status: number; text: () => Promise<string> }>;

// Error TYPES only - what the panel and the run log show. Never a body, header or token.
export type FleetlogErrorType =
  | "OFF" | "NOT_SET_UP" | "BUDGET" | "TIMEOUT" | "NETWORK" | "UNAUTHORIZED" | "NOT_FOUND" | "RATE_LIMITED" | "BAD_REQUEST" | "SERVER" | "BAD_RESPONSE" | "HTTP_OTHER"
  | "TOO_LARGE" // FL-008: over MAX_BODY_BYTES - never parsed
  | "REFUSED"; // FL-008: a FleetlogRefused (a write / path / query off the list) during a pull
export type FleetlogResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; type: FleetlogErrorType };

export const errorTypeFor = (status: number): FleetlogErrorType =>
  status === 401 || status === 403 ? "UNAUTHORIZED"
  : status === 404 ? "NOT_FOUND"
  : status === 429 ? "RATE_LIMITED"
  : status === 400 ? "BAD_REQUEST"
  : status >= 500 ? "SERVER"
  : "HTTP_OTHER";

// The request budget: Fleetlog allows 5000 a month in all. Every attempt counts (a 429 too).
export type FleetlogBudget = { used: number; perRun: number; monthUsed: number; monthCap: number };
export const budgetLeft = (b: FleetlogBudget) => b.used < b.perRun && b.monthUsed + b.used < b.monthCap;

export type FleetlogDeps = { fetchImpl: FleetlogFetch; env?: Record<string, string | undefined>; budget: FleetlogBudget };

// The one request function. `method` is a string on purpose: the refusal is a run-time check, so no caller (or a cast)
// can get a write past it. GET is the only thing it will ever send.
export async function fleetlogRequest<T>(
  method: string,
  path: string,
  query: Record<string, string | number | boolean | undefined>,
  deps: FleetlogDeps,
): Promise<FleetlogResult<T>> {
  if (method !== "GET") throw new FleetlogRefused("only GET is allowed");
  const url = fleetlogUrl(path, query); // throws for a path / query off the list
  const s = fleetlogSetup(deps.env);
  if (!s.ok) return { ok: false, status: 0, type: s.reason };
  if (!budgetLeft(deps.budget)) return { ok: false, status: 0, type: "BUDGET" };
  deps.budget.used++;
  let res: Awaited<ReturnType<FleetlogFetch>>;
  try {
    res = await deps.fetchImpl(url, {
      method: "GET",
      headers: { Accept: "application/json", Authorization: `Bearer ${s.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    return { ok: false, status: 0, type: name === "TimeoutError" || name === "AbortError" ? "TIMEOUT" : "NETWORK" };
  }
  if (res.status < 200 || res.status >= 300) {
    await res.text().catch(() => ""); // read and dropped - never kept, logged or returned
    return { ok: false, status: res.status, type: errorTypeFor(res.status) };
  }
  let text = "";
  try {
    text = await res.text();
  } catch (e) {
    return { ok: false, status: res.status, type: e instanceof Error && e.name === "FleetlogTooLarge" ? "TOO_LARGE" : "BAD_RESPONSE" };
  }
  if (text.length > MAX_BODY_BYTES) return { ok: false, status: res.status, type: "TOO_LARGE" }; // FL-008: before JSON.parse
  try {
    return { ok: true, status: res.status, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: res.status, type: "BAD_RESPONSE" };
  }
}

export const fleetlogGet = <T>(path: string, query: Record<string, string | number | boolean | undefined>, deps: FleetlogDeps) =>
  fleetlogRequest<T>("GET", path, query, deps);

// Reads a body up to `cap` bytes; one byte more and it stops reading and throws FleetlogTooLarge (FL-008).
export async function readCapped(res: Response, cap = MAX_BODY_BYTES): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) { await reader.cancel().catch(() => {}); throw new FleetlogTooLarge(); }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { all.set(c, at); at += c.byteLength; }
  return new TextDecoder().decode(all);
}

// Real fetch, adapted (used only when FLEETLOG_TOKEN is set): no cache, redirects are an error, the body read with the
// 5 MB cap.
export const realFleetlogFetch: FleetlogFetch = async (url, init) => {
  const res = await fetch(url, { ...init, cache: "no-store", redirect: "error" });
  return { status: res.status, text: () => readCapped(res) };
};
