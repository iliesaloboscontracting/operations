// SWMS sign-off (Ilies, 8 Dec 2026): who needs to sign, when the alerts go, what they say - and the walls (no money,
// the tab for the site-documents roles only, the kill switch). `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  addDays, alertWindow, claimKind, dayLabel, nameList, needsToSign, ownerAlert, personAlert, signoffHref, supervisorAlert, swmsSignAlertsOff, type Booked,
} from "./signoff";
import { documentsTabsFor } from "../documentsTabs";

const src = (rel: string) => readFileSync(path.join(__dirname, "..", "..", ...rel.split("/")), "utf8");
// Sydney is UTC+11 in December.
const syd = (local: string) => new Date(`${local}+11:00`);

test("the alert windows: 5pm-midnight for tomorrow, 6am-2pm for today, otherwise none", () => {
  assert.deepEqual(alertWindow(syd("2026-12-08T17:00:00")), { window: "EVE", day: "2026-12-09" });
  assert.deepEqual(alertWindow(syd("2026-12-08T23:59:00")), { window: "EVE", day: "2026-12-09" });
  assert.equal(alertWindow(syd("2026-12-08T16:59:00")), null);
  assert.equal(alertWindow(syd("2026-12-09T00:30:00")), null);
  assert.equal(alertWindow(syd("2026-12-09T05:59:00")), null);
  assert.deepEqual(alertWindow(syd("2026-12-09T06:00:00")), { window: "MORN", day: "2026-12-09" });
  assert.deepEqual(alertWindow(syd("2026-12-09T13:59:00")), { window: "MORN", day: "2026-12-09" });
  assert.equal(alertWindow(syd("2026-12-09T14:00:00")), null);
  // Month / year ends.
  assert.deepEqual(alertWindow(syd("2026-12-31T18:00:00")), { window: "EVE", day: "2027-01-01" });
  assert.equal(addDays("2026-12-08", 7), "2026-12-15");
  assert.equal(dayLabel("2026-12-09"), "Wed 9 Dec");
});

const b = (resourceId: string, name: string, day: string, jobId = `j-${day}`, role: string | null = null): Booked => ({ resourceId, name, day, jobId, role });

test("needs to sign: booked and not signed the current version, one row a person, soonest first", () => {
  const booked = [
    b("r1", "Thomas Hohepa", "2026-12-10", "j2", "Supervisor"),
    b("r1", "Thomas Hohepa", "2026-12-09", "j1", "Supervisor"),
    b("r2", "Jonetani Tubakibau", "2026-12-09", "j1"),
    b("r3", "Turori Rio", "2026-12-11", "j3", "Driver"),
    b("r4", "Joao Delpino", "2026-12-09", "j1", "Lead"),
  ];
  const out = needsToSign(booked, ["R:r4", "S:someone|x"]);
  assert.deepEqual(out.map((n) => n.resourceId), ["r2", "r1", "r3"], "signed r4 is left out; 9 Dec before 11 Dec, then by name");
  const tom = out.find((n) => n.resourceId === "r1")!;
  assert.equal(tom.firstDay, "2026-12-09");
  assert.deepEqual(tom.days, ["2026-12-09", "2026-12-10"]);
  assert.deepEqual(tom.jobIds, ["j1", "j2"]);
  assert.equal(needsToSign(booked, ["R:r1", "R:r2", "R:r3", "R:r4"]).length, 0, "everyone signed");
  assert.equal(needsToSign([], []).length, 0);
});

test("the messages: names and sites only, never money, short enough for a phone", () => {
  const o = ownerAlert({ projectId: "p1", projectName: "Carlora Homestead", window: "EVE", day: "2026-12-09", names: ["Jonetani Tubakibau", "Turori Rio"], version: 2 });
  assert.equal(o.title, "SWMS not signed - Carlora Homestead");
  assert.equal(o.body, "Jonetani and Turori are on tomorrow (Wed 9 Dec) and haven't signed the SWMS (v2).");
  assert.equal(o.url, "/documents?tab=signoff&projectId=p1");
  const one = ownerAlert({ projectId: "p1", projectName: "Carlora", window: "MORN", day: "2026-12-09", names: ["Jonetani T"], version: 1 });
  assert.equal(one.body, "Jonetani is on today (Wed 9 Dec) and hasn't signed the SWMS (v1).");

  const s = supervisorAlert({ projectId: "p1", projectName: "Carlora", window: "MORN", day: "2026-12-09", names: ["Jonetani T", "Turori Rio"], selfName: "Thomas Hohepa" });
  assert.equal(s.body, "Jonetani and Turori haven't signed the SWMS for today (Wed 9 Dec) - sign on at the pre-start.");
  assert.equal(s.url, "?go=docs");
  const self = supervisorAlert({ projectId: "p1", projectName: "Carlora", window: "EVE", day: "2026-12-09", names: ["Thomas Hohepa", "Turori Rio"], selfName: "Thomas Hohepa" });
  assert.match(self.body, /^Turori and you haven't signed/);
  const onlySelf = supervisorAlert({ projectId: "p1", projectName: "Carlora", window: "EVE", day: "2026-12-09", names: ["Thomas Hohepa"], selfName: "Thomas H" });
  assert.match(onlySelf.body, /^You haven't signed/);

  const p = personAlert({ name: "Turori Rio", projectName: "Carlora", window: "EVE", day: "2026-12-09", projectId: "p1", kind: "DRIVER" });
  assert.equal(p.title, "Turori, sign the site SWMS");
  assert.equal(p.body, "You're on Carlora tomorrow (Wed 9 Dec) - sign the SWMS with your supervisor at the pre-start.");
  assert.equal(p.url, "", "a driver link opens on its own page (no Site documents there)");
  assert.equal(personAlert({ name: "Tom", projectName: "X", window: "MORN", day: "2026-12-09", projectId: "p", kind: "SUPERVISOR" }).url, "?go=docs");

  const many = nameList(["A a", "B b", "C c", "D d", "E e", "F f", "G g", "H h"]);
  assert.equal(many, "A, B, C, D, E, F +2 more");
  const long = ownerAlert({ projectId: "p", projectName: "X".repeat(200), window: "EVE", day: "2026-12-09", names: Array.from({ length: 30 }, (_, i) => `Person${i} Z`), version: 1 });
  assert.ok(long.title.length <= 80 && long.body.length <= 160);
  for (const m of [o, s, p, long]) assert.doesNotMatch(JSON.stringify(m), /\$/);
});

test("claims are per window, version and person; the tab address stays on this app", () => {
  assert.equal(claimKind("EVE", "f1", "r1"), "SWMS_SIGN:EVE:f1:r1");
  assert.notEqual(claimKind("EVE", "f1", "r1"), claimKind("MORN", "f1", "r1"), "5pm and 6am are two alerts");
  assert.notEqual(claimKind("EVE", "f1", "r1"), claimKind("EVE", "f2", "r1"), "a new version alerts again");
  assert.equal(signoffHref(), "/documents?tab=signoff");
  for (const bad of ["../x", "a b", "x&tab=search", "https://evil.example"]) assert.equal(signoffHref(bad), "/documents?tab=signoff", bad);
});

test("kill switch and who sees the tab", () => {
  assert.equal(swmsSignAlertsOff({ SWMS_SIGN_ALERTS: "off" }), true);
  assert.equal(swmsSignAlertsOff({ SWMS_SIGN_ALERTS: " OFF " }), true);
  assert.equal(swmsSignAlertsOff({}), false);
  for (const r of ["ADMIN", "MANAGER", "COORDINATOR"]) assert.ok(documentsTabsFor(r).includes("signoff"), r);
  for (const r of ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD", ""]) assert.ok(!documentsTabsFor(r).includes("signoff"), r);
});

test("the routes use the site-documents guard, the tick runs it, the board shows the mark", () => {
  for (const rel of ["app/api/site-documents/signoff/route.ts", "app/api/site-documents/signoff/flags/route.ts"]) {
    const s = src(rel);
    assert.match(s, /await guardSiteDocs\(\)/, rel);
    assert.match(s, /if \("denied" in g\) return g\.denied;/, rel);
  }
  assert.match(src("instrumentation.ts"), /swmsSignTick\(\)\.catch/);
  assert.match(src("components/AssignedChip.tsx"), /<SwmsFlagBadge jobId=\{assignment\.jobId\} resourceId=\{r\.id\} \/>/);
  assert.match(src("components/Board.tsx"), /<SwmsFlagsProvider enabled=\{canEditBoard\}/);
  const store = src("lib/siteDocs/signoffStore.ts");
  assert.doesNotMatch(store, /ordinaryRate|dayRate|rate\b|amount|cost/i, "no money read");
  assert.match(store, /if \(!cur\) continue; \/\/ nothing in the app to sign/, "no alerts for a site with no SWMS");
});
