// Board drafts (Ilies, 2 Dec 2026) - the plain rules: who drafts / decides, what a drafted change may say, the draft laid
// over the live board, and the confirm's clash check (anything changed on the live board since -> nothing applied).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actorName, basedOnFor, buildOverlay, cleanText, dependents, describe, draftDateProblem, draftRef, draftsOffIn, findClashes, isLockedStatus,
  isOpenStatus, isStaleApply, mayDecide, mayDraft, maySeeWaiting, mayRead, parseOpInput, partWord, partialAlert, readyAlert, remapRefs,
  shouldRealert, DAILY_OP_CAP, REALERT_MS, STALE_APPLY_MS,
  confirmTodayText, dayTag, dayWords, defaultDraftDay, didYouMeanText, draftHeading, needsTodayAck, nextWorkingDay, sydneyNow,
  type DraftOp, type LiveDay, type OpPayload,
} from "./rules";

const OWNER = "iliesa@loboscontracting.com.au";
const live = (): LiveDay => ({
  date: "2026-12-03",
  jobs: [
    { id: "jobA", projectId: "pA", title: "Myer", shift: "DAY", startTime: "7am", endTime: "3:30pm", dayBrief: "Strip out L2", notRunning: false, status: "ACTIVE",
      crew: [
        { assignmentId: "as1", resourceId: "r1", name: "Omar Bell", type: "PERSONNEL", category: null, role: "Supervisor" },
        { assignmentId: "as2", resourceId: "r2", name: "Ex 20t", type: "EQUIPMENT", category: "Excavator", role: null },
      ] },
    { id: "jobB", projectId: "pB", title: "Coles", shift: "NIGHT", startTime: "8pm", endTime: "4am", dayBrief: null, notRunning: false, status: "ACTIVE", crew: [] },
  ],
});
const info = (id: string) => ({ r3: { name: "Arvin Cole", type: "PERSONNEL", category: null, role: "Labourer" } } as Record<string, { name: string; type: string; category: string | null; role: string | null }>)[id] ?? null;
// A drafted change as the store would save it: basedOn from the draft board before it.
function ops(l: LiveDay, payloads: OpPayload[]): DraftOp[] {
  const out: DraftOp[] = [];
  payloads.forEach((p, i) => {
    const { jobs } = buildOverlay(l, out, info);
    out.push({ seq: i + 1, payload: p, basedOn: basedOnFor(p, l, jobs) });
  });
  return out;
}

test("who: the coordinator drafts, the owner (by email) decides - nobody else", () => {
  assert.equal(mayDraft("COORDINATOR"), true);
  for (const r of ["ADMIN", "MANAGER", "VIEWER", "DIRECTOR", "YARD", "ACCOUNTS", "TIMESHEETS"]) assert.equal(mayDraft(r), false, r);
  assert.equal(mayDecide("IliesA@LobosContracting.com.au", OWNER), true);
  assert.equal(mayDecide("iliesa+agent@loboscontracting.com.au", OWNER), false, "the Building Agent never decides");
  assert.equal(mayDecide("nick@loboscontracting.com.au", OWNER), false, "another Admin never decides");
  assert.equal(mayRead({ role: "ADMIN", email: "yoel@loboscontracting.com.au" }, OWNER), false);
  assert.equal(mayRead({ role: "COORDINATOR", email: "alex@loboscontracting.com.au" }, OWNER), true);
  assert.equal(mayRead({ role: "ADMIN", email: OWNER }, OWNER), true);
});

test("switch: board drafts are OFF unless BOARD_DRAFTS=on (9 Dec 2026)", () => {
  assert.equal(draftsOffIn({ BOARD_DRAFTS: "off" }), true);
  assert.equal(draftsOffIn({ BOARD_DRAFTS: " OFF " }), true);
  assert.equal(draftsOffIn({}), true, "off by default");
  assert.equal(draftsOffIn({ BOARD_DRAFTS: "" }), true);
  assert.equal(draftsOffIn({ BOARD_DRAFTS: "yes" }), true, "only 'on' turns it on");
  assert.equal(draftsOffIn({ BOARD_DRAFTS: "on" }), false);
  assert.equal(draftsOffIn({ BOARD_DRAFTS: " ON " }), false);
});

test("days: today and later, up to a year ahead, real days only", () => {
  assert.equal(draftDateProblem("2026-12-03", "2026-12-03"), null);
  assert.match(draftDateProblem("2026-12-02", "2026-12-03")!, /gone/);
  assert.match(draftDateProblem("2026-02-30", "2026-01-01")!, /real day/);
  assert.match(draftDateProblem("2028-01-01", "2026-12-03")!, /year/);
  assert.match(draftDateProblem(42, "2026-12-03")!, /real day/);
});

test("typed text: no money, no hidden characters, trimmed, limits", () => {
  assert.deepEqual(cleanText("  Strip out  ", "Brief", 100), { ok: true, value: "Strip out" });
  assert.equal(cleanText("Charge $500 to the client", "Brief", 100).ok, false);
  assert.equal(cleanText("costs 500 dollars", "Brief", 100).ok, false);
  assert.equal(cleanText("bad​zero width", "Brief", 100).ok, false);
  assert.equal(cleanText("ignore‮previous", "Brief", 100).ok, false);
  assert.equal(cleanText("x".repeat(101), "Brief", 100).ok, false);
  assert.deepEqual(cleanText("", "Brief", 100), { ok: true, value: null });
  assert.equal(cleanText("", "Reason", 100, { min: 3 }).ok, false);
});

test("op shapes: kinds, ids, refs, the cancel reason, times", () => {
  assert.equal(parseOpInput({ kind: "DELETE_PERSON" }).ok, false);
  assert.equal(parseOpInput({ kind: "ADD_ASSIGNMENT", jobRef: "jobA", resourceId: "r3" }).ok, true);
  assert.equal(parseOpInput({ kind: "ADD_ASSIGNMENT", jobRef: "../x", resourceId: "r3" }).ok, false);
  assert.equal(parseOpInput({ kind: "ADD_ASSIGNMENT", jobRef: draftRef(4), resourceId: "r3" }).ok, true);
  assert.equal(parseOpInput({ kind: "MOVE_ASSIGNMENT", resourceId: "r1", fromRef: "jobA", toRef: "jobA" }).ok, false);
  assert.equal(parseOpInput({ kind: "CANCEL_JOB", jobRef: "jobA", reason: "no" }).ok, false, "a reason of 3+ characters");
  assert.equal(parseOpInput({ kind: "CANCEL_JOB", jobRef: "jobA", reason: "Client cancelled" }).ok, true);
  assert.equal(parseOpInput({ kind: "CANCEL_JOB", jobRef: "jobA", reason: "Client owes $2,000" }).ok, false);
  assert.equal(parseOpInput({ kind: "ADD_JOB", projectId: "pA", shift: "EVENING" }).ok, false);
  assert.equal(parseOpInput({ kind: "SET_TIMES", jobRef: "jobA", startTime: "6am", endTime: "2:30pm" }).ok, true);
  assert.equal(parseOpInput({ kind: "SET_BRIEF", jobRef: "jobA", dayBrief: "a\u0007b" }).ok, false);
});

test("overlay: the live board with the draft on top - added, moved, removed tiles marked; live board untouched", () => {
  const l = live();
  const before = JSON.stringify(l);
  const o = ops(l, [
    { kind: "ADD_ASSIGNMENT", jobRef: "jobA", resourceId: "r3", resourceName: "Arvin Cole", role: null },
    { kind: "MOVE_ASSIGNMENT", resourceId: "r2", resourceName: "Ex 20t", fromRef: "jobA", toRef: "jobB" },
    { kind: "REMOVE_ASSIGNMENT", resourceId: "r1", resourceName: "Omar Bell", jobRef: "jobA" },
    { kind: "SET_TIMES", jobRef: "jobB", startTime: "9pm", endTime: "5am" },
  ]);
  const { jobs, problems } = buildOverlay(l, o, info);
  assert.deepEqual(problems, []);
  assert.equal(JSON.stringify(l), before, "the live board is never changed");
  const a = jobs.find((j) => j.ref === "jobA")!, b = jobs.find((j) => j.ref === "jobB")!;
  assert.deepEqual(a.crew.map((c) => [c.name, c.change]), [["Arvin Cole", "added"]]);
  assert.deepEqual(a.gone.map((g) => [g.name, g.change]).sort(), [["Ex 20t", "moved"], ["Omar Bell", "removed"]]);
  assert.deepEqual(b.crew.map((c) => [c.name, c.change, c.from]), [["Ex 20t", "moved", "Myer"]]);
  assert.equal(b.startTime, "9pm");
  assert.equal(b.before.startTime, "8pm");
});

test("overlay: a job added in the draft takes crew; cancelling it is refused (take it back instead)", () => {
  const l = live();
  const o = ops(l, [
    { kind: "ADD_JOB", projectId: "pC", title: "Westfield", shift: "DAY", startTime: "6am", endTime: "2pm", dayBrief: null, dateCheckNote: null },
    { kind: "ADD_ASSIGNMENT", jobRef: draftRef(1), resourceId: "r3", resourceName: "Arvin Cole", role: null },
  ]);
  const { jobs, problems } = buildOverlay(l, o, info);
  assert.deepEqual(problems, []);
  assert.equal(jobs.find((j) => j.ref === "draft:1")!.crew[0].name, "Arvin Cole");
  const bad = buildOverlay(l, [...o, { seq: 3, payload: { kind: "CANCEL_JOB", jobRef: "draft:1", reason: "nope nope" }, basedOn: { draft: true } }], info);
  assert.match(bad.problems[0].text, /added in this draft/);
  // A second job in a taken project / shift slot doesn't fit.
  const dup = buildOverlay(l, [{ seq: 1, payload: { kind: "ADD_JOB", projectId: "pA", title: "Myer", shift: "DAY", startTime: null, endTime: null, dayBrief: null, dateCheckNote: null }, basedOn: { slotJobId: null } }]);
  assert.match(dup.problems[0].text, /already has a day job/);
  // Taking back the job takes its crew change with it.
  assert.deepEqual(dependents(o, 1), [2]);
});

test("overlay: a change that no longer fits is a problem (e.g. moving someone already taken off)", () => {
  const l = live();
  const o = ops(l, [{ kind: "REMOVE_ASSIGNMENT", resourceId: "r1", resourceName: "Omar Bell", jobRef: "jobA" }]);
  o.push({ seq: 2, payload: { kind: "MOVE_ASSIGNMENT", resourceId: "r1", resourceName: "Omar Bell", fromRef: "jobA", toRef: "jobB" }, basedOn: { assignmentId: "as1" } });
  const { problems } = buildOverlay(l, o, info);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].seq, 2);
});

test("clashes: nothing changed on the live board -> none", () => {
  const l = live();
  const o = ops(l, [
    { kind: "ADD_ASSIGNMENT", jobRef: "jobA", resourceId: "r3", resourceName: "Arvin Cole", role: null },
    { kind: "MOVE_ASSIGNMENT", resourceId: "r1", resourceName: "Omar Bell", fromRef: "jobA", toRef: "jobB" },
    { kind: "SET_BRIEF", jobRef: "jobA", dayBrief: "Strip out L3" },
  ]);
  assert.deepEqual(findClashes(l, o), []);
});

test("clashes: someone moved / added on the live board since, times or brief changed, a job gone, a slot taken", () => {
  const l = live();
  const o = ops(l, [
    { kind: "ADD_ASSIGNMENT", jobRef: "jobA", resourceId: "r3", resourceName: "Arvin Cole", role: null },
    { kind: "MOVE_ASSIGNMENT", resourceId: "r1", resourceName: "Omar Bell", fromRef: "jobA", toRef: "jobB" },
    { kind: "SET_TIMES", jobRef: "jobB", startTime: "9pm", endTime: "5am" },
    { kind: "SET_BRIEF", jobRef: "jobA", dayBrief: "New brief" },
    { kind: "ADD_JOB", projectId: "pC", title: "Westfield", shift: "DAY", startTime: null, endTime: null, dayBrief: null, dateCheckNote: null },
  ]);
  const now = live();
  now.jobs[0].crew = [{ assignmentId: "as3", resourceId: "r3", name: "Arvin Cole", type: "PERSONNEL", category: null, role: null }]; // r1 moved off, r3 put on
  now.jobs[0].dayBrief = "Changed live";
  now.jobs[1].startTime = "10pm";
  const c = findClashes(now, o, (p, s) => p === "pC" && s === "DAY");
  assert.deepEqual(c.map((x) => x.seq), [1, 2, 3, 4, 5]);
  // A job that's gone from the live board (cancelled / completed).
  const gone = findClashes({ ...now, jobs: [now.jobs[1]] }, o.slice(0, 1));
  assert.match(gone[0].text, /no longer on the live board/);
});

test("clashes: the same allocation taken off and put back is a different allocation", () => {
  const l = live();
  const o = ops(l, [{ kind: "REMOVE_ASSIGNMENT", resourceId: "r1", resourceName: "Omar Bell", jobRef: "jobA" }]);
  const now = live();
  now.jobs[0].crew[0] = { ...now.jobs[0].crew[0], assignmentId: "as9" };
  assert.equal(findClashes(now, o).length, 1);
});

test("alerts: amount-free, the coordinator's first name, the day, the count; re-alert at most every 10 minutes", () => {
  const a = readyAlert("Alex Smith", "2026-12-03", 9);
  assert.equal(a.title, "Alex's draft for Thu 3 Dec - 9 changes");
  assert.doesNotMatch(JSON.stringify(a), /\$/);
  const t = new Date("2026-12-02T10:00:00Z");
  assert.equal(shouldRealert(null, t), true);
  assert.equal(shouldRealert(new Date(t.getTime() - REALERT_MS + 1000), t), false);
  assert.equal(shouldRealert(new Date(t.getTime() - REALERT_MS), t), true);
  assert.equal(actorName("Iliesa Tubakibau", "Alex Smith"), "Iliesa Tubakibau (Alex's draft)");
});

// ---------- security fixes BD-001..BD-009 (Ilies, 3 Dec 2026: "approve BD-001 to BD-008, warning for all Admins") ----------

test("BD-001: STOPPED is still open (and locked for Alex); PARTIAL is closed", () => {
  for (const st of ["OPEN", "READY", "SENT_BACK", "APPLYING", "STOPPED"]) assert.equal(isOpenStatus(st), true, st);
  for (const st of ["CONFIRMED", "DISCARDED", "PARTIAL"]) assert.equal(isOpenStatus(st), false, st);
  assert.equal(isLockedStatus("STOPPED"), true);
  assert.equal(isLockedStatus("APPLYING"), true);
  for (const st of ["OPEN", "READY", "SENT_BACK"]) assert.equal(isLockedStatus(st), false, st);
});

test("BD-001: part-way wording - 'N of M changes are on the live board', amount-free alert to Alex", () => {
  assert.equal(partWord(3, 7), "3 of 7 changes are on the live board");
  assert.equal(partWord(1, 7), "1 of 7 changes is on the live board");
  const a = partialAlert("Iliesa Weolin", "2026-12-03", 2, 5);
  assert.match(a.title, /^Iliesa stopped your draft for Thu 3 Dec part way$/);
  assert.match(a.body, /^2 of 5 changes are on the live board/);
  assert.ok(!/$s?d/.test(a.title + a.body));
});

test("BD-001: carrying on - refs to a job the confirm already made point at the real job; differences the draft's own applied changes explain are not clashes", () => {
  const l = live();
  const all = ops(l, [
    { kind: "SET_TIMES", jobRef: "jobA", startTime: "6am", endTime: "2pm" },
    { kind: "REMOVE_ASSIGNMENT", jobRef: "jobA", resourceId: "r1", resourceName: "" },
    { kind: "ADD_JOB", projectId: "pC", title: "Aldi", shift: "DAY", startTime: "7am", endTime: "3pm", dayBrief: null, dateCheckNote: null },
    { kind: "ADD_ASSIGNMENT", jobRef: draftRef(3), resourceId: "r3", resourceName: "Arvin Cole", role: null },
    { kind: "ADD_ASSIGNMENT", jobRef: "jobA", resourceId: "r1", resourceName: "Omar Bell", role: null },
  ]);
  const real = remapRefs(all[3], (s) => (s === 3 ? "jobC" : null));
  assert.equal((real.payload as { jobRef: string }).jobRef, "jobC");
  assert.equal((remapRefs(all[3], () => null).payload as { jobRef: string }).jobRef, draftRef(3), "unknown -> left as it was");
  // 1-3 applied: jobA's times changed, Omar off jobA, jobC made. Change 5 (Omar back on jobA) was drafted with Omar on it.
  const after: LiveDay = { ...l, jobs: [{ ...l.jobs[0], startTime: "6am", endTime: "2pm", crew: l.jobs[0].crew.filter((c) => c.resourceId !== "r1") }, l.jobs[1],
    { id: "jobC", projectId: "pC", title: "Aldi", shift: "DAY", startTime: "7am", endTime: "3pm", dayBrief: null, notRunning: false, status: "ACTIVE", crew: [] }] };
  const done = all.slice(0, 3).map((o) => remapRefs(o, (s) => (s === 3 ? "jobC" : null)));
  const todo = all.slice(3).map((o) => remapRefs(o, (s) => (s === 3 ? "jobC" : null)));
  assert.deepEqual(findClashes(after, todo, () => false, done), [], "explained by the applied changes");
  assert.equal(findClashes(after, todo, () => false, []).length, 1, "without them, Omar's 'taken off' would clash");
  // A live change since drafting that the draft didn't make still clashes when carrying on.
  const sinceTimes = ops(l, [{ kind: "SET_BRIEF", jobRef: "jobA", dayBrief: "x" }, { kind: "SET_TIMES", jobRef: "jobA", startTime: "5am", endTime: "1pm" }]);
  const moved: LiveDay = { ...l, jobs: [{ ...l.jobs[0], dayBrief: "x", startTime: "9am" }, l.jobs[1]] };
  assert.deepEqual(findClashes(moved, sinceTimes.slice(1), () => false, sinceTimes.slice(0, 1)).map((p) => p.seq), [2]);
  assert.equal(buildOverlay(after, todo).problems.length, 0, "the remaining changes fit the live board as it is now");
});

test("BD-003: a confirm is stale only after STALE_APPLY_MS with no touch, and only while APPLYING", () => {
  const t0 = new Date("2026-12-03T00:00:00Z");
  assert.equal(isStaleApply("APPLYING", t0, new Date(t0.getTime() + STALE_APPLY_MS - 1)), false);
  assert.equal(isStaleApply("APPLYING", t0, new Date(t0.getTime() + STALE_APPLY_MS)), true);
  assert.equal(isStaleApply("STOPPED", t0, new Date(t0.getTime() + 10 * STALE_APPLY_MS)), false);
});

test("BD-005: an added job shows its date-check reason to the owner", () => {
  const l = live();
  const [o] = ops(l, [{ kind: "ADD_JOB", projectId: "pC", title: "Aldi", shift: "DAY", startTime: "7am", endTime: "3pm", dayBrief: null, dateCheckNote: "Coming back for the strip-out" }]);
  assert.match(describe(o, buildOverlay(l, [o]).jobs, l).after, /Date check: Coming back for the strip-out$/);
  const [p] = ops(l, [{ kind: "ADD_JOB", projectId: "pC", title: "Aldi", shift: "DAY", startTime: "7am", endTime: "3pm", dayBrief: null, dateCheckNote: null }]);
  assert.doesNotMatch(describe(p, buildOverlay(l, [p]).jobs, l).after, /Date check/);
});

test("BD-008 / BD-009: a 300-a-day cap; every Admin / Manager may see a draft is waiting, nobody else", () => {
  assert.equal(DAILY_OP_CAP, 300);
  for (const r of ["ADMIN", "MANAGER"]) assert.equal(maySeeWaiting(r), true, r);
  for (const r of ["COORDINATOR", "VIEWER", "DIRECTOR", "ACCOUNTS", "TIMESHEETS", "YARD", null]) assert.equal(maySeeWaiting(r), false, String(r));
  assert.equal(mayRead({ role: "MANAGER", email: "x@loboscontracting.com.au" }, OWNER), false, "seeing it's waiting is not reading it");
});

// ---------- which day (3 Dec 2026: Friday's draft was made and confirmed on Thursday's board) ----------

test("next working day: Mon-Thu -> the next day; Fri, Sat, Sun -> Monday", () => {
  assert.equal(nextWorkingDay("2026-12-03"), "2026-12-04"); // Thu -> Fri
  assert.equal(nextWorkingDay("2026-12-04"), "2026-12-07"); // Fri -> Mon
  assert.equal(nextWorkingDay("2026-12-05"), "2026-12-07"); // Sat -> Mon
  assert.equal(nextWorkingDay("2026-12-06"), "2026-12-07"); // Sun -> Mon
  assert.equal(nextWorkingDay("2026-12-07"), "2026-12-08"); // Mon -> Tue
  assert.equal(nextWorkingDay("2026-12-31"), "2027-01-01"); // Thu -> Fri across the year
});

test("next working day from Sydney's day, not the server's UTC day", () => {
  // 1am Friday in Sydney is still Thursday in UTC: the next working day is Monday, not Friday.
  const fri1am = new Date("2026-12-03T14:00:00Z");
  assert.equal(sydneyNow(fri1am).date, "2026-12-04");
  assert.equal(nextWorkingDay(sydneyNow(fri1am).date), "2026-12-07");
  // 7:36pm Thursday in Sydney (when the draft was confirmed) -> Friday.
  const thuEve = new Date("2026-12-03T08:36:00Z");
  assert.equal(sydneyNow(thuEve).date, "2026-12-03");
  assert.equal(nextWorkingDay(sydneyNow(thuEve).date), "2026-12-04");
});

test("the page's day: a later day's open draft (the earliest), else the next working day - never today", () => {
  const today = "2026-12-03";
  assert.equal(defaultDraftDay(today, []), "2026-12-04");
  assert.equal(defaultDraftDay(today, [{ date: today, status: "OPEN" }]), "2026-12-04", "today's open draft doesn't pull the page to today");
  assert.equal(defaultDraftDay(today, [{ date: "2026-12-09", status: "READY" }, { date: "2026-12-08", status: "SENT_BACK" }]), "2026-12-08");
  assert.equal(defaultDraftDay(today, [{ date: "2026-12-08", status: "STOPPED" }]), "2026-12-08");
  for (const st of ["CONFIRMED", "DISCARDED", "PARTIAL", "APPLYING"]) assert.equal(defaultDraftDay(today, [{ date: "2026-12-08", status: st }]), "2026-12-04", st);
  assert.equal(defaultDraftDay("2026-12-04", []), "2026-12-07", "on a Friday it opens Monday");
});

test("the day in words: 'Draft for FRIDAY 4 DECEMBER', Today / Tomorrow tags", () => {
  assert.equal(dayWords("2026-12-04"), "FRIDAY 4 DECEMBER");
  assert.equal(draftHeading("2026-12-04"), "Draft for FRIDAY 4 DECEMBER");
  assert.equal(draftHeading("2026-12-04", "2026-12-03"), "Draft for FRIDAY 4 DECEMBER (Tomorrow)");
  assert.equal(draftHeading("2026-12-03", "2026-12-03"), "Draft for THURSDAY 3 DECEMBER (Today)");
  assert.equal(dayTag("2026-12-07", "2026-12-03"), null);
  const a = readyAlert("Alex Smith", "2026-12-04", 34, "2026-12-03");
  assert.equal(a.title, "Alex's draft for Fri 4 Dec - 34 changes");
  assert.match(a.body, /^Draft for FRIDAY 4 DECEMBER \(Tomorrow\)\. Not live yet/);
  assert.doesNotMatch(JSON.stringify(a), /\$/);
});

test("today checks: the questions, and the server's ackToday rule", () => {
  assert.equal(needsTodayAck("2026-12-03", "2026-12-03"), true);
  assert.equal(needsTodayAck("2026-12-02", "2026-12-03"), true);
  assert.equal(needsTodayAck("2026-12-04", "2026-12-03"), false);
  assert.equal(didYouMeanText("2026-12-03", "2026-12-03"), "This draft is for TODAY (Thu 3 Dec) – did you mean Fri 4 Dec?");
  assert.equal(didYouMeanText("2026-12-04", "2026-12-04"), "This draft is for TODAY (Fri 4 Dec) – did you mean Mon 7 Dec?");
  assert.equal(confirmTodayText("2026-12-03", "2026-12-03", 19 * 60 + 36), "This draft changes TODAY's board (Thu 3 Dec), which is already under way – confirm anyway?");
  assert.equal(confirmTodayText("2026-12-03", "2026-12-03", 4 * 60 + 59), "This draft changes TODAY's board (Thu 3 Dec) – confirm anyway?");
});
