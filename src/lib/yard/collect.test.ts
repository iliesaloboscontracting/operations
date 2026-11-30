// Yard collections (Ilies, 30 Nov 2026: "approve the collection plan") - the plain rules and the conditional moves.
// The owner alone allocates; only the allocated person's link acts; Delivered needs Collected and a photo; every move
// is conditional on the status and person read; self-collect still works with nobody allocated; alerts and notes
// carry no amount. `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SiteRequest } from "@prisma/client";
import {
  ALERT_GAP_MS, alertAllowed, allocateError, allocatedCollectError, cleanNote, collectAlertsOn, collectionRemovedAlert, collectorActionError,
  collectorChoices, deliveredAlert, mayAllocate, newCollectionAlert, ownerDeliveredAlert, photoFileOf, unallocateError,
} from "./collect";
import { ALLOWED_ON_THE_WAY, ON_THE_WAY, adminBlockedByYard, groupYardJobs, isWithYard, leftTheYard, onYardList } from "./rules";
import { OPEN_STATUSES, STATUS_FOR_OFFICE, STATUS_FOR_SITE } from "../requestTypes";
import { OWNER_EMAIL } from "../owner";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "yard-collect-test-"));
process.env.TOOL_PHOTO_DIR = dir;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

// ---------- who allocates ----------

test("allocation is the owner's only - Admins, Managers, the Building Agent, the coordinator and the yard are refused", () => {
  assert.equal(mayAllocate({ email: OWNER_EMAIL }), true);
  assert.equal(mayAllocate({ email: OWNER_EMAIL.toUpperCase() }), true, "known by email, any case");
  for (const email of ["nick@loboscontracting.com.au", "yoel@loboscontracting.com.au", "iliesa+agent@loboscontracting.com.au", "alex@loboscontracting.com.au", "yard@loboscontracting.com.au", "", null])
    assert.equal(mayAllocate({ email }), false, String(email));
  assert.equal(mayAllocate(null), false);
});

test("allocate / change only while READY and not collected; refused once collected", () => {
  assert.equal(allocateError({ status: "READY", collectorId: null, collectedAt: null }), null);
  assert.equal(allocateError({ status: "READY", collectorId: "p1", collectedAt: null }), null, "re-allocating before Collected is fine");
  assert.match(allocateError({ status: ON_THE_WAY, collectorId: "p1", collectedAt: new Date() })!, /already been collected/);
  assert.match(allocateError({ status: "DONE", collectorId: "p1", collectedAt: new Date() })!, /already been collected/);
  assert.match(allocateError({ status: "YARD" })!, /isn't ready yet/);
  for (const s of ["SEEN", "DONE", "DECLINED", "CANCELLED"]) assert.ok(allocateError({ status: s }), s);
  assert.match(unallocateError({ status: "READY", collectorId: null })!, /Nobody/);
  assert.equal(unallocateError({ status: "READY", collectorId: "p1" }), null);
  assert.ok(unallocateError({ status: ON_THE_WAY, collectorId: "p1", collectedAt: new Date() }));
});

// ---------- who acts ----------

test("only the allocated person's link may act; Delivered only after Collected", () => {
  const ready = { status: "READY", collectorId: "p1" };
  const way = { status: ON_THE_WAY, collectorId: "p1" };
  assert.equal(collectorActionError("COLLECTED", ready, "p1"), null);
  assert.deepEqual(collectorActionError("COLLECTED", ready, "p2"), { error: "Not found.", status: 404 }, "someone else's link: 404");
  assert.deepEqual(collectorActionError("COLLECTED", { status: "READY", collectorId: null }, "p1"), { error: "Not found.", status: 404 }, "nobody allocated: 404");
  assert.equal(collectorActionError("DELIVERED", ready, "p1")?.status, 409, "Delivered before Collected");
  assert.match(collectorActionError("DELIVERED", ready, "p1")!.error, /Collected first/);
  assert.equal(collectorActionError("DELIVERED", way, "p1"), null);
  assert.equal(collectorActionError("COLLECTED", way, "p1")?.status, 409, "Collected twice");
  assert.equal(collectorActionError("DELIVERED", { status: "DONE", collectorId: "p1" }, "p1")?.status, 409, "Delivered twice");
  assert.equal(collectorActionError("PICKED", ready, "p1")?.status, 400);
});

test("self-collect still works when unallocated, and is refused once someone is allocated", () => {
  assert.equal(allocatedCollectError({ collectorId: null }), null);
  assert.match(allocatedCollectError({ collectorId: "p1", collectorName: "Sam Driver" })!, /allocated to Sam Driver/);
});

// ---------- the note ----------

test("the Delivered note: optional, 200 characters, never an amount", () => {
  assert.deepEqual(cleanNote(undefined), { note: null });
  assert.deepEqual(cleanNote("   "), { note: null });
  assert.deepEqual(cleanNote("  left with  Sam at the gate "), { note: "left with Sam at the gate" });
  for (const bad of ["cost $40 extra", "$ 40", "paid ＄40", "about $", "﹩5"]) assert.ok("error" in cleanNote(bad), bad);
  assert.ok("error" in cleanNote("x".repeat(201)));
  assert.deepEqual(cleanNote("x".repeat(200)), { note: "x".repeat(200) });
  assert.ok("error" in cleanNote(42));
});

// ---------- alerts ----------

test("alert texts are amount-free - a $ in the request text becomes plain words", () => {
  const r = { number: 12, summary: "2 x 9in grinder", siteLabel: "Myers St" };
  assert.deepEqual(newCollectionAlert(r), { title: "New collection - R-0012", body: "New collection: 2 x 9in grinder for Myers St" });
  assert.equal(deliveredAlert(r).body, "Your 2 x 9in grinder for Myers St has been delivered");
  const priced = { number: 12, summary: "grinder about $150", siteLabel: "Job $9000" };
  for (const a of [newCollectionAlert(priced), collectionRemovedAlert(priced), deliveredAlert(priced), ownerDeliveredAlert(priced, "Sam $5")])
    assert.ok(!/\$/.test(a.title + a.body), JSON.stringify(a));
  assert.equal(collectAlertsOn({}), true);
  assert.equal(collectAlertsOn({ YARD_COLLECT_ALERTS: " OFF " }), false, "kill switch");
});

test("alerts are rate-limited: the same one at most every 2 minutes", () => {
  const m = new Map<string, number>();
  assert.equal(alertAllowed(m, "new:r1:p1", 1000), true);
  assert.equal(alertAllowed(m, "new:r1:p1", 1000 + ALERT_GAP_MS - 1), false);
  assert.equal(alertAllowed(m, "new:r1:p2", 1000), true, "another person");
  assert.equal(alertAllowed(m, "new:r1:p1", 1000 + ALERT_GAP_MS), true);
});

// ---------- the picker, the photos, the list ----------

test("collector choices: names and link kinds, one per person and kind, never a token", () => {
  const out = collectorChoices([
    { kind: "DRIVER", resource: { id: "p2", name: "Zac" } },
    { kind: "SUPERVISOR", resource: { id: "p1", name: "Amy" } },
    { kind: "SUPERVISOR", resource: { id: "p1", name: "Amy" } },
    { kind: "DRIVER", resource: { id: "p1", name: "Amy" } },
    { kind: "HANDOVER", resource: { id: "p3", name: "Hal" } },
    { kind: "DRIVER", resource: null },
  ]);
  assert.deepEqual(out.map((c) => c.label), ["Amy (driver)", "Amy (supervisor)", "Zac (driver)"]);
  assert.deepEqual(Object.keys(out[0]).sort(), ["id", "kind", "label", "name"]);
});

test("photoFileOf picks the right photo", () => {
  const r = { photoFile: "a", readyPhotoFile: "b", collectedPhotoFile: "c", deliveredPhotoFile: "d" };
  assert.deepEqual([null, "request", "ready", "collected", "delivered", "x"].map((w) => photoFileOf(r, w)), ["a", "a", "b", "c", "d", "a"]);
  assert.equal(photoFileOf(null, "ready"), null);
});

test("statuses: ON_THE_WAY is open but not with the yard; the list shows on the way and delivered", () => {
  assert.ok(OPEN_STATUSES.includes(ON_THE_WAY));
  assert.equal(isWithYard(ON_THE_WAY), false);
  assert.ok(STATUS_FOR_SITE[ON_THE_WAY] && STATUS_FOR_OFFICE[ON_THE_WAY]);
  assert.equal(leftTheYard({ status: "DONE", outcome: "Delivered" }), true);
  assert.equal(leftTheYard({ status: "DONE", outcome: "Booked Coates" }), false);
  const now = new Date("2026-11-30T00:00:00Z");
  const yardAt = new Date("2026-11-28T00:00:00Z");
  assert.equal(onYardList({ status: ON_THE_WAY, outcome: null, doneAt: null, yardAt }, now), true);
  assert.equal(onYardList({ status: "DONE", outcome: "Delivered", doneAt: "2026-11-29T00:00:00Z", yardAt }, now), true);
  assert.equal(onYardList({ status: "DONE", outcome: "Delivered", doneAt: "2026-11-01T00:00:00Z", yardAt }, now), false);
  const row = (status: string, extra = {}) => ({ status, neededBy: "2026-11-30T20:00:00Z", site: "Myers", priority: "HIGH", ...extra });
  const g = groupYardJobs([row("READY"), row(ON_THE_WAY, { collectedAt: "2026-11-29T01:00:00Z" }), row("DONE", { deliveredAt: "2026-11-29T05:00:00Z" })], now);
  assert.equal(g.open, 1);
  assert.equal(g.onTheWay.length, 1);
  assert.equal(g.collected.length, 1);
  // Admins wait while it's on the way - only reminders work.
  for (const a of ["APPROVE", "MINE", "ASK", "DONE", "DECLINE", "REOPEN", "PULL_BACK", "SEND_TO_YARD", "COLLECTED"]) assert.ok(adminBlockedByYard(a, ON_THE_WAY), a);
  for (const a of ALLOWED_ON_THE_WAY) assert.equal(adminBlockedByYard(a, ON_THE_WAY), null, a);
});

// ---------- the moves (conditional - YD-003) ----------

const reqRow = (over: Partial<SiteRequest> = {}) =>
  ({ id: "r1", number: 12, status: "READY", kind: "TOOLS", summary: "grinder", siteLabel: "Myers", siteLinkId: "l1", yardAt: new Date(), collectorId: null, collectorKind: null, collectorName: null, collectedAt: null, ...over }) as unknown as SiteRequest;
// A stand-in database: `count` rows matched (0 = it moved on in between). Records every where / data asked.
function fakeDb(count: number, after: Partial<SiteRequest> = {}) {
  const calls: { where: Record<string, unknown>; data: Record<string, unknown> }[] = [];
  const db = {
    siteRequest: {
      updateMany: async (a: { where: Record<string, unknown>; data: Record<string, unknown> }) => { calls.push(a); return { count }; },
      findUnique: async () => reqRow({ ...(calls[0]?.data as Partial<SiteRequest>), ...after }),
    },
  };
  return { db: db as never, calls };
}
const quiet = () => {
  const events: string[] = [], alerts: string[] = [];
  return {
    events, alerts,
    d: {
      linksOf: async (id: string) => (id === "p-none" ? [] : [{ id: `link-${id}`, resource: { name: id === "p1" ? "Sam Driver" : "Amy Lead" } }]),
      record: async (_id: string, action: string) => { events.push(action); },
      alert: async (_r: SiteRequest, personId: string, _m: unknown, what: string) => { alerts.push(`${what}:${personId}`); },
      photosToday: async () => 0,
      afterCollected: async () => { alerts.push("collected"); },
      afterDelivered: async () => { alerts.push("delivered"); },
    },
  };
};

test("allocate: conditional on READY and not collected; reallocation before Collected tells both people", async () => {
  const { allocate } = await import("./collectStore");
  const q = quiet();
  const f = fakeDb(1);
  const out = await allocate(reqRow(), { collectorId: "p1", kind: "DRIVER" }, "Iliesa", f.db, q.d);
  assert.ok("request" in out);
  // YC-004: conditional on the collector read too (nobody, here).
  assert.deepEqual(f.calls[0].where, { id: "r1", status: "READY", collectedAt: null, collectorId: null });
  assert.equal(f.calls[0].data.collectorName, "Sam Driver");
  assert.deepEqual(q.events, ["ALLOCATED"]);
  assert.deepEqual(q.alerts, ["new:p1"]);
  // Change who, before it's collected.
  const q2 = quiet();
  const f2 = fakeDb(1);
  const again = await allocate(reqRow({ collectorId: "p1", collectorKind: "DRIVER", collectorName: "Sam Driver" }), { collectorId: "p2", kind: "SUPERVISOR" }, "Iliesa", f2.db, q2.d);
  assert.ok("request" in again);
  assert.deepEqual(q2.alerts, ["new:p2", "removed:p1"]);
  // The same person again: no change, no event, no alert.
  const q3 = quiet();
  const f3 = fakeDb(1);
  await allocate(reqRow({ collectorId: "p1", collectorKind: "DRIVER" }), { collectorId: "p1", kind: "DRIVER" }, "Iliesa", f3.db, q3.d);
  assert.equal(f3.calls.length, 0);
  assert.deepEqual(q3.events, []);
});

test("allocate: refused after Collected, for someone with no live link, and 409 when it moved on", async () => {
  const { allocate } = await import("./collectStore");
  const q = quiet();
  const f = fakeDb(1);
  assert.equal(((await allocate(reqRow({ status: ON_THE_WAY, collectorId: "p1", collectedAt: new Date() }), { collectorId: "p2", kind: "DRIVER" }, "Iliesa", f.db, q.d)) as { status: number }).status, 409);
  assert.equal(((await allocate(reqRow(), { collectorId: "p-none", kind: "DRIVER" }, "Iliesa", f.db, q.d)) as { status: number }).status, 400);
  assert.equal(((await allocate(reqRow(), { collectorId: "p1", kind: "HANDOVER" }, "Iliesa", f.db, q.d)) as { status: number }).status, 400);
  assert.equal(f.calls.length, 0, "refusals never reach the database");
  const moved = fakeDb(0);
  assert.deepEqual(await allocate(reqRow(), { collectorId: "p1", kind: "DRIVER" }, "Iliesa", moved.db, q.d), { error: "It changed - reload the list.", status: 409 });
  assert.deepEqual(q.events, [], "nothing recorded, nobody alerted");
  assert.deepEqual(q.alerts, []);
});

test("unallocate: conditional on the same person still allocated", async () => {
  const { unallocate } = await import("./collectStore");
  const q = quiet();
  const f = fakeDb(0);
  const out = await unallocate(reqRow({ collectorId: "p1", collectorName: "Sam Driver" }), "Iliesa", f.db, q.d);
  assert.equal((out as { status: number }).status, 409);
  assert.deepEqual(f.calls[0].where, { id: "r1", status: "READY", collectedAt: null, collectorId: "p1" });
  assert.deepEqual(q.events, []);
});

test("Collected and Delivered: conditional on status + person, so a second tap (or a change of who) gets 409", async () => {
  const { collectorAct } = await import("./collectStore");
  const who = { id: "p1", name: "Sam Driver" };
  const q = quiet();
  const c = fakeDb(0);
  assert.equal(((await collectorAct(reqRow({ collectorId: "p1" }), who, "COLLECTED", {}, c.db, q.d)) as { status: number }).status, 409);
  assert.deepEqual(c.calls[0].where, { id: "r1", status: "READY", collectorId: "p1" });
  const d = fakeDb(0);
  assert.equal(((await collectorAct(reqRow({ status: ON_THE_WAY, collectorId: "p1" }), who, "DELIVERED", { photo: PNG }, d.db, q.d)) as { status: number }).status, 409);
  assert.deepEqual(d.calls[0].where, { id: "r1", status: ON_THE_WAY, collectorId: "p1" });
  assert.deepEqual(fs.readdirSync(dir), [], "the photo saved for a Delivered that didn't happen is removed");
  assert.deepEqual(q.events, []);
  assert.deepEqual(q.alerts, []);
});

test("Collected (optional photo) moves it ON_THE_WAY; Delivered needs a photo and closes it DONE / Delivered", async () => {
  const { collectorAct } = await import("./collectStore");
  const who = { id: "p1", name: "Sam Driver" };
  const q = quiet();
  const c = fakeDb(1);
  const col = await collectorAct(reqRow({ collectorId: "p1" }), who, "COLLECTED", {}, c.db, q.d);
  assert.ok("request" in col);
  assert.equal(c.calls[0].data.status, ON_THE_WAY);
  assert.equal(c.calls[0].data.collectedBy, "Sam Driver");
  assert.equal(c.calls[0].data.collectedPhotoFile, null);
  const way = reqRow({ status: ON_THE_WAY, collectorId: "p1" });
  const none = fakeDb(1);
  assert.deepEqual(await collectorAct(way, who, "DELIVERED", { note: "at the gate" }, none.db, q.d), { error: "Take a photo of it on site first.", status: 400 });
  assert.equal((await collectorAct(way, who, "DELIVERED", { photo: PNG, note: "they paid $40" }, none.db, q.d) as { status: number }).status, 400, "money in the note");
  assert.equal((await collectorAct(way, who, "DELIVERED", { photo: "data:image/png;base64,bm90IGEgcGhvdG8=" }, none.db, q.d) as { status: number }).status, 400, "not really a photo");
  assert.equal(none.calls.length, 0);
  const capped = await collectorAct(way, who, "DELIVERED", { photo: PNG }, none.db, { ...q.d, photosToday: async () => 60 });
  assert.equal((capped as { status: number }).status, 429, "the daily photo cap");
  const dl = fakeDb(1);
  const del = await collectorAct(way, who, "DELIVERED", { photo: PNG, note: "left with Sam at the gate" }, dl.db, q.d);
  assert.ok("request" in del);
  assert.equal(dl.calls[0].data.status, "DONE");
  assert.equal(dl.calls[0].data.outcome, "Delivered");
  assert.equal(dl.calls[0].data.deliveredNote, "left with Sam at the gate");
  assert.ok(typeof dl.calls[0].data.deliveredPhotoFile === "string");
  assert.deepEqual(q.events, ["COLLECTED", "DELIVERED"]);
  assert.deepEqual(q.alerts, ["collected", "delivered"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("self-collect / the yard's Collected: refused while allocated, conditional on nobody allocated otherwise", async () => {
  const { applyYardAction } = await import("./store");
  const f = fakeDb(0);
  const out = await applyYardAction(reqRow({ collectorId: "p1", collectorName: "Sam Driver" }), "COLLECTED", { by: "Tom" }, f.db);
  assert.equal((out as { status: number }).status, 409);
  assert.match((out as { error: string }).error, /allocated to Sam Driver/);
  assert.equal(f.calls.length, 0);
  const g = fakeDb(0);
  await applyYardAction(reqRow(), "COLLECTED", { by: "Tom" }, g.db);
  assert.deepEqual(g.calls[0].where, { id: "r1", status: "READY", collectorId: null });
});

test("a supervisor can't cancel one that's on its way", async () => {
  const { cancelFromLink, ON_ITS_WAY } = await import("./store");
  const f = fakeDb(1);
  const out = await cancelFromLink(reqRow({ status: ON_THE_WAY, collectorId: "p1" }), "Tom", null, f.db, (async () => ({})) as never);
  assert.deepEqual(out, { error: ON_ITS_WAY, status: 409 });
  assert.equal(f.calls.length, 0);
  // Cancelling a READY one that was allocated takes the allocation off in the same move.
  const g = fakeDb(1);
  await cancelFromLink(reqRow({ collectorId: "p1" }), "Tom", null, g.db, (async () => ({})) as never);
  assert.equal(g.calls[0].data.collectorId, null);
  // YC-003: ... and the cancel is conditional on the collector read.
  assert.deepEqual(g.calls[0].where, { id: "r1", status: "READY", collectorId: "p1" });
});

// ---------- security fixes YC-001..YC-004 (Ilies approved 30 Nov 2026) ----------

test("YC-004: a re-allocation is conditional on the collector read - a stale read gets 409, nothing recorded", async () => {
  const { allocate } = await import("./collectStore");
  const q = quiet();
  const f = fakeDb(0); // someone else changed who in between
  const out = await allocate(reqRow({ collectorId: "p1", collectorKind: "DRIVER", collectorName: "Sam Driver" }), { collectorId: "p2", kind: "SUPERVISOR" }, "Iliesa", f.db, q.d);
  assert.deepEqual(out, { error: "It changed - reload the list.", status: 409 });
  assert.deepEqual(f.calls[0].where, { id: "r1", status: "READY", collectedAt: null, collectorId: "p1" });
  assert.deepEqual(q.events, []);
  assert.deepEqual(q.alerts, []);
});

test("YC-003: a cancel always takes an uncollected allocation off - even one it didn't read", async () => {
  const { cancelFromLink } = await import("./store");
  const f = fakeDb(1);
  await cancelFromLink(reqRow({ status: "READY", collectorId: null }), "Tom", null, f.db, (async () => ({})) as never);
  assert.equal(f.calls[0].data.collectorId, null, "cleared even though the read said nobody");
  assert.equal(f.calls[0].data.collectorName, null);
  assert.deepEqual(f.calls[0].where, { id: "r1", status: "READY", collectorId: null }, "and an allocation crossing it gets 409");
});

test("YC-001: close from the office - ON_THE_WAY only, a reason without $, conditional, its own outcome and event", async () => {
  const { officeClose } = await import("./collectStore");
  const { cleanReason, officeCloseError } = await import("./collect");
  const { DELIVERED_BY_OFFICE, isDelivered } = await import("./rules");
  assert.equal(officeCloseError({ status: ON_THE_WAY }), null);
  for (const s of ["READY", "YARD", "DONE", "CANCELLED"]) assert.ok(officeCloseError({ status: s }), s);
  assert.ok("error" in cleanReason(""));
  assert.ok("error" in cleanReason("x"));
  assert.ok("error" in cleanReason("cost us $40"));
  assert.ok("error" in cleanReason("x".repeat(301)));
  assert.deepEqual(cleanReason("  Sam   rang - it's on site "), { reason: "Sam rang - it's on site" });
  const way = reqRow({ status: ON_THE_WAY, collectorId: "p1" });
  const q = quiet();
  const told: string[] = [];
  const d = { ...q.d, afterOfficeClose: async () => { told.push("requester"); } };
  const none = fakeDb(1);
  assert.equal(((await officeClose(reqRow(), "Iliesa", "Sam rang", none.db, d)) as { status: number }).status, 409, "not on the way");
  assert.equal(((await officeClose(way, "Iliesa", "x", none.db, d)) as { status: number }).status, 400, "no real reason");
  assert.equal(none.calls.length, 0);
  const f = fakeDb(1);
  const out = await officeClose(way, "Iliesa", "Sam rang - it's on site", f.db, d);
  assert.ok("request" in out);
  assert.deepEqual(f.calls[0].where, { id: "r1", status: ON_THE_WAY });
  assert.equal(f.calls[0].data.status, "DONE");
  assert.equal(f.calls[0].data.outcome, DELIVERED_BY_OFFICE);
  assert.ok(f.calls[0].data.doneAt instanceof Date);
  assert.deepEqual(q.events, ["DELIVERED_OFFICE"]);
  assert.deepEqual(told, ["requester"], "the supervisor who asked is told");
  const again = fakeDb(0); // closed already / the collector's Delivered landed first
  assert.deepEqual(await officeClose(way, "Iliesa", "Sam rang", again.db, d), { error: "It changed - reload the list.", status: 409 });
  assert.deepEqual(q.events, ["DELIVERED_OFFICE"], "nothing more recorded");
  assert.equal(isDelivered({ status: "DONE", outcome: DELIVERED_BY_OFFICE }), true);
  assert.equal(leftTheYard({ status: "DONE", outcome: DELIVERED_BY_OFFICE }), true, "stays on the 7-day list");
});
