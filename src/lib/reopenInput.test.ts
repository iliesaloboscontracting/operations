import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REOPEN_MAX_DAYS, reopenDatesFromLink, reopenInputError } from "./reopenInput";

test("re-open several days: real days and a reason", () => {
  assert.equal(reopenInputError(["2026-11-03", "2026-12-02"], "Enter hours"), null);
  for (const bad of [undefined, null, "2026-11-03", {}, []]) assert.match(reopenInputError(bad, "Enter hours") ?? "", /at least one day/);
  for (const bad of ["2026-02-30", "03/11/2026", "", null, 5, { gte: "2026-01-01" }]) assert.match(reopenInputError(["2026-11-03", bad], "Enter hours") ?? "", /real day/);
  const many = Array.from({ length: REOPEN_MAX_DAYS + 1 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
  assert.match(reopenInputError(many, "Enter hours") ?? "", new RegExp(`${REOPEN_MAX_DAYS} days`));
  assert.equal(reopenInputError(many.slice(1), "Enter hours"), null);
  for (const r of [undefined, null, 5, "", " .. "]) assert.match(reopenInputError(["2026-11-03"], r) ?? "", /Say why/);
  assert.match(reopenInputError(["2026-11-03"], "x".repeat(301)) ?? "", /under 300/);
});

test("a link's list only keeps real days, once each, in order, capped", () => {
  assert.deepEqual(reopenDatesFromLink("2026-11-04, 2026-11-03,2026-11-04,nope,2026-02-30,<b>"), ["2026-11-03", "2026-11-04"]);
  assert.deepEqual(reopenDatesFromLink(null), []);
  assert.deepEqual(reopenDatesFromLink(""), []);
  const many = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10)).join(",");
  assert.equal(reopenDatesFromLink(many).length, REOPEN_MAX_DAYS);
});

test("one copy of the rule: both routes go through lib/dayReopen; several days are an Admin's, or Operations AI's on Ilies's word", () => {
  const several = readFileSync("src/app/api/day-close/reopen/route.ts", "utf8"), one = readFileSync("src/app/api/day-close/route.ts", "utf8");
  assert.match(one, /reopenDay\(tx, date, reason, user\)/);
  assert.doesNotMatch(one, /supersedeDayCosts/);
  const wall = several.indexOf('user.role !== "ADMIN" && !agent');
  assert.ok(wall > several.indexOf('guard("MANAGER")') && wall < several.indexOf("req.json()"), "refused before the body is read");
  assert.match(one, /user\?\.role !== "ADMIN"/); // the single-day button stays an Admin's
});
