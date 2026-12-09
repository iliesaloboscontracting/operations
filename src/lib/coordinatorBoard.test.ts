// The live board and projects for the COORDINATOR login (lib/coordinatorBoard.ts). Since 10 Dec 2026 he works them as a
// Manager does (Ilies: "give alex unrestricted access to allocations ... not allow him to send it ... he cannot make
// changes to hours or adjust sign in times" + "Let him see and change money" - "go"); only these rules are his own.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ARCHIVE_REFUSED, BREAK_REFUSED, NOT_A_SITE_JOB, NOT_A_SITE_NAME, NOT_A_SITE_RENAME, PROJECT_ARCHIVED_REFUSED,
  attachChangesHours, boardViewRole, coordinatorJobWrite, coordinatorProjectWrite, cutBoardReply, cutResourceForCoordinator, seesProjectMoney,
} from "./coordinatorBoard";

const stored = { name: "Smith St", archived: false, unpaidBreakMinutes: 30 };
const err = (x: unknown) => (x as { error?: string; status?: number });

test("10 Dec 2026: every project field a Manager sends goes through as it is - money, numbers, dates, Completed", () => {
  const body = {
    name: "Smith St Stage 2", client: "CD", jobNo: "26_171", quoteNo: "26_255", address: "1 Smith St", status: "COMPLETED",
    startDate: "2026-12-14", regional: true, contractValue: 125000, contractValueNotes: "$125k ex GST", notes: "gate fee $50",
    scopeOfWorks: "Strip out", expectedCompletion: "2027-01-30", officeContactId: "r1", dayStart: "6am", bookings: "STAND_DOWN",
  };
  assert.deepEqual(coordinatorProjectWrite(body, stored), { body });
  assert.deepEqual(coordinatorProjectWrite({ name: "Coles", contractValue: 9000, status: "COMPLETED" }, null), { body: { name: "Coles", contractValue: 9000, status: "COMPLETED" } });
  // A Completed project is his to change and to reopen.
  assert.deepEqual(coordinatorProjectWrite({ status: "ACTIVE" }, { ...stored, status: "COMPLETED" } as never), { body: { status: "ACTIVE" } });
  assert.equal(err(coordinatorProjectWrite(null, null)).status, 400);
  assert.equal(err(coordinatorProjectWrite([], stored)).status, 400);
});

test("never archiving, never an archived project", () => {
  assert.deepEqual(err(coordinatorProjectWrite({ archived: true }, stored)), { error: ARCHIVE_REFUSED, status: 403 });
  assert.deepEqual(err(coordinatorProjectWrite({ name: "Coles", archived: true }, null)), { error: ARCHIVE_REFUSED, status: 403 });
  assert.deepEqual(err(coordinatorProjectWrite({ archived: "true" }, stored)), { error: ARCHIVE_REFUSED, status: 403 });
  // The project form sends `archived` back as it is - fine.
  assert.ok("body" in coordinatorProjectWrite({ name: "Smith St", archived: false }, stored));
  assert.ok("body" in coordinatorProjectWrite({ name: "Coles", archived: false }, null));
  assert.deepEqual(err(coordinatorProjectWrite({ archived: false }, { ...stored, archived: true })), { error: PROJECT_ARCHIVED_REFUSED, status: 403 });
  assert.deepEqual(err(coordinatorProjectWrite({ client: "x" }, { ...stored, archived: true })), { error: PROJECT_ARCHIVED_REFUSED, status: 403 });
});

test("the unpaid break changes hours: never his to change (the same value back is fine)", () => {
  for (const v of [45, "45", 0, null, ""]) assert.deepEqual(err(coordinatorProjectWrite({ unpaidBreakMinutes: v }, stored)), { error: BREAK_REFUSED, status: 403 }, String(v));
  for (const v of [30, "30"]) assert.ok("body" in coordinatorProjectWrite({ unpaidBreakMinutes: v }, stored), String(v));
  for (const v of [null, "", undefined]) assert.ok("body" in coordinatorProjectWrite({ unpaidBreakMinutes: v }, { ...stored, unpaidBreakMinutes: null }), String(v));
  // AB-006 (Ilies approved 10 Dec 2026): a new project takes the schema default 30 - absent or exactly 30, nothing else.
  for (const v of [30, "30"]) assert.ok("body" in coordinatorProjectWrite({ name: "Coles", unpaidBreakMinutes: v }, null), String(v));
  assert.ok("body" in coordinatorProjectWrite({ name: "Coles" }, null), "absent");
  for (const v of [null, "", 45, "45", 0, "abc"]) assert.deepEqual(err(coordinatorProjectWrite({ name: "Coles", unpaidBreakMinutes: v }, null)), { error: BREAK_REFUSED, status: 403 }, String(v));
});

test("CL-006 kept: the Yard and test projects - never made, never renamed, nothing renamed into one", () => {
  for (const name of ["Yard", "yard", "TEST x", "Test project"]) assert.deepEqual(err(coordinatorProjectWrite({ name }, null)), { error: NOT_A_SITE_NAME, status: 400 }, name);
  assert.deepEqual(err(coordinatorProjectWrite({ name: "Yard" }, stored)), { error: NOT_A_SITE_NAME, status: 400 });
  const yard = { ...stored, name: "Yard" };
  assert.deepEqual(err(coordinatorProjectWrite({ name: "Yard 2" }, yard)), { error: NOT_A_SITE_RENAME, status: 400 });
  assert.deepEqual(coordinatorProjectWrite({ name: "Yard", address: "2 Depot Rd" }, yard), { body: { name: "Yard", address: "2 Depot Rd" } });
  assert.ok("body" in coordinatorProjectWrite({ name: "Yarra St" }, null));
  assert.ok("body" in coordinatorProjectWrite({ name: "Testing Lab fitout" }, null));
});

test("jobs: everything a Manager sends goes through - job number, project, Completed, override reason", () => {
  const body = { title: "Myers", siteCode: "26_171", projectId: "p2", status: "COMPLETED", dayBrief: "Tip fees $400", colorTag: "blue", overrideReason: "short" };
  assert.deepEqual(coordinatorJobWrite(body, { title: "Myers" }), { body });
  assert.deepEqual(coordinatorJobWrite({ status: null }, { title: "Myers" }), { body: { status: null } });
  assert.equal(err(coordinatorJobWrite(null, null)).status, 400);
});

test("CL-011 kept: a job is never named as the Yard or a test job - new or renamed; an unchanged name is fine", () => {
  for (const title of ["TEST x", "Test job", "Yard", " yard "]) {
    assert.deepEqual(err(coordinatorJobWrite({ title, date: "2026-12-08" }, null)), { error: NOT_A_SITE_JOB, status: 400 }, title);
    assert.deepEqual(err(coordinatorJobWrite({ title }, { title: "Myers" })), { error: NOT_A_SITE_JOB, status: 400 }, title);
  }
  assert.ok("body" in coordinatorJobWrite({ title: "Yard", startTime: "6am" }, { title: "Yard" }));
  assert.ok("body" in coordinatorJobWrite({ projectId: "p1", date: "2026-12-08" }, null));
  for (const title of ["Yarra St", "Testing Lab fitout"]) assert.ok("body" in coordinatorJobWrite({ title }, { title: "Myers" }), title);
});

test("he sees the board and projects as a Manager - never as an Admin (pay fields)", () => {
  assert.equal(boardViewRole("COORDINATOR"), "MANAGER");
  for (const r of ["ADMIN", "MANAGER", "VIEWER", "YARD", null, undefined]) assert.equal(boardViewRole(r), r);
  assert.ok(seesProjectMoney("COORDINATOR") && seesProjectMoney("MANAGER") && seesProjectMoney("ADMIN"));
  for (const r of ["VIEWER", "YARD", "DIRECTOR", "ACCOUNTS", "TIMESHEETS", null]) assert.equal(seesProjectMoney(r), false, String(r));
});

// AB-007 option B (Ilies approved 10 Dec 2026): an attach / merge that would change signed hours is a Manager's.
test("AB-007: attaching a job with sign-ins is refused only when the break would change", () => {
  assert.equal(attachChangesHours(2, null, 30), true, "loose job (no break) into a 30-minute project");
  assert.equal(attachChangesHours(2, 30, 45), true);
  assert.equal(attachChangesHours(2, 30, 30), false, "same break - hours unchanged");
  assert.equal(attachChangesHours(2, null, 0), false, "no project and 0 are both no break");
  assert.equal(attachChangesHours(2, 0, null), false);
  assert.equal(attachChangesHours(0, null, 30), false, "no sign-ins - nothing to change");
});

// AB-008 (Ilies approved 10 Dec 2026): a Manager's resource shape for him, less contact details and free text.
test("AB-008: phone, email, notes, tickets and agency come off every resource he gets; money stays", () => {
  const res = () => ({ id: "r1", name: "Joe", phone: "0400", email: "j@x", notes: "n", tickets: "WC", agency: "Adv", dailyRateExGst: 500, hireRate: 90 });
  const one = cutResourceForCoordinator(res());
  assert.deepEqual(one, { id: "r1", name: "Joe", dailyRateExGst: 500, hireRate: 90 });
  const jobs = [{ id: "j1", notes: "job notes stay", assignments: [{ id: "a1", resource: res() }, { id: "a2", resource: res() }] }];
  cutBoardReply(jobs);
  for (const a of jobs[0].assignments) assert.deepEqual(Object.keys(a.resource).sort(), ["dailyRateExGst", "hireRate", "id", "name"]);
  assert.equal(jobs[0].notes, "job notes stay", "only resources are cut");
  const reply = { assignment: { id: "a3", resource: res() } };
  cutBoardReply(reply);
  assert.ok(!("phone" in reply.assignment.resource) && !("agency" in reply.assignment.resource));
});
