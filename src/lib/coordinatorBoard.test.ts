// The live board and projects for the COORDINATOR login (lib/coordinatorBoard.ts, Ilies 6 Dec 2026: "Yes, Alex, live
// board" and "Name, client, address, status").
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoMoney } from "./moneyGuard";
import { HIDDEN_AMOUNT, NO_AMOUNTS_IN_TEXT } from "./coordinatorHire";
import {
  COORDINATOR_PROJECT_CREATE_FIELDS, COORDINATOR_PROJECT_EDIT_FIELDS, JOB_STATUS_REFUSED, PLAIN_TEXT, PROJECT_ARCHIVED_REFUSED,
  PROJECT_COMPLETED_REFUSED, PROJECT_STATUS_REFUSED, TILE_NEVER, coordinatorAssignmentProblem, coordinatorJobWrite, coordinatorProjectReply,
  coordinatorProjectWrite,
  forCoordinatorBoard, toCoordinatorTile,
  ATTACH_REFUSED, JOB_COMPLETED_REFUSED, JOB_NUMBER_REFUSED, NOT_A_SITE_NAME, NOT_A_SITE_RENAME, OVERRIDE_REFUSED, briefIsTheOffices,
  coordinatorCancelProblem,
  NOT_A_SITE_JOB, completedKeptNote,
} from "./coordinatorBoard";

const stored = { name: "Smith St", client: "CD Constructions", address: "1 Smith St", status: "ACTIVE", archived: false };
const err = (x: unknown) => (x as { error?: string; status?: number });

test("a new project: name, client, address, Active / Stand down, start day and hours - nothing else", () => {
  const ok = coordinatorProjectWrite({ name: "  Coles Mt Hutton ", client: "Coles", address: "5 Main Rd", status: "INACTIVE", startDate: "2026-12-14", dayStart: "7am", dayEnd: "3:30pm", nightStart: "", nightEnd: null }, null);
  assert.ok("body" in ok, JSON.stringify(ok));
  assert.deepEqual(ok.body, { name: "Coles Mt Hutton", client: "Coles", address: "5 Main Rd", status: "INACTIVE", startDate: "2026-12-14", dayStart: "7am", dayEnd: "3:30pm", nightStart: null, nightEnd: null });
  assert.ok(COORDINATOR_PROJECT_CREATE_FIELDS.includes("dayStart") && !COORDINATOR_PROJECT_CREATE_FIELDS.includes("jobNo"));
  // A name is needed.
  assert.equal(err(coordinatorProjectWrite({ client: "Coles" }, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite({ name: "   " }, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite({ name: "X" }, null)).status, 400); // 2 characters at least
  assert.equal(err(coordinatorProjectWrite({ name: "x".repeat(121) }, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite({ name: "Coles", startDate: "2026-02-31" }, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite({ name: "Coles", dayStart: "x".repeat(17) }, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite(null, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite([], null)).status, 400);
});

test("money and other fields are refused with 400, never dropped", () => {
  for (const extra of [{ contractValue: 100000 }, { contractValueNotes: "x" }, { jobNo: "26_171" }, { quoteNo: "26_255" }, { regional: true }, { notes: "x" },
    { archived: true }, { unpaidBreakMinutes: 30 }, { scopeOfWorks: "x" }, { expectedCompletion: "TBC" }, { officeContactId: "x" }]) {
    const r = err(coordinatorProjectWrite({ name: "Coles", ...extra }, null));
    assert.equal(r.status, 400, JSON.stringify(extra));
    assert.match(r.error ?? "", new RegExp(Object.keys(extra)[0]));
    assert.equal(err(coordinatorProjectWrite({ name: "Coles", ...extra }, stored)).status, 400, `edit ${JSON.stringify(extra)}`);
  }
  // A change: start day and hours are not his to change on an existing project (Ilies: name, client, address, status).
  assert.equal(err(coordinatorProjectWrite({ startDate: "2026-12-14" }, stored)).status, 400);
  assert.equal(err(coordinatorProjectWrite({ dayStart: "6am" }, stored)).status, 400);
  assert.deepEqual([...COORDINATOR_PROJECT_EDIT_FIELDS], ["name", "client", "address", "status"]);
  // An amount, a "$", hidden characters or a line break in a name / client / address.
  for (const bad of ["Coles $4,500", "Coles $", "4500 dollars job"]) {
    const r = err(coordinatorProjectWrite({ name: bad }, null));
    assert.equal(r.status, 400, bad);
    assert.equal(r.error, NO_AMOUNTS_IN_TEXT, bad);
  }
  for (const bad of ["Coles‮evil", "Coles​x", "Coles\nSt", "Coles\u0007"]) assert.equal(err(coordinatorProjectWrite({ name: bad }, null)).error, PLAIN_TEXT, JSON.stringify(bad));
});

test("status: Active <-> Stand down only; a Completed or archived project stays a Manager's", () => {
  assert.deepEqual(coordinatorProjectWrite({ status: "INACTIVE" }, stored), { body: { status: "INACTIVE" } });
  assert.deepEqual(coordinatorProjectWrite({ status: "ACTIVE" }, { ...stored, status: "INACTIVE" }), { body: { status: "ACTIVE" } });
  for (const s of ["COMPLETED", "CANCELLED", "STAND_DOWN", "", null]) {
    assert.equal(err(coordinatorProjectWrite({ status: s }, stored)).error, PROJECT_STATUS_REFUSED, String(s));
    assert.equal(err(coordinatorProjectWrite({ name: "New one", status: s }, null)).status, 400, String(s));
  }
  // Completed -> Active is a Manager's (the project picker's "Active again").
  const done = { ...stored, status: "COMPLETED" };
  assert.deepEqual(err(coordinatorProjectWrite({ status: "ACTIVE" }, done)), { error: PROJECT_COMPLETED_REFUSED, status: 403 });
  assert.equal(err(coordinatorProjectWrite({ name: "Renamed" }, done)).status, 403);
  assert.deepEqual(err(coordinatorProjectWrite({ name: "Renamed" }, { ...stored, archived: true })), { error: PROJECT_ARCHIVED_REFUSED, status: 403 });
});

test("a rename: sent back as shown is unchanged; a name holding an amount he can't see stays the office's", () => {
  assert.deepEqual(coordinatorProjectWrite({ name: "Smith St Stage 2", client: "CD Constructions", address: " 1 Smith St " }, stored), { body: { name: "Smith St Stage 2" } });
  assert.deepEqual(coordinatorProjectWrite({ client: "" }, stored), { body: { client: null } }); // clearing the client is a change
  const hidden = { ...stored, address: "1 Smith St (gate fee $50)" };
  const shownAddress = "1 Smith St (gate fee (amount not recorded))";
  assert.deepEqual(coordinatorProjectWrite({ address: shownAddress }, hidden), { body: {} });
  assert.deepEqual(err(coordinatorProjectWrite({ address: "2 Smith St" }, hidden)), { error: HIDDEN_AMOUNT, status: 409 });
});

test("his project reply: names and hours only, amounts taken out", () => {
  const out = coordinatorProjectReply({ id: "p1", name: "Smith St", client: "CD", address: "1 Smith St", status: "ACTIVE", contractValue: 450000, contractValueNotes: "$450k", notes: "Variation $4,500", jobNo: "26_171", regional: true });
  assert.deepEqual(Object.keys(out).sort(), ["address", "client", "id", "jobNo", "name", "status"]);
  assert.ok(assertNoMoney(JSON.stringify(out)));
});

test("jobs: Active / Stand down only, a day brief holding an amount he can't see stays the office's", () => {
  assert.ok("body" in coordinatorJobWrite({ title: "Smith St", date: "2026-12-07", status: "ACTIVE", dayBrief: "Strip-out level 2\nBring the 5t" }, null));
  assert.ok("body" in coordinatorJobWrite({ title: "Smith St", date: "2026-12-07", status: "INACTIVE", notRunning: true }, null));
  for (const s of ["COMPLETED", "CANCELLED", "DONE"]) assert.deepEqual(err(coordinatorJobWrite({ status: s }, { title: "x" })), { error: JOB_STATUS_REFUSED, status: 400 });
  assert.equal(err(coordinatorJobWrite({ title: "Smith St", date: "2026-12-07", dayBrief: "Tip fee $450" }, null)).status, 400);
  assert.equal(err(coordinatorJobWrite({ title: "Smith St $", date: "2026-12-07" }, null)).error, NO_AMOUNTS_IN_TEXT);
  assert.equal(err(coordinatorJobWrite({ title: "Smith‮St", date: "2026-12-07" }, null)).error, PLAIN_TEXT);
  assert.equal(err(coordinatorJobWrite({ title: "Smith\nSt", date: "2026-12-07" }, null)).error, PLAIN_TEXT);
  const job = { title: "Smith St", client: "CD", siteCode: "26_171", siteAddress: "1 Smith St", dayBrief: "Tip fee $450 - cash" };
  const shownBrief = "Tip fee (amount not recorded) - cash";
  // The form sent back as shown: the brief is dropped (kept as stored), the times go through.
  assert.deepEqual(coordinatorJobWrite({ ...job, dayBrief: shownBrief, startTime: "6am" }, job), { body: { startTime: "6am" } });
  assert.deepEqual(err(coordinatorJobWrite({ dayBrief: "New brief" }, job)), { error: HIDDEN_AMOUNT, status: 409 });
  assert.deepEqual(coordinatorJobWrite({ dayBrief: null }, { ...job, dayBrief: "Plain" }), { body: { dayBrief: null } });
});

test("a board tile for him: an allow-list - no rate, pay field, phone, note or limit", () => {
  const r = {
    id: "r1", name: "Sam ($5 Labour)", type: "PERSONNEL", category: "Labourer", role: "Lead", identifier: null, status: "AVAILABLE", detail: "Ticket $40 paid",
    ownership: "OWNED", agency: null, fullTime: true, active: true, phone: "0400 000 000", email: "sam@example.test", tickets: "WP", notes: "Pay $45/h",
    payClass: "L2", engagement: "ABN", gstRegistered: true, ordinaryRate: 45, payRateNotes: "x", dailyRateExGst: 600, hireRate: 9, rate: "$9/h", maxDaysPerWeek: 3,
    hireRef: "PO-1", hireSource: "Email", offHiredOn: "2026-12-01", offHireDate: "2026-12-02",
    assignments: [{ id: "a1", job: { id: "j1", title: "Smith St $500 day", date: new Date("2026-12-07T00:00:00Z"), shift: "DAY" } }],
  };
  const t = toCoordinatorTile(r);
  for (const f of TILE_NEVER) assert.ok(t[f] == null, f);
  assert.equal(t.fullTime, true);
  assert.equal(t.offHiredOn, "2026-12-01");
  assert.equal(t.role, "Lead");
  assert.ok(assertNoMoney(JSON.stringify(t)), JSON.stringify(t));
  assert.ok((t.assignments as { job: { date: unknown } }[])[0].job.date instanceof Date);
});

test("board replies: every nested resource becomes a tile and free text loses its amounts", () => {
  const jobs = [{
    id: "j1", title: "Smith St", dayBrief: "Tip $450", date: "2026-12-07",
    assignments: [{ id: "a1", role: "Lead", resource: { id: "r1", name: "Sam", type: "PERSONNEL", ordinaryRate: 45, phone: "0400", notes: "x" } }],
  }];
  const out = forCoordinatorBoard(jobs);
  assert.ok(assertNoMoney(JSON.stringify(out)), JSON.stringify(out));
  const res = out[0].assignments[0].resource as Record<string, unknown>;
  assert.equal(res.ordinaryRate, undefined);
  assert.equal(res.phone, null);
  assert.equal(res.name, "Sam");
  assert.equal(out[0].assignments[0].role, "Lead");
  // A single allocation (POST /api/assignments) too.
  const one = forCoordinatorBoard({ id: "a2", jobId: "j1", resource: { id: "r2", name: "5t excavator", type: "EQUIPMENT", dailyRateExGst: 600 } });
  assert.equal((one.resource as Record<string, unknown>).dailyRateExGst, undefined);
});

test("an allocation: no role, or a short plain role - never an amount or hidden characters", () => {
  assert.equal(coordinatorAssignmentProblem({ jobId: "j", resourceId: "r" }), null);
  assert.equal(coordinatorAssignmentProblem({ jobId: "j", resourceId: "r", role: "Supervisor" }), null);
  assert.equal(coordinatorAssignmentProblem({ role: null }), null);
  assert.equal(err(coordinatorAssignmentProblem(null)).status, 400);
  assert.equal(err(coordinatorAssignmentProblem({ role: 5 })).status, 400);
  assert.equal(err(coordinatorAssignmentProblem({ role: "x".repeat(41) })).status, 400);
  assert.equal(err(coordinatorAssignmentProblem({ role: "Lead​" })).error, PLAIN_TEXT);
  assert.equal(err(coordinatorAssignmentProblem({ role: "Lead\nhand" })).error, PLAIN_TEXT);
  assert.equal(err(coordinatorAssignmentProblem({ role: "Lead $50" })).error, NO_AMOUNTS_IN_TEXT);
});

// ---------- security fixes CL-001..CL-006 (Ilies approved 6 Dec 2026) ----------

const liveJob = { title: "Smith St", client: "CD", siteCode: "26_171", siteAddress: "1 Smith St", dayBrief: "Strip-out", status: "ACTIVE" };

test("CL-001: a change to a live job carries only his fields; attaching to a project is refused", () => {
  const ok = coordinatorJobWrite({ date: "2026-12-08", shift: "NIGHT", startTime: "9pm", endTime: "5am", status: "INACTIVE", notRunning: true, sortOrder: 3, dateCheckNote: "client asked" }, liveJob);
  assert.ok("body" in ok, JSON.stringify(ok));
  assert.deepEqual(err(coordinatorJobWrite({ projectId: "p1" }, liveJob)), { error: ATTACH_REFUSED, status: 400 });
  for (const k of ["colorTag", "cancelledAt", "dateCheckBy", "createdAt", "id"]) assert.equal(err(coordinatorJobWrite({ [k]: "x" }, liveJob)).status, 400, k);
  // A new job keeps its project.
  assert.ok("body" in coordinatorJobWrite({ projectId: "p1", title: "Smith St", date: "2026-12-08" }, null));
  // The days-a-week override still meets the Admin-only refusal - on a job move and an allocation.
  assert.deepEqual(err(coordinatorJobWrite({ date: "2026-12-09", overrideReason: "short-staffed" }, liveJob)), { error: OVERRIDE_REFUSED, status: 403 });
  assert.deepEqual(err(coordinatorAssignmentProblem({ jobId: "j", resourceId: "r", overrideReason: "short-staffed" })), { error: OVERRIDE_REFUSED, status: 403 });
  assert.equal(err(coordinatorJobWrite({ notRunning: "yes" }, liveJob)).status, 400);
  assert.equal(err(coordinatorJobWrite({ shift: "EVENING" }, liveJob)).status, 400);
  assert.equal(err(coordinatorJobWrite({ date: "2026-02-31" }, liveJob)).status, 400);
  assert.equal(err(coordinatorJobWrite({ sortOrder: "1" }, liveJob)).status, 400);
});

test("CL-002: a completed job stays a Manager's", () => {
  assert.deepEqual(err(coordinatorJobWrite({ startTime: "6am" }, { ...liveJob, status: "COMPLETED" })), { error: JOB_COMPLETED_REFUSED, status: 403 });
});

test("CL-003: the job number is the project's - sent back unchanged is fine, anything else refused", () => {
  assert.deepEqual(coordinatorJobWrite({ siteCode: "26_171", startTime: "6am" }, liveJob), { body: { startTime: "6am" } });
  assert.deepEqual(err(coordinatorJobWrite({ siteCode: "26_999" }, liveJob)), { error: JOB_NUMBER_REFUSED, status: 400 });
  assert.deepEqual(err(coordinatorJobWrite({ siteCode: null }, liveJob)), { error: JOB_NUMBER_REFUSED, status: 400 });
  assert.deepEqual(err(coordinatorJobWrite({ title: "Smith St", date: "2026-12-08", siteCode: "26_171" }, null)), { error: JOB_NUMBER_REFUSED, status: 400 });
  assert.ok("body" in coordinatorJobWrite({ title: "Smith St", date: "2026-12-08", siteCode: "" }, null));
});

test("CL-004: times, the date-check reason and a cancel reason are short plain text; a status is never null; the board's colours", () => {
  for (const v of ["7am $50", "7am‮", "7am\nx", "x".repeat(17)]) assert.equal(err(coordinatorJobWrite({ startTime: v }, liveJob)).status, 400, v);
  assert.ok("body" in coordinatorJobWrite({ startTime: null, endTime: "" }, liveJob));
  for (const v of ["client paid $500", "ok​", "x".repeat(201)]) assert.equal(err(coordinatorJobWrite({ dateCheckNote: v }, liveJob)).status, 400, v);
  for (const v of [null, 5, "", "COMPLETED"]) assert.equal(err(coordinatorJobWrite({ status: v }, liveJob)).status, 400, String(v));
  assert.ok("body" in coordinatorJobWrite({ title: "Smith St", date: "2026-12-08", colorTag: "purple" }, null));
  assert.equal(err(coordinatorJobWrite({ title: "Smith St", date: "2026-12-08", colorTag: "red;x" }, null)).status, 400);
  assert.equal(coordinatorCancelProblem({ reason: "Client postponed" }), null);
  for (const v of [undefined, "", "ab", "x".repeat(301), "Refund $400", "Bad‮reason"]) assert.equal(err(coordinatorCancelProblem({ reason: v })).status, 400, String(v));
});

test("CL-005: a day brief holding an amount is the office's", () => {
  assert.equal(briefIsTheOffices("Tip fee $450 - cash"), true);
  assert.equal(briefIsTheOffices("Bring the long ladder"), false);
  assert.equal(briefIsTheOffices(null), false);
});

test("CL-006: the Yard and test projects - never made, never renamed, nothing renamed into one", () => {
  for (const name of ["Yard", "yard", "TEST x", "Test project"]) assert.deepEqual(err(coordinatorProjectWrite({ name }, null)), { error: NOT_A_SITE_NAME, status: 400 }, name);
  assert.deepEqual(err(coordinatorProjectWrite({ name: "Yard" }, stored)), { error: NOT_A_SITE_NAME, status: 400 });
  const yard = { ...stored, name: "Yard" };
  assert.deepEqual(err(coordinatorProjectWrite({ name: "Yard 2" }, yard)), { error: NOT_A_SITE_RENAME, status: 400 });
  assert.deepEqual(coordinatorProjectWrite({ name: "Yard", address: "2 Depot Rd" }, yard), { body: { address: "2 Depot Rd" } });
  assert.ok("body" in coordinatorProjectWrite({ name: "Yarra St" }, null));
  assert.ok("body" in coordinatorProjectWrite({ name: "Testing Lab fitout" }, null));
});

// ---------- retest fixes CL-010, CL-011 (Ilies approved 7 Dec 2026) ----------

test("CL-010: his copy reports the completed jobs it left alone, in his clear's words", () => {
  assert.equal(completedKeptNote(0), null);
  assert.equal(completedKeptNote(1), "1 completed job left as it is - a Manager's.");
  assert.equal(completedKeptNote(3), "3 completed jobs left as they are - a Manager's.");
});

test("CL-011: a job is never named as the Yard or a test job - new or renamed; an unchanged name is fine", () => {
  for (const title of ["TEST x", "Test job", "Yard", " yard "]) {
    assert.deepEqual(err(coordinatorJobWrite({ title, date: "2026-12-08" }, null)), { error: NOT_A_SITE_JOB, status: 400 }, title);
    assert.deepEqual(err(coordinatorJobWrite({ title }, liveJob)), { error: NOT_A_SITE_JOB, status: 400 }, title);
  }
  // Sent back as it is on a job already named so (the Yard's own job): unchanged, dropped - not refused.
  assert.deepEqual(coordinatorJobWrite({ title: "Yard", startTime: "6am" }, { ...liveJob, title: "Yard" }), { body: { startTime: "6am" } });
  // A new job with no title of its own (it takes the project's) and ordinary site names still pass.
  assert.ok("body" in coordinatorJobWrite({ projectId: "p1", date: "2026-12-08" }, null));
  for (const title of ["Yarra St", "Testing Lab fitout"]) assert.ok("body" in coordinatorJobWrite({ title }, liveJob), title);
});
