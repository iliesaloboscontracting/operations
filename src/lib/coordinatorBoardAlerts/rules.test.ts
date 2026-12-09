import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoMoney } from "../moneyGuard";
import {
  BATCH_MS, LOOKBACK_MS, SESSION_GAP_MS, TICK_CAP, alertText, alertsOffIn, dayLabel, firstName, listLine, markerKey, markerKind,
  contactEdits, dayCloseEdits, offHireEdits, planAlert, planTick, projectEdits, siteOf, sinceFor, sitesText, stripText, summaryText, timeLabel, type Edit, type Marked,
} from "./rules";

const T0 = new Date("2026-12-09T04:00:00.000Z"); // 3:00pm Sydney (AEDT, UTC+11)
const min = (n: number) => new Date(T0.getTime() + n * 60_000);
const e = (at: Date, action: string, detail: string | null): Edit => ({ at, action, detail });

test("kill switch COORDINATOR_BOARD_ALERTS=off (on unless off)", () => {
  assert.equal(alertsOffIn({}), false);
  assert.equal(alertsOffIn({ COORDINATOR_BOARD_ALERTS: "on" }), false);
  assert.equal(alertsOffIn({ COORDINATOR_BOARD_ALERTS: " OFF " }), true);
});

test("batching: the first change alerts straight away, then at most one alert a day every 10 minutes", () => {
  assert.equal(planAlert(0, null, T0), null, "nothing new, nothing sent");
  assert.equal(planAlert(1, null, T0), "FIRST", "no alert yet for this day -> straight away");
  assert.equal(planAlert(3, T0, min(1)), null, "1 minute after the last alert -> wait");
  assert.equal(planAlert(3, T0, min(9.9)), null, "just under 10 minutes -> still wait");
  assert.equal(planAlert(3, T0, new Date(T0.getTime() + BATCH_MS)), "MORE", "10 minutes on -> the batch");
  assert.equal(planAlert(0, T0, min(30)), null, "no new changes -> nothing, however long");
  assert.equal(planAlert(2, T0, new Date(T0.getTime() + SESSION_GAP_MS)), "FIRST", "2 hours quiet -> a new 'is changing' alert");
});

test("batching: which changes count - since the last alert, or the last 30 minutes when there's none recent", () => {
  assert.equal(sinceFor(T0, min(15)).getTime(), T0.getTime(), "since the last alert");
  assert.equal(sinceFor(null, T0).getTime(), T0.getTime() - LOOKBACK_MS, "no alert yet: the last 30 minutes only (no old news at deploy)");
  assert.equal(sinceFor(T0, new Date(T0.getTime() + SESSION_GAP_MS)).getTime(), T0.getTime() + SESSION_GAP_MS - LOOKBACK_MS, "an old alert doesn't reach back");
});

test("the site a history line is about (the board's own words)", () => {
  assert.equal(siteOf("ASSIGN", "Joe Bloggs -> Myers (night)"), "Myers (night)");
  assert.equal(siteOf("MOVE", "Joe Bloggs: Myers -> Bravo St"), "Bravo St");
  assert.equal(siteOf("MOVE", "Joe Bloggs: Myers -> Bravo St (already there - this tile removed)"), "Bravo St");
  assert.equal(siteOf("ROLE", "Joe Bloggs at Myers: Labourer -> Supervisor"), "Myers");
  assert.equal(siteOf("REMOVE", "Joe Bloggs off Myers"), "Myers");
  assert.equal(siteOf("JOB_ADD", "Myers (brought back - it had been cancelled)"), "Myers");
  assert.equal(siteOf("JOB_ADD", "Myers"), "Myers");
  assert.equal(siteOf("JOB_EDIT", "Myers: times, day brief"), "Myers");
  assert.equal(siteOf("JOB_CANCEL", "Myers cancelled (2 allocations taken off): client postponed"), "Myers");
  assert.equal(siteOf("COPY", "from 2026-12-09: 3 jobs copied, 0 filled in"), null);
  assert.equal(siteOf("CLEAR", "4 allocations, 1 day brief"), null);
  assert.equal(siteOf("ASSIGN", null), null);
});

test("sites: up to 3 different ones in order, '...' for more, amounts and hidden characters out", () => {
  const edits = [e(min(0), "ASSIGN", "A -> Myers"), e(min(1), "ASSIGN", "B -> Myers"), e(min(2), "REMOVE", "C off Bravo"),
    e(min(3), "JOB_EDIT", "Charlie: times"), e(min(4), "ASSIGN", "D -> Delta")];
  assert.equal(sitesText(edits), "Myers, Bravo, Charlie, ...");
  assert.equal(sitesText(edits.slice(0, 2)), "Myers");
  assert.equal(sitesText([e(min(0), "COPY", "from x")]), "");
  const money = sitesText([e(min(0), "ASSIGN", "A -> Myers $4,500 strip-out")]);
  assert.ok(assertNoMoney(money) && !money.includes("$"), money);
  assert.equal(sitesText([e(min(0), "ASSIGN", "A -> My‮ers")]), "Myers");
});

test("the words: first name, Sydney day and time, no money", () => {
  assert.equal(firstName("Alex Smith"), "Alex");
  assert.equal(firstName("  "), "The coordinator");
  assert.equal(dayLabel("2026-12-10"), "Thu 10 Dec");
  assert.equal(timeLabel(new Date("2026-12-09T04:42:00.000Z")), "3:42pm", "Sydney time (AEDT)");
  assert.equal(timeLabel(new Date("2026-06-09T05:42:00.000Z")), "3:42pm", "Sydney time (AEST)");

  const first = alertText("FIRST", "Alex Smith", "2026-12-10", [e(min(0), "ASSIGN", "Joe -> Myers")]);
  assert.equal(first.title, "Alex is changing the board for Thu 10 Dec - Myers");
  assert.match(first.body, /^1 change so far, last at 3:00pm\./);
  const more = alertText("MORE", "Alex Smith", "2026-12-10", [e(min(10), "ASSIGN", "Joe -> Myers"), e(min(11), "REMOVE", "Sam off Bravo"), e(min(12), "JOB_EDIT", "Charlie: times"), e(min(13), "ASSIGN", "Kim -> Delta")]);
  assert.equal(more.title, "Alex made 4 more changes to Thu 10 Dec (Myers, Bravo, Charlie, ...)");
  assert.match(more.body, /^Last at 3:13pm\./);
  assert.equal(alertText("MORE", "Alex", "2026-12-10", [e(min(0), "ASSIGN", "Joe -> Myers")]).title, "Alex made 1 more change to Thu 10 Dec (Myers)");
  assert.equal(alertText("FIRST", "Alex", "2026-12-10", [e(min(0), "CLEAR", "4 allocations")]).title, "Alex is changing the board for Thu 10 Dec");

  for (const site of ["Myers $4,500", "Myers ＄4500", "Quote 5k job", "A$300 Bravo"]) {
    const t = alertText("FIRST", "Alex", "2026-12-10", [e(min(0), "ASSIGN", `Joe -> ${site}`)]);
    assert.ok(assertNoMoney(t.title + t.body) && !/[$＄]/.test(t.title + t.body), JSON.stringify(t));
  }
  assert.ok(!alertText("FIRST", "Alex $5", "2026-12-10", [e(min(0), "ASSIGN", "Joe -> Myers")]).title.includes("$"));
});

test("the strip's words and lines", () => {
  assert.equal(stripText("Alex Smith", 5, new Date("2026-12-09T04:42:00.000Z")), "Alex changed this day 5 times - last at 3:42pm");
  assert.equal(stripText("Alex Smith", 1, new Date("2026-12-09T04:42:00.000Z")), "Alex changed this day once - last at 3:42pm");
  const line = listLine(e(new Date("2026-12-09T04:40:00.000Z"), "JOB_EDIT", "Myers: day brief $450 skip"));
  assert.ok(line.startsWith("3:40pm Myers") && assertNoMoney(line) && !line.includes("$"), line);
});

test("the marker row: one per alert, keyed by coordinator + day", () => {
  assert.equal(markerKey("u1", "2026-12-10"), "u1|2026-12-10");
  assert.equal(markerKind(1), "COORD_BOARD:1");
  assert.equal(markerKind(12), "COORD_BOARD:12");
});

// AB-001 (Ilies approved 10 Dec 2026): at most 3 day alerts a tick, oldest days first, then ONE summary; the summarised
// days' markers are claimed too, so a rerun sends nothing.
test("AB-001: a tick with 5 changed days -> 3 day alerts + 1 summary; a rerun -> nothing", () => {
  const days = ["2026-12-14", "2026-12-10", "2026-12-12", "2026-12-11", "2026-12-15"];
  const groups = days.map((date) => ({ userId: "u1", date, edits: [e(min(-2), "JOB_EDIT", `Myers ${date}: times`)] }));
  const marked = new Map<string, Marked>();
  const now = T0;
  const first = planTick(groups, marked, now);
  assert.equal(TICK_CAP, 3);
  assert.deepEqual(first.singles.map((p) => p.date), ["2026-12-10", "2026-12-11", "2026-12-12"], "the 3 oldest days, one alert each");
  assert.deepEqual(first.summarised.map((p) => p.date), ["2026-12-14", "2026-12-15"], "the other 2 in the summary");
  assert.ok([...first.singles, ...first.summarised].every((p) => p.kind === "FIRST" && p.n === 1 && p.key === markerKey("u1", p.date)));
  const sum = summaryText(["Alex Smith", "Alex Smith"], first.summarised.map((p) => p.date));
  assert.equal(sum.title, "Alex also changed 2 other days: Mon 14 Dec, Tue 15 Dec");
  assert.ok(assertNoMoney(sum.title + sum.body));
  // Every one of the 5 is claimed (a marker each, sentAt = the tick's cutoff) -> a rerun a minute later sends nothing.
  for (const p of [...first.singles, ...first.summarised]) marked.set(p.key, { count: 1, lastSentAt: new Date(now.getTime() - 5_000) });
  const again = planTick(groups, marked, min(1));
  assert.equal(again.singles.length + again.summarised.length, 0);
  // A summary lists at most 6 days, then "...".
  assert.match(summaryText(["Alex"], ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16"]).title, /^Alex also changed 7 other days: Thu 10 Dec, .*Tue 15 Dec, ...$/);
});

// AB-002 (option A): his project saves and off-hires become lines - field names only, never a value.
test("AB-002: project changes and off-hires as amount-free lines on the right day", () => {
  const at = new Date("2026-12-09T23:30:00.250Z"); // 10:30am Thu 10 Dec Sydney
  const rows = [
    { recordId: "p1", field: "name", changedAt: at, source: "Project edit (coordinator)" },
    { recordId: "p1", field: "contractValue", changedAt: new Date(at.getTime() + 300), source: "Project edit (coordinator)" },
    { recordId: "p2", field: "name", changedAt: at, source: "Project added (coordinator)" },
    { recordId: "p2", field: "client", changedAt: at, source: "Project added (coordinator)" },
  ];
  const lines = projectEdits(rows, new Map([["p1", "Myers $4,500"], ["p2", "Bravo"]]));
  assert.equal(lines.length, 2, "one line a save");
  const edit = lines.find((l) => l.action === "PROJECT_EDIT")!;
  assert.equal(edit.date, "2026-12-10", "under the Sydney day it was made");
  assert.equal(edit.detail, "Myers $4,500: name, contract value");
  assert.equal(siteOf(edit.action, edit.detail), "Myers $4,500");
  assert.equal(sitesText([edit]), "Myers", "the amount is taken out of the site");
  const add = lines.find((l) => l.action === "PROJECT_ADD")!;
  assert.equal(add.detail, "Bravo");
  assert.ok(!JSON.stringify(lines).includes("4500") && !/client: /.test(JSON.stringify(lines)), "never a value");
  const hire = offHireEdits([
    { resourceId: "r1", action: "OFF_HIRED", day: "2026-12-11", at },
    { resourceId: "r2", action: "BACK_ON_HIRE", day: null, at },
  ], new Map([["r1", { name: "Excavator 5t", site: "Myers" }]]));
  assert.deepEqual(hire.map((h) => [h.date, h.action, h.detail]), [["2026-12-11", "OFF_HIRE", "Excavator 5t off-hired (Myers)"], ["2026-12-10", "ON_HIRE", "Hire gear back on hire"]]);
  assert.equal(siteOf("OFF_HIRE", hire[0].detail), "Myers");
  const t = alertText("FIRST", "Alex Smith", "2026-12-10", [edit, add]);
  assert.ok(t.title.startsWith("Alex is changing the board for Thu 10 Dec - Myers, Bravo") && assertNoMoney(t.title + t.body), t.title);
});

test("AB-005: a strip line that still shows a $ says only what kind of change it was", () => {
  const at = new Date("2026-12-09T04:40:00.000Z");
  assert.equal(listLine(e(at, "PROJECT_EDIT", "Site ＄ 4k: contract value")).startsWith("3:40pm"), true);
  for (const l of [listLine(e(at, "JOB_EDIT", "Myers: brief ＄450")), listLine(e(at, "PROJECT_EDIT", "﹩ site: name"))]) assert.ok(!/[$＄﹩]/.test(l) && assertNoMoney(l), l);
});

// AB-009 (Ilies approved 10 Dec 2026): his contact adds / changes and his day closes are lines too - names only.
test("AB-009: contact changes as PROJECT_EDIT contacts lines, a day close under the closed day", () => {
  const at = new Date("2026-12-09T23:30:00.250Z"); // 10:30am Thu 10 Dec Sydney
  const contacts = contactEdits([
    { recordId: "c1", changedAt: at }, { recordId: "c1", changedAt: new Date(at.getTime() + 200) }, // one add = several rows
    { recordId: "c2", changedAt: new Date(at.getTime() + 60_000) },
    { recordId: "gone", changedAt: at }, // a contact we can't find: no line
  ], new Map([["c1", { projectId: "p1", name: "Myers" }], ["c2", { projectId: "p2", name: "Bravo" }]]));
  assert.deepEqual(contacts.map((c) => [c.date, c.action, c.detail]), [["2026-12-10", "PROJECT_EDIT", "Myers: contacts"], ["2026-12-10", "PROJECT_EDIT", "Bravo: contacts"]]);
  assert.equal(siteOf("PROJECT_EDIT", contacts[0].detail), "Myers");
  const closes = dayCloseEdits([
    { recordId: "d1", changedAt: at }, { recordId: "d1", changedAt: new Date(at.getTime() + 100) }, { recordId: "d1", changedAt: new Date(at.getTime() + 300) },
    { recordId: "nope", changedAt: at },
  ], new Map([["d1", "2026-12-08"]]));
  assert.deepEqual(closes.map((c) => [c.date, c.action, c.detail]), [["2026-12-08", "DAY_CLOSE", "Closed the day"]], "one line a close, under the closed day");
  assert.equal(siteOf("DAY_CLOSE", closes[0].detail), null);
  assert.equal(listLine(closes[0] as Edit), "10:30am Closed the day");
  const t = alertText("FIRST", "Alex Smith", "2026-12-08", closes as Edit[]);
  assert.ok(t.title === "Alex is changing the board for Tue 8 Dec" && assertNoMoney(t.title + t.body), t.title);
});
