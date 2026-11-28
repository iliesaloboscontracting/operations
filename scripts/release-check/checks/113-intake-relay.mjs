// The Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1"; Estimating finding TREG-03):
// POST /api/relay/estimating-intake, no session, Cloudflare Access header (from the relay's own Access app - IR-002) +
// the laptop's token, forwarded unchanged to Estimating's /api/tenders/intake with only content-type + x-lobos-intake.
// Security fixes IR-001..IR-008 (Ilies approved 28 Nov 2026: "approve IR-001 to IR-008").
//
// Part A runs on the shared test server (no relay settings): off by default, the middleware opens only that one path
// for POST. Part P runs logRefused() in a tsx child with throwaway VAPID keys and a stubbed push host (IR-003: the
// owner's phone, once a Sydney day, kept across a restart). Part B starts a SECOND `next start` of the same build on
// another loopback port with throwaway relay settings and ESTIMATING_URL pointed at a fake Estimating on 127.0.0.1
// (this check's own http server, which records what arrives). The outbound guard is on for all of them; nothing leaves
// this machine. Prints no token, secret or body.
import { createServer } from "node:http";
import { createECDH, createHash, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { startServer, stopServer } from "../lib/server.mjs";
import { portInUse, sleep } from "../lib/util.mjs";

const API = "/api/relay/estimating-intake";
// Headers the HTTP client itself adds to any request (not chosen by the relay).
const TRANSPORT = new Set(["host", "content-length", "connection", "user-agent", "accept", "accept-encoding", "accept-language", "sec-fetch-mode", "transfer-encoding"]);
const jwtFor = (claims) => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.c2lnbmF0dXJl`;

export default {
  id: "intake-relay", title: "Estimating intake relay: off by default, the relay's Access app + laptop token, one path, only two headers upstream",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/app/api/relay/estimating-intake/route.ts") || "needs the intake relay",
  async run(t, c) {
    const marker = `relay-check-${randomBytes(6).toString("hex")}`;
    const record = (extra = {}) => JSON.stringify({ messageId: `<${marker}@test>`, mailbox: "test", folder: "inbox", kind: "unclear", subject: `Test ${marker} – café`, why: "release check", ...extra });
    const aud = randomBytes(32).toString("hex");
    const jwt = jwtFor({ aud: [aud], common_name: "rc.access", type: "app" });
    const officeJwt = jwtFor({ aud: [randomBytes(32).toString("hex")], email: "someone@loboscontracting.com.au" });
    const token = randomBytes(32).toString("base64url");
    const secret = randomBytes(36).toString("base64url");
    const send = (base, { headers = {}, body = record(), method = "POST", signal } = {}) =>
      fetch(base + API, { method, headers, body: method === "GET" ? undefined : body, redirect: "manual", signal });
    const goodHeaders = (h = {}) => ({ "content-type": "application/json", "cf-access-jwt-assertion": jwt, "x-lobos-laptop": token, "cf-connecting-ip": "203.0.113.9", ...h });
    const without = (k) => Object.fromEntries(Object.entries(goodHeaders()).filter(([h]) => h !== k));
    const started = new Date();

    // ---------- Part A: the shared test server, relay settings absent ----------
    const off = await send(c.base, { headers: goodHeaders() });
    t.status(off, 503, "off by default (no relay settings): 503");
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

    // ---------- Part P (IR-003): the owner's phone, once a Sydney day, across a restart ----------
    const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
    const guard = path.join(c.p.appDir, "scripts", "release-check", "lib", "outbound-guard.cjs");
    const fileUrl = (rel) => "file:///" + path.join(c.p.appDir, ...rel.split("/")).split(path.sep).join("/");
    const tag = randomBytes(4).toString("hex");
    const runChild = (name, lines) => {
      const script = path.join(c.p.files, `rc113-${name}-${tag}.mts`);
      writeFileSync(script, lines.join("\n"));
      const r = spawnSync(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env: { ...process.env, ...(c.childEnv ?? {}), NODE_OPTIONS: `--require ${JSON.stringify(guard)}`, RELEASE_CHECK_NET_LOG: c.p.netLog }, encoding: "utf8", timeout: 120_000 });
      try { return JSON.parse(String(r.stdout ?? "").split("\n").find((l) => l.startsWith("RESULT "))?.slice(7) ?? "null"); } catch { return null; }
    };
    const childLines = (calls) => [
      `import https from "node:https";`, `import { EventEmitter } from "node:events";`, `import { createRequire } from "node:module";`,
      `const req = createRequire(${JSON.stringify(path.join(c.p.appDir, "package.json"))});`,
      `const webpush = req("web-push"); const keys = webpush.generateVAPIDKeys();`,
      `process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey; process.env.VAPID_SUBJECT = "mailto:release-check@example.test";`,
      `const seen = [];`,
      `https.request = (opts, cb) => { const r = new EventEmitter(); r.write = () => true; r.destroy = () => {}; r.setTimeout = () => r;`,
      `  r.end = () => { seen.push({ host: opts.hostname, path: opts.path }); const res = new EventEmitter(); res.statusCode = 201; res.headers = {}; cb(res); process.nextTick(() => res.emit("end")); }; return r; };`,
      `const { logRefused } = await import(${JSON.stringify(fileUrl("src/lib/intakeRelay/store.ts"))});`,
      `const n = [];`,
      ...calls.map((r) => `await logRefused(${JSON.stringify(r)}, 401, "203.0.113.5"); n.push(seen.length);`),
      `console.log("RESULT " + JSON.stringify({ n, seen })); process.exit(0);`,
    ];
    let pushTested = false;
    if (existsSync(tsxCli) && c.p.files && c.users.OWNER) {
      const ecdh = createECDH("prime256v1"); ecdh.generateKeys();
      const ep = `https://fcm.googleapis.com/fcm/send/rc-relay-${tag}`;
      t.status(await c.post("/api/push", "OWNER", { subscription: { endpoint: ep, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } }, label: "RC relay" }), 200, "the owner turns on alerts");
      const ownerDevs = new Set((await c.db.pushDevice.findMany({ where: { user: { active: true, email: c.users.OWNER.email } }, select: { endpoint: true } })).map((d) => { try { const u = new URL(d.endpoint); return `${u.hostname}${u.pathname}`; } catch { return ""; } }));
      const before = await c.db.intakeRelayCall.count({ where: { outcome: "REFUSED", reason: { in: ["BAD_TOKEN", "WRONG_ACCESS_APP"] }, at: { gte: new Date(Date.now() - 36 * 3600_000) } } });
      if (before > 0) t.note("the copy already has a wrong-token / wrong-app refusal in the last 36 h - the first-of-day push may already be used");
      const a = runChild("push", childLines(["BAD_TOKEN", "BAD_TOKEN", "WRONG_ACCESS_APP", "WRONG_ACCESS_APP", "NO_ACCESS_HEADER"]));
      const mine = (a?.seen ?? []).filter((s) => s.path === new URL(ep).pathname).length;
      t.ok(!!a && a.n[0] >= 1 && mine >= 1, "the first wrong laptop token today: a push to the owner's phone", JSON.stringify(a?.n ?? null));
      t.ok(!!a && a.n[1] === a.n[0], "a second wrong token the same day: no push");
      t.ok(!!a && a.n[2] === 2 * a.n[0] && a.n[3] === a.n[2], "the first wrong Access app today: one push (then none)");
      t.ok(!!a && a.n[4] === a.n[3], "a missing Access header never pushes");
      t.ok(!!a && a.seen.every((s) => ownerDevs.has(`${s.host}${s.path}`)), "the owner's phones only");
      const b = runChild("restart", childLines(["BAD_TOKEN", "WRONG_ACCESS_APP"]));
      t.ok(!!b && b.n[1] === 0, "after a restart (a new process): no second push the same day - the mark is in IntakeRelayCall", JSON.stringify(b?.n ?? null));
      pushTested = !!a;
    } else t.note("push part skipped: tsx or the owner login missing");

    // ---------- Part B: a second server with the relay on, a fake Estimating ----------
    const seen = [];
    let mode = "ok";
    const fake = createServer((req, res) => {
      const chunks = [];
      req.on("data", (d) => chunks.push(d));
      req.on("end", () => {
        seen.push({ method: req.method, url: req.url, headers: { ...req.headers }, body: Buffer.concat(chunks) });
        const json = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
        if (mode === "hangup") { req.socket.destroy(); return; }
        if (mode === "slow") { setTimeout(() => json(200, { result: "review", reviewId: "slow1" }), 3000); return; }
        if (mode === "html") { res.writeHead(200, { "content-type": "text/html" }); res.end("<html>nope</html>"); return; }
        if (mode === "huge") return json(200, { result: "y".repeat(70_000) });
        if (mode === "server") return json(500, { error: "ENOENT: open '/srv/estimating/app/data/tenders.json'", code: "server-error" });
        if (mode === "mailbox") return json(400, { error: "That mailbox isn't one the e-mail check reads.", code: "mailbox-not-allowed", mailbox: "relay-probe@lobos.test" });
        if (mode === "refuse") return json(403, { error: "The e-mail intake is for the scheduled check only.", code: "intake-key" });
        json(200, { result: "review", reviewId: "rc1", fake: "drop-me", item: { subject: marker }, tenderId: 7 });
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
      ESTIMATING_INTAKE_SECRET: secret, RELAY_ACCESS_AUD: aud, ESTIMATING_URL: `http://127.0.0.1:${fakePort}`,
    };
    const srv = await startServer({ ...c.p, serverLog: relayLog }, env, port);
    try {
      if (srv.error) { t.block(`second server: ${srv.error}`); return; }
      const R = srv.base;
      const before = seen.length;

      // Refusals before anything goes upstream
      t.status(await send(R, { headers: without("cf-access-jwt-assertion") }), 401, "no Cloudflare Access header: 401");
      t.status(await send(R, { headers: goodHeaders({ "cf-access-jwt-assertion": "not-a-jwt" }) }), 401, "a non-JWT Access header: 401");
      const wrongApp = await send(R, { headers: goodHeaders({ "cf-access-jwt-assertion": officeJwt }) });
      t.status(wrongApp, 401, "IR-002: a JWT from another Access app (Operations office's aud): 401");
      t.ok(/relay's Cloudflare Access app/.test((await wrongApp.json().catch(() => ({}))).error ?? ""), "...told it's the wrong Access app");
      t.status(await send(R, { headers: goodHeaders({ "cf-access-jwt-assertion": jwtFor({ sub: "x" }) }) }), 401, "a JWT with no aud: 401");
      t.status(await send(R, { headers: goodHeaders({ "x-lobos-laptop": token.slice(0, -1) + (token.endsWith("A") ? "B" : "A") }) }), 401, "a wrong laptop token: 401");
      t.status(await send(R, { headers: goodHeaders({ "x-lobos-laptop": token + "x" }) }), 401, "a wrong-length laptop token: 401");
      t.status(await send(R, { headers: without("x-lobos-laptop") }), 401, "no laptop token: 401");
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
      t.ok(JSON.stringify(goodJson) === JSON.stringify({ result: "review", reviewId: "rc1" }), "IR-004: only result / reviewId come back - extra keys, objects and a number tenderId dropped", JSON.stringify(Object.keys(goodJson ?? {})));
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
      const j403 = await r403.json().catch(() => ({}));
      t.ok(j403.code === "intake-key" && typeof j403.error === "string", "IR-004: with its code and error");
      // IR-010: the post-setup probe's answer (a made-up mailbox) - Estimating's 400 and its code come back
      mode = "mailbox";
      const r400 = await send(R, { headers: goodHeaders(), body: record({ mailbox: "relay-probe@lobos.test" }) });
      t.status(r400, 400, "IR-010: Estimating's 400 is passed back");
      const j400 = await r400.json().catch(() => ({}));
      t.ok(j400.code === "mailbox-not-allowed" && typeof j400.error === "string" && !("mailbox" in j400), "IR-010: with code=mailbox-not-allowed (other keys dropped)", JSON.stringify(Object.keys(j400)));
      mode = "server";
      const r500 = await send(R, { headers: goodHeaders() });
      t.status(r500, 502, "IR-004: Estimating's 500 -> 502");
      const t500 = await r500.text();
      t.ok(t500.includes("Estimating didn't answer") && !t500.includes("/srv") && !t500.includes("ENOENT") && !t500.includes("server-error"), "IR-004: fixed message - none of Estimating's message or code");
      mode = "html";
      const r502 = await send(R, { headers: goodHeaders() });
      t.status(r502, 502, "a non-JSON answer: 502");
      const t502 = await r502.text();
      t.ok(t502.includes("Estimating didn't answer") && !t502.includes("nope") && !t502.includes("127.0.0.1"), "scrubbed: no Estimating detail");
      mode = "huge";
      t.status(await send(R, { headers: goodHeaders() }), 502, "an answer over 64 KB: 502");
      mode = "hangup";
      t.status(await send(R, { headers: goodHeaders() }), 502, "Estimating hangs up: 502");

      // IR-008: a record whose laptop hung up while waiting its turn is never sent
      mode = "slow";
      const upBefore = seen.length;
      const slow = send(R, { headers: goodHeaders() });
      await sleep(400);
      const ac = new AbortController();
      const gone = send(R, { headers: goodHeaders(), body: record({ subject: "gone" }), signal: ac.signal }).catch(() => null);
      await sleep(600);
      ac.abort();
      t.status(await slow, 200, "the slow record goes through");
      await gone;
      await sleep(500);
      t.ok(seen.length === upBefore + 1, "IR-008: the hung-up record never reached Estimating", `${seen.length - upBefore} upstream`);
      t.ok((await c.db.intakeRelayCall.count({ where: { reason: "CLIENT_GONE", at: { gte: started } } })) === 1, "IR-008: logged CLIENT_GONE (refused, not counted to the caps)");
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

      // IR-003: journal lines throttled - a flood of 70 refusals
      for (let i = 0; i < 70; i++) await send(R, { headers: without("cf-access-jwt-assertion") });
      await sleep(500);

      // The log: forwarded + refused rows, never the body, token or a header value
      const rows = await c.db.intakeRelayCall.findMany({ where: { at: { gte: started } } });
      const refused = rows.filter((r) => r.outcome === "REFUSED");
      const reasons = new Set(refused.map((r) => r.reason));
      for (const want of ["OFF", "NO_ACCESS_HEADER", "WRONG_ACCESS_APP", "BAD_TOKEN", "NOT_JSON_TYPE", "TOO_LARGE", "BAD_JSON", "NOT_OBJECT", "MINUTE_CAP", "CLIENT_GONE"]) t.ok(reasons.has(want), `refused call logged: ${want}`);
      t.ok(rows.some((r) => r.outcome === "FORWARDED" && r.status === 200) && rows.some((r) => r.outcome === "UPSTREAM_ERROR" && r.status === 502), "forwarded and upstream-error calls logged");
      t.ok(rows.some((r) => r.outcome === "UPSTREAM_ERROR" && r.reason === "REPLY_SERVER_ERROR:server-error"), "IR-004: Estimating's 5xx logged with its code only");
      t.ok(refused.every((r) => r.ip === null || r.ip === "203.0.113.9" || r.ip === "203.0.113.5"), "the source IP is cf-connecting-ip");
      const dump = JSON.stringify(rows);
      t.ok(!dump.includes(marker) && !dump.includes(token) && !dump.includes(secret) && !dump.includes(jwt) && !dump.includes(aud) && !dump.includes("evil.example") && !dump.includes("/srv"), "no body, token, key, Access header, AUD, Origin or Estimating message in the log rows");
      t.ok(JSON.stringify(Object.keys(rows[0] ?? {}).sort()) === JSON.stringify(["at", "id", "ip", "outcome", "reason", "status"]), "the table has no body / header column");
      let journal = "";
      try { journal = readFileSync(relayLog, "utf8"); } catch { /* none */ }
      t.ok(/\[intake-relay\] refused: BAD_TOKEN/.test(journal), "a journal line per refused call");
      const floodLines = (journal.match(/refused: NO_ACCESS_HEADER/g) ?? []).length;
      t.ok(/over 60 refusals this minute/.test(journal) && floodLines < 70, "IR-003: past 60 a minute the journal stops line by line, with a summary line", `${floodLines} lines`);
      t.ok(!journal.includes(marker) && !journal.includes(token) && !journal.includes(secret) && !journal.includes("/srv/estimating"), "the journal never has the body, token, key or Estimating's message");
      const src = readFileSync(path.join(c.p.appDir, "src", "lib", "intakeRelay", "store.ts"), "utf8") + readFileSync(path.join(c.p.appDir, "src", "app", "api", "relay", "estimating-intake", "route.ts"), "utf8");
      t.ok(!/intakeRelayCall\.(update|upsert|delete)/.test(src), "append-only: no update / delete of IntakeRelayCall");
      t.note(`${sent} records forwarded in the cap run; ${refused.length} refused rows; push part ${pushTested ? "ran" : "skipped"}`);
    } finally {
      await stopServer(srv, port);
      await new Promise((r) => fake.close(r));
    }
  },
};
