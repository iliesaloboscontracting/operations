import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accountsTimesheetCsv, AMOUNT_REMOVED, TIMESHEETS_EXPLAINER, TIMESHEETS_NOTICE } from "./accountsTimesheets";
import { fileIsSafe } from "./payroll/rules";
import { rankAtLeast } from "./roleRank";
import { POINT_BREAK_MINUTES, STILL_ON_HOURS } from "./signin";
import type { TimesheetLine } from "./timesheets";
import { HOME_OFFER_HOURS, MODE_BUTTON, TRAVEL_CAP_HOURS } from "./travel/rules";
import { TIP_CAP_HOURS, TIP_OFFER_HOURS } from "./tipRun/rules";

// Timesheets on the Accounts screen (2 Nov 2026): view + export for the ACCOUNTS login, every write refused.
const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const handlers = (code: string) => [...code.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
// The body of one exported handler, up to the next export (good enough for these small route files).
const handler = (code: string, name: string) => {
  const i = code.indexOf(`export const ${name} `);
  if (i < 0) return "";
  const j = code.indexOf("export const ", i + 1);
  return code.slice(i, j < 0 ? undefined : j);
};

test("ACCOUNTS reads and exports through guardAccounts - GET only, nothing written", () => {
  for (const rel of ["../app/api/accounts/timesheets/route.ts", "../app/api/accounts/timesheets/export/route.ts"]) {
    const code = src(rel);
    assert.deepEqual(handlers(code), ["GET"], `${rel}: GET only`);
    assert.match(handler(code, "GET"), /await guardAccounts\(\)[\s\S]*"denied" in g\) return g\.denied/, `${rel}: guardAccounts first`);
    assert.doesNotMatch(code, /prisma\.|\.(create|update|upsert|delete)(Many)?\(/, `${rel}: no database writes`);
  }
  // The "Got it" route writes the notice row only - never a timesheet, sign-in or approval.
  const notice = src("../app/api/accounts/timesheets/explainer/route.ts");
  // GET (4 Nov 2026): the Accounts dashboard reads the words and "seen" - guardAccounts first, no write.
  assert.deepEqual(handlers(notice), ["GET", "POST"]);
  for (const h of ["GET", "POST"]) assert.match(handler(notice, h), /await guardAccounts\(\)[\s\S]*"denied" in g\) return g\.denied/, `explainer ${h}: guardAccounts first`);
  assert.doesNotMatch(handler(notice, "GET"), /markNoticeSeen|\.(create|update|upsert|delete)(Many)?\(/, "explainer GET writes nothing");
  assert.doesNotMatch(notice, /timesheetWeek|siteAttendance|hoursApproval|payWeekReview/);
  assert.match(src("./accountsTimesheets.ts"), /prisma\.noticeSeen\.upsert\([\s\S]*update: \{\} \}\)/, "Got it never changes an existing row");
});

test("every timesheet write still refuses ACCOUNTS (and TIMESHEETS)", () => {
  // The one-page roles rank below VIEWER, so guard("MANAGER") / guard("ADMIN") refuse them (lib/roleRank.ts, CO-001).
  for (const role of ["ACCOUNTS", "TIMESHEETS", "COORDINATOR"]) {
    assert.equal(rankAtLeast(role, "MANAGER"), false, `${role} is refused by guard("MANAGER")`);
    assert.equal(rankAtLeast(role, "ADMIN"), false, `${role} is refused by guard("ADMIN")`);
  }
  assert.equal(rankAtLeast("MANAGER", "MANAGER"), true);
  const auth = src("./auth.ts");
  assert.match(auth, /export async function guard\(min[\s\S]*?rankAtLeast\(user\.role, min\)/, "guard() checks the rank");
  // Approve / reopen the week; the Managers' export.
  const ts = src("../app/api/timesheets/route.ts");
  assert.deepEqual(handlers(ts).sort(), ["GET", "POST"]);
  assert.match(handler(ts, "POST"), /await guard\("MANAGER"\)/);
  assert.match(handler(ts, "POST"), /role !== "ADMIN"[\s\S]*reopen/, "reopen is Admin only");
  assert.match(handler(src("../app/api/timesheets/export/route.ts"), "GET"), /await guard\("MANAGER"\)/);
  // The Operations timesheet viewer guard does not let ACCOUNTS in (its own copy is under /api/accounts).
  const start = auth.indexOf("export async function guardTimesheetViewer");
  const viewer = auth.slice(start, auth.indexOf("\n}", start));
  assert.doesNotMatch(viewer, /ACCOUNTS/);
  // Changing, adding, signing out or removing a sign-in.
  const att = src("../app/api/attendance/[id]/route.ts");
  assert.match(handler(att, "PATCH"), /await guard\("MANAGER"\)/);
  assert.match(handler(att, "DELETE"), /await guard\("ADMIN"\)/);
  for (const rel of ["../app/api/attendance/route.ts", "../app/api/attendance/poster/route.ts", "../app/api/attendance/sign-out/route.ts"])
    assert.match(handler(src(rel), "POST"), /await guard\("MANAGER"\)/, rel);
});

const line = (o: Partial<TimesheetLine> = {}): TimesheetLine => ({
  attendanceId: "a1", date: "2026-10-26", resourceId: "r1", name: "Sam Worker", role: "Labourer", site: "12 Grand Pde job",
  in: "7:00 am", out: "3:30 pm", breakMinutes: 30, hours: 8, status: "CONFIRMED", allocated: true, changedByOffice: null, ...o,
});

test("the export is hours only - fileIsSafe passes and no $ gets through", () => {
  const csv = accountsTimesheetCsv("2026-10-26", [
    line(),
    line({ attendanceId: "a2", date: "2026-10-27", changedByOffice: "sign-out 3:30 pm -> 4:00 pm (paid $50 cash for parking)", site: "$5 Bins yard" }),
  ], { approvedBy: "Alex", approvedAt: new Date("2026-11-02T00:00:00Z") });
  assert.ok(csv, "a file is made");
  assert.ok(fileIsSafe(csv!), "payroll file check passes");
  assert.doesNotMatch(csv!, /\$/, "no dollar sign at all");
  assert.ok(csv!.includes(AMOUNT_REMOVED));
  assert.ok(csv!.includes("12 Grand Pde job"), "ordinary words that look like money stay");
  // Same columns as the Managers' export (timesheetCsv).
  assert.ok(csv!.includes("Employee,Role,Date,Day,Site / place,Sign in,Sign out,Unpaid break (min),Hours,Of which tip run (h),Travel (h),Travel paid (h),Status,Notes"));
  assert.ok(csv!.includes("APPROVED by Alex"));
  assert.ok(csv!.includes("WEEK TOTAL"));
});

test("an export that still looks like bank / tax details is refused, not sent", () => {
  assert.equal(accountsTimesheetCsv("2026-10-26", [line({ changedByOffice: "TFN given at sign-in" })], null), null);
  assert.ok(accountsTimesheetCsv("2026-10-26", [line()], null)!.includes("DRAFT - not approved yet"));
});

test("the explainer says the rules the code uses, and no money", () => {
  const text = JSON.stringify(TIMESHEETS_EXPLAINER);
  assert.equal(TIMESHEETS_NOTICE, "ACCOUNTS_TIMESHEETS_V8", "bumped with the absence choices (30 Nov 2026)");
  // Travel pay (Ilies, 23-24 Nov 2026): the rule, in the phone's own button words.
  assert.ok(text.includes(MODE_BUTTON.PASSENGER) && text.includes(MODE_BUTTON.DRIVER_OWN_VEHICLE), "the phone's two buttons, word for word");
  assert.match(text, /paid 1 hour less than the leg takes, once each way/);
  assert.match(text, /a 2-hour leg is paid 1 hour; a leg of 1 hour or less is paid nothing/);
  assert.match(text, /counts as a driver - the leg is paid in full/);
  assert.match(text, /signs in on the truck QR for the drive/);
  assert.match(text, /Travel paid/);
  assert.doesNotMatch(text, /still to be agreed/, "no longer 'to be agreed'");
  // NI-001 a / b (Ilies approved 23 Nov 2026): the note's hint, and that it never goes in an export.
  assert.ok(text.includes("e.g. rang in at 6am - no medical details"), "the note hint");
  assert.match(text, /The note shows on screen only - never in an export/);
  assert.match(text, /up to 14 days back, or for tomorrow/, "NI-002's window");
  assert.ok(text.includes(`over ${TIP_CAP_HOURS} hours counts nothing`), "tip run cap from the code");
  assert.ok(text.includes(`within ${TIP_OFFER_HOURS} hours`), "tip run offer window from the code");
  assert.match(text, /Thu 19 → Fri 20 counts every hour to Thu 19/);
  assert.match(text, /from 12 noon/);
  // SR-005 (Ilies, 19 Nov 2026: option A) - a tip run is paid at its shift's tier.
  assert.ok(text.includes("A tip run is paid at the same rate as the shift it follows (night shift = night rate, weekend = weekend rate)."));
  assert.ok(text.includes(`${POINT_BREAK_MINUTES} minutes at the office, yard and trucks`), "the sign-in point break is the code's constant");
  assert.match(text, /unpaid lunch break \(30 min\) comes off any day over 4 hours \(from Monday 2 November 2026\)/);
  assert.match(text, /4:01 counts 3\.5/);
  assert.match(text, /Staff on salary: no break taken off/);
  assert.match(text, /26 October 2026 - 1 November 2026 used the 5-hour rule/);
  assert.match(text, /never taking it below 5/);
  assert.match(text, /rounded once/);
  assert.match(text, /Before Monday 26 October 2026 each sign-in lost its own break/);
  assert.match(text, /overlap - counted once/);
  assert.ok(text.includes(`last ${STILL_ON_HOURS} hours`), "on-site-now window is the code's constant");
  assert.match(text, /nearest quarter hour/);

  assert.ok(text.includes(`longer than ${TRAVEL_CAP_HOURS} hours`), "travel cap from the code");
  assert.ok(text.includes(`offered for ${HOME_OFFER_HOURS} hours`), "home-leg window from the code");
  assert.doesNotMatch(text, /\$/);
  for (const s of TIMESHEETS_EXPLAINER.sections) assert.ok(s.bullets.length >= 1 && s.bullets.length <= 5, s.heading);
});

// V3 (4 Nov 2026, Ilies: "any of the small indicators and what they mean"): every note the timesheet grid can show
// (components/timesheets/TimesheetGrid.tsx - Entry, TravelChip's TRAVEL_FLAG, AccountsNote, WholeWeek) is explained,
// in the grid's own words. A new note on the grid needs a line here and in the explainer.
test("every note on the timesheet grid is explained, word for word", () => {
  const text = JSON.stringify(TIMESHEETS_EXPLAINER);
  for (const note of ["on site now", "no sign-out", "to confirm", "check: 0h", "overlap - counted once", "min break", "office changed", "not allocated",
    "Travel out", "Travel home", "on the way", "never ended - no hours", "over 8h - not counted", "Approved by accounts", "Accounts query", "Week, all places",
    "Tip run", "on the go", "over 6h - not counted",
    "Draft", "Locked", "Need sorting", "differ from what was approved",
    "Sick", "Not in", "no hours", "but signed in", // AbsenceChip (23 Nov 2026)
    "Annual leave", "Unpaid absence", // + the 30 Nov 2026 choices (lib/absence/rules.ts ABSENCE_LABEL)
    "paid 1h (passenger)", "mode not recorded"]) { // TravelChip's paid line (travel pay, 24 Nov 2026)
    assert.ok(text.includes(note), note);
  }
});
