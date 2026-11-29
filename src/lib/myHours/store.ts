// "My hours" (30 Nov 2026) - the database side. Read-only: nothing here writes anything.
//   - who a phone may read: a CONFIRMED, not removed sign-in this phone itself made (lib/myHours/rules.ts claimable);
//   - the week: the Timesheets page's own row for a register person (lib/timesheets.ts timesheetWeek - the approved
//     snapshot once locked) or the labour hire timesheet's for a hire worker (lib/labourHire/load.ts labourHireWeek),
//     plus the week's lock and the person's latest PayWeekReview. Never a second calculation.
import { prisma } from "../prisma";
import { personKeyFor } from "../dayHours";
import { makeHoursPass, validDeviceId } from "../signin";
import { todaySydney } from "../today";
import { activeApproval, timesheetWeek, weekDates, weekStartOf } from "../timesheets";
import { labourHireWeek } from "../labourHire/load";
import { aliasMap, resolveCompany, workerKey } from "../labourHire/rules";
import { nameWithoutAmounts } from "../dailyLog/money";
import { CLAIM_DAYS, SCAN_METHODS, claimable, hireOfPass, isHirePass, myWeek, passKeyFor, personKeyOfPass, type MyWeek } from "./rules";

const DAY_MS = 86_400_000;
const scanWhere = { status: "CONFIRMED", removedAt: null, signInMethod: { in: [...SCAN_METHODS] } };

// The phone's scan sign-ins of this person (most recent first): a register person by id, a hire worker by the tidied
// name + company (rows of this phone only, so the list stays small).
async function scansOf(passKey: string, deviceId: string, since?: Date) {
  const personKey = personKeyOfPass(passKey);
  const rows = await prisma.siteAttendance.findMany({
    where: { ...scanWhere, deviceId, ...(isHirePass(passKey) ? { resourceId: null } : { resourceId: personKey }), ...(since ? { signInAt: { gte: since } } : {}) },
    orderBy: { signInAt: "desc" },
    take: 200,
    select: { status: true, removedAt: true, signInMethod: true, deviceId: true, signInAt: true, resourceId: true, workerName: true, company: true },
  });
  return rows.filter((r) => personKeyFor(r.resourceId, r.workerName, r.company) === personKey);
}

// A pass for the sign-in just saved (the sign-in reply): only when it counts straight away - the supervisor's QR or an
// office / yard / truck point (a site poster's waits for the supervisor; the phone claims it after). Never throws.
export function passForSignIn(who: { resourceId: string | null; workerName: string; company: string | null }, deviceId: string | null, confirmed: boolean) {
  try {
    if (!confirmed || !validDeviceId(deviceId)) return {};
    const passKey = passKeyFor(who.resourceId ? { resourceId: who.resourceId } : { hire: { name: who.workerName, company: who.company ?? "" } });
    const made = passKey ? makeHoursPass(passKey, deviceId) : null;
    return made ? { hoursPass: made } : {};
  } catch {
    return {};
  }
}

// A claim (the sign-in screen asks once it knows who the phone is): the pass, when this phone made a CONFIRMED, not
// removed scan sign-in of that person in the last CLAIM_DAYS days - e.g. a poster sign-in the supervisor confirmed later.
export async function claimHoursPass(me: unknown, deviceId: unknown) {
  const passKey = passKeyFor(me);
  if (!passKey || !validDeviceId(deviceId)) return null;
  const now = new Date();
  const rows = await scansOf(passKey, deviceId, new Date(now.getTime() - CLAIM_DAYS * DAY_MS));
  if (!rows.some((r) => claimable(r, deviceId, now))) return null;
  return makeHoursPass(passKey, deviceId);
}

// Every time the hours are read: the phone still has at least one CONFIRMED, not removed scan sign-in of this person
// (a removed or rejected one no longer counts - if that was the only one, the pass stops working). Any age.
export async function passStillGood(passKey: string, deviceId: string) {
  return (await scansOf(passKey, deviceId)).length > 0;
}

const currentWeek = () => weekStartOf(todaySydney());
const clean = (s: string) => nameWithoutAmounts(s) || "Site";

// The person's week as the phone shows it. null = no such person (a register person gone from the register).
export async function myWeekFor(passKey: string, weekStart: string, deviceId: string): Promise<MyWeek | null> {
  const dates = weekDates(weekStart);
  const base = { weekStart, dates, currentWeekStart: currentWeek(), clean };
  const personKey = personKeyOfPass(passKey);
  if (!isHirePass(passKey)) {
    const r = await prisma.resource.findUnique({ where: { id: personKey }, select: { name: true, type: true } });
    if (!r || r.type !== "PERSONNEL") return null;
    // Exactly the Timesheets page's week: its person row (the approved snapshot once the week is locked) and its
    // accounts' latest decision per person.
    const w = await timesheetWeek(weekStart);
    return myWeek({ ...base, name: clean(r.name) || "You", person: w.people.find((p) => p.resourceId === personKey), hire: false, locked: !!w.approval, review: w.accounts[personKey]?.status ?? null });
  }
  const hire = hireOfPass(passKey);
  if (!hire) return null;
  // Exactly the labour hire timesheet's week (its grouping: the company through the office's mappings, the name tidied).
  const [w, approval, reviews] = await Promise.all([
    labourHireWeek(weekStart, "all"),
    activeApproval(weekStart),
    import("../payroll/store").then((m) => m.accountsStatusForWeek(weekStart)),
  ]);
  const group = `${resolveCompany(hire.company, aliasMap(w.aliases))}|${workerKey(hire.name)}`;
  const person = w.people.find((p) => p.resourceId === group);
  const typed = person?.name ?? (await scansOf(passKey, deviceId))[0]?.workerName ?? hire.name;
  return myWeek({ ...base, name: clean(typed) || "You", person, hire: true, locked: !!approval, review: reviews[personKey]?.status ?? null });
}
export { currentWeek };
