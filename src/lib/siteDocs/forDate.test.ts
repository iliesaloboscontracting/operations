// "This talk is for" an earlier day, and Lobos crew not signed in (Ilies, 15 Dec 2026: "we need to adjust the system to
// have some freedom to sign today for that date without have to reallocate etc"). The plain rules: the date window
// (today back 30 days, never later, toolbox / pre-start only), the week it counts for, the words it shows, and who may be
// picked from the project. `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  FOR_DATE_DAYS, FOR_DATE_FUTURE, FOR_DATE_TOO_OLD, NOT_SIGNED_IN_LABEL, PROJECT_CREW_REFUSED, dayWords, forDateChoices, forText, lateSignOnJobs, parseRecord, parseSignOn,
  pickProjectCrew, projectCrewList, projectCrewWindow, readForDate, recordWeek, storedForDate,
} from "./rules";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const id = (n: number) => `cm${String(n).padStart(23, "0")}`;
const err = (x: unknown) => (x && typeof x === "object" && "error" in x ? (x as { error: string }).error : null);
const TODAY = "2026-12-15"; // a Tuesday
const pre = (x: Record<string, unknown> = {}) => ({ kind: "PRESTART", jobId: id(1), topics: [{ key: "SAFETY" }], notes: "", crew: [], supervisorSignature: PNG, ...x });

test("the date window: today back 30 days (Sydney), never a later day, a real date", () => {
  assert.deepEqual(readForDate(undefined, TODAY), { forDate: null });
  assert.deepEqual(readForDate("", TODAY), { forDate: null });
  assert.deepEqual(readForDate(null, TODAY), { forDate: null });
  assert.deepEqual(readForDate(TODAY, TODAY), { forDate: TODAY });
  assert.deepEqual(readForDate("2026-12-04", TODAY), { forDate: "2026-12-04" });
  assert.deepEqual(readForDate("2026-11-15", TODAY), { forDate: "2026-11-15" }, "exactly 30 days back is allowed");
  assert.equal(err(readForDate("2026-11-14", TODAY)), FOR_DATE_TOO_OLD, "31 days back is refused");
  assert.equal(err(readForDate("2026-12-16", TODAY)), FOR_DATE_FUTURE, "tomorrow is refused");
  assert.equal(err(readForDate("2027-01-04", TODAY)), FOR_DATE_FUTURE);
  for (const bad of ["2026-02-30", "2026-13-01", "15/12/2026", "2026-12-4", "2026-12-04T00:00", 20261204, true, {}]) assert.ok(err(readForDate(bad, TODAY)), `refused: ${JSON.stringify(bad)}`);
  assert.equal(FOR_DATE_DAYS, 30);
  const choices = forDateChoices(TODAY);
  assert.equal(choices.length, 31);
  assert.equal(choices[0], TODAY);
  assert.equal(choices[30], "2026-11-15");
  assert.ok(choices.every((d) => !err(readForDate(d, TODAY))), "every choice the phone offers is accepted");
});

test("the date on a pre-start / toolbox talk only - never on a sign-on or a SWMS", () => {
  const p = parseRecord(pre({ forDate: "2026-12-04" }), TODAY);
  assert.ok(!err(p) && (p as { forDate: string | null }).forDate === "2026-12-04");
  const t = parseRecord({ kind: "TOOLBOX", jobId: id(1), source: "OWN", title: "Silica dust", points: "Wet cutting", crew: [], supervisorSignature: PNG, forDate: "2026-12-10" }, TODAY);
  assert.ok(!err(t) && (t as { forDate: string | null }).forDate === "2026-12-10");
  assert.equal((parseRecord(pre(), TODAY) as { forDate: string | null }).forDate, null);
  assert.equal(err(parseRecord(pre({ forDate: "2026-12-16" }), TODAY)), FOR_DATE_FUTURE);
  assert.equal(err(parseRecord(pre({ forDate: "2026-10-01" }), TODAY)), FOR_DATE_TOO_OLD);
  // A sign-on (late arrival or SWMS) never carries a day.
  assert.ok(err(parseSignOn({ attendanceId: id(2), understood: true, signature: PNG, forDate: "2026-12-04" }, { allowSupervisor: true })));
  assert.ok(err(parseSignOn({ supervisor: true, understood: true, signature: PNG, forDate: "2026-12-04" }, { allowSupervisor: true })));
});

test("stored day, the week it counts for, and the words", () => {
  assert.equal(storedForDate(null, TODAY), null);
  assert.equal(storedForDate(TODAY, TODAY), null, "the job's own day is not an earlier day");
  assert.equal(storedForDate("2026-12-04", TODAY), "2026-12-04");
  assert.equal(recordWeek(TODAY, null), "2026-12-14");
  assert.equal(recordWeek(TODAY, "2026-12-04"), "2026-11-30", "a talk for last week counts for last week, not this week's talk");
  assert.equal(recordWeek(TODAY, "2026-12-14"), "2026-12-14", "a talk for Monday this week counts for this week");
  assert.equal(dayWords("2026-12-04"), "Fri 4 Dec 2026");
  assert.equal(dayWords("2026-12-15"), "Tue 15 Dec 2026");
  // Sent 15 Dec 2026 10:30am Sydney (23:30 UTC on the 14th) - the signed day is Sydney's.
  const sent = new Date("2026-12-14T23:30:00.000Z");
  assert.equal(forText("Toolbox talk", "2026-12-04", sent), "Toolbox talk for Fri 4 Dec 2026 - signed Tue 15 Dec 2026");
  assert.equal(forText("Pre-start 2", "2026-12-04", sent), "Pre-start 2 for Fri 4 Dec 2026 - signed Tue 15 Dec 2026");
  assert.equal(forText("Toolbox talk", null, sent), null);
});

test("late sign-ons: a record for an earlier day takes them on its own job only", () => {
  const jobs = [{ id: id(1), projectId: id(9), day: TODAY }, { id: id(2), projectId: id(9), day: TODAY }];
  const week = "2026-12-14";
  assert.deepEqual(lateSignOnJobs({ kind: "TOOLBOX", jobId: id(1), projectId: id(9), week, forDate: null }, jobs).map((j) => j.id), [id(1), id(2)], "SD-010 unchanged: any of the link's jobs on the project that week");
  assert.deepEqual(lateSignOnJobs({ kind: "TOOLBOX", jobId: id(1), projectId: id(9), week, forDate: "2026-12-14" }, jobs).map((j) => j.id), [id(1)]);
  assert.deepEqual(lateSignOnJobs({ kind: "TOOLBOX", jobId: id(1), projectId: id(9), week: "2026-11-30", forDate: "2026-12-04" }, jobs).map((j) => j.id), [id(1)], "a talk for last week: still its own job today");
  assert.deepEqual(lateSignOnJobs({ kind: "PRESTART", jobId: id(2), projectId: id(9), week, forDate: "2026-12-04" }, jobs).map((j) => j.id), [id(2)]);
  assert.deepEqual(lateSignOnJobs({ kind: "PRESTART", jobId: id(3), projectId: id(9), week, forDate: "2026-12-04" }, jobs), [], "not the link's job today - nothing");
});

test("Lobos crew not signed in: PERSONNEL, active, on the project in the window, never the supervisor or today's crew", () => {
  assert.deepEqual(projectCrewWindow(TODAY), { from: "2026-11-15", to: TODAY });
  const rows = [
    { resourceId: id(10), name: "Zed Worker", type: "PERSONNEL", active: true },
    { resourceId: id(11), name: "Amy Worker", type: "PERSONNEL", active: true },
    { resourceId: id(10), name: "Zed Worker", type: "PERSONNEL", active: true }, // board and a sign-in - once
    { resourceId: id(12), name: "Old Hand", type: "PERSONNEL", active: false }, // switched off
    { resourceId: id(13), name: "Excavator 20t", type: "EQUIPMENT", active: true }, // not a person
    { resourceId: id(14), name: "The Supervisor", type: "PERSONNEL", active: true }, // the link's own person
    { resourceId: id(15), name: "Signed In Today", type: "PERSONNEL", active: true }, // on today's crew list
  ];
  const list = projectCrewList(rows, { selfId: id(14), signedIn: [id(15)] });
  assert.deepEqual(list, [{ id: id(11), name: "Amy Worker" }, { id: id(10), name: "Zed Worker" }]);
  assert.deepEqual(Object.keys(list[0]).sort(), ["id", "name"], "names and ids only");
  assert.deepEqual(pickProjectCrew(list, id(10)), { id: id(10), name: "Zed Worker" });
  assert.equal(err(pickProjectCrew(list, id(16))), PROJECT_CREW_REFUSED, "someone from another project (not on the list) is refused");
  assert.equal(err(pickProjectCrew(list, id(14))), PROJECT_CREW_REFUSED, "the supervisor is never on it");
  assert.ok(err(pickProjectCrew(list, "../x")));
  assert.equal(NOT_SIGNED_IN_LABEL, "Not signed in on the day");
});

test("what a phone sends for crew not signed in: a resourceId, one way only, no time", () => {
  const ok = parseRecord(pre({ crew: [{ resourceId: id(10), understood: true, signature: PNG, signedAt: "2026-12-04T07:00:00Z" }] }), TODAY);
  assert.ok(!err(ok), err(ok) ?? "");
  const c = (ok as { crew: Record<string, unknown>[] }).crew[0];
  assert.equal(c.resourceId, id(10));
  assert.equal(c.attendanceId, null);
  assert.ok(!("signedAt" in c), "a time from the phone is dropped");
  assert.ok(err(parseRecord(pre({ crew: [{ resourceId: id(10), attendanceId: id(2), understood: true, signature: PNG }] }), TODAY)), "both a sign-in and a person");
  assert.ok(err(parseRecord(pre({ crew: [{ resourceId: id(10), subcontractor: { name: "Sam Sparky", company: "Volt" }, understood: true, signature: PNG }] }), TODAY)));
  assert.ok(err(parseRecord(pre({ crew: [{ resourceId: id(10), understood: true, signature: PNG }, { resourceId: id(10), understood: true, signature: PNG }] }), TODAY)), "twice");
  assert.ok(err(parseRecord(pre({ crew: [{ resourceId: "x", understood: true, signature: PNG }] }), TODAY)));
  // Late sign-on: only where allowed (pre-starts / toolbox talks), never on a SWMS sign-on.
  const late = parseSignOn({ resourceId: id(10), understood: true, signature: PNG }, { allowSupervisor: false, allowProjectCrew: true });
  assert.ok(!err(late) && (late as { resourceId: string }).resourceId === id(10) && (late as { attendanceId: string | null }).attendanceId === null);
  assert.ok(err(parseSignOn({ resourceId: id(10), understood: true, signature: PNG }, { allowSupervisor: true })), "a SWMS sign-on can't pick a person who isn't signed in");
  assert.ok(err(parseSignOn({ resourceId: id(10), supervisor: true, understood: true, signature: PNG }, { allowSupervisor: true, allowProjectCrew: true })));
});

test("the store: the record stays on today's job, signatures never take a time from the phone, nothing else is written", () => {
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /day: job\.day, week, forDate,/, "the record keeps the job's day; forDate beside it");
  assert.doesNotMatch(store, /createdAt:\s*(new Date\(|body|p\.|b\.)/, "no signature or record time is ever set by the code");
  assert.match(store, /notSignedIn: true/);
  // Reads only: no sign-in, allocation, hours or cost is written by the feature.
  assert.doesNotMatch(store, /prisma\.(siteAttendance|assignment|jobActual|timesheetWeek)\.(create|update|upsert|delete)/);
});
