import { test } from "node:test";
import assert from "node:assert/strict";
import { assertNoMoney } from "../moneyGuard";
import {
  BATCH_MS, LOOKBACK_MS, SESSION_GAP_MS, alertText, alertsOffIn, dayLabel, firstName, listLine, markerKey, markerKind,
  planAlert, siteOf, sinceFor, sitesText, stripText, timeLabel, type Edit,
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
