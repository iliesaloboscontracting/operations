import { test } from "node:test";
import assert from "node:assert/strict";
import { recostInputError, RECOST_MAX_DAYS } from "./dayRecost";

test("re-cost: a real range and a reason", () => {
  assert.equal(recostInputError("2026-09-24", "2026-12-04", "Rates added 7 Dec"), null);
  assert.equal(recostInputError("2026-12-04", "2026-12-04", "one day"), null);
  assert.match(recostInputError("2026-12-05", "2026-12-04", "why") ?? "", /on or before/);
  assert.match(recostInputError("2026-13-01", "2026-12-04", "why") ?? "", /Pick/);
  assert.match(recostInputError("2026-09-24", "2026-12-04", "  ") ?? "", /Say why/);
  assert.match(recostInputError("2026-01-01", "2026-12-31", "why") ?? "", new RegExp(`${RECOST_MAX_DAYS} days`));
  assert.match(recostInputError(undefined, "2026-12-04", "why") ?? "", /Pick/);
});

test("a closed day is never closed again (Ilies 7 Dec 2026) - refused before and under the write lock", async () => {
  const { readFileSync } = await import("node:fs");
  const r = readFileSync("src/app/api/day-close/route.ts", "utf8");
  const tx = r.slice(r.indexOf("prisma.$transaction", r.indexOf("await planDayCosts(date)")));
  assert.ok(r.indexOf('?.status === "CLOSED") return already()') < r.indexOf("await planDayCosts(date)"), "refused before the costs are worked out");
  assert.ok(tx.indexOf("writeLock(tx)") < tx.indexOf('before?.status === "CLOSED"') && tx.indexOf('before?.status === "CLOSED"') < tx.indexOf("writeDayCosts("), "and again under the lock, before anything is written");
  assert.match(r, /status: 409/);
});
