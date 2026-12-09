// Fleetlog (truck GPS), READ ONLY - the constitution's code-level guarantees and the matching rules. Fleetlog is a
// stand-in fetch throughout: no test ever reaches api.fleetlog.com.au. `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_PATHS, FleetlogRefused, FleetlogTooLarge, fleetlogGet, fleetlogRequest, fleetlogSetup, fleetlogUrl, MAX_BODY_BYTES, pathAllowed, readCapped, realFleetlogFetch, type FleetlogBudget, type FleetlogFetch,
} from "./client";
import { autoMatch, badgesFor, daysToPull, effectiveResource, FINAL_AFTER_MS, listOf, MAX_ID, readTrip, readTrips, readVehicle, sydneyDayBounds, truckRego } from "./rules";
import { isOperationsAi, mayReadAccountsMarks, mayUseFleetlog } from "./access";
import { BUILDING_AGENT_EMAIL } from "../session";

const TOKEN = "fl-test-token-0123456789abcdef";
const ENV = { FLEETLOG_TOKEN: TOKEN };
const budget = (over: Partial<FleetlogBudget> = {}): FleetlogBudget => ({ used: 0, perRun: 80, monthUsed: 0, monthCap: 3000, ...over });
const spy = (reply: { status: number; body: unknown } = { status: 200, body: { status: "Success", data: [] } }) => {
  const calls: { url: string; init: Parameters<FleetlogFetch>[1] }[] = [];
  const f: FleetlogFetch = async (url, init) => { calls.push({ url, init }); return { status: reply.status, text: async () => JSON.stringify(reply.body) }; };
  return { f, calls };
};

test("rule 1: anything but GET is refused in code, before any network call", async () => {
  for (const m of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "get", "TRACE"]) {
    const s = spy();
    await assert.rejects(fleetlogRequest(m, "vehicles", {}, { fetchImpl: s.f, env: ENV, budget: budget() }), FleetlogRefused, m);
    assert.equal(s.calls.length, 0, `${m}: no fetch`);
  }
  const s = spy();
  const r = await fleetlogGet("vehicles", {}, { fetchImpl: s.f, env: ENV, budget: budget() });
  assert.equal(r.ok, true);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].init.method, "GET");
  assert.equal(s.calls[0].init.redirect, "error", "redirects refused");
  assert.ok(s.calls[0].init.signal, "a timeout signal goes with every call");
});

test("rule 2: the one host, https, and only the allow-listed paths", async () => {
  for (const ok of ["vehicles", "vehicles/positions", "vehicles/12", "vehicles/12/position", "trips", "trips/34", "trips/34/coordinates", "usage"])
    assert.ok(pathAllowed(ok), ok);
  assert.equal(ALLOWED_PATHS.length, 8);
  const refused = [
    "users", "users/1", "places", "places/2", "sensors", "vehicles/1/sensors", "hooks", "subscriptions", "hooks/subscriptions", "token", "oauth/token",
    "applications", "applications/usage", "drivers", "vehicles/1/odometer", "trips/1/type", "/vehicles", "vehicles/", "vehicles/../users", "vehicles/abc",
    "vehicles?x=1", "https://evil.example/vehicles", "//evil.example/vehicles", "vehicles#x", "VEHICLES", "vehicles/1/position/x", "trips/1/coordinates/2",
  ];
  for (const p of refused) {
    const s = spy();
    assert.equal(pathAllowed(p), false, p);
    await assert.rejects(fleetlogGet(p, {}, { fetchImpl: s.f, env: ENV, budget: budget() }), FleetlogRefused, p);
    assert.equal(s.calls.length, 0, `${p}: no fetch`);
  }
  // Query parameters are allow-listed too.
  assert.throws(() => fleetlogUrl("trips", { access_token: "x" }), FleetlogRefused);
  assert.throws(() => fleetlogUrl("trips", { _method: "DELETE" }), FleetlogRefused);
  const u = new URL(fleetlogUrl("trips", { from_datetime: "2026-12-08T00:00:00+11:00", limit: 100, offset: 0 }));
  assert.equal(u.origin, "https://api.fleetlog.com.au");
  assert.equal(u.pathname, "/v2/trips");
  assert.equal(u.searchParams.get("from_datetime"), "2026-12-08T00:00:00+11:00", "the + of the offset survives (encoded)");
  const s = spy();
  await fleetlogGet("vehicles/positions", {}, { fetchImpl: s.f, env: ENV, budget: budget() });
  assert.ok(s.calls[0].url.startsWith("https://api.fleetlog.com.au/v2/vehicles/positions"));
});

test("rule 4: OFF without a token, or with FLEETLOG=off - no call at all", async () => {
  for (const env of [{}, { FLEETLOG_TOKEN: "" }, { FLEETLOG_TOKEN: "   " }, { FLEETLOG_TOKEN: TOKEN, FLEETLOG: "off" }, { FLEETLOG_TOKEN: TOKEN, FLEETLOG: "OFF" }]) {
    const s = spy();
    const r = await fleetlogGet("vehicles", {}, { fetchImpl: s.f, env, budget: budget() });
    assert.equal(r.ok, false);
    assert.ok(!r.ok && (r.type === "OFF" || r.type === "NOT_SET_UP"));
    assert.equal(s.calls.length, 0, JSON.stringify(Object.keys(env)));
  }
  assert.deepEqual(fleetlogSetup({ FLEETLOG_TOKEN: TOKEN }), { ok: true, token: TOKEN });
});

test("rule 4: the token goes only in the Authorization header - never in an error, a URL or a result", async () => {
  const leaky: FleetlogFetch = async () => ({ status: 401, text: async () => JSON.stringify({ error: "bad token", token: TOKEN, echo: `Bearer ${TOKEN}` }) });
  const r = await fleetlogGet("vehicles", {}, { fetchImpl: leaky, env: ENV, budget: budget() });
  assert.deepEqual(r, { ok: false, status: 401, type: "UNAUTHORIZED" }, "status + type only, the body is dropped");
  const thrower: FleetlogFetch = async () => { throw new Error(`connect failed for Bearer ${TOKEN}`); };
  const r2 = await fleetlogGet("vehicles", {}, { fetchImpl: thrower, env: ENV, budget: budget() });
  assert.deepEqual(r2, { ok: false, status: 0, type: "NETWORK" });
  assert.ok(!JSON.stringify([r, r2]).includes(TOKEN));
  try { await fleetlogRequest("POST", "vehicles", {}, { fetchImpl: spy().f, env: ENV, budget: budget() }); } catch (e) { assert.ok(!String((e as Error).message).includes(TOKEN)); }
  const s = spy();
  await fleetlogGet("trips", { limit: 1 }, { fetchImpl: s.f, env: ENV, budget: budget() });
  assert.equal(s.calls[0].init.headers.Authorization, `Bearer ${TOKEN}`);
  assert.ok(!s.calls[0].url.includes(TOKEN));
  // Nothing in the client logs.
  const logged: string[] = [];
  const orig = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); };
  try { await fleetlogGet("vehicles", {}, { fetchImpl: leaky, env: ENV, budget: budget() }); } finally { [console.log, console.error, console.warn] = orig; }
  assert.ok(!logged.join("\n").includes(TOKEN));
});

test("error types, 429, bad JSON, and the request budget", async () => {
  for (const [status, type] of [[404, "NOT_FOUND"], [429, "RATE_LIMITED"], [500, "SERVER"], [400, "BAD_REQUEST"], [403, "UNAUTHORIZED"]] as const) {
    const r = await fleetlogGet("vehicles", {}, { fetchImpl: spy({ status, body: {} }).f, env: ENV, budget: budget() });
    assert.deepEqual(r, { ok: false, status, type });
  }
  const notJson: FleetlogFetch = async () => ({ status: 200, text: async () => "<html>" });
  assert.deepEqual(await fleetlogGet("vehicles", {}, { fetchImpl: notJson, env: ENV, budget: budget() }), { ok: false, status: 200, type: "BAD_RESPONSE" });
  const b = budget({ perRun: 2 });
  const s = spy();
  for (let i = 0; i < 3; i++) await fleetlogGet("vehicles", {}, { fetchImpl: s.f, env: ENV, budget: b });
  assert.equal(s.calls.length, 2, "the per-run budget stops the third call");
  const m = spy();
  const r = await fleetlogGet("vehicles", {}, { fetchImpl: m.f, env: ENV, budget: budget({ monthUsed: 3000 }) });
  assert.deepEqual(r, { ok: false, status: 0, type: "BUDGET" });
  assert.equal(m.calls.length, 0, "the monthly cap stops it before any call");
});

test("Sydney day bounds carry the right offset, daylight saving included", () => {
  assert.deepEqual([sydneyDayBounds("2026-12-08").from, sydneyDayBounds("2026-12-08").to], ["2026-12-08T00:00:00+11:00", "2026-12-08T23:59:59+11:00"]);
  assert.deepEqual([sydneyDayBounds("2026-07-01").from, sydneyDayBounds("2026-07-01").to], ["2026-07-01T00:00:00+10:00", "2026-07-01T23:59:59+10:00"]);
  // DST starts Sun 4 Oct 2026 (2am -> 3am): midnight +10, end of day +11. Ends Sun 4 Apr 2027: midnight +11, end +10.
  assert.deepEqual([sydneyDayBounds("2026-10-04").from, sydneyDayBounds("2026-10-04").to], ["2026-10-04T00:00:00+10:00", "2026-10-04T23:59:59+11:00"]);
  assert.deepEqual([sydneyDayBounds("2027-04-04").from, sydneyDayBounds("2027-04-04").to], ["2027-04-04T00:00:00+11:00", "2027-04-04T23:59:59+10:00"]);
  const b = sydneyDayBounds("2026-12-08");
  assert.equal(new Date(b.startMs).toISOString(), "2026-12-07T13:00:00.000Z");
  assert.equal(b.endMs - b.startMs, 86_400_000 - 1);
  const dst = sydneyDayBounds("2026-10-04");
  assert.equal(dst.endMs - dst.startMs, 23 * 3_600_000 - 1, "the DST-start day is 23 hours long");
});

test("reading Fleetlog's answers defensively", () => {
  assert.deepEqual(listOf({ status: "Success", data: [1] }), [1]);
  assert.deepEqual(listOf([2]), [2]);
  assert.equal(listOf({ status: "Success" }), null);
  assert.deepEqual(readVehicle({ id: 2, name: "Tipper‮ - CN03RK", licence: "cn-03 rk", driver: { id: 4 } }), { fleetlogId: 2, name: "Tipper - CN03RK", licence: "cn-03 rk" });
  assert.equal(readVehicle({ name: "no id" }), null);
  const t = readTrip({
    id: 174705, vehicle: { id: 2, name: "Truck" }, distance: 129.3, time: 15871, idling_time: 401, finished: true,
    start_datetime: "2015-01-29T15:11:21.000Z", end_datetime: "2015-01-29T19:35:52.000Z",
    start_position: { datetime: "2015-01-29T15:11:22.000Z", address: "1 Start St", latitude: -33.8, longitude: 151.2 },
    last_position: { datetime: "2015-01-29T19:35:50.000Z", address: "2 End Rd" },
  })!;
  assert.equal(t.startAt.toISOString(), "2015-01-29T15:11:22.000Z", "start_position wins over the deprecated top-level time");
  assert.equal(t.endAt!.toISOString(), "2015-01-29T19:35:50.000Z");
  assert.equal(t.startAddress, "1 Start St");
  assert.equal(t.driveSeconds, 15871);
  assert.ok(!("latitude" in t) && !("longitude" in t), "no coordinates kept");
  const open = readTrip({ id: 9, vehicle: { id: 2 }, start_datetime: "2026-12-08T20:00:00.000Z", end_datetime: null, finished: false })!;
  assert.equal(open.endAt, null);
  assert.equal(readTrip({ id: 9, vehicle: { id: 2 } }), null, "no start time -> not kept");
  assert.equal(readTrip({ id: "x", vehicle: { id: 2 }, start_datetime: "2026-12-08T20:00:00Z" }), null);
});

test("Fleetlog vehicles match our trucks by rego - exactly one, or not at all; the office's choice wins", () => {
  const trucks = [
    { id: "t1", identifier: "CN03RK", name: "Tipper - CN03RK" },
    { id: "t2", identifier: null, name: "Hook Truck - XO20TL" },
    { id: "t3", identifier: "DD50LV", name: "Tipper A" },
    { id: "t4", identifier: "DD50LV", name: "Tipper B" },
  ];
  assert.equal(truckRego(trucks[1]), "XO20TL");
  assert.equal(autoMatch({ licence: "cn-03 rk", name: "x" }, trucks), "t1");
  assert.equal(autoMatch({ licence: null, name: "Hook - XO20TL" }, trucks), "t2");
  assert.equal(autoMatch({ licence: "DD50LV", name: "x" }, trucks), null, "two trucks with that rego -> the office decides");
  assert.equal(autoMatch({ licence: "ZZ99ZZ", name: "x" }, trucks), null);
  assert.equal(effectiveResource({ autoResourceId: "t1", overrideResourceId: null }), "t1");
  assert.equal(effectiveResource({ autoResourceId: "t1", overrideResourceId: "t3" }), "t3");
  assert.equal(effectiveResource({ autoResourceId: "t1", overrideResourceId: "NONE" }), null);
});

const at = (hhmm: string, day = "2026-12-08") => { const [h, m] = hhmm.split(":").map(Number); return new Date(sydneyDayBounds(day).startMs + (h * 60 + m) * 60_000); };
const dayEnd = new Date(sydneyDayBounds("2026-12-08").endMs);

test("matching: both ends within 15 min -> Confirmed; else Check with the truck's times; no trips; still on", () => {
  const trips = [{ startAt: at("06:40"), endAt: at("09:00") }, { startAt: at("10:00"), endAt: at("15:10") }];
  let b = badgesFor([{ id: "a", signInAt: at("06:30"), signOutAt: at("15:20") }], trips, dayEnd);
  assert.deepEqual(b.get("a"), { status: "CONFIRMED", text: "Confirmed by Fleetlog", on: "6:40 am", off: "3:10 pm" });
  b = badgesFor([{ id: "a", signInAt: at("06:00"), signOutAt: at("15:20") }], trips, dayEnd);
  assert.equal(b.get("a")!.status, "CHECK");
  assert.equal(b.get("a")!.text, "Check: Fleetlog truck on 6:40 am - off 3:10 pm");
  b = badgesFor([{ id: "a", signInAt: at("06:30"), signOutAt: at("17:00") }], trips, dayEnd);
  assert.equal(b.get("a")!.status, "CHECK", "the sign-out end is out by more than 15 min");
  b = badgesFor([{ id: "a", signInAt: at("06:30"), signOutAt: at("15:20") }], [], dayEnd);
  assert.deepEqual(b.get("a"), { status: "NO_TRIPS", text: "No Fleetlog trips", on: null, off: null });
  b = badgesFor([{ id: "a", signInAt: at("06:35"), signOutAt: null }], trips, dayEnd);
  assert.equal(b.get("a")!.status, "OPEN");
  b = badgesFor([{ id: "a", signInAt: at("05:00"), signOutAt: null }], trips, dayEnd);
  assert.equal(b.get("a")!.status, "CHECK");
  // Exactly 15 minutes is still within.
  b = badgesFor([{ id: "a", signInAt: at("06:25"), signOutAt: at("15:25") }], trips, dayEnd);
  assert.equal(b.get("a")!.status, "CONFIRMED");
});

test("matching: two drivers on one truck in a day share its trips by time", () => {
  const trips = [{ startAt: at("06:05"), endAt: at("11:50") }, { startAt: at("12:10"), endAt: at("17:55") }];
  const b = badgesFor([
    { id: "am", signInAt: at("06:00"), signOutAt: at("12:00") },
    { id: "pm", signInAt: at("12:05"), signOutAt: at("18:00") },
  ], trips, dayEnd);
  assert.equal(b.get("am")!.status, "CONFIRMED");
  assert.equal(b.get("pm")!.status, "CONFIRMED");
});

test("which days a pull reads", () => {
  assert.deepEqual(daysToPull("2026-12-09", new Set(["2026-12-06", "2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02"]), { includeToday: false }), ["2026-12-08", "2026-12-07"]);
  assert.deepEqual(daysToPull("2026-12-09", new Set(), { includeToday: true }).length, 8);
});

test("rule 5: who sees Fleetlog - Managers / Admins, accounts' marks; never Operations AI or anyone else", () => {
  const u = (role: string, email = `x-${role}@loboscontracting.com.au`) => ({ role, email });
  assert.ok(mayUseFleetlog(u("MANAGER")) && mayUseFleetlog(u("ADMIN")));
  for (const r of ["VIEWER", "COORDINATOR", "YARD", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "SOMETHING"]) assert.equal(mayUseFleetlog(u(r)), false, r);
  assert.ok(isOperationsAi({ email: BUILDING_AGENT_EMAIL.toUpperCase() }));
  assert.equal(mayUseFleetlog(u("MANAGER", BUILDING_AGENT_EMAIL)), false, "the Building Agent login is a MANAGER - still refused");
  assert.ok(mayReadAccountsMarks(u("ACCOUNTS")) && mayReadAccountsMarks(u("ADMIN")));
  for (const r of ["MANAGER", "VIEWER", "COORDINATOR", "YARD", "TIMESHEETS", "DIRECTOR"]) assert.equal(mayReadAccountsMarks(u(r)), false, r);
});

test("FL-001: a date-time with no offset, or a space for the T, isn't read - the row is counted, and the day can't say 'no trips'", () => {
  const row = (start: string) => ({ id: 7, vehicle: { id: 2 }, start_datetime: start, end_datetime: null, finished: false });
  assert.equal(readTrip(row("2026-12-08T07:00:00")), null, "no offset (would be the server's local time)");
  assert.equal(readTrip(row("2026-12-08 07:00:00Z")), null, "space instead of T");
  assert.equal(readTrip(row("2026-12-08 07:00:00+11:00")), null);
  assert.equal(readTrip(row("2026-12-08T07:00")), null);
  assert.ok(readTrip(row("2026-12-08T07:00:00Z")));
  assert.ok(readTrip(row("2026-12-08T07:00:00.123+11:00")));
  assert.ok(readTrip(row("2026-12-08T07:00-05:30")));
  const r = readTrips([row("2026-12-08T07:00:00Z"), row("2026-12-08T07:00:00"), row("2026-12-08 07:00:00Z"), "junk", null]);
  assert.equal(r.trips.length, 1);
  assert.equal(r.unreadable, 4);
  const b = badgesFor([{ id: "a", signInAt: at("06:30"), signOutAt: at("15:20") }], [], dayEnd, 15, true);
  assert.deepEqual(b.get("a"), { status: "UNCLEAR", text: "Fleetlog data unclear", on: null, off: null }, "a day with unreadable rows never says No Fleetlog trips");
  const c = badgesFor([{ id: "a", signInAt: at("06:30"), signOutAt: at("15:20") }], [{ startAt: at("06:40"), endAt: at("15:10") }], dayEnd, 15, true);
  assert.equal(c.get("a")!.status, "CONFIRMED", "trips that were read still match");
});

test("FL-011: on a day with unreadable rows, Check and still-on marks say the data is unclear; Confirmed doesn't", () => {
  const trip = [{ startAt: at("06:40"), endAt: at("15:10") }];
  // Signed out 2 h after the last readable trip: the missing part could be in the unreadable rows.
  const late = { id: "a", signInAt: at("06:30"), signOutAt: at("17:10") };
  const u = badgesFor([late], trip, dayEnd, 15, true).get("a")!;
  assert.equal(u.status, "CHECK");
  assert.match(u.text, /unclear/);
  assert.equal(u.text, `Check: Fleetlog truck on ${u.on} - off ${u.off} (Fleetlog data unclear)`);
  const clean = badgesFor([late], trip, dayEnd, 15, false).get("a")!;
  assert.equal(clean.status, "CHECK");
  assert.doesNotMatch(clean.text, /unclear/, "a clean day's Check is unchanged");
  const openOk = badgesFor([{ id: "b", signInAt: at("06:30"), signOutAt: null }], trip, dayEnd, 15, true).get("b")!;
  assert.equal(openOk.status, "OPEN");
  assert.match(openOk.text, /\(no sign-out yet\) \(Fleetlog data unclear\)$/);
  const openOut = badgesFor([{ id: "c", signInAt: at("05:00"), signOutAt: null }], trip, dayEnd, 15, true).get("c")!;
  assert.equal(openOut.status, "CHECK");
  assert.match(openOut.text, /unclear/);
  const ok = badgesFor([{ id: "d", signInAt: at("06:30"), signOutAt: at("15:20") }], trip, dayEnd, 15, true).get("d")!;
  assert.deepEqual([ok.status, ok.text], ["CONFIRMED", "Confirmed by Fleetlog"]);
});

test("FL-005: ids over 2147483647 (the database's Int) aren't read - the row is unreadable", () => {
  const row = (id: unknown, veh: unknown) => ({ id, vehicle: { id: veh }, start_datetime: "2026-12-08T07:00:00Z" });
  assert.equal(MAX_ID, 2147483647);
  assert.ok(readTrip(row(2147483647, 2)));
  assert.equal(readTrip(row(2147483648, 2)), null);
  assert.equal(readTrip(row("2147483648", 2)), null);
  assert.equal(readTrip(row(5, 2147483648)), null, "a vehicle id too");
  assert.equal(readVehicle({ id: 2147483648, name: "x" }), null);
  assert.equal(readTrips([row(2147483648, 2), row(9, 2)]).unreadable, 1);
});

test("FL-002: yesterday and the day before are always read again, even when marked complete", () => {
  const all = new Set(["2026-12-08", "2026-12-07", "2026-12-06", "2026-12-05", "2026-12-04", "2026-12-03", "2026-12-02"]);
  assert.deepEqual(daysToPull("2026-12-09", all, { includeToday: false }), ["2026-12-08", "2026-12-07"]);
  assert.deepEqual(daysToPull("2026-12-09", all, { includeToday: true }), ["2026-12-09", "2026-12-08", "2026-12-07"]);
  assert.deepEqual(daysToPull("2026-12-09", new Set(["2026-12-05"]), { includeToday: false }), ["2026-12-08", "2026-12-07", "2026-12-06", "2026-12-04", "2026-12-03", "2026-12-02"]);
  assert.equal(FINAL_AFTER_MS, 24 * 3_600_000);
});

test("FL-008: an answer over 5 MB is never parsed - TOO_LARGE; the real fetch stops reading at the cap", async () => {
  const big: FleetlogFetch = async () => ({ status: 200, text: async () => "[" + "1,".repeat(MAX_BODY_BYTES / 2) + "1]" });
  assert.deepEqual(await fleetlogGet("vehicles", {}, { fetchImpl: big, env: ENV, budget: budget() }), { ok: false, status: 200, type: "TOO_LARGE" });
  const capped: FleetlogFetch = async () => ({ status: 200, text: async () => { throw new FleetlogTooLarge(); } });
  assert.deepEqual(await fleetlogGet("vehicles", {}, { fetchImpl: capped, env: ENV, budget: budget() }), { ok: false, status: 200, type: "TOO_LARGE" });
  // readCapped stops reading one chunk past the cap.
  let pulled = 0;
  const stream = new ReadableStream<Uint8Array>({ pull(c) { pulled++; if (pulled > 20) return c.close(); c.enqueue(new Uint8Array(1024 * 1024)); } });
  await assert.rejects(readCapped(new Response(stream)), (e: Error) => e.name === "FleetlogTooLarge");
  assert.ok(pulled <= 8, `stopped reading early (${pulled} chunks)`);
  assert.equal(await readCapped(new Response('{"data":[]}')), '{"data":[]}');
  // The real fetch adapter uses it (global fetch stood in - nothing leaves this machine).
  const orig = globalThis.fetch;
  globalThis.fetch = (async () => new Response(new Uint8Array(MAX_BODY_BYTES + 10))) as typeof fetch;
  try {
    const r = await fleetlogGet("vehicles", {}, { fetchImpl: realFleetlogFetch, env: ENV, budget: budget() });
    assert.deepEqual(r, { ok: false, status: 200, type: "TOO_LARGE" });
  } finally { globalThis.fetch = orig; }
});
