// Accounts stage 2 - payroll, server side (docs/accounts/STAGE2-DESIGN.md): the week's hours for everyone
// who signed in (staff, ABN workers, labour hire), the supervisors' daily approvals, the Manager's existing
// weekly lock, and Victoria's final approve / query - plus the pay-run and summary files. Reads sign-ins
// only; writes HoursApproval and PayWeekReview rows. Hours only, never money.
import { prisma } from "../prisma";
import { jobLabel, POINT_BREAK_MINUTES, sydneyTime } from "../signin";
import { dayHours, isSalaried } from "../dayHours";
import { dayHoursFor } from "../dayHoursStore";
import { matchHireSignIns } from "../labourHireMatch";
import { activeApproval, weekDates, weekEnd, weekHasEnded } from "../timesheets";
import { assertNoMoney } from "../moneyGuard";
import { nameWithoutAmounts } from "../dailyLog/money";
import { todaySydney } from "../today";
import type { ResolvedLink } from "../siteLinks";
import { modeMissing, modeOf, noDriver, type TravelFlag, type TravelMode } from "../travel/rules";
import { travelLinesBetween } from "../travel/store";
import { tipRunVerdicts } from "../tipRun/store";
import { absencesForWeek } from "../absence/store";
import { markedButSignedInText } from "../absence/rules";
import {
  canAccountsApprove, dayState, fileIsSafe, groupOf, inPayRun, payRunRows, personKeyOf, reviewTravelOf, summarise, toCsv, TRAVEL_CHANGED_NOTE, travelChanged, TRAVEL_HOOK, travelKey, type DayTravel,
  type ApprovalSnapshotLine, type DayState, type Group, type PayLine,
} from "./rules";

type Problem = { error: string; status: number };
// Any "$" amount out of a name / company / site for the payroll files and screen; the fallback if nothing is left.
export const noAmounts = (s: string, fallback: string) => nameWithoutAmounts(s) || fallback;
// TF-004: a name / company / site that still trips the file check's words (BSB, TFN, ABA, account number - e.g. a
// worker called "Aba") is swapped for a placeholder in the files and the screen, and listed for the office to check.
export const NAME_TO_CHECK = (date: string) => `Name to check (Sign-ins ${date})`;
export function payText(s: string, fallback: string, date: string, toCheck?: string[], field = "name") {
  const v = noAmounts(s, fallback);
  if (fileIsSafe(v)) return v;
  toCheck?.push(field);
  return NAME_TO_CHECK(date);
}
const parse = <T,>(s: string, fallback: T): T => { try { return JSON.parse(s) as T; } catch { return fallback; } };

// ---------- the week's lines ----------

export async function payLines(weekStart: string): Promise<PayLine[]> {
  const rows = await prisma.siteAttendance.findMany({
    where: { date: { gte: weekStart, lte: weekEnd(weekStart) }, status: { not: "REJECTED" } },
    orderBy: [{ workerName: "asc" }, { signInAt: "asc" }],
    select: {
      id: true, date: true, jobId: true, resourceId: true, workerName: true, company: true, deviceId: true, signInAt: true, signOutAt: true, status: true,
      placeLabel: true, place: true, gpsLat: true, gpsLng: true, gpsAccuracyM: true, gpsStatus: true,
      resource: { select: { id: true, name: true, type: true, engagement: true, payRateBasis: true } },
      job: { select: { title: true, shift: true, project: { select: { name: true, unpaidBreakMinutes: true } } } },
    },
  });
  // Labour hire sign-ins fill the board's labour-hire tiles (lib/labourHireMatch.ts).
  const jobIds = [...new Set(rows.filter((r) => r.jobId && !r.resourceId).map((r) => r.jobId!))];
  const tiles = jobIds.length ? await prisma.assignment.findMany({ where: { jobId: { in: jobIds }, resource: { type: "HIRE", category: "LABOUR" } }, select: { jobId: true, resource: { select: { id: true, name: true } } } }) : [];
  const tileOf = new Map<string, string>();
  for (const jobId of jobIds) {
    matchHireSignIns(tiles.filter((t) => t.jobId === jobId).map((t) => t.resource), rows.filter((r) => r.jobId === jobId && !r.resourceId)).forEach((t, id) => tileOf.set(id, t.name));
  }
  const kept = rows.filter((r) => !r.resource || r.resource.type === "PERSONNEL");
  const tips = await payTipRuns(weekStart);
  // One break per person per day (over 4 h from 2 Nov 2026, none for salaried staff), overlaps counted once
  // (lib/dayHours.ts).
  const day = dayHours(kept.map((r) => ({ id: r.id, personKey: personKeyOf(r.resourceId, r.resource?.name ?? r.workerName, r.company), date: r.date, start: r.signInAt, end: r.signOutAt, breakMinutes: r.job ? r.job.project?.unpaidBreakMinutes ?? 0 : POINT_BREAK_MINUTES, deviceId: r.deviceId, noBreak: isSalaried(r.resource) })));
  const signIns = kept.map((r): PayLine => {
    const name = r.resource?.name ?? r.workerName;
    const chk: string[] = []; // TF-004: which of name / company / site had to be swapped for a placeholder
    return {
      // Names, companies and sites with any "$" amount taken out (Ilies, 2 Nov 2026: "yes fix the payroll $ names") - a
      // hire worker typed "$5 Labour" once, and the whole week's files were refused. The key keeps the raw text so the
      // same person still groups together.
      attendanceId: r.id, date: r.date, personKey: personKeyOf(r.resourceId, name, r.company), personName: payText(name, "Unnamed", r.date, chk, "name"),
      resourceId: r.resourceId, company: r.company == null ? null : payText(r.company, "Company", r.date, chk, "company"), group: groupOf(r.resourceId, r.resource?.engagement ?? null), engagementSet: !r.resourceId || !!r.resource?.engagement,
      jobId: r.jobId, shift: (r.job?.shift === "NIGHT" ? "NIGHT" : "DAY") as "DAY" | "NIGHT", site: payText(r.job ? jobLabel(r.job) : r.placeLabel ?? r.place ?? "Sign-in point", "Site", r.date, chk, "site"), point: !r.jobId,
      in: sydneyTime(r.signInAt)!, out: sydneyTime(r.signOutAt), hours: day.get(r.id)!.hours, overlap: day.get(r.id)!.overlap, status: r.status, tile: tileOf.get(r.id) ?? null,
      gps: r.gpsLat != null && r.gpsLng != null ? { lat: r.gpsLat, lng: r.gpsLng, accuracyM: r.gpsAccuracyM } : null, gpsStatus: r.gpsStatus,
      ...(chk.length ? { toCheck: chk } : {}),
    };
  });
  return [...signIns, ...tips];
}

// Regional tip runs (19 Nov 2026, shift rollover): ordinary worked hours on the shift's date - one pay line each, on the
// shift's pay item (its day and DAY / NIGHT - SR-005, Ilies option A: paid at the rate of the shift it follows), marked
// tipRun so the files show them in their own column too. No
// supervisor step (jobId left empty); a run never finished or over 6 h has no hours (and blocks the Manager's lock).
async function payTipRuns(weekStart: string): Promise<PayLine[]> {
  const runs = await prisma.tipRun.findMany({ where: { date: { gte: weekStart, lte: weekEnd(weekStart) } }, orderBy: { startAt: "asc" } });
  if (!runs.length) return [];
  const [people, jobs, verdicts] = await Promise.all([
    prisma.resource.findMany({ where: { id: { in: [...new Set(runs.map((r) => r.resourceId))] } }, select: { id: true, name: true, engagement: true } }),
    prisma.job.findMany({ where: { id: { in: [...new Set(runs.map((r) => r.jobId))] } }, select: { id: true, shift: true } }),
    // SR-003 / SR-004: checked against their sign-ins - an overlap or a removed shift sign-in counts nothing here too.
    tipRunVerdicts(runs),
  ]);
  return runs.map((r) => {
    const p = people.find((x) => x.id === r.resourceId);
    const name = p?.name ?? r.workerName;
    const chk: string[] = [];
    return {
      attendanceId: `tiprun:${r.id}`, date: r.date, personKey: personKeyOf(r.resourceId, name, null), personName: payText(name, "Unnamed", r.date, chk, "name"),
      resourceId: r.resourceId, company: null, group: groupOf(r.resourceId, p?.engagement ?? null), engagementSet: !!p?.engagement,
      jobId: null, shift: (jobs.find((j) => j.id === r.jobId)?.shift === "NIGHT" ? "NIGHT" : "DAY") as "DAY" | "NIGHT", site: payText(`Tip run - ${r.siteLabel}`, "Tip run", r.date, chk, "site"), point: false,
      in: sydneyTime(r.startAt)!, out: sydneyTime(r.endAt), hours: verdicts.get(r.id)?.hours ?? null, status: "CONFIRMED", tile: null,
      gps: null, gpsStatus: null, tipRun: true,
      ...(chk.length ? { toCheck: chk } : {}),
    };
  });
}

// Regional travel legs for the week (2 Nov 2026) - accounts / Admins only here, so the GPS points come too.
// Travel pay (23-24 Nov 2026): mode (null = not recorded) and paidHours (lib/travel/rules.ts paidTravelHours).
// Since 24 Nov 2026 the same lines as Sign-ins and Timesheets (lib/travel/store.ts travelLinesBetween - one helper, like
// tip runs' tipRunVerdicts): crew legs worked out from their driver (via, no GPS - nothing was recorded for them) and
// TP-001 (a leg over the person's own sign-ins counts nothing).
export type PayTravel = {
  legId: string; personKey: string; name: string; date: string; direction: string; site: string; start: string; end: string | null;
  hours: number | null; flag: TravelFlag | null; mode: TravelMode | null; paidHours: number | null; via: string | null; driversPossible?: number;
  gps: { start: { lat: number; lng: number; accuracyM: number | null } | null; end: { lat: number; lng: number; accuracyM: number | null } | null };
};
async function payTravel(weekStart: string): Promise<PayTravel[]> {
  const lines = await travelLinesBetween(weekStart, weekEnd(weekStart));
  const legs = await prisma.travelLeg.findMany({
    where: { id: { in: lines.filter((l) => !l.derived).map((l) => l.legId) } },
    select: { id: true, startGpsLat: true, startGpsLng: true, startGpsAccuracyM: true, endGpsLat: true, endGpsLng: true, endGpsAccuracyM: true },
  });
  const gpsOf = new Map(legs.map((l) => [l.id, l]));
  const pt = (lat: number | null, lng: number | null, acc: number | null) => (lat != null && lng != null ? { lat, lng, accuracyM: acc } : null);
  return [...lines].sort((a, b) => a.startAt.localeCompare(b.startAt)).map((t) => {
    const g = gpsOf.get(t.legId);
    return {
      legId: t.legId, personKey: t.resourceId, name: payText(t.name, "Unnamed", t.date), date: t.date, direction: t.direction, site: payText(t.site, "Site", t.date),
      start: t.start, end: t.end, hours: t.hours, flag: t.flag, mode: modeOf(t.mode), paidHours: t.paidHours ?? null, via: t.via ? payText(t.via, "with the driver", t.date) : null, ...(t.driversPossible ? { driversPossible: t.driversPossible } : {}),
      gps: { start: g ? pt(g.startGpsLat, g.startGpsLng, g.startGpsAccuracyM) : null, end: g ? pt(g.endGpsLat, g.endGpsLng, g.endGpsAccuracyM) : null },
    };
  });
}


// The latest supervisor approval for each job and day.
async function latestApprovals(pairs: { jobId: string; date: string }[]) {
  const jobIds = [...new Set(pairs.map((p) => p.jobId))];
  if (!jobIds.length) return new Map<string, { snapshot: ApprovalSnapshotLine[]; by: string; at: Date; note: string | null }>();
  const rows = await prisma.hoursApproval.findMany({ where: { jobId: { in: jobIds } }, orderBy: { approvedAt: "desc" } });
  const out = new Map<string, { snapshot: ApprovalSnapshotLine[]; by: string; at: Date; note: string | null }>();
  for (const r of rows) { const k = `${r.jobId}|${r.date}`; if (!out.has(k)) out.set(k, { snapshot: parse(r.snapshot, []), by: r.approvedBy, at: r.approvedAt, note: r.note }); }
  return out;
}

// The supervisors' approvals for the office's Sign-ins and Timesheets pages (18 Nov 2026, Ilies: "B" - Managers and
// Admins). The same comparison accounts' Payroll uses (rules.ts dayState): each sign-in line's state against the
// supervisor's latest approval of that job and day, and per job and day who approved and when. Hours and names only.
export type SupervisorLine = { state: DayState; by: string | null; at: string | null; flag: string | null };
export type SupervisorJobDay = { by: string; at: string; note: string | null; lines: number; changed: number; notIn: number; flagged: number };
export async function supervisorApprovals(weekStart: string, onlyDate?: string) {
  const lines = (await payLines(weekStart)).filter((l) => !onlyDate || l.date === onlyDate);
  const approvals = await latestApprovals(lines.filter((l) => l.jobId).map((l) => ({ jobId: l.jobId!, date: l.date })));
  const byLine: Record<string, SupervisorLine> = {};
  const byJobDay: Record<string, SupervisorJobDay> = {};
  for (const l of lines) {
    const k = l.jobId ? `${l.jobId}|${l.date}` : null;
    const a = k ? approvals.get(k) ?? null : null;
    const state = dayState(l, a?.snapshot ?? null);
    byLine[l.attendanceId] = { state, by: a?.by ?? null, at: a?.at.toISOString() ?? null, flag: a?.snapshot.find((x) => x.attendanceId === l.attendanceId)?.flag ?? null };
    if (a && k) {
      const j = (byJobDay[k] ??= { by: a.by, at: a.at.toISOString(), note: a.note ? noAmounts(a.note, "") || null : null, lines: 0, changed: 0, notIn: 0, flagged: 0 });
      j.lines++;
      if (state === "CHANGED") j.changed++;
      if (state === "NOT_APPROVED") j.notIn++;
      if (state === "FLAGGED") j.flagged++;
    }
  }
  return { byLine, byJobDay };
}

async function latestReviews(weekStart: string) {
  const rows = await prisma.payWeekReview.findMany({ where: { weekStart }, orderBy: { at: "desc" } });
  const out = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (!out.has(r.personKey)) out.set(r.personKey, r);
  return out;
}

// ---------- Accounts -> Payroll (guardAccounts) ----------

export type PayDayLine = PayLine & { dayState: DayState; flag: string | null; approvedBy: string | null };
export type PayPersonDTO = {
  personKey: string; name: string; group: Group; company: string | null; engagementSet: boolean; hours: number;
  days: Record<string, PayDayLine[]>; issues: string[]; review: { status: string; note: string | null; by: string; at: string } | null;
  canApprove: string | null; // null = Victoria can approve now; else why not
  inPayRun: boolean;
  payRunNote?: string; // TF-007b: why someone Victoria approved is left out of the pay-run file
  reviewHours?: number | null; // the hours her latest review was made on
  travel: PayTravel[]; // regional travel legs (2 Nov 2026) - its own hours, never in `hours`
  travelHours: number;
  travelPaidHours: number; // travel pay (23-24 Nov 2026): the paid part of travelHours
  travelModeMissing: number; // legs with hours but no mode (recorded before it was asked) - no paid figure
  travelNoDriver: number; // crew legs with no driver found (24 Nov 2026) - no paid figure, amber
  absences?: Record<string, PayAbsence>; // "Not in today" (23 Nov 2026): Sick / Not in on that day - no hours
};
// A Sick / Not in mark for accounts (23 Nov 2026): the words only - never hours, pay or cost. signedIn: they signed in
// that day too (the sign-in's hours stand; the office checks the mark). hireTile: a labour hire booking on the board.
export type PayAbsence = { id: string; resourceId: string; date: string; name: string; label: string; note: string | null; by: string; at: string; signedIn: boolean; hireTile: boolean };

export async function payrollWeek(weekStart: string) {
  const [lines, lock, reviews, travel, marks] = await Promise.all([payLines(weekStart), activeApproval(weekStart), latestReviews(weekStart), payTravel(weekStart), absencesForWeek(weekStart)]);
  const approvals = await latestApprovals(lines.filter((l) => l.jobId).map((l) => ({ jobId: l.jobId!, date: l.date })));
  const ended = weekHasEnded(weekStart);
  const people = new Map<string, PayPersonDTO>();
  for (const l of lines) {
    const a = l.jobId ? approvals.get(`${l.jobId}|${l.date}`) ?? null : null;
    const snap = a?.snapshot.find((x) => x.attendanceId === l.attendanceId);
    const line: PayDayLine = { ...l, dayState: dayState(l, a?.snapshot ?? null), flag: snap?.flag ?? null, approvedBy: a && snap ? a.by : null };
    const r = reviews.get(l.personKey);
    const p = people.get(l.personKey) ?? {
      personKey: l.personKey, name: l.personName, group: l.group, company: l.company, engagementSet: l.engagementSet, hours: 0,
      days: Object.fromEntries(weekDates(weekStart).map((d) => [d, [] as PayDayLine[]])), issues: [],
      review: r ? { status: r.status, note: r.note, by: r.by, at: r.at.toISOString() } : null, reviewHours: r?.hours ?? null,
      canApprove: canAccountsApprove(l.group, !!lock, ended), inPayRun: inPayRun(l.group, r?.status ?? null),
      travel: [], travelHours: 0, travelPaidHours: 0, travelModeMissing: 0, travelNoDriver: 0,
    };
    (p.days[l.date] ??= []).push(line);
    p.hours += l.hours ?? 0;
    people.set(l.personKey, p);
  }
  // Travel belongs to people who signed in somewhere that week (a leg with no sign-in at all is on Timesheets only).
  for (const t of travel) {
    const p = people.get(t.personKey);
    if (!p) continue;
    p.travel.push(t);
    p.travelHours += t.hours ?? 0;
    p.travelPaidHours += t.paidHours ?? 0;
    if (modeMissing(t)) p.travelModeMissing += 1;
    if (noDriver(t)) p.travelNoDriver += 1;
  }
  // Sick / Not in (23 Nov 2026): on the person's day when they're on the week; every mark is also listed apart
  // (absences, below) - someone off all week has no sign-in, so no row here. Never in hours or the pay-run file.
  const signedDays = new Set(lines.filter((l) => l.resourceId).map((l) => `${l.resourceId}|${l.date}`));
  // NI-003 (Ilies approved 23 Nov 2026): the name and "marked by" go through payText, as the sign-in lines do - one that
  // trips the file check becomes "Name to check" and is listed for the office (namesToCheck), so the summary still goes.
  const absenceChecks: { attendanceId: string; date: string; site: string; fields: string[] }[] = [];
  const absences: PayAbsence[] = marks.map((m) => {
    const toCheck: string[] = [];
    const a: PayAbsence = {
      id: m.id, resourceId: m.resourceId, date: m.date, name: payText(m.name, "Someone", m.date, toCheck, "name"), label: m.label,
      note: m.note ? noAmounts(m.note, "") || null : null, // on screen only - never in a file (NI-001 b)
      by: payText(m.by, "Office", m.date, toCheck, "marked by"), at: m.at, signedIn: signedDays.has(`${m.resourceId}|${m.date}`), hireTile: m.hireTile,
    };
    if (toCheck.length) absenceChecks.push({ attendanceId: m.id, date: m.date, site: `${m.label} mark`, fields: toCheck });
    return a;
  });
  for (const a of absences) {
    const p = people.get(a.resourceId);
    if (p) (p.absences ??= {})[a.date] = a;
  }
  for (const p of people.values()) {
    p.travelHours = Math.round(p.travelHours * 4) / 4;
    p.travelPaidHours = Math.round(p.travelPaidHours * 4) / 4;
    const all = Object.values(p.days).flat();
    const count = (s: DayState) => all.filter((x) => x.dayState === s).length;
    p.issues = [
      ...(all.some((x) => !x.out) ? ["No sign-out on a day"] : []),
      ...(count("NOT_APPROVED") ? [`${count("NOT_APPROVED")} day(s) not approved by the supervisor`] : []),
      ...(count("FLAGGED") ? [`${count("FLAGGED")} day(s) flagged by the supervisor`] : []),
      ...(count("CHANGED") ? [`${count("CHANGED")} day(s) changed since the supervisor approved`] : []),
      ...(p.group === "HIRE" && all.some((x) => x.jobId && !x.tile) ? ["Signed in where no labour hire was booked on the board"] : []),
    ];
    p.hours = Math.round(p.hours * 4) / 4;
    // TF-007b: approved on different hours than the sign-ins show now (an office change, a late sign-out, the break
    // rule) - left out of the pay-run file until she approves the new hours.
    if (p.inPayRun && p.review?.status === "APPROVED" && p.reviewHours != null && Math.abs(p.reviewHours - p.hours) > 0.001) {
      p.inPayRun = false;
      p.payRunNote = `Hours changed since you approved (${p.reviewHours}h -> ${p.hours}h) - approve again to put them in the pay-run.`;
    }
    // TP-003 (24 Nov 2026): the same for travel - paid travel hours, or the legs with no mode / no driver, differ from
    // what she approved (e.g. a driver's time corrected after she approved the crew riding with them).
    if (p.inPayRun && p.review?.status === "APPROVED" && travelChanged(reviews.get(p.personKey)?.snapshot, reviewTravelOf(p))) {
      p.inPayRun = false;
      p.payRunNote = `${TRAVEL_CHANGED_NOTE} to put them in the pay-run.`;
    }
  }
  const list = [...people.values()].sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));
  // People whose notes mention ABN but engagement isn't set - for the office to check (never set automatically).
  const abnHints = await prisma.resource.findMany({
    where: { type: "PERSONNEL", active: true, engagement: null, OR: [{ notes: { contains: "ABN" } }, { payRateNotes: { contains: "ABN" } }] },
    select: { id: true, name: true }, orderBy: { name: "asc" },
  });
  return {
    weekStart, weekEnd: weekEnd(weekStart), days: weekDates(weekStart), weekEnded: ended,
    managerLock: lock ? { by: lock.approvedBy, at: lock.approvedAt.toISOString() } : null,
    // TF-004: the lines whose name / company / site was swapped for "Name to check" - listed on the Payroll screen.
    namesToCheck: [...lines.filter((l) => l.toCheck?.length).map((l) => ({ attendanceId: l.attendanceId, date: l.date, site: l.site, fields: l.toCheck! })), ...absenceChecks],
    people: list, engagementUnset: list.filter((p) => p.group === "EMPLOYEE" && !p.engagementSet).length, summary: summarise(lines, new Map([...reviews].map(([k, r]) => [k, r.status]))), abnHints, travel: TRAVEL_HOOK,
    absences,
  };
}

export async function reviewPerson(who: { id: string; name: string }, b: Record<string, unknown>): Promise<{ ok: true } | Problem> {
  const weekStart = String(b.week ?? ""), personKey = String(b.personKey ?? ""), status = String(b.status ?? "").toUpperCase();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekStart)) return { error: "Pick the week.", status: 400 };
  if (status !== "APPROVED" && status !== "QUERY") return { error: "Approve or query.", status: 400 };
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 500) : "";
  if (status === "QUERY" && note.length < 3) return { error: "Say what needs checking.", status: 400 };
  const week = await payrollWeek(weekStart);
  const p = week.people.find((x) => x.personKey === personKey);
  if (!p) return { error: "That person has no hours this week.", status: 404 };
  if (status === "APPROVED" && p.canApprove) return { error: p.canApprove, status: 409 };
  await prisma.payWeekReview.create({
    data: {
      weekStart: week.weekStart, personKey, personName: p.name, status, hours: p.hours, note: note || null, by: who.name, byId: who.id,
      // TP-003 (24 Nov 2026): the lines, and the travel she approved on (paid hours + legs with no mode / no driver).
      snapshot: JSON.stringify({
        lines: Object.values(p.days).flat().map((l) => ({ attendanceId: l.attendanceId, date: l.date, site: l.site, in: l.in, out: l.out, hours: l.hours, dayState: l.dayState })),
        travel: reviewTravelOf(p),
      }),
    },
  });
  return { ok: true };
}

// The pay-run file (employees Victoria approved) or the weekly summary - only the one asked for (TF-004). Hours only.
export async function payrollFiles(weekStart: string, which: "payrun" | "summary" = "payrun"): Promise<{ csv: string } | { error: string }> {
  const week = await payrollWeek(weekStart);
  const lines = Object.values(week.people).flatMap((p) => Object.values(p.days).flat());
  const approved = new Set(week.people.filter((p) => p.inPayRun).map((p) => p.personKey));
  const emails = new Map((await prisma.resource.findMany({ where: { id: { in: [...approved] } }, select: { id: true, email: true } })).map((r) => [r.id, r.email]));
  const travel = new Map<string, DayTravel>();
  for (const p of week.people) for (const t of p.travel) {
    const k = travelKey(p.personKey, t.date);
    const v = travel.get(k) ?? { hours: 0, paid: 0, modeMissing: false, site: t.site, name: p.name };
    v.hours += t.hours ?? 0;
    v.paid += t.paidHours ?? 0;
    if (modeMissing(t)) v.modeMissing = true; // no driver found pays nothing - a known 0, so the day's paid figure stands
    travel.set(k, v);
  }
  // TP-005 (24 Nov 2026): "Travel paid hours" is the LAST column, so the Xero import's existing columns keep their places.
  const payRun = () => toCsv(payRunRows(lines, approved, emails, travel));
  const travelOf = new Map(week.people.map((p) => [p.personKey, p.travelHours]));
  const toCheck = (p: PayPersonDTO) => [p.travelModeMissing && `${p.travelModeMissing} not recorded`, p.travelNoDriver && `${p.travelNoDriver} no driver found`].filter(Boolean).join(" + ");
  const paidOf = new Map(week.people.map((p) => [p.personKey, toCheck(p) ? `${p.travelPaidHours} + ${toCheck(p)}` : p.travelPaidHours]));
  const s = week.summary;
  const summary = () => toCsv([
    [`Lobos Contracting - weekly hours summary, ${week.weekStart} to ${week.weekEnd}`],
    [week.managerLock ? `Timesheet locked by ${week.managerLock.by}` : "Timesheet not locked by a Manager yet"],
    [],
    ["Person", "Group", "Company", "Days", "Hours", "Ordinary", "Night", "Saturday", "Sunday", "Accounts", "Travel hours", "Travel paid hours", "Of which tip run hours"],
    ...s.people.map((p) => [p.name, p.group === "HIRE" ? "Labour hire" : p.group === "ABN" ? "ABN" : "Employee", p.company, p.days, p.hours,
      p.byItem["Ordinary Hours"] ?? 0, p.byItem["Night Hours"] ?? 0, p.byItem["Saturday Hours"] ?? 0, p.byItem["Sunday Hours"] ?? 0, p.review ?? "Not reviewed", travelOf.get(p.personKey) ?? 0, paidOf.get(p.personKey) ?? 0, p.tipRunHours ?? 0]),
    [],
    ["Total hours", s.total],
    ["Of which tip runs (regional)", Math.round(s.people.reduce((n, p) => n + (p.tipRunHours ?? 0), 0) * 4) / 4],
    ["Total travel hours (regional)", Math.round(week.people.reduce((n, p) => n + p.travelHours, 0) * 4) / 4],
    ["Total travel paid hours (regional)", Math.round(week.people.reduce((n, p) => n + p.travelPaidHours, 0) * 4) / 4],
    ...(week.people.some((p) => p.travelModeMissing) ? [[`Travel legs with no mode recorded (no paid figure - the office sets it on Sign-ins): ${week.people.reduce((n, p) => n + p.travelModeMissing, 0)}`]] : []),
    ...(week.people.some((p) => p.travelNoDriver) ? [[`Crew travel with no driver found (no paid figure - the office adds the leg on Sign-ins): ${week.people.reduce((n, p) => n + p.travelNoDriver, 0)}`]] : []),
    [`Travel pay: ${TRAVEL_HOOK}`],
    ...Object.entries(s.bySite).sort((a, b) => b[1] - a[1]).map(([k, v]) => [`Site: ${k}`, v]),
    ...Object.entries(s.byAgency).map(([k, v]) => [`Labour hire: ${k}`, v]),
    // Sick / Not in (23 Nov 2026): a text marker per person-day, no hours - only when there are any. NI-001 b: never the
    // note (it stays on the Payroll screen).
    ...(week.absences.length ? [
      [],
      ["Absences (Sick / Annual leave / Unpaid absence) - marked by the office, no hours"], // 30 Nov 2026: was "Sick / Not in"
      ["Person", "Date", "Marked", "Marked by", "Check"],
      ...week.absences.map((a) => [a.hireTile ? `${a.name} (labour hire booking)` : a.name, a.date, a.label, a.by, a.signedIn ? `${markedButSignedInText(a.label)} - check` : ""]),
    ] : []),
  ]);
  // Still the last check: anything that looks like money, bank or tax details is refused - with a reason, never a 500.
  const csv = which === "summary" ? summary() : payRun();
  if (!fileIsSafe(csv)) return { error: `The ${which === "summary" ? "summary" : "pay-run"} file for this week has something that looks like a dollar figure, bank or tax details (BSB, TFN, ABA, account number) - not sent. Ask the office to check the week's sign-ins.` };
  return { csv };
}

// ---------- the supervisor's daily approval (site link) ----------

// notOnBoard (fix 5b, 2 Nov 2026): a Lobos staff member who signed in here but isn't on this job's allocation -
// the supervisor confirms they worked (or flags it). It never blocks the approval on its own.
export type CrewHoursDTO = { attendanceId: string; name: string; company: string | null; in: string; out: string | null; hours: number | null; toConfirm: boolean; notOnBoard?: boolean; overlap?: boolean };
export type DayHoursDTO = { date: string; jobs: { jobId: string; label: string; crew: CrewHoursDTO[]; approved: { by: string; at: string; changed: boolean } | null; flags: Record<string, string> }[] };

// The supervisor's jobs on a day (on the board for them), with everyone who signed in. Names and hours only.
export async function dayHoursForLink(link: ResolvedLink, date: string): Promise<DayHoursDTO> {
  if (!link.person.id) return { date, jobs: [] };
  return dayHoursForJobs({ date: new Date(`${date}T00:00:00.000Z`), cancelledAt: null, assignments: { some: { resourceId: link.person.id } } }, date);
}

// The same, for jobs picked by the office (7 Dec 2026: the office approves hours too) - one job, by id.
export async function dayHoursForJob(jobId: string, date: string): Promise<DayHoursDTO> {
  return dayHoursForJobs({ id: jobId, date: new Date(`${date}T00:00:00.000Z`), cancelledAt: null }, date);
}

async function dayHoursForJobs(where: NonNullable<Parameters<typeof prisma.job.findMany>[0]>["where"], date: string): Promise<DayHoursDTO> {
  const jobs = await prisma.job.findMany({
    where,
    select: { id: true, title: true, shift: true, project: { select: { name: true, unpaidBreakMinutes: true } } },
  });
  const atts = jobs.length ? await prisma.siteAttendance.findMany({
    where: { jobId: { in: jobs.map((j) => j.id) }, status: { not: "REJECTED" } }, orderBy: { signInAt: "asc" },
    select: { id: true, jobId: true, date: true, resourceId: true, allocated: true, workerName: true, company: true, signInAt: true, signOutAt: true, status: true, resource: { select: { name: true } } },
  }) : [];
  // Each person's whole day (their truck, office or other-site lines too): one break (over 4 h from 2 Nov 2026, none
  // for salaried staff - the same hours payLines shows accounts), overlaps once.
  const day = await dayHoursFor(atts, { payRule: true });
  const approvals = await latestApprovals(jobs.map((j) => ({ jobId: j.id, date })));
  const dto: DayHoursDTO = {
    date,
    jobs: jobs.filter((j) => atts.some((a) => a.jobId === j.id)).map((j) => {
      const crew = atts.filter((a) => a.jobId === j.id).map((a) => ({
        // Names as typed at sign-in can hold a "$" (a hire company "$5 Labour") - taken out so "Approve hours" never fails (DLV-SEC-013).
        attendanceId: a.id, name: nameWithoutAmounts(a.resource?.name ?? a.workerName), company: a.company ? nameWithoutAmounts(a.company) : a.company, in: sydneyTime(a.signInAt)!, out: sydneyTime(a.signOutAt),
        hours: day.get(a.id)?.hours ?? null, toConfirm: a.status === "TO_CONFIRM",
        ...(a.resourceId && !a.allocated ? { notOnBoard: true } : {}), ...(day.get(a.id)?.overlap ? { overlap: true } : {}),
      }));
      const a = approvals.get(`${j.id}|${date}`);
      const changed = !!a && crew.some((c) => dayState({ ...c, jobId: j.id }, a.snapshot) !== "APPROVED" && dayState({ ...c, jobId: j.id }, a.snapshot) !== "FLAGGED");
      return { jobId: j.id, label: jobLabel(j), crew, approved: a ? { by: a.by, at: a.at.toISOString(), changed } : null, flags: Object.fromEntries((a?.snapshot ?? []).filter((x) => x.flag).map((x) => [x.attendanceId, x.flag!])) };
    }),
  };
  if (!assertNoMoney(JSON.stringify(dto))) throw new Error("money in the supervisor's hours");
  return dto;
}

export async function approveDay(link: ResolvedLink, b: Record<string, unknown>): Promise<{ ok: true; message: string } | Problem> {
  if (link.kind !== "SUPERVISOR" || !link.person.id) return { error: "Hours are approved from a supervisor's own link.", status: 403 };
  const date = String(b.date ?? ""), jobId = String(b.jobId ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Pick the day.", status: 400 };
  const day = await dayHoursForLink(link, date);
  const job = day.jobs.find((j) => j.jobId === jobId);
  if (!job) return { error: "That isn't one of your jobs that day.", status: 404 };
  // Today the supervisor can still sign people out / confirm posters on "Sign in crew", so today waits for that.
  // A past day can't be fixed from the link (only the office changes a past time - 27 Oct 2026: supervisors were
  // stuck approving yesterday), so a missing sign-out or an unconfirmed poster never blocks it: it's flagged for
  // the office automatically, next to anything the supervisor flags.
  const past = date < todaySydney();
  if (!past && job.crew.some((c) => !c.out)) return { error: "Someone hasn't signed out yet - sign them out first.", status: 409 };
  if (!past && job.crew.some((c) => c.toConfirm)) return { error: "Confirm the poster sign-ins first.", status: 409 };
  const snapshot = approvalSnapshot(job, b);
  if (!assertNoMoney(JSON.stringify(snapshot))) return { error: "No dollar figures in a note, please.", status: 400 };
  await prisma.hoursApproval.create({
    data: { jobId, date, siteLinkId: link.id, approvedBy: link.person.name, approvedByResourceId: link.person.id, snapshot: JSON.stringify(snapshot), note: typeof b.note === "string" ? b.note.trim().slice(0, 300) || null : null },
  });
  const flagged = snapshot.filter((s) => s.flag).length;
  return { ok: true, message: `Hours approved for ${job.label}${flagged ? ` - ${flagged} flagged for the office` : ""}.` };
}

// The office approves a job's hours for a day (7 Dec 2026, Ilies: "i need a button to be able to approve hours from the
// office aswell"). Managers / Admins on the Sign-ins page, never Operations AI (the route refuses it). The same snapshot
// and rules as the supervisor's link - today waits for everyone to sign out and posters to be confirmed; a past day is
// approved with a missing sign-out / unconfirmed poster flagged. Stored as an ordinary HoursApproval (append-only; the
// latest one counts) with siteLinkId "office:<user id>", so Payroll, Timesheets and the link read it as before.
export const OFFICE_APPROVAL_PREFIX = "office:";
export async function approveDayFromOffice(user: { id: string; name: string }, b: Record<string, unknown>): Promise<{ ok: true; message: string } | Problem> {
  const date = String(b.date ?? ""), jobId = String(b.jobId ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date + "T00:00:00Z"))) return { error: "Pick the day.", status: 400 };
  if (date > todaySydney()) return { error: "That day hasn't happened yet.", status: 400 };
  const day = await dayHoursForJob(jobId, date);
  const job = day.jobs.find((j) => j.jobId === jobId);
  if (!job) return { error: "Nobody signed in on that job that day - nothing to approve.", status: 404 };
  const past = date < todaySydney();
  if (!past && job.crew.some((c) => !c.out)) return { error: "Someone hasn't signed out yet - sign them out first.", status: 409 };
  if (!past && job.crew.some((c) => c.toConfirm)) return { error: "Confirm the poster sign-ins first.", status: 409 };
  const snapshot = approvalSnapshot(job, {});
  if (!assertNoMoney(JSON.stringify(snapshot))) return { error: "Something on this job's sign-ins looks like a dollar figure - check the names.", status: 400 };
  const note = typeof b.note === "string" ? b.note.trim().slice(0, 300) || null : null;
  if (note && !assertNoMoney(note)) return { error: "No dollar figures in a note, please.", status: 400 };
  await prisma.hoursApproval.create({
    data: { jobId, date, siteLinkId: OFFICE_APPROVAL_PREFIX + user.id, approvedBy: `${user.name} (office)`, approvedByResourceId: null, snapshot: JSON.stringify(snapshot), note },
  });
  const flagged = snapshot.filter((s) => s.flag).length;
  return { ok: true, message: `Hours approved for ${job.label}${flagged ? ` - ${flagged} flagged` : ""}.` };
}

function approvalSnapshot(job: DayHoursDTO["jobs"][number], b: Record<string, unknown>): ApprovalSnapshotLine[] {
  const flagsIn = b.flags && typeof b.flags === "object" ? (b.flags as Record<string, unknown>) : {};
  const snapshot: ApprovalSnapshotLine[] = job.crew.map((c) => {
    const own = typeof flagsIn[c.attendanceId] === "string" ? (flagsIn[c.attendanceId] as string).trim().slice(0, 200) : "";
    const auto = [!c.out && "No sign-out - office to set the time", c.toConfirm && "Poster sign-in not confirmed"].filter(Boolean).join("; ");
    const f = [own, auto].filter(Boolean).join(" · ").slice(0, 300);
    return { attendanceId: c.attendanceId, name: c.name, company: c.company, in: c.in, out: c.out, hours: c.hours, ...(f ? { flag: f } : {}) };
  });
  return snapshot;
}

// For /timesheets: Victoria's latest decision per person this week (status and note only).
export async function accountsStatusForWeek(weekStart: string) {
  return Object.fromEntries([...(await latestReviews(weekStart))].map(([k, r]) => [k, { status: r.status, note: r.note, by: r.by }]));
}
