// Project spans on the Calendar (12 Nov 2026). `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCalendarSpans, clipSpan, lastBookedDay, pastFinishOf, spanWords, type SpanBoard, type SpanProject } from "./calendarSpans";

const TODAY = "2026-11-12";
const P = (id: string, o: Partial<SpanProject>): SpanProject => ({
  id, name: id, jobNo: null, status: "ACTIVE", startDate: null, startDateConfidence: null, expectedCompletion: null, ...o,
});
const boards = (o: Record<string, Partial<SpanBoard>> = {}) =>
  new Map(Object.entries(o).map(([k, v]) => [k, { firstJobDate: null, lastJobDate: null, ...v }]));

test("clipSpan: inside, overlapping either edge, outside, open-ended", () => {
  assert.deepEqual(clipSpan("2026-11-05", "2026-11-10", "2026-11-01", "2026-11-30"),
    { from: "2026-11-05", to: "2026-11-10", clippedStart: false, clippedEnd: false });
  assert.deepEqual(clipSpan("2026-10-20", "2026-12-10", "2026-11-01", "2026-11-30"),
    { from: "2026-11-01", to: "2026-11-30", clippedStart: true, clippedEnd: true });
  assert.equal(clipSpan("2026-10-01", "2026-10-31", "2026-11-01", "2026-11-30"), null);
  assert.equal(clipSpan("2026-12-01", "2026-12-31", "2026-11-01", "2026-11-30"), null);
  assert.deepEqual(clipSpan("2026-11-20", null, "2026-11-01", "2026-11-30"),
    { from: "2026-11-20", to: "2026-11-30", clippedStart: false, clippedEnd: true });
  // One-day span on the range's last day.
  assert.deepEqual(clipSpan("2026-11-30", "2026-11-30", "2026-11-01", "2026-11-30"),
    { from: "2026-11-30", to: "2026-11-30", clippedStart: false, clippedEnd: false });
});

test("pastFinishOf: still active after the finish, jobs after it, neither, TBC", () => {
  assert.deepEqual(pastFinishOf({ expectedCompletion: "2026-11-01" }, "ACTIVE", undefined, TODAY), { reason: "STILL_ACTIVE", until: TODAY });
  // Jobs booked after the finish - the bar runs to the later of today and the last job.
  assert.deepEqual(pastFinishOf({ expectedCompletion: "2026-11-01" }, "ACTIVE", { firstJobDate: null, lastJobDate: "2026-11-20" }, TODAY),
    { reason: "STILL_ACTIVE", until: "2026-11-20" });
  assert.deepEqual(pastFinishOf({ expectedCompletion: "2026-11-30" }, "ACTIVE", { firstJobDate: null, lastJobDate: "2026-12-02" }, TODAY),
    { reason: "JOBS_AFTER", until: "2026-12-02" });
  // Inactive: a passed finish alone is not an overrun; jobs after it are.
  assert.equal(pastFinishOf({ expectedCompletion: "2026-11-01" }, "INACTIVE", undefined, TODAY), null);
  assert.deepEqual(pastFinishOf({ expectedCompletion: "2026-11-01" }, "INACTIVE", { firstJobDate: null, lastJobDate: "2026-11-03" }, TODAY),
    { reason: "JOBS_AFTER", until: "2026-11-03" });
  assert.equal(pastFinishOf({ expectedCompletion: TODAY }, "ACTIVE", undefined, TODAY), null); // finishing today is on time
  assert.equal(pastFinishOf({ expectedCompletion: "TBC" }, "ACTIVE", undefined, TODAY), null);
  assert.equal(pastFinishOf({ expectedCompletion: null }, "ACTIVE", undefined, TODAY), null);
});

test("buildCalendarSpans: the six cases Ilies decided", () => {
  const projects = [
    P("confirmed", { startDate: "2026-11-02", startDateConfidence: "CONFIRMED", expectedCompletion: "2026-12-18" }),
    P("tentative", { startDate: "2026-11-23", startDateConfidence: "TENTATIVE", expectedCompletion: "2027-01-29" }),
    P("tbc", { startDate: "2026-10-05", expectedCompletion: "TBC" }),
    P("blankFinish", { startDate: "2026-11-16", expectedCompletion: "" }),
    P("overdue", { startDate: "2026-09-28", expectedCompletion: "2026-11-06" }),
    P("recommences", { status: "INACTIVE", startDate: "2026-12-07", expectedCompletion: "2027-02-12" }),
    P("startsLater", { status: "ON_HOLD", startDate: "2026-12-01", expectedCompletion: "2026-12-11" }),
    P("inactiveNoDates", { status: "INACTIVE" }),
    P("finishOnly", { expectedCompletion: "2026-12-01" }),
    P("pausedTbc", { status: "INACTIVE", startDate: "2026-09-01", expectedCompletion: "TBC" }),
    P("inactiveOldFinishOnly", { status: "INACTIVE", expectedCompletion: "2026-10-01" }),
    P("completed", { status: "COMPLETED", startDate: "2026-11-02", expectedCompletion: "2026-11-30" }),
    P("archived", { archived: true, startDate: "2026-11-02", expectedCompletion: "2026-11-30" }),
    P("lastYear", { startDate: "2025-01-01", expectedCompletion: "2025-02-01", status: "INACTIVE" }),
  ];
  const b = boards({
    recommences: { firstJobDate: "2026-10-01", lastJobDate: "2026-10-20" }, startsLater: {},
    tbc: { firstJobDate: "2026-10-05", lastJobDate: "2026-11-20", lastBookedDate: "2026-11-20" }, // booked into next week
  });
  const r = buildCalendarSpans(projects, b, TODAY, "2026-12-31", TODAY);
  const s = Object.fromEntries(r.spans.map((x) => [x.projectId, x]));

  assert.deepEqual(Object.keys(s).sort(), ["blankFinish", "confirmed", "overdue", "recommences", "startsLater", "tbc", "tentative"]);

  assert.equal(s.confirmed.tentative, false);
  assert.equal(s.confirmed.finish, "2026-12-18");
  assert.equal(s.confirmed.from, TODAY); // clipped to the range
  assert.equal(s.confirmed.clippedStart, true);
  assert.equal(s.confirmed.clippedEnd, false);
  assert.equal(s.confirmed.pastFinish, null);
  assert.equal(s.confirmed.upcoming, null); // active projects keep the ▶ start marker instead

  assert.equal(s.tentative.tentative, true);
  assert.equal(s.tentative.clippedEnd, true);

  // Finish TBC (30 Nov 2026): the bar stops at the board's last booked day, not the edge of the view.
  assert.equal(s.tbc.finishTbc, true);
  assert.equal(s.tbc.finish, null);
  assert.equal(s.tbc.to, "2026-11-20");
  assert.equal(s.tbc.clippedEnd, false);
  assert.deepEqual(s.tbc.tbcEnd, { reason: "LAST_BOOKED", until: "2026-11-20" });
  // Blank finish, a start still to come, nothing booked yet: a one-day stub on the start.
  assert.equal(s.blankFinish.finishTbc, true);
  assert.deepEqual(s.blankFinish.tbcEnd, { reason: "NOT_BOOKED", until: "2026-11-16" });
  assert.equal(s.blankFinish.from, "2026-11-16");
  assert.equal(s.blankFinish.to, "2026-11-16");
  assert.equal(s.confirmed.tbcEnd, null); // a dated finish has none

  assert.deepEqual(s.overdue.pastFinish, { reason: "STILL_ACTIVE", until: TODAY });
  assert.equal(s.overdue.from, TODAY);
  assert.equal(s.overdue.to, TODAY);

  assert.deepEqual(s.recommences.upcoming, { kind: "RECOMMENCES", date: "2026-12-07" });
  assert.equal(s.recommences.status, "INACTIVE");
  assert.deepEqual(s.startsLater.upcoming, { kind: "STARTS", date: "2026-12-01" });
  assert.equal(s.startsLater.status, "INACTIVE"); // ON_HOLD reads as inactive

  const nd = Object.fromEntries(r.noDates.map((x) => [x.projectId, x.reason]));
  assert.deepEqual(nd, { finishOnly: "NO_START", inactiveNoDates: "NO_START", pausedTbc: "NO_RESTART" });
});

test("buildCalendarSpans: an inactive dated span in the past shows when the range is in the past (Show past days)", () => {
  const p = [P("old", { status: "INACTIVE", startDate: "2026-09-01", expectedCompletion: "2026-09-20" })];
  assert.equal(buildCalendarSpans(p, boards(), TODAY, "2026-12-31", TODAY).spans.length, 0);
  const past = buildCalendarSpans(p, boards(), "2026-09-01", "2026-09-30", TODAY).spans;
  assert.equal(past.length, 1);
  assert.equal(past[0].upcoming, null);
});

test("buildCalendarSpans: a finish before the start is drawn as finish TBC, an active span outside the range is left out", () => {
  const r = buildCalendarSpans(
    [P("backwards", { startDate: "2026-11-20", expectedCompletion: "2026-11-10" }), P("next year", { startDate: "2027-03-01", expectedCompletion: "2027-04-01" })],
    boards(), TODAY, "2026-12-31", TODAY
  );
  assert.equal(r.spans.length, 1);
  assert.equal(r.spans[0].finishTbc, true);
  assert.equal(r.spans[0].pastFinish, null);
  assert.deepEqual(r.spans[0].tbcEnd, { reason: "NOT_BOOKED", until: "2026-11-20" });
});

// ---------- smarter bars (Ilies, 30 Nov 2026: "Make the smarter bars change ... Yes, build it") ----------
// The live examples of 30 Nov: Swissotel / Tycen / Mosman (ACTIVE, finish TBC, booked this week), UNSW (INACTIVE,
// restart 8 Dec, finish TBC) and Jannali (ACTIVE, finish TBC, nothing booked after 27 Nov - its bar ran on forever).
const NOV30 = "2026-11-30";
const VIEW_END = "2027-01-31";
const one = (p: SpanProject, b: Record<string, Partial<SpanBoard>> = {}, from = NOV30, to = VIEW_END) =>
  buildCalendarSpans([p], boards(b), from, to, NOV30);

test("lastBookedDay: the later of the last crewed job and the last booking of any kind", () => {
  assert.equal(lastBookedDay(undefined), null);
  assert.equal(lastBookedDay({ firstJobDate: null, lastJobDate: null }), null);
  assert.equal(lastBookedDay({ firstJobDate: null, lastJobDate: "2026-11-27" }), "2026-11-27");
  assert.equal(lastBookedDay({ firstJobDate: null, lastJobDate: "2026-11-27", lastBookedDate: "2026-12-04" }), "2026-12-04");
  assert.equal(lastBookedDay({ firstJobDate: null, lastJobDate: "2026-12-11", lastBookedDate: "2026-12-04" }), "2026-12-11");
  assert.equal(lastBookedDay({ firstJobDate: null, lastJobDate: null, lastBookedDate: "2026-12-02" }), "2026-12-02");
});

test("smarter bars: ACTIVE, finish TBC, nothing booked after today - the bar ends at its last booked day (Jannali)", () => {
  const p = P("jannali", { startDate: "2026-10-12", expectedCompletion: "TBC" });
  const b = { jannali: { firstJobDate: "2026-10-12", lastJobDate: "2026-11-27" } };
  // From today on: nothing left to draw - it doesn't run on to the edge of the view any more.
  const fwd = one(p, b);
  assert.equal(fwd.spans.length, 0);
  assert.equal(fwd.noDates.length, 0);
  // A view that takes in its last weeks: drawn to 27 Nov, not clipped at the end, marked as a TBC stop.
  const past = one(p, b, "2026-11-01", "2026-11-30").spans;
  assert.equal(past.length, 1);
  assert.equal(past[0].to, "2026-11-27");
  assert.equal(past[0].clippedEnd, false);
  assert.deepEqual(past[0].tbcEnd, { reason: "LAST_BOOKED", until: "2026-11-27" });
});

test("smarter bars: ACTIVE, finish TBC, booked ahead - the bar ends at the last booked day (Swissotel)", () => {
  const p = P("swiss", { startDate: "2026-10-20", expectedCompletion: "TBC" });
  const b = { swiss: { firstJobDate: "2026-10-20", lastJobDate: "2026-12-03", lastBookedDate: "2026-12-04" } };
  // Crewed through Thursday, an uncrewed booking on Friday: the later counts.
  const s = one(p, b).spans[0];
  assert.equal(s.from, NOV30);
  assert.equal(s.to, "2026-12-04");
  assert.equal(s.clippedStart, true);
  assert.equal(s.clippedEnd, false);
  assert.deepEqual(s.tbcEnd, { reason: "LAST_BOOKED", until: "2026-12-04" });
  // Booked on past the view: clipped at the view's edge (it does run on), never further.
  const short = one(p, b, NOV30, "2026-12-02").spans[0];
  assert.equal(short.to, "2026-12-02");
  assert.equal(short.clippedEnd, true);
  // Booked today only: ends today.
  assert.equal(one(p, { swiss: { firstJobDate: "2026-10-20", lastJobDate: NOV30, lastBookedDate: NOV30 } }).spans[0].to, NOV30);
});

test("smarter bars: ACTIVE, finish TBC, never on the board - a stub on a start to come, else listed under No dates yet", () => {
  const future = one(P("new", { startDate: "2026-12-07", expectedCompletion: "" })).spans[0];
  assert.equal(future.from, "2026-12-07");
  assert.equal(future.to, "2026-12-07");
  assert.deepEqual(future.tbcEnd, { reason: "NOT_BOOKED", until: "2026-12-07" });
  const started = one(P("started", { startDate: "2026-11-02", expectedCompletion: "TBC" }));
  assert.equal(started.spans.length, 0);
  assert.deepEqual(started.noDates.map((x) => x.reason), ["NOTHING_BOOKED"]);
  // Booked only before its (later) start date: nothing on the board since the start - the same.
  const early = one(P("early", { startDate: "2026-11-16", expectedCompletion: "TBC" }), { early: { firstJobDate: "2026-11-02", lastJobDate: "2026-11-06" } });
  assert.deepEqual(early.noDates.map((x) => x.reason), ["NOTHING_BOOKED"]);
});

test("smarter bars: INACTIVE, a restart to come, finish TBC - drawn from the restart to its booked days, or a stub (UNSW)", () => {
  const p = P("unsw", { status: "INACTIVE", startDate: "2026-12-08", expectedCompletion: "TBC" });
  const stub = one(p, { unsw: { firstJobDate: "2026-09-01", lastJobDate: "2026-10-30" } }).spans[0];
  assert.deepEqual(stub.upcoming, { kind: "RECOMMENCES", date: "2026-12-08" });
  assert.equal(stub.from, "2026-12-08");
  assert.equal(stub.to, "2026-12-08");
  assert.equal(stub.clippedEnd, false);
  assert.deepEqual(stub.tbcEnd, { reason: "NOT_BOOKED", until: "2026-12-08" });
  const booked = one(p, { unsw: { firstJobDate: "2026-09-01", lastJobDate: "2026-12-11", lastBookedDate: "2026-12-11" } }).spans[0];
  assert.equal(booked.to, "2026-12-11");
  assert.deepEqual(booked.tbcEnd, { reason: "LAST_BOOKED", until: "2026-12-11" });
  // Paused with a past start and a TBC finish: still listed, as before.
  assert.deepEqual(one(P("paused", { status: "INACTIVE", startDate: "2026-09-01", expectedCompletion: "TBC" })).noDates.map((x) => x.reason), ["NO_RESTART"]);
});

test("smarter bars: past-finish ACTIVE and COMPLETED are unchanged", () => {
  const over = one(P("over", { startDate: "2026-10-01", expectedCompletion: "2026-11-20" }), { over: { firstJobDate: "2026-10-01", lastJobDate: "2026-12-04" } }).spans[0];
  assert.deepEqual(over.pastFinish, { reason: "STILL_ACTIVE", until: "2026-12-04" });
  assert.equal(over.to, "2026-12-04");
  assert.equal(over.tbcEnd, null);
  const done = one(P("done", { status: "COMPLETED", startDate: "2026-10-01", expectedCompletion: "TBC" }), { done: { firstJobDate: "2026-10-01", lastJobDate: "2026-12-04" } });
  assert.equal(done.spans.length + done.noDates.length, 0);
});

test("smarter bars: no TBC span runs to the edge of the view", () => {
  const projects = [
    P("a", { startDate: "2026-10-01", expectedCompletion: "TBC" }),
    P("b", { startDate: "2026-12-01", expectedCompletion: "" }),
    P("c", { status: "INACTIVE", startDate: "2026-12-08", expectedCompletion: "TBC" }),
    P("d", { startDate: "2026-11-01", expectedCompletion: null }),
  ];
  const r = buildCalendarSpans(projects, boards({ a: { lastJobDate: "2026-12-02" }, d: { lastJobDate: "2026-11-26" } }), NOV30, VIEW_END, NOV30);
  assert.deepEqual(r.spans.map((s) => s.projectId), ["a", "b", "c"]); // d ended 26 Nov - nothing left in this view
  for (const s of r.spans) {
    assert.equal(s.clippedEnd, false, s.projectId);
    assert.notEqual(s.to, VIEW_END, s.projectId);
    assert.ok(s.tbcEnd, s.projectId);
  }
});

test("buildCalendarSpans: no money fields - names, dates and flags only", () => {
  const r = buildCalendarSpans([P("x", { startDate: "2026-11-02", expectedCompletion: "2026-12-18" })], boards(), TODAY, "2026-12-31", TODAY);
  assert.deepEqual(Object.keys(r.spans[0]).sort(), [
    "clippedEnd", "clippedStart", "finish", "finishTbc", "from", "jobNo", "name", "pastFinish", "projectId", "start", "status", "tbcEnd", "tentative", "to", "upcoming",
  ]);
});

test("spanWords: TBC, tentative, past finish", () => {
  const f = (iso: string) => iso.slice(5);
  assert.equal(spanWords({ start: "2026-11-02", finish: "2026-12-18", finishTbc: false, tentative: false, pastFinish: null }, f), "11-02 – 12-18");
  assert.equal(spanWords({ start: "2026-11-02", finish: null, finishTbc: true, tentative: true, pastFinish: null }, f), "11-02 – finish TBC · start tentative");
  assert.equal(spanWords({ start: "2026-11-02", finish: "2026-11-06", finishTbc: false, tentative: false, pastFinish: { reason: "STILL_ACTIVE", until: TODAY } }, f),
    "11-02 – 11-06 · past expected finish");
  assert.equal(spanWords({ start: "2026-11-02", finish: null, finishTbc: true, tentative: false, pastFinish: null, tbcEnd: { reason: "LAST_BOOKED", until: "2026-12-04" } }, f),
    "11-02 – finish TBC · drawn to the last booked day, 12-04");
  assert.equal(spanWords({ start: "2026-12-08", finish: null, finishTbc: true, tentative: false, pastFinish: null, tbcEnd: { reason: "NOT_BOOKED", until: "2026-12-08" } }, f),
    "12-08 – finish TBC · nothing booked yet");
});
