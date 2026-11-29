// "Finished?" (Ilies, 30 Nov 2026: "Board auto + Outlook proposals"): an ACTIVE project with nothing booked for 5+
// working days is asked about on the Needs attention card (lib/findings/lciRules.ts finishedChecks, signals.ts
// finishedCheckSignals). `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { finishedChecks, workingDaysAfter, type FinishedCheckRow } from "./lciRules";
import { finishedCheckSignals, operationalIsMoneyFree } from "./signals";
import { buildCard, type CardFinding } from "./card";
import { COORDINATOR_KINDS, FINDINGS_CONFIG, LCI_RULES, NEVER_PUSHED_KINDS, screenFor } from "./config";
import { datedDay } from "./engine";

// Monday 30 Nov 2026 is the live day; Friday 27 Nov was Jannali's last booked day.
const row = (o: Partial<FinishedCheckRow>): FinishedCheckRow => ({
  projectId: "p", projectName: "Jannali", status: "ACTIVE", lastStaffedDate: "2026-11-20", nextBookedDate: null, ...o,
});
const fires = (o: Partial<FinishedCheckRow>, today: string) => finishedChecks([row(o)], today).length === 1;

test("workingDaysAfter: Mon-Fri only, the start day not counted, today counted", () => {
  assert.equal(workingDaysAfter("2026-11-20", "2026-11-27"), 5); // Fri -> next Fri
  assert.equal(workingDaysAfter("2026-11-20", "2026-11-26"), 4); // Fri -> Thu
  assert.equal(workingDaysAfter("2026-11-20", "2026-11-22"), 0); // Fri -> Sun: a weekend is nothing
  assert.equal(workingDaysAfter("2026-11-27", "2026-11-30"), 1); // Fri -> Mon
  assert.equal(workingDaysAfter("2026-11-27", "2026-11-27"), 0);
  assert.equal(LCI_RULES.finishedCheckIdleWorkingDays, 5);
});

test("finished check: fires at 5 working days, not at 4", () => {
  assert.equal(fires({ lastStaffedDate: "2026-11-20" }, "2026-11-26"), false); // 4 working days
  assert.equal(fires({ lastStaffedDate: "2026-11-20" }, "2026-11-27"), true); // 5
  assert.equal(fires({ lastStaffedDate: "2026-11-20" }, "2026-12-07"), true); // 11 - still asking
  const [r] = finishedChecks([row({ lastStaffedDate: "2026-11-20" })], "2026-11-27");
  assert.deepEqual(r, { projectId: "p", projectName: "Jannali", lastStaffedDate: "2026-11-20", workingDaysIdle: 5 });
  // Jannali on the live day: last booked Fri 27 Nov - only 1 working day on Mon 30 Nov, asked on Fri 4 Dec.
  assert.equal(fires({ lastStaffedDate: "2026-11-27" }, "2026-11-30"), false);
  assert.equal(fires({ lastStaffedDate: "2026-11-27" }, "2026-12-03"), false);
  assert.equal(fires({ lastStaffedDate: "2026-11-27" }, "2026-12-04"), true);
});

test("finished check: weekends are skipped in the count", () => {
  // Wed 18 Nov -> Tue 24 Nov is 6 calendar days but 4 working days (Thu, Fri, Mon, Tue): not yet.
  assert.equal(fires({ lastStaffedDate: "2026-11-18" }, "2026-11-24"), false);
  assert.equal(fires({ lastStaffedDate: "2026-11-18" }, "2026-11-25"), true);
  // Asked on a Saturday or Sunday only if the weekdays before it already make 5.
  assert.equal(fires({ lastStaffedDate: "2026-11-23" }, "2026-11-28"), false); // Mon -> Sat = 4
  assert.equal(fires({ lastStaffedDate: "2026-11-20" }, "2026-11-28"), true); // Fri -> Sat = 5
});

test("finished check: not with anything booked today or ahead, with or without people", () => {
  assert.equal(fires({ nextBookedDate: "2026-12-10" }, "2026-11-30"), false);
  assert.equal(fires({ nextBookedDate: "2026-11-30" }, "2026-11-30"), false); // booked today
  assert.equal(fires({ lastStaffedDate: "2026-11-30", nextBookedDate: "2026-11-30" }, "2026-11-30"), false);
  assert.equal(fires({ lastStaffedDate: "2026-12-02", nextBookedDate: "2026-12-02" }, "2026-11-30"), false);
});

test("finished check: only ACTIVE projects - never INACTIVE, COMPLETED or anything else", () => {
  for (const status of ["INACTIVE", "COMPLETED", "ON_HOLD"]) assert.equal(fires({ status }, "2026-11-30"), false, status);
  assert.equal(fires({ status: "ACTIVE" }, "2026-11-30"), true);
});

test("finished check: not for a project never staffed, a bad date, the Yard or a TEST project", () => {
  assert.equal(fires({ lastStaffedDate: null }, "2026-11-30"), false);
  assert.equal(fires({ lastStaffedDate: "TBC" }, "2026-11-30"), false);
  assert.equal(fires({ projectName: "Yard" }, "2026-11-30"), false);
  assert.equal(fires({ projectName: " yard " }, "2026-11-30"), false);
  assert.equal(fires({ projectName: "TEST – Ilies link testing" }, "2026-11-30"), false);
});

test("finished check signal: MEDIUM, operational, the project page, keyed by project (never lapses), no money", () => {
  const [s] = finishedCheckSignals(finishedChecks([row({ projectId: "j1", lastStaffedDate: "2026-11-27" })], "2026-12-04"));
  assert.equal(s.kind, "PROJECT_FINISHED_CHECK");
  assert.equal(s.severity, "MEDIUM");
  assert.equal(s.audience, "OPERATIONAL");
  assert.equal(s.href, "/projects/j1");
  assert.equal(s.dedupeKey, "PROJECT_FINISHED_CHECK:PROJECT:j1");
  assert.equal(datedDay(s.dedupeKey), null); // not a dated finding - it closes when the project changes, not by a day passing
  assert.equal(s.title, "Jannali - nothing booked since Fri 27 Nov. Finished? Mark it Completed, or Inactive if it's coming back.");
  assert.deepEqual(s.values, { lastStaffedDate: "2026-11-27", workingDaysIdle: 5 });
  assert.equal(operationalIsMoneyFree(s), true);
  assert.deepEqual(finishedCheckSignals(null), []);
});

test("finished check on the card: the Operations card, never the coordinator's, never pushed", () => {
  assert.equal(screenFor({ ruleCode: "PROJECT_FINISHED_CHECK", audience: "OPERATIONAL" }), "OPERATIONS");
  assert.equal(COORDINATOR_KINDS.has("PROJECT_FINISHED_CHECK"), false);
  assert.equal(NEVER_PUSHED_KINDS.has("PROJECT_FINISHED_CHECK"), false); // MEDIUM: below the push severities anyway
  assert.equal(FINDINGS_CONFIG.pushSeverities.includes("MEDIUM"), false);
  const f: CardFinding = {
    id: "f1", ruleCode: "PROJECT_FINISHED_CHECK", severity: "MEDIUM", audience: "OPERATIONAL", status: "OPEN",
    title: "Jannali - nothing booked since Fri 27 Nov. Finished? Mark it Completed, or Inactive if it's coming back.", href: "/projects/j1",
    firstSeenAt: new Date("2026-12-04T09:00:00+11:00"), signalClearedAt: null, resolvedWhileFiring: false, currentValue: "{}",
  };
  const ops = buildCard([f], "OPERATIONS");
  assert.equal(ops.counts.toDo, 1);
  const line = ops.top[0].kind === "ONE" ? ops.top[0].line : null;
  assert.equal(line?.label, "Finished? Nothing booked for 5+ working days");
  assert.equal(line?.href, "/projects/j1");
  assert.equal(line?.canAct, true); // Done / Snooze as for any other line
  assert.equal(buildCard([f], "COORDINATOR").top.length, 0);
  // LCI_RULES_OFF=PROJECT_FINISHED_CHECK keeps it off the card.
  assert.equal(buildCard([f], "OPERATIONS", new Set(["PROJECT_FINISHED_CHECK"])).top.length, 0);
});
