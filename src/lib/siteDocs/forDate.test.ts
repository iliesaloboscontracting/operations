// "This talk is for" an earlier day, and Lobos crew not signed in (Ilies, 15 Dec 2026: "we need to adjust the system to
// have some freedom to sign today for that date without have to reallocate etc"). The plain rules: the date window
// (today back 30 days, never later, toolbox / pre-start only), the week it counts for, the words it shows, and who may be
// picked from the project. `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  FOR_DATE_DAYS, FOR_DATE_FUTURE, FOR_DATE_TOO_OLD, NOT_SIGNED_IN_FOR, NOT_SIGNED_IN_LABEL, PROJECT_CREW_REFUSED, attendanceNote, dayWords, displayLabel, displaySeq, forDateAfterJob,
  forDateChoices, forText, lateSignOnJobs, onSiteLine, parseRecord, parseSignOn, sameSignatureText, shortDayWords, signedInOnSite,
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

// ---------- SFD-001..SFD-006 (Ilies approved 15 Dec 2026: "approve all, deploy once it passes") ----------

test("SFD-002: never later than the job's day - the phone's choices start at the job's day, the server refuses later", () => {
  const night = "2026-12-14"; // yesterday's night shift, still on the link before midday
  assert.equal(forDateAfterJob(night), "Pick Mon 14 Dec 2026 or an earlier day.");
  const c = forDateChoices(night, TODAY);
  assert.equal(c[0], night, "the job's own day first - not today");
  assert.ok(!c.includes(TODAY), "today is later than the job's day");
  assert.equal(c[c.length - 1], "2026-11-15", "never older than 30 days before today");
  assert.equal(c.length, 30);
  assert.equal(forDateChoices(TODAY).length, 31);
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /if \(p\.forDate && p\.forDate > job\.day\) return \{ error: forDateAfterJob\(job\.day\), status: 400 \}/);
});

test("SFD-001: the attendance words on a record for an earlier day (and today's wording without one)", () => {
  const crewLine = { role: "CREW", notSignedIn: null, attendanceId: id(3) };
  const notIn = { role: "CREW", notSignedIn: true, attendanceId: null };
  const sup = { role: "SUPERVISOR", notSignedIn: null, attendanceId: null };
  const sub = { role: "SUBCONTRACTOR", notSignedIn: null, attendanceId: null };
  assert.equal(attendanceNote(notIn, "2026-12-04", TODAY), NOT_SIGNED_IN_FOR);
  assert.equal(NOT_SIGNED_IN_FOR, "Not signed in on site when they signed");
  assert.equal(attendanceNote(crewLine, "2026-12-04", TODAY), "Signed in on site Tue 15 Dec");
  assert.equal(signedInOnSite("2026-12-15"), "Signed in on site Tue 15 Dec");
  assert.equal(attendanceNote(sup, "2026-12-04", TODAY), null);
  assert.equal(attendanceNote(sub, "2026-12-04", TODAY), null);
  // No forDate: unchanged.
  assert.equal(attendanceNote(notIn, null, TODAY), NOT_SIGNED_IN_LABEL);
  assert.equal(attendanceNote(crewLine, null, TODAY), null);
  // On site <forDate>: yes / no record - R: signers only, only on a record for an earlier day.
  const here = new Set([id(10)]);
  assert.equal(onSiteLine("2026-12-04", `R:${id(10)}`, here), "On site Fri 4 Dec: yes");
  assert.equal(onSiteLine("2026-12-04", `R:${id(11)}`, here), "On site Fri 4 Dec: no record");
  assert.equal(onSiteLine("2026-12-04", "S:sam|volt", here), null);
  assert.equal(onSiteLine("2026-12-04", "W:joe|advanced", here), null);
  assert.equal(onSiteLine(null, `R:${id(10)}`, here), null);
  assert.equal(shortDayWords("2026-12-04"), "Fri 4 Dec");
});

test("SFD-001: someone signed in today on ANY of the link's jobs on the project is never offered as not signed in", () => {
  const rows = [
    { resourceId: id(10), name: "Ana", type: "PERSONNEL", active: true },
    { resourceId: id(11), name: "Ben", type: "PERSONNEL", active: true },
  ];
  // id(11) is signed in today on another job of the same project (the link's other job) - not offered.
  assert.deepEqual(projectCrewList(rows, { selfId: null, signedIn: [id(11)] }).map((p) => p.id), [id(10)]);
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /jobs\.filter\(\(x\) => sameSiteSameDay\(j, x\)\)\.flatMap/, "linkView: the crews of every link job on the project that day");
  assert.match(store, /async function signedInOnSite\(/, "send and late sign-on: the same");
  assert.match(store, /onSite\.has\(x\.resourceId\)/, "a send naming one of them is refused");
});

test("SFD-006: jobs that didn't run (inactive, stood down, cancelled) don't count toward the project crew", () => {
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /const jobWhere = \{ \.\.\.\(job\.projectId \? \{ projectId: job\.projectId \} : \{ id: job\.id \}\), cancelledAt: null, status: \{ notIn: NOT_RUN \} \};/);
  const log = readFileSync(path.join(__dirname, "..", "dailyLog", "store.ts"), "utf8");
  assert.match(log, /export const NOT_RUN = \["INACTIVE", "STOOD_DOWN", "CANCELLED"\]/);
});

test("SFD-005: the label's number counts records of the same job + kind + day it's for; the stored seq is unchanged", () => {
  const j = id(1), k = id(2);
  const rows = [
    { jobId: j, kind: "PRESTART", seq: 1, forDate: "2026-12-04" }, // a catch-up first
    { jobId: j, kind: "PRESTART", seq: 2, forDate: null }, // today's first pre-start
    { jobId: j, kind: "PRESTART", seq: 3, forDate: null },
    { jobId: j, kind: "PRESTART", seq: 4, forDate: "2026-12-04" },
    { jobId: j, kind: "TOOLBOX", seq: 1, forDate: null },
    { jobId: k, kind: "PRESTART", seq: 1, forDate: null },
  ];
  assert.equal(displayLabel(rows[0], rows), "Pre-start");
  assert.equal(displayLabel(rows[1], rows), "Pre-start", "today's first is 'Pre-start', not 'Pre-start 2'");
  assert.equal(displayLabel(rows[2], rows), "Pre-start 2");
  assert.equal(displayLabel(rows[3], rows), "Pre-start 2");
  assert.equal(displayLabel(rows[4], rows), "Toolbox talk");
  assert.equal(displaySeq(rows[5], rows), 1);
  assert.equal(displaySeq({ jobId: j, kind: "PRESTART", seq: 9, forDate: "2026-12-01" }, []), 1, "never 0");
});

test("SFD-003 (b): a reused signature is flagged on the office record, never refused", () => {
  assert.equal(sameSignatureText({ label: "Pre-start", day: "2026-12-04", project: "Lot 5 Main St" }), "Same signature as Pre-start, Fri 4 Dec 2026 / Lot 5 Main St");
  const office = readFileSync(path.join(__dirname, "office.ts"), "utf8");
  // Bounded: the same person (personKey) and the same bytes (sha256) on another record only.
  assert.match(office, /where: \{ recordId: \{ not: r\.id \}, personKey: \{ in: r\.signatures\.map\(\(s\) => s\.personKey\) \}, sha256: \{ in: r\.signatures\.map\(\(s\) => s\.sha256\) \} \}/);
  assert.match(office, /x\.personKey === s\.personKey && x\.sha256 === s\.sha256/);
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.doesNotMatch(store, /sameSignatureText/, "the link never refuses on it");
});

test("SFD-007: 'signed in today on the project' means the same project AND the same day - yesterday's job (on the link before midday) doesn't count", async () => {
  const { sameSiteSameDay } = await import("./store");
  const today = { id: id(1), projectId: id(50), day: TODAY };
  const otherJobToday = { id: id(2), projectId: id(50), day: TODAY };
  const yesterday = { id: id(3), projectId: id(50), day: "2026-12-14" };
  const otherProject = { id: id(4), projectId: id(51), day: TODAY };
  assert.equal(sameSiteSameDay(today, otherJobToday), true, "a sign-in on another job of the project today still counts - still refused");
  assert.equal(sameSiteSameDay(today, yesterday), false, "a sign-in on yesterday's job of the project doesn't - offered and accepted");
  assert.equal(sameSiteSameDay(today, otherProject), false);
  assert.equal(sameSiteSameDay({ id: id(5), projectId: null, day: TODAY }, { id: id(5), projectId: null, day: TODAY }), true);
  // The person signed in yesterday is offered on today's job (only today's crews are left out).
  const rows = [{ resourceId: id(10), name: "Ana", type: "PERSONNEL", active: true }];
  const signedTodayIds = [today, otherJobToday, yesterday].filter((j) => sameSiteSameDay(today, j)).flatMap((j) => (j.id === yesterday.id ? [id(10)] : []));
  assert.deepEqual(projectCrewList(rows, { selfId: null, signedIn: signedTodayIds }).map((p) => p.id), [id(10)]);
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /jobs\.filter\(\(x\) => sameSiteSameDay\(j, x\)\)/, "linkView");
  assert.match(store, /\(await docJobs\(link, now\)\)\.filter\(\(j\) => sameSiteSameDay\(job, j\)\)/, "send and late sign-on");
});

// ---------- catch-up talk on a recent project + sign on your own link (Ilies, 15 Dec 2026: "just make a tempory path
// for this to happen") ----------

test("catch-up (A): SUPERVISOR links only, a project the person was on in 30 days (board or sign-in, running jobs, not Yard / TEST), forDate required, project crew only", () => {
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /if \(link\.kind !== "SUPERVISOR" \|\| !link\.person\.id\) return \[\];\n  const w = projectCrewWindow/, "never a hand-over link");
  assert.match(store, /cancelledAt: null, status: \{ notIn: NOT_RUN \}/);
  assert.match(store, /isNotASite\(j\.project\?\.name \?\? j\.title\)/);
  assert.match(store, /assignments: \{ some: \{ resourceId: link\.person\.id \} \}/);
  assert.match(store, /attendances: \{ some: \{ resourceId: link\.person\.id, place: null, removedAt: null, status: \{ not: "REJECTED" \} \} \}/);
  assert.match(store, /if \(!catchUp\) return \{ error: "You weren't on that project in the last 30 days\.", status: 403 \}/, "not on the project -> refused");
  assert.match(store, /if \(catchUp && !p\.forDate\) return \{ error: "Pick the day the talk was for\.", status: 400 \}/);
  assert.match(store, /if \(catchUp && p\.crew\.some\(\(x\) => x\.attendanceId\)\)/);
  assert.match(store, /if \(p\.forDate && p\.forDate > job\.day\) return/, "SFD-002 applies to the catch-up job too");
});

test("own link (B): only records WITH a day it's for, made in 7 days, on the person's recent projects; always as themselves; twice 409", () => {
  const store = readFileSync(path.join(__dirname, "store.ts"), "utf8");
  assert.match(store, /projectId: \{ in: pids \}, forDate: \{ not: null \}, createdAt: \{ gte: new Date\(now\.getTime\(\) - CATCH_UP_WAIT_DAYS \* 864e5\) \}/, "a record without forDate is never offered");
  assert.match(store, /const SELF_FIELDS = \["attendanceId", "resourceId", "subcontractor", "supervisor", "personKey", "name", "company"\];/);
  assert.match(store, /if \(SELF_FIELDS\.some\(\(k\) => body\[k\] !== undefined\)\) return \{ error: "You can only sign for yourself\.", status: 400 \}/, "signing as someone else is impossible");
  assert.match(store, /const key = `R:\$\{me\.id\}`;/, "the key is always the link's own person");
  assert.match(store, /if \(alreadySigned\(on\.map\(\(x\) => x\.personKey\), key\)\) return \{ error: "You've already signed this\.", status: 409 \}/, "twice -> 409");
  assert.match(store, /viaLinkId: link\.id/);
  assert.equal(attendanceNote({ role: "CREW", notSignedIn: null, attendanceId: null, viaLinkId: id(7) }, "2026-12-04", TODAY), "Signed on their own phone (own link)");
  assert.equal(attendanceNote({ role: "CREW", notSignedIn: null, attendanceId: null, viaLinkId: null }, "2026-12-04", TODAY), null);
  assert.equal(onSiteLine("2026-12-04", `R:${id(7)}`, new Set()), "On site Fri 4 Dec: no record", "the On site line still applies");
});
