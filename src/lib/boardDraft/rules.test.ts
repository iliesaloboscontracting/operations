// Board drafts (Ilies, 2 Dec 2026) - the plain rules: who drafts / decides, what a drafted change may say, the draft laid
// over the live board, and the confirm's clash check (anything changed on the live board since -> nothing applied).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actorName, basedOnFor, buildOverlay, cleanText, dependents, draftDateProblem, draftRef, draftsOffIn, findClashes, mayDecide, mayDraft,
  mayRead, parseOpInput, readyAlert, shouldRealert, REALERT_MS,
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

test("kill switch BOARD_DRAFTS=off", () => {
  assert.equal(draftsOffIn({ BOARD_DRAFTS: "off" }), true);
  assert.equal(draftsOffIn({ BOARD_DRAFTS: " OFF " }), true);
  assert.equal(draftsOffIn({}), false);
  assert.equal(draftsOffIn({ BOARD_DRAFTS: "on" }), false);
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
