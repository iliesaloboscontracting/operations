// The Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1"; Estimating finding TREG-03):
// POST /api/relay/estimating-intake, no session, Cloudflare Access header + the laptop's token, forwarded unchanged to
// Estimating's /api/tenders/intake with only content-type + x-lobos-intake.
//
// Part A runs on the shared test server (no relay settings): off by default, the middleware opens only that one path
// for POST. Part B starts a SECOND `next start` of the same build on another loopback port with throwaway relay
// settings and ESTIMATING_URL pointed at a fake Estimating on 127.0.0.1 (this check's own http server, which records
// what arrives). The outbound guard is on for both; nothing leaves this machine. Prints no token, secret or body.
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { startServer, stopServer } from "../lib/server.mjs";
import { portInUse } from "../lib/util.mjs";

const API = "/api/relay/estimating-intake";
// Headers the HTTP client itself adds to any request (not chosen by the relay).
const TRANSPORT = new Set(["host", "content-length", "connection", "user-agent", "accept", "accept-encoding", "accept-language", "sec-fetch-mode", "transfer-encoding"]);

export default {
  id: "intake-relay", title: "Estimating intake relay: off by default, Access header + laptop token, one path, only two headers upstream",
  writes: true, timeoutMs: 240_000,
  applies: (c) => c.hasPath("src/app/api/relay/estimating-intake/route.ts") || "needs the intake relay",
  async run(t, c) {
    const marker = `relay-check-${randomBytes(6).toString("hex")}`;
    const record = (extra = {}) => JSON.stringify({ messageId: `<${marker}@test>`, mailbox: "test", folder: "inbox", kind: "unclear", subject: `Test ${marker} – café`, why: "release check", ...extra });
    const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJyZWxlYXNlLWNoZWNrIn0.c2lnbmF0dXJl";
    const token = randomBytes(32).toString("base64url");
    const secret = randomBytes(36).toString("base64url");
    const send = (base, { headers = {}, body = record(), method = "POST" } = {}) =>
      fetch(base + API, { method, headers, body: method === "GET" ? undefined : body, redirect: "manual" });
    const goodHeaders = (h = {}) => ({ "content-type": "application/json", "cf-access-jwt-assertion": jwt, "x-lobos-laptop": token, "cf-connecting-ip": "203.0.113.9", ...h });
    const started = new Date();

    // ---------- Part A: the shared test server, relay settings absent ----------
    const off = await send(c.base, { headers: goodHeaders() });
    t.status(off, 503, "off by default (no RELAY_LAPTOP_TOKEN_SHA256 / ESTIMATING_INTAKE_SECRET): 503");
    t.ok((await off.json().catch(() => ({}))).error === "Relay not switched on", "the off message says so");
    t.ok((await c.db.intakeRelayCall.count({ where: { outcome: { in: ["FORWARDED", "UPSTREAM_ERROR"] } } })) === 0, "off: nothing went upstream");
    t.status(await send(c.base, { method: "GET" }), 401, "GET with no login: still behind the sign-in (middleware opens POST only)");
    t.status(await c.get(API, "MANAGER"), 405, "GET signed in: 405 (POST only)");
    t.status(await c.put(API, "MANAGER", {}), 405, "PUT signed in: 405");
    t.status(await c.del(API, "MANAGER"), 405, "DELETE signed in: 405");
    for (const other of ["/api/relay/other", `${API}/x`, "/api/relay", `${API}x`, "/api/tenders/intake"]) {
      t.status(await fetch(c.base + other, { method: "POST", headers: goodHeaders(), body: record(), redirect: "manual" }), 401, `${other}: no other path opened (401 without a login)`);
    }
    t.status(await send(c.base, { headers: goodHeaders({ origin: "https://evil.example" }) }), 403, "a browser Origin from another site: 403 (SEC-008 runs first)");

    // ---------- Part B: a second server with the relay on, a fake Estimating ----------
    const seen = [];
    let mode = "ok";
    const fake = createServer((req, res) => {
      const chunks = [];
      req.on("data", (d) => chunks.push(d));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, headers: { ...req.headers }, body: Buffer.concat(chunks) });
        if (mode === "hangup") { req.socket.destroy(); return; }
        if (mode === "html") { res.writeHead(500, { "content-type": "text/html" }); res.end("<html>nope</html>"); return; }
        if (mode === "huge") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ x: "y".repeat(70_000) })); return; }
        if (mode === "refuse") { res.writeHead(403, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "The e-mail intake is for the scheduled check only.", code: "intake-key" })); return; }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, action: "check-list", fake: true }));
      });
    });
    await new Promise((r) => fake.listen(0, "127.0.0.1", r));
    const fakePort = fake.address().port;
    let port = c.port + 21;
    while (await portInUse(port)) port++;
    const relayLog = path.join(path.dirname(c.p.serverLog), "server-relay.log");
    const env = {
      ...c.childEnv, INTAKE_RELAY: "on",
      RELAY_LAPTOP_TOKEN_SHA256: createHash("sha256").update(token).digest("hex"),
      ESTIMATING_INTAKE_SECRET: secret, ESTIMATING_URL: `http://127.0.0.1:${fakePort}`,
    };
    const srv = await startServer({ ...c.p, serverLog: relayLog }, env, port);
    try {
      if (srv.error) { t.block(`second server: ${srv.error}`); return; }
      const R = srv.base;
      const before = seen.length;

      // Refusals before anything goes upstream
      const noAccess = await send(R, { headers: Object.fromEntries(Object.entries(goodHeaders()).filter(([k]) => k !== "cf-access-jwt-assertion")) });
      t.status(noAccess, 401, "no Cloudflare Access header (absent): 401");
      t.status(await send(R, { headers: goodHeaders({ "cf-access-jwt-assertion": "not-a-jwt" }) }), 401, "a non-JWT Access header: 401");
      t.status(await send(R, { headers: goodHeaders({ "x-lobos-laptop": token.slice(0, -1) + (token.endsWith("A") ? "B" : "A") }) }), 401, "a wrong laptop token: 401");
      t.status(await send(R, { headers: goodHeaders({ "x-lobos-laptop": token + "x" }) }), 401, "a wrong-length laptop token: 401");
      t.status(await send(R, { headers: Object.fromEntries(Object.entries(goodHeaders()).filter(([k]) => k !== "x-lobos-laptop")) }), 401, "no laptop token: 401");
      t.status(await send(R, { headers: goodHeaders({ "x-lobos-laptop": env.RELAY_LAPTOP_TOKEN_SHA256 }) }), 401, "the hash itself is not the token: 401");
      t.status(await send(R, { headers: goodHeaders({ "content-type": "text/plain" }) }), 415, "not application/json: 415");
      t.status(await send(R, { headers: goodHeaders(), body: record({ why: "x".repeat(17_000) }) }), 413, "over 16 KB: 413");
      t.status(await send(R, { headers: goodHeaders(), body: "[1,2,3]" }), 400, "a JSON array: 400");
      t.status(await send(R, { headers: goodHeaders(), body: `{not json ${marker}` }), 400, "not JSON: 400");
      t.status(await send(R, { headers: goodHeaders({ origin: "https://evil.example" }) }), 403, "relay on: a browser Origin from another site still 403");
      t.status(await send(R, { method: "GET", headers: goodHeaders() }), 401, "relay on: GET with no login still 401");
      t.ok(seen.length === before, "none of those reached Estimating");

      // A good record, with a session cookie and other headers that must NOT pass on
      const mgr = await c.login("MANAGER");
      const body = record();
      const good = await send(R, {
        headers: goodHeaders({ cookie: mgr.cookie, "x-lobos-user": "Somebody", "x-lobos-user-email": "x@example.com", "x-lobos-actuals": "k", "x-forwarded-for": "198.51.100.1", authorization: "Bearer x" }),
        body,
      });
      const goodJson = await good.json().catch(() => null);
      t.status(good, 200, "a good record: Estimating's status comes back");
      t.ok(goodJson?.fake === true && goodJson?.action === "check-list", "Estimating's JSON comes back as it answered");
      const up = seen[seen.length - 1];
      t.ok(seen.length === before + 1, "exactly one upstream call");
      t.ok(up?.method === "POST" && up?.url === "/api/tenders/intake", "it went to POST /api/tenders/intake only");
      const chosen = Object.keys(up?.headers ?? {}).filter((h) => !TRANSPORT.has(h)).sort();
      t.ok(JSON.stringify(chosen) === JSON.stringify(["content-type", "x-lobos-intake"]), "only content-type + x-lobos-intake arrive upstream", `extra headers: ${chosen.filter((h) => !["content-type", "x-lobos-intake"].includes(h)).join(", ") || "none"}`);
      t.ok(up?.headers["x-lobos-intake"] === secret, "the intake key is ESTIMATING_INTAKE_SECRET");
      t.ok(up?.headers["content-type"] === "application/json", "content-type application/json");
      t.ok(!("cookie" in (up?.headers ?? {})) && !("x-lobos-laptop" in (up?.headers ?? {})) && !Object.keys(up?.headers ?? {}).some((h) => h.startsWith("cf-") || h.startsWith("x-lobos-user") || h === "authorization" || h === "x-forwarded-for"), "no cookie, laptop token, cf-*, x-lobos-user*, authorization or x-forwarded-for upstream");
      t.ok(up && Buffer.compare(up.body, Buffer.from(body, "utf8")) === 0, "the body arrives byte-for-byte unchanged");

      mode = "refuse";
      const r403 = await send(R, { headers: goodHeaders() });
      t.status(r403, 403, "Estimating's 403 is passed back");
      t.ok((await r403.json().catch(() => ({}))).code === "intake-key", "with Estimating's JSON");
      mode = "html";
      const r502 = await send(R, { headers: goodHeaders() });
      t.status(r502, 502, "a non-JSON answer: 502");
      const t502 = await r502.text();
      t.ok(t502.includes("Estimating didn't answer") && !t502.includes("nope") && !t502.includes("127.0.0.1"), "scrubbed: no Estimating detail");
      mode = "huge";
      t.status(await send(R, { headers: goodHeaders() }), 502, "an answer over 64 KB: 502");
      mode = "hangup";
      t.status(await send(R, { headers: goodHeaders() }), 502, "Estimating hangs up: 502");
      mode = "ok";

      // The minute cap: 20 calls that went upstream in a minute, then 429 - counted from the table
      let got429 = null, sent = 0;
      for (let i = 0; i < 25 && !got429; i++) {
        const r = await send(R, { headers: goodHeaders() });
        if (r.status === 429) got429 = await r.json().catch(() => ({}));
        else sent++;
      }
      t.ok(got429 && /minute/i.test(got429.error ?? ""), "past 20 a minute: 429 with a plain message");
      const lastMin = await c.db.intakeRelayCall.count({ where: { outcome: { in: ["FORWARDED", "UPSTREAM_ERROR"] }, at: { gte: new Date(Date.now() - 60_000) } } });
      t.ok(lastMin <= 20, "never more than 20 upstream calls in the last minute", `${lastMin}`);
      const upstreamNow = seen.length;
      t.status(await send(R, { headers: goodHeaders() }), 429, "still 429 straight after");
      t.ok(seen.length === upstreamNow, "a capped call never reaches Estimating");

      // The log: forwarded + refused rows, never the body, token or a header value
      const rows = await c.db.intakeRelayCall.findMany({ where: { at: { gte: started } } });
      const refused = rows.filter((r) => r.outcome === "REFUSED");
      const reasons = new Set(refused.map((r) => r.reason));
      for (const want of ["OFF", "NO_ACCESS_HEADER", "BAD_TOKEN", "NOT_JSON_TYPE", "TOO_LARGE", "BAD_JSON", "NOT_OBJECT", "MINUTE_CAP"]) t.ok(reasons.has(want), `refused call logged: ${want}`);
      t.ok(rows.some((r) => r.outcome === "FORWARDED" && r.status === 200) && rows.some((r) => r.outcome === "UPSTREAM_ERROR" && r.status === 502), "forwarded and upstream-error calls logged");
      t.ok(refused.every((r) => r.ip === null || r.ip === "203.0.113.9"), "the source IP is cf-connecting-ip");
      const dump = JSON.stringify(rows);
      t.ok(!dump.includes(marker) && !dump.includes(token) && !dump.includes(secret) && !dump.includes(jwt) && !dump.includes("evil.example"), "no body, token, key, Access header or Origin in the log rows");
      t.ok(JSON.stringify(Object.keys(rows[0] ?? {}).sort()) === JSON.stringify(["at", "id", "ip", "outcome", "reason", "status"]), "the table has no body / header column");
      let journal = "";
      try { journal = readFileSync(relayLog, "utf8"); } catch { /* none */ }
      t.ok(/\[intake-relay\] refused: BAD_TOKEN/.test(journal), "a journal line per refused call");
      t.ok(!journal.includes(marker) && !journal.includes(token) && !journal.includes(secret), "the journal never has the body, token or key");
      const src = readFileSync(path.join(c.p.appDir, "src", "lib", "intakeRelay", "store.ts"), "utf8") + readFileSync(path.join(c.p.appDir, "src", "app", "api", "relay", "estimating-intake", "route.ts"), "utf8");
      t.ok(!/intakeRelayCall\.(update|upsert|delete)/.test(src), "append-only: no update / delete of IntakeRelayCall");
      t.note(`${sent} records forwarded in the cap run; ${refused.length} refused rows`);
    } finally {
      await stopServer(srv, port);
      await new Promise((r) => fake.close(r));
    }
  },
};
