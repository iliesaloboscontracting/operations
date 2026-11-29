// Stored findings as the Directors page shows them (Phase 2 step 3, 24 Oct
// 2026). No server imports - the page and the overview loader both use it.
import type { Priority } from "../insights/kpis";

// The KPI-dictionary entry each rule's "?" opens.
const KPI_OF: { prefix: string; kpi: string }[] = [
  { prefix: "COST_VS_CONTRACT", kpi: "F3" },
  { prefix: "LABOUR_HOURS_VS_BUDGET", kpi: "O7" },
  { prefix: "HIRE_OVERDUE", kpi: "PL3" },
  { prefix: "HIRE_", kpi: "F6" },
  { prefix: "START_NOT_READY", kpi: "O3" },
  { prefix: "NO_SUPERVISOR", kpi: "P4" },
  { prefix: "LONE_WORKER", kpi: "P4" },
  { prefix: "DAY_NO_LEAD", kpi: "P4" },
  { prefix: "NIGHT_NO_LEAD", kpi: "P4" },
  { prefix: "CREW_SHORT", kpi: "P3" },
  { prefix: "DAYS_NOT_CLOSED", kpi: "O5" },
  { prefix: "DATA_PLANT_NOT_BOOKED", kpi: "PL1" },
  // The tender checks (28 Nov 2026): the pipeline and tenders entry
  { prefix: "TENDER_OVERDUE", kpi: "C1" },
  { prefix: "TENDER_DUE_SOON_", kpi: "C1" },
  { prefix: "TENDER_DUPLICATE_NUMBER", kpi: "C1" },
  { prefix: "TENDER_NO_DUE_DATE", kpi: "C1" },
  { prefix: "TENDER_REVIEW_QUEUE", kpi: "C1" },
  { prefix: "TENDER_SUBMITTED_NO_OUTCOME", kpi: "C1" },
];
export const kpiOfRule = (rule: string) => KPI_OF.find((k) => rule.startsWith(k.prefix))?.kpi ?? "DQ";

// How each rule reads as a group heading when its INFO findings are bundled.
export const RULE_LABEL: Record<string, string> = {
  DATA_UNCOSTED: "jobs with allocations that can't be costed",
  DATA_NO_CONTRACT_VALUE: "active jobs with no contract value",
  HIRE_NO_FINISH: "hired items with no expected finish date",
  DATE_NO_START: "projects with no start date",
  DATE_TBC_REVIEW_DUE: "projects whose TBC completion is due for review",
  DATE_JOBS_NO_TIMES: "projects with upcoming jobs missing times",
  DATA_PLANT_NOT_BOOKED: "data gap: owned plant isn't being booked on the board",
  TIP_DOCKET_UNINVOICED: "tip dockets on no tip invoice after 35 days",
  TIP_INVOICE_NO_DOCKET: "tip invoices with no docket from site",
  XERO_UNMATCHED: "Xero upload: sales invoices not tied to a job",
  TENDER_NO_DUE_DATE: "open tenders with no due date",
  TENDER_SUBMITTED_NO_OUTCOME: "tender register: submitted over 60 days ago with no result",
};

export type FindingDTO = {
  id: string; ruleCode: string; kpi: string; severity: Priority; audience: string; status: string; title: string;
  href: string | null; subjectName: string; projectId: string | null; provisional: boolean;
  firstSeenAt: string; lastSeenAt: string; signalClearedAt: string | null; ownerName: string | null;
  lesson?: { id: string; title: string; lesson: string }; // phase 5a: a published lesson from last time (same rule and subject) - only when there is one
  // TC-001 B: a both-screens finding someone closed (Done / Snoozed / false alarm) while its rule still finds it - kept
  // on the Directors overview with these words, so it never leaves the directors' view quietly while still true.
  stillShowing?: string;
};

// TC-001 B (Ilies approved, 28 Nov 2026: "approve all"): the Directors overview also lists a both-screens finding
// (the tender checks) that was dismissed, snoozed or marked done while its rule still fires. "Still fires" = the
// engine hasn't marked the signal cleared since (it does that for RESOLVED and DISMISSED findings too), and no open
// finding has taken its place. Once the rule stops firing it drops off as normal.
export type ClosedStillTrue = {
  ruleCode: string; dedupeKey: string; status: string; signalClearedAt: Date | null; resolvedWhileFiring: boolean;
  resolvedBy: string | null; dismissedBy: string | null; dismissKind: string | null; suppressUntil: string | null;
};
const STILL: Record<string, string> = {
  TENDER_OVERDUE: "still overdue", TENDER_DUE_SOON_UNASSIGNED: "still due soon with nobody assigned",
  TENDER_DUE_SOON_NOT_STARTED: "still due soon and not started", TENDER_DUPLICATE_NUMBER: "the number is still shared",
  TENDER_NO_DUE_DATE: "still no due date",
  TENDER_REVIEW_QUEUE: "tenders still waiting in the review queue", TENDER_SUBMITTED_NO_OUTCOME: "still no result from the builders",
};
export function stillShowingNote(f: ClosedStillTrue, openKeys: ReadonlySet<string>): string | null {
  if (f.signalClearedAt || openKeys.has(f.dedupeKey)) return null;
  const still = STILL[f.ruleCode] ?? "the rule still finds it";
  const who = (n: string | null) => (n ? ` by ${n}` : "");
  if (f.status === "RESOLVED" && f.resolvedWhileFiring) return `Done${who(f.resolvedBy)} - ${still}`;
  if (f.status === "DISMISSED" && f.dismissKind === "ACCEPTED_RISK") return `Snoozed${who(f.dismissedBy)}${f.suppressUntil ? ` until ${f.suppressUntil}` : ""} - ${still}`;
  if (f.status === "DISMISSED") return `Marked a false alarm${who(f.dismissedBy)} - ${still}`;
  return null;
}

const RANK: Record<string, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, INFO: 3 };

export function toFindingDTO(f: {
  id: string; ruleCode: string; severity: string; audience: string; status: string; title: string; href: string | null; subjectName: string;
  projectId: string | null; provisional: boolean; firstSeenAt: Date; lastSeenAt: Date; signalClearedAt: Date | null; ownerName: string | null;
}): FindingDTO {
  return {
    id: f.id, ruleCode: f.ruleCode, kpi: kpiOfRule(f.ruleCode), severity: f.severity as Priority, audience: f.audience, status: f.status,
    title: f.title, href: f.href, subjectName: f.subjectName, projectId: f.projectId, provisional: f.provisional,
    firstSeenAt: f.firstSeenAt.toISOString(), lastSeenAt: f.lastSeenAt.toISOString(),
    signalClearedAt: f.signalClearedAt?.toISOString() ?? null, ownerName: f.ownerName,
  };
}

// Worst first; within a severity, still-firing before "signal cleared",
// then the longest-standing first.
export function sortFindings(list: FindingDTO[]): FindingDTO[] {
  return [...list].sort((a, b) =>
    RANK[a.severity] - RANK[b.severity]
    || Number(!!a.signalClearedAt) - Number(!!b.signalClearedAt)
    || a.firstSeenAt.localeCompare(b.firstSeenAt)
    || a.title.localeCompare(b.title));
}

// CRITICAL / HIGH / MEDIUM one by one; INFO bundled per rule.
export function groupForDisplay(list: FindingDTO[]) {
  const sorted = sortFindings(list);
  const singles = sorted.filter((f) => f.severity !== "INFO");
  const groups = new Map<string, FindingDTO[]>();
  for (const f of sorted.filter((x) => x.severity === "INFO")) groups.set(f.ruleCode, [...(groups.get(f.ruleCode) ?? []), f]);
  return {
    singles,
    infoGroups: [...groups.entries()].map(([rule, items]) => ({ rule, kpi: kpiOfRule(rule), label: RULE_LABEL[rule] ?? rule.toLowerCase().replace(/_/g, " "), items }))
      .sort((a, b) => b.items.length - a.items.length),
  };
}
