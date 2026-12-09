// Fleetlog (truck GPS), READ ONLY (Ilies, 9 Dec 2026 - CLAUDE.md "the constitution"). Never the real API: a LOCAL fake
// Fleetlog on 127.0.0.1 answers, and the pull runs in a tsx child whose fetch is a stand-in that rewrites
// https://api.fleetlog.com.au/v2/... to the fake (and refuses anything else) - production code has no address override.
// The test server has NO FLEETLOG_TOKEN (FORBIDDEN_ENV), so its own Fleetlog is OFF; the fake token below is made up
// here and never leaves the child / the fake.
// Covers: GET only and the path allow-list (refused in code, no request reaches the fake); OFF with no token or
// FLEETLOG=off (no request); a pull reads vehicles + the day's trips (one 429 waited out), idempotent on a second run;
// vehicles matched by rego; the marks (Confirmed / Check / No Fleetlog trips / none when not linked) on the Sign-ins,
// Timesheets and accounts routes; the access matrix (Manager / Admin / accounts' route yes; coordinator / yard / viewer /
// timesheets / directors / Operations AI / no login refused); Refresh 503 with no token and 403 for Operations AI; the
// office's vehicle link + its history; no sign-in, hours, timesheet, JobActual or edit changed; no "$", no coordinates,
// no token in any reply; only client.ts names the Fleetlog host; the Assistant's tools never touch Fleetlog.
// WRITES on the test copy: four trucks, four drivers, four truck sign-ins today, Fleetlog* rows (sign-ins removed and
// trucks / drivers switched off at the end; Fleetlog* rows kept - they're append-only by design).
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";

const FL_BASE = "https://api.fleetlog.com.au/v2/";

const sydOffset = (day) => {
  const s = new Intl.DateTimeFormat("en-US", { timeZone: "Australia/Sydney", timeZoneName: "longOffset" }).formatToParts(new Date(`${day}T02:00:00Z`)).find((x) => x.type === "timeZoneName")?.value ?? "";
  const m = s.match(/GMT([+-])(\d\d):(\d\d)/);
  return m ? `${m[1]}${m[2]}:${m[3]}` : "+10:00";
};
const at = (day, hm) => new Date(`${day}T${hm}:00${sydOffset(day)}`);

// Everything in a JSON reply that belongs to one of `ids` (an object with attendanceId / id in the set).
const linesFor = (body, ids) => {
  const out = [];
  const walk = (x) => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (x && typeof x === "object") {
      if (ids.has(x.attendanceId) || ids.has(x.id)) out.push(x);
      Object.values(x).forEach(walk);
    }
  };
  walk(body);
  return JSON.stringify(out);
};

export default {
  id: "fleetlog", title: "Fleetlog (truck GPS), read only: GET + allow-list, off without a token, pull + marks, access, nothing changed",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/lib/fleetlog/client.ts") || "the candidate has no Fleetlog client",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
    if (!existsSync(tsxCli)) return t.block("no tsx in the candidate's node_modules");
    const day = c.today;
    const yday = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10); // FL-001: a day whose rows can't be read
    const tag = Date.now().toString(36).slice(-6).toUpperCase();
    const token = `rc-fake-fleetlog-${tag}-${Math.random().toString(36).slice(2)}`; // made up here; never a real token
    const idBase = 900_000 + Math.floor(Math.random() * 90_000) * 10;
    const fl = { A: idBase + 1, B: idBase + 2, C: idBase + 3, X: idBase + 4 };
    const replies = [];
    const keep = async (r) => { const text = await r.text().catch(() => ""); replies.push(text); let j = null; try { j = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body: j, text }; };

    // ---- the static walls ----
    const srcRoot = path.join(c.p.appDir, "src");
    const hostFiles = [];
    const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (/\.(ts|tsx|js|mjs)$/.test(e.name) && readFileSync(f, "utf8").includes("api.fleetlog.com.au")) hostFiles.push(path.relative(c.p.appDir, f).split(path.sep).join("/")); } };
    walk(srcRoot);
    const okHost = ["src/lib/fleetlog/client.ts", "src/lib/fleetlog/fleetlog.test.ts"];
    t.ok(hostFiles.every((f) => okHost.includes(f)) && hostFiles.includes("src/lib/fleetlog/client.ts"), "only lib/fleetlog/client.ts (and its tests) names the Fleetlog host", hostFiles.join(", "));
    const assistant = (() => { try { return readFileSync(path.join(srcRoot, "lib", "assistantTools.ts"), "utf8"); } catch { return ""; } })();
    t.ok(!/fleetlog/i.test(assistant), "the Assistant's tools never touch Fleetlog (no AI sees it)");
    const envText = (() => { try { return readFileSync(c.p.envFile, "utf8"); } catch { return ""; } })();
    t.ok(!/^\s*FLEETLOG/m.test(envText), "the test server's .env has no FLEETLOG_TOKEN / FLEETLOG line");

    // ---- the fake Fleetlog ----
    const seen = [];
    let trips429 = true;
    const iso = (hm) => at(day, hm).toISOString();
    const trip = (id, vid, on, off) => ({ id, vehicle: { id: vid, name: `veh ${vid}` }, driver: { id: 1, name: "Fleetlog driver" }, start_datetime: iso(on), end_datetime: iso(off), finished: true, distance: 42.5, time: 3600, idling_time: 120, start_position: { datetime: iso(on), address: "1 Test St", latitude: -33.8, longitude: 151.2 }, last_position: { datetime: iso(off), address: "2 Test Rd", latitude: -33.9, longitude: 151.1 } });
    const server = createServer((req, res) => {
      const u = new URL(req.url, "http://127.0.0.1");
      seen.push({ method: req.method, path: u.pathname, auth: req.headers.authorization === `Bearer ${token}`, query: Object.fromEntries(u.searchParams) });
      const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (req.method !== "GET") return send(405, { status: "Error" });
      const offset = Number(u.searchParams.get("offset") ?? 0);
      if (u.pathname === "/v2/vehicles") return send(200, { status: "Success", data: offset ? [] : [
        { id: fl.A, name: `Tipper - FA${tag}`, licence: `fa-${tag}` },
        { id: fl.B, name: `Hook - FB${tag}`, licence: `FB ${tag}` },
        { id: fl.C, name: `Tipper - FC${tag}`, licence: `FC${tag}` },
        { id: fl.X, name: `Somebody else's ute`, licence: `ZZ${tag}` },
      ] });
      if (u.pathname === "/v2/trips") {
        if (trips429) { trips429 = false; return send(429, { status: "Error", message: "slow down" }); }
        // FL-001: yesterday's only row has a time with no offset - not read, counted, the day stays incomplete.
        if ((u.searchParams.get("from_datetime") ?? "").startsWith(yday)) return send(200, { status: "Success", data: offset ? [] : [
          { id: idBase * 10 + 9, vehicle: { id: fl.C }, start_datetime: `${yday}T07:00:00`, end_datetime: `${yday}T09:00:00`, finished: true },
          // FL-005: an id over the database's 32-bit Int - not read, counted
          { id: 2147483648, vehicle: { id: fl.C }, start_datetime: `${yday}T07:00:00Z`, end_datetime: `${yday}T09:00:00Z`, finished: true },
        ] });
        return send(200, { status: "Success", data: offset ? [] : [
          trip(idBase * 10 + 1, fl.A, "06:40", "09:00"), trip(idBase * 10 + 2, fl.A, "10:00", "13:50"),
          trip(idBase * 10 + 3, fl.B, "07:00", "15:00"),
        ] });
      }
      return send(404, { status: "Error" });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const local = `http://127.0.0.1:${server.address().port}/v2/`;

    // ---- trucks, drivers and truck sign-ins today ----
    const mk = (n, rego) => db.resource.create({ data: { type: "VEHICLE", category: "Tipper", role: "Vehicle", name: `RC fleetlog truck ${n} - ${rego}`, identifier: rego, ownership: "OWNED", status: "AVAILABLE" } });
    const trucks = { A: await mk("A", `FA${tag}`), B: await mk("B", `FB${tag}`), C: await mk("C", `FC${tag}`), D: await mk("D", `FD${tag}`) };
    const people = {};
    for (const k of ["A", "B", "C", "D"]) people[k] = await db.resource.create({ data: { type: "PERSONNEL", category: "Truck Driver", name: `Rcfleet${k.toLowerCase()} Tester ${tag}` } });
    const sign = (k, on, off) => db.siteAttendance.create({ data: { place: "VEHICLE", vehicleId: trucks[k].id, placeLabel: trucks[k].name, date: day, resourceId: people[k].id, workerName: people[k].name, signInAt: at(day, on), signInMethod: "POSTER", signOutAt: at(day, off), signOutMethod: "POSTER", status: "CONFIRMED" } });
    const att = { A: await sign("A", "06:30", "14:00"), B: await sign("B", "06:00", "16:00"), C: await sign("C", "06:00", "12:00"), D: await sign("D", "06:15", "13:00") };
    // FL-001: truck C yesterday, the day Fleetlog's rows couldn't be read.
    att.E = await db.siteAttendance.create({ data: { place: "VEHICLE", vehicleId: trucks.C.id, placeLabel: trucks.C.name, date: yday, resourceId: people.C.id, workerName: people.C.name, signInAt: at(yday, "06:00"), signInMethod: "POSTER", signOutAt: at(yday, "12:00"), signOutMethod: "POSTER", status: "CONFIRMED" } });
    const attIds = new Set(Object.values(att).map((a) => a.id));
    const rowsNow = async () => JSON.stringify(await db.siteAttendance.findMany({ where: { id: { in: [...attIds] } }, orderBy: { id: "asc" } }));
    const counts = async () => JSON.stringify(await Promise.all([db.attendanceEdit.count(), db.jobActual.count(), db.timesheetWeek.count()]));
    const tsBody = async () => linesFor((await c.json(`/api/timesheets?week=${c.thisWeek}`, "MANAGER")).body, attIds);
    const before = { rows: await rowsNow(), counts: await counts(), ts: await tsBody() };

    try {
      // ---- the pull, in a tsx child, against the fake ----
      const env = (() => { try { return Object.fromEntries(envText.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "").trim()]; })); } catch { return {}; } })();
      const url = (rel) => "file:///" + path.join(c.p.appDir, "src", "lib", "fleetlog", rel).split(path.sep).join("/");
      const script = path.join(c.p.files, `rc125-fleetlog-${tag}.mts`);
      writeFileSync(script, [
        `import { pullFleetlog } from ${JSON.stringify(url("store.ts"))};`,
        `import { fleetlogRequest, FleetlogRefused } from ${JSON.stringify(url("client.ts"))};`,
        `const BASE = ${JSON.stringify(FL_BASE)}, LOCAL = ${JSON.stringify(local)};`,
        `const realFetch = globalThis.fetch; let calls = 0, blocked = 0;`,
        `globalThis.fetch = (u, i) => { if (!String(u).startsWith(LOCAL)) { blocked++; throw new Error("blocked"); } calls++; return realFetch(u, i); };`,
        `const fake = async (u, init) => {`,
        `  if (!u.startsWith(BASE)) { blocked++; throw new Error("not Fleetlog"); }`,
        `  const r = await globalThis.fetch(LOCAL + u.slice(BASE.length), { method: init.method, headers: init.headers, redirect: "error" });`,
        `  return { status: r.status, text: () => r.text() };`,
        `};`,
        `const env = { FLEETLOG_TOKEN: ${JSON.stringify(token)} };`,
        `const deps = { fetchImpl: fake, env, sleep: async () => {}, now: () => new Date() };`,
        `const out = {};`,
        `out.off1 = await pullFleetlog({ kind: "REFRESH" }, [${JSON.stringify(day)}], { ...deps, env: {} });`,
        `out.off2 = await pullFleetlog({ kind: "REFRESH" }, [${JSON.stringify(day)}], { ...deps, env: { ...env, FLEETLOG: "off" } });`,
        `out.callsAfterOff = calls;`,
        `out.refused = [];`,
        `for (const [m, p] of [["POST", "vehicles"], ["PUT", "vehicles/1"], ["PATCH", "trips/1"], ["DELETE", "trips/1"], ["GET", "users"], ["GET", "places"], ["GET", "hooks"], ["GET", "hooks/subscriptions"], ["GET", "token"], ["GET", "sensors"], ["GET", "applications/usage"]]) {`,
        `  try { await fleetlogRequest(m, p, {}, { fetchImpl: fake, env, budget: { used: 0, perRun: 5, monthUsed: 0, monthCap: 10 } }); out.refused.push(m + " " + p + ": SENT"); }`,
        `  catch (e) { out.refused.push(e instanceof FleetlogRefused ? "refused" : m + " " + p + ": " + (e?.name ?? "error")); }`,
        `}`,
        `out.callsAfterRefused = calls;`,
        `out.pull = await pullFleetlog({ kind: "NIGHTLY" }, [${JSON.stringify(day)}, ${JSON.stringify(yday)}], deps);`,
        `out.again = await pullFleetlog({ kind: "NIGHTLY" }, [${JSON.stringify(day)}, ${JSON.stringify(yday)}], deps);`,
        `out.blocked = blocked;`,
        `console.log("RESULT " + JSON.stringify(out));`,
        `process.exit(0);`,
      ].join("\n"));
      let raw = "";
      try {
        const childEnv = { ...process.env, ...env };
        for (const k of Object.keys(childEnv)) if (/^FLEETLOG/.test(k)) delete childEnv[k];
        // Async on purpose: the fake Fleetlog lives in THIS process, so a sync child would freeze it.
        raw = await new Promise((resolve, reject) => execFile(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env: childEnv, encoding: "utf8", timeout: 180_000 }, (err, stdout, stderr) => (err ? reject(Object.assign(err, { stdout, stderr })) : resolve(stdout))));
      } catch (e) { raw = String(e?.stdout ?? "") + String(e?.stderr ?? ""); }
      const line = raw.split(/\r?\n/).find((l) => l.startsWith("RESULT "));
      if (!line) return t.block("the pull child didn't finish: " + c.scrub(raw.slice(-400)));
      const out = JSON.parse(line.slice(7));
      t.ok(!raw.includes(token), "the child's output never shows the token");

      t.ok(out.off1?.ok === false && out.off1.type === "NOT_SET_UP" && out.off2?.ok === false && out.off2.type === "OFF" && out.callsAfterOff === 0, "no token -> NOT_SET_UP, FLEETLOG=off -> OFF, and no request at all", JSON.stringify([out.off1, out.off2, out.callsAfterOff]));
      t.ok(out.refused.every((x) => x === "refused") && out.callsAfterRefused === 0, "POST / PUT / PATCH / DELETE and users / places / hooks / token / sensors / applications/usage refused in code - nothing reached the fake", out.refused.filter((x) => x !== "refused").join("; "));
      t.ok(out.pull?.ok === true && out.pull.trips === 3 && out.pull.requests === 4, "the pull reads the vehicles, today's 3 trips (waiting out one 429) and yesterday (4 requests)", JSON.stringify(out.pull));
      t.ok(out.again?.ok === true && out.again.requests === 3, "a second pull of the same days works (3 requests)", JSON.stringify(out.again));
      t.ok(out.blocked === 0, "the child never tried any address but the fake");
      t.ok(seen.length > 0 && seen.every((s) => s.method === "GET"), "every request the fake got was a GET", [...new Set(seen.map((s) => s.method))].join(","));
      t.ok(seen.every((s) => s.path === "/v2/vehicles" || s.path === "/v2/trips"), "...only to /v2/vehicles and /v2/trips", [...new Set(seen.map((s) => s.path))].join(","));
      t.ok(seen.every((s) => s.auth), "...each with the Bearer token in the Authorization header");
      t.ok(seen.every((s) => !Object.values(s.query).some((v) => String(v).includes(token))), "...and never the token in an address");
      const tq = seen.find((s) => s.path === "/v2/trips")?.query ?? {};
      t.ok(tq.from_datetime === `${day}T00:00:00${sydOffset(day)}` && /T23:59:59[+-]\d\d:\d\d$/.test(tq.to_datetime ?? "") && tq.limit === "100", "trips are asked for by the Sydney day (from / to with the offset), 100 a page", JSON.stringify(tq));

      const tripsSaved = await db.fleetlogTrip.count({ where: { fleetlogVehicleId: { in: [fl.A, fl.B] } } });
      t.ok(tripsSaved === 3, "idempotent: the 3 trips are kept once (upsert by Fleetlog id)", String(tripsSaved));
      const vs = await db.fleetlogVehicle.findMany({ where: { fleetlogId: { in: Object.values(fl) } } });
      const auto = Object.fromEntries(vs.map((v) => [v.fleetlogId, v.autoResourceId]));
      t.ok(auto[fl.A] === trucks.A.id && auto[fl.B] === trucks.B.id && auto[fl.C] === trucks.C.id && auto[fl.X] == null, "Fleetlog vehicles are matched to our trucks by rego (\"fa-<x>\", \"FB <x>\" tidied); the stranger isn't", JSON.stringify(auto));
      const savedTrip = await db.fleetlogTrip.findFirst({ where: { fleetlogVehicleId: fl.A } });
      t.ok(savedTrip && !("latitude" in savedTrip) && !("longitude" in savedTrip), "no coordinates are kept");
      const runs = await db.fleetlogRun.findMany({ where: { kind: "NIGHTLY" }, orderBy: { startedAt: "desc" }, take: 2 });
      t.ok(runs.length === 2 && runs.every((r) => r.outcome === "OK" && r.days === `${day},${yday}`), "each pull is a FleetlogRun (OK, the days, its request count)", runs.map((r) => `${r.outcome}/${r.requests}`).join(","));
      // FL-001: yesterday's row had no offset - not read, counted, the day not complete, the run says so.
      const yRow = await db.fleetlogDay.findUnique({ where: { day: yday } });
      t.ok(yRow?.unreadable === 2 && yRow?.complete === false, "FL-001 / FL-005: a row whose time has no offset, and one with an id over 2147483647, aren't read - both counted on the day, which stays incomplete", JSON.stringify(yRow && { unreadable: yRow.unreadable, complete: yRow.complete }));
      t.ok(runs.every((r) => r.errorType === "UNREADABLE_ROWS"), "FL-001: ...and the run's error type is UNREADABLE_ROWS", runs.map((r) => r.errorType).join(","));
      t.ok(!(await db.fleetlogTrip.findUnique({ where: { fleetlogId: idBase * 10 + 9 } })), "FL-001: ...the unreadable row isn't kept as a trip");

      // ---- the marks ----
      const marks = await keep(await c.get(`/api/fleetlog/signins?date=${day}`, "MANAGER"));
      const b = marks.body?.badges ?? {};
      t.status(marks, 200, "Sign-ins marks (Manager)");
      t.ok(b[att.A.id]?.status === "CONFIRMED" && b[att.A.id]?.text === "Confirmed by Fleetlog", "truck A (signed 6:30-2:00, trips 6:40-1:50) -> Confirmed by Fleetlog", JSON.stringify(b[att.A.id]));
      t.ok(b[att.B.id]?.status === "CHECK" && /^Check: Fleetlog truck on 7:00\s?am - off 3:00\s?pm$/.test(b[att.B.id]?.text ?? ""), "truck B (signed 6:00-4:00, trip 7:00-3:00) -> Check: Fleetlog truck on 7:00 am - off 3:00 pm", b[att.B.id]?.text);
      t.ok(b[att.C.id]?.status === "NO_TRIPS" && b[att.C.id]?.text === "No Fleetlog trips", "truck C (linked, day read, no trips) -> No Fleetlog trips", JSON.stringify(b[att.C.id]));
      t.ok(!b[att.D.id], "truck D (no Fleetlog vehicle) -> no mark");
      const yMarks = (await keep(await c.get(`/api/fleetlog/signins?date=${yday}`, "MANAGER"))).body?.badges ?? {};
      t.ok(yMarks[att.E.id]?.status === "UNCLEAR" && yMarks[att.E.id]?.text === "Fleetlog data unclear", "FL-001: truck C yesterday (rows unreadable, none read) -> Fleetlog data unclear, never No Fleetlog trips", JSON.stringify(yMarks[att.E.id]));
      const week = await keep(await c.get(`/api/fleetlog/week?week=${c.thisWeek}`, "MANAGER"));
      t.ok(week.status === 200 && week.body?.badges?.[att.A.id]?.status === "CONFIRMED" && week.body?.badges?.[att.B.id]?.status === "CHECK", "Timesheets' week marks (Manager) - the same", week.status);
      const acc = await keep(await c.get(`/api/accounts/timesheets/fleetlog?week=${c.thisWeek}`, "ACCOUNTS"));
      t.ok(acc.status === 200 && acc.body?.badges?.[att.C.id]?.status === "NO_TRIPS", "accounts' timesheets view gets the marks (ACCOUNTS)", acc.status);
      t.ok(acc.text && !/address|km|Test St/i.test(acc.text), "...marks only - no trips, addresses or distances for accounts");
      const trips = await keep(await c.get(`/api/fleetlog/trips?date=${day}`, "ADMIN"));
      const tA = (trips.body?.vehicles ?? []).find((v) => v.fleetlogId === fl.A);
      t.ok(trips.status === 200 && tA?.truck === trucks.A.name && tA?.trips?.length === 2, "the panel's day of trips per truck (Admin)", trips.status);
      t.ok(!/latitude|longitude|-33\.8|151\.2/.test(trips.text), "...with no coordinates");
      const status = await keep(await c.get("/api/fleetlog", "MANAGER"));
      t.ok(status.status === 200 && status.body?.connection === "NOT_SET_UP", "the panel status (Manager): Not set up on a server with no token", status.body?.connection);
      t.ok((status.body?.vehicles ?? []).some((v) => v.fleetlogId === fl.X && v.how === "NONE") && (status.body?.trucksNotLinked ?? []).some((x) => x.id === trucks.D.id), "...lists the Fleetlog vehicle not linked and our truck with no Fleetlog vehicle");
      t.ok(typeof status.body?.monthRequests === "number" && status.body.monthRequests >= 7, "...and this month's requests (counted from the runs)", String(status.body?.monthRequests));
      t.ok(status.body?.unreadable?.rows >= 2 && (status.body?.unreadable?.days ?? []).includes(yday), "FL-001: ...and the unreadable rows (count and day)", JSON.stringify(status.body?.unreadable));

      // ---- Refresh: no token on the server -> 503, nothing sent; Operations AI refused ----
      const seenBefore = seen.length;
      const ref = await keep(await c.post("/api/fleetlog/refresh", "MANAGER", {}));
      t.ok(ref.status === 503 && ref.body?.type === "NOT_SET_UP", "Refresh now with no token on the server -> 503 not set up", ref.status);
      t.ok(seen.length === seenBefore, "...and no request anywhere");
      if (c.users.OPS_AI) {
        const ai = await keep(await c.post("/api/fleetlog/refresh", "OPS_AI", {}));
        t.ok(ai.status === 403, "Refresh now as Operations AI (a MANAGER login) -> 403", ai.status);
      } else t.note("no Operations AI login on this copy - its Refresh refusal not tried");

      // ---- the office's vehicle link ----
      const put = await keep(await c.put(`/api/fleetlog/vehicles/${fl.X}`, "MANAGER", { truckId: "NONE", seen: null }));
      const ev = await db.fleetlogVehicleEvent.findFirst({ where: { fleetlogVehicle: fl.X }, orderBy: { at: "desc" } });
      t.ok(put.status === 200 && put.body?.changed === true && ev?.after === "NONE" && ev?.byId === c.users.MANAGER.id, "a Manager marks the stranger \"not one of our trucks\" - kept in FleetlogVehicleEvent", put.status);
      t.status(await keep(await c.put("/api/fleetlog/vehicles/2147483648", "MANAGER", { truckId: null, seen: null })), 404, "FL-005: a vehicle id over 2147483647");
      const bad = await keep(await c.put(`/api/fleetlog/vehicles/${fl.X}`, "MANAGER", { truckId: people.A.id, seen: "NONE" }));
      t.status(bad, 400, "linking a Fleetlog vehicle to a person (not a truck)");
      const swap = await keep(await c.put(`/api/fleetlog/vehicles/${fl.C}`, "ADMIN", { truckId: trucks.D.id, seen: null }));
      const after = (await keep(await c.get(`/api/fleetlog/signins?date=${day}`, "MANAGER"))).body?.badges ?? {};
      t.ok(swap.status === 200 && after[att.D.id]?.status === "NO_TRIPS" && !after[att.C.id], "the office's link wins over the rego (C's Fleetlog vehicle set to truck D moves the mark)", swap.status);
      await c.put(`/api/fleetlog/vehicles/${fl.C}`, "ADMIN", { truckId: null, seen: trucks.D.id });
      // FL-006: a change based on a stale screen is refused, nothing written; no `seen` at all is 400.
      const evBefore = await db.fleetlogVehicleEvent.count({ where: { fleetlogVehicle: fl.X } });
      const stale = await keep(await c.put(`/api/fleetlog/vehicles/${fl.X}`, "ADMIN", { truckId: trucks.A.id, seen: null }));
      const xNow = await db.fleetlogVehicle.findUnique({ where: { fleetlogId: fl.X } });
      t.ok(stale.status === 409 && /This vehicle just changed/.test(stale.body?.error ?? "") && xNow?.overrideResourceId === "NONE" && (await db.fleetlogVehicleEvent.count({ where: { fleetlogVehicle: fl.X } })) === evBefore, "FL-006: a link change made from a stale screen -> 409 'This vehicle just changed', nothing written", stale.status);
      t.status(await keep(await c.put(`/api/fleetlog/vehicles/${fl.X}`, "ADMIN", { truckId: trucks.A.id })), 400, "FL-006: a link change without what was seen");
      for (const who of ["COORDINATOR", "OPS_AI"]) {
        if (!c.users[who]) continue;
        const r = await keep(await c.put(`/api/fleetlog/vehicles/${fl.X}`, who, { truckId: null, seen: "NONE" }));
        t.ok(r.status === 403, `${who} can't change a vehicle link`, r.status);
      }

      // ---- the access matrix ----
      const fleetRoutes = ["/api/fleetlog", `/api/fleetlog/trips?date=${day}`, `/api/fleetlog/signins?date=${day}`, `/api/fleetlog/week?week=${c.thisWeek}`];
      const accRoute = `/api/accounts/timesheets/fleetlog?week=${c.thisWeek}`;
      const has = (k) => k === null || !!c.users[k];
      for (const who of ["MANAGER", "MANAGER_DIRECTOR", "ADMIN", "ADMIN_PLAIN", "OWNER"].filter(has)) for (const r of fleetRoutes) t.status(await keep(await c.get(r, who)), 200, `${who} ${r.split("?")[0]}`);
      for (const who of [null, "VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "COORDINATOR", "YARD", "OPS_AI"].filter(has))
        for (const r of fleetRoutes) { const x = await keep(await c.get(r, who)); t.ok([401, 403, 307, 302].includes(x.status), `${who ?? "no login"} refused ${r.split("?")[0]}`, x.status); }
      for (const who of ["ACCOUNTS", "ADMIN", "ADMIN_PLAIN"].filter(has)) t.status(await keep(await c.get(accRoute, who)), 200, `${who} accounts' Fleetlog marks`);
      for (const who of [null, "MANAGER", "MANAGER_DIRECTOR", "VIEWER", "TIMESHEETS", "DIRECTOR", "COORDINATOR", "YARD", "OPS_AI"].filter(has)) {
        const x = await keep(await c.get(accRoute, who));
        t.ok([401, 403, 307, 302].includes(x.status), `${who ?? "no login"} refused accounts' Fleetlog marks`, x.status);
      }
      for (const who of ["COORDINATOR", "VIEWER", "YARD"].filter(has)) {
        const x = await keep(await c.post("/api/fleetlog/refresh", who, {}));
        t.ok([401, 403].includes(x.status), `${who} refused Refresh now`, x.status);
      }
      const coordAtt = await c.text(`/api/attendance?date=${day}`, "COORDINATOR");
      // (the test trucks' own names contain "fleetlog" - look for the marks themselves)
      t.ok(coordAtt.status === 200 && !/Confirmed by Fleetlog|No Fleetlog trips|Check: Fleetlog|"badges"/.test(coordAtt.text), "the coordinator's Sign-ins data carries no Fleetlog marks", coordAtt.status);

      // ---- nothing changed ----
      t.ok((await rowsNow()) === before.rows, "the test sign-ins are exactly as they were (times, status, method, updatedAt)");
      t.ok((await counts()) === before.counts, "no AttendanceEdit, JobActual or TimesheetWeek row added");
      t.ok((await tsBody()) === before.ts, "the Timesheets week's lines for those sign-ins (hours included) are unchanged");
      const withMoney = replies.filter((x) => !noMoney(x));
      t.ok(withMoney.length === 0, `no "$" figure in any of the ${replies.length} Fleetlog replies`, `${withMoney.length} with $`);
      t.ok(!replies.some((x) => x.includes(token)), "the token is in no reply");
    } finally {
      await new Promise((r) => server.close(r));
      await db.siteAttendance.updateMany({ where: { id: { in: [...attIds] } }, data: { removedAt: new Date(), removedBy: "release-check", status: "REJECTED" } }).catch(() => {});
      await db.resource.updateMany({ where: { id: { in: [...Object.values(trucks), ...Object.values(people)].map((r) => r.id) } }, data: { active: false } }).catch(() => {});
    }
  },
};
