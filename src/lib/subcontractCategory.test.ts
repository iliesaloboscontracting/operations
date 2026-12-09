// Subcontractor invoices (10 Dec 2026, Ilies: "add a subcontractor category") get their own line on
// Tracking - never folded into Materials.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CAT_LABELS, categoryRows } from "./trackingView";

test("Subcontractors has its own Tracking line, labelled, after Materials", () => {
  const keys = CAT_LABELS.map((c) => c.key);
  assert.ok(keys.includes("subcontract"));
  assert.equal(CAT_LABELS.find((c) => c.key === "subcontract")?.label, "Subcontractors");
  assert.ok(keys.indexOf("subcontract") > keys.indexOf("materials"));
});

test("a subcontract amount shows as its own row, not added to Materials", () => {
  const rows = categoryRows({ materials: 100, subcontract: 5000 });
  assert.deepEqual(rows.map((r) => [r.key, r.amount]), [["subcontract", 5000], ["materials", 100]]);
});
