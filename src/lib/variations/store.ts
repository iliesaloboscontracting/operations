// Variation / Day docket, server side (Ilies approved 25 Nov 2026). Which jobs a link can do a docket for (the daily
// log's own list: today's jobs the person is on, until midday yesterday's too - a night shift; a hand-over link only its
// one job), sending one (numbered V-0001 ... on Send; the whole docket, its rows and both signatures in one create),
// the phone alert to the coordinator and the owner, and the office's list / docket / status. A sent docket is never
// updated or deleted - there is no such path here or in any route (variations.test.ts scans for one). No price is ever
// stored or shown. A docket can be sent from a saved draft (Ilies, 14 Dec 2026 - drafts.ts, draftAccess.ts): the same checks,
// and the draft is marked sent in the same transaction. Hours are a record only: nothing here reads or writes sign-ins, timesheets, JobActual, allocations or
// costs. Docket content is untrusted data - shown as text, never acted on.
import { prisma } from "../prisma";
import { resolveLink, type ResolvedLink } from "../siteLinks";
import { loggableJobs } from "../dailyLog/store";
import { linkLabel } from "../dailyLog/money";
import { mediaOn } from "../media/store";
import { MEDIA_LIMITS } from "../media/rules";
import { fromSydneyLocal } from "../shiftTimes";
import { pushToUsers } from "../push";
import { OWNER_EMAIL } from "../owner";
import { Prisma } from "@prisma/client";
import { BUILDING_AGENT_EMAIL } from "../session";
import {
  AGENT_NO_STATUS, LIMITS, STATUS_LABEL, alertRecipients, allocateNumber, currentStatus, docketNo, isAgentEmail, isStatus, linkMayFill, mayReadVariations, parseDocket,
  replaceRefusal, signedAlert, statusChange, totalHours, variationItemMode, variationsOn, type LinkDocketDTO, type LinkJobDTO, type LinkViewDTO, type OfficeDetailDTO, type OfficeRowDTO, type Status,
} from "./rules";
import { formKeyOf, startedEarlier } from "./draftRules";
import { closedReason, draftForSend, draftList, draftPhotoProblem, jobForDraft, jobNote, sentWithKey } from "./draftAccess";
import { SIGNED_CHANGED, signedMark } from "./signedMark";
import { serial } from "./serial";
import { isOfficeSend, signLinksOn, type RemoteSignDTO } from "./signLinkRules";
import { liveItemFor } from "./signLinkLock";
import { IDENTICAL_SIGNATURES, identicalSignatures, parseSignature } from "./signature";
import { preparedWords } from "./officeDraftRules";

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
export const sydneyDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(d);
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + n); return isoDay(d); };
const sydneyMidnight = (day: string) => fromSydneyLocal(`${day}T00:00`) ?? new Date(`${day}T00:00:00.000Z`);
export const dayStart = (now: Date) => sydneyMidnight(sydneyDay(now)); // when today began, in Sydney
const dayText = (day: string) => new Date(`${day}T00:00:00.000Z`).toLocaleDateString("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const jsonList = (s: string | null | undefined): string[] => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; } };
type Fail = { error: string; status: number; conflict?: true; sent?: string; resign?: true; newKey?: true };

// One send (and one office status change) at a time on this server (serial.ts): the day's cap, the number and the status are
// each checked and written together. The unique docket number is the backstop across processes.

// ---------- the link ----------

// A link that can fill in a docket: a person's SUPERVISOR link, or a HANDOVER link (its one job). resolveLink never
// accepts DRIVER or POSTER; OFFICE (and the yard's shared link) are refused here.
export async function resolveVariationLink(token: unknown): Promise<ResolvedLink | null> {
  const link = await resolveLink(token);
  return link && linkMayFill(link) ? link : null;
}

// The jobs this link can do a docket for now, with the project's details filled in (or the board job's own, when it
// has no project). The 48-hour window (Ilies, 27 Nov 2026): the person's jobs today and the two days before
// (VARIATION_DAYS_BACK), so tipping done the next day can still go on that job's docket. Same people rule as the daily
// log (lib/dailyLog/store.ts loggableJobs).
export const VARIATION_DAYS_BACK = 2;
export async function variationJobs(link: ResolvedLink, now = new Date()) {
  const jobs = await loggableJobs(link, now, { daysBack: VARIATION_DAYS_BACK });
  const pids = [...new Set(jobs.map((j) => j.projectId).filter((x): x is string => !!x))];
  const [projects, own] = await Promise.all([
    pids.length ? prisma.project.findMany({ where: { id: { in: pids } }, select: { id: true, name: true, client: true, address: true, jobNo: true } }) : [],
    jobs.length ? prisma.job.findMany({ where: { id: { in: jobs.map((j) => j.id) } }, select: { id: true, client: true, siteAddress: true, siteCode: true } }) : [],
  ]);
  return jobs.map((j) => {
    const p = projects.find((x) => x.id === j.projectId);
    const o = own.find((x) => x.id === j.id);
    return {
      id: j.id, projectId: j.projectId ?? null, day: isoDay(j.date), night: j.shift === "NIGHT",
      projectName: p?.name ?? j.title, jobNo: p?.jobNo ?? o?.siteCode ?? null, address: p?.address ?? o?.siteAddress ?? null, client: p?.client ?? o?.client ?? null,
    };
  });
}
type VJob = Awaited<ReturnType<typeof variationJobs>>[number];

export const linkJob = (j: VJob): LinkJobDTO => ({
  id: j.id, day: j.day, night: j.night,
  label: `${linkLabel(j.projectName, "Job")}${j.night ? " (night)" : ""} · ${dayText(j.day)}`,
  projectName: linkLabel(j.projectName, "Job"), jobNo: j.jobNo ? linkLabel(j.jobNo, "") || null : null,
  address: j.address ? linkLabel(j.address, "") || null : null, client: j.client ? linkLabel(j.client, "") || null : null,
});

const LINK_DOCKET = {
  id: true, number: true, day: true, projectName: true, createdAt: true, ticks: true, customerName: true, replacesId: true, photoIds: true,
  tasks: { select: { n: true, description: true, men: true, start: true, finish: true, hours: true }, orderBy: { n: "asc" } },
  items: { select: { n: true, quantity: true, unit: true, type: true, comment: true }, orderBy: { n: "asc" } },
} as const;

// This link's own dockets from today and the last 7 days (read-only on the phone) - no signatures.
async function linkDockets(link: ResolvedLink, now: Date, ids?: string[]): Promise<LinkDocketDTO[]> {
  const since = sydneyMidnight(addDays(sydneyDay(now), -LIMITS.sentDays));
  const rows = await prisma.variationDocket.findMany({
    where: { siteLinkId: link.id, ...(ids ? { id: { in: ids } } : { createdAt: { gte: since } }) },
    orderBy: { number: "desc" }, take: 60, select: LINK_DOCKET,
  });
  const repl = await numbersOf(rows.map((r) => r.replacesId));
  return rows.map((r) => ({
    id: r.id, number: docketNo(r.number), day: r.day, project: linkLabel(r.projectName, "Job"), sentAt: r.createdAt.toISOString(),
    ticks: jsonList(r.ticks), customerName: r.customerName, replaces: r.replacesId ? repl.get(r.replacesId) ?? null : null,
    tasks: r.tasks, items: r.items, photos: jsonList(r.photoIds).length,
  }));
}
async function numbersOf(ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  if (!want.length) return new Map();
  const rows = await prisma.variationDocket.findMany({ where: { id: { in: want } }, select: { id: true, number: true } });
  return new Map(rows.map((r) => [r.id, docketNo(r.number)]));
}

// GET on the link: the jobs, who signs for Lobos, its own sent dockets, and whether photos can go (the media bucket).
export async function linkView(link: ResolvedLink, now = new Date()): Promise<LinkViewDTO> {
  const [jobs, drafts, sent, sentToday] = await Promise.all([
    variationJobs(link, now),
    draftList(link, null, now),
    linkDockets(link, now),
    prisma.variationDocket.count({ where: { siteLinkId: link.id, createdAt: { gte: sydneyMidnight(sydneyDay(now)) } } }),
  ]);
  return {
    on: true, jobs: jobs.map(linkJob), personId: link.person.id ?? link.id, lobosName: link.person.name, drafts, sent, sentToday, perDay: LIMITS.perLinkDay,
    media: mediaOn() ? { on: true, kinds: ["PHOTO"], photoMaxBytes: MEDIA_LIMITS.photoMaxBytes } : { on: false },
    limits: { tasks: LIMITS.tasks, items: LIMITS.items, photos: LIMITS.photos },
    itemMode: variationItemMode(),
    signLinks: signLinksOn(),
  };
}

class DraftMoved extends Error {}

// POST on the link: Send. Checked in full first (parseDocket, both signatures' bytes, the job is one of this link's
// now, the photos are this link's READY docket photos for that job, the docket it replaces is on the same job / project),
// then - one at a time - the day's cap, the number and the one create. With draftId + draftVersion it's a saved draft being
// finished: on its own job whatever the day (draftAccess.ts jobForDraft), with that draft's photos, and only if it's still
// open and still the version the client was shown - the docket and "sent" are written together, so one draft is one
// docket. Any refusal leaves the draft as it was. The same form sent twice (the first reply was lost) is one docket: its mark
// (formKey) is written with the docket (VariationDocketForm, unique), and the second is told the number (VDR-003).
export async function sendDocket(link: ResolvedLink, body: Record<string, unknown>, now = new Date()): Promise<{ docket: LinkDocketDTO } | Fail> {
  if (!linkMayFill(link)) return { error: "This link can't send variation dockets.", status: 403 };
  const formKey = formKeyOf(body.formKey);
  const already = await sentWithKey(link, formKey);
  if (already) return already;
  const p = parseDocket(body);
  if ("error" in p) return { error: p.error, status: 400 };
  const cust = parseSignature(p.customerSignature, "client");
  if ("error" in cust) return { error: cust.error, status: 400 };
  const lobos = parseSignature(p.lobosSignature, "Lobos");
  if ("error" in lobos) return { error: lobos.error, status: 400 };
  if (identicalSignatures(cust, lobos)) return { error: IDENTICAL_SIGNATURES, status: 400 }; // VD-004
  if (body.signedMark !== signedMark(body)) return { error: SIGNED_CHANGED, status: 409, resign: true }; // not the words the client signed (14 Dec 2026)
  const from = await draftForSend(link, body, now);
  if ("error" in from) return from;
  const draft = from.draft;
  const allowed = await variationJobs(link, now);
  const job = draft ? await jobForDraft(draft, p.jobId, allowed) : allowed.find((j) => j.id === p.jobId);
  if (!job) return { error: "That job isn't one you can do a docket for today.", status: 403 };
  if ("error" in job) return job;

  // VD-001: only the person who sent a docket corrects it (same project / job).
  let replacesId: string | null = null;
  if (p.replaces !== null) {
    const r = await prisma.variationDocket.findUnique({ where: { number: p.replaces }, select: { id: true, number: true, jobId: true, projectId: true, resourceId: true } });
    const refused = replaceRefusal(r, job, link.person.id, p.replaces);
    if (refused || !r) return { error: refused ?? "not found", status: 400 };
    replacesId = r.id;
  }
  if (draft) {
    const refused = await draftPhotoProblem(p.photoIds, job.id, link, draft);
    if (refused) return refused;
  } else if (p.photoIds.length) {
    const rows = await prisma.mediaObject.findMany({ where: { id: { in: p.photoIds } }, select: { id: true, area: true, siteLinkId: true, jobId: true, state: true, kind: true } });
    const ok = p.photoIds.every((id) => { const m = rows.find((x) => x.id === id); return !!m && m.area === "VARIATION" && m.siteLinkId === link.id && m.jobId === job.id && m.state === "READY" && m.kind === "PHOTO"; });
    if (!ok) return { error: "A photo couldn't be found - add it again.", status: 400 };
  }

  const made = await serial(async (): Promise<{ id: string } | Fail> => {
    const twice = await sentWithKey(link, formKey); // two taps at once: the first one's docket is in by now
    if (twice) return twice;
    const today = await prisma.variationDocket.count({ where: { siteLinkId: link.id, createdAt: { gte: sydneyMidnight(sydneyDay(now)) } } });
    if (today >= LIMITS.perLinkDay) return { error: "That's a lot of dockets today - call the office.", status: 429 };
    const create = (db: Prisma.TransactionClient, number: number) =>
      db.variationDocket.create({
        data: {
          number, jobId: job.id, projectId: job.projectId, day: job.day,
          projectName: job.projectName.slice(0, 200), jobNo: job.jobNo, address: job.address, client: job.client,
          ticks: JSON.stringify(p.ticks), otherText: p.otherText, note: p.note, photoIds: JSON.stringify(p.photoIds),
          customerName: p.customerName, customerPosition: p.customerPosition, lobosName: link.person.name.slice(0, 80), lobosPosition: p.lobosPosition,
          signedAt: now, replacesId, siteLinkId: link.id, linkKind: link.kind, resourceId: link.person.id,
          tasks: { create: p.tasks.map((t) => ({ n: t.n, description: t.description, men: t.men, start: t.start, finish: t.finish, hours: t.hours, hoursCalc: t.hoursCalc })) },
          items: { create: p.items.map((x) => ({ n: x.n, quantity: x.quantity, unit: x.unit, type: x.type, comment: x.comment })) },
          signatures: {
            create: [
              { role: "CUSTOMER", png: cust.png, bytes: cust.bytes, sha256: cust.sha256 },
              { role: "LOBOS", png: lobos.png, bytes: lobos.bytes, sha256: lobos.sha256 },
            ],
          },
        },
        select: { id: true },
      });
    try {
      const { row } = await allocateNumber(
        async () => (await prisma.variationDocket.aggregate({ _max: { number: true } }))._max.number ?? 0,
        (number) => prisma.$transaction(async (tx) => {
          const docket = await create(tx, number);
          if (formKey) await tx.variationDocketForm.create({ data: { formKey, docketId: docket.id } });
          // A save of this very form that got in while it was being sent (VDR-003): that draft is this docket too.
          const stray = formKey ? await tx.variationDraft.findFirst({ where: { formKey, status: "OPEN", resourceId: link.person.id!, id: { not: draft?.id ?? "-" } }, select: { id: true, version: true } }) : null;
          // VSL-004 (Ilies approved 16 Dec 2026): never a draft that is with the client on a live link - it stays for the client.
          if (stray && !(await liveItemFor(stray.id, now, tx))) await tx.variationDraft.updateMany({
            where: { id: stray.id, status: "OPEN", version: stray.version },
            data: { status: "SENT", docketId: draft ? null : docket.id, closedAt: now, version: { increment: 1 }, savedById: link.person.id!, savedBy: link.person.name.slice(0, 80), savedLinkId: link.id },
          });
          if (!draft) return docket;
          const done = await tx.variationDraft.updateMany({
            where: { id: draft.id, status: "OPEN", version: draft.version },
            data: { status: "SENT", docketId: docket.id, closedAt: now, version: { increment: 1 }, savedById: link.person.id!, savedBy: link.person.name.slice(0, 80), savedLinkId: link.id },
          });
          if (done.count !== 1) throw new DraftMoved(); // another phone got there first: nothing is written
          return docket;
        }),
      );
      return row;
    } catch (e) {
      const sent = e instanceof DraftMoved ? null : await sentWithKey(link, formKey);
      if (sent) return sent;
      if (!draft || !(e instanceof DraftMoved)) throw e;
      return closedReason((await prisma.variationDraft.findUnique({ where: { id: draft.id }, select: { status: true, docketId: true } })) ?? draft);
    }
  });
  if ("error" in made) return made;
  // The alert never holds up (or fails) the send.
  void alertSigned(made.id).catch((e) => console.error("variation alert", e instanceof Error ? e.message : "failed"));
  const [docket] = await linkDockets(link, now, [made.id]);
  return { docket };
}

// ---------- the phone alert (Ilies: Alex and me) ----------

// "Variation V-0012 signed - <project> (<supervisor>)" to every active COORDINATOR login and the owner - their own
// phones (the devices they turned alerts on for; none, nothing sent). Words only, no money. -> devices reached.
export async function alertSigned(docketId: string): Promise<number> {
  if (!variationsOn()) return 0;
  const d = await prisma.variationDocket.findUnique({ where: { id: docketId }, select: { id: true, number: true, projectName: true, lobosName: true, officePreparedBy: true } });
  if (!d) return 0;
  // Prepared in the office (16 Dec 2026): no supervisor - "(Prepared in the office by Alex R)".
  const msg = signedAlert({ id: d.id, number: d.number, projectName: d.projectName, supervisor: d.officePreparedBy ? preparedWords(d.officePreparedBy) : d.lobosName });
  if (!msg) return 0;
  const users = await prisma.user.findMany({ where: { active: true, OR: [{ role: "COORDINATOR" }, { email: OWNER_EMAIL }] }, select: { id: true, role: true, email: true, active: true } });
  const to = alertRecipients(users, OWNER_EMAIL);
  return to.length ? pushToUsers(to, msg, "normal") : 0;
}

// ---------- the office ----------

type Who = { id: string; name: string; role: string; email: string };
// VD-002: the Building Agent login (Operations AI) looks only - no status change, no signature, no photo.
export const isAgent = (who: { email: string }) => isAgentEmail(who.email, BUILDING_AGENT_EMAIL);
const OFFICE_ROW = {
  id: true, number: true, day: true, projectId: true, projectName: true, jobNo: true, client: true, ticks: true, lobosName: true, officePreparedBy: true,
  customerName: true, createdAt: true, replacesId: true, photoIds: true,
  tasks: { select: { hours: true } }, _count: { select: { items: true } },
} as const;

async function statusesOf(ids: string[]): Promise<Map<string, Status>> {
  const ev = ids.length ? await prisma.variationStatusEvent.findMany({ where: { docketId: { in: ids } }, select: { id: true, docketId: true, status: true, createdAt: true } }) : [];
  const by = new Map<string, { id: string; status: string; createdAt: Date }[]>();
  for (const e of ev) by.set(e.docketId, [...(by.get(e.docketId) ?? []), e]);
  return new Map(ids.map((id) => [id, currentStatus(by.get(id) ?? [])]));
}

// Bug fix (25 Nov 2026): the status filter and the coordinator's card ask the database, so they're complete however
// many dockets there are. A docket's status is its newest event's (by time, then id - currentStatus() agrees), or
// To price when it has none. The (docketId, createdAt) index makes the inner look-up cheap.
const statusIs = (status: Status) => Prisma.sql`COALESCE((SELECT e."status" FROM "VariationStatusEvent" e WHERE e."docketId" = d."id" ORDER BY e."createdAt" DESC, e."id" DESC LIMIT 1), 'TO_PRICE') = ${status}`;
const projectIs = (projectId?: string) => (projectId ? Prisma.sql`AND d."projectId" = ${projectId}` : Prisma.empty);
async function idsWithStatus(status: Status, projectId: string | undefined, limit: number): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT d."id" AS id FROM "VariationDocket" d WHERE ${statusIs(status)} ${projectIs(projectId)} ORDER BY d."number" DESC LIMIT ${limit}`);
  return rows.map((r) => r.id);
}
async function countWithStatus(status: Status): Promise<number> {
  const rows = await prisma.$queryRaw<{ n: bigint | number }[]>(Prisma.sql`SELECT COUNT(*) AS n FROM "VariationDocket" d WHERE ${statusIs(status)}`);
  return Number(rows[0]?.n ?? 0);
}

// VD-001: EVERY docket that replaces each of these, oldest first ("Replaced by V-0015, V-0018").
async function correctionsOf(ids: string[]): Promise<Map<string, { id: string; number: string }[]>> {
  const rows = ids.length ? await prisma.variationDocket.findMany({ where: { replacesId: { in: ids } }, select: { id: true, number: true, replacesId: true }, orderBy: { number: "asc" } }) : [];
  const m = new Map<string, { id: string; number: string }[]>();
  for (const r of rows) m.set(r.replacesId!, [...(m.get(r.replacesId!) ?? []), { id: r.id, number: docketNo(r.number) }]);
  return m;
}

type Row = { id: string; number: number; day: string; projectId: string | null; projectName: string; jobNo: string | null; client: string | null; ticks: string; lobosName: string; officePreparedBy: string | null; customerName: string; createdAt: Date; replacesId: string | null; photoIds: string; tasks: { hours: number | null }[]; _count: { items: number } };
// Dockets sent to the client from the office (no Lobos signature - Ilies, 16 Dec 2026: "no signature require from office").
// VSL-011: by the link's kind (signLinkRules.ts isOfficeSend), never by an empty name.
async function officeSentOf(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await prisma.variationSignRequestItem.findMany({ where: { docketId: { in: ids }, request: { createdKind: "OFFICE" } }, select: { docketId: true } });
  return new Set(rows.map((x) => x.docketId!));
}
export const officeSentWords = (name: string) => `Sent from the office by ${name} - no Lobos signature`;
function officeRow(r: Row, status: Status, repl: Map<string, string>, by: Map<string, { id: string; number: string }[]>, office: Set<string>): OfficeRowDTO {
  const fixes = by.get(r.id) ?? [];
  return {
    id: r.id, number: docketNo(r.number), day: r.day, projectId: r.projectId ?? "", project: r.projectName, jobNo: r.jobNo, client: r.client,
    ticks: jsonList(r.ticks), supervisor: r.officePreparedBy ? preparedWords(r.officePreparedBy) : office.has(r.id) ? officeSentWords(r.lobosName) : r.lobosName, customerName: r.customerName, sentAt: r.createdAt.toISOString(),
    status, statusLabel: STATUS_LABEL[status], replaces: r.replacesId ? repl.get(r.replacesId) ?? null : null, replacedBy: fixes.length ? fixes.map((x) => x.number).join(", ") : null,
    tasks: r.tasks.length, items: r._count.items, photos: jsonList(r.photoIds).length, hours: totalHours(r.tasks),
  };
}

const LIST_MAX = 500;
// /variations: newest first, by project and by office status. With a status the database picks the dockets (so an old
// "To price" one is never left out); without one, the newest 500.
export async function officeList(f: { projectId?: string; status?: string }) {
  const status = isStatus(f.status) ? f.status : null;
  const ids = status ? await idsWithStatus(status, f.projectId, LIST_MAX) : null;
  const rows = await prisma.variationDocket.findMany({
    where: { ...(f.projectId ? { projectId: f.projectId } : {}), ...(ids ? { id: { in: ids } } : {}) },
    orderBy: { number: "desc" }, take: LIST_MAX, select: OFFICE_ROW,
  });
  const rowIds = rows.map((r) => r.id);
  const [st, repl, by, projects, office] = await Promise.all([
    status ? Promise.resolve(new Map(rowIds.map((id) => [id, status] as const))) : statusesOf(rowIds), numbersOf(rows.map((r) => r.replacesId)), correctionsOf(rowIds),
    prisma.variationDocket.findMany({ where: { projectId: { not: null } }, distinct: ["projectId"], select: { projectId: true, projectName: true }, orderBy: { projectName: "asc" } }),
    officeSentOf(rowIds),
  ]);
  return {
    rows: rows.map((r) => officeRow(r, st.get(r.id) ?? "TO_PRICE", repl, by, office)),
    projects: projects.map((p) => ({ id: p.projectId!, label: p.projectName })), statuses: Object.entries(STATUS_LABEL).map(([key, label]) => ({ key, label })),
  };
}

// The coordinator's "Variations to price" card: how many (one COUNT), and the latest few - never every docket.
export async function toPriceCard(latest = 5) {
  const [count, ids] = await Promise.all([countWithStatus("TO_PRICE"), idsWithStatus("TO_PRICE", undefined, latest)]);
  const rows = ids.length ? await prisma.variationDocket.findMany({ where: { id: { in: ids } }, orderBy: { number: "desc" }, select: OFFICE_ROW }) : [];
  const [repl, office] = await Promise.all([numbersOf(rows.map((r) => r.replacesId)), officeSentOf(rows.map((r) => r.id))]);
  return { count, latest: rows.map((r) => officeRow(r, "TO_PRICE", repl, new Map(), office)) };
}

// One docket, for the printable page.
export async function officeDetail(id: string, who: Who): Promise<OfficeDetailDTO | null> {
  if (typeof id !== "string" || !/^[a-z0-9]{10,40}$/.test(id)) return null;
  const d = await prisma.variationDocket.findUnique({
    where: { id },
    select: {
      ...OFFICE_ROW, jobId: true, resourceId: true, address: true, otherText: true, note: true, customerPosition: true, lobosPosition: true, signedAt: true, linkKind: true,
      tasks: { select: { n: true, description: true, men: true, start: true, finish: true, hours: true, hoursCalc: true }, orderBy: { n: "asc" } },
      items: { select: { n: true, quantity: true, unit: true, type: true, comment: true }, orderBy: { n: "asc" } },
      signatures: { select: { role: true } },
    },
  });
  if (!d) return null;
  const [events, repl, by, draft, jobSays, remote] = await Promise.all([
    prisma.variationStatusEvent.findMany({ where: { docketId: id }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] }),
    numbersOf([d.replacesId]), correctionsOf([id]),
    prisma.variationDraft.findUnique({ where: { docketId: id }, select: { createdAt: true, resourceId: true, personName: true } }),
    jobNote(d.jobId),
    remoteSign(id),
  ]);
  const status = currentStatus(events);
  const agent = isAgent(who);
  return {
    ...officeRow(d, status, repl, by, remote?.noLobosSignature ? new Set([d.id]) : new Set()),
    jobId: d.jobId, address: d.address, otherText: d.otherText, note: d.note, customerPosition: d.customerPosition,
    lobosName: d.lobosName, lobosPosition: d.lobosPosition, signedAt: d.signedAt.toISOString(), linkKind: d.linkKind,
    draftStartedAt: draft && startedEarlier(sydneyDay(draft.createdAt), sydneyDay(d.signedAt)) ? draft.createdAt.toISOString() : null,
    draftStartedBy: draft && !d.officePreparedBy && draft.resourceId !== d.resourceId ? draft.personName : null, jobNote: jobSays,
    officePreparedBy: d.officePreparedBy,
    replacesId: d.replacesId, corrections: by.get(id) ?? [],
    taskRows: d.tasks.map((t) => ({ ...t, edited: t.hours != null && t.hoursCalc != null && Math.abs(t.hours - t.hoursCalc) > 0.001 })),
    itemRows: d.items,
    photoIds: agent ? [] : jsonList(d.photoIds),
    signatures: { customer: d.signatures.some((s) => s.role === "CUSTOMER"), lobos: d.signatures.some((s) => s.role === "LOBOS") },
    filesHidden: agent,
    history: events.map((e) => ({ status: e.status, label: STATUS_LABEL[e.status as Status] ?? e.status, from: STATUS_LABEL[e.fromStatus as Status] ?? e.fromStatus, note: e.note, by: e.byName, at: e.createdAt.toISOString() })),
    canSetStatus: mayReadVariations(who.role) && !agent,
    remote,
  };
}

// How a docket signed by the client on a "Send to client to sign" link was signed (16 Dec 2026): when the client signed,
// who signed for Lobos (in the office or on site) and when, who sent it, whether the photos were shown. null = signed on
// the phone as before.
async function remoteSign(docketId: string): Promise<RemoteSignDTO | null> {
  const i = await prisma.variationSignRequestItem.findUnique({
    where: { docketId },
    select: { signedAt: true, ip: true, draftId: true, request: { select: { createdKind: true, createdByName: true, createdAt: true, createdIp: true, lobosName: true, lobosPosition: true, includePhotos: true } } },
  });
  if (!i?.signedAt) return null;
  const q = i.request;
  // VSL-010: the supervisor the draft belongs to (its resourceId), else the name stored on the draft.
  const draft = await prisma.variationDraft.findUnique({ where: { id: i.draftId }, select: { resourceId: true, personName: true, officeUserId: true } });
  // An office draft has no supervisor (16 Dec 2026) - the docket says who prepared it instead.
  const person = draft?.resourceId && !draft.officeUserId ? await prisma.resource.findUnique({ where: { id: draft.resourceId }, select: { name: true } }) : null;
  return {
    clientSignedAt: i.signedAt.toISOString(), lobosSignedAt: q.createdAt.toISOString(), lobosWhere: q.createdKind === "OFFICE" ? "OFFICE" : "SITE",
    lobosName: q.lobosName ?? q.createdByName, lobosPosition: q.lobosPosition, sentBy: q.createdByName, photosShown: q.includePhotos,
    noLobosSignature: isOfficeSend(q), // VSL-011
    supervisor: draft?.officeUserId ? null : person?.name ?? draft?.personName ?? null,
    sameIp: !!i.ip && !!q.createdIp && i.ip === q.createdIp, // VSL-005: information only, never blocks
  };
}

// The office status: a new event (never an edit), one at a time; the docket itself is never touched.
export async function setStatus(id: string, who: Who, body: Record<string, unknown>): Promise<{ status: Status } | Fail> {
  if (!mayReadVariations(who.role)) return { error: "You don't have permission to do that", status: 403 };
  if (isAgent(who)) return { error: AGENT_NO_STATUS, status: 403 }; // VD-002
  if (typeof id !== "string" || !/^[a-z0-9]{10,40}$/.test(id)) return { error: "not found", status: 404 };
  return serial(async () => {
    const d = await prisma.variationDocket.findUnique({ where: { id }, select: { id: true } });
    if (!d) return { error: "not found", status: 404 };
    const events = await prisma.variationStatusEvent.findMany({ where: { docketId: id }, select: { id: true, status: true, createdAt: true } });
    const current = currentStatus(events);
    const c = statusChange(current, body);
    if ("error" in c) return { error: c.error, status: body.from !== undefined && body.from !== current ? 409 : 400 };
    await prisma.variationStatusEvent.create({ data: { docketId: id, status: c.to, fromStatus: current, note: c.note, byUserId: who.id, byName: who.name.slice(0, 80) } });
    return { status: c.to };
  });
}

// A signature image (CUSTOMER / LOBOS) - the office routes only.
export async function signaturePng(id: string, role: string): Promise<Buffer | null> {
  if (!/^[a-z0-9]{10,40}$/.test(id) || (role !== "CUSTOMER" && role !== "LOBOS")) return null;
  const s = await prisma.variationSignature.findUnique({ where: { docketId_role: { docketId: id, role } }, select: { png: true } });
  return s ? Buffer.from(s.png) : null;
}
// Is this media id one of the docket's photos?
export async function docketHasPhoto(id: string, mediaId: string): Promise<boolean> {
  if (!/^[a-z0-9]{10,40}$/.test(id) || !/^[a-z0-9]{10,40}$/.test(mediaId)) return false;
  const d = await prisma.variationDocket.findUnique({ where: { id }, select: { photoIds: true } });
  return !!d && jsonList(d.photoIds).includes(mediaId);
}
