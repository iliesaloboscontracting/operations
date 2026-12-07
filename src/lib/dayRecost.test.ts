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
