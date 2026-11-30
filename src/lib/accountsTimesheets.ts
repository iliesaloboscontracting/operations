// Timesheets on the Accounts screen (2 Nov 2026, Ilies: "accounts dash needs access to the time sheets no changes
// just export button for her pay roll ... a notification that comes up once that explains how the time sheets work
// including the break deductions"). View only: the same week as /timesheets, read through guardAccounts() at
// /api/accounts/timesheets. Nothing here writes a timesheet, a sign-in or an approval - those routes stay
// guard("MANAGER") / guard("ADMIN") and refuse the ACCOUNTS login. The only write is the "Got it" on the notice.
import { prisma } from "./prisma";
import { POINT_BREAK_MINUTES, STILL_ON_HOURS } from "./signin";
import { timesheetCsv, type AbsenceLine, type TimesheetLine, type TipRunLine, type TravelLine } from "./timesheets";
import { fileIsSafe } from "./payroll/rules";
import { HOME_OFFER_HOURS, MODE_BUTTON, PASSENGER_LESS_HOURS, TRAVEL_CAP_HOURS } from "./travel/rules";
import { CREW_MATCH_MINUTES } from "./travel/derive";
import { TIP_CAP_HOURS, TIP_OFFER_HOURS } from "./tipRun/rules";
import { BREAK_OVER_MINUTES, BREAK_OVER_MINUTES_4H, break4hFrom, breakRuleFrom } from "./dayHours";

const dateText = (d: string, weekday = true) => new Date(d + "T12:00:00Z").toLocaleDateString("en-AU", { ...(weekday ? { weekday: "long" as const } : {}), day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const dayBefore = (d: string) => new Date(new Date(d + "T12:00:00Z").getTime() - 86_400_000).toISOString().slice(0, 10);

// ---------- the one-time notice ----------

// Bump the version when the text changes in a way she should read again.
// V2 (2 Nov 2026): the break rule changed to once a day over 5 h - she sees the notice again.
// V3 (4 Nov 2026, Ilies: "a notification to pop up on the accounts dashboard ... how the sign-ins work, how they
// reflect on the timesheets, and any of the small indicators and what they mean"): the notes on the timesheet are
// explained one by one, and it comes up on the Accounts dashboard too - she sees it again.
// V4 (12 Nov 2026, Ilies: "change it to over 4 hours from this week but adjust the hours on the new rule from last week
// aswell"; "Alex is on salary and therefore this rule wouldnt apply to him or anyone else on salary"): the break comes
// off any day over 4 hours from 2 Nov 2026, none for salaried staff - she sees it again.
// V5 (19 Nov 2026, Ilies: shift rollover): night shifts count to their start day, the same-shift question, and
// regional tip runs (worked hours, their own column) - she sees it again.
// V6 (23 Nov 2026, "Not in today"): the Sick / Not in marks on the timesheet and in the export - she sees it again.
// V7 (24 Nov 2026, Ilies: travel pay - truck driver / passenger / own car or ute, "yes show it"): how travel is paid and
// the "Travel paid" figures - she sees it again.
// V8 (30 Nov 2026, Ilies: "anunual leave, sick and unpaid absence"): the absence choices are Sick, Annual leave and
// Unpaid absence (labels only, no hours) - she sees it again.
export const TIMESHEETS_NOTICE = "ACCOUNTS_TIMESHEETS_V8";

// New projects start with a 30-minute unpaid break (prisma/schema.prisma Project.unpaidBreakMinutes @default(30);
// the project form's placeholder, lib/projectFormFields.ts). Not importable from the schema, so it is stated here.
const PROJECT_BREAK_DEFAULT = 30;

export type ExplainerSection = { heading: string; bullets: string[] };

// The words, in one place, for the owner to check. Every rule is from the code - sources are noted per section.
export type Explainer = { title: string; intro: string; sections: ExplainerSection[] };
export const TIMESHEETS_EXPLAINER: Explainer = {
  title: "How sign-ins and timesheets work",
  intro: "Timesheets are the Lobos staff hours for the week, straight from the crew's sign-ins. You can look and export - you can't change anything there.",
  sections: [
    {
      // lib/signin.ts (QR / poster / fixed points); lib/timesheets.ts timesheetLines (PERSONNEL only)
      heading: "Where the hours come from",
      bullets: [
        "Each worker signs in and out on their phone: the supervisor's QR on site, a site poster, or the fixed QR at the office, yard or a truck.",
        "Only Lobos staff on the Labour register are on timesheets. Labour hire and subcontract workers are on Payroll.",
      ],
    },
    {
      // lib/dayHours.ts (BREAK_OVER_MINUTES_4H and BREAK_4H_FROM, no floor, DayLine.noBreak for payRateBasis SALARY -
      // Ilies 12 Nov 2026; BREAK_OVER_MINUTES, never below 5 h - TF-011, 26 Oct - 1 Nov; the day merge, the break off the
      // longest line, the day rounded once - TF-001, BREAK_RULE_FROM - TF-007a);
      // lib/signin.ts POINT_BREAK_MINUTES; lib/timesheets.ts timesheetLines / peopleOf
      heading: "How hours are worked out",
      bullets: [
        `Hours = sign-out time minus sign-in time. The unpaid lunch break (${PROJECT_BREAK_DEFAULT} min) comes off any day over ${BREAK_OVER_MINUTES_4H / 60} hours (from ${dateText(break4hFrom())}): 4:01 counts 3.5, 5:03 counts 4.5. A day of ${BREAK_OVER_MINUTES_4H / 60} hours or less has no break. Staff on salary: no break taken off.`,
        `One break per person per day - the largest set on any of that day's places: each project's own setting (new projects start at ${PROJECT_BREAK_DEFAULT} minutes), and ${POINT_BREAK_MINUTES} minutes at the office, yard and trucks. It comes off the day's longest sign-in.`,
        "Signed in at two places at the same time (a truck and a site, say)? That time counts once, and both lines show \"overlap - counted once\".",
        "Each day is rounded once to the nearest quarter hour and shared across its lines, so the lines always add up to the day.",
        `Earlier weeks: ${dateText(breakRuleFrom(), false)} - ${dateText(dayBefore(break4hFrom()), false)} used the ${BREAK_OVER_MINUTES / 60}-hour rule (the break only on a day over ${BREAK_OVER_MINUTES / 60} hours, never taking it below ${BREAK_OVER_MINUTES / 60} - 5:10 counted 5.0, 6:00 counted 5.5). Before ${dateText(breakRuleFrom())} each sign-in lost its own break, each rounded on its own.`,
      ],
    },
    {
      // lib/signin.ts signedHours (null with no sign-out), STILL_ON_HOURS; lib/timesheets.ts lineIssues; lib/accounts/store.ts pendingForAccounts
      heading: "No sign-out",
      bullets: [
        "A sign-in with no sign-out counts no hours until the office puts in the sign-out time. It shows as \"no sign-out\".",
        `Someone signed in within the last ${STILL_ON_HOURS} hours shows as \"on site now\" instead.`,
        "Your To do lists the sign-ins from the last 2 weeks that never signed out.",
      ],
    },
    {
      // lib/travel/rules.ts (legHours, TRAVEL_CAP_HOURS, HOME_OFFER_HOURS, outRefusal); lib/travel/store.ts (regional jobs
      // only, endOutOnSignIn, startHome / arrive, editTravelLeg); lib/timesheets.ts (Travel column); lib/payroll/rules.ts TRAVEL_HOOK
      heading: "Travel (regional jobs)",
      bullets: [
        "Only for jobs on a project marked Regional - local jobs are exactly as before. Travel is its own column and is never added to site hours.",
        "Only people with their own supervisor or driver link record travel. Travel out: they tap Start travel on their phone; it ends when they sign in on site at that project. A phone can start travel after its owner signs in on a supervisor's QR on a regional job they're allocated to.",
        `Travel home: after signing out of a regional job they tap Travelling home (offered for ${HOME_OFFER_HOURS} hours after the sign-out), then Arrived.`,
        `Crew with no link record nothing: their travel is worked out from the driver they travelled with - a supervisor or driver who signed in on the same job within ${CREW_MATCH_MINUTES} minutes of them (out: the driver's truck QR sign-in up to their site sign-in, or their own Start travel; home: the driver's drive home). None found = "no driver found" (amber, nothing paid, never in the way of the approval) - the office can add the leg on Sign-ins (Add travel, with a reason).`,
        `Travel hours = start to end, to the nearest quarter hour, with no break taken off. A leg never ended, longer than ${TRAVEL_CAP_HOURS} hours, or running over one of the person's own sign-ins ("overlaps a sign-in - not paid", e.g. a Yard sign-in still open during the drive) counts no hours and is flagged - only the office can correct it, with a reason ("End yard sign-in when the truck left" does it in one tap). Until it's fixed, the Manager can't approve that week.`,
      ],
    },
    {
      // lib/travel/rules.ts (paidTravelHours, PASSENGER_LESS_HOURS, MODE_BUTTON, truckRefusal, modeMissing); lib/travel/store.ts
      // (startOut / startHome need the mode; onTruckNow; editTravelLeg "mode"); lib/timesheets.ts / lib/payroll/store.ts (Travel paid)
      heading: "How travel is paid",
      bullets: [
        "Truck driver: whoever drives the company truck signs in on the truck QR for the drive. That sign-in already counts their hours, so they don't use Start travel - the phone refuses travel while they're signed in on a truck.",
        `Passenger (a supervisor or driver riding along): before the leg starts they tap "${MODE_BUTTON.PASSENGER}". Their travel is paid ${PASSENGER_LESS_HOURS} hour less than the leg takes, once each way (out and home on their own): a 2-hour leg is paid 1 hour; a leg of 1 hour or less is paid nothing.`,
        `Own car or ute: they tap "${MODE_BUTTON.DRIVER_OWN_VEHICLE}". That counts as a driver - the leg is paid in full.`,
        `Crew riding along (no link): paid like a passenger - ${PASSENGER_LESS_HOURS} hour less than their driver's drive, each way. The box names the driver, e.g. "paid 1h (with Turori's truck)".`,
        "Each travel box, Payroll and the exports show both: e.g. \"Travel 2h · paid 1h (passenger)\"; the exports have a \"Travel paid\" column. \"mode not recorded\" (amber) is a leg from before the phone asked - no paid figure until the office sets it on Sign-ins (Fix, with a reason). A leg never ended, over 8 hours or over a sign-in is paid nothing. Hours only - never a dollar figure.",
      ],
    },
    {
      // lib/signin.ts signInRefusal (TONIGHT_FROM_HOUR, LAST_NIGHT_UNTIL_HOUR), shiftLabel; lib/shiftRollover.ts;
      // lib/tipRun/rules.ts (tipHours, TIP_CAP_HOURS, TIP_OFFER_HOURS, tipBlocks); lib/tipRun/store.ts; lib/timesheets.ts peopleOf
      heading: "Night shifts and tip runs",
      bullets: [
        "A night shift belongs to the day it starts: Thu 19 → Fri 20 counts every hour to Thu 19, after midnight included. Tonight's night shift takes sign-ins from 12 noon.",
        "Signed out of a night shift in the last 6 hours? A new sign-in asks \"Back on the same shift\" or \"This is a new shift\" - the answer is kept.",
        `Tip run (regional jobs only): after signing out of a regional shift (within ${TIP_OFFER_HOURS} hours) the driver taps Start tip run, then Tipped – finished - no second sign-in. It counts to that shift's day.`,
        `Tip run hours = start to end, to the nearest quarter hour, no break. They are worked hours: in the week total, with their own "Tip run" column. Never ended or over ${TIP_CAP_HOURS} hours counts nothing, is flagged, and the Manager can't approve the week until the office fixes it.`,
        // SR-005 (Ilies, 19 Nov 2026: option A) - lib/payroll/store.ts payTipRuns (the shift's pay item)
        "A tip run is paid at the same rate as the shift it follows (night shift = night rate, weekend = weekend rate).",
      ],
    },
    {
      // app/api/attendance/[id]/route.ts PATCH (Manager+, reason); lib/attendanceEdits.ts; lib/timesheets.ts changedByOffice; lib/signin.ts (posters)
      heading: "Changes and checks",
      bullets: [
        "Only the office (a Manager or Admin) can change a time, and they must give a reason. The old time, new time and reason are kept and shown as \"office changed\".",
        "Sign-ins from a site poster wait for the site supervisor to confirm them (\"to confirm\").",
      ],
    },
    {
      // lib/payroll/store.ts approveDay; lib/payroll/rules.ts dayState, canAccountsApprove, inPayRun;
      // app/api/timesheets/route.ts POST (approve / reopen); lib/attendanceEdits.ts (locked weeks)
      heading: "Approvals, in order",
      bullets: [
        "1. The site supervisor approves the crew's hours for each job and day on their link (\"Approve hours\"). Office, yard and truck sign-ins have no supervisor step.",
        "2. A Manager approves the week from the Monday after, once every sign-in has a sign-out and is confirmed, every regional travel leg is ended and under 8 hours, and every tip run is ended and under 6 hours. That locks it: its sign-ins can't change unless an Admin reopens the week, with a reason.",
        "3. Then you approve or query each person's week in Payroll. Staff can only be approved once the Manager has locked the week. The pay-run file has the employees you approved.",
      ],
    },
    {
      // components/timesheets/TimesheetGrid.tsx Entry (the amber box: noOut || pending || zero); lib/timesheets.ts
      // lineIssues (only no sign-out and to confirm hold up the Manager's approval - approvalBlockers)
      heading: "The notes on a sign-in: ones to sort",
      bullets: [
        "Each sign-in is a small box: the place, the in and out times and the hours. An amber box needs a look; a grey box is fine.",
        "\"no sign-out\" - they never signed out, so it counts no hours until the office puts the time in. Holds up the week's approval.",
        "\"to confirm\" - signed in on a site poster and waiting for the site supervisor to confirm it. Holds up the week's approval.",
        "\"check: 0h\" - signed in and out within a few minutes, so 0 hours. Usually a mis-tap; it doesn't hold anything up.",
      ],
    },
    {
      // components/timesheets/TimesheetGrid.tsx Entry; lib/signin.ts STILL_ON_HOURS; lib/dayHours.ts (break, overlap);
      // lib/attendanceEdits.ts (office changes); SiteAttendance.allocated (on the job's allocation when they signed in)
      heading: "The notes on a sign-in: information only",
      bullets: [
        `"on site now" - signed in within the last ${STILL_ON_HOURS} hours and not out yet. Not a problem.`,
        "\"less 30 min break\" (or another number) - the unpaid break taken off this line. Only one line a day has it, and never a salaried person's.",
        "\"overlap - counted once\" - signed in at two places at the same time; that time is counted once.",
        "\"office changed\" - the office changed a time. On a computer, hover over the box to see the reason; it's also in the export's Notes column.",
        "\"not allocated\" - they weren't on that job on the board when they signed in. The hours still count.",
      ],
    },
    {
      // lib/absence/rules.ts (timesheetDayCell, markedButSignedInText, absenceCsvNotes); lib/absence/store.ts (markAbsence,
      // cancelAbsence - locked weeks refuse); app/api/attendance/absence (guardOrCoordinator); TimesheetGrid.tsx AbsenceChip
      // 30 Nov 2026 (Ilies): the choices are Sick, Annual leave, Unpaid absence; "Not in" only on marks saved before.
      heading: "Sick, annual leave and unpaid absence",
      bullets: [
        "The office (a Manager, an Admin or the project coordinator) can mark someone on the board that day as \"Sick\", \"Annual leave\" or \"Unpaid absence\" - up to 14 days back, or for tomorrow. Marks made before 30 November 2026 may say \"Not in\".",
        // NI-001 a / b (Ilies approved 23 Nov 2026)
        "A mark can have a short note for the office (e.g. rang in at 6am - no medical details). The note shows on screen only - never in an export.",
        "A grey \"Sick\", \"Annual leave\" or \"Unpaid absence\" box on a day is a label only - \"no hours\". It never adds hours or pay (annual leave included). The export has it as its own line with no hours.",
        "\"Marked Sick but signed in\" (amber; or Annual leave / Unpaid absence) - marked off, but they signed in that day too. The sign-in's hours count; the office checks which is right.",
        "Marks can't be added or undone in a locked week. An undone mark is kept, with who undid it and why.",
      ],
    },
    {
      // components/timesheets/TimesheetGrid.tsx (TravelChip TRAVEL_FLAG, AccountsNote, WholeWeek); app/accounts/timesheets/page.tsx (tiles, banner)
      heading: "Travel boxes and the week",
      bullets: [
        "A blue box is regional travel (\"Travel out\" or \"Travel home\") with its paid hours under it (\"paid 1h (passenger)\"). \"on the way\" = still travelling; \"never ended - no hours\", \"over 8h - not counted\" and \"overlaps a sign-in - not paid\" turn it amber and need the office; \"no driver found\" is amber too but never holds up the week; \"2 drivers possible\" is information only.",
        "A purple \"Tip run\" box is a regional tip run (worked hours). \"on the go\" = not finished yet; \"never ended - no hours\" and \"over 6h - not counted\" turn it amber and need the office.",
        "\"Draft\" means a Manager hasn't approved the week yet; \"Locked\" means they have. \"Need sorting\" counts the amber sign-ins, travel legs and tip runs.",
        "On a locked week, \"N sign-ins differ from what was approved\" means a time changed after the lock - the office would need to reopen the week.",
        "Under a name: \"Approved by accounts\" or \"Accounts query\" is your own decision in Payroll. In By site, \"Week, all places\" is that person's whole week.",
      ],
    },
    {
      // app/api/accounts/timesheets/export/route.ts; lib/timesheets.ts timesheetCsv
      heading: "Export",
      bullets: [
        "Export downloads the week as a spreadsheet - hours only, one line per sign-in, tip run and travel leg, plus each person's week total. A tip run's hours are in Hours and again in \"Of which tip run (h)\". A travel leg's hours are in \"Travel (h)\" and its paid hours in \"Travel paid (h)\", with Passenger / Own vehicle (or the driver, for crew riding along) in Notes.",
        "A locked week exports exactly what the Manager approved. A week not locked yet is marked DRAFT.",
      ],
    },
  ],
};

export async function noticeSeen(userId: string, notice = TIMESHEETS_NOTICE) {
  return !!(await prisma.noticeSeen.findUnique({ where: { userId_notice: { userId, notice } } }));
}

// "Got it": the first press records it; later presses change nothing (the row is never updated).
export async function markNoticeSeen(userId: string, notice = TIMESHEETS_NOTICE) {
  const row = await prisma.noticeSeen.upsert({ where: { userId_notice: { userId, notice } }, create: { userId, notice }, update: {} });
  return { seenAt: row.seenAt.toISOString() };
}

// ---------- the export ----------

// The same spreadsheet the Managers' "Export for accounts" makes (timesheetCsv), with any dollar figure taken out of
// the free text (a name, a site, an office change's reason), then the payroll file check: no $, BSB, TFN, ABA or
// rates. Null when it still fails - the route then refuses rather than send it.
// Only "$"-led amounts go (so "12 Grand Pde" or "5 Tonne Excavator" stay as they are).
export const AMOUNT_REMOVED = "(amount removed)";
export const noDollar = (s: string) => s.replace(/[$＄﹩]\s?\d(?:[\d,]*\d)?(?:\.\d+)?/g, AMOUNT_REMOVED);
const noDollarOrNull = (s: string | null) => (s == null ? null : noDollar(s));

export function accountsTimesheetCsv(weekStart: string, lines: TimesheetLine[], approval: { approvedBy: string; approvedAt: Date } | null, travel: TravelLine[] = [], tipRuns: TipRunLine[] = [], absences: AbsenceLine[] = []): string | null {
  const clean = lines.map((l) => ({ ...l, name: noDollar(l.name), role: noDollarOrNull(l.role), site: noDollar(l.site), changedByOffice: noDollarOrNull(l.changedByOffice) }));
  const cleanTravel = travel.map((t) => ({ ...t, name: noDollar(t.name), role: noDollarOrNull(t.role), site: noDollar(t.site), changedByOffice: noDollarOrNull(t.changedByOffice), via: noDollarOrNull(t.via ?? null) }));
  const cleanTips = tipRuns.map((r) => ({ ...r, name: noDollar(r.name), role: noDollarOrNull(r.role), site: noDollar(r.site), changedByOffice: noDollarOrNull(r.changedByOffice) }));
  // Sick / Not in (23 Nov 2026): the marker, with any amount taken out of the note (refused at entry anyway).
  const cleanAbsences = absences.map((a) => ({ ...a, name: noDollar(a.name), role: noDollarOrNull(a.role), note: noDollarOrNull(a.note), by: noDollar(a.by) }));
  const csv = timesheetCsv(weekStart, clean, approval && { approvedBy: noDollar(approval.approvedBy), approvedAt: approval.approvedAt }, cleanTravel, { tipRuns: cleanTips, absences: cleanAbsences });
  return fileIsSafe(csv) ? csv : null;
}
