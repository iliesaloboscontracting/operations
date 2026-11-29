// The Estimating intake relay's plain rules and its one upstream call (28 Nov 2026). `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  ALERT_REASONS, MAX_BODY_BYTES, PER_DAY, PER_MINUTE, REFUSAL, accessAudMatches, capReason, journalThrottle, replyCode, safeReply, checkRecord, hasAccessHeader, isJsonType, loopbackBase, readCapped,
  relayConfig, sourceIp, sydneyDayStart, tokenMatches, upstreamRequest,
} from "./rules";
import { forwardRecord } from "./forward";

const TOKEN = "Zm9vYmFyLWxhcHRvcC10b2tlbi1mb3ItdGVzdHMtb25seS0wMTIz";
const SHA = createHash("sha256").update(TOKEN).digest("hex");
const SECRET = "s".repeat(40);
const AUD = "a".repeat(20) + "0123456789abcdef0123456789abcdef0123456789ab"; // 64 characters, like Cloudflare's AUD tag
const GOOD = { RELAY_LAPTOP_TOKEN_SHA256: SHA, ESTIMATING_INTAKE_SECRET: SECRET, RELAY_ACCESS_AUD: AUD };
const jwtWith = (claims: unknown) => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmF0dXJl`;
const JWT = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl";

const stream = (s: string | Uint8Array) => new Response(typeof s === "string" ? s : new Blob([s as BlobPart])).body;

test("off unless both settings are there, and INTAKE_RELAY=off wins", () => {
  assert.equal(relayConfig({}).on, false);
  assert.equal(relayConfig({ RELAY_LAPTOP_TOKEN_SHA256: SHA }).on, false);
  assert.equal(relayConfig({ ESTIMATING_INTAKE_SECRET: SECRET }).on, false);
  assert.equal(relayConfig({ ...GOOD, INTAKE_RELAY: "off" }).on, false);
  assert.equal(relayConfig({ ...GOOD, INTAKE_RELAY: " OFF " }).on, false);
  assert.equal(relayConfig({ ...GOOD, RELAY_LAPTOP_TOKEN_SHA256: SHA.slice(1) }).on, false, "63 hex");
  assert.equal(relayConfig({ ...GOOD, RELAY_LAPTOP_TOKEN_SHA256: "z".repeat(64) }).on, false, "not hex");
  assert.equal(relayConfig({ ...GOOD, ESTIMATING_INTAKE_SECRET: "x".repeat(31) }).on, false, "secret too short");
  assert.equal(relayConfig({ ...GOOD, RELAY_ACCESS_AUD: undefined }).on, false, "IR-002: no AUD tag = off");
  assert.equal(relayConfig({ ...GOOD, RELAY_ACCESS_AUD: "short" }).on, false, "AUD too short");
  assert.equal(relayConfig({ ...GOOD, RELAY_ACCESS_AUD: AUD + " x" }).on, false, "AUD with odd characters");
  const on = relayConfig(GOOD);
  assert.ok(on.on);
  assert.equal(on.on && on.upstreamUrl, "http://127.0.0.1:4310/api/tenders/intake");
  assert.ok(relayConfig({ ...GOOD, INTAKE_RELAY: "on" }).on);
});

test("Estimating's address must be loopback http - never anywhere else", () => {
  assert.equal(loopbackBase(undefined), "http://127.0.0.1:4310");
  assert.equal(loopbackBase("http://127.0.0.1:5555"), "http://127.0.0.1:5555");
  assert.equal(loopbackBase("http://localhost:4310/"), "http://localhost:4310");
  for (const bad of ["https://127.0.0.1:4310", "http://10.0.0.5:4310", "http://evil.example", "http://127.0.0.1.evil.example",
    "http://u:p@127.0.0.1:4310", "http://127.0.0.1:4310/other", "not a url"]) {
    assert.equal(loopbackBase(bad), null, bad);
    assert.equal(relayConfig({ ...GOOD, ESTIMATING_URL: bad }).on, false, bad);
  }
});

test("the laptop token: right one passes; wrong, missing, wrong-length refused", () => {
  assert.equal(tokenMatches(TOKEN, SHA), true);
  assert.equal(tokenMatches(TOKEN + "x", SHA), false);
  assert.equal(tokenMatches(TOKEN.slice(0, -1), SHA), false);
  assert.equal(tokenMatches("", SHA), false);
  assert.equal(tokenMatches(null, SHA), false);
  assert.equal(tokenMatches(undefined, SHA), false);
  assert.equal(tokenMatches("short", SHA), false);
  assert.equal(tokenMatches("a".repeat(600), SHA), false);
  assert.equal(tokenMatches(SHA, SHA), false, "the hash itself is not the token");
  assert.equal(tokenMatches(TOKEN, SHA.slice(2)), false, "a bad stored hash never matches");
});

test("the Cloudflare Access header must be there and JWT-shaped", () => {
  assert.equal(hasAccessHeader(JWT), true);
  for (const bad of [null, undefined, "", "abc", "a.b", "a.b.c.d", "a b.c.d", "x".repeat(20_000) + ".a.b"]) assert.equal(hasAccessHeader(bad as string), false, String(bad).slice(0, 20));
});

test("content type, body size, one JSON object", async () => {
  assert.ok(isJsonType("application/json"));
  assert.ok(isJsonType("Application/JSON; charset=utf-8"));
  for (const bad of [null, "", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data", "application/jsonx"]) assert.equal(isJsonType(bad), false, String(bad));
  const ok = await readCapped(stream('{"a":1}'), MAX_BODY_BYTES);
  assert.deepEqual(ok, { ok: true, text: '{"a":1}' });
  const exact = await readCapped(stream("x".repeat(MAX_BODY_BYTES)), MAX_BODY_BYTES);
  assert.equal(exact.ok, true, "exactly 16 KB is fine");
  const big = await readCapped(stream("x".repeat(MAX_BODY_BYTES + 1)), MAX_BODY_BYTES);
  assert.deepEqual(big, { ok: false, reason: "TOO_LARGE" });
  const notUtf8 = await readCapped(stream(new Uint8Array([0x7b, 0xff, 0x7d])), MAX_BODY_BYTES);
  assert.deepEqual(notUtf8, { ok: false, reason: "BAD_JSON" });
  assert.equal(checkRecord('{"messageId":"x"}'), null);
  assert.equal(checkRecord("[1,2]"), "NOT_OBJECT");
  assert.equal(checkRecord("null"), "NOT_OBJECT");
  assert.equal(checkRecord('"text"'), "NOT_OBJECT");
  assert.equal(checkRecord("12"), "NOT_OBJECT");
  assert.equal(checkRecord("{nope"), "BAD_JSON");
  assert.equal(checkRecord(""), "BAD_JSON");
});

test("caps: 20 a minute, 200 a Sydney day", () => {
  assert.equal(capReason({ lastMinute: 0, today: 0 }), null);
  assert.equal(capReason({ lastMinute: PER_MINUTE - 1, today: 50 }), null);
  assert.equal(capReason({ lastMinute: PER_MINUTE, today: 50 }), "MINUTE_CAP");
  assert.equal(capReason({ lastMinute: 0, today: PER_DAY - 1 }), null);
  assert.equal(capReason({ lastMinute: 0, today: PER_DAY }), "DAY_CAP");
  assert.equal(capReason({ lastMinute: PER_MINUTE, today: PER_DAY }), "DAY_CAP");
  assert.equal(REFUSAL.MINUTE_CAP.status, 429);
  assert.equal(REFUSAL.DAY_CAP.status, 429);
  // 10:30am Sydney on 28 Nov 2026 (AEDT, UTC+11) -> the day began at 13:00Z on the 27th.
  assert.equal(sydneyDayStart(new Date("2026-11-27T23:30:00Z")).toISOString(), "2026-11-27T13:00:00.000Z");
  // 9pm Sydney on 1 Jul 2026 (AEST, UTC+10)
  assert.equal(sydneyDayStart(new Date("2026-07-01T11:00:00Z")).toISOString(), "2026-06-30T14:00:00.000Z");
});

test("refusals never echo the request and have plain messages", () => {
  for (const [k, v] of Object.entries(REFUSAL)) {
    assert.ok(v.error.length > 0 && v.error.length < 80, k);
    assert.ok(v.status >= 400 && v.status <= 599, k);
  }
  assert.equal(REFUSAL.OFF.status, 503);
  assert.equal(REFUSAL.OFF.error, "Relay not switched on");
  assert.equal(REFUSAL.TOO_LARGE.status, 413);
  assert.equal(REFUSAL.UNREACHABLE.error, "Estimating didn't answer");
  assert.equal(sourceIp("203.0.113.7"), "203.0.113.7");
  assert.equal(sourceIp("2001:db8::1"), "2001:db8::1");
  assert.equal(sourceIp("<script>"), null);
  assert.equal(sourceIp(null), null);
});

test("upstream: only the one URL and only content-type + x-lobos-intake, body byte-identical", async () => {
  const cfg = relayConfig(GOOD);
  assert.ok(cfg.on);
  if (!cfg.on) return;
  const raw = '{"messageId":"<m@x>","subject":"Tender – café"}';
  const r = upstreamRequest(raw, cfg);
  assert.equal(r.url, "http://127.0.0.1:4310/api/tenders/intake");
  assert.deepEqual(Object.keys(r.headers).sort(), ["content-type", "x-lobos-intake"]);
  assert.equal(r.headers["x-lobos-intake"], SECRET);
  assert.equal(r.body, raw);

  const real = globalThis.fetch;
  const seen: { url: string; init: RequestInit }[] = [];
  let reply: () => Response = () => new Response('{"result":"added","tenderId":"t9","ok":true}', { status: 200, headers: { "content-type": "application/json" } });
  globalThis.fetch = (async (url: string | URL, init: RequestInit) => { seen.push({ url: String(url), init }); return reply(); }) as typeof fetch;
  try {
    const out = await forwardRecord(raw, cfg);
    assert.deepEqual(out, { ok: true, status: 200, json: { result: "added", tenderId: "t9" } }, "IR-004: 'ok' dropped");
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "http://127.0.0.1:4310/api/tenders/intake");
    assert.equal(seen[0].init.method, "POST");
    assert.equal(seen[0].init.redirect, "manual");
    assert.equal(seen[0].init.cache, undefined, "no cache mode - it would add cache-control / pragma headers");
    assert.deepEqual(Object.keys(seen[0].init.headers as Record<string, string>).sort(), ["content-type", "x-lobos-intake"]);
    assert.equal(seen[0].init.body, raw);

    reply = () => new Response('{"error":"The e-mail intake is for the scheduled check only."}', { status: 403 });
    const refused = await forwardRecord(raw, cfg);
    assert.ok(refused.ok && refused.status === 403, "Estimating's status comes back");
    reply = () => new Response("<html>oops</html>", { status: 500 });
    assert.deepEqual(await forwardRecord(raw, cfg), { ok: false, reason: "REPLY_SERVER_ERROR", code: null });
    reply = () => new Response("<html>oops</html>", { status: 200 });
    assert.deepEqual(await forwardRecord(raw, cfg), { ok: false, reason: "REPLY_NOT_JSON" });
    reply = () => new Response(JSON.stringify({ x: "y".repeat(70_000) }), { status: 200 });
    assert.deepEqual(await forwardRecord(raw, cfg), { ok: false, reason: "REPLY_TOO_LARGE" });
    globalThis.fetch = (async () => { throw new Error("ECONNREFUSED"); }) as typeof fetch;
    assert.deepEqual(await forwardRecord(raw, cfg), { ok: false, reason: "UNREACHABLE" });
  } finally {
    globalThis.fetch = real;
  }
});

test("IR-002: the Access JWT must come from the relay's own Access app (aud), not Operations office", () => {
  assert.equal(accessAudMatches(jwtWith({ aud: [AUD], common_name: "x.access" }), AUD), true);
  assert.equal(accessAudMatches(jwtWith({ aud: AUD }), AUD), true, "a string aud");
  assert.equal(accessAudMatches(jwtWith({ aud: ["other-app-aud-0000000000", AUD] }), AUD), true);
  assert.equal(accessAudMatches(jwtWith({ aud: ["operations-office-aud-000000"], email: "x@loboscontracting.com.au" }), AUD), false);
  assert.equal(accessAudMatches(jwtWith({ aud: AUD.slice(1) }), AUD), false);
  assert.equal(accessAudMatches(jwtWith({ aud: [AUD.toUpperCase()] }), AUD), false);
  assert.equal(accessAudMatches(jwtWith({}), AUD), false, "no aud");
  assert.equal(accessAudMatches(jwtWith([AUD]), AUD), false, "payload not an object");
  assert.equal(accessAudMatches(jwtWith({ aud: [[AUD]] }), AUD), false, "nested");
  assert.equal(accessAudMatches(JWT, AUD), false, "the old test JWT has no aud");
  assert.equal(accessAudMatches("a.!!!.c", AUD), false);
  assert.equal(accessAudMatches("a..c", AUD), false);
  assert.equal(REFUSAL.WRONG_ACCESS_APP.status, 401);
});

test("IR-003: journal lines 60 a minute then a summary; alerts only for a wrong token / wrong Access app", () => {
  const th = journalThrottle(60);
  let printed = 0, summaries = 0;
  for (let i = 0; i < 100; i++) { const r = th(1_000_000 + i); if (r.print) printed++; if (r.summary) summaries++; }
  assert.equal(printed, 60);
  assert.equal(summaries, 1, "one line when it starts dropping");
  const next = th(1_000_000 + 61_000);
  assert.ok(next.print && /40 more refusals/.test(next.summary ?? ""), "the next minute: prints again, with the count dropped");
  assert.deepEqual(Object.keys(ALERT_REASONS).sort(), ["BAD_TOKEN", "WRONG_ACCESS_APP"]);
  for (const t of Object.values(ALERT_REASONS)) assert.ok(!/$s?d/.test(t ?? ""), "no amount");
});

test("IR-004: Estimating's reply - allowlisted string keys only; a 5xx is a fixed 502 with its code only", async () => {
  assert.deepEqual(safeReply({ result: "review", reviewId: "abc123", tenderId: "t1", error: "e", code: "c", path: "/srv/x", nested: { a: 1 }, extra: "x" }),
    { result: "review", reviewId: "abc123", tenderId: "t1", error: "e", code: "c" });
  assert.deepEqual(safeReply({ result: 5, error: "x".repeat(301), code: ["a"] }), {});
  assert.deepEqual(safeReply([1]), {});
  assert.equal(replyCode({ code: "intake-key" }), "intake-key");
  assert.equal(replyCode({ code: "/srv/estimating/data oops" }), null);
  assert.equal(replyCode(null), null);
  const cfg = relayConfig(GOOD);
  if (!cfg.on) return assert.fail("config");
  const real = globalThis.fetch;
  let reply: () => Response = () => new Response("{}");
  globalThis.fetch = (async () => reply()) as typeof fetch;
  try {
    reply = () => new Response(JSON.stringify({ error: "ENOENT /srv/estimating/app/data/tenders.json", code: "server-error" }), { status: 500 });
    assert.deepEqual(await forwardRecord("{}", cfg), { ok: false, reason: "REPLY_SERVER_ERROR", code: "server-error" });
    reply = () => new Response("Bad gateway", { status: 503 });
    assert.deepEqual(await forwardRecord("{}", cfg), { ok: false, reason: "REPLY_SERVER_ERROR", code: null });
    assert.equal(REFUSAL.REPLY_SERVER_ERROR.status, 502);
    assert.equal(REFUSAL.REPLY_SERVER_ERROR.error, "Estimating didn't answer");
    reply = () => new Response(JSON.stringify({ error: "Bad record", code: "bad-record", detail: "/srv/x" }), { status: 400 });
    assert.deepEqual(await forwardRecord("{}", cfg), { ok: true, status: 400, json: { error: "Bad record", code: "bad-record" } });
    reply = () => new Response(JSON.stringify({ result: "review", reviewId: "r1", item: { subject: "secret" } }), { status: 200 });
    assert.deepEqual(await forwardRecord("{}", cfg), { ok: true, status: 200, json: { result: "review", reviewId: "r1" } });
    reply = () => new Response("[1]", { status: 200 });
    assert.deepEqual(await forwardRecord("{}", cfg), { ok: false, reason: "REPLY_NOT_JSON" });
    reply = () => new Response(null, { status: 302, headers: { location: "http://evil.example" } });
    assert.deepEqual(await forwardRecord("{}", cfg), { ok: false, reason: "REPLY_NOT_JSON" });
  } finally {
    globalThis.fetch = real;
  }
});
