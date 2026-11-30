// Phone binding - the database side (rules: lib/phoneLock/rules.ts). One PhoneBinding row per phone holds its current
// owner; PhoneBindingEvent keeps every change (append-only). Nothing here deletes anything.
//
// A phone with no row yet (every phone in use before 30 Nov 2026) takes its owner from its sign-ins the first time it is
// used: the most CONFIRMED phone sign-ins on it in the last 60 days, ties to the most recent (rules.ts deriveOwner) -
// the row is written then (source HISTORY). Until then the Phones list works it out the same way, without writing.
//
// A PENDING phone (a known person's new phone) is settled whenever it, or its person, is looked at: its sign-in
// confirmed -> the phone is theirs and their other phones are let go (REPLACED); rejected / removed -> the phone is let
// go (NOT_CONFIRMED). No confirm path (supervisor link, office edit, removal) has to know about phones.
import { Prisma, type PhoneBinding } from "@prisma/client";
import { prisma } from "../prisma";
import {
  PHONE_DAYS, PHONE_METHODS, canonPhoneKey, decidePhone, deriveOwner, heldForPhone, maskDevice, pendingOutcome, phoneKeyOf, phoneLockOn, refusalText, validDevice,
  type AskFor, type PhoneDecision,
} from "./rules";

const DAY_MS = 86_400_000;
type Who = { resourceId: string | null; workerName: string; company: string | null };
type Owner = { personKey: string; name: string | null; pending?: boolean; row: PhoneBinding | null };
const SYSTEM = "Operations (phone binding)";
const since = (now: Date) => new Date(now.getTime() - PHONE_DAYS * DAY_MS);
const confirmedPhoneSignIns = (now: Date) => ({
  status: "CONFIRMED", removedAt: null, signInMethod: { in: [...PHONE_METHODS] }, signInAt: { gte: since(now) },
});
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const event = (data: { deviceId: string; action: string; personKey?: string | null; name?: string | null; attendanceId?: string | null; reason?: string | null; by?: string }) =>
  prisma.phoneBindingEvent.create({ data: { by: SYSTEM, ...data } });

// ---------- who owns a phone ----------

// The owner from the phone's sign-ins (no row yet). Read-only.
async function ownerFromSignIns(deviceId: string, now: Date) {
  const rows = await prisma.siteAttendance.findMany({
    where: { deviceId, ...confirmedPhoneSignIns(now) },
    select: { resourceId: true, workerName: true, company: true, signInAt: true },
    orderBy: { signInAt: "desc" },
    take: 500,
  });
  return deriveOwner(rows.map((r) => ({ personKey: phoneKeyOf(r), name: r.workerName, signInAt: r.signInAt })));
}

// A PENDING phone as it stands now (see the top). Returns the row after.
// opts.inUse (PL-001 rework): the person's own phone that is being used right now (the use that triggered this look) -
// a confirmed hold then never takes their phone away.
async function settle(row: PhoneBinding, now: Date, opts: { inUse?: string } = {}): Promise<PhoneBinding> {
  if (row.status !== "PENDING") return row;
  // Its held sign-ins since it went PENDING (the first, and any it made while still waiting).
  const held = await prisma.phoneBindingEvent.findMany({
    where: { deviceId: row.deviceId, action: "NEW_PHONE", attendanceId: { not: null }, ...(row.boundAt ? { at: { gte: new Date(row.boundAt.getTime() - 60_000) } } : {}) },
    select: { attendanceId: true, at: true },
    orderBy: { at: "asc" },
    take: 50,
  });
  const ids = [...new Set([row.pendingAttendanceId, ...held.map((e) => e.attendanceId)].filter((x): x is string => !!x))];
  const atts = await prisma.siteAttendance.findMany({ where: { id: { in: ids } }, select: { id: true, status: true, removedAt: true } });
  let outcome: "CONFIRMED" | "NOT_CONFIRMED" | "WAITING" = pendingOutcome(ids.map((id) => atts.find((a) => a.id === id) ?? null));
  if (outcome === "WAITING") return row;
  // PL-001 (Ilies approved 30 Nov 2026): a confirmed hold moves the person to this phone only if their own phone hasn't
  // been used since the hold - otherwise this was someone else's browser (their real phone is still in use): let it go.
  const stillInUse = outcome === "CONFIRMED" && !!row.personKey
    && ((!!opts.inUse && opts.inUse !== row.deviceId) || (await ownPhoneUsedSince(row.personKey, row.deviceId, held[0]?.at ?? row.boundAt ?? now, now)));
  if (stillInUse) outcome = "NOT_CONFIRMED";
  const data = outcome === "CONFIRMED"
    ? { status: "BOUND", pendingAttendanceId: null, lastUsedAt: now }
    : { status: "RELEASED", personKey: null, name: null, source: "RELEASED", pendingAttendanceId: null };
  // Only once (another request may be settling it too).
  const done = await prisma.phoneBinding.updateMany({ where: { id: row.id, status: "PENDING", personKey: row.personKey }, data });
  if (done.count === 1) {
    await event({
      deviceId: row.deviceId, action: outcome === "CONFIRMED" ? "CONFIRMED" : "NOT_CONFIRMED", personKey: row.personKey, name: row.name, attendanceId: row.pendingAttendanceId,
      reason: outcome === "CONFIRMED" ? "The new-phone sign-in was confirmed - the phone is theirs"
        : stillInUse ? "their own phone is still in use" : "The new-phone sign-in wasn't confirmed - the phone is free again",
    });
    if (outcome === "CONFIRMED" && row.personKey) await letGoOtherPhones(row.personKey, row.deviceId, now);
  }
  return (await prisma.phoneBinding.findUnique({ where: { id: row.id } })) ?? row;
}

// PL-001: the person's own phone was used after `since` (the hold) - another BOUND phone of theirs last used after it, or
// a confirmed phone sign-in of theirs on another device after it.
async function ownPhoneUsedSince(personKey: string, deviceId: string, since: Date, now: Date): Promise<boolean> {
  if (await prisma.phoneBinding.count({ where: { personKey, status: "BOUND", deviceId: { not: deviceId }, lastUsedAt: { gt: since } } })) return true;
  const isRegister = personKey.startsWith("R:");
  const rows = await prisma.siteAttendance.findMany({
    where: { ...confirmedPhoneSignIns(now), deviceId: { not: deviceId }, signInAt: { gt: since }, ...(isRegister ? { resourceId: personKey.slice(2) } : { resourceId: null }) },
    select: { deviceId: true, resourceId: true, workerName: true, company: true },
    take: isRegister ? 50 : 3000,
  });
  return rows.some((r) => !!r.deviceId && phoneKeyOf(r) === personKey);
}

// The person moved to a new phone (its sign-in confirmed): every other phone of theirs is let go (REPLACED) - rows, and
// phones that are theirs only by their sign-ins (a RELEASED row is written for those, so they stop counting as theirs).
async function letGoOtherPhones(personKey: string, keepDevice: string, now: Date) {
  const rows = await prisma.phoneBinding.findMany({ where: { personKey, status: { in: ["BOUND", "PENDING"] }, deviceId: { not: keepDevice } }, take: 50 });
  for (const r of rows) {
    const done = await prisma.phoneBinding.updateMany({ where: { id: r.id, personKey, status: r.status }, data: { status: "RELEASED", personKey: null, name: null, source: "RELEASED", pendingAttendanceId: null } });
    if (done.count === 1) await event({ deviceId: r.deviceId, action: "REPLACED", personKey, name: r.name, reason: "They moved to a new phone" });
  }
  for (const d of await signInDevicesOf(personKey, keepDevice, now)) {
    if (await prisma.phoneBinding.findUnique({ where: { deviceId: d }, select: { id: true } })) continue;
    const o = await ownerFromSignIns(d, now);
    if (o?.personKey !== personKey) continue;
    try {
      await prisma.phoneBinding.create({ data: { deviceId: d, status: "RELEASED", source: "RELEASED" } });
      await event({ deviceId: d, action: "REPLACED", personKey, name: o.name, reason: "They moved to a new phone" });
    } catch (e) {
      if (!isUnique(e)) throw e; // someone else just wrote it - leave theirs
    }
  }
}

// The phones this person signed in on themselves (confirmed, last 60 days), except one. At most 10.
async function signInDevicesOf(personKey: string, exceptDevice: string | null, now: Date): Promise<string[]> {
  const isRegister = personKey.startsWith("R:");
  const rows = await prisma.siteAttendance.findMany({
    where: {
      ...confirmedPhoneSignIns(now), deviceId: { not: null },
      ...(isRegister ? { resourceId: personKey.slice(2) } : { resourceId: null }),
    },
    select: { deviceId: true, resourceId: true, workerName: true, company: true },
    orderBy: { signInAt: "desc" },
    take: isRegister ? 500 : 3000, // hire: matched by their tidied keys below (punctuation / company spellings)
  });
  const out: string[] = [];
  for (const r of rows) {
    if (!r.deviceId || r.deviceId === exceptDevice || !validDevice(r.deviceId) || out.includes(r.deviceId)) continue;
    if (phoneKeyOf(r) !== personKey) continue;
    out.push(r.deviceId);
    if (out.length >= 10) break;
  }
  return out;
}

// The phone's current owner: its row (BOUND / PENDING - after settling), nobody (RELEASED), or - no row yet - its sign-ins.
// whoKey: the person this phone is being used for right now. PL-012 (Ilies approved 1 Dec 2026): only the owner's own
// use counts as "in use" - someone else tried on the phone (and refused) never cancels the owner's confirmed new phone.
async function ownerOf(deviceId: string, now: Date, whoKey: string): Promise<Owner | null> {
  let row = await prisma.phoneBinding.findUnique({ where: { deviceId } });
  if (row) {
    row = await settle(row, now);
    // The owner may have moved to another phone since (a PENDING one of theirs confirmed elsewhere). PL-001 rework: this
    // phone, BOUND to them, is being used right now - so a confirmed hold elsewhere doesn't take it away.
    const inUse = row.status === "BOUND" && canonPhoneKey(row.personKey ?? "") === canonPhoneKey(whoKey) ? { inUse: deviceId } : {};
    if (row.personKey && (await settlePersonPending(row.personKey, deviceId, now, inUse))) row = (await prisma.phoneBinding.findUnique({ where: { deviceId } })) ?? row;
    return row.status === "RELEASED" || !row.personKey ? null : { personKey: row.personKey, name: row.name, pending: row.status === "PENDING", row };
  }
  const o = await ownerFromSignIns(deviceId, now);
  // Theirs by its sign-ins (no row yet) and being used right now: the same.
  if (o && o.personKey === whoKey) await settlePersonPending(o.personKey, deviceId, now, { inUse: deviceId });
  return o ? { ...o, row: null } : null;
}
// Settles the person's other PENDING phones; true when one of them was confirmed (their phones changed).
async function settlePersonPending(personKey: string, exceptDevice: string, now: Date, opts: { inUse?: string } = {}): Promise<boolean> {
  const rows = await prisma.phoneBinding.findMany({ where: { personKey, status: "PENDING", deviceId: { not: exceptDevice } }, take: 10 });
  let moved = false;
  for (const r of rows) if ((await settle(r, now, opts)).status === "BOUND") moved = true;
  return moved;
}

// Whether the person already has a phone of their own, other than this one: a row bound (or pending) to them, or a phone
// they signed in on that is theirs by its sign-ins (no row - a row for someone else, or RELEASED, means it isn't theirs).
async function hasOtherPhone(personKey: string, deviceId: string, now: Date): Promise<boolean> {
  await settlePersonPending(personKey, deviceId, now);
  if (await prisma.phoneBinding.count({ where: { personKey, status: { in: ["BOUND", "PENDING"] }, deviceId: { not: deviceId } } })) return true;
  for (const d of await signInDevicesOf(personKey, deviceId, now)) {
    if (await prisma.phoneBinding.findUnique({ where: { deviceId: d }, select: { id: true } })) continue;
    if ((await ownerFromSignIns(d, now))?.personKey === personKey) return true;
  }
  return false;
}

// ---------- the sign-in route ----------

export type PhoneCheck = { decision: PhoneDecision; deviceId: string | null; who: string; owner: Owner | null };

// Before a phone sign-in / sign-out / status: what this phone may do for this person. Writes only to settle a PENDING one.
// Hire keys written before 1 Dec 2026 carried the company ("H:<name>|<company>"); today's key is the name only. Before
// any phone is looked at, any old ones are written in today's form (the event history keeps what it said at the time):
// a quick read each time (PH-003 - so it is checked end to end and heals itself), the write only when one is found.
// Nothing else changes; a failure is logged and tried again next time. ("H:~..." keys - PH-002 - never hold a "|".)
async function tidyLegacyKeys() {
  try {
    const old = await prisma.$queryRaw<{ n: bigint | number }[]>`SELECT COUNT(*) AS n FROM "PhoneBinding" WHERE "personKey" LIKE 'H:%|%'`;
    if (!Number(old[0]?.n ?? 0)) return;
    await prisma.$executeRaw`UPDATE "PhoneBinding" SET "personKey" = substr("personKey", 1, instr("personKey", '|') - 1) WHERE "personKey" LIKE 'H:%|%'`;
  } catch (e) {
    console.error("phoneLock: tidying old hire keys failed", e instanceof Error ? e.name : "error");
  }
}

export async function checkPhone(deviceId: string | null, who: Who, now = new Date()): Promise<PhoneCheck> {
  await tidyLegacyKeys();
  const key = phoneKeyOf(who);
  if (!phoneLockOn()) return { decision: { kind: "OFF" }, deviceId, who: key, owner: null };
  if (!validDevice(deviceId)) return { decision: { kind: "NO_DEVICE" }, deviceId: null, who: key, owner: null };
  const owner = await ownerOf(deviceId, now, key);
  const other = owner ? false : await hasOtherPhone(key, deviceId, now);
  return { decision: decidePhone({ on: true, deviceOk: true, owner, who: key, hasOtherPhone: other }), deviceId, who: key, owner };
}
// The refusal's words (owner's first name only), or null.
export const phoneRefusal = (c: PhoneCheck, a: AskFor) => (c.decision.kind === "REFUSE" ? refusalText(c.decision.ownerName, a) : null);
export const phoneHeld = (c: PhoneCheck) => heldForPhone(c.decision);

// After the sign-in / sign-out is saved (attendanceId): the phone's binding. Never throws - the sign-in already stands.
// Returns true when the phone turned out to be someone else's a moment ago (two people on one fresh phone at once):
// that sign-in has been set TO_CONFIRM for the supervisor / office.
// PL-002 (Ilies approved 30 Nov 2026): a sign-OUT never creates or moves a binding - the owner's phone is only marked
// used, and a held sign-out gets its hold event (so the supervisor / office see why) and nothing else.
export async function bindPhone(c: PhoneCheck, attendanceId: string, name: string, now = new Date(), on: "IN" | "OUT" = "IN"): Promise<boolean> {
  try {
    const d = c.decision;
    if (d.kind === "NO_DEVICE") {
      if (phoneLockOn()) await event({ deviceId: "none", action: "NO_DEVICE", attendanceId, personKey: c.who, name, reason: "No usable device id - held for the supervisor / office" });
      return false;
    }
    if (!c.deviceId || (d.kind !== "OWNER" && d.kind !== "OWNER_PENDING" && d.kind !== "FIRST" && d.kind !== "NEW_PHONE")) return false;
    const deviceId = c.deviceId;
    if (on === "OUT") {
      if (d.kind === "OWNER" && c.owner?.row) await prisma.phoneBinding.update({ where: { id: c.owner.row.id }, data: { lastUsedAt: now } });
      // PL-011 (Ilies approved 1 Dec 2026): the owner of a phone that is theirs only by its sign-ins (no row yet) signing
      // out on it - written down now (BOUND, HISTORY, used now), as a sign-in does. Ownership doesn't move: it's theirs.
      if (d.kind === "OWNER" && !c.owner?.row) await recordHistoryOwner(c, deviceId, attendanceId, name, now);
      if (d.kind === "NEW_PHONE" || d.kind === "OWNER_PENDING") {
        // PL-010: its own action - flagged like a held sign-in, but never counted towards settling the pending phone.
        await event({ deviceId, action: "NEW_PHONE_OUT", personKey: c.who, name, attendanceId, reason: "Signed out from a new phone - held for the supervisor / office (a sign-out never sets up a phone)" });
      }
      return false;
    }
    if (d.kind === "OWNER_PENDING") {
      // Still waiting: this one is held too, and confirming any of them makes the phone theirs.
      if (c.owner?.row) await prisma.phoneBinding.update({ where: { id: c.owner.row.id }, data: { lastUsedAt: now } });
      await event({ deviceId, action: "NEW_PHONE", personKey: c.who, name, attendanceId, reason: "Signed in again on the new phone while it waits to be confirmed" });
      return false;
    }
    if (d.kind === "OWNER") {
      if (c.owner?.row) {
        await prisma.phoneBinding.update({ where: { id: c.owner.row.id }, data: { lastUsedAt: now } });
        return false;
      }
      // Theirs by its sign-ins: written down now.
      await recordHistoryOwner(c, deviceId, attendanceId, name, now);
      return false;
    }
    const pending = d.kind === "NEW_PHONE";
    const data = {
      personKey: c.who, name, status: pending ? "PENDING" : "BOUND", source: pending ? "NEW_PHONE" : "FIRST_SIGN_IN",
      pendingAttendanceId: pending ? attendanceId : null, boundAt: now, lastUsedAt: now,
    };
    let won = false;
    const released = await prisma.phoneBinding.findUnique({ where: { deviceId }, select: { id: true, status: true } });
    if (released) {
      won = released.status === "RELEASED" && (await prisma.phoneBinding.updateMany({ where: { id: released.id, status: "RELEASED" }, data })).count === 1;
    } else {
      try {
        await prisma.phoneBinding.create({ data: { deviceId, ...data } });
        won = true;
      } catch (e) {
        if (!isUnique(e)) throw e;
      }
    }
    if (won) {
      await event({
        deviceId, action: pending ? "NEW_PHONE" : "BOUND", personKey: c.who, name, attendanceId,
        reason: pending ? "A new phone for someone who already has one - waiting for the supervisor / office to confirm" : "The first person it signed in",
      });
      return false;
    }
    // PL-003 (Ilies approved 30 Nov 2026): a held new-phone sign-in that lost the race to write the row (two at the same
    // moment) still gets its NEW_PHONE event - flagged, and never in "Confirm all".
    if (pending) await event({ deviceId, action: "NEW_PHONE", personKey: c.who, name, attendanceId, reason: "A new phone, signed in at the same moment as another - waiting for the supervisor / office to confirm" });
    // Someone else got this phone a moment ago: unless it's this same person, the sign-in waits to be confirmed.
    const now2 = await prisma.phoneBinding.findUnique({ where: { deviceId }, select: { personKey: true } });
    if (now2?.personKey && canonPhoneKey(now2.personKey) === canonPhoneKey(c.who)) return false;
    if (pending) return false; // already held TO_CONFIRM, and flagged above
    await prisma.siteAttendance.update({ where: { id: attendanceId }, data: { status: "TO_CONFIRM" } });
    await event({ deviceId, action: "AT_ONCE", personKey: c.who, name, attendanceId, reason: "Two people signed in on this fresh phone at the same moment - held to confirm" });
    return true;
  } catch (e) {
    console.error(`phone binding: couldn't record the phone for sign-in ${attendanceId} (${e instanceof Prisma.PrismaClientKnownRequestError ? e.code : "error"})`);
    return false;
  }
}

// PL-009 (Ilies approved 30 Nov 2026): a held sign-in (a new phone, a pending one, or no device id) that would end an open
// line of theirs elsewhere made on ANOTHER phone is refused - the same lines endOpenElsewhere would end. Returns that
// line's place, or null. Read-only.
export async function heldWouldEndOtherPhone(c: PhoneCheck, who: Who, here: { jobId: string | null; place: string | null; vehicleId: string | null }, at = new Date()): Promise<string | null> {
  if (!heldForPhone(c.decision)) return null;
  const whoWhere = who.resourceId ? { resourceId: who.resourceId } : { resourceId: null, workerName: who.workerName, company: who.company };
  const rows = await prisma.siteAttendance.findMany({
    where: { ...whoWhere, signOutAt: null, status: { not: "REJECTED" }, removedAt: null, signInAt: { gte: new Date(at.getTime() - 20 * 3_600_000), lt: at } },
    select: { jobId: true, place: true, vehicleId: true, placeLabel: true, deviceId: true, job: { select: { title: true, shift: true, project: { select: { name: true } } } } },
    take: 20,
  });
  const isHere = (r: { jobId: string | null; place: string | null; vehicleId: string | null }) =>
    here.jobId ? r.jobId === here.jobId : r.jobId === null && r.place === here.place && r.vehicleId === here.vehicleId;
  const other = rows.find((r) => !isHere(r) && validDevice(r.deviceId) && r.deviceId !== c.deviceId);
  if (!other) return null;
  return other.job ? `${other.job.project?.name ?? other.job.title}${other.job.shift === "NIGHT" ? " (night)" : ""}` : other.placeLabel ?? "another place";
}

// A phone that is the person's by its sign-ins (no row yet), written down as theirs: BOUND, HISTORY, used now.
async function recordHistoryOwner(c: PhoneCheck, deviceId: string, attendanceId: string, name: string, now: Date) {
  try {
    await prisma.phoneBinding.create({ data: { deviceId, personKey: c.who, name: c.owner?.name ?? name, status: "BOUND", source: "HISTORY", boundAt: now, lastUsedAt: now } });
    await event({ deviceId, action: "BOUND", personKey: c.who, name: c.owner?.name ?? name, attendanceId, reason: "Its owner from its sign-ins (most confirmed in 60 days)" });
  } catch (e) {
    if (!isUnique(e)) throw e;
  }
}

// ---------- the office (Sign-ins -> Phones) ----------

export type PhoneRow = {
  ref: string; // B:<binding id> | A:<a sign-in id on the phone> (a phone that is someone's by its sign-ins, no row yet)
  phone: string; // masked - the last 4 characters
  owner: string;
  status: "BOUND" | "PENDING" | "FROM_SIGN_INS";
  since: string | null;
  lastUsed: string | null;
  people: number; // different people signed in on it (phone sign-ins, last 60 days, any status)
};
export type PhoneEventRow = { at: string; action: string; phone: string; name: string | null; reason: string | null; by: string };

export async function listPhones(now = new Date()): Promise<{ phones: PhoneRow[]; history: PhoneEventRow[] }> {
  await tidyLegacyKeys();
  for (const r of await prisma.phoneBinding.findMany({ where: { status: "PENDING" }, take: 200 })) await settle(r, now);
  const [rows, signIns] = await Promise.all([
    prisma.phoneBinding.findMany({ take: 2000, orderBy: { updatedAt: "desc" } }),
    prisma.siteAttendance.findMany({
      where: { deviceId: { not: null }, signInMethod: { in: [...PHONE_METHODS] }, signInAt: { gte: since(now) } },
      select: { id: true, deviceId: true, resourceId: true, workerName: true, company: true, status: true, removedAt: true, signInAt: true, signOutAt: true },
      orderBy: { signInAt: "desc" },
      take: 10_000,
    }),
  ]);
  const byDevice = new Map<string, typeof signIns>();
  for (const s of signIns) {
    if (!s.deviceId || !validDevice(s.deviceId)) continue;
    const list = byDevice.get(s.deviceId);
    if (list) list.push(s); else byDevice.set(s.deviceId, [s]);
  }
  const rowOf = new Map(rows.map((r) => [r.deviceId, r]));
  const last = (list: typeof signIns | undefined, extra: Date | null) =>
    [...(list ?? []).flatMap((s) => [s.signInAt, s.signOutAt]), extra].filter((d): d is Date => !!d).reduce<Date | null>((m, d) => (!m || d > m ? d : m), null);
  const people = (list: typeof signIns | undefined) => new Set((list ?? []).map((s) => phoneKeyOf(s))).size;
  const phones: PhoneRow[] = [];
  for (const r of rows) {
    if (r.status === "RELEASED" || !r.personKey) continue;
    const list = byDevice.get(r.deviceId);
    phones.push({ ref: `B:${r.id}`, phone: maskDevice(r.deviceId), owner: r.name ?? "", status: r.status === "PENDING" ? "PENDING" : "BOUND", since: r.boundAt?.toISOString() ?? null, lastUsed: last(list, r.lastUsedAt)?.toISOString() ?? null, people: people(list) });
  }
  for (const [deviceId, list] of byDevice) {
    if (rowOf.has(deviceId)) continue;
    const confirmed = list.filter((s) => s.status === "CONFIRMED" && !s.removedAt);
    const o = deriveOwner(confirmed.map((s) => ({ personKey: phoneKeyOf(s), name: s.workerName, signInAt: s.signInAt })));
    if (!o) continue;
    phones.push({ ref: `A:${list[0].id}`, phone: maskDevice(deviceId), owner: o.name, status: "FROM_SIGN_INS", since: null, lastUsed: last(list, null)?.toISOString() ?? null, people: people(list) });
  }
  phones.sort((a, b) => b.people - a.people || (b.lastUsed ?? "").localeCompare(a.lastUsed ?? ""));
  const events = await prisma.phoneBindingEvent.findMany({
    where: { action: { in: ["RELEASED", "REPLACED", "NOT_CONFIRMED", "CONFIRMED", "NEW_PHONE", "NEW_PHONE_OUT", "AT_ONCE"] } },
    orderBy: { at: "desc" },
    take: 30,
  });
  return {
    phones,
    history: events.map((e) => ({ at: e.at.toISOString(), action: e.action, phone: e.deviceId === "none" ? "-" : maskDevice(e.deviceId), name: e.name, reason: e.reason, by: e.by })),
  };
}

// The office lets a phone go (Manager+, with a reason): the next person to sign in on it becomes its owner.
export async function releasePhone(ref: unknown, reason: string, by: string, now = new Date()): Promise<{ error: string } | { ok: true; owner: string | null }> {
  if (typeof ref !== "string" || !/^[AB]:[A-Za-z0-9_-]{1,64}$/.test(ref)) return { error: "Pick a phone from the list." };
  await tidyLegacyKeys();
  let deviceId: string | null = null;
  if (ref.startsWith("B:")) deviceId = (await prisma.phoneBinding.findUnique({ where: { id: ref.slice(2) }, select: { deviceId: true } }))?.deviceId ?? null;
  else deviceId = (await prisma.siteAttendance.findUnique({ where: { id: ref.slice(2) }, select: { deviceId: true } }))?.deviceId ?? null;
  if (!deviceId || !validDevice(deviceId)) return { error: "That phone isn't on the list any more - refresh." };
  const row = await prisma.phoneBinding.findUnique({ where: { deviceId } });
  const data = { status: "RELEASED", personKey: null, name: null, source: "RELEASED", pendingAttendanceId: null };
  if (row) {
    if (row.status === "RELEASED") return { error: "That phone has already been released." };
    const done = await prisma.phoneBinding.updateMany({ where: { id: row.id, status: row.status, personKey: row.personKey }, data });
    if (done.count !== 1) return { error: "That phone just changed - refresh and try again." };
    await event({ deviceId, action: "RELEASED", personKey: row.personKey, name: row.name, attendanceId: row.pendingAttendanceId, reason, by });
    return { ok: true, owner: row.name };
  }
  const o = await ownerFromSignIns(deviceId, now);
  if (!o) return { error: "That phone isn't set up for anyone." };
  try {
    await prisma.phoneBinding.create({ data: { deviceId, ...data } });
  } catch (e) {
    if (isUnique(e)) return { error: "That phone just changed - refresh and try again." };
    throw e;
  }
  await event({ deviceId, action: "RELEASED", personKey: o.personKey, name: o.name, reason, by });
  return { ok: true, owner: o.name };
}

// ---------- the flags ----------

// Sign-ins held because of the phone: NEW_PHONE (a known person's new phone, or two at once on a fresh one) or
// NO_DEVICE (no usable device id). For the Sign-ins page and the supervisor's "to confirm" list.
export async function phoneHolds(attendanceIds: readonly string[]): Promise<Map<string, "NEW_PHONE" | "NO_DEVICE">> {
  const out = new Map<string, "NEW_PHONE" | "NO_DEVICE">();
  if (!attendanceIds.length) return out;
  const events = await prisma.phoneBindingEvent.findMany({
    where: { attendanceId: { in: [...attendanceIds] }, action: { in: ["NEW_PHONE", "NEW_PHONE_OUT", "AT_ONCE", "NO_DEVICE"] } },
    select: { attendanceId: true, action: true },
  });
  for (const e of events) if (e.attendanceId) out.set(e.attendanceId, e.action === "NO_DEVICE" ? "NO_DEVICE" : "NEW_PHONE");
  return out;
}
