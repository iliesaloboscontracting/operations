// "Send to client to sign" (Ilies, 16 Dec 2026: "send them a link they click on and when they open it up it brings them to
// the dockets we need signed. they sign and the links closes"; "from the office as well. myself and alex"; "myself or alex"
// sign for Lobos when the office sends) - the server side. The rules and words: signLinkRules.ts. The lock and the states
// the drafts read: signLinkLock.ts.
//
// Making a link: the sender (a supervisor's / hand-over link on drafts it may finish - draftWhere; or the owner / the
// COORDINATOR in the office) ticks OPEN drafts of one project, signs for Lobos, and gets a one-off address (32 random bytes,
// only its sha256 kept, 7 days). Each draft's snapshot is taken from what is saved, checked as a docket is, and the draft is
// CLAIMED (its version moves on, conditional on the version the sender looked at) in the same transaction as the link - so
// what the client signs is exactly what was looked at, and a draft is on one live link at most (one at a time: serial.ts).
//
// The client (no login, /site/vsign/<secret>, rides the photos tunnel like every /site/ page) signs or says "Don't agree"
// per docket. A signature makes the docket straight away - the same numbering, one at a time, the draft SENT with it in one
// transaction, the VariationDocketForm mark (vsign-<item>), the "Variation V-0012 signed" alert. "Don't agree" takes it off
// the link (its draft is open again) and tells the supervisor link(s) that may finish it, the owner and the coordinator -
// never the reason. The link closes when nothing on it is waiting. Every write is conditional (409 on a second try, a
// cancelled / run-out link, a race). Nothing is deleted. No email, no SMS, no new outbound connection.
//
// Everything the client types is untrusted data - kept and shown as words, never followed.
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "../prisma";
import type { ResolvedLink } from "../siteLinks";
import type { Tx } from "../history/store";
import { liveLinks } from "../pushLinks";
import { pushToSiteLinks, pushToUsers } from "../push";
import { OWNER_EMAIL } from "../owner";
import { BUILDING_AGENT_EMAIL } from "../session";
import { linkLabel } from "../dailyLog/money";
import { mediaRef } from "../media/rules";
import { makeVSignPhotoTicket, readVSignPhotoTicket } from "../signin";
import { allocateNumber, docketNo, linkMayFill, replaceRefusal } from "./rules";
import { DRAFT_CHANGED, DRAFT_PHOTO_GONE, maySeeDrafts, readDraft } from "./draftRules";
import { closedReason, draftJob, findDraft, type Draft } from "./draftAccess";
import { parseSignature } from "./signature";
import { serial } from "./serial";
import { alertSigned, dayStart } from "./store";
import { liveItemFor } from "./signLinkLock";
import {
  ALREADY_ON_LINK, CLIENT_DECLARATION, CLIENT_TOO_FAST, LINK_GONE, LINK_NOT_VALID, ONE_PROJECT, SENDER_DAY_FULL, SIGN_LINKS_OFF, SIGN_LINK_LIMITS,
  buildSnapshot, clientDocket, clientLobosLine, isOfficeSend, closedPage, declinedAlert, itemState, linkExpiry, parseCancel, parseClient, parseSend, projectKeyOf,
  readSnapshot, requestState, signLinksOn, snapshotJson, type ClientPageDTO, type SentLinkDTO, type Snapshot,
} from "./signLinkRules";

type Fail = { error: string; status: number; conflict?: true };
type Sender = ({ kind: "LINK"; id: string; name: string; linkId: string; linkKind: string } | { kind: "OFFICE"; id: string; name: string }) & { ip: string | null };
// VSL-001: the per-link count, run only once the link's hash was found (the route counts the address first).
type TooFast = (requestId: string) => boolean;
const TOO_FAST: Fail = { error: CLIENT_TOO_FAST, status: 429 };
const ID = /^[a-z0-9]{10,40}$/;
const OFF: Fail = { error: SIGN_LINKS_OFF, status: 503 };
export const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const isVSignSecret = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{43}$/.test(s);
const dayText = (day: string) => new Date(`${day}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const cleanIp = (ip: string | null) => (ip && /^[0-9a-fA-F:.]{3,45}$/.test(ip) ? ip : null);
const jsonList = (s: string | null | undefined): string[] => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };
class Stop extends Error { constructor(public fail: Fail) { super("stop"); } }

// ---------- making a link ----------

// From a supervisor's (or hand-over) link: only drafts this link may finish (draftWhere).
export async function sendFromLink(link: ResolvedLink, body: Record<string, unknown>, ip: string | null = null, now = new Date()): Promise<{ secret: string; sent: Omit<SentLinkDTO, "url"> } | Fail> {
  if (!linkMayFill(link)) return { error: "This link can't send variation dockets.", status: 403 };
  return create({ kind: "LINK", id: link.person.id!, name: link.person.name, linkId: link.id, linkKind: link.kind, ip: cleanIp(ip) }, (id) => findDraft(link, id, now), body, now);
}

// From the office: the owner or the coordinator only (the route's guard; checked again here). Never the Building Agent.
export async function sendFromOffice(user: { id: string; name: string; email: string; role: string }, body: Record<string, unknown>, ip: string | null = null, now = new Date()) {
  if (!maySeeDrafts(user, BUILDING_AGENT_EMAIL)) return { error: "You don't have permission to do that", status: 403 } as Fail;
  return create({ kind: "OFFICE", id: user.id, name: user.name, ip: cleanIp(ip) }, (id) => prisma.variationDraft.findUnique({ where: { id } }), body, now);
}

async function create(sender: Sender, load: (id: string) => Promise<Draft | null>, body: Record<string, unknown>, now: Date): Promise<{ secret: string; sent: Omit<SentLinkDTO, "url"> } | Fail> {
  if (!signLinksOn()) return OFF;
  const p = parseSend(body, sender.kind === "OFFICE");
  if ("error" in p) return { error: p.error, status: 400 };
  // The phone signs for Lobos first; the office sends without a signature (Ilies, 16 Dec 2026: "no signature require from office").
  let lobos: { png: Buffer; bytes: number; sha256: string } | null = null;
  if (sender.kind === "LINK") {
    const parsed = parseSignature(p.lobosSignature ?? "", "Lobos");
    if ("error" in parsed) return { error: parsed.error, status: 400 };
    lobos = parsed;
  }

  const found: { d: Draft; snap: Snapshot; key: string }[] = [];
  for (const want of p.drafts) {
    const d = await load(want.id);
    if (!d) return { error: "A docket couldn't be found - reload and try again.", status: 404 };
    if (d.status !== "OPEN") return closedReason(d);
    if (d.version !== want.version) return { error: DRAFT_CHANGED, status: 409, conflict: true };
    const job = await draftJob(d);
    const label = `${linkLabel(job.projectName, "Job")} (${dayText(job.day)})`;
    const snap = buildSnapshot(readDraft(d.content), { id: job.id, projectId: job.projectId, day: job.day, night: job.night, projectName: job.projectName, jobNo: job.jobNo, address: job.address, client: job.client }, d.personName, undefined, !!d.officeUserId);
    if ("error" in snap) return { error: `${label}: ${snap.error}`, status: 400 };
    // VD-001: a correction only of a docket the same person sent - the person the docket will be under.
    if (snap.replaces !== null) {
      const r = await prisma.variationDocket.findUnique({ where: { number: snap.replaces }, select: { number: true, jobId: true, projectId: true, resourceId: true } });
      const refused = replaceRefusal(r, job, sender.kind === "LINK" ? sender.id : d.resourceId, snap.replaces);
      if (refused) return { error: `${label}: ${refused}`, status: 400 };
    }
    if (snap.photoIds.length) {
      const ready = await prisma.mediaObject.count({ where: { id: { in: snap.photoIds }, area: "VARIATION", state: "READY", kind: "PHOTO" } });
      if (ready !== snap.photoIds.length) return { error: `${label}: ${DRAFT_PHOTO_GONE}`, status: 400 };
    }
    found.push({ d, snap, key: projectKeyOf(job) });
  }
  if (new Set(found.map((f) => f.key)).size !== 1) return { error: ONE_PROJECT, status: 400 };
  found.sort((a, b) => a.snap.job.day.localeCompare(b.snap.job.day) || a.d.createdAt.getTime() - b.d.createdAt.getTime());
  const first = found[0].snap.job;

  const secret = randomBytes(32).toString("base64url");
  return serial(async (): Promise<{ secret: string; sent: Omit<SentLinkDTO, "url"> } | Fail> => {
    const today = await prisma.variationSignRequest.count({ where: { createdKind: sender.kind, createdById: sender.id, createdAt: { gte: dayStart(now) } } });
    if (today >= SIGN_LINK_LIMITS.perSenderDay) return { error: SENDER_DAY_FULL, status: 429 };
    for (const f of found) {
      if (await liveItemFor(f.d.id, now)) return { error: `${f.snap.job.projectName} (${dayText(f.snap.job.day)}) ${ALREADY_ON_LINK}`, status: 409 };
    }
    try {
      const r = await prisma.$transaction(async (tx) => {
        // The link claims each draft: conditional on the version the sender looked at, so nobody's save gets in between.
        for (const f of found) {
          const claimed = await tx.variationDraft.updateMany({ where: { id: f.d.id, status: "OPEN", version: f.d.version }, data: { version: { increment: 1 } } });
          if (claimed.count !== 1) throw new Stop({ error: DRAFT_CHANGED, status: 409, conflict: true });
        }
        return tx.variationSignRequest.create({
          data: {
            tokenHash: hashOf(secret), projectKey: found[0].key, projectId: first.projectId, projectName: first.projectName,
            createdKind: sender.kind, createdById: sender.id, createdByName: sender.name.slice(0, 80),
            createdLinkId: sender.kind === "LINK" ? sender.linkId : null, createdLinkKind: sender.kind === "LINK" ? sender.linkKind : null, createdIp: sender.ip,
            lobosName: lobos ? sender.name.slice(0, 80) : null, lobosPosition: lobos ? p.lobosPosition : null,
            lobosPng: lobos?.png ?? null, lobosBytes: lobos?.bytes ?? null, lobosSha256: lobos?.sha256 ?? null,
            includePhotos: p.includePhotos, createdAt: now, expiresAt: linkExpiry(now),
            items: { create: found.map((f, i) => { const json = snapshotJson(f.snap); return { n: i + 1, draftId: f.d.id, draftVersion: f.d.version + 1, snapshot: json, snapshotSha256: sha(json), createdAt: now }; }) },
          },
          select: { id: true, expiresAt: true },
        });
      });
      return { secret, sent: { expiresAt: r.expiresAt.toISOString(), dockets: found.length, project: first.projectName } };
    } catch (e) {
      if (e instanceof Stop) return e.fail;
      throw e;
    }
  });
}

// ---------- cancelling a link ----------

// The sender, a supervisor link that may finish a draft on it, the owner and the coordinator. A reason is kept with it; the
// drafts still on it are unlocked (they were never changed).
export async function cancelFromLink(link: ResolvedLink, requestId: string, body: Record<string, unknown>, now = new Date()) {
  if (!linkMayFill(link)) return { error: "This link can't send variation dockets.", status: 403 } as Fail;
  return cancel(requestId, { id: link.person.id!, name: link.person.name }, body, now, async (q) =>
    (q.createdKind === "LINK" && q.createdById === link.person.id) || (await Promise.all(q.items.map((i) => findDraft(link, i.draftId, now)))).some(Boolean));
}
export async function cancelFromOffice(user: { id: string; name: string; email: string; role: string }, requestId: string, body: Record<string, unknown>, now = new Date()) {
  if (!maySeeDrafts(user, BUILDING_AGENT_EMAIL)) return { error: "You don't have permission to do that", status: 403 } as Fail;
  return cancel(requestId, { id: user.id, name: user.name }, body, now, async () => true);
}
type CancelSeen = { createdKind: string; createdById: string; items: { draftId: string }[] };
async function cancel(requestId: string, who: { id: string; name: string }, body: Record<string, unknown>, now: Date, may: (q: CancelSeen) => Promise<boolean>): Promise<{ ok: true } | Fail> {
  if (!signLinksOn()) return OFF;
  if (typeof requestId !== "string" || !ID.test(requestId)) return { error: "That link isn't there.", status: 404 };
  const c = parseCancel(body);
  if ("error" in c) return { error: c.error, status: 400 };
  const q = await prisma.variationSignRequest.findUnique({ where: { id: requestId }, select: { createdKind: true, createdById: true, items: { select: { draftId: true } } } });
  if (!q || !(await may(q))) return { error: "That link isn't there.", status: 404 };
  return serial(async (): Promise<{ ok: true } | Fail> => {
    const n = await prisma.variationSignRequest.updateMany({
      where: { id: requestId, cancelledAt: null, closedAt: null, expiresAt: { gt: now } },
      data: { cancelledAt: now, cancelledById: who.id, cancelledByName: who.name.slice(0, 80), cancelReason: c.reason },
    });
    return n.count ? { ok: true } : { error: "That link is already closed, cancelled or has run out.", status: 409 };
  });
}

// ---------- the client's page ----------

const REQUEST = {
  id: true, projectName: true, createdByName: true, lobosName: true, lobosPosition: true, lobosSha256: true, includePhotos: true, expiresAt: true, closedAt: true, cancelledAt: true,
  createdKind: true, createdById: true, createdLinkId: true, createdLinkKind: true,
  items: { orderBy: { n: "asc" }, select: { id: true, n: true, draftId: true, draftVersion: true, snapshot: true, snapshotSha256: true, signedAt: true, declinedAt: true, clientName: true, docketId: true } },
} as const;
async function requestFor(secret: unknown) {
  if (!isVSignSecret(secret)) return null;
  return prisma.variationSignRequest.findUnique({ where: { tokenHash: hashOf(secret) }, select: REQUEST });
}

// GET: the dockets to sign. A link that's been closed, cancelled or has run out shows only that.
export async function clientPage(secret: unknown, now = new Date(), tooFast?: TooFast): Promise<{ page: ClientPageDTO } | Fail> {
  if (!signLinksOn()) return { error: "Signing by link is switched off right now - call Lobos Contracting.", status: 503 };
  const q = await requestFor(secret);
  if (!q) return { error: LINK_NOT_VALID, status: 404 };
  if (tooFast?.(q.id)) return TOO_FAST;
  const st = requestState(q, now);
  if (st !== "OPEN") return { page: closedPage(st) };
  const dockets: ClientPageDTO["dockets"] = [];
  const nums = new Map((await prisma.variationDocket.findMany({ where: { id: { in: q.items.map((i) => i.docketId).filter((x): x is string => !!x) } }, select: { id: true, number: true } })).map((d) => [d.id, d.number]));
  let head: Snapshot | null = null;
  for (const i of q.items) {
    const s = readSnapshot(i.snapshot);
    if (!s) continue;
    head ??= s;
    const state = itemState(i);
    const photos = q.includePhotos && state === "OPEN" ? s.photoIds.map((m) => `/api/site/vsign/photo/${makeVSignPhotoTicket(q.id, i.id, m, now.getTime())}`) : [];
    dockets.push(clientDocket(s, i.n, state, i.snapshotSha256, photos, i.clientName, i.docketId ? nums.get(i.docketId) ?? null : null));
  }
  if (!head) return { error: LINK_NOT_VALID, status: 404 };
  return {
    page: {
      state: "OPEN", message: null, project: head.job.projectName, jobNo: head.job.jobNo, address: head.job.address, client: head.job.client,
      lobos: clientLobosLine(q), expiresAt: q.expiresAt.toISOString(),
      declaration: CLIENT_DECLARATION, dockets,
    },
  };
}

// The link closes once nothing on it is waiting (inside the same transaction as the answer that finished it).
async function closeIfDone(tx: Tx, requestId: string, now: Date) {
  const open = await tx.variationSignRequestItem.count({ where: { requestId, signedAt: null, declinedAt: null } });
  if (!open) await tx.variationSignRequest.updateMany({ where: { id: requestId, closedAt: null }, data: { closedAt: now } });
}
const stillOpen = async (tx: Tx, requestId: string, now: Date) =>
  (await tx.variationSignRequest.count({ where: { id: requestId, cancelledAt: null, closedAt: null, expiresAt: { gt: now } } })) === 1;

// POST: sign one docket, or say "Don't agree". -> { signed: "V-0012" } | { declined: true }
export async function clientAct(secret: unknown, body: Record<string, unknown>, ip: string | null, now = new Date(), tooFast?: TooFast): Promise<{ signed: string } | { declined: true } | Fail> {
  if (!signLinksOn()) return { error: "Signing by link is switched off right now - call Lobos Contracting.", status: 503 };
  const q = await requestFor(secret);
  if (!q) return { error: LINK_NOT_VALID, status: 404 };
  if (tooFast?.(q.id)) return TOO_FAST;
  if (requestState(q, now) !== "OPEN") return { error: LINK_GONE, status: 409 };
  const a = parseClient(body);
  if ("error" in a) return { error: a.error, status: 400 };
  const item = q.items.find((i) => i.n === a.n);
  if (!item) return { error: "That docket isn't on this link - reload the page.", status: 404 };
  if (itemState(item) !== "OPEN") return { error: item.signedAt ? "This docket has already been signed." : "You've already said you don't agree with this docket.", status: 409 };
  const snap = readSnapshot(item.snapshot);
  if (!snap || a.mark !== item.snapshotSha256 || sha(item.snapshot) !== item.snapshotSha256) return { error: "This docket changed - reload the page.", status: 409 };
  const where = cleanIp(ip);
  const answered: Fail = { error: "This docket has already been signed or answered - reload the page.", status: 409 };

  if (a.action === "DECLINE") {
    const out = await serial(() => prisma.$transaction(async (tx): Promise<{ declined: true } | Fail> => {
      if (!(await stillOpen(tx, q.id, now))) return { error: LINK_GONE, status: 409 };
      const done = await tx.variationSignRequestItem.updateMany({ where: { id: item.id, signedAt: null, declinedAt: null }, data: { declinedAt: now, declineReason: a.reason, ip: where } });
      if (done.count !== 1) return answered;
      await closeIfDone(tx, q.id, now);
      return { declined: true };
    }));
    // Never holds up (or fails) the answer.
    if (!("error" in out)) void alertDeclined(item.draftId, snap.job.projectName, now).catch((e) => console.error("variation sign-link alert", e instanceof Error ? e.name : "failed"));
    return out;
  }

  const client = parseSignature(a.signature, "client");
  if ("error" in client) return { error: client.error, status: 400 };
  if (q.lobosSha256 && client.sha256 === q.lobosSha256) return { error: "Your signature can't be the same picture as the Lobos one - sign it yourself.", status: 400 };
  const made = await serial(async (): Promise<{ id: string; number: number } | Fail> => {
    const lobos = await prisma.variationSignRequest.findUnique({ where: { id: q.id }, select: { lobosPng: true, lobosBytes: true, lobosSha256: true } });
    const draft = await prisma.variationDraft.findUnique({ where: { id: item.draftId }, select: { id: true, status: true, version: true, siteLinkId: true, linkKind: true, resourceId: true, officeUserId: true, officeUserName: true } });
    if (!lobos || !draft || draft.status !== "OPEN" || draft.version !== item.draftVersion) return { error: "This docket can't be signed on this link any more - ask Lobos Contracting for a new link.", status: 409 };
    const replaced = snap.replaces !== null ? await prisma.variationDocket.findUnique({ where: { number: snap.replaces }, select: { id: true } }) : null;
    try {
      const { row } = await allocateNumber(
        async () => (await prisma.variationDocket.aggregate({ _max: { number: true } }))._max.number ?? 0,
        (number) => prisma.$transaction(async (tx) => {
          if (!(await stillOpen(tx, q.id, now))) throw new Stop({ error: LINK_GONE, status: 409 });
          // The answer first, conditional: a second tap (or a cancel in between) writes nothing.
          const mine = await tx.variationSignRequestItem.updateMany({
            where: { id: item.id, signedAt: null, declinedAt: null },
            data: { clientName: a.name, clientPosition: a.position, clientPng: client.png, clientBytes: client.bytes, clientSha256: client.sha256, signedAt: now, ip: where },
          });
          if (mine.count !== 1) throw new Stop(answered);
          const docket = await tx.variationDocket.create({
            data: {
              number, jobId: snap.job.id, projectId: snap.job.projectId, day: snap.job.day,
              projectName: snap.job.projectName.slice(0, 200), jobNo: snap.job.jobNo, address: snap.job.address, client: snap.job.client,
              ticks: JSON.stringify(snap.ticks), otherText: snap.otherText, note: snap.note, photoIds: JSON.stringify(snap.photoIds),
              // An office send: the office user is the Lobos person on the docket, with no Lobos signature.
              customerName: a.name, customerPosition: a.position, lobosName: (q.lobosName ?? q.createdByName).slice(0, 80), lobosPosition: isOfficeSend(q) ? null : q.lobosPosition,
              signedAt: now, replacesId: replaced?.id ?? null,
              siteLinkId: q.createdLinkId ?? draft.siteLinkId, linkKind: q.createdLinkKind ?? draft.linkKind,
              // An office draft (16 Dec 2026): no supervisor - no person on the docket, "Prepared in the office by <name>".
              resourceId: q.createdKind === "LINK" ? q.createdById : draft.officeUserId ? null : draft.resourceId, createdAt: now,
              officePreparedBy: draft.officeUserId ? (draft.officeUserName ?? "the office").slice(0, 80) : null,
              tasks: { create: snap.tasks.map((t) => ({ n: t.n, description: t.description, men: t.men, start: t.start, finish: t.finish, hours: t.hours, hoursCalc: t.hoursCalc })) },
              items: { create: snap.items.map((x) => ({ n: x.n, quantity: x.quantity, unit: x.unit, type: x.type, comment: x.comment })) },
              signatures: {
                create: [
                  { role: "CUSTOMER", png: client.png, bytes: client.bytes, sha256: client.sha256 },
                  ...(lobos.lobosPng && lobos.lobosBytes != null && lobos.lobosSha256 ? [{ role: "LOBOS", png: Buffer.from(lobos.lobosPng), bytes: lobos.lobosBytes, sha256: lobos.lobosSha256 }] : []),
                ],
              },
            },
            select: { id: true, number: true },
          });
          await tx.variationDocketForm.create({ data: { formKey: `vsign-${item.id}`, docketId: docket.id } });
          await tx.variationSignRequestItem.updateMany({ where: { id: item.id, docketId: null }, data: { docketId: docket.id } });
          const sent = await tx.variationDraft.updateMany({ where: { id: draft.id, status: "OPEN", version: item.draftVersion }, data: { status: "SENT", docketId: docket.id, closedAt: now, version: { increment: 1 } } });
          if (sent.count !== 1) throw new Stop({ error: "This docket can't be signed on this link any more - ask Lobos Contracting for a new link.", status: 409 });
          await closeIfDone(tx, q.id, now);
          return docket;
        }),
      );
      return row;
    } catch (e) {
      if (e instanceof Stop) return e.fail;
      throw e;
    }
  });
  if ("error" in made) return made;
  // The same alert as any signed docket (the coordinator + the owner). Never holds up the answer.
  void alertSigned(made.id).catch((e) => console.error("variation alert", e instanceof Error ? e.message : "failed"));
  return { signed: docketNo(made.number) };
}

// A docket photo for the client's page: the ticket's request, docket and photo, re-checked - the link still open, photos
// ticked by the sender, that docket still waiting, the photo in its snapshot and still a checked docket photo. -> the
// stored name, or null (404).
export async function clientPhoto(ticket: unknown, now = new Date()): Promise<string | null> {
  if (!signLinksOn()) return null;
  const t = readVSignPhotoTicket(ticket, now.getTime());
  if (!t) return null;
  const i = await prisma.variationSignRequestItem.findUnique({
    where: { id: t.itemId },
    select: { requestId: true, snapshot: true, signedAt: true, declinedAt: true, request: { select: { includePhotos: true, closedAt: true, cancelledAt: true, expiresAt: true } } },
  });
  if (!i || i.requestId !== t.requestId || !i.request.includePhotos || requestState(i.request, now) !== "OPEN" || itemState(i) !== "OPEN") return null;
  if (!readSnapshot(i.snapshot)?.photoIds.includes(t.mediaId)) return null;
  const m = await prisma.mediaObject.findUnique({ where: { id: t.mediaId }, select: { area: true, state: true, kind: true } });
  return m && m.area === "VARIATION" && m.state === "READY" && m.kind === "PHOTO" ? mediaRef(t.mediaId) : null;
}

// "Client didn't agree to a variation docket - <project>": the supervisor link(s) that may finish that draft now (draftWhere
// - the draft's person and, for a stand-in's, its back-ups), the owner and every active coordinator. Words only - never
// the client's reason, never an amount.
export async function alertDeclined(draftId: string, projectName: string, now = new Date()): Promise<{ links: string[]; users: string[] }> {
  if (!signLinksOn()) return { links: [], users: [] };
  const d = await prisma.variationDraft.findUnique({ where: { id: draftId }, select: { resourceId: true, backupIds: true } });
  if (!d) return { links: [], users: [] };
  const people = [...new Set([d.resourceId, ...jsonList(d.backupIds)])];
  const links = await prisma.siteLink.findMany({
    where: liveLinks({ kind: { in: ["SUPERVISOR", "HANDOVER"] }, resourceId: { in: people } }, now),
    select: { id: true, kind: true, jobId: true, resourceId: true, resource: { select: { name: true } } },
  });
  const may: string[] = [];
  for (const l of links) {
    const link = { id: l.id, kind: l.kind as ResolvedLink["kind"], jobId: l.jobId, person: { id: l.resourceId, name: l.resource?.name ?? "" }, shared: false, toolboxes: [] };
    if (await findDraft(link, draftId, now)) may.push(l.id);
  }
  const users = (await prisma.user.findMany({ where: { active: true, OR: [{ role: "COORDINATOR" }, { email: OWNER_EMAIL }] }, select: { id: true } })).map((u) => u.id);
  await Promise.all([
    may.length ? pushToSiteLinks(may, declinedAlert(projectName, false), "normal") : 0,
    users.length ? pushToUsers(users, declinedAlert(projectName, true), "normal") : 0,
  ]);
  return { links: may, users };
}
