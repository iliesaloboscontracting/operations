import { test } from "node:test";
import assert from "node:assert/strict";
import { isOfficeContact, isOfficeStaff } from "./resource";

// 7 Dec 2026: a project's office contact may be in the Office role or the Office category; the board's office-staff
// filter (isOfficeStaff) stays role-only, so an office person who supervises on site still goes on the board.
test("office contact: Office role or Office category", () => {
  assert.ok(isOfficeContact({ type: "PERSONNEL", role: "Office", category: "Office" }));
  assert.ok(isOfficeContact({ type: "PERSONNEL", role: "Supervisor", category: "Office" }));
  assert.ok(isOfficeContact({ type: "PERSONNEL", role: "Office", category: null }));
  assert.ok(!isOfficeContact({ type: "PERSONNEL", role: "Supervisor", category: "Labourer" }));
  assert.ok(!isOfficeContact({ type: "VEHICLE", role: null, category: "Office" }));
});

test("office staff (kept off the board) is still role-only", () => {
  assert.ok(isOfficeStaff({ type: "PERSONNEL", role: "Office" }));
  assert.ok(!isOfficeStaff({ type: "PERSONNEL", role: "Supervisor" }));
});
