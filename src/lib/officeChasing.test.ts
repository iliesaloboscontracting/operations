// Office "not signed in" lists switched off by default (Ilies, 30 Nov 2026: "for now turn off the office hours tracking").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { officeChasingOn } from "./officeChasing";

test("off unless OFFICE_NO_SHOWS=on", () => {
  assert.equal(officeChasingOn({}), false);
  assert.equal(officeChasingOn({ OFFICE_NO_SHOWS: "" }), false);
  assert.equal(officeChasingOn({ OFFICE_NO_SHOWS: "off" }), false);
  assert.equal(officeChasingOn({ OFFICE_NO_SHOWS: " On " }), true);
});

test("the Sign-ins page's Office lists go through the switch", () => {
  const src = readFileSync(path.join(__dirname, "attendanceView.ts"), "utf8");
  assert.match(src, /const chaseOffice = place === "OFFICE" && officeChasingOn\(\)/);
  assert.match(src, /noShows: \(chaseOffice && /);
  assert.match(src, /ahead: \(chaseOffice && /);
});
