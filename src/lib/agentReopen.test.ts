import { test } from "node:test";
import assert from "node:assert/strict";
import { agentReopenAlert, instructionError, instructionReason, isReopenAgent } from "./agentReopen";
import { reopenInputError } from "./reopenInput";
import { BUILDING_AGENT_EMAIL } from "./session";

test("only the Operations AI login, by email, as a Manager", () => {
  assert.equal(isReopenAgent({ email: BUILDING_AGENT_EMAIL.toUpperCase(), role: "MANAGER" }), true);
  assert.equal(isReopenAgent({ email: "someone@loboscontracting.com.au", role: "MANAGER" }), false);
  for (const role of ["VIEWER", "COORDINATOR", "YARD", "DIRECTOR", "ACCOUNTS", "TIMESHEETS"]) assert.equal(isReopenAgent({ email: BUILDING_AGENT_EMAIL, role }), false);
});

test("Ilies's words are needed, with no dollar amount, and become the reason", () => {
  for (const bad of [undefined, null, 5, {}, "", "  ok "]) assert.match(instructionError(bad) ?? "", /word for word/);
  assert.match(instructionError("re-open it, cost was $500") ?? "", /dollar/);
  assert.match(instructionError("x".repeat(251)) ?? "", /under 250/);
  const longest = "x".repeat(250);
  assert.equal(instructionError(longest), null);
  assert.equal(reopenInputError(["2026-11-03"], instructionReason(longest)), null);
  assert.equal(instructionReason(" open the days "), 'Ilies: "open the days"');
});

test("the owner's alert names the days, each its own tag, no money", () => {
  const a = agentReopenAlert(["2026-11-03"], "ab-1"), b = agentReopenAlert(Array.from({ length: 8 }, (_, i) => `2026-11-0${i + 1}`), "cd-2");
  assert.equal(a.title, "Operations AI re-opened 1 closed day");
  assert.match(a.body, /3 Nov/);
  assert.match(b.body, /and 2 more/);
  assert.notEqual(a.tag, b.tag);
  assert.ok(a.tag.length <= 32 && !/\$/.test(a.body + b.body));
});
