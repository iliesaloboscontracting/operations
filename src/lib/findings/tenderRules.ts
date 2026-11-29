// Tender register checks (Ilies, 28 Nov 2026: "approve tender checks"). LCI findings read from Lobos Estimating's
// tenders-board.v1 (the same server-to-server feed as Directors -> Tenders: lib/tenders/board.ts loadBoard, the
// x-lobos-board key) - no new connection, nothing written back to Estimating. Plain functions, no database, no server
// imports; lib/findings/load.ts fetches the board and lib/findings/signals.ts buildSignals adds these.
//   T1 TENDER_OVERDUE               HIGH    due date passed (Sydney day), still received / assigned / estimating
//   T2 TENDER_DUE_SOON_UNASSIGNED   MEDIUM  due within 3 working days (Mon-Fri), nobody assigned, not submitted yet
//   T3 TENDER_DUE_SOON_NOT_STARTED  MEDIUM  due within 2 working days, assigned, still received / assigned
//   T4 TENDER_DUPLICATE_NUMBER      MEDIUM  two or more tenders (withdrawn ones left out) share a quote number
//   T5 TENDER_NO_DUE_DATE           INFO    open (not submitted) for more than 7 days with no due date - a data gap
//   T6 TENDER_REVIEW_QUEUE          MEDIUM  ONE summary: open tenders flagged needsReview for more than 3 days
//   T7 TENDER_SUBMITTED_NO_OUTCOME  INFO    ONE summary: still submitted, submittedDate more than 60 days ago
// No money: the feed's valueEstimate / submittedValue never reach these rules (toTenderInputs keeps the fields the
// rules need), and any amount typed into a tender's name is taken out of the words. Never a phone push
// (NEVER_PUSHED_KINDS). Each closes itself once the tender is fixed in Estimating, the engine's normal way: T1-T4 after
// one clear day (the default window - data, dates, readiness), T5 (INFO) on the next run; T2 / T3 are dated (the due
// date ends the key), so a due day that passes first closes as LAPSED and T1 takes over.
// Estimating down, the key not set, a feed in the wrong shape, or a list cut off at BOARD_MAX_TENDERS: no tender check
// runs (tenderNotChecked) - open findings are left exactly as they are, never closed, and nothing new is raised.
// T6 / T7 (29 Nov 2026, Ilies approved them in "approve tender checks" once the feed had the fields; Estimating 8d7bb6b
// sends needsReview / needsReviewSince / submittedDate): hundreds of tenders match, so each is ONE company-wide summary
// ("N tenders ..."), its oldest 10 as evidence - never one finding per tender. Their count updates as it changes; T6
// closes after a clear day once none is over 3 days, T7 (INFO) on the next run once none is over 60 days.
import type { Signal } from "./signals";
import type { TendersBoardV1 } from "../tenders/board";
import { BOARD_MAX_TENDERS, type BoardExtras } from "../tenders/rules";
import { TENDER_KINDS, type TenderKind } from "./config";
import { addDays, daysBetween, isWeekend } from "../dates";
import { nameWithoutAmounts } from "../dailyLog/money";
import { assertNoMoney } from "../moneyGuard";

export const TENDER_RULES = {
  dueSoonUnassignedWorkingDays: 3,
  dueSoonNotStartedWorkingDays: 2,
  noDueDateAfterDays: 7,
  reviewQueueOverDays: 3, // T6: needsReviewSince more than this many days ago (Sydney)
  submittedNoOutcomeOverDays: 60, // T7: submittedDate more than this many days ago
  summaryListMax: 10, // T6 / T7: the oldest this many tenders as evidence
} as const;

// Where a tender finding opens: the Directors Tenders tab (the card turns it into Estimating for an Admin without
// director access, plain text for anyone else - lib/findings/card.ts cardHref).
export const TENDER_HREF = "/directors/tenders";

// The period asked for. Estimating's feed lists every OPEN tender (received / estimating / submitted) whatever the
// period, plus the closed ones received inside it (its default is the last 90 days). Only the duplicate-number check
// needs closed tenders; quote numbers carry their year (26_543), so from 1 January last year covers this year's and
// last year's numbers, and "to" a year ahead keeps a future-dated received date in.
export const tenderBoardPeriod = (today: string) => ({ from: `${Number(today.slice(0, 4)) - 1}-01-01`, to: addDays(today, 366) });

// Just what the rules read - never a value.
export type TenderInput = {
  id: string; quoteNo: string | null; name: string; status: string;
  receivedDate: string | null; dueDate: string | null; assignee: string | null; daysOpen: number | null;
  // T6 / T7 (server-only extras from the feed, lib/tenders/rules.ts toBoardExtras); missing = not flagged / not known
  needsReview?: boolean; needsReviewSince?: string | null; submittedDate?: string | null;
};
export type TenderBoardInput = {
  tenders: TenderInput[];
  people: { key: string; name: string }[];
  routingConfigured: boolean; // no routing in Estimating = nobody can be "assigned": T2 / T3 aren't run
  cutOff: boolean; // Estimating sent more than BOARD_MAX_TENDERS rows - the list is incomplete: no tender check runs
  rawCount: number; // the rows Estimating sent, before any was dropped (a bad id) or cut
};

// TC-003 (Ilies approved, 28 Nov 2026): cut off = Estimating sent MORE rows than the cap, counted before any bad row
// is dropped - so 2006 rows with a bad id among them is still cut off, and exactly 2000 good ones is not.
export function toTenderInputs(board: Pick<TendersBoardV1, "tenders" | "routing">, rawCount: number, extras: ReadonlyMap<string, BoardExtras> = new Map()): TenderBoardInput {
  return {
    tenders: board.tenders.map((t) => {
      const x = extras.get(t.id);
      return {
        id: t.id, quoteNo: t.quoteNo, name: t.name, status: t.status, receivedDate: t.receivedDate, dueDate: t.dueDate,
        assignee: t.assignee, daysOpen: t.daysOpen,
        needsReview: x?.needsReview === true, needsReviewSince: x?.needsReviewSince ?? null, submittedDate: x?.submittedDate ?? null,
      };
    }),
    people: board.routing.people.map((p) => ({ key: p.key, name: p.name })),
    routingConfigured: board.routing.configured,
    cutOff: rawCount > BOARD_MAX_TENDERS,
    rawCount,
  };
}

// The last engine run's tender-check state (TC-003): the Directors overview's data-confidence list says "Tender checks
// not run: register over 2000" while it's cut off. Kept on globalThis - the engine's tick and the pages share the server
// process, not always the module copy.
export type TenderRunState = { at: string; cutOff: boolean; rawCount: number };
const RUN_KEY = "__lobosTenderChecksLastRun";
export const noteTenderRun = (s: TenderRunState) => { (globalThis as Record<string, unknown>)[RUN_KEY] = s; };
export const lastTenderRun = (): TenderRunState | null => ((globalThis as Record<string, unknown>)[RUN_KEY] as TenderRunState | undefined) ?? null;
export const TENDER_CUT_OFF_LABEL = `Tender checks not run: register over ${BOARD_MAX_TENDERS}`;

// ---------- plain rules ----------

export const normStatus = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();
// Not submitted yet ("open" for these checks). Estimating's statuses are received / estimating / submitted / won /
// lost / withdrawn / declined; "assigned" isn't one of them today (assigned = has an assignee) but is counted as not
// started in case it's added. Anything unknown is left alone.
const NOT_SUBMITTED = new Set(["received", "assigned", "estimating"]);
const NOT_STARTED = new Set(["received", "assigned"]);
export const isNotSubmitted = (status: string) => NOT_SUBMITTED.has(normStatus(status));

// Working days (Mon-Fri) after today up to and including the due day: due today = 0, due Saturday from a Friday = 0,
// due Monday from a Friday = 1. A day already gone = -1.
export function workingDaysUntil(today: string, due: string): number {
  if (due < today) return -1;
  let n = 0;
  for (let d = addDays(today, 1); d <= due; d = addDays(d, 1)) if (!isWeekend(d)) n++;
  return n;
}

// The quote number as compared: trimmed, upper case, inner spaces taken out. Blank = no number.
export const normQuoteNo = (q: string | null | undefined) => (q ?? "").trim().toUpperCase().replace(/\s+/g, "");

const ISO = /^\d{4}-\d{2}-\d{2}$/;
// Words from Estimating, tidied (TC-004, Ilies approved 28 Nov 2026): control characters out; the full-width and small
// dollar signs (＄ ﹩) with any amount after them out; amount-like tokens ("1.2M", "5k", "3 million") out; then every
// "$" amount (nameWithoutAmounts, which also drops every "$" left). Tender names and quote numbers come from e-mails and
// imports - data, never instructions.
const OTHER_DOLLARS = /[＄﹩]\s?(?:\d(?:[\d,.]*\d)?(?:\s?(?:k|m|mn|million|thousand|bn|billion)\b)?)?/giu;
const AMOUNT_LIKE = String.raw`\b\d(?:[\d,]*\d)?(?:\.\d+)?\s?(?:k|m|mn|million|thousand|bn|billion)\b`;
const clean = (s: string, max: number) =>
  nameWithoutAmounts(s.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(OTHER_DOLLARS, " ").replace(new RegExp(AMOUNT_LIKE, "gi"), " ")).slice(0, max).trim();
// A quote number is shown only as it is: if tidying took anything out of it, it looked like an amount -> not shown.
export const NUMBER_NOT_SHOWN = "(number not shown)";
const shownNo = (q: string | null | undefined) => {
  const raw = (q ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  const c = clean(raw, 40);
  return c && c === raw ? c : NUMBER_NOT_SHOWN;
};
const labelOf = (t: TenderInput) => {
  const q = shownNo(t.quoteNo);
  const n = clean(t.name ?? "", 120);
  return [q || "(no number)", n].filter(Boolean).join(" ");
};
// The last line of defence (TC-004): nothing that could read as money leaves these rules.
const looksMoneyFree = (s: string) => assertNoMoney(s) && !/[$＄﹩]/u.test(s) && !new RegExp(AMOUNT_LIKE, "i").test(s);
const GENERIC_TITLE: Record<TenderKind, string> = {
  TENDER_OVERDUE: "A tender is past its due date and not submitted - see the Tenders tab",
  TENDER_DUE_SOON_UNASSIGNED: "A tender is due soon and nobody is assigned - see the Tenders tab",
  TENDER_DUE_SOON_NOT_STARTED: "A tender is due soon and estimating hasn't started - see the Tenders tab",
  TENDER_DUPLICATE_NUMBER: "Two or more tenders share a quote number - see the Tenders tab",
  TENDER_NO_DUE_DATE: "An open tender has no due date - see the Tenders tab",
  TENDER_REVIEW_QUEUE: "Tenders are waiting in the review queue - see the Tenders tab",
  TENDER_SUBMITTED_NO_OUTCOME: "Tenders submitted over 60 days ago have no result - chase the builders",
};
function moneyFreeSignal(s: Signal): Signal {
  const values: Signal["values"] = {};
  for (const [k, v] of Object.entries(s.values)) if (typeof v !== "string" || looksMoneyFree(v)) values[k] = v;
  const name = looksMoneyFree(s.subject.name) ? s.subject.name : "(not shown)";
  return {
    ...s, values,
    title: looksMoneyFree(s.title) ? s.title : GENERIC_TITLE[s.kind as TenderKind],
    subject: { ...s.subject, name },
    evidence: s.evidence.map((e) => (looksMoneyFree(e.label) ? e : { ...e, label: "(not shown)" })),
  };
}
const STATUS_WORD: Record<string, string> = { received: "not started", assigned: "not started", estimating: "being estimated" };
const dueWords = (today: string, due: string, left: number) =>
  due === today ? "today" : left === 0 ? "before the next working day" : `in ${left} working day${left === 1 ? "" : "s"}`;
// The dedupe key's id part: a tender id is letters, digits, _ and - only; a quote number is encoded so it can't carry the
// ":" separator or a "$".
const safeId = (id: string) => id.replace(/%/g, "%25").replace(/:/g, "%3A").replace(/\$/g, "%24");
// A quote number that looked like an amount is keyed by a short hash of itself (FNV-1a), never by its digits.
const fnv = (s: string) => { let h = 0x811c9dc5; for (const ch of s) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36); };
const noKeyId = (q: string) => (shownNo(q) === NUMBER_NOT_SHOWN ? `hidden-${fnv(q)}` : q);
const keyOf = (kind: TenderKind, id: string, day?: string) => [kind, "TENDER", safeId(id), ...(day ? [day] : [])].join(":");
const tenderRef = (t: TenderInput) => ({ recordType: "Tender", recordId: t.id, label: labelOf(t) });
const base = (t: TenderInput) => ({
  subject: { type: "TENDER" as const, id: t.id, name: labelOf(t) }, projectId: null, audience: "COMMERCIAL" as const,
  evidence: [tenderRef(t)], href: TENDER_HREF,
});

export function tenderSignals(board: TenderBoardInput | null | undefined, today: string): Signal[] {
  if (!board || board.cutOff) return [];
  const out: Signal[] = [];
  // TC-004: the assignee's name tidied too (a routing key is letters, digits, _ and - only).
  const person = (key: string | null) => (key ? clean(board.people.find((p) => p.key === key)?.name ?? "", 60) || key : null);
  for (const t of board.tenders) {
    const status = normStatus(t.status);
    if (!NOT_SUBMITTED.has(status)) continue;
    const due = t.dueDate && ISO.test(t.dueDate) ? t.dueDate : null;
    const who = person(t.assignee);
    const values = { quoteNo: shownNo(normQuoteNo(t.quoteNo)) || null, dueDate: due, status, assignee: who };
    // T1: past its due day and still not submitted.
    if (due && due < today) {
      out.push({
        ...base(t), kind: "TENDER_OVERDUE", dedupeKey: keyOf("TENDER_OVERDUE", t.id), severity: "HIGH",
        title: `Tender ${labelOf(t)} was due ${due} and is still ${STATUS_WORD[status]}${who ? ` (${who})` : " - nobody assigned"}`,
        provisional: false, confidence: "HIGH", values,
      });
      continue;
    }
    if (due) {
      const left = workingDaysUntil(today, due);
      // T2: due soon and nobody assigned (only when Estimating's routing is set up - otherwise nobody can be).
      if (board.routingConfigured && !t.assignee && left <= TENDER_RULES.dueSoonUnassignedWorkingDays) {
        out.push({
          ...base(t), kind: "TENDER_DUE_SOON_UNASSIGNED", dedupeKey: keyOf("TENDER_DUE_SOON_UNASSIGNED", t.id, due), severity: "MEDIUM",
          title: `Tender ${labelOf(t)} is due ${due} (${dueWords(today, due, left)}) and nobody is assigned`,
          provisional: false, confidence: "HIGH", values: { ...values, workingDaysLeft: left },
        });
      }
      // T3: due very soon, assigned, and estimating hasn't started.
      if (board.routingConfigured && t.assignee && NOT_STARTED.has(status) && left <= TENDER_RULES.dueSoonNotStartedWorkingDays) {
        out.push({
          ...base(t), kind: "TENDER_DUE_SOON_NOT_STARTED", dedupeKey: keyOf("TENDER_DUE_SOON_NOT_STARTED", t.id, due), severity: "MEDIUM",
          title: `Tender ${labelOf(t)} is due ${due} (${dueWords(today, due, left)}) and ${who} hasn't started estimating it`,
          provisional: false, confidence: "HIGH", values: { ...values, workingDaysLeft: left },
        });
      }
      continue;
    }
    // T5: open more than 7 days with no due date (a data gap).
    const open = t.receivedDate && ISO.test(t.receivedDate) ? daysBetween(t.receivedDate, today) : t.daysOpen;
    if (open != null && open > TENDER_RULES.noDueDateAfterDays) {
      out.push({
        ...base(t), kind: "TENDER_NO_DUE_DATE", dedupeKey: keyOf("TENDER_NO_DUE_DATE", t.id), severity: "INFO",
        title: `Tender ${labelOf(t)} has no due date (open ${open} days)`,
        provisional: true, confidence: null,
        values: { quoteNo: values.quoteNo, receivedDate: t.receivedDate, status, assignee: who, missing: "dueDate" },
      });
    }
  }
  // T4: one finding per shared quote number (withdrawn tenders and tenders with no number left out).
  const byNo = new Map<string, TenderInput[]>();
  for (const t of board.tenders) {
    const q = normQuoteNo(t.quoteNo);
    if (!q || normStatus(t.status) === "withdrawn") continue;
    byNo.set(q, [...(byNo.get(q) ?? []), t]);
  }
  for (const [q, list] of byNo) {
    if (list.length < 2) continue;
    const qNo = shownNo(q); // an amount-like number: "(number not shown)" (TC-004)
    const names = list.map((t) => clean(t.name ?? "", 80) || "(no name)");
    const shown = names.slice(0, 5).join("; ") + (names.length > 5 ? `; and ${names.length - 5} more` : "");
    out.push({
      kind: "TENDER_DUPLICATE_NUMBER", subject: { type: "TENDER", id: safeId(noKeyId(q)), name: qNo }, projectId: null, audience: "COMMERCIAL",
      dedupeKey: keyOf("TENDER_DUPLICATE_NUMBER", noKeyId(q)), severity: "MEDIUM",
      title: `Quote number ${qNo} is used by ${list.length} tenders: ${shown}`,
      provisional: false, confidence: "HIGH", evidence: list.map(tenderRef), href: TENDER_HREF,
      values: { quoteNo: qNo, tenders: list.length },
    });
  }
  out.push(...summarySignals(board.tenders, today));
  return out.map(moneyFreeSignal);
}

// ---------- T6 / T7: one summary finding each ----------

// Not decided yet - a tender that's won, lost, declined, withdrawn or not quoted is out of the review queue.
const STILL_OPEN = new Set(["received", "assigned", "estimating", "submitted"]);
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const SUMMARY_SUBJECT = { type: "COMPANY" as const, id: "tender-register", name: "Tender register" };

// The tenders a summary counts, oldest first (by its date, then the label) - every one counted, the oldest 10 listed.
type Dated = { t: TenderInput; day: string };
const oldestFirst = (a: Dated, b: Dated) => a.day.localeCompare(b.day) || labelOf(a.t).localeCompare(labelOf(b.t));
// TC-009 (Ilies approved 29 Nov 2026: "fix TC-008 and TC-009"): the oldest 10 as words in the finding's values too -
// values are refreshed on every sighting (evidence is only added on a change), so the list a director reads is always
// this run's. One "<date> - <tender>" per line, one string (the engine compares values by equality - a list would
// count as a change every run). Labels are already cleaned; any line that still looks like money shows its date only.
export const OLDEST_LINES_KEY = "oldest";
const oldestLines = (list: Dated[]) => list.slice(0, TENDER_RULES.summaryListMax)
  .map((x) => { const line = `${x.day} - ${labelOf(x.t)}`; return looksMoneyFree(line) ? line : `${x.day} - (not shown)`; }).join("\n");

export function summarySignals(tenders: TenderInput[], today: string): Signal[] {
  const out: Signal[] = [];
  // T6: open, flagged for review, and waiting more than 3 days since it came in.
  const queue: Dated[] = tenders
    .filter((t) => t.needsReview === true && STILL_OPEN.has(normStatus(t.status)) && !!t.needsReviewSince && ISO.test(t.needsReviewSince)
      && daysBetween(t.needsReviewSince, today) > TENDER_RULES.reviewQueueOverDays)
    .map((t) => ({ t, day: t.needsReviewSince! })).sort(oldestFirst);
  if (queue.length) {
    out.push({
      kind: "TENDER_REVIEW_QUEUE", subject: SUMMARY_SUBJECT, projectId: null, audience: "COMMERCIAL",
      dedupeKey: "TENDER_REVIEW_QUEUE:COMPANY:tender-register", severity: "MEDIUM",
      title: `${plural(queue.length, "tender")} waiting in the review queue (oldest since ${queue[0].day})`,
      provisional: false, confidence: "HIGH", href: TENDER_HREF,
      evidence: queue.slice(0, TENDER_RULES.summaryListMax).map((x) => tenderRef(x.t)),
      values: { tenders: queue.length, oldestSince: queue[0].day, overDays: TENDER_RULES.reviewQueueOverDays, oldest: oldestLines(queue) },
    });
  }
  // T7: still submitted, and submitted more than 60 days ago. No submittedDate = not counted.
  const waiting: Dated[] = tenders
    .filter((t) => normStatus(t.status) === "submitted" && !!t.submittedDate && ISO.test(t.submittedDate)
      && daysBetween(t.submittedDate, today) > TENDER_RULES.submittedNoOutcomeOverDays)
    .map((t) => ({ t, day: t.submittedDate! })).sort(oldestFirst);
  if (waiting.length) {
    out.push({
      kind: "TENDER_SUBMITTED_NO_OUTCOME", subject: SUMMARY_SUBJECT, projectId: null, audience: "COMMERCIAL",
      dedupeKey: "TENDER_SUBMITTED_NO_OUTCOME:COMPANY:tender-register", severity: "INFO",
      title: `${plural(waiting.length, "tender")} submitted over ${TENDER_RULES.submittedNoOutcomeOverDays} days ago with no result - chase the builders`,
      provisional: false, confidence: "HIGH", href: TENDER_HREF,
      evidence: waiting.slice(0, TENDER_RULES.summaryListMax).map((x) => tenderRef(x.t)),
      values: { tenders: waiting.length, oldestSubmitted: waiting[0].day, overDays: TENDER_RULES.submittedNoOutcomeOverDays, oldest: oldestLines(waiting) },
    });
  }
  return out;
}

// The tender checks not run this time: all five when the board didn't answer properly or the list was cut off; T2 / T3
// when Estimating's routing isn't set up. Their findings are then left exactly as they are.
export function tenderNotChecked(board: TenderBoardInput | null | undefined): TenderKind[] {
  if (board === undefined) return []; // not passed (an older caller): nothing to leave alone
  if (board === null || board.cutOff) return [...TENDER_KINDS];
  return board.routingConfigured ? [] : ["TENDER_DUE_SOON_UNASSIGNED", "TENDER_DUE_SOON_NOT_STARTED"];
}
