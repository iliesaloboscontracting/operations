// Findings signals (Director Insights Phase 2, step 1 - 24 Oct 2026). Today's
// computed checks - Tracking's health and data gaps, hire per item, date
// exceptions, starts not ready, no supervisor, days not closed, crew short
// and the plant data gap - as one typed list. Each signal names its subject
// and carries a stable dedupeKey, so the findings store (step 2) can keep one
// open finding per problem: same problem next run -> same key. Plain
// functions over data already fetched (lib/findings/load.ts), no storage, no
// server imports. Design: director-insights-plan/PHASE2-FINDINGS-DESIGN.md §2.
import type { HireItemCostDTO, JobHealth, StartAlertDTO } from "../types";
import type { DateException, DateExceptionCode } from "../dateExceptions";
import type { Confidence, Priority } from "../insights/kpis";
import { addDays, daysBetween, parseISO } from "../dates";
import { assertNoMoney } from "../moneyGuard";
import { THRESHOLDS } from "../insights/dictionary";
import type { FinishedCheck, UncostedInput } from "./lciRules";
import type { TenderKind } from "./config";
import { tenderNotChecked, tenderSignals, type TenderBoardInput } from "./tenderRules";

// Thresholds Tracking itself uses (exported from lib/trackingData.ts, which
// is server-only) - passed in, so these functions stay pure and testable.
export type TrackingRules = {
  watchAt: number; actAt: number; recentDays: number; noContractMinSpend: number; hireUninvoicedDays: number;
};

export type SignalKind =
  | "COST_VS_CONTRACT" | "DATA_NO_CONTRACT_VALUE" | "DATA_UNCOSTED"
  | "HIRE_UNINVOICED" | "HIRE_IDLE" | "HIRE_NO_FINISH" | "HIRE_OVERDUE"
  | DateExceptionCode
  | "START_NOT_READY" | "NO_SUPERVISOR" | "LONE_WORKER" | "DAY_NO_LEAD" | "NIGHT_NO_LEAD" | "DAYS_NOT_CLOSED" | "CREW_SHORT" | "DATA_PLANT_NOT_BOOKED"
  | "TENDER_WON_NO_PROJECT" | "XERO_UNMATCHED" | "XERO_REAUTH" | "LABOUR_HOURS_VS_BUDGET"
  | "TIP_DOCKET_UNINVOICED" | "TIP_INVOICE_NO_DOCKET"
  | "PROJECT_FINISHED_CHECK" // an ACTIVE project with nothing booked for 5+ working days (30 Nov 2026)
  | TenderKind; // the tender register checks (28 Nov 2026, lib/findings/tenderRules.ts)

// Who may see it (design §1): OPERATIONAL = Viewer+, never a dollar figure;
// COMMERCIAL = Manager+ (the money Tracking already shows Managers);
// DIRECTOR = directors and the owner (won tenders, G5).
export type Audience = "OPERATIONAL" | "COMMERCIAL" | "DIRECTOR";
export type SubjectType = "PROJECT" | "RESOURCE" | "JOB" | "COMPANY" | "TENDER";
export type EvidenceRef = { recordType: string; recordId: string; label: string };
export type SignalValue = number | string | boolean | null;

export type Signal = {
  kind: SignalKind;
  subject: { type: SubjectType; id: string; name: string };
  projectId: string | null;
  dedupeKey: string;
  severity: Priority;
  audience: Audience;
  title: string;
  provisional: boolean; // something it needs is missing - says what in values.missing
  confidence: Confidence | null;
  evidence: EvidenceRef[];
  values: Record<string, SignalValue>;
  href: string | null;
};

// kind:subjectType:subjectId[:qualifier] - ids only, so a rename never
// changes the key; the qualifier is for problems tied to a date.
export const dedupeKeyOf = (kind: SignalKind, type: SubjectType, id: string, qualifier?: string) =>
  [kind, type, id, ...(qualifier ? [qualifier] : [])].join(":");

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const projectRef = (id: string, name: string): EvidenceRef => ({ recordType: "Project", recordId: id, label: name });

// ---------- inputs (shapes the loader already has) ----------

export type TrackingProject = {
  id: string; name: string; status: string; health: JobHealth; healthReason: string;
  contractValue: number | null; totalCost: number; forecastCost: number; stillToCome: number;
  lockedCost: number; estimatedTotal: number; invoicedTotal: number;
  uncostedCount: number; lastDate: string | null;
  hireItems: Pick<HireItemCostDTO, "id" | "name" | "supplier" | "status" | "offHireDate" | "dayRate" | "daysToDate" | "daysInvoiced" | "costToDate">[];
};
export type IdleHireItem = { id: string; name: string; agency: string | null; overdue: boolean; idleDays: number; idleCost: number | null; onHireDays: number; workedDays: number };
export type OverdueHireItem = { id: string; name: string; supplier: string | null; project: string | null; projectId: string | null; offHireDate: string | null };
export type ProjectDateExceptions = { projectId: string; projectName: string; exceptions: DateException[] };
export type SupervisorGap = { jobId: string | null; projectId: string | null; name: string; date: string; daysAway: number };
export type CrewDay = { date: string; own: number; hire: number; short: number };
export type PlantUse = { fleetPct: number | null; confidence: Confidence; allocatedDays: number; machines: number; workingDays: number; from: string; to: string };

// Tracking's "live" rule for the attention list: active, or costed in the last 30 days.
const isLive = (p: TrackingProject, today: string, rules: TrackingRules) =>
  p.status === "ACTIVE" || (p.lastDate != null && p.lastDate >= addDays(today, -rules.recentDays));

// ---------- Tracking: cost vs contract value, data gaps ----------

export function costSignals(projects: TrackingProject[], today: string, rules: TrackingRules): Signal[] {
  const out: Signal[] = [];
  for (const p of projects) {
    if (!isLive(p, today, rules)) continue;
    const subject = { type: "PROJECT" as const, id: p.id, name: p.name };
    const base = { subject, projectId: p.id, evidence: [projectRef(p.id, p.name)], href: `/tracking/${p.id}` };
    if (p.health === "ACT" || p.health === "WATCH") {
      const pct = p.contractValue ? p.forecastCost / p.contractValue : null;
      out.push({
        ...base, kind: "COST_VS_CONTRACT", dedupeKey: dedupeKeyOf("COST_VS_CONTRACT", "PROJECT", p.id),
        severity: p.health === "ACT" ? "CRITICAL" : "MEDIUM", audience: "COMMERCIAL",
        title: `${p.name}: ${p.healthReason.toLowerCase()} (${p.health === "ACT" ? "Act" : "Watch"})`,
        provisional: false, confidence: null,
        values: { health: p.health, forecast: p.forecastCost, contractValue: p.contractValue, pctOfContract: pct, spent: p.totalCost, stillToCome: p.stillToCome, locked: p.lockedCost, estimated: p.estimatedTotal, invoiced: p.invoicedTotal, watchAt: rules.watchAt, actAt: rules.actAt },
      });
    }
    if (p.health === "CANT_ASSESS" && p.totalCost >= rules.noContractMinSpend) {
      out.push({
        ...base, kind: "DATA_NO_CONTRACT_VALUE", dedupeKey: dedupeKeyOf("DATA_NO_CONTRACT_VALUE", "PROJECT", p.id),
        severity: "INFO", audience: "COMMERCIAL",
        title: `${p.name} has no contract value, so it can't be checked`,
        provisional: true, confidence: null,
        values: { spent: p.totalCost, missing: "contractValue" },
      });
    }
    // DATA_UNCOSTED is grouped by cause since LCI Stage 1 (uncostedSignals below) - not one per project.
  }
  return out;
}

// LCI Stage 1 (25 Nov 2026): allocations that can't be costed, grouped by cause
// - one finding per resource with no rate (fixed once, on its register), and
// one per project for allocations with no hours (job times missing). Only the
// last 30 days, or days not yet closed (lib/findings/lciRules.ts).
const REGISTER_OF: Record<string, string> = { PERSONNEL: "/labour", EQUIPMENT: "/plant", ATTACHMENT: "/plant", VEHICLE: "/vehicles", HIRE: "/hire" };
export function uncostedSignals(u: UncostedInput | null | undefined): Signal[] {
  if (!u) return [];
  return [
    ...u.rates.map((r): Signal => ({
      kind: "DATA_UNCOSTED", subject: { type: "RESOURCE", id: r.resourceId, name: r.resourceName }, projectId: null,
      dedupeKey: dedupeKeyOf("DATA_UNCOSTED", "RESOURCE", r.resourceId), severity: "INFO", audience: "COMMERCIAL",
      title: `${r.resourceName} has no rate, so ${plural(r.count, "allocation")} on ${r.projects.slice(0, 3).join(", ")}${r.projects.length > 3 ? ` and ${r.projects.length - 3} more` : ""} can't be costed`,
      provisional: true, confidence: null,
      evidence: [{ recordType: "Resource", recordId: r.resourceId, label: r.resourceName }],
      href: REGISTER_OF[r.resourceType] ?? "/tracking",
      values: { uncosted: r.count, jobs: r.projects.length, lastDate: r.lastDate, missing: "rate" },
    })),
    ...u.hours.map((h): Signal => ({
      kind: "DATA_UNCOSTED", subject: { type: "PROJECT", id: h.projectId, name: h.projectName }, projectId: h.projectId,
      dedupeKey: dedupeKeyOf("DATA_UNCOSTED", "PROJECT", h.projectId, "HOURS"), severity: "INFO", audience: "COMMERCIAL",
      title: `${h.projectName}: ${plural(h.count, "allocation")} can't be costed - the job has no start or finish time`,
      provisional: true, confidence: null,
      evidence: [projectRef(h.projectId, h.projectName)], href: `/command?date=${h.lastDate}`,
      values: { uncosted: h.count, lastDate: h.lastDate, missing: "hours" },
    })),
  ];
}

// ---------- hire, per item ----------

export function hireSignals(projects: TrackingProject[], idle: IdleHireItem[], overdue: OverdueHireItem[], today: string, rules: TrackingRules): Signal[] {
  const out: Signal[] = [];
  for (const p of projects) {
    if (!isLive(p, today, rules)) continue;
    for (const h of p.hireItems) {
      if (h.status === "RETURNED") continue;
      const subject = { type: "RESOURCE" as const, id: h.id, name: h.name };
      const evidence = [{ recordType: "Resource", recordId: h.id, label: h.name }, projectRef(p.id, p.name)];
      const who = h.supplier && !h.name.toLowerCase().includes(h.supplier.toLowerCase()) ? ` (${h.supplier})` : "";
      const open = h.daysToDate - h.daysInvoiced;
      // Same rule as Tracking's attention line (an estimate to chase).
      if (open >= rules.hireUninvoicedDays && h.costToDate) {
        out.push({
          kind: "HIRE_UNINVOICED", subject, projectId: p.id, dedupeKey: dedupeKeyOf("HIRE_UNINVOICED", "RESOURCE", h.id),
          severity: "MEDIUM", audience: "COMMERCIAL",
          title: `${h.name}${who} on ${p.name}: ${open} working days on hire with no invoice yet`,
          provisional: false, confidence: "MEDIUM", evidence, href: `/tracking/${p.id}`,
          values: { workingDaysUninvoiced: open, daysOnHire: h.daysToDate, daysInvoiced: h.daysInvoiced, estimateToDate: h.costToDate, dayRate: h.dayRate },
        });
      }
      // No expected finish: what's still to come on it can't be known.
      if (!h.offHireDate || !ISO.test(h.offHireDate)) {
        out.push({
          kind: "HIRE_NO_FINISH", subject, projectId: p.id, dedupeKey: dedupeKeyOf("HIRE_NO_FINISH", "RESOURCE", h.id),
          severity: "INFO", audience: "OPERATIONAL",
          title: `${h.name}${who} on ${p.name} has no expected finish date`,
          provisional: true, confidence: null, evidence, href: "/hire",
          values: { missing: "offHireDate", rateMissing: h.dayRate == null },
        });
      }
    }
  }
  // Hired items not on any job (Tracking's idle hire - not charged to a site).
  for (const h of idle) {
    out.push({
      kind: "HIRE_IDLE", subject: { type: "RESOURCE", id: h.id, name: h.name }, projectId: null,
      dedupeKey: dedupeKeyOf("HIRE_IDLE", "RESOURCE", h.id), severity: "MEDIUM", audience: "COMMERCIAL",
      title: `${h.name}${h.agency ? ` (${h.agency})` : ""}: on hire ${plural(h.idleDays, "day")} without being on a job${h.overdue ? ", past its finish date" : ""}`,
      provisional: h.idleCost == null, confidence: "MEDIUM",
      evidence: [{ recordType: "Resource", recordId: h.id, label: h.name }], href: "/hire",
      values: { idleDays: h.idleDays, onHireDays: h.onHireDays, workedDays: h.workedDays, idleCost: h.idleCost, overdue: h.overdue, ...(h.idleCost == null ? { missing: "rate" } : {}) },
    });
  }
  // Still out past the expected finish (the Hire page's off-hire alert).
  for (const h of overdue) {
    out.push({
      kind: "HIRE_OVERDUE", subject: { type: "RESOURCE", id: h.id, name: h.name }, projectId: h.projectId,
      dedupeKey: dedupeKeyOf("HIRE_OVERDUE", "RESOURCE", h.id), severity: "HIGH", audience: "OPERATIONAL",
      title: `${h.name}${h.supplier ? ` (${h.supplier})` : ""}${h.project ? ` on ${h.project}` : ""} is still out past its off-hire date${h.offHireDate ? ` (${h.offHireDate})` : ""}`,
      provisional: false, confidence: "HIGH",
      evidence: [{ recordType: "Resource", recordId: h.id, label: h.name }, ...(h.projectId && h.project ? [projectRef(h.projectId, h.project)] : [])],
      href: "/hire", values: { offHireDate: h.offHireDate },
    });
  }
  return out;
}

// ---------- project dates ----------

// Disagreements with the board are worth a look; missing information is a gap.
const DATE_SEVERITY: Record<DateExceptionCode, Priority> = {
  DATE_INACTIVE_HAS_JOBS: "MEDIUM", DATE_COMPLETED_HAS_JOBS: "MEDIUM", DATE_START_MISMATCH: "MEDIUM",
  DATE_JOBS_AFTER_COMPLETION: "MEDIUM", DATE_COMPLETION_PASSED: "MEDIUM",
  DATE_NO_START: "INFO", DATE_TBC_REVIEW_DUE: "INFO", DATE_JOBS_NO_TIMES: "INFO",
};

export function dateSignals(rows: ProjectDateExceptions[]): Signal[] {
  return rows.flatMap((r) => r.exceptions.map((e): Signal => ({
    kind: e.code, subject: { type: "PROJECT", id: r.projectId, name: r.projectName }, projectId: r.projectId,
    dedupeKey: dedupeKeyOf(e.code, "PROJECT", r.projectId), severity: DATE_SEVERITY[e.code], audience: "OPERATIONAL",
    title: `${r.projectName}: ${e.text}`,
    provisional: e.code === "DATE_NO_START", confidence: null,
    evidence: [projectRef(r.projectId, r.projectName)], href: `/projects/${r.projectId}`,
    values: { code: e.code, ...(e.code === "DATE_NO_START" ? { missing: "startDate" } : {}) },
  })));
}

// "Finished?" (Ilies, 30 Nov 2026: "Board auto + Outlook proposals"; lib/findings/lciRules.ts finishedChecks): an
// ACTIVE project with nothing booked for 5+ working days. MEDIUM - on the Operations card's to-do lines, never a push.
// Keyed by the project only (no date - its last day is always in the past, so a dated key would lapse at once); it
// closes the normal way once the project is Completed / Inactive or booked again. Nothing here changes the project.
// "Fri 27 Nov" - spelt out here, not from the runtime's locale data, so the title never changes with the Node build.
const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayWords = (iso: string) => {
  const d = parseISO(iso);
  return `${WEEKDAY[d.getDay()]} ${d.getDate()} ${MONTH[d.getMonth()]}`;
};
export function finishedCheckSignals(rows: FinishedCheck[] | null | undefined): Signal[] {
  return (rows ?? []).map((r) => ({
    kind: "PROJECT_FINISHED_CHECK", subject: { type: "PROJECT", id: r.projectId, name: r.projectName }, projectId: r.projectId,
    dedupeKey: dedupeKeyOf("PROJECT_FINISHED_CHECK", "PROJECT", r.projectId), severity: "MEDIUM", audience: "OPERATIONAL",
    title: `${r.projectName} - nothing booked since ${dayWords(r.lastStaffedDate)}. Finished? Mark it Completed, or Inactive if it's coming back.`,
    provisional: false, confidence: "HIGH",
    evidence: [projectRef(r.projectId, r.projectName)], href: `/projects/${r.projectId}`,
    values: { lastStaffedDate: r.lastStaffedDate, workingDaysIdle: r.workingDaysIdle },
  } satisfies Signal));
}

// ---------- readiness and people ----------

// A restart (LCI Stage 1): the first booked day after a gap on an inactive
// project, checked like a start - same key shape, so a moved restart is a new problem.
export function startSignals(starts: (StartAlertDTO & { restart?: boolean })[]): Signal[] {
  return starts.map((s) => ({
    kind: "START_NOT_READY", subject: { type: "PROJECT", id: s.projectId, name: s.name }, projectId: s.projectId,
    // The start date is part of the key: a moved start is a new problem.
    dedupeKey: dedupeKeyOf("START_NOT_READY", "PROJECT", s.projectId, s.startDate),
    severity: s.level === "critical" ? "CRITICAL" : "HIGH", audience: "OPERATIONAL",
    title: `${s.name} ${s.restart ? "restarts" : "starts"} ${s.startDate}: ${s.issues.join(", ").toLowerCase()}`,
    provisional: false, confidence: "HIGH",
    evidence: [projectRef(s.projectId, s.name)], href: `/command?date=${s.startDate}`,
    values: { startDate: s.startDate, daysAway: s.daysAway, crew: s.crew, plant: s.plant, noJobYet: s.noJobYet, ...(s.restart ? { restart: true } : {}) },
  }));
}

// NO_SUPERVISOR (LCI Stage 1): one per project-day, a crew of 2+ (lib/findings/lciRules.ts supervisorGapsLci).
// LS-005 (Ilies, 25 Nov 2026: "Show both on the card") and LS-009: LONE_WORKER (one person alone on site or on a
// shift, lead or not), DAY_NO_LEAD / NIGHT_NO_LEAD (a shift's crew of 2+ with no lead on it, the lead on the other
// shift) - all MEDIUM always, so on the card but never a phone push. All keyed KIND:PROJECT:<id>:<date> so they
// close as LAPSED once the day passes.
type GapIn = SupervisorGap & { kind?: "NO_SUPERVISOR" | "LONE_WORKER" | "DAY_NO_LEAD" | "NIGHT_NO_LEAD"; crew?: number; shift?: "DAY" | "NIGHT" | "BOTH" | null; split?: boolean };
export function supervisorSignals(gaps: GapIn[]): Signal[] {
  return gaps.map((g) => {
    const kind = g.kind ?? "NO_SUPERVISOR";
    // A project's day; a one-off job (no project) by its own id.
    const subject = g.projectId
      ? { type: "PROJECT" as const, id: g.projectId, name: g.name }
      : { type: "JOB" as const, id: g.jobId ?? `${g.name}|${g.date}`, name: g.name };
    const onShift = g.shift === "BOTH" ? " on each shift" : g.shift === "NIGHT" ? " on the night shift" : g.shift === "DAY" && g.split ? " on the day shift" : "";
    const title = kind === "LONE_WORKER"
      ? `${g.name} ${g.date}: one person alone on site${onShift}`
      : kind === "NIGHT_NO_LEAD"
        ? `${g.name} ${g.date}: night shift crew of ${g.crew} with no supervisor or lead (the day shift has one)`
        : kind === "DAY_NO_LEAD"
          ? `${g.name} ${g.date}: day shift crew of ${g.crew} with no supervisor or lead (the night shift has one)`
          : `${g.name} on ${g.date}: crew booked but no supervisor or lead`;
    return {
      kind, subject, projectId: g.projectId,
      dedupeKey: dedupeKeyOf(kind, subject.type, subject.id, g.projectId ? g.date : undefined),
      severity: kind === "NO_SUPERVISOR" && g.daysAway <= 2 ? "CRITICAL" : "MEDIUM", audience: "OPERATIONAL",
      title, provisional: false, confidence: "HIGH",
      evidence: [g.projectId ? projectRef(g.projectId, g.name) : { recordType: "Job", recordId: g.jobId ?? "", label: g.name }],
      href: `/command?date=${g.date}`,
      values: { date: g.date, daysAway: g.daysAway, ...(g.crew != null ? { crew: g.crew } : {}), ...(g.shift ? { shift: g.shift } : {}) },
    } satisfies Signal;
  });
}

export function crewSignals(shortDays: CrewDay[], available: number): Signal[] {
  return shortDays.map((d) => ({
    kind: "CREW_SHORT", subject: { type: "COMPANY", id: "crew", name: "Crew" }, projectId: null,
    dedupeKey: dedupeKeyOf("CREW_SHORT", "COMPANY", "crew", d.date), severity: "MEDIUM", audience: "OPERATIONAL",
    title: `${d.date}: ${d.own} own crew booked, ${available} available (${d.short} short)`,
    provisional: false, confidence: "MEDIUM", evidence: [], href: `/command?date=${d.date}`,
    values: { date: d.date, booked: d.own, available, short: d.short, labourHireBooked: d.hire },
  }));
}

// ---------- company-wide ----------

export function daysNotClosedSignal(days: string[]): Signal[] {
  const n = days.length;
  if (n <= THRESHOLDS.daysNotClosedWarn) return [];
  return [{
    kind: "DAYS_NOT_CLOSED", subject: { type: "COMPANY", id: "days", name: "Day Review" }, projectId: null,
    dedupeKey: dedupeKeyOf("DAYS_NOT_CLOSED", "COMPANY", "days"),
    severity: n > THRESHOLDS.daysNotClosedCritical ? "HIGH" : "MEDIUM", audience: "COMMERCIAL",
    title: `${plural(n, "past day")} not closed in Day Review, so their costs can still move`,
    provisional: false, confidence: "HIGH", evidence: [], href: "/day-review",
    values: { days: n, oldest: days[0] ?? null, newest: days[n - 1] ?? null, warnAbove: THRESHOLDS.daysNotClosedWarn, highAbove: THRESHOLDS.daysNotClosedCritical, draftThreshold: true },
  }];
}

export function plantSignal(p: PlantUse): Signal[] {
  if (p.confidence !== "LOW") return [];
  return [{
    kind: "DATA_PLANT_NOT_BOOKED", subject: { type: "COMPANY", id: "plant", name: "Owned plant" }, projectId: null,
    dedupeKey: dedupeKeyOf("DATA_PLANT_NOT_BOOKED", "COMPANY", "plant"), severity: "INFO", audience: "OPERATIONAL",
    title: `Owned plant was on the board for ${plural(p.allocatedDays, "machine-day")} in 4 weeks - plant on site probably isn't being booked`,
    provisional: true, confidence: "LOW", evidence: [], href: "/plant",
    values: { allocatedDays: p.allocatedDays, machines: p.machines, workingDays: p.workingDays, fleetPct: p.fleetPct, from: p.from, to: p.to, missing: "plant bookings on the board" },
  }];
}

// ---------- won tenders (G5) ----------

// A won tender (from Estimating's won-tenders.v1, imported ones already left
// out) that matches no Operations project after a few days. Directors only -
// it carries the awarded value. Matching: lib/insights/pipeline.ts matchWon.
export type WonTenderInput = {
  tender_id: string; quoteNo: string; jobNo: string | null; name: string; builder_awarded: string;
  won_date: string | null; awarded_value_ex_gst: number | null; project: { id: string; name: string } | null;
};

export function wonNoProjectSignals(rows: WonTenderInput[], today: string): Signal[] {
  const grace = THRESHOLDS.wonNoProjectDays;
  return rows
    .filter((r) => !r.project && (r.won_date == null || daysBetween(r.won_date, today) >= grace))
    .map((r) => {
      const days = r.won_date ? daysBetween(r.won_date, today) : null;
      const label = `${r.quoteNo}${r.name ? ` ${r.name}` : ""}`;
      return {
        kind: "TENDER_WON_NO_PROJECT", subject: { type: "TENDER", id: r.tender_id, name: label }, projectId: null,
        dedupeKey: dedupeKeyOf("TENDER_WON_NO_PROJECT", "TENDER", r.tender_id), severity: "MEDIUM", audience: "DIRECTOR",
        title: `Won tender ${label} has no Operations project${days != null ? ` (won ${plural(days, "day")} ago)` : ""}`,
        provisional: r.won_date == null || !r.jobNo,
        confidence: r.jobNo ? "MEDIUM" : "LOW",
        evidence: [{ recordType: "Tender", recordId: r.tender_id, label }],
        href: "/directors/pipeline",
        values: {
          quoteNo: r.quoteNo, jobNo: r.jobNo, wonDate: r.won_date, daysSinceWon: days, builder: r.builder_awarded || null,
          awardedValue: r.awarded_value_ex_gst, graceDays: grace, draftThreshold: true,
          missing: [r.jobNo ? "" : "job number in Estimating", r.won_date ? "" : "won date"].filter(Boolean).join(", ") || null,
        },
      } satisfies Signal;
    });
}

// ---------- Xero uploads (G2) ----------

// Sales invoices in the current Xero upload not tied to a job yet - so
// revenue per job is understated. One company-wide finding, INFO (closes
// itself once they're sorted), directors only; "Ask accounts" goes through
// the query flow. Nothing when no invoice export has been uploaded.
export type XeroUnmatchedInput = { asAt: string | null; reviewCount: number; reviewValue: number };

export function xeroUnmatchedSignal(x: XeroUnmatchedInput | null): Signal[] {
  if (!x || x.reviewCount === 0) return [];
  return [{
    kind: "XERO_UNMATCHED", subject: { type: "COMPANY", id: "xero", name: "Xero sales invoices" }, projectId: null,
    dedupeKey: dedupeKeyOf("XERO_UNMATCHED", "COMPANY", "xero"), severity: "INFO", audience: "DIRECTOR",
    title: `${plural(x.reviewCount, "sales invoice")} in the Xero upload ${x.reviewCount === 1 ? "isn't" : "aren't"} tied to a job yet`,
    provisional: false, confidence: "LOW", evidence: [], href: "/directors/accounts",
    values: { invoices: x.reviewCount, valueExGst: x.reviewValue, asAt: x.asAt },
  }];
}

// The live Xero connection (G3) needs Ilies to connect it again (Xero ended
// it, or it went unused too long). CRITICAL - his phone - because directors'
// revenue and cash figures stop updating until he does. Directors only.
export type XeroConnectionInput = { status: string; tenantName: string; lastError: string | null; lastSyncAt: string | null };

export function xeroReauthSignal(c: XeroConnectionInput | null): Signal[] {
  if (!c || c.status !== "NEEDS_REAUTH") return [];
  return [{
    kind: "XERO_REAUTH", subject: { type: "COMPANY", id: "xero-connection", name: "Xero connection" }, projectId: null,
    dedupeKey: dedupeKeyOf("XERO_REAUTH", "COMPANY", "xero-connection"), severity: "CRITICAL", audience: "DIRECTOR",
    title: `Xero needs connecting again (${c.tenantName}) - revenue and cash figures have stopped updating`,
    provisional: false, confidence: "HIGH", evidence: [], href: "/directors/accounts",
    values: { tenant: c.tenantName, lastSyncAt: c.lastSyncAt, reason: c.lastError },
  }];
}

// ---------- labour hours vs budget (Task K, daily site log) ----------

// A job's logged labour hours on an activity code running well ahead of its
// weekly % complete against the approved budget - the "Act" band of the
// daily log's hours-vs-budget table (lib/dailyLog/checks.ts). Ilies (25 Oct
// 2026): Act also goes on the Directors box. Hours only, no dollars; dormant
// until a job has an approved budget.v1 and enough logs.
export type LabourVsBudgetInput = {
  projectId: string; projectName: string; budgetRef: string;
  rows: { code: string; name: string; budgetHours: number; loggedHours: number; usedPct: number | null; pctComplete: number | null; gapPoints: number | null; status: string }[];
};

export function labourVsBudgetSignals(rows: LabourVsBudgetInput[]): Signal[] {
  return rows.flatMap((p) => p.rows.filter((r) => r.status === "ACT").map((r) => ({
    kind: "LABOUR_HOURS_VS_BUDGET", subject: { type: "PROJECT", id: p.projectId, name: p.projectName }, projectId: p.projectId,
    dedupeKey: dedupeKeyOf("LABOUR_HOURS_VS_BUDGET", "PROJECT", p.projectId, r.code), severity: "HIGH", audience: "COMMERCIAL",
    title: `${p.projectName}: ${r.code} ${r.name} has used ${r.usedPct}% of its budgeted labour hours at ${r.pctComplete}% complete`,
    provisional: false, confidence: "MEDIUM", evidence: [projectRef(p.projectId, p.projectName)], href: `/tracking/${p.projectId}`,
    values: { code: r.code, budgetHours: r.budgetHours, loggedHours: r.loggedHours, usedPct: r.usedPct, pctComplete: r.pctComplete, gapPoints: r.gapPoints, budgetRef: p.budgetRef, draftThreshold: true },
  } satisfies Signal)));
}

// ---------- tip dockets vs tip invoices (Receipts R3) ----------

// Both ways (design §Costs): a tip docket sent from site still on no invoice 35 days after its date
// (the invoice may be lost or billed to the wrong job), and a tip invoice with no docket from site
// (a load nobody photographed, or the wrong job). Operations side - never on the Directors screen.
export type TipMismatchInput = {
  uninvoiced: { id: string; projectId: string; projectName: string; day: string; docketNo: string | null; tipSite: string | null; tonnes: number | null }[];
  invoicesWithoutDockets: { id: string; projectId: string; projectName: string; vendor: string; invoiceNo: string | null; weekEnding: string; amountExGst: number }[];
};
export function tipMismatchSignals(t: TipMismatchInput | null): Signal[] {
  if (!t) return [];
  return [
    ...t.uninvoiced.map((d) => ({
      kind: "TIP_DOCKET_UNINVOICED", subject: { type: "PROJECT", id: d.projectId, name: d.projectName }, projectId: d.projectId,
      dedupeKey: dedupeKeyOf("TIP_DOCKET_UNINVOICED", "PROJECT", d.projectId, d.id), severity: "MEDIUM", audience: "COMMERCIAL",
      title: `${d.projectName}: tip docket ${d.docketNo ? `#${d.docketNo} ` : ""}from ${d.tipSite ?? "the tip"} (${d.day}) is on no tip invoice after 35 days`,
      provisional: false, confidence: "MEDIUM", evidence: [{ recordType: "Receipt", recordId: d.id, label: d.docketNo ?? "tip docket" }, projectRef(d.projectId, d.projectName)], href: "/receipts",
      values: { docketNo: d.docketNo, tipSite: d.tipSite, docketDate: d.day, tonnes: d.tonnes },
    } satisfies Signal)),
    ...t.invoicesWithoutDockets.map((i) => ({
      kind: "TIP_INVOICE_NO_DOCKET", subject: { type: "PROJECT", id: i.projectId, name: i.projectName }, projectId: i.projectId,
      dedupeKey: dedupeKeyOf("TIP_INVOICE_NO_DOCKET", "PROJECT", i.projectId, i.id), severity: "MEDIUM", audience: "COMMERCIAL",
      title: `${i.projectName}: ${i.vendor} tip invoice${i.invoiceNo ? ` ${i.invoiceNo}` : ""} (${i.weekEnding}) has no tip docket from site`,
      provisional: false, confidence: "MEDIUM", evidence: [{ recordType: "InvoicedCost", recordId: i.id, label: i.invoiceNo ?? i.vendor }, projectRef(i.projectId, i.projectName)], href: "/receipts",
      values: { vendor: i.vendor, invoiceNo: i.invoiceNo, invoiceDate: i.weekEnding, amountExGst: i.amountExGst },
    } satisfies Signal)),
  ];
}

// ---------- all of them ----------

export type SignalInputs = {
  today: string;
  rules: TrackingRules;
  projects: TrackingProject[];
  idleHire: IdleHireItem[];
  overdueHire: OverdueHireItem[];
  dates: ProjectDateExceptions[];
  starts: (StartAlertDTO & { restart?: boolean })[];
  supervisorGaps: GapIn[];
  uncosted?: UncostedInput | null; // LCI Stage 1: DATA_UNCOSTED grouped by cause
  crewShortDays: CrewDay[];
  crewAvailable: number;
  daysNotClosed: string[];
  plant: PlantUse;
  // null = Estimating didn't answer: the check wasn't run (see NOT_CHECKED), not "nothing found"
  wonTenders?: WonTenderInput[] | null;
  xeroUnmatched?: XeroUnmatchedInput | null; // G2: the current Xero invoice upload
  xeroConnection?: XeroConnectionInput | null; // G3: the live connection, if one was ever made
  // Task K: null = Estimating didn't answer for a job with logs (that check is skipped this run)
  labourVsBudget?: LabourVsBudgetInput[] | null;
  tipMismatches?: TipMismatchInput | null; // Receipts R3
  // The tender checks (28 Nov 2026): null = Estimating didn't answer properly (all five skipped this run)
  tenders?: TenderBoardInput | null;
  finishedChecks?: FinishedCheck[] | null; // "Finished?" (30 Nov 2026): ACTIVE, nothing booked for 5+ working days
};

// Which signal kinds weren't looked at this run, so the engine leaves their
// findings exactly as they are instead of treating them as cleared.
export function notChecked(i: Pick<SignalInputs, "wonTenders" | "labourVsBudget" | "tenders">): SignalKind[] {
  return [
    ...(i.wonTenders == null ? ["TENDER_WON_NO_PROJECT" as const] : []),
    ...(i.labourVsBudget === null ? ["LABOUR_HOURS_VS_BUDGET" as const] : []),
    ...tenderNotChecked(i.tenders),
  ];
}

const RANK: Record<Priority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, INFO: 3 };

export function buildSignals(i: SignalInputs): Signal[] {
  return [
    ...costSignals(i.projects, i.today, i.rules),
    ...uncostedSignals(i.uncosted),
    ...hireSignals(i.projects, i.idleHire, i.overdueHire, i.today, i.rules),
    ...dateSignals(i.dates),
    ...finishedCheckSignals(i.finishedChecks),
    ...startSignals(i.starts),
    ...supervisorSignals(i.supervisorGaps),
    ...crewSignals(i.crewShortDays, i.crewAvailable),
    ...daysNotClosedSignal(i.daysNotClosed),
    ...plantSignal(i.plant),
    ...(i.wonTenders ? wonNoProjectSignals(i.wonTenders, i.today) : []),
    ...xeroUnmatchedSignal(i.xeroUnmatched ?? null),
    ...xeroReauthSignal(i.xeroConnection ?? null),
    ...labourVsBudgetSignals(i.labourVsBudget ?? []),
    ...tipMismatchSignals(i.tipMismatches ?? null),
    ...tenderSignals(i.tenders, i.today),
  ].sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.dedupeKey.localeCompare(b.dedupeKey));
}

// Money guard for the OPERATIONAL audience (Viewer+): no dollar figure in the
// words, and no money-named value. Tested over every signal kind.
const MONEY_KEYS = /cost|rate|forecast|spent|invoic|contract|estimate|locked|stillToCome/i;
export function operationalIsMoneyFree(s: Signal): boolean {
  if (s.audience !== "OPERATIONAL") return true;
  const keys = Object.keys(s.values).filter((k) => k !== "rateMissing");
  return assertNoMoney(s.title) && assertNoMoney(JSON.stringify(s.values)) && !keys.some((k) => MONEY_KEYS.test(k));
}

export const countByKind = (signals: Signal[]) =>
  signals.reduce<Record<string, number>>((m, s) => { m[s.kind] = (m[s.kind] ?? 0) + 1; return m; }, {});
