// Tender register checks (Ilies, 28 Nov 2026: "approve tender checks"; lib/findings/tenderRules.ts): every rule and
// its edges, no money anywhere, the engine's opening / closing / leaving alone when Estimating is down, never a push,
// the card and who sees it, the kill switch. `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TENDER_HREF, TENDER_RULES, normQuoteNo, tenderBoardPeriod, tenderNotChecked, tenderSignals, toTenderInputs, workingDaysUntil,
  type TenderBoardInput, type TenderInput,
} from "./tenderRules";
import { buildSignals, notChecked, type Signal } from "./signals";
import { SUMMARY_KINDS, SUMMARY_NO_FALSE_ALARM, TENDER_KINDS, rulesOff, verifyAfterDays } from "./config";
import { alertsDue, latestByKey, planRun, type FindingState, type Op } from "./engine";
import { buildCard, cardHref, cardVariant, onCard, type CardFinding } from "./card";
import { kpiOfRule, stillShowingNote, type ClosedStillTrue } from "./view";
import { AGENT_NO_TENDER_WRITE, agentRefusedOn, applyFindingAction, canActOnThisFinding, canSeeThisFinding } from "./actions";
import { assertNoMoney } from "../moneyGuard";
import { BOARD_MAX_TENDERS, toBoardDto, toBoardExtras } from "../tenders/rules";

const FRI = "2026-11-27"; // a Friday (Sydney)
const t = (x: Partial<TenderInput> & { id: string }): TenderInput => ({
  quoteNo: `26_${x.id}`, name: `Job ${x.id}`, status: "received", receivedDate: "2026-11-20", dueDate: null, assignee: null, daysOpen: null, ...x,
});
const board = (tenders: TenderInput[], over: Partial<TenderBoardInput> = {}): TenderBoardInput => ({
  tenders, people: [{ key: "yoel", name: "Yoel" }, { key: "nick", name: "Nick" }], routingConfigured: true, cutOff: false, rawCount: tenders.length, ...over,
});
// buildSignals with everything else empty.
const EMPTY = {
  today: FRI, rules: { watchAt: 0.8, actAt: 1, recentDays: 30, noContractMinSpend: 1000, hireUninvoicedDays: 10 },
  projects: [], idleHire: [], overdueHire: [], dates: [], starts: [], supervisorGaps: [], crewShortDays: [], crewAvailable: 0, daysNotClosed: [],
  plant: { fleetPct: null, confidence: "HIGH" as const, allocatedDays: 0, machines: 0, workingDays: 0, from: FRI, to: FRI },
};
const cf = (x: Partial<CardFinding>): CardFinding => ({
  id: x.ruleCode ?? "f", ruleCode: "TENDER_OVERDUE", severity: "HIGH", audience: "COMMERCIAL", status: "OPEN", title: "Tender 26_1 Job was due 2026-11-20 and is still received",
  href: TENDER_HREF, firstSeenAt: new Date("2026-11-27T00:00:00Z"), signalClearedAt: null, resolvedWhileFiring: false, currentValue: "{}", ...x,
});
const kinds = (s: Signal[], kind: string) => s.filter((x) => x.kind === kind);

// ---------- the helpers ----------

test("working days: Mon-Fri after today up to the due day", () => {
  assert.equal(workingDaysUntil(FRI, FRI), 0, "due today");
  assert.equal(workingDaysUntil(FRI, "2026-11-28"), 0, "due Saturday - no working day in between");
  assert.equal(workingDaysUntil(FRI, "2026-11-29"), 0, "due Sunday");
  assert.equal(workingDaysUntil(FRI, "2026-11-30"), 1, "due Monday over the weekend");
  assert.equal(workingDaysUntil(FRI, "2026-12-01"), 2);
  assert.equal(workingDaysUntil(FRI, "2026-12-02"), 3);
  assert.equal(workingDaysUntil(FRI, "2026-12-03"), 4);
  assert.equal(workingDaysUntil(FRI, "2026-11-26"), -1, "a day gone");
  assert.equal(workingDaysUntil("2026-11-28", "2026-11-30"), 1, "from a Saturday, Monday is the next working day");
});

test("the period asked of Estimating: from 1 January last year, to a year ahead", () => {
  assert.deepEqual(tenderBoardPeriod("2026-11-28"), { from: "2025-01-01", to: "2027-11-29" });
  assert.deepEqual(tenderBoardPeriod("2027-01-02"), { from: "2026-01-01", to: "2028-01-03" });
});

test("quote numbers compare trimmed, any case, no inner spaces; blank is no number", () => {
  assert.equal(normQuoteNo("  26_408-a "), "26_408-A");
  assert.equal(normQuoteNo("26 _408"), "26_408");
  assert.equal(normQuoteNo(null), "");
  assert.equal(normQuoteNo("   "), "");
});

// ---------- T1 ----------

test("T1 TENDER_OVERDUE: due day passed and still received / assigned / estimating (any case) - HIGH", () => {
  const s = tenderSignals(board([
    t({ id: "a", dueDate: "2026-11-26" }), // yesterday, received
    t({ id: "b", dueDate: "2026-11-20", status: " Estimating ", assignee: "yoel" }),
    t({ id: "c", dueDate: "2026-11-26", status: "ASSIGNED" }),
    t({ id: "d", dueDate: FRI }), // due today - not overdue yet
    ...["submitted", "won", "lost", "declined", "withdrawn", "notQuoted", "something-new"].map((status, i) => t({ id: `x${i}`, dueDate: "2026-11-01", status })),
  ]), FRI);
  const o = kinds(s, "TENDER_OVERDUE");
  assert.deepEqual(o.map((x) => x.subject.id).sort(), ["a", "b", "c"]);
  const b = o.find((x) => x.subject.id === "b")!;
  assert.equal(b.severity, "HIGH");
  assert.equal(b.audience, "COMMERCIAL");
  assert.equal(b.dedupeKey, "TENDER_OVERDUE:TENDER:b", "no date in the key: a new due date in the future clears it");
  assert.equal(b.href, TENDER_HREF);
  assert.equal(b.projectId, null);
  assert.match(b.title, /^Tender 26_b Job b was due 2026-11-20 and is still being estimated \(Yoel\)$/);
  assert.match(o.find((x) => x.subject.id === "a")!.title, /nobody assigned/);
  assert.deepEqual(b.values, { quoteNo: "26_B", dueDate: "2026-11-20", status: "estimating", assignee: "Yoel" });
  // An overdue tender is only T1 - never also "due soon".
  assert.equal(s.filter((x) => x.subject.id === "a").length, 1);
});

test("T1 agrees with the feed's own `overdue` for Estimating's statuses (received / estimating, dueDate < as_at)", () => {
  const feedOverdue = (x: TenderInput, asAt: string) => (x.status === "received" || x.status === "estimating") && !!x.dueDate && x.dueDate < asAt;
  const list = ["received", "estimating", "submitted", "won", "lost", "withdrawn", "declined"].flatMap((status) =>
    ["2026-11-26", FRI, "2026-11-30", null].map((dueDate, i) => t({ id: `${status}${i}`, status, dueDate })));
  const mine = new Set(kinds(tenderSignals(board(list), FRI), "TENDER_OVERDUE").map((x) => x.subject.id));
  for (const x of list) assert.equal(mine.has(x.id), feedOverdue(x, FRI), x.id);
});

// ---------- T2 ----------

test("T2 TENDER_DUE_SOON_UNASSIGNED: due within 3 working days, nobody assigned, not submitted - MEDIUM, dated", () => {
  const s = tenderSignals(board([
    t({ id: "today", dueDate: FRI }),
    t({ id: "sun", dueDate: "2026-11-29" }), // over the weekend: 0 working days left
    t({ id: "wed", dueDate: "2026-12-02", status: "estimating" }), // 3 working days
    t({ id: "thu", dueDate: "2026-12-03" }), // 4 - not yet
    t({ id: "mine", dueDate: "2026-11-30", assignee: "nick" }), // assigned - not this rule
    t({ id: "sent", dueDate: "2026-11-30", status: "submitted" }),
    t({ id: "nodue" }),
  ]), FRI);
  const u = kinds(s, "TENDER_DUE_SOON_UNASSIGNED");
  assert.deepEqual(u.map((x) => x.subject.id).sort(), ["sun", "today", "wed"]);
  const wed = u.find((x) => x.subject.id === "wed")!;
  assert.equal(wed.severity, "MEDIUM");
  assert.equal(wed.dedupeKey, "TENDER_DUE_SOON_UNASSIGNED:TENDER:wed:2026-12-02", "the due day ends the key (a passed day closes as LAPSED)");
  assert.match(wed.title, /due 2026-12-02 \(in 3 working days\) and nobody is assigned/);
  assert.match(u.find((x) => x.subject.id === "today")!.title, /\(today\)/);
  assert.match(u.find((x) => x.subject.id === "sun")!.title, /\(before the next working day\)/);
  assert.equal(TENDER_RULES.dueSoonUnassignedWorkingDays, 3);
});

test("T2 / T3 aren't run when Estimating's tender routing isn't set up (nobody can be assigned)", () => {
  const b = board([t({ id: "a", dueDate: FRI }), t({ id: "b", dueDate: "2026-11-26" })], { routingConfigured: false });
  const s = tenderSignals(b, FRI);
  assert.equal(kinds(s, "TENDER_DUE_SOON_UNASSIGNED").length, 0);
  assert.equal(kinds(s, "TENDER_OVERDUE").length, 1, "the others still run");
  assert.deepEqual(tenderNotChecked(b), ["TENDER_DUE_SOON_UNASSIGNED", "TENDER_DUE_SOON_NOT_STARTED"]);
});

// ---------- T3 ----------

test("T3 TENDER_DUE_SOON_NOT_STARTED: assigned, due within 2 working days, still received / assigned - MEDIUM", () => {
  const s = tenderSignals(board([
    t({ id: "mon", dueDate: "2026-11-30", assignee: "yoel" }), // due Monday over the weekend: 1 working day
    t({ id: "tue", dueDate: "2026-12-01", assignee: "nick", status: "Assigned" }), // 2
    t({ id: "wed", dueDate: "2026-12-02", assignee: "yoel" }), // 3 - not yet
    t({ id: "est", dueDate: "2026-11-30", assignee: "yoel", status: "estimating" }), // started
    t({ id: "none", dueDate: "2026-11-30" }), // unassigned: T2 instead
    t({ id: "gone", dueDate: "2026-11-30", assignee: "someone-left" }), // a key that's not in routing shows the key
  ]), FRI);
  const n = kinds(s, "TENDER_DUE_SOON_NOT_STARTED");
  assert.deepEqual(n.map((x) => x.subject.id).sort(), ["gone", "mon", "tue"]);
  const mon = n.find((x) => x.subject.id === "mon")!;
  assert.match(mon.title, /due 2026-11-30 \(in 1 working day\) and Yoel hasn't started estimating it/);
  assert.equal(mon.dedupeKey, "TENDER_DUE_SOON_NOT_STARTED:TENDER:mon:2026-11-30");
  assert.equal(mon.severity, "MEDIUM");
  assert.match(n.find((x) => x.subject.id === "gone")!.title, /someone-left hasn't started/);
  assert.equal(kinds(s, "TENDER_DUE_SOON_UNASSIGNED").map((x) => x.subject.id).join(), "none");
});

// ---------- T4 ----------

test("T4 TENDER_DUPLICATE_NUMBER: one finding per shared number; withdrawn and blank numbers left out", () => {
  const s = tenderSignals(board([
    t({ id: "a", quoteNo: "26_100", name: "Mosman strip-out", status: "won" }),
    t({ id: "b", quoteNo: " 26_100 ", name: "Mosman demo", status: "submitted" }),
    t({ id: "c", quoteNo: "26_200-a", name: "Split A" }),
    t({ id: "d", quoteNo: "26_200-A", name: "Split A again", status: "declined" }),
    t({ id: "e", quoteNo: "26_300", name: "Live" }),
    t({ id: "f", quoteNo: "26_300", name: "Withdrawn copy", status: "Withdrawn" }), // withdrawn - not a clash
    t({ id: "g", quoteNo: null, name: "No number 1" }),
    t({ id: "h", quoteNo: "  ", name: "No number 2" }),
    t({ id: "i", quoteNo: "26_400", name: "W1", status: "withdrawn" }), t({ id: "j", quoteNo: "26_400", name: "W2", status: "withdrawn" }),
  ]), FRI);
  const d = kinds(s, "TENDER_DUPLICATE_NUMBER");
  assert.deepEqual(d.map((x) => x.subject.id).sort(), ["26_100", "26_200-A"]);
  const one = d.find((x) => x.subject.id === "26_100")!;
  assert.equal(one.dedupeKey, "TENDER_DUPLICATE_NUMBER:TENDER:26_100");
  assert.equal(one.severity, "MEDIUM");
  assert.equal(one.subject.name, "26_100");
  assert.equal(one.title, "Quote number 26_100 is used by 2 tenders: Mosman strip-out; Mosman demo");
  assert.deepEqual(one.evidence.map((e) => e.recordId).sort(), ["a", "b"]);
  assert.deepEqual(one.values, { quoteNo: "26_100", tenders: 2 });
});

test("T4: many tenders on one number list five names and a count", () => {
  const s = tenderSignals(board(Array.from({ length: 7 }, (_, i) => t({ id: `n${i}`, quoteNo: "26_500", name: `Name ${i}`, status: "lost" }))), FRI);
  const d = kinds(s, "TENDER_DUPLICATE_NUMBER");
  assert.equal(d.length, 1);
  assert.match(d[0].title, /used by 7 tenders: Name 0; Name 1; Name 2; Name 3; Name 4; and 2 more$/);
});

// ---------- T5 ----------

test("T5 TENDER_NO_DUE_DATE: not submitted, open more than 7 days, no due date - INFO (a data gap)", () => {
  const s = tenderSignals(board([
    t({ id: "old", receivedDate: "2026-11-19" }), // 8 days
    t({ id: "week", receivedDate: "2026-11-20" }), // 7 days - not yet
    t({ id: "est", receivedDate: "2026-10-01", status: "estimating" }),
    t({ id: "sent", receivedDate: "2026-10-01", status: "submitted" }), // submitted - not this rule
    t({ id: "days", receivedDate: null, daysOpen: 12 }), // no received date: the feed's daysOpen
    t({ id: "unknown", receivedDate: null, daysOpen: null }), // can't tell - left alone
    t({ id: "dated", receivedDate: "2026-10-01", dueDate: "2026-12-20" }),
  ]), FRI);
  const g = kinds(s, "TENDER_NO_DUE_DATE");
  assert.deepEqual(g.map((x) => x.subject.id).sort(), ["days", "est", "old"]);
  const old = g.find((x) => x.subject.id === "old")!;
  assert.equal(old.severity, "INFO");
  assert.equal(old.provisional, true);
  assert.equal(old.values.missing, "dueDate");
  assert.equal(old.dedupeKey, "TENDER_NO_DUE_DATE:TENDER:old");
  assert.equal(old.title, "Tender 26_old Job old has no due date (open 8 days)");
  assert.equal(TENDER_RULES.noDueDateAfterDays, 7);
});

// ---------- no money ----------

test("no money: the feed's values never reach the rules, and an amount typed into a name is taken out", () => {
  // The DTO Estimating's feed becomes (with prices) -> the rules' inputs (without).
  const raw = {
    schema_version: "tenders-board.v1", routing: { configured: true, people: [{ key: "yoel", name: "Yoel" }] },
    tenders: [
      { id: "m1", quoteNo: "26_900", name: "Fitout $1.2M (budget $850k)", status: "received", dueDate: "2026-11-20", receivedDate: "2026-11-01", valueEstimate: 1200000, submittedValue: 990000 },
      { id: "m2", quoteNo: "26_900", name: "Second $5,000 copy", status: "submitted", dueDate: "2026-11-30", valueEstimate: 5000, submittedValue: 5000 },
      { id: "m3", quoteNo: "$26_901", name: "Unassigned $10", status: "received", dueDate: "2026-11-30", valueEstimate: 10 },
      { id: "m4", quoteNo: "26_902", name: "No date $99", status: "received", receivedDate: "2026-10-01", valueEstimate: 99 },
      { id: "m5", quoteNo: "26_903", name: "Not started $7", status: "received", dueDate: "2026-11-30", assignee: "yoel", valueEstimate: 7 },
      // T6 / T7 (the feed's extra keys)
      { id: "m6", quoteNo: "26_904", name: "Imported $3,000 strip", status: "received", dueDate: "2026-12-20", needsReview: true, needsReviewSince: "2026-11-01", valueEstimate: 3000 },
      { id: "m7", quoteNo: "26_905", name: "Waiting $40k", status: "submitted", submittedDate: "2026-08-01", valueEstimate: 40000, submittedValue: 41000 },
    ],
  };
  const dto = toBoardDto(raw);
  const inputs = toTenderInputs(dto, 7, toBoardExtras(raw));
  assert.ok(!JSON.stringify(inputs).match(/valueEstimate|submittedValue|1200000|990000/), "no value field reaches the rules");
  const s = tenderSignals(inputs, FRI);
  assert.deepEqual([...new Set(s.map((x) => x.kind))].sort(), [...TENDER_KINDS].sort(), "every rule fired on the priced feed");
  const MONEY_KEYS = /cost|rate|forecast|spent|invoic|contract|estimate|locked|stillToCome|value|price|amount/i;
  for (const x of s) {
    const text = JSON.stringify(x);
    assert.ok(assertNoMoney(x.title) && assertNoMoney(JSON.stringify(x.values)) && assertNoMoney(text) && !text.includes("$"), `no $ in ${x.dedupeKey}: ${x.title}`);
    assert.ok(!Object.keys(x.values).some((k) => MONEY_KEYS.test(k)), `no money-named value in ${x.dedupeKey}`);
    assert.ok(!/1200000|990000|850|5,000|\b5000\b/.test(text), `no figure in ${x.dedupeKey}`);
  }
});

// ---------- Estimating down / cut off ----------

test("Estimating down (null), or a list cut off at the cap: no tender check runs, all five left as they are", () => {
  assert.deepEqual(tenderSignals(null, FRI), []);
  assert.deepEqual(tenderNotChecked(null), [...TENDER_KINDS]);
  const full = board(Array.from({ length: 3 }, (_, i) => t({ id: `c${i}`, dueDate: "2026-11-01" })), { cutOff: true });
  assert.deepEqual(tenderSignals(full, FRI), []);
  assert.deepEqual(tenderNotChecked(full), [...TENDER_KINDS]);
  assert.deepEqual(tenderNotChecked(board([])), [], "answered properly: all checked");
  assert.deepEqual(tenderNotChecked(undefined), [], "not passed (an older caller): nothing to leave alone");
  // The whole-run helpers carry it through.
  assert.deepEqual(notChecked({ wonTenders: [], labourVsBudget: [], tenders: null }), [...TENDER_KINDS]);
  assert.deepEqual(notChecked({ wonTenders: [], labourVsBudget: [] }), []);
  // TC-003: cut off = MORE rows than the cap, counted before a bad row is dropped.
  const rows = Array.from({ length: BOARD_MAX_TENDERS + 6 }, (_, i) => ({ id: i === 3 ? "bad id!" : `t${i}`, status: "received", dueDate: "2026-11-01" }));
  const many = toBoardDto({ schema_version: "tenders-board.v1", tenders: rows });
  assert.ok(many.tenders.length <= BOARD_MAX_TENDERS, "the DTO itself is unchanged: capped, the bad id dropped");
  const cut = toTenderInputs(many, rows.length);
  assert.equal(cut.cutOff, true, "2006 rows (one with a bad id): cut off");
  assert.equal(cut.rawCount, 2006);
  assert.deepEqual(tenderSignals(cut, FRI), [], "nothing raised");
  assert.deepEqual(tenderNotChecked(cut), [...TENDER_KINDS], "all five left alone");
  const exact = Array.from({ length: BOARD_MAX_TENDERS }, (_, i) => ({ id: `e${i}`, status: "won" }));
  assert.equal(toTenderInputs(toBoardDto({ schema_version: "tenders-board.v1", tenders: exact }), exact.length).cutOff, false, "exactly the cap: not cut off");
  assert.equal(toTenderInputs(toBoardDto({ schema_version: "tenders-board.v1", tenders: [{ id: "x", status: "won" }] }), 1).cutOff, false);
});

// ---------- the engine: opening, closing, leaving alone, never pushing ----------

type Row = FindingState & { openKey: string | null; createdAt: Date; events: string[]; notes: string[] };
class Store {
  rows: Row[] = [];
  private n = 0;
  run(signals: Signal[], day: string, notCheckedCodes: readonly string[] = [], hour = 9): Op[] {
    const now = new Date(`${day}T${String(hour).padStart(2, "0")}:00:00+11:00`);
    const ops = planRun(signals, latestByKey(this.rows), { now, today: day, sydneyDay: (d) => new Date(d.getTime() + 11 * 3_600_000).toISOString().slice(0, 10) }, notCheckedCodes);
    for (const op of ops) {
      if (op.type === "create") {
        this.rows.push({
          id: `f${++this.n}`, dedupeKey: String(op.data.dedupeKey), ruleCode: String(op.data.ruleCode), severity: op.data.severity as Row["severity"],
          status: "OPEN", currentValue: String(op.data.currentValue), signalClearedAt: null, clearRuns: 0, resolvedWhileFiring: false, resolvedAt: null,
          verifiedAt: null, dismissKind: null, suppressUntil: null, seenCount: 1, openKey: String(op.data.openKey), createdAt: now, audience: String(op.data.audience),
          events: op.events.map((e) => e.action), notes: op.events.map((e) => e.note ?? ""),
        });
      } else {
        const r = this.rows.find((x) => x.id === op.id)!;
        Object.assign(r, op.data);
        r.events.push(...op.events.map((e) => e.action));
        r.notes.push(...op.events.map((e) => e.note ?? ""));
      }
    }
    return ops;
  }
  one(key: string) { return this.rows.find((r) => r.dedupeKey === key)!; }
}

const problems = () => board([
  t({ id: "late", dueDate: "2026-11-20" }), // T1
  t({ id: "soon", dueDate: "2026-11-30" }), // T2
  t({ id: "slow", dueDate: "2026-11-30", assignee: "yoel" }), // T3
  t({ id: "d1", quoteNo: "26_777" }), t({ id: "d2", quoteNo: "26_777", status: "lost", dueDate: "2026-10-01" }), // T4
  t({ id: "nodate", receivedDate: "2026-11-01" }), // T5
]);
const fixed = () => board([
  t({ id: "late", dueDate: "2026-11-20", status: "submitted" }),
  t({ id: "soon", dueDate: "2026-11-30", assignee: "nick", status: "estimating" }),
  t({ id: "slow", dueDate: "2026-11-30", assignee: "yoel", status: "estimating" }),
  t({ id: "d1", quoteNo: "26_777" }), t({ id: "d2", quoteNo: "26_778", status: "lost", dueDate: "2026-10-01" }),
  t({ id: "nodate", receivedDate: "2026-11-01", dueDate: "2026-12-10" }),
]);
const K = {
  T1: "TENDER_OVERDUE:TENDER:late", T2: "TENDER_DUE_SOON_UNASSIGNED:TENDER:soon:2026-11-30", T3: "TENDER_DUE_SOON_NOT_STARTED:TENDER:slow:2026-11-30",
  T4: "TENDER_DUPLICATE_NUMBER:TENDER:26_777", T5: "TENDER_NO_DUE_DATE:TENDER:nodate",
};

test("engine: raised from the board, never a phone alert, left alone while Estimating is down, closed once fixed", () => {
  const st = new Store();
  const run = (b: TenderBoardInput | null, day: string, hour = 9) =>
    st.run(buildSignals({ ...EMPTY, today: day, tenders: b }), day, notChecked({ wonTenders: [], labourVsBudget: [], tenders: b }), hour);

  // Friday: all five open, none pushes (none is CRITICAL, and NEVER_PUSHED_KINDS even if one were).
  const first = run(problems(), FRI);
  assert.deepEqual(first.filter((o) => o.type === "create").map((o) => o.key).sort(), Object.values(K).sort());
  assert.ok(first.every((o) => !o.alert), "no op asks for an alert");
  assert.deepEqual(alertsDue(first.map((o) => ({ ...o, alert: true })), true), [], "a tender kind never pushes, even if one were CRITICAL");

  // Estimating down for a run (and the problems fixed meanwhile - nobody can tell): nothing touched.
  const before = JSON.stringify(st.rows);
  const down = run(null, FRI, 12);
  assert.equal(down.length, 0, "no op at all on a tender finding");
  assert.equal(JSON.stringify(st.rows), before, "open findings left exactly as they were (not cleared, not closed)");

  // Fixed in Estimating: the INFO data gap closes at once; the others are marked "signal cleared"...
  run(fixed(), FRI, 15);
  assert.equal(st.one(K.T5).status, "RESOLVED", "T5 (INFO) closes on the next run");
  for (const k of [K.T1, K.T2, K.T3, K.T4]) {
    assert.equal(st.one(k).status, "OPEN", k);
    assert.ok(st.one(k).signalClearedAt, `${k} marked cleared`);
    assert.ok(st.one(k).events.includes("SIGNAL_CLEARED"));
  }
  // ...and close themselves after one clear day (the default window).
  assert.equal(verifyAfterDays("TENDER_OVERDUE"), 1);
  run(fixed(), "2026-11-28");
  for (const k of [K.T1, K.T2, K.T3, K.T4]) assert.equal(st.one(k).status, "RESOLVED", `${k} closed by the System`);
  assert.equal(st.one(K.T5).status, "VERIFIED", "T5, closed a day earlier, is verified after its clear day");
  assert.ok(st.one(K.T1).notes.some((n) => /rule no longer fires/.test(n)));
});

test("engine: a due-soon finding whose due day passes unfixed closes as LAPSED; the overdue one takes over", () => {
  const st = new Store();
  const b = board([t({ id: "soon", dueDate: "2026-11-30" })]);
  st.run(buildSignals({ ...EMPTY, today: FRI, tenders: b }), FRI);
  assert.equal(st.one("TENDER_DUE_SOON_UNASSIGNED:TENDER:soon:2026-11-30").status, "OPEN");
  st.run(buildSignals({ ...EMPTY, today: "2026-12-01", tenders: b }), "2026-12-01");
  const lapsed = st.one("TENDER_DUE_SOON_UNASSIGNED:TENDER:soon:2026-11-30");
  assert.equal(lapsed.status, "RESOLVED");
  assert.equal(lapsed.outcomeResult, "LAPSED");
  assert.equal(st.one("TENDER_OVERDUE:TENDER:soon").status, "OPEN");
});

test("kill switch: LCI_RULES_OFF takes the tender codes like any other", () => {
  const off = rulesOff("tender_overdue, TENDER_DUPLICATE_NUMBER");
  assert.ok(off.has("TENDER_OVERDUE") && off.has("TENDER_DUPLICATE_NUMBER") && !off.has("TENDER_NO_DUE_DATE"));
  const f = cf({ ruleCode: "TENDER_OVERDUE" });
  assert.equal(onCard(f, "OPERATIONS", off), false, "off: kept off the card");
  assert.equal(onCard(f, "OPERATIONS"), true);
});

// ---------- the card and the Directors screen ----------


test("card: the owner / Admins / Managers see the tender checks; the coordinator, accounts, the yard, viewers and directors-only logins get no card line", () => {
  const all = [
    cf({ id: "1", ruleCode: "TENDER_OVERDUE", severity: "HIGH" }),
    cf({ id: "2", ruleCode: "TENDER_DUE_SOON_UNASSIGNED", severity: "MEDIUM" }),
    cf({ id: "3", ruleCode: "TENDER_DUE_SOON_NOT_STARTED", severity: "MEDIUM" }),
    cf({ id: "4", ruleCode: "TENDER_DUPLICATE_NUMBER", severity: "MEDIUM" }),
    cf({ id: "5", ruleCode: "TENDER_NO_DUE_DATE", severity: "INFO" }),
  ];
  const ops = buildCard(all, "OPERATIONS");
  const shown = [...ops.top, ...ops.more].flatMap((e) => (e.kind === "ONE" ? [e.line] : e.items));
  assert.deepEqual(shown.map((l) => l.rule).sort(), ["TENDER_DUE_SOON_NOT_STARTED", "TENDER_DUE_SOON_UNASSIGNED", "TENDER_DUPLICATE_NUMBER", "TENDER_OVERDUE"]);
  assert.deepEqual(ops.dataGaps.map((l) => l.rule), ["TENDER_NO_DUE_DATE"], "the no-due-date gap under Data gaps");
  assert.equal(shown.find((l) => l.rule === "TENDER_OVERDUE")!.label, "Tender past its due date");
  const coord = buildCard(all, "COORDINATOR");
  assert.equal(coord.top.length + coord.more.length + coord.dataGaps.length, 0, "never on the coordinator's card");
  for (const role of ["COORDINATOR"]) assert.equal(cardVariant({ email: "c@t", role }), "COORDINATOR");
  for (const role of ["ACCOUNTS", "YARD", "VIEWER", "DIRECTOR", "TIMESHEETS"]) assert.equal(cardVariant({ email: `${role}@t`, role }), null, `${role}: no card`);
  for (const role of ["ADMIN", "MANAGER"]) assert.equal(cardVariant({ email: `${role}@t`, role }), "OPERATIONS");
});

test("card links: never a page the viewer can't open", () => {
  const owner = { email: "iliesa@loboscontracting.com.au", role: "ADMIN" };
  assert.equal(cardHref(TENDER_HREF, owner), "/directors/tenders", "the owner: Directors -> Tenders");
  assert.equal(cardHref(TENDER_HREF, { email: "a@t", role: "ADMIN", directorAccess: true }), "/directors/tenders", "a ticked Admin too");
  assert.equal(cardHref(TENDER_HREF, { email: "a@t", role: "MANAGER", directorAccess: true }), "/directors/tenders", "a ticked Manager too");
  assert.equal(cardHref(TENDER_HREF, { email: "a@t", role: "ADMIN" }), "/estimating", "a plain Admin: Estimating's own register");
  assert.equal(cardHref(TENDER_HREF, { email: "m@t", role: "MANAGER" }), null, "a Manager: plain text");
  assert.equal(cardHref("/directors/pipeline", { email: "a@t", role: "ADMIN" }), null, "any other Directors page: plain text without access");
  assert.equal(cardHref("/hire", { email: "m@t", role: "MANAGER" }), "/hire", "Operations links unchanged");
  assert.equal(cardHref(TENDER_HREF), TENDER_HREF, "no viewer given: unchanged (older callers)");
  const mgr = buildCard([cf({})], "OPERATIONS", new Set(), { email: "m@t", role: "MANAGER" });
  assert.equal(mgr.top[0].kind === "ONE" && mgr.top[0].line.href, null, "the Manager's card line has no Fix link");
});

test("the Directors '?' opens Pipeline and tenders (C1); won-no-project unchanged", () => {
  for (const k of TENDER_KINDS) assert.equal(kpiOfRule(k), "C1", k);
  assert.equal(kpiOfRule("TENDER_WON_NO_PROJECT"), "DQ");
});


test("T4: a quote number with a $ or a ':' in it never puts either into the key, the subject or the words", () => {
  const s = tenderSignals(board([t({ id: "a", quoteNo: "$5:1", name: "One" }), t({ id: "b", quoteNo: "$5:1", name: "Two" })]), FRI);
  const d = kinds(s, "TENDER_DUPLICATE_NUMBER")[0];
  assert.match(d.dedupeKey, /^TENDER_DUPLICATE_NUMBER:TENDER:hidden-[0-9a-z]+$/, "an amount-like number is keyed by a hash");
  assert.equal(d.subject.id, d.dedupeKey.split(":")[2]);
  assert.equal(d.subject.name, "(number not shown)");
  const colon = kinds(tenderSignals(board([t({ id: "a", quoteNo: "26:1" }), t({ id: "b", quoteNo: "26:1" })]), FRI), "TENDER_DUPLICATE_NUMBER")[0];
  assert.equal(colon.dedupeKey, "TENDER_DUPLICATE_NUMBER:TENDER:26%3A1", "a ':' is encoded once");
  assert.equal(colon.subject.id, "26%3A1");
  assert.ok(!JSON.stringify(d).includes("$") && assertNoMoney(JSON.stringify(s)), JSON.stringify(d));
});

test("T1 words: a received tender reads 'not started'", () => {
  const s = tenderSignals(board([t({ id: "a", dueDate: "2026-11-26", assignee: "nick" })]), FRI);
  assert.equal(kinds(s, "TENDER_OVERDUE")[0].title, "Tender 26_a Job a was due 2026-11-26 and is still not started (Nick)");
});

test("TC-003: a cut-off register closes nothing - an open tender finding is left exactly as it was", () => {
  const st = new Store();
  const b = board([t({ id: "late", dueDate: "2026-11-20" })]);
  st.run(buildSignals({ ...EMPTY, today: FRI, tenders: b }), FRI);
  const before = JSON.stringify(st.rows);
  const cut = { ...board([]), cutOff: true, rawCount: 2006 }; // the late one fixed or gone - nobody can tell
  const ops = st.run(buildSignals({ ...EMPTY, today: "2026-11-30", tenders: cut }), "2026-11-30", notChecked({ wonTenders: [], labourVsBudget: [], tenders: cut }));
  assert.equal(ops.length, 0);
  assert.equal(JSON.stringify(st.rows), before);
});

// ---------- TC-004: amounts in words from Estimating ----------

test("TC-004: amounts in names, assignee names and quote numbers never reach a finding", () => {
  const b = { ...board([
    t({ id: "a", name: "Ab $5000", dueDate: "2026-11-26" }),
    t({ id: "b", name: "Fitout ＄1,200,000 stage 2", dueDate: "2026-11-26" }),
    t({ id: "c", name: "Tower 1.2M and 5k extras", dueDate: "2026-11-26", assignee: "rich" }),
    t({ id: "d", quoteNo: "$5,000", name: "Dup one", dueDate: "2026-12-20" }), t({ id: "e", quoteNo: "$5,000", name: "Dup two", dueDate: "2026-12-20" }),
    t({ id: "f", quoteNo: "1.2M", name: "Odd number", dueDate: "2026-11-26" }),
  ]), people: [{ key: "rich", name: "Rich ﹩500 Smith" }] };
  const s = tenderSignals(b, FRI);
  const by = (id: string) => s.find((x) => x.subject.id === id && x.kind === "TENDER_OVERDUE")!;
  assert.match(by("a").title, /^Tender 26_a Ab was due/);
  assert.match(by("b").title, /^Tender 26_b Fitout stage 2 was due/);
  assert.match(by("c").title, /^Tender 26_c Tower and extras was due .* \(Rich Smith\)$/);
  assert.equal(by("c").values.assignee, "Rich Smith");
  assert.match(by("f").title, /^Tender \(number not shown\) Odd number was due/);
  assert.equal(by("f").values.quoteNo, "(number not shown)");
  const dup = s.find((x) => x.kind === "TENDER_DUPLICATE_NUMBER")!;
  assert.equal(dup.subject.name, "(number not shown)");
  assert.match(dup.title, /^Quote number \(number not shown\) is used by 2 tenders: Dup one; Dup two$/);
  for (const x of s) {
    const text = JSON.stringify(x);
    assert.ok(!/[$＄﹩]/u.test(text) && assertNoMoney(text), `no dollar sign in ${x.dedupeKey}`);
    assert.ok(!/1,200,000|\b5000\b|5,000|1\.2M|\b5k\b|\b500\b/i.test(text.replace(/%24|%2C/g, "")), `no amount in ${x.dedupeKey}: ${text}`);
  }
});

// ---------- TC-001: nothing leaves the directors' view quietly; the Building Agent never changes one ----------

test("TC-001 B: a tender finding Done / Snoozed / marked a false alarm while still true stays on the Directors overview, marked", () => {
  const f = (x: Partial<ClosedStillTrue>): ClosedStillTrue => ({
    ruleCode: "TENDER_OVERDUE", dedupeKey: "TENDER_OVERDUE:TENDER:a", status: "RESOLVED", signalClearedAt: null, resolvedWhileFiring: true,
    resolvedBy: "Pat", dismissedBy: null, dismissKind: null, suppressUntil: null, ...x,
  });
  const none = new Set<string>();
  assert.equal(stillShowingNote(f({}), none), "Done by Pat - still overdue");
  assert.equal(stillShowingNote(f({ status: "DISMISSED", dismissKind: "ACCEPTED_RISK", dismissedBy: "Sam", suppressUntil: "2026-12-05", ruleCode: "TENDER_DUE_SOON_UNASSIGNED" }), none),
    "Snoozed by Sam until 2026-12-05 - still due soon with nobody assigned");
  assert.equal(stillShowingNote(f({ status: "DISMISSED", dismissKind: "FALSE_ALARM", dismissedBy: "Sam", ruleCode: "TENDER_DUPLICATE_NUMBER" }), none),
    "Marked a false alarm by Sam - the number is still shared");
  assert.equal(stillShowingNote(f({ signalClearedAt: new Date() }), none), null, "the rule stopped firing: drops off as normal");
  assert.equal(stillShowingNote(f({ resolvedWhileFiring: false }), none), null, "resolved by the System / after it cleared: not shown");
  assert.equal(stillShowingNote(f({}), new Set(["TENDER_OVERDUE:TENDER:a"])), null, "an open finding has taken its place: that one shows instead");
});

test("TC-001 C: the Building Agent login reads tender findings but never acts on one; its card has no Done / Snooze there", () => {
  const agent = { id: "ai", name: "Operations AI", email: "IliesA+Agent@loboscontracting.com.au", role: "MANAGER", directorAccess: false };
  const mgr = { ...agent, email: "m@t" };
  for (const kind of TENDER_KINDS) {
    const f = { ruleCode: kind, audience: "COMMERCIAL" };
    assert.equal(agentRefusedOn(agent, f), true, kind);
    assert.equal(canActOnThisFinding(agent, f), false, `${kind}: no action, query or snooze`);
    assert.equal(canSeeThisFinding(agent, f), true, `${kind}: still reads it`);
    assert.equal(canActOnThisFinding(mgr, f), true, `${kind}: a Manager still acts`);
  }
  assert.equal(agentRefusedOn(agent, { ruleCode: "NO_SUPERVISOR" }), false, "other kinds unchanged");
  assert.equal(canActOnThisFinding(agent, { ruleCode: "NO_SUPERVISOR", audience: "OPERATIONAL" }), true);
  assert.equal(AGENT_NO_TENDER_WRITE, "The Building Agent login can't change a tender finding.");
  const card = buildCard([cf({ id: "t" }), cf({ id: "o", ruleCode: "NO_SUPERVISOR", audience: "OPERATIONAL", href: "/command" })], "OPERATIONS", new Set(), agent);
  const ls = [...card.top, ...card.more].flatMap((e) => (e.kind === "ONE" ? [e.line] : e.items));
  assert.equal(ls.find((l) => l.id === "t")!.canAct, false, "the tender line: no Done / Snooze");
  assert.equal(ls.find((l) => l.id === "o")!.canAct, true, "other lines unchanged");
  const mine = buildCard([cf({ id: "t" })], "OPERATIONS", new Set(), mgr);
  assert.equal(mine.top[0].kind === "ONE" && mine.top[0].line.canAct, true);
});

// ---------- T6 / T7: one summary finding each ----------

const SAT = "2026-11-28";
const addD = (iso: string, n: number) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const one = (s: Signal[], kind: string) => { const k = kinds(s, kind); assert.ok(k.length <= 1, `${kind}: one summary at most`); return k[0]; };

test("the feed's T6 / T7 keys: validated, server-only - the Directors Tenders tab DTO doesn't change (TND-002)", () => {
  const raw = { schema_version: "tenders-board.v1", tenders: [
    { id: "a", status: "received", needsReview: true, needsReviewSince: "2026-11-01", submittedDate: "2026-08-01" },
    { id: "b", status: "received", needsReview: "yes", needsReviewSince: "1 Nov", submittedDate: 20261101 }, // wrong types
    { id: "bad id!", status: "received", needsReview: true, needsReviewSince: "2026-11-01" },
  ] };
  const x = toBoardExtras(raw);
  assert.deepEqual(x.get("a"), { needsReview: true, needsReviewSince: "2026-11-01", submittedDate: "2026-08-01" });
  assert.deepEqual(x.get("b"), { needsReview: false, needsReviewSince: null, submittedDate: null }, "only a real boolean / YYYY-MM-DD counts");
  assert.equal(x.has("bad id!"), false);
  const dto = toBoardDto(raw);
  assert.ok(!/needsReview|submittedDate/.test(JSON.stringify(dto)), "the tab's DTO carries none of them");
  const inp = toTenderInputs(dto, 3, x);
  assert.equal(inp.tenders.find((r) => r.id === "a")!.needsReview, true);
  assert.equal(toTenderInputs(dto, 3).tenders[0].needsReview, false, "no extras passed: nothing flagged");
});

test("T6 TENDER_REVIEW_QUEUE: ONE summary for open tenders flagged for review more than 3 days, oldest first, 10 listed", () => {
  const list = [
    t({ id: "x3", needsReview: true, needsReviewSince: "2026-11-25" }), // exactly 3 days - not yet
    t({ id: "x4", needsReview: true, needsReviewSince: "2026-11-24" }), // 4 days
    t({ id: "est", status: "estimating", needsReview: true, needsReviewSince: "2026-11-10" }),
    t({ id: "sub", status: "submitted", needsReview: true, needsReviewSince: "2026-11-09" }),
    ...["won", "lost", "withdrawn", "declined", "notQuoted"].map((status, i) => t({ id: `c${i}`, status, needsReview: true, needsReviewSince: "2026-10-01" })),
    t({ id: "nodate", needsReview: true, needsReviewSince: null }), // no date: can't tell how long - not counted
    t({ id: "unflagged", needsReview: false, needsReviewSince: "2026-10-01" }),
    ...Array.from({ length: 12 }, (_, i) => t({ id: `old${String(i).padStart(2, "0")}`, needsReview: true, needsReviewSince: `2026-10-${String(10 + i).padStart(2, "0")}` })),
  ];
  const s = one(tenderSignals(board(list), SAT), "TENDER_REVIEW_QUEUE")!;
  assert.equal(s.severity, "MEDIUM");
  assert.equal(s.dedupeKey, "TENDER_REVIEW_QUEUE:COMPANY:tender-register", "one fixed key for the register");
  assert.equal(s.subject.type, "COMPANY");
  assert.equal(s.values.tenders, 15, "x4 + est + sub + the 12 old ones");
  assert.equal(s.title, "15 tenders waiting in the review queue (oldest since 2026-10-10)");
  assert.equal(s.evidence.length, 10, "the oldest 10 listed");
  assert.deepEqual(s.evidence.map((e) => e.recordId), Array.from({ length: 10 }, (_, i) => `old${String(i).padStart(2, "0")}`));
  assert.equal(s.href, TENDER_HREF);
  // Counts move with the register; none over 3 days -> nothing.
  const fewer = one(tenderSignals(board([t({ id: "x4", needsReview: true, needsReviewSince: "2026-11-24" })]), SAT), "TENDER_REVIEW_QUEUE")!;
  assert.equal(fewer.title, "1 tender waiting in the review queue (oldest since 2026-11-24)");
  assert.equal(one(tenderSignals(board([t({ id: "x3", needsReview: true, needsReviewSince: "2026-11-25" })]), SAT), "TENDER_REVIEW_QUEUE"), undefined);
});

test("T7 TENDER_SUBMITTED_NO_OUTCOME: ONE summary for tenders still submitted more than 60 days; no submittedDate = not counted", () => {
  const list = [
    t({ id: "d60", status: "submitted", submittedDate: "2026-09-29" }), // exactly 60 days - not yet
    t({ id: "d61", status: "submitted", submittedDate: "2026-09-28" }),
    t({ id: "d90", status: " Submitted ", submittedDate: "2026-08-30" }),
    t({ id: "none", status: "submitted", submittedDate: null }),
    ...["won", "lost", "withdrawn", "declined", "received"].map((status, i) => t({ id: `c${i}`, status, submittedDate: "2026-06-01" })),
  ];
  const s = one(tenderSignals(board(list), SAT), "TENDER_SUBMITTED_NO_OUTCOME")!;
  assert.equal(s.severity, "INFO", "the lowest severity there is (no LOW) - under Data gaps on the card");
  assert.equal(s.dedupeKey, "TENDER_SUBMITTED_NO_OUTCOME:COMPANY:tender-register");
  assert.equal(s.values.tenders, 2);
  assert.equal(s.values.oldestSubmitted, "2026-08-30");
  assert.equal(s.title, "2 tenders submitted over 60 days ago with no result - chase the builders");
  assert.deepEqual(s.evidence.map((e) => e.recordId), ["d90", "d61"], "oldest first");
  const many = one(tenderSignals(board(Array.from({ length: 14 }, (_, i) => t({ id: `s${i}`, status: "submitted", submittedDate: addD("2026-07-01", i) }))), SAT), "TENDER_SUBMITTED_NO_OUTCOME")!;
  assert.equal(many.values.tenders, 14);
  assert.equal(many.evidence.length, 10);
  assert.equal(many.evidence[0].recordId, "s0");
});

test("T6 / T7: no money in the summary, and the engine updates the count, never pushes, closes when none are left", () => {
  const st = new Store();
  const b1 = board([
    t({ id: "a", name: "Strip $9,000", needsReview: true, needsReviewSince: "2026-11-01" }),
    t({ id: "b", name: "Fitout 2M", needsReview: true, needsReviewSince: "2026-11-02" }),
    t({ id: "s", status: "submitted", submittedDate: "2026-08-01" }),
  ]);
  const ops1 = st.run(buildSignals({ ...EMPTY, today: SAT, tenders: b1 }), SAT);
  assert.ok(ops1.every((o) => !o.alert));
  assert.deepEqual(alertsDue(ops1.map((o) => ({ ...o, alert: true })), true), [], "never pushed");
  for (const o of ops1) assert.ok(!/[$＄﹩]|9,000|\b2M\b/u.test(JSON.stringify(o)), JSON.stringify(o));
  assert.equal(st.one("TENDER_REVIEW_QUEUE:COMPANY:tender-register").status, "OPEN");
  // One more tender joins the queue: the same finding, its count updated.
  const b2 = board([...b1.tenders, t({ id: "c", needsReview: true, needsReviewSince: "2026-11-03" })]);
  st.run(buildSignals({ ...EMPTY, today: SAT, tenders: b2 }), SAT, [], 12);
  assert.equal(st.rows.filter((r) => r.ruleCode === "TENDER_REVIEW_QUEUE").length, 1);
  assert.equal(JSON.parse(st.one("TENDER_REVIEW_QUEUE:COMPANY:tender-register").currentValue!).tenders, 3);
  // Estimating down: left alone.
  const before = JSON.stringify(st.rows);
  assert.equal(st.run(buildSignals({ ...EMPTY, today: SAT, tenders: null }), SAT, notChecked({ wonTenders: [], labourVsBudget: [], tenders: null }), 13).length, 0);
  assert.equal(JSON.stringify(st.rows), before);
  // Reviewed and decided: T7 (INFO) closes on the next run, T6 after a clear day.
  const done = board([t({ id: "s", status: "won", submittedDate: "2026-08-01" })]);
  st.run(buildSignals({ ...EMPTY, today: SAT, tenders: done }), SAT, [], 15);
  assert.equal(st.one("TENDER_SUBMITTED_NO_OUTCOME:COMPANY:tender-register").status, "RESOLVED");
  assert.equal(st.one("TENDER_REVIEW_QUEUE:COMPANY:tender-register").status, "OPEN");
  st.run(buildSignals({ ...EMPTY, today: "2026-11-29", tenders: done }), "2026-11-29");
  assert.equal(st.one("TENDER_REVIEW_QUEUE:COMPANY:tender-register").status, "RESOLVED");
});

// ---------- TC-008 / TC-009 (Ilies approved 29 Nov 2026: "fix TC-008 and TC-009") ----------

test("TC-008: a summary finding (T6 / T7) can be snoozed to a date but never called a false alarm; other kinds unchanged", () => {
  const actor = { id: "m", name: "Pat", email: "m@t", role: "MANAGER", directorAccess: false };
  const ctx = { actor, now: new Date("2026-11-28T01:00:00Z"), today: SAT };
  const fin = (ruleCode: string) => ({ status: "OPEN", severity: "MEDIUM", dedupeKey: `${ruleCode}:COMPANY:tender-register`, signalClearedAt: null, resolvedBy: null, resolvedWhileFiring: false, ownerUserId: null, ruleCode });
  for (const kind of SUMMARY_KINDS) {
    const r = applyFindingAction(fin(kind), "DISMISS", { kind: "FALSE_ALARM", reason: "not real" }, ctx);
    assert.deepEqual(r, { error: SUMMARY_NO_FALSE_ALARM }, `${kind}: false alarm refused`);
    assert.equal(SUMMARY_NO_FALSE_ALARM, "Snooze it to a date - this one counts every waiting tender");
    const s = applyFindingAction(fin(kind), "DISMISS", { kind: "ACCEPTED_RISK", reason: "builders on leave", until: "2026-12-05" }, ctx);
    assert.ok("data" in s && s.data.dismissKind === "ACCEPTED_RISK", `${kind}: a snooze is allowed`);
  }
  const t1 = applyFindingAction(fin("TENDER_OVERDUE"), "DISMISS", { kind: "FALSE_ALARM", reason: "already in" }, ctx);
  assert.ok("data" in t1 && t1.data.dismissKind === "FALSE_ALARM", "TENDER_OVERDUE: false alarm still allowed");
  const noCode = applyFindingAction({ ...fin("X"), ruleCode: undefined }, "DISMISS", { kind: "FALSE_ALARM", reason: "x y" }, ctx);
  assert.ok("data" in noCode, "a caller that doesn't pass the rule: as before");
  assert.deepEqual([...SUMMARY_KINDS].sort(), ["TENDER_REVIEW_QUEUE", "TENDER_SUBMITTED_NO_OUTCOME"]);
});

test("TC-009: the summary's oldest 10 are in its values - refreshed every run, oldest first, no money", () => {
  const q = (list: TenderInput[]) => one(tenderSignals(board(list), SAT), "TENDER_REVIEW_QUEUE")!;
  const first = q([
    t({ id: "a", name: "Strip $9,000 job", needsReview: true, needsReviewSince: "2026-11-01" }),
    t({ id: "b", name: "Fitout 1.2M", needsReview: true, needsReviewSince: "2026-10-20" }),
  ]);
  assert.equal(first.values.oldest, "2026-10-20 - 26_b Fitout\n2026-11-01 - 26_a Strip job");
  assert.ok(!/[$＄﹩]|9,000|1\.2M/u.test(String(first.values.oldest)));
  // The board changes: b reviewed, c joins - the list is this run's.
  const next = q([
    t({ id: "a", name: "Strip $9,000 job", needsReview: true, needsReviewSince: "2026-11-01" }),
    t({ id: "c", name: "Mosman", needsReview: true, needsReviewSince: "2026-11-05" }),
  ]);
  assert.equal(next.values.oldest, "2026-11-01 - 26_a Strip job\n2026-11-05 - 26_c Mosman");
  const many = q(Array.from({ length: 14 }, (_, i) => t({ id: `m${String(i).padStart(2, "0")}`, needsReview: true, needsReviewSince: addD("2026-10-01", i) })));
  const lines = String(many.values.oldest).split("\n");
  assert.equal(lines.length, 10, "capped at 10");
  assert.equal(lines[0], "2026-10-01 - 26_m00 Job m00");
  const w = one(tenderSignals(board([t({ id: "s", status: "submitted", submittedDate: "2026-08-01", name: "Old one" })]), SAT), "TENDER_SUBMITTED_NO_OUTCOME")!;
  assert.equal(w.values.oldest, "2026-08-01 - 26_s Old one");
  // The engine keeps the latest list on the same finding.
  const st = new Store();
  st.run(buildSignals({ ...EMPTY, today: SAT, tenders: board([t({ id: "a", needsReview: true, needsReviewSince: "2026-11-01" })]) }), SAT);
  st.run(buildSignals({ ...EMPTY, today: SAT, tenders: board([t({ id: "z", needsReview: true, needsReviewSince: "2026-10-02" })]) }), SAT, [], 12);
  assert.equal(JSON.parse(st.one("TENDER_REVIEW_QUEUE:COMPANY:tender-register").currentValue!).oldest, "2026-10-02 - 26_z Job z");
});
