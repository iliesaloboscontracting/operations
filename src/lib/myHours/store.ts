// "My hours" (30 Nov 2026) - the database side. Read-only: nothing here writes anything.
//   - who a phone may read: a Labour-register person (any engagement, pay basis or category - Ilies: "Anyone within the
//     system is considered Lobos staff"), from a not removed, allocated sign-in this phone made on a supervisor's live QR,
//     on a phone that hasn't signed in more than 2 people in 30 days (lib/myHours/rules.ts - Ilies: "supervisor QR only
//     for the hours pass", "approve MH-002"). Typed-name labour hire: never.
//   - the week: the Timesheets page's own row (lib/timesheets.ts timesheetWeek - the approved snapshot once locked) and
//     the person's latest PayWeekReview. Never a second calculation.
import { createHash } from "crypto";
import { prisma } from "../prisma";
import { makeHoursPass, validDeviceId } from "../signin";
import { todaySydney } from "../today";
import { timesheetWeek, weekDates, weekStartOf } from "../timesheets";
import { nameWithoutAmounts } from "../dailyLog/money";
import { personKeyFor } from "../dayHours";
import {
  CLAIM_DAYS, DEVICE_PEOPLE_DAYS, PASS_METHOD, claimable, mayGetPass, myWeek, passKeyFor, passSignIn, resourceIdOfPass, ticketAllows, tooManyPeopleOnPhone,
  type MyWeek, type TicketPeople,
} from "./rules";

const DAY_MS = 86_400_000;

// The phone's allocated supervisor-QR sign-ins of this register person (most recent first) - MH-002 (a).
const qrSignIns = async (resourceId: string, deviceId: string, since?: Date) =>
  (await prisma.siteAttendance.findMany({
    where: { resourceId, deviceId, status: "CONFIRMED", removedAt: null, signInMethod: PASS_METHOD, allocated: true, ...(since ? { signInAt: { gte: since } } : {}) },
    orderBy: { signInAt: "desc" },
    take: 50,
    select: { status: true, removedAt: true, signInMethod: true, deviceId: true, allocated: true, signInAt: true },
  })).filter((r) => passSignIn(r, deviceId));

// MH-002 (b): everyone this phone signed in on a supervisor's QR in the last 30 days (any status - an office removal
// doesn't make a shared phone single again), as person keys.
async function phonePeople(deviceId: string, now = new Date()) {
  const rows = await prisma.siteAttendance.findMany({
    where: { deviceId, signInMethod: PASS_METHOD, signInAt: { gte: new Date(now.getTime() - DEVICE_PEOPLE_DAYS * DAY_MS) } },
    select: { resourceId: true, workerName: true, company: true },
    take: 500,
  });
  return rows.map((r) => personKeyFor(r.resourceId, r.workerName, r.company));
}

// MH-010: the different people each scan's ticket has given a pass to (lib/myHours/rules.ts ticketAllows), keyed by the
// ticket's sha256 - the ticket itself is never kept. In memory (a restart forgets it - a ticket lives 15 minutes anyway).
const g = globalThis as unknown as { __myHoursTicketPeople?: TicketPeople };
const ticketPeople = (g.__myHoursTicketPeople ??= new Map());
const ticketHash = (ticket: string) => createHash("sha256").update(ticket).digest("hex");

// A pass for the sign-in just saved (the sign-in reply): a register person's ALLOCATED sign-in on a supervisor's live QR,
// from a phone that hasn't signed in more than 2 people in 30 days (lib/myHours/rules.ts mayGetPass), on a scan's ticket
// that hasn't already given passes to 2 other people (MH-010) - never an office / yard / truck point, a site poster
// (confirmed or not) or a typed-name hire worker. Never throws; the sign-in is saved before this either way.
export async function passForSignIn(signIn: { resourceId: string | null; allocated: boolean }, deviceId: string | null, method: string, ticket: unknown) {
  try {
    const base = { method, resourceId: signIn.resourceId, deviceIdOk: validDeviceId(deviceId), allocated: signIn.allocated };
    if (typeof ticket !== "string" || !ticket || !mayGetPass({ ...base, phonePeople: [] })) return {}; // nothing to look up
    if (!mayGetPass({ ...base, phonePeople: await phonePeople(deviceId!) })) return {};
    if (!ticketAllows(ticketPeople, ticketHash(ticket), signIn.resourceId!)) return {};
    const passKey = passKeyFor({ resourceId: signIn.resourceId });
    const made = passKey ? makeHoursPass(passKey, deviceId!) : null;
    return made ? { hoursPass: made } : {};
  } catch {
    return {};
  }
}

// A claim (the sign-in screen asks once it knows who the phone is): the pass, when this phone made an allocated, not
// removed supervisor-QR sign-in of that register person in the last CLAIM_DAYS days (a renewal, or a phone that lost its
// pass) and hasn't signed in more than 2 people in 30 days (MH-002).
export async function claimHoursPass(me: unknown, deviceId: unknown) {
  const passKey = passKeyFor(me);
  const resourceId = passKey ? resourceIdOfPass(passKey) : null;
  if (!passKey || !resourceId || !validDeviceId(deviceId)) return null;
  const now = new Date();
  const rows = await qrSignIns(resourceId, deviceId, new Date(now.getTime() - CLAIM_DAYS * DAY_MS));
  if (!rows.some((r) => claimable(r, deviceId, now))) return null;
  if (tooManyPeopleOnPhone(await phonePeople(deviceId, now), resourceId)) return null;
  return makeHoursPass(passKey, deviceId);
}

// Every time the hours are read: the phone still has at least one allocated, not removed supervisor-QR sign-in of this
// person (a removed or rejected one no longer counts - if that was the only one, the pass stops working). Any age - the
// pass's own 120 days set how long it lasts. A pass already given keeps working when the phone later signs in others.
export async function passStillGood(passKey: string, deviceId: string) {
  const resourceId = resourceIdOfPass(passKey);
  return !!resourceId && (await qrSignIns(resourceId, deviceId)).length > 0;
}

export const currentWeek = () => weekStartOf(todaySydney());
const clean = (s: string) => nameWithoutAmounts(s) || "Site";

// The person's week as the phone shows it. null = not a register person (gone from the register, or not PERSONNEL).
export async function myWeekFor(passKey: string, weekStart: string): Promise<MyWeek | null> {
  const resourceId = resourceIdOfPass(passKey);
  if (!resourceId) return null;
  const r = await prisma.resource.findUnique({ where: { id: resourceId }, select: { name: true, type: true } });
  if (!r || r.type !== "PERSONNEL") return null;
  // Exactly the Timesheets page's week: its person row (the approved snapshot once the week is locked) and accounts'
  // latest decision per person.
  const w = await timesheetWeek(weekStart);
  return myWeek({
    name: clean(r.name) || "You", weekStart, dates: weekDates(weekStart), currentWeekStart: currentWeek(), clean,
    person: w.people.find((p) => p.resourceId === resourceId), locked: !!w.approval, review: w.accounts[resourceId]?.status ?? null,
  });
}
