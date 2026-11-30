// Yard collections (Ilies, 30 Nov 2026: "approve the collection plan") - server side. The owner allocates a READY yard
// job to a person holding a live SUPERVISOR or DRIVER link (/api/yard/collectors, /api/yard/:id/collector); that
// person's link lists it under "Collections for you" (/api/site/<link>/collections) and taps Collected, then Delivered
// with a photo. Who may call what is the routes' job (collect.ts mayAllocate; the link's own person); the moves are
// checked here, each conditional on the status AND the person it was read with (YD-003), so two taps can't both win.
// Photos are stored exactly like the yard's Ready photo (lib/toolPhotos.ts, TOOL_PHOTO_DIR). Nothing is deleted.
import type { SiteRequest } from "@prisma/client";
import { prisma } from "../prisma";
import { liveLinks } from "../pushLinks";
import { pushToSiteLinks, pushToUsers } from "../push";
import { OWNER_EMAIL } from "../owner";
import { OFFICE_KINDS, requestNo } from "../requestTypes";
import { LINK_WHERE, addEvent, collectionView, linkVisible } from "../siteRequests";
import { notifyRequestUpdate } from "../requestAlerts";
import { removePhoto, savePhoto } from "../toolPhotos";
import { notifyYard } from "./alerts";
import { DELIVERED, DELIVERED_BY_OFFICE, DELIVERED_OUTCOMES, ON_THE_WAY } from "./rules";
import {
  COLLECTOR_KINDS, KIND_WORD, alertAllowed, allocateError, cleanNote, cleanReason, officeCloseError, collectAlertsOn, collectionRemovedAlert, collectorActionError,
  collectorChoices, deliveredAlert, isCollectorKind, newCollectionAlert, ownerDeliveredAlert, unallocateError,
  type CollectAction, type CollectAlert,
} from "./collect";
import { CHANGED, moveWhere, type Db } from "./store";

type Result = { request: SiteRequest } | { error: string; status: number };
const withEvents = { events: { orderBy: { at: "asc" as const } } };

// Most collection photos (Collected + Delivered) one person can send in 24 hours - like the yard's ready-photo cap.
// Each job takes at most two, and only jobs the owner allocated to them, so this only bites a leaked link.
export const COLLECT_DAILY_PHOTO_LIMIT = 60;
async function photosToday(personId: string) {
  const since = new Date(Date.now() - 86_400_000);
  const [collected, delivered] = await Promise.all([
    prisma.siteRequest.count({ where: { collectorId: personId, collectedAt: { gte: since }, collectedPhotoFile: { not: null } } }),
    prisma.siteRequest.count({ where: { collectorId: personId, deliveredAt: { gte: since }, deliveredPhotoFile: { not: null } } }),
  ]);
  return collected + delivered;
}

// ---------- the owner's picker ----------

// Everyone holding a live SUPERVISOR or DRIVER link (not switched off, person active) - names and link kinds only.
export async function collectorOptions() {
  const links = await prisma.siteLink.findMany({
    where: liveLinks({ kind: { in: [...COLLECTOR_KINDS] }, resourceId: { not: null } }),
    select: { kind: true, resource: { select: { id: true, name: true } } },
    take: 1000,
  });
  return collectorChoices(links);
}
const liveLinksOf = (personId: string, kind?: string) =>
  prisma.siteLink.findMany({ where: liveLinks({ kind: kind ? kind : { in: [...COLLECTOR_KINDS] }, resourceId: personId }), select: { id: true, resource: { select: { name: true } } } });

// What the moves need besides the request itself - swapped only in tests (collect.test.ts).
type Deps = {
  linksOf: (personId: string, kind?: string) => Promise<{ id: string; resource: { name: string } | null }[]>;
  record: (requestId: string, action: string, by: string, note?: string | null) => Promise<unknown>;
  alert: (r: SiteRequest, personId: string, msg: CollectAlert, what: "new" | "removed") => Promise<void>;
  photosToday: (personId: string) => Promise<number>;
  afterCollected: (r: SiteRequest, by: string) => Promise<void>;
  afterDelivered: (r: SiteRequest, by: string) => Promise<void>;
  afterOfficeClose: (r: SiteRequest) => Promise<void>;
};
const deps = (d: Partial<Deps> = {}): Deps => ({ linksOf: liveLinksOf, record: addEvent, alert: alertCollector, photosToday, afterCollected, afterDelivered: alertDelivered, afterOfficeClose: alertRequesterDelivered, ...d });

// Allocate (or change who): READY only, never once collected. `by` is the owner's name.
export async function allocate(r: SiteRequest, input: { collectorId?: unknown; kind?: unknown }, by: string, db: Db = prisma, d: Partial<Deps> = {}): Promise<Result> {
  const x = deps(d);
  const err = allocateError(r);
  if (err) return { error: err, status: 409 };
  if (typeof input.collectorId !== "string" || !isCollectorKind(input.kind)) return { error: "Pick who's collecting it.", status: 400 };
  const links = await x.linksOf(input.collectorId, input.kind);
  const name = links[0]?.resource?.name;
  if (!name) return { error: `That person has no live ${KIND_WORD[input.kind]} link - pick someone else.`, status: 400 };
  if (r.collectorId === input.collectorId && r.collectorKind === input.kind) return { request: r }; // no change, no event
  // YC-004 (Ilies approved 30 Nov 2026): conditional on the collector read too - two quick allocations can't record the
  // wrong "was" person; the later one gets 409 (reload).
  const updated = await moveWhere(db, { id: r.id, status: "READY", collectedAt: null, collectorId: r.collectorId ?? null }, {
    collectorKind: input.kind, collectorId: input.collectorId, collectorName: name, allocatedAt: new Date(), allocatedBy: by,
  });
  if (!updated) return CHANGED;
  const was = r.collectorId && r.collectorId !== input.collectorId ? ` (was ${r.collectorName ?? "someone else"})` : "";
  await x.record(r.id, "ALLOCATED", by, `To ${name} (${KIND_WORD[input.kind]})${was}`);
  if (r.collectorId !== input.collectorId) {
    await x.alert(updated, input.collectorId, newCollectionAlert(updated), "new");
    if (r.collectorId) await x.alert(updated, r.collectorId, collectionRemovedAlert(updated), "removed");
  }
  return { request: updated };
}

// Take the allocation off (READY only, before it's collected): back to self-collect.
export async function unallocate(r: SiteRequest, by: string, db: Db = prisma, d: Partial<Deps> = {}): Promise<Result> {
  const x = deps(d);
  const err = unallocateError(r);
  if (err) return { error: err, status: err === "Nobody is allocated to it." ? 400 : 409 };
  const updated = await moveWhere(db, { id: r.id, status: "READY", collectedAt: null, collectorId: r.collectorId }, {
    collectorKind: null, collectorId: null, collectorName: null, allocatedAt: null, allocatedBy: null,
  });
  if (!updated) return CHANGED;
  await x.record(r.id, "UNALLOCATED", by, `Was ${r.collectorName ?? "someone"}`);
  await x.alert(updated, r.collectorId!, collectionRemovedAlert(updated), "removed");
  return { request: updated };
}

// The office took it off the yard (pulled back, declined) or the supervisor cancelled it while someone was
// allocated: the allocation columns were cleared in the same move; this records it and tells the person.
export async function allocationEnded(before: SiteRequest, after: SiteRequest, by: string, why: string) {
  if (!before.collectorId || before.collectedAt) return;
  await addEvent(before.id, "UNALLOCATED", by, `Was ${before.collectorName ?? "someone"} - ${why}`);
  await alertCollector(after, before.collectorId, collectionRemovedAlert(after), "removed");
}

// ---------- the collector's link ----------

// Their collections: allocated to this person and still at the yard or on the way, plus what they delivered in the
// last 2 days (so they see it went through). Operational requests only, through the link money rule.
export const DELIVERED_SHOWN_DAYS = 2;
export async function collectionsFor(personId: string, now = new Date()) {
  const rows = await prisma.siteRequest.findMany({
    where: {
      ...LINK_WHERE,
      kind: { notIn: OFFICE_KINDS },
      collectorId: personId,
      OR: [{ status: { in: ["READY", ON_THE_WAY] } }, { status: "DONE", outcome: { in: DELIVERED_OUTCOMES }, doneAt: { gte: new Date(now.getTime() - DELIVERED_SHOWN_DAYS * 86_400_000) } }],
    },
    orderBy: { neededBy: "asc" },
    take: 100,
  });
  return rows.filter(linkVisible).map(collectionView);
}
export const openCollections = (personId: string) =>
  prisma.siteRequest.count({ where: { ...LINK_WHERE, kind: { notIn: OFFICE_KINDS }, collectorId: personId, status: { in: ["READY", ON_THE_WAY] } } });

// One request as the collector may see it (null = not theirs / not for a link).
export async function findCollection(id: string, personId: string) {
  const r = await prisma.siteRequest.findUnique({ where: { id } });
  if (!r || r.collectorId !== personId || OFFICE_KINDS.includes(r.kind) || !linkVisible(r)) return null;
  return r;
}

type Collector = { id: string; name: string };
// Collected (optional photo) and Delivered (photo required, optional note), by the allocated person's link only.
export async function collectorAct(r: SiteRequest, who: Collector, action: CollectAction, input: { photo?: unknown; note?: unknown }, db: Db = prisma, d: Partial<Deps> = {}): Promise<Result> {
  const x = deps(d);
  const err = collectorActionError(action, r, who.id);
  if (err) return err;
  const note = action === "DELIVERED" ? cleanNote(input.note) : { note: null };
  if ("error" in note) return { error: note.error, status: 400 };
  if (action === "DELIVERED" && !input.photo) return { error: "Take a photo of it on site first.", status: 400 };
  let photo: string | null = null;
  if (input.photo) {
    if ((await x.photosToday(who.id)) >= COLLECT_DAILY_PHOTO_LIMIT) return { error: "That's the most photos this link can send in a day - call the office.", status: 429 };
    const saved = await savePhoto(input.photo);
    if ("error" in saved) return { error: saved.error, status: 400 };
    photo = saved.fileName;
  }
  const now = new Date();
  const updated = action === "COLLECTED"
    ? await moveWhere(db, { id: r.id, status: "READY", collectorId: who.id }, { status: ON_THE_WAY, collectedAt: now, collectedBy: who.name, collectedPhotoFile: photo })
    : await moveWhere(db, { id: r.id, status: ON_THE_WAY, collectorId: who.id }, {
      status: "DONE", outcome: DELIVERED, doneAt: now, deliveredAt: now, deliveredBy: who.name, deliveredPhotoFile: photo, deliveredNote: note.note,
    });
  if (!updated) {
    if (photo) await removePhoto(photo).catch(() => undefined); // never kept for a move that didn't happen
    return CHANGED;
  }
  if (action === "COLLECTED") {
    await x.record(r.id, "COLLECTED", who.name, `Picked up from the yard - on the way${photo ? " (photo)" : ""}`);
    await x.afterCollected(updated, who.name);
  } else {
    await x.record(r.id, "DELIVERED", who.name, note.note ? `Delivered - ${note.note}` : "Delivered (photo)");
    await x.afterDelivered(updated, who.name);
  }
  return { request: updated };
}
// Collected: the Admins' request alert and the yard, as the yard's own "Collected" always did.
async function afterCollected(r: SiteRequest, by: string) {
  await notifyRequestUpdate(r, `${requestNo(r.number)} collected - ${by} is on the way`);
  await notifyYard(r, `Collected - ${by}, on the way to site`);
}

// YC-001 (Ilies approved 30 Nov 2026): "Close from the office" - the owner (the route checks) closes one stuck on the way,
// with a reason. Conditional on ON_THE_WAY; DONE, outcome "Delivered (closed by office)", event DELIVERED_OFFICE; the
// supervisor who asked is told as for Delivered. The collector's columns stay as they were.
export async function officeClose(r: SiteRequest, by: string, reasonIn: unknown, db: Db = prisma, d: Partial<Deps> = {}): Promise<Result> {
  const x = deps(d);
  const err = officeCloseError(r);
  if (err) return { error: err, status: 409 };
  const reason = cleanReason(reasonIn);
  if ("error" in reason) return { error: reason.error, status: 400 };
  const updated = await moveWhere(db, { id: r.id, status: ON_THE_WAY }, { status: "DONE", outcome: DELIVERED_BY_OFFICE, doneAt: new Date() });
  if (!updated) return CHANGED;
  await x.record(r.id, "DELIVERED_OFFICE", by, reason.reason);
  await x.afterOfficeClose(updated);
  return { request: updated };
}

export const rereadWithEvents = (id: string) => prisma.siteRequest.findUnique({ where: { id }, include: withEvents });

// ---------- phone alerts (Web Push, lib/push.ts) ----------

const memo: Map<string, number> = ((globalThis as { __yardCollectAlerts?: Map<string, number> }).__yardCollectAlerts ??= new Map());

// The allocated person: every live SUPERVISOR / DRIVER link of theirs that turned alerts on.
async function alertCollector(r: SiteRequest, personId: string, msg: CollectAlert, what: "new" | "removed") {
  if (!collectAlertsOn() || !alertAllowed(memo, `${what}:${r.id}:${personId}`)) return;
  try {
    const links = await liveLinksOf(personId);
    await pushToSiteLinks(links.map((l) => l.id), { ...msg, url: "?go=collections", tag: `collect-${r.number}`, silent: what === "removed" }, what === "new" ? "high" : "normal");
  } catch (e) {
    console.error("yard collection alert", e);
  }
}

// Closed from the office (YC-001): the supervisor who asked, as for Delivered (the owner closed it himself).
async function alertRequesterDelivered(r: SiteRequest) {
  if (!collectAlertsOn() || !r.siteLinkId || !alertAllowed(memo, `delivered:${r.id}`)) return;
  try {
    await pushToSiteLinks([r.siteLinkId], { ...deliveredAlert(r), url: "?go=requests", tag: `req-${r.number}` }, "high");
  } catch (e) {
    console.error("yard office-close alert", e);
  }
}

// Delivered: the supervisor who asked (their link), and the owner - quietly.
async function alertDelivered(r: SiteRequest, by: string) {
  if (!collectAlertsOn() || !alertAllowed(memo, `delivered:${r.id}`)) return;
  try {
    const owner = await prisma.user.findUnique({ where: { email: OWNER_EMAIL }, select: { id: true, active: true } });
    await Promise.all([
      r.siteLinkId ? pushToSiteLinks([r.siteLinkId], { ...deliveredAlert(r), url: "?go=requests", tag: `req-${r.number}` }, "high") : null,
      owner?.active ? pushToUsers([owner.id], { ...ownerDeliveredAlert(r, by), url: `/yard?open=${r.id}`, tag: `collect-${r.number}`, silent: true }, "low") : null,
    ]);
  } catch (e) {
    console.error("yard delivered alert", e);
  }
}
