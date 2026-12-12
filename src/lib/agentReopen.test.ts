import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agentReopenAlert, instructionError, instructionReason, isReopenAgent } from "./agentReopen";
import { reopenInputError } from "./reopenInput";
import { BUILDING_AGENT_EMAIL } from "./session";

test("the Operations AI login is known by its email, whatever its role (AR-005)", () => {
  assert.equal(isReopenAgent({ email: ` ${BUILDING_AGENT_EMAIL.toUpperCase()} ` }), true);
  for (const email of ["someone@loboscontracting.com.au", "", "agent@loboscontracting.com.au"]) assert.equal(isReopenAgent({ email }), false);
});

test("the route: both walls before the body, the agent always alerts and says whether it arrived (AR-001, AR-005)", () => {
  const src = readFileSync("src/app/api/day-close/reopen/route.ts", "utf8");
  assert.match(src, /ownerAlerted: out\.reopened\.length \? await alertOwner\(out\.reopened\) : null/);
  assert.match(src, /reason = agent \? instructionReason/);
  assert.ok(src.indexOf('guard("MANAGER")') > 0 && src.indexOf('guard("MANAGER")') < src.indexOf("req.json()"));
});

test("Ilies's words are needed, with no dollar amount, and become the reason", () => {
  for (const bad of [undefined, null, 5, {}, "", "  ok ", "....", "12345"]) assert.match(instructionError(bad) ?? "", /word for word/);
  for (const bad of ["re-open it, cost was $500", "paid 500 dollars, open 3 Nov", "AUD 1200 wrong, open it", "labour 5k over, open it"]) assert.match(instructionError(bad) ?? "", /dollar/, bad);
  for (const bad of ["open\u202Ethe days", "open\u200B the days", "open the\ndays", "open\tthem"]) assert.match(instructionError(bad) ?? "", /one line/);
  for (const ok of ["open the days and make those changes", "re-open 3, 4 and 12 Nov", "open 2026-11-03 please"]) assert.equal(instructionError(ok), null, ok);
  assert.match(instructionError("x".repeat(251)) ?? "", /under 250/);
  const longest = "x".repeat(250);
  assert.equal(instructionError(longest), null);
  assert.equal(reopenInputError(["2026-11-03"], instructionReason(longest)), null);
  assert.equal(instructionReason(" open the days "), 'Ilies: "open the days"');
});

test("the owner's alert names the days, each its own tag, no money", () => {
  const a = agentReopenAlert(["2026-11-03"], "ab-1", "2026-12-12"), b = agentReopenAlert(Array.from({ length: 8 }, (_, i) => `2026-11-0${i + 1}`), "cd-2", "2026-12-12");
  assert.equal(a.title, "Operations AI re-opened 1 closed day");
  assert.match(a.body, /3 Nov/);
  assert.doesNotMatch(a.body, /2026/);
  assert.match(agentReopenAlert(["2025-11-03"], "x", "2026-12-12").body, /2025/);
  assert.match(b.body, /and 2 more/);
  assert.notEqual(a.tag, b.tag);
  assert.ok(a.tag.length <= 32 && !/\$/.test(a.body + b.body));
});
