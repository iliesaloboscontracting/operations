// "Not in today" (23 Nov 2026, Ilies: "yes build it, alex can too") - the plain rules, and the source checks that keep
// the routes and the store to what was agreed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  absenceCsvNotes, absenceViews, cancelRefusal, DUPLICATE_REFUSAL, LOCKED_WEEK_REFUSAL, markedButSignedIn, markedButSignedInText,
  ABSENCE_LABEL, ABSENCE_REASONS, absenceLabel, isAbsenceReason, isMarkReason, MARK_REASONS, markDateRefusal, markRefusal, NOT_IN_RETIRED_REFUSAL,
  noSignInCount, NOTE_HINT, onOfficeList, parseCancel, parseMark, PICK_REASON_REFUSAL, timesheetDayCell, toMark, unexplained, whoRefusal,
  withoutAbsenceNotes, type AbsenceLine, type AbsenceRow,
} from "./rules";
import { flagSummary } from "../signinFlags";
import { peopleOf, timesheetCsv, type TimesheetLine } from "../timesheets";
import { accountsTimesheetCsv } from "../accountsTimesheets";
import { fileIsSafe } from "../payroll/rules";
import { coordinatorOr } from "../roles";
import { myWeek } from "../myHours/rules";

const TODAY = "2026-11-23";
const row = (o: Partial<AbsenceRow> = {}): AbsenceRow => ({
  id: "m1", resourceId: "r1", date: TODAY, reason: "SICK", note: null, createdBy: "Alex", createdAt: new Date("2026-11-22T20:40:00Z"),
  cancelledAt: null, cancelledBy: null, cancelReason: null, ...o,
});
const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("input: Sick, Annual leave or Unpaid absence, 14 days back to tomorrow, a short note with no amount, bank or tax detail", () => {
  const ok = parseMark({ resourceId: "r1", date: TODAY, reason: "SICK", note: "  rang in   at 6am " }, TODAY);
  assert.deepEqual(ok, { ok: true, value: { resourceId: "r1", date: TODAY, reason: "SICK", note: "rang in at 6am" } });
  assert.deepEqual(parseMark({ resourceId: "r1", date: "2026-11-20", reason: "ANNUAL_LEAVE" }, TODAY), { ok: true, value: { resourceId: "r1", date: "2026-11-20", reason: "ANNUAL_LEAVE", note: null } });
  assert.deepEqual(parseMark({ resourceId: "r1", date: "2026-11-20", reason: "UNPAID" }, TODAY), { ok: true, value: { resourceId: "r1", date: "2026-11-20", reason: "UNPAID", note: null } });
  const bad = (b: Record<string, unknown>) => { const r = parseMark({ resourceId: "r1", date: TODAY, reason: "SICK", ...b }, TODAY); return r.ok ? null : r.error; };
  // NI-002 (Ilies, "Yes, allow tomorrow"): 14 days back to tomorrow, Sydney days.
  assert.equal(bad({ date: "2026-11-24" }), null, "tomorrow is allowed");
  assert.match(bad({ date: "2026-11-25" })!, /up to tomorrow/, "the day after tomorrow is refused");
  assert.equal(bad({ date: "2026-11-09" }), null, "14 days back is allowed");
  assert.match(bad({ date: "2026-11-08" })!, /last 14 days/, "15 days back is refused");
  assert.match(bad({ date: "2026-10-14" })!, /last 14 days/, "40 days back is refused");
  assert.equal(markDateRefusal("2027-01-01", "2026-12-31"), null, "tomorrow across a year end");
  assert.equal(markDateRefusal("2026-03-01", "2026-02-28"), null, "tomorrow across a month end");
  assert.match(bad({ date: "2026-02-30" })!, /Pick the day/);
  assert.equal(bad({ reason: "HOLIDAY" }), PICK_REASON_REFUSAL);
  assert.equal(bad({ reason: undefined }), PICK_REASON_REFUSAL);
  assert.equal(bad({ reason: "sick" }), PICK_REASON_REFUSAL, "the stored value, exactly");
  // 30 Nov 2026: "Not in" is no longer a choice for a new mark (old marks keep it - see below).
  assert.equal(bad({ reason: "NOT_IN" }), NOT_IN_RETIRED_REFUSAL);
  assert.match(NOT_IN_RETIRED_REFUSAL, /no longer a choice - pick Sick, Annual leave or Unpaid absence/);
  assert.match(bad({ resourceId: "" })!, /who/);
  assert.match(bad({ note: "owes $50 for fuel" })!, /No amounts/);
  assert.match(bad({ note: "TFN 123 456 782" })!, /bank, tax or rate/);
  assert.match(bad({ note: "BSB 062-000 acct 12345678" })!, /bank, tax or rate/);
  assert.match(bad({ note: "x".repeat(201) })!, /under 200/);
  // Undo needs a reason - also no amounts.
  assert.deepEqual(parseCancel({ reason: " wrong person " }), { ok: true, reason: "wrong person" });
  assert.equal(parseCancel({ reason: "no" }).ok, false);
  assert.equal(parseCancel({}).ok, false);
  assert.equal(parseCancel({ reason: "paid him $200" }).ok, false);
});

test("one live mark per person per day - a second is refused until the first is undone", () => {
  assert.equal(markRefusal({ lockedWeek: null, active: null }), null, "nothing there: can mark");
  assert.deepEqual(markRefusal({ lockedWeek: null, active: { reason: "SICK" } }), { error: DUPLICATE_REFUSAL("Sick"), status: 409 });
  // An undone mark doesn't stop a new one; the views keep both.
  const v = absenceViews([row({ id: "old", cancelledAt: new Date("2026-11-22T21:00:00Z"), cancelledBy: "Ilies", cancelReason: "wrong person" }), row({ id: "new", reason: "NOT_IN", createdAt: new Date("2026-11-22T21:05:00Z") })], new Set()).get(`r1|${TODAY}`)!;
  assert.equal(v.active?.id, "new");
  assert.equal(v.active?.label, "Not in");
  assert.equal(v.cancelled.length, 1, "the undone mark is kept as history");
  assert.equal(v.cancelled[0].cancelReason, "wrong person");
  // The store makes the check inside one locked transaction (two taps at once can't make two).
  const store = src("./store.ts");
  assert.match(store, /\$transaction\(async \(tx\) => \{\s*await writeLock\(tx\);[\s\S]*findFirst\(\{ where: \{ resourceId: input\.resourceId, date: input\.date, cancelledAt: null \}/);
});

test("a locked (approved) week refuses marking and undoing", () => {
  assert.deepEqual(markRefusal({ lockedWeek: "2026-11-16", active: null }), { error: LOCKED_WEEK_REFUSAL, status: 409 });
  assert.deepEqual(cancelRefusal({ row: { cancelledAt: null }, lockedWeek: "2026-11-16" }), { error: LOCKED_WEEK_REFUSAL, status: 409 });
  assert.equal(cancelRefusal({ row: { cancelledAt: null }, lockedWeek: null }), null);
  assert.equal(cancelRefusal({ row: { cancelledAt: new Date() }, lockedWeek: null })?.status, 409, "already undone");
  assert.equal(cancelRefusal({ row: null, lockedWeek: null })?.status, 404);
  // NI-004: checked first, then again INSIDE the locked transaction (after writeLock) for both mark and undo - an
  // approval landing between the first check and the write is still refused.
  const store = src("./store.ts");
  assert.match(store, /lockedWeekFor\(input\.date\)/, "mark: a first check before the transaction");
  assert.match(store, /const lockedInTx = async \(tx: Tx, date: string\) =>\s*\(await tx\.timesheetWeek\.findFirst\(\{ where: \{ weekStart: weekStartOf\(date\), reopenedAt: null \}/, "the in-transaction read uses tx");
  const markFn = store.slice(store.indexOf("export async function markAbsence"), store.indexOf("export async function cancelAbsence"));
  assert.match(markFn, /\$transaction\(async \(tx\) => \{\s*await writeLock\(tx\);[\s\S]*markRefusal\(\{ lockedWeek: await lockedInTx\(tx, input\.date\), active \}\)[\s\S]*tx\.attendanceAbsence\.create/, "mark: re-checked after writeLock, before the write");
  const cancelFn = store.slice(store.indexOf("export async function cancelAbsence"));
  assert.match(cancelFn, /\$transaction\(async \(tx\) => \{\s*await writeLock\(tx\);[\s\S]*cancelRefusal\(\{ row, lockedWeek: row \? await lockedInTx\(tx, row\.date\) : null \}\)[\s\S]*tx\.attendanceAbsence\.updateMany/, "undo: one transaction, lock read after writeLock");
  assert.doesNotMatch(cancelFn, /prisma\.attendanceAbsence/, "undo reads and writes through the transaction only");
});

test("NI-002: only an active person on that day's board (or the Office list on a weekday), or a labour hire booking", () => {
  assert.equal(whoRefusal({ type: "PERSONNEL", category: "Labourer", active: true }), null);
  assert.equal(whoRefusal({ type: "HIRE", category: "LABOUR", active: true }), null, "a labour hire booking");
  assert.match(whoRefusal({ type: "PERSONNEL", category: "Labourer", active: false })!, /switched off/, "an inactive person is refused");
  assert.match(whoRefusal({ type: "EQUIPMENT", category: null, active: true })!, /Labour register/, "a machine is refused");
  assert.match(whoRefusal(null)!, /Labour register/);
  assert.equal(onOfficeList({ type: "PERSONNEL", category: "Office", active: true }, "2026-11-23"), true, "Office staff on a Monday");
  assert.equal(onOfficeList({ type: "PERSONNEL", category: "Office", active: true }, "2026-11-22"), false, "not on a Sunday");
  assert.equal(onOfficeList({ type: "PERSONNEL", category: "Labourer", active: true }, "2026-11-23"), false);
  // The store refuses someone not allocated that day (the Sign-ins page's own jobs: ACTIVE, not cancelled).
  const store = src("./store.ts");
  assert.match(store, /if \(onOfficeList\(who, date\)\) return true;[\s\S]*prisma\.assignment\.count\(\{ where: \{ resourceId: who\.id, job: \{ date: new Date\(`\$\{date\}T00:00:00\.000Z`\), status: "ACTIVE", cancelledAt: null \} \} \}\)/);
  assert.match(store, /if \(!\(await onBoard\(who!, input\.date\)\)\) return \{ error: NOT_ALLOCATED_REFUSAL, status: 400 \}/);
  assert.match(store, /select: \{ id: true, type: true, category: true, active: true \}[\s\S]*whoRefusal\(who\)/);
  // Tomorrow's page lists the crew to mark ahead - never counted as no-shows.
  assert.match(src("../attendanceView.ts"), /const ahead: NoShow\[\] = j\.status === "ACTIVE" && date === tomorrow/);
});

test("a marked person stops counting as an unexplained no-show", () => {
  const marked = absenceViews([row()], new Set()).get(`r1|${TODAY}`)!;
  const noShows = [
    { id: "r1", name: "A", staff: true, nowhere: true, absence: marked },
    { id: "r2", name: "B", staff: true, nowhere: true },
    { id: "r3", name: "C", staff: true, nowhere: false },
    { id: "tile", name: "Labour hire", hireTile: true, absence: absenceViews([row({ resourceId: "tile" })], new Set()).get(`tile|${TODAY}`)! },
  ];
  assert.equal(noSignInCount(noShows), 1, "only B - no sign-in anywhere and not marked");
  assert.deepEqual(unexplained(noShows).map((n) => n.id), ["r2", "r3"], "the 'Expected, not signed in' count leaves out A and the marked labour hire tile");
  assert.equal(flagSummary([{ rows: [], noShows }]).noSignIn, 1, "the Sign-ins strip and the Timesheets banner (flagSummary) agree");
  // An undone mark counts again.
  const undone = absenceViews([row({ cancelledAt: new Date() })], new Set()).get(`r1|${TODAY}`)!;
  assert.equal(noSignInCount([{ nowhere: true, absence: undone }]), 1);
  // The 5a "not signed in yet" alert / today's banner leaves marked people out too.
  assert.match(src("../signinAlerts.ts"), /activeAbsenceKeys\([\s\S]*!marked\.has\(`\$\{r\.id\}\|\$\{day\}`\)/);
});

test("marked but signed in: the sign-in stands, the mark is flagged", () => {
  const v = absenceViews([row()], new Set([`r1|${TODAY}`])).get(`r1|${TODAY}`)!;
  assert.equal(v.signedIn, true);
  assert.equal(markedButSignedIn(v), true);
  assert.equal(markedButSignedIn(absenceViews([row()], new Set()).get(`r1|${TODAY}`)), false);
  assert.equal(markedButSignedInText("Sick"), "Marked Sick but signed in");
  // The Sign-ins page flags the person's sign-in lines that day (hours unchanged).
  assert.match(src("../attendanceView.ts"), /markedButSignedIn\(m\)\) \{ r\.flags\.push\("MARKED_NOT_IN"\)/);
});

const line = (o: Partial<TimesheetLine> = {}): TimesheetLine => ({
  attendanceId: "a1", date: "2026-11-17", resourceId: "r1", name: "Sam Worker", role: "Labourer", site: "Job A",
  in: "7:00 am", out: "3:30 pm", breakMinutes: 30, hours: 8, status: "CONFIRMED", allocated: true, changedByOffice: null, ...o,
});
const mark = (o: Partial<AbsenceLine> = {}): AbsenceLine => ({
  absenceId: "m1", date: "2026-11-18", resourceId: "r1", name: "Sam Worker", role: "Labourer", reason: "SICK", label: "Sick", note: "rang in", by: "Alex", at: "2026-11-17T20:00:00.000Z", ...o,
});

test("the timesheet day cell: a mark (here Sick / an old Not in) with no hours - never in the total", () => {
  assert.deepEqual(timesheetDayCell(mark(), []), { label: "Sick", hours: null, warn: false, text: "Sick" });
  assert.deepEqual(timesheetDayCell(mark({ reason: "NOT_IN", label: "Not in" }), [{ hours: 8 }]), { label: "Not in", hours: null, warn: true, text: "Marked Not in but signed in" });
  assert.equal(timesheetDayCell(null, []), null);
  const [p] = peopleOf("2026-11-16", [line()], [], [], [mark()]);
  assert.equal(p.total, 8, "the mark adds no hours");
  assert.equal(p.issues, 0, "and never holds up the approval");
  assert.equal(p.absences?.["2026-11-18"]?.label, "Sick");
  // Someone marked with no sign-in that week still has a row - 0 hours.
  const [only] = peopleOf("2026-11-16", [], [], [], [mark()]);
  assert.equal(only.total, 0);
  assert.equal(only.name, "Sam Worker");
});

test("the exports carry a text marker with no hours, and still pass the payroll file check", () => {
  const csv = timesheetCsv("2026-11-16", [line(), line({ attendanceId: "a2", date: "2026-11-19" })], null, [], { absences: [mark(), mark({ absenceId: "m2", date: "2026-11-19", reason: "NOT_IN", label: "Not in", note: null })] });
  const rows = csv.split("\r\n");
  const sick = rows.find((r) => r.includes(",2026-11-18,"))!;
  // NI-001 b: the label, who marked it and the check - never the note.
  assert.equal(sick, "Sam Worker,Labourer,2026-11-18,Wed,Sick,,,,,,,,Sick,Sick - no hours; Marked by Alex");
  assert.ok(!csv.includes("rang in"), "the note is not in the Managers' CSV");
  const notIn = rows.find((r) => r.includes(",2026-11-19,") && r.includes("Not in"))!;
  assert.match(notIn, /,Not in,,,,,,,,Not in,Not in - no hours; Marked by Alex; Marked Not in but signed in - check$/);
  assert.ok(rows.some((r) => r.startsWith("Sam Worker,Labourer,,WEEK TOTAL,,,,,16,")), "the week total is the sign-ins only");
  assert.ok(fileIsSafe(csv));
  assert.equal(absenceCsvNotes(mark({ note: null }), false), "Sick - no hours; Marked by Alex");
  // Accounts' copy: the same marker; any amount that got into a note is taken out; fileIsSafe passes.
  const acc = accountsTimesheetCsv("2026-11-16", [line()], null, [], [], [mark({ note: "owed $40 - flu" })])!;
  assert.ok(acc && fileIsSafe(acc) && !acc.includes("$"));
  assert.ok(acc.includes(",Sick,,,,,,,,Sick,Sick - no hours; Marked by Alex"));
  assert.ok(!acc.includes("flu") && !acc.includes("owed"), "the note is not in accounts' CSV either");
  // The payroll summary CSV: label, marked by and check - no Note column.
  const pay = src("../payroll/store.ts");
  assert.match(pay, /\["Person", "Date", "Marked", "Marked by", "Check"\]/);
  assert.doesNotMatch(pay.slice(pay.indexOf("Absences (Sick / Annual leave / Unpaid absence) - marked by the office")), /a\.note/, "the summary rows never read the note");
  // The approval locks the marks into the week's snapshot; both exports pass them through.
  assert.match(src("../../app/api/timesheets/route.ts"), /const snapshot: TimesheetSnapshot = \{ weekStart, lines, travel, tipRuns, absences \}/);
  assert.match(src("../../app/api/timesheets/export/route.ts"), /timesheetCsv\(weekStart, lines, approval, travel, \{ tipRuns, absences, tail \}\)/);
  assert.match(src("../../app/api/accounts/timesheets/export/route.ts"), /accountsTimesheetCsv\(weekStart, lines, approval, travel, tipRuns, absences\)/);
  assert.match(src("../timesheets.ts"), /const shownAbsences = snap \? snap\.absences \?\? \[\] : absencesNow/, "a locked week shows the marks it was approved with");
});

test("NI-001 a + c: the note hint, and the review-only TIMESHEETS login never sees a note", () => {
  assert.equal(NOTE_HINT, "e.g. rang in at 6am - no medical details");
  assert.match(src("../../components/attendance/NotInToday.tsx"), /placeholder=\{NOTE_HINT\}/);
  const people = [{ resourceId: "r1", absences: { "2026-11-18": mark({ note: "flu" }) } }, { resourceId: "r2" }];
  const out = withoutAbsenceNotes(people);
  assert.equal(out[0].absences!["2026-11-18"].note, null, "the note is taken out");
  assert.equal(out[0].absences!["2026-11-18"].label, "Sick", "the label stays");
  assert.equal(people[0].absences?.["2026-11-18"].note, "flu", "the original isn't changed");
  assert.match(src("../../app/api/timesheets/route.ts"), /if \(user\?\.role === "TIMESHEETS"\) week\.people = withoutAbsenceNotes\(week\.people\);/);
});

test("NI-003: an absence name or 'marked by' that trips the file check becomes 'Name to check' and is listed", () => {
  const pay = src("../payroll/store.ts");
  assert.match(pay, /name: payText\(m\.name, "Someone", m\.date, toCheck, "name"\)/);
  assert.match(pay, /by: payText\(m\.by, "Office", m\.date, toCheck, "marked by"\)/);
  assert.match(pay, /if \(toCheck\.length\) absenceChecks\.push\(/);
  assert.match(pay, /namesToCheck: \[\.\.\.lines\.filter[\s\S]*\.\.\.absenceChecks\]/);
});

test("who may: Managers, Admins and the coordinator - never by loosening guard(); nothing is deleted", () => {
  for (const rel of ["../../app/api/attendance/absence/route.ts", "../../app/api/attendance/absence/[id]/cancel/route.ts"]) {
    const code = src(rel);
    assert.match(code, /export const POST = withErrorHandling\(async \([^)]*\) => \{\s*const denied = await guardOrCoordinator\("MANAGER"\);\s*if \(denied\) return denied;/, `${rel}: guardOrCoordinator("MANAGER") first`);
    assert.doesNotMatch(code, /export const (GET|PUT|PATCH|DELETE)/, `${rel}: POST only`);
  }
  for (const r of ["MANAGER", "ADMIN", "COORDINATOR"]) assert.equal(coordinatorOr(r, "MANAGER"), true, r);
  for (const r of ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD", "nonsense"]) assert.equal(coordinatorOr(r, "MANAGER"), false, r);
  // Keep forever: the store never deletes a mark (undo fills the cancelled fields).
  assert.doesNotMatch(src("./store.ts"), /\.delete(Many)?\(/);
  // No site link reaches it: the routes are under /api/attendance, never /api/site.
  assert.doesNotMatch(src("../../app/api/attendance/absence/route.ts"), /resolveLink|siteLinks/);
});

// 30 Nov 2026 (Ilies: "also want to add to the absense options for the guys anunual leave, sick and unpaid absence"):
// the choices are exactly Sick, Annual leave, Unpaid absence; "Not in" is no longer offered, but old marks keep showing
// it. Shown on the timesheets and in the hours-only exports - a label only, no hours or pay.
test("the choices: Sick, Annual leave, Unpaid absence - in that order; Not in only on old marks", () => {
  assert.deepEqual([...MARK_REASONS], ["SICK", "ANNUAL_LEAVE", "UNPAID"]);
  assert.deepEqual(MARK_REASONS.map((r) => ABSENCE_LABEL[r]), ["Sick", "Annual leave", "Unpaid absence"]);
  assert.equal(isMarkReason("NOT_IN"), false, "Not in can't be picked");
  for (const r of MARK_REASONS) assert.equal(isMarkReason(r), true, r);
  // Stored values: the three plus the old NOT_IN - every one still has its label.
  assert.deepEqual([...ABSENCE_REASONS].sort(), ["ANNUAL_LEAVE", "NOT_IN", "SICK", "UNPAID"]);
  assert.equal(isAbsenceReason("NOT_IN"), true);
  assert.equal(absenceLabel("NOT_IN"), "Not in");
  assert.equal(absenceLabel("ANNUAL_LEAVE"), "Annual leave");
  assert.equal(absenceLabel("UNPAID"), "Unpaid absence");
  // An old Not in row reads back as it was.
  const old = toMark(row({ reason: "NOT_IN" }));
  assert.equal(old.reason, "NOT_IN");
  assert.equal(old.label, "Not in");
  assert.deepEqual(markRefusal({ lockedWeek: null, active: { reason: "NOT_IN" } }), { error: DUPLICATE_REFUSAL("Not in"), status: 409 }, "an old live Not in still blocks a second mark until undone");
  assert.deepEqual(markRefusal({ lockedWeek: null, active: { reason: "ANNUAL_LEAVE" } }), { error: DUPLICATE_REFUSAL("Annual leave"), status: 409 });
  // The Sign-ins page picker offers MARK_REASONS (never every label, which would bring Not in back).
  const picker = src("../../components/attendance/NotInToday.tsx");
  assert.match(picker, /\{MARK_REASONS\.map\(\(r\) => \(/);
  assert.doesNotMatch(picker, /Object\.keys\(ABSENCE_LABEL\)/);
  // The route still goes through parseMark (so NOT_IN is refused there too), and the window / who rules are unchanged.
  assert.match(src("../../app/api/attendance/absence/route.ts"), /const parsed = parseMark\(await req\.json\(\)\.catch\(\(\) => \(\{\}\)\), todaySydney\(\)\);/);
});

test("the flag, the timesheet cell, the exports and My hours carry each new label - never any hours", () => {
  for (const [reason, label] of [["ANNUAL_LEAVE", "Annual leave"], ["UNPAID", "Unpaid absence"], ["SICK", "Sick"]] as const) {
    const v = absenceViews([row({ reason })], new Set([`r1|${TODAY}`])).get(`r1|${TODAY}`)!;
    assert.equal(v.active?.label, label);
    assert.equal(markedButSignedIn(v), true);
    assert.equal(markedButSignedInText(v.active!.label), `Marked ${label} but signed in`);
    assert.deepEqual(timesheetDayCell(mark({ reason, label }), []), { label, hours: null, warn: false, text: label });
    assert.deepEqual(timesheetDayCell(mark({ reason, label }), [{ hours: 8 }]), { label, hours: null, warn: true, text: `Marked ${label} but signed in` });
  }
  // A week: a sign-in Tue, Annual leave Wed, Unpaid absence Thu (and signed in Thu too), an old Not in Fri.
  const marks = [
    mark({ absenceId: "al", date: "2026-11-18", reason: "ANNUAL_LEAVE", label: "Annual leave" }),
    mark({ absenceId: "up", date: "2026-11-19", reason: "UNPAID", label: "Unpaid absence", note: null }),
    mark({ absenceId: "ni", date: "2026-11-20", reason: "NOT_IN", label: "Not in", note: null }),
  ];
  const lines = [line(), line({ attendanceId: "a2", date: "2026-11-19" })];
  const [p] = peopleOf("2026-11-16", lines, [], [], marks);
  assert.equal(p.total, 16, "annual leave adds no paid hours - the week is the sign-ins only");
  assert.equal(p.issues, 0);
  assert.equal(p.absences?.["2026-11-18"]?.label, "Annual leave");
  assert.equal(p.absences?.["2026-11-20"]?.label, "Not in", "an old Not in still shows");
  const csv = timesheetCsv("2026-11-16", lines, null, [], { absences: marks });
  const rows = csv.split("\r\n");
  assert.ok(rows.includes("Sam Worker,Labourer,2026-11-18,Wed,Annual leave,,,,,,,,Annual leave,Annual leave - no hours; Marked by Alex"));
  assert.ok(rows.includes("Sam Worker,Labourer,2026-11-19,Thu,Unpaid absence,,,,,,,,Unpaid absence,Unpaid absence - no hours; Marked by Alex; Marked Unpaid absence but signed in - check"));
  assert.ok(rows.includes("Sam Worker,Labourer,2026-11-20,Fri,Not in,,,,,,,,Not in,Not in - no hours; Marked by Alex"));
  assert.ok(rows.some((r) => r.startsWith("Sam Worker,Labourer,,WEEK TOTAL,,,,,16,")), "the week total is the sign-ins only");
  assert.ok(!csv.includes("rang in"), "never the note");
  assert.ok(fileIsSafe(csv));
  const acc = accountsTimesheetCsv("2026-11-16", lines, null, [], [], marks)!;
  assert.ok(acc && fileIsSafe(acc));
  assert.ok(acc.includes(",Annual leave,,,,,,,,Annual leave,Annual leave - no hours; Marked by Alex"));
  assert.ok(acc.includes(",Unpaid absence,,,,,,,,Unpaid absence,Unpaid absence - no hours; Marked by Alex; Marked Unpaid absence but signed in - check"));
  // My hours: the label only (never the note), no hours on that day.
  const w = myWeek({ name: "Sam", weekStart: "2026-11-16", dates: ["2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"], currentWeekStart: "2026-11-16", person: p, locked: false, review: null });
  const wed = w.days.find((d) => d.date === "2026-11-18")!;
  assert.equal(wed.note, "Annual leave");
  assert.equal(wed.lines.length, 0, "no hours line for annual leave");
  assert.equal(w.days.find((d) => d.date === "2026-11-19")!.note, "Unpaid absence");
  assert.equal(w.total, 16);
  assert.ok(!JSON.stringify(w).includes("rang in"), "My hours never carries the note");
});
