// Calendar events - the database side (rules in ./rules.ts). Every write is one transaction: the event and its
// CalendarEventChange row together. Edits, cancels and restores are conditional on the updatedAt the person saw
// (409 CHANGED otherwise). Nothing here deletes a row, and no other table is touched.
import { prisma } from "../prisma";
import { todaySydney } from "../today";
import { fromSydneyLocal } from "../shiftTimes";
import type { AuthUser } from "../auth";
import {
  CHANGED, CREATES_PER_DAY, KIND_LABEL, checkEdit, checkEvent, checkReason, diffFields, isKind, sameStamp, sortEvents,
  type CalendarEventChangeDTO, type CalendarEventDTO, type EventFields, type EventKind,
} from "./rules";

type Row = Awaited<ReturnType<typeof prisma.calendarEvent.findFirstOrThrow>>;
type Out<T> = { ok: true; value: T } | { ok: false; status: number; error: string };
const bad = (status: number, error: string) => ({ ok: false as const, status, error });

const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const fieldsOf = (e: Row): EventFields => ({
  date: e.date.toISOString().slice(0, 10),
  startTime: e.startTime,
  endTime: e.endTime,
  kind: (isKind(e.kind) ? e.kind : "OTHER") as EventKind,
  title: e.title,
  projectId: e.projectId,
  address: e.address,
  note: e.note,
});

async function projectNames(ids: (string | null)[]) {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map<string, string>();
  const ps = await prisma.project.findMany({ where: { id: { in: want } }, select: { id: true, name: true } });
  return new Map(ps.map((p) => [p.id, p.name]));
}

function toDTO(e: Row, names: Map<string, string>): CalendarEventDTO {
  const f = fieldsOf(e);
  return {
    id: e.id,
    ...f,
    kindLabel: KIND_LABEL[f.kind],
    projectName: f.projectId ? names.get(f.projectId) ?? null : null,
    createdByName: e.createdByName,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
    cancelled: !!e.cancelledAt,
    cancelledAt: e.cancelledAt?.toISOString() ?? null,
    cancelledByName: e.cancelledByName,
    cancelReason: e.cancelReason,
  };
}

// CE-002: the first LIST_CAP events of the range, earliest day first (then the order they were added, then id - a stable
// order), so a capped list is always the start of the range; `capped` says there were more (the page says so).
export const LIST_CAP = 2000;
export async function listEvents(from: string, to: string, includeCancelled: boolean): Promise<{ events: CalendarEventDTO[]; capped: boolean }> {
  const rows = await prisma.calendarEvent.findMany({
    where: { date: { gte: dayDate(from), lte: dayDate(to) }, ...(includeCancelled ? {} : { cancelledAt: null }) },
    orderBy: [{ date: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    take: LIST_CAP + 1,
  });
  const capped = rows.length > LIST_CAP;
  const kept = capped ? rows.slice(0, LIST_CAP) : rows;
  const names = await projectNames(kept.map((r) => r.projectId));
  return { events: sortEvents(kept.map((r) => toDTO(r, names))), capped };
}

const parse = (s: string | null) => {
  if (!s) return null;
  try { return JSON.parse(s); } catch { return null; }
};

export async function getEvent(id: string): Promise<{ event: CalendarEventDTO; history: CalendarEventChangeDTO[] } | null> {
  const e = await prisma.calendarEvent.findUnique({ where: { id } });
  if (!e) return null;
  const names = await projectNames([e.projectId]);
  const changes = await prisma.calendarEventChange.findMany({ where: { eventId: id }, orderBy: { at: "asc" }, take: 500 });
  return {
    event: toDTO(e, names),
    history: changes.map((c) => ({
      id: c.id, at: c.at.toISOString(), byName: c.byName, action: c.action as CalendarEventChangeDTO["action"],
      before: parse(c.before), after: parse(c.after), reason: c.reason,
    })),
  };
}

async function projectOk(projectId: string | null) {
  if (!projectId) return true;
  return !!(await prisma.project.findFirst({ where: { id: projectId, archived: false }, select: { id: true } }));
}

async function created(id: string) {
  const r = await getEvent(id);
  if (!r) throw new Error("event vanished");
  return r.event;
}

export async function createEvent(user: AuthUser, body: Record<string, unknown>): Promise<Out<CalendarEventDTO>> {
  const today = todaySydney();
  const r = checkEvent(body, today);
  if (!r.ok) return bad(400, r.error);
  if (!(await projectOk(r.value.projectId))) return bad(400, "That project isn't one we know.");
  const dayStart = fromSydneyLocal(`${today}T00:00`) ?? new Date(Date.now() - 86_400_000);
  const madeToday = await prisma.calendarEvent.count({ where: { createdById: user.id, createdAt: { gte: dayStart } } });
  if (madeToday >= CREATES_PER_DAY) return bad(429, `That's ${CREATES_PER_DAY} events today from this login - try again tomorrow.`);
  const f = r.value;
  const e = await prisma.$transaction(async (tx) => {
    const ev = await tx.calendarEvent.create({
      data: {
        date: dayDate(f.date), startTime: f.startTime, endTime: f.endTime, kind: f.kind, title: f.title, projectId: f.projectId,
        address: f.address, note: f.note, createdById: user.id, createdByName: user.name,
      },
    });
    await tx.calendarEventChange.create({ data: { eventId: ev.id, byId: user.id, byName: user.name, action: "CREATED", after: JSON.stringify(f) } });
    return ev;
  });
  return { ok: true, value: await created(e.id) };
}

export async function editEvent(user: AuthUser, id: string, body: Record<string, unknown>): Promise<Out<CalendarEventDTO>> {
  const e = await prisma.calendarEvent.findUnique({ where: { id } });
  if (!e) return bad(404, "That event isn't there any more.");
  if (!sameStamp(body.expectedUpdatedAt, e.updatedAt)) return bad(409, CHANGED);
  if (e.cancelledAt) return bad(409, "This event is cancelled - restore it first to change it.");
  const before = fieldsOf(e);
  const r = checkEdit(before, body, todaySydney());
  if (!r.ok) return bad(400, r.error);
  if (r.value.projectId !== before.projectId && !(await projectOk(r.value.projectId))) return bad(400, "That project isn't one we know.");
  const d = diffFields(before, r.value);
  if (!d) return bad(400, "Nothing to change.");
  const f = r.value;
  const done = await prisma.$transaction(async (tx) => {
    const n = await tx.calendarEvent.updateMany({
      where: { id, updatedAt: e.updatedAt, cancelledAt: null },
      data: { date: dayDate(f.date), startTime: f.startTime, endTime: f.endTime, kind: f.kind, title: f.title, projectId: f.projectId, address: f.address, note: f.note },
    });
    if (n.count !== 1) return false;
    await tx.calendarEventChange.create({ data: { eventId: id, byId: user.id, byName: user.name, action: "EDITED", before: JSON.stringify(d.before), after: JSON.stringify(d.after) } });
    return true;
  });
  if (!done) return bad(409, CHANGED);
  return { ok: true, value: await created(id) };
}

export async function cancelEvent(user: AuthUser, id: string, body: Record<string, unknown>): Promise<Out<CalendarEventDTO>> {
  const e = await prisma.calendarEvent.findUnique({ where: { id } });
  if (!e) return bad(404, "That event isn't there any more.");
  if (!sameStamp(body.expectedUpdatedAt, e.updatedAt)) return bad(409, CHANGED);
  if (e.cancelledAt) return bad(409, "This event is already cancelled.");
  const reason = checkReason(body.reason);
  if (!reason.ok) return bad(400, reason.error === "Reason is needed." ? "Say why it's cancelled." : reason.error);
  const done = await prisma.$transaction(async (tx) => {
    const n = await tx.calendarEvent.updateMany({
      where: { id, updatedAt: e.updatedAt, cancelledAt: null },
      data: { cancelledAt: new Date(), cancelledById: user.id, cancelledByName: user.name, cancelReason: reason.value },
    });
    if (n.count !== 1) return false;
    await tx.calendarEventChange.create({ data: { eventId: id, byId: user.id, byName: user.name, action: "CANCELLED", reason: reason.value } });
    return true;
  });
  if (!done) return bad(409, CHANGED);
  return { ok: true, value: await created(id) };
}

export async function restoreEvent(user: AuthUser, id: string, body: Record<string, unknown>): Promise<Out<CalendarEventDTO>> {
  const e = await prisma.calendarEvent.findUnique({ where: { id } });
  if (!e) return bad(404, "That event isn't there any more.");
  if (!sameStamp(body.expectedUpdatedAt, e.updatedAt)) return bad(409, CHANGED);
  if (!e.cancelledAt) return bad(409, "This event isn't cancelled.");
  const done = await prisma.$transaction(async (tx) => {
    const n = await tx.calendarEvent.updateMany({
      where: { id, updatedAt: e.updatedAt, cancelledAt: { not: null } },
      data: { cancelledAt: null, cancelledById: null, cancelledByName: null, cancelReason: null },
    });
    if (n.count !== 1) return false;
    // The cancel's reason stays on its own CANCELLED row - nothing is lost by clearing it from the event.
    await tx.calendarEventChange.create({ data: { eventId: id, byId: user.id, byName: user.name, action: "RESTORED", reason: e.cancelReason } });
    return true;
  });
  if (!done) return bad(409, CHANGED);
  return { ok: true, value: await created(id) };
}
