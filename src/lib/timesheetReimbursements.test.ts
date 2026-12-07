import { test } from "node:test";
import assert from "node:assert/strict";
import { belongsToWeek, reimbursementRows } from "./timesheetReimbursements";

const W = "2026-11-30"; // Mon 30 Nov - Sun 6 Dec

test("which reimbursements go with a week's timesheet export (Ilies 7 Dec 2026)", () => {
  assert.equal(belongsToWeek({ status: "TO_PAY", spentOn: "2026-12-02" }, W), true, "bought this week, to pay");
  assert.equal(belongsToWeek({ status: "TO_PAY", spentOn: "2026-11-10" }, W), true, "an older one still to pay is never lost");
  assert.equal(belongsToWeek({ status: "PAID", spentOn: "2026-12-06" }, W), true, "paid, bought this week");
  assert.equal(belongsToWeek({ status: "PAID", spentOn: "2026-11-10" }, W), false, "paid in an earlier week");
  assert.equal(belongsToWeek({ status: "TO_PAY", spentOn: "2026-12-07" }, W), false, "bought after the week");
  assert.equal(belongsToWeek({ status: "CANCELLED", spentOn: "2026-12-02" }, W), false, "cancelled never");
});

test("the export rows: amounts as plain numbers, a total, and no bank / tax-file words", () => {
  const rows = reimbursementRows([
    { personName: "Muhummet", spentOn: "2026-12-01", description: "Bunnings", supplier: "Bunnings", refNo: "Inv 114", amountIncGst: 67.91, status: "TO_PAY", paidOn: null },
    { personName: "Muhummet", spentOn: "2026-12-02", description: "Silica licence, BSB 000-000", supplier: null, refNo: null, amountIncGst: 105, status: "PAID", paidOn: "2026-12-05" },
  ]);
  const flat = rows.map((r) => r.join("|")).join("\n");
  assert.match(flat, /REIMBURSEMENTS/);
  assert.match(flat, /Muhummet\|2026-12-01\|Bunnings\|Bunnings\|Inv 114\|67\.91\|To pay/);
  assert.match(flat, /\|105\.00\|Paid 2026-12-05/);
  assert.match(flat, /TOTAL\|\|\|\|\|172\.91\|To pay 67\.91/);
  assert.doesNotMatch(flat, /BSB/i, "bank words replaced");
  assert.deepEqual(reimbursementRows([]).at(-1), ["None"]);
});
