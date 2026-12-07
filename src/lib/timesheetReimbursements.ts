// Reimbursements in the timesheet exports (7 Dec 2026, Ilies: "when i export the timesheets.. make note of the
// reimbursments in there" -> "Amounts in every export"; "alex cannot export only me and accounts.. no need to hide figures").
//
// The exports are /api/timesheets/export (guard MANAGER: Managers / Admins) and /api/accounts/timesheets/export
// (guardAccounts: accounts / Admins). The coordinator, the TIMESHEETS login and the yard can't export. The hours part
// of each file stays exactly as before (the accounts one still passes fileIsSafe); this section is added after it,
// from Accounts -> Reimbursements (the one place claims are recorded - nothing is copied or worked out twice).
import { prisma } from "./prisma";
import type { CsvRow } from "./timesheets";

export type WeekReimbursement = {
  personName: string; spentOn: string; description: string; supplier: string | null; refNo: string | null;
  amountIncGst: number; status: string; paidOn: string | null;
};

const addDays = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);

// Which claims belong with a week's pay: every claim still TO_PAY that was spent by the end of the week (so one isn't
// lost when it was bought in an earlier week), plus those spent in the week that are already paid. Cancelled never.
export function belongsToWeek(r: { status: string; spentOn: string }, weekStart: string): boolean {
  if (r.status === "CANCELLED") return false;
  const end = addDays(weekStart, 6);
  if (r.spentOn > end) return false;
  return r.status === "TO_PAY" || r.spentOn >= weekStart;
}

export async function weekReimbursements(weekStart: string): Promise<WeekReimbursement[]> {
  const end = addDays(weekStart, 6);
  const rows = await prisma.reimbursement.findMany({
    where: { status: { not: "CANCELLED" }, spentOn: { lte: end } },
    orderBy: [{ personName: "asc" }, { spentOn: "asc" }],
    select: { personName: true, spentOn: true, description: true, supplier: true, refNo: true, amountIncGst: true, status: true, paidOn: true },
  });
  return rows.filter((r) => belongsToWeek(r, weekStart));
}

// A claim's words never carry bank or tax-file details into a payroll file (the same words fileIsSafe refuses); such a
// field is replaced, the claim itself is still listed.
const BANK_OR_TFN = /\b(bsb|account number|acc(?:ount)? no|tfn|tax file|aba)\b/i;
const safeText = (s: string | null) => (s && BANK_OR_TFN.test(s) ? "(see Accounts -> Reimbursements)" : s ?? "");

// The rows added under the timesheet - same columns from the left, amounts as plain numbers so the sheet can add them.
export function reimbursementRows(list: WeekReimbursement[]): CsvRow[] {
  const out: CsvRow[] = [[], ["REIMBURSEMENTS - from Accounts -> Reimbursements (still to pay, and paid ones bought this week)"]];
  if (!list.length) return [...out, ["None"]];
  out.push(["Employee", "Date bought", "What", "Supplier", "Ref", "Amount inc GST", "Status"]);
  let total = 0;
  for (const r of list) {
    total += r.amountIncGst;
    out.push([safeText(r.personName), r.spentOn, safeText(r.description), safeText(r.supplier), safeText(r.refNo), r.amountIncGst.toFixed(2), r.status === "PAID" ? `Paid${r.paidOn ? " " + r.paidOn : ""}` : "To pay"]);
  }
  const toPay = list.filter((r) => r.status === "TO_PAY").reduce((n, r) => n + r.amountIncGst, 0);
  out.push(["TOTAL", "", "", "", "", total.toFixed(2), `To pay ${toPay.toFixed(2)}`]);
  return out;
}
