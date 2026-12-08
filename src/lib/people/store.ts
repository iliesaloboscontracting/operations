// A person's page and "My tickets" (8 Dec 2026) - the database side. Rules and wording: lib/people/rules.ts.
// Tickets, their files, the address and emergency contact are the accounts stage 5 tables (lib/compliance/store.ts) -
// the same rows accounts see on /accounts/compliance, written through the same functions, never a second copy. Every
// change is in RecordChange (models WorkerTicket / WorkerOnboarding). Nothing here deletes anything.
import { createHash } from "node:crypto";
import { prisma } from "../prisma";
import { todaySydney } from "../today";
import { addFile, actOnTicket, createTicket, removeFile, saveOnboarding, workerDetail, type ChangedBy } from "../compliance/store";
import { readComplianceFile, saveComplianceFile } from "../compliance/files";
import { expiryState, ticketKindLabel, ticketLabel } from "../compliance/rules";
import { writeChanges } from "../history/store";
import { beginUpload, oneAtATime } from "../uploadCaps";
import { DETAIL_KEYS, OFFICE_STATUS_TEXT, SEND_LIMITS, SEND_STATUS_TEXT, detailsOnly, parseRejectReason, parseSend, sydneyDay, type SendStatus } from "./rules";

type Problem = { error: string; status: number };
type Who = { id: string; name: string };
const ID = /^[A-Za-z0-9_-]{10,40}$/;
const bad = (error: string, status = 400): Problem => ({ error, status });
const PAGE = "Person page";
const by = (w: Who): ChangedBy => ({ id: w.id, source: PAGE });

async function isPerson(id: string) {
  if (!ID.test(id)) return false;
  const r = await prisma.resource.findUnique({ where: { id }, select: { type: true } });
  return r?.type === "PERSONNEL";
}
async function ownTicket(resourceId: string, ticketId: string) {
  if (!ID.test(ticketId)) return null;
  const t = await prisma.workerTicket.findUnique({ where: { id: ticketId }, select: { id: true, resourceId: true, status: true, kind: true, label: true } });
  return t && t.resourceId === resourceId ? t : null;
}

// ---------- the office page ----------

export async function personProfile(id: string) {
  if (!ID.test(id)) return null;
  const detail = await workerDetail(id);
  if (!detail) return null;
  const r = await prisma.resource.findUnique({
    where: { id },
    select: { payClass: true, status: true, fullTime: true, maxDaysPerWeek: true },
  });
  const today = todaySydney();
  const from = new Date(`${today}T00:00:00Z`), to = new Date(from.getTime() + 15 * 86_400_000), back = new Date(from.getTime() - 14 * 86_400_000);
  const [assignments, signIns, subs, swms] = await Promise.all([
    prisma.assignment.findMany({
      where: { resourceId: id, job: { date: { gte: back, lt: to }, cancelledAt: null } },
      select: { role: true, job: { select: { id: true, date: true, shift: true, title: true, startTime: true, endTime: true, notRunning: true, project: { select: { name: true } } } } },
      orderBy: { job: { date: "asc" } },
      take: 200,
    }),
    prisma.siteAttendance.findMany({
      where: { resourceId: id, removedAt: null },
      select: { id: true, date: true, signInAt: true, signOutAt: true, status: true, placeLabel: true, place: true, job: { select: { title: true } } },
      orderBy: { signInAt: "desc" },
      take: 15,
    }),
    prisma.ticketSubmission.findMany({ where: { resourceId: id }, orderBy: { createdAt: "desc" }, take: 40 }),
    prisma.swmsSignature.findMany({
      where: { resourceId: id },
      select: { id: true, fileId: true, projectId: true, version: true, role: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
  ]);
  const projectIds = Array.from(new Set(swms.map((s) => s.projectId)));
  const fileIds = Array.from(new Set(swms.map((s) => s.fileId)));
  const [projects, files] = await Promise.all([
    projectIds.length ? prisma.project.findMany({ where: { id: { in: projectIds } }, select: { id: true, name: true } }) : [],
    fileIds.length ? prisma.siteDocFile.findMany({ where: { id: { in: fileIds } }, select: { id: true, title: true } }) : [],
  ]);
  const pName = new Map(projects.map((p) => [p.id, p.name])), fTitle = new Map(files.map((f) => [f.id, f.title]));
  const ticketIds = detail.tickets.map((t) => t.id);
  const history = await prisma.recordChange.findMany({
    where: { OR: [{ model: "WorkerTicket", recordId: { in: ticketIds.length ? ticketIds : ["-"] } }, ...(detail.onboarding ? [{ model: "WorkerOnboarding", recordId: detail.onboarding.id }] : [])] },
    orderBy: { changedAt: "desc" },
    take: 150,
  });
  const ticketName = new Map(detail.tickets.map((t) => [t.id, t.displayLabel]));
  const ob = detail.onboarding;
  return {
    person: { ...detail.worker, payClass: r?.payClass ?? null, status: r?.status ?? null, fullTime: !!r?.fullTime, maxDaysPerWeek: r?.maxDaysPerWeek ?? null },
    details: {
      address: ob?.address ?? null, emergencyName: ob?.emergencyName ?? null, emergencyPhone: ob?.emergencyPhone ?? null,
      emergencyRelation: ob?.emergencyRelation ?? null, startDate: ob?.startDate ?? null, inductionDate: ob?.inductionDate ?? null,
      updatedBy: ob?.updatedBy ?? null, updatedAt: ob?.updatedAt ?? null,
    },
    tickets: detail.tickets,
    days: assignments.map((a) => ({
      date: a.job.date.toISOString().slice(0, 10), shift: a.job.shift, site: a.job.project?.name ?? a.job.title, role: a.role,
      times: [a.job.startTime, a.job.endTime].filter(Boolean).join("-") || null, notRunning: a.job.notRunning,
    })),
    signIns: signIns.map((s) => ({ id: s.id, date: s.date, in: s.signInAt, out: s.signOutAt, status: s.status, place: s.job?.title ?? s.placeLabel ?? s.place ?? "Site" })),
    sent: subs.map((s) => ({
      id: s.id, at: s.createdAt, status: (s.status === "CONFIRMING" ? "PENDING" : s.status) as SendStatus,
      statusText: OFFICE_STATUS_TEXT[(s.status === "CONFIRMING" ? "PENDING" : s.status) as SendStatus] ?? s.status,
      forTicket: s.ticketId ? ticketName.get(s.ticketId) ?? "A ticket" : `New: ${ticketKindLabel(s.kind ?? "OTHER")}`, ticketId: s.ticketId, kind: s.kind,
      note: s.note, decidedBy: s.decidedBy, decidedAt: s.decidedAt, reason: s.reason, mime: s.mime,
    })),
    swms: swms.map((s) => ({ id: s.id, project: pName.get(s.projectId) ?? "Project", title: fTitle.get(s.fileId) ?? "SWMS", version: s.version, role: s.role, at: s.createdAt })),
    history: history.map((h) => ({
      id: h.id, at: h.changedAt, by: h.changedBy, field: h.field, before: h.before, after: h.after,
      what: h.model === "WorkerOnboarding" ? "Details" : ticketName.get(h.recordId) ?? "Ticket",
    })),
    today,
  };
}

export async function saveDetails(who: Who, id: string, b: Record<string, unknown>) {
  if (!(await isPerson(id))) return bad("That worker isn't in the Labour register.", 404);
  const d = detailsOnly(b);
  if (!Object.keys(d).length) return bad(`Nothing to save (${DETAIL_KEYS.length} fields can be changed here).`);
  return saveOnboarding(who.name, id, d, by(who));
}

export async function addPersonTicket(who: Who, id: string, b: Record<string, unknown>) {
  if (!(await isPerson(id))) return bad("That worker isn't in the Labour register.", 404);
  return createTicket(who.name, { ...b, resourceId: id }, by(who));
}

export async function actOnPersonTicket(who: Who, id: string, ticketId: string, b: Record<string, unknown>) {
  if (!(await ownTicket(id, ticketId))) return bad("That ticket isn't on this person.", 404);
  return actOnTicket(who.name, ticketId, b, by(who));
}

// The office adds a photo / PDF to one of the person's tickets - straight on (Ilies: "also let the office add photos").
export async function addPersonFile(who: Who, id: string, b: Record<string, unknown>) {
  const ticketId = typeof b.ticketId === "string" ? b.ticketId : "";
  if (!(await ownTicket(id, ticketId))) return bad("That ticket isn't on this person.", 404);
  return addFile(who.name, { ticketId, dataUrl: b.dataUrl, originalName: b.originalName }, by(who));
}

async function ownFile(id: string, fileId: string) {
  if (!ID.test(fileId)) return null;
  const f = await prisma.complianceFile.findUnique({ where: { id: fileId }, include: { ticket: { select: { resourceId: true } } } });
  return f && !f.removedAt && f.ticket?.resourceId === id ? f : null;
}
export async function personFile(id: string, fileId: string) {
  const f = await ownFile(id, fileId);
  if (!f) return null;
  const bytes = await readComplianceFile(f.fileName).catch(() => null);
  return bytes ? { bytes, mime: f.mime, name: f.originalName } : null;
}
export async function removePersonFile(who: Who, id: string, fileId: string) {
  if (!(await ownFile(id, fileId))) return bad("That file isn't on this person.", 404);
  return removeFile(who.name, fileId, by(who));
}

// ---------- photos sent from the worker's phone ----------

export async function sentPhoto(id: string, subId: string) {
  if (!ID.test(subId)) return null;
  const s = await prisma.ticketSubmission.findUnique({ where: { id: subId } });
  if (!s || s.resourceId !== id) return null;
  const bytes = await readComplianceFile(s.fileName).catch(() => null);
  return bytes ? { bytes, mime: s.mime } : null;
}

// CONFIRM { ticketId } (one of theirs) | CONFIRM { newTicket: { kind, label, number, issueDate, expiryDate } } |
// REJECT { reason }. Conditional on it still waiting (two taps / two people -> 409).
export async function decideSent(who: Who, id: string, subId: string, b: Record<string, unknown>): Promise<{ ok: true } | Problem> {
  if (!ID.test(subId)) return bad("not found", 404);
  const s = await prisma.ticketSubmission.findUnique({ where: { id: subId } });
  if (!s || s.resourceId !== id) return bad("not found", 404);
  if (s.status !== "PENDING") return bad("Someone has already dealt with this photo.", 409);
  const action = String(b.action ?? "").toUpperCase();
  if (action === "REJECT") {
    const r = parseRejectReason(b.reason);
    if ("error" in r) return bad(r.error);
    const n = await prisma.ticketSubmission.updateMany({ where: { id: subId, status: "PENDING" }, data: { status: "REJECTED", decidedAt: new Date(), decidedBy: who.name.slice(0, 120), decidedById: who.id, reason: r.reason } });
    return n.count ? { ok: true } : bad("Someone has already dealt with this photo.", 409);
  }
  if (action !== "CONFIRM") return bad("Unknown action.");
  let ticketId = typeof b.ticketId === "string" ? b.ticketId : "";
  if (ticketId) {
    if (!(await ownTicket(id, ticketId))) return bad("That ticket isn't on this person.", 404);
  } else {
    const nt = b.newTicket && typeof b.newTicket === "object" ? (b.newTicket as Record<string, unknown>) : null;
    if (!nt) return bad("Pick the ticket it goes on, or add it as a new ticket.");
    // Claim it first so a second confirm can't make a second ticket; put it back if the ticket can't be made.
    const claim = await prisma.ticketSubmission.updateMany({ where: { id: subId, status: "PENDING" }, data: { status: "CONFIRMING" } });
    if (!claim.count) return bad("Someone has already dealt with this photo.", 409);
    const putBack = () => prisma.ticketSubmission.updateMany({ where: { id: subId, status: "CONFIRMING" }, data: { status: "PENDING" } });
    let made: Awaited<ReturnType<typeof createTicket>>;
    try {
      made = await createTicket(who.name, { ...nt, resourceId: id }, by(who));
    } catch (e) {
      await putBack();
      throw e;
    }
    if ("error" in made) {
      await putBack();
      return made;
    }
    ticketId = made.id;
    return finishConfirm(who, id, s, ticketId, "CONFIRMING");
  }
  return finishConfirm(who, id, s, ticketId, "PENDING");
}

async function finishConfirm(who: Who, id: string, s: { id: string; fileName: string; mime: string; size: number }, ticketId: string, from: string): Promise<{ ok: true } | Problem> {
  const person = await prisma.resource.findUnique({ where: { id }, select: { name: true } });
  const done = await prisma.$transaction(async (tx) => {
    const n = await tx.ticketSubmission.updateMany({ where: { id: s.id, status: from }, data: { status: "CONFIRMED", decidedAt: new Date(), decidedBy: who.name.slice(0, 120), decidedById: who.id } });
    if (!n.count) return false;
    const file = await tx.complianceFile.create({
      data: {
        fileName: s.fileName, originalName: `Ticket photo from ${person?.name ?? "worker"}'s phone.${s.fileName.split(".").pop()}`.slice(0, 120),
        mime: s.mime, size: s.size, ticketId, uploadedBy: `${person?.name ?? "Worker"} (phone), checked by ${who.name}`.slice(0, 160),
      },
    });
    await tx.ticketSubmission.update({ where: { id: s.id }, data: { complianceFileId: file.id } });
    await writeChanges(tx, "WorkerTicket", ticketId, [{ field: "photo", before: null, after: "Photo from the worker's phone - checked and added" }], { by: { id: who.id, name: who.name }, source: PAGE });
    return true;
  });
  return done ? { ok: true } : bad("Someone has already dealt with this photo.", 409);
}

// The Labour page's "Ticket photos to check" line: who has photos waiting.
export async function waitingChecks() {
  const rows = await prisma.ticketSubmission.groupBy({ by: ["resourceId"], where: { status: "PENDING" }, _count: { _all: true } });
  if (!rows.length) return [];
  const people = await prisma.resource.findMany({ where: { id: { in: rows.map((r) => r.resourceId) } }, select: { id: true, name: true } });
  const nm = new Map(people.map((p) => [p.id, p.name]));
  return rows.map((r) => ({ id: r.resourceId, name: nm.get(r.resourceId) ?? "Worker", count: r._count._all })).sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- the phone ("My tickets") ----------

// Their own tickets - names, expiry dates and whether a photo is on file - and what they've sent. Never a number.
export async function phoneTickets(resourceId: string) {
  const today = todaySydney();
  const [r, tickets, subs] = await Promise.all([
    prisma.resource.findUnique({ where: { id: resourceId }, select: { name: true, type: true } }),
    prisma.workerTicket.findMany({
      where: { resourceId, status: "ACTIVE" },
      select: { id: true, kind: true, label: true, expiryDate: true, files: { where: { removedAt: null }, select: { id: true } } },
      orderBy: { expiryDate: "asc" },
    }),
    prisma.ticketSubmission.findMany({ where: { resourceId }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, ticketId: true, kind: true, status: true, reason: true, createdAt: true } }),
  ]);
  if (!r || r.type !== "PERSONNEL") return null;
  const label = new Map(tickets.map((t) => [t.id, ticketLabel(t)]));
  return {
    name: r.name.split(/\s+/)[0] || "You",
    tickets: tickets.map((t) => ({ id: t.id, label: ticketLabel(t), expiryDate: t.expiryDate, state: expiryState(t.expiryDate, today), hasPhoto: t.files.length > 0 })),
    sent: subs.map((s) => {
      const st = (s.status === "CONFIRMING" ? "PENDING" : s.status) as SendStatus;
      return {
        id: s.id, at: s.createdAt.toISOString(), what: s.ticketId ? label.get(s.ticketId) ?? "A ticket" : ticketKindLabel(s.kind ?? "OTHER"),
        status: st, statusText: SEND_STATUS_TEXT[st] ?? "Sent", reason: st === "REJECTED" ? s.reason : null,
      };
    }),
  };
}

const IMAGE = /^data:image\/(jpeg|png|webp)[;,]/;
export async function sendFromPhone(resourceId: string, deviceId: string, b: Record<string, unknown>): Promise<{ ok: true } | Problem> {
  const p = parseSend(b);
  if ("error" in p) return bad(p.error);
  if (typeof b.dataUrl !== "string" || !IMAGE.test(b.dataUrl)) return bad("Send a photo of the ticket.");
  if (p.ticketId) {
    const t = await ownTicket(resourceId, p.ticketId);
    if (!t || t.status !== "ACTIVE") return bad("Pick which ticket it is.");
  }
  const release = beginUpload(`tickets:${resourceId}`);
  if (!release) return bad("Photos are still sending - wait a moment and try again.", 429);
  try {
    return await oneAtATime(`tickets:${resourceId}`, async () => {
      const today = sydneyDay(new Date());
      const recent = await prisma.ticketSubmission.findMany({ where: { resourceId, createdAt: { gte: new Date(Date.now() - 36 * 3_600_000) } }, select: { createdAt: true, sha256: true, status: true } });
      if (recent.filter((x) => sydneyDay(x.createdAt) === today).length >= SEND_LIMITS.perDay) return bad(`That's ${SEND_LIMITS.perDay} photos today - send the rest tomorrow.`, 429);
      const m = (b.dataUrl as string).match(/;base64,([A-Za-z0-9+/=]+)$/);
      const sha256 = createHash("sha256").update(Buffer.from(m?.[1] ?? "", "base64")).digest("hex");
      if (recent.some((x) => x.sha256 === sha256 && x.status !== "REJECTED")) return bad("You've already sent that photo.", 409);
      const ext = (b.dataUrl as string).slice(11, 15).startsWith("png") ? "png" : (b.dataUrl as string).slice(11, 15).startsWith("webp") ? "webp" : "jpg";
      const saved = await saveComplianceFile(b.dataUrl, `ticket-photo.${ext}`);
      if ("error" in saved) return bad(saved.error);
      await prisma.ticketSubmission.create({ data: { resourceId, ticketId: p.ticketId, kind: p.kind, note: p.note, fileName: saved.fileName, mime: saved.mime, size: saved.size, sha256, deviceId } });
      return { ok: true as const };
    });
  } finally {
    release();
  }
}
