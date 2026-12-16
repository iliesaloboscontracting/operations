// "Send to client to sign" (Ilies, 16 Dec 2026: "i need a way to send variation dockets to clients to sign. is there a way
// where we can send them a link they click on and when they open it up it brings them to the dockets we need signed. they
// sign and the links closes"; "i want the ability to send to client from the office as well. myself and alex"; a "Don't
// agree" button; photos "an option"; and, the same day: when the office sends, "myself or alex" sign for Lobos). The plain
// rules: no server imports, so the phone, the office panel, the client's page, the store and `npm test`
// (signLinks.test.ts) read the same ones.
//
// - Who sends: a supervisor's link (or a hand-over link) on its own OPEN drafts (draftAccess.ts draftWhere), or the owner /
//   the COORDINATOR in the office (draftRules.ts maySeeDrafts) - never a Manager, another Admin, a director or the
//   Building Agent login. Whoever sends signs for Lobos first, on the same pad with the same PNG checks. One link = one
//   client + one project, one or more drafts; a draft is on at most one live link; 7 days; 30 links a sender a Sydney day.
// - What the client sees and signs is a SNAPSHOT of each draft taken when the link was made (and its sha256) - never the
//   draft as it is later. While a draft is on a live link it can't be saved, discarded or sent the normal way.
// - The client signs (name, position, "I have read this docket", a finger signature that isn't the Lobos one) or says
//   "Don't agree" with a reason. A signature makes the V-numbered docket straight away - both signatures, as every docket.
//   "Don't agree" takes it off the link; its draft is open again. When every docket on it is signed or declined, the link
//   closes. Expired, cancelled and closed links show only that.
// - No price, amount or internal id on the client's page; no email or SMS is sent by the system.
// - Everything the client types is untrusted data - shown as words, never followed.
import { assertNoMoney } from "../moneyGuard";
import { linkLabel } from "../dailyLog/money";
import { UNSAFE_NAME, UNSAFE_TEXT } from "../unsafeText";
import { MONEY_REFUSED, docketNo, hasMoney, itemQty, line, lines, parseDocket, r2, tickLabel, variationsOn, type ItemMode } from "./rules";
import type { DraftContent } from "./draftRules";

// Kill switch: VARIATION_SIGN_LINKS=off -> every sign-link route 503 and the buttons are hidden. Off too whenever
// VARIATION_DOCKETS=off.
// VSL-011 (Ilies approved 16 Dec 2026: "fix VSL-011"): THE one test of an office send (no Lobos signature) - the kind the link was
// made as, never whether a name or signature happens to be empty (a supervisor with a blank name still signed for Lobos).
export const isOfficeSend = (q: { createdKind: string }) => q.createdKind === "OFFICE";
// The client page's Lobos line: who signed for Lobos before sending, or none for an office send.
export const clientLobosLine = (q: { createdKind: string; lobosName: string | null; lobosPosition: string | null }) =>
  isOfficeSend(q) ? null : { name: linkLabel(q.lobosName ?? "", "Lobos Contracting"), position: q.lobosPosition };
export const signLinksOn = (env: Record<string, string | undefined> = process.env) =>
  variationsOn(env) && (env.VARIATION_SIGN_LINKS ?? "").trim().toLowerCase() !== "off";
export const SIGN_LINKS_OFF = "Sending dockets to the client by link is switched off right now - get them signed on the phone, or call the office.";

export const SIGN_LINK_LIMITS = {
  days: 7, // a link lasts 7 days
  perSenderDay: 30, // links one sender makes in a Sydney day
  draftsPerLink: 20,
  readsPerMinute: 60, writesPerMinute: 20, // the client's page, per link
  ipReadsPerMinute: 240, ipWritesPerMinute: 60, // the client's page, per address (all links)
  signBodyBytes: 400 * 1024, // a client's sign: a 200 KB signature as base64 (~270 KB) + the words
  sendBodyBytes: 400 * 1024, // a send: the Lobos signature + the draft list
  name: 80, position: 80, reason: 500, cancelReason: 300,
} as const;

// ---------- the words ----------

export const DRAFT_WITH_CLIENT = "This docket is with the client to sign – cancel the link to change it";
export const ONE_PROJECT = "Pick dockets from one project - one link is for one client and one project.";
export const ALREADY_ON_LINK = "is already with the client on another link - cancel that link first.";
export const SENDER_DAY_FULL = "That's 30 links today - call the office.";
export const LINK_NOT_VALID = "This link isn't valid. Ask Lobos Contracting for a new one.";
export const LINK_GONE = "This link has already been used, cancelled or has run out. Ask Lobos Contracting for a new one.";
export const CLIENT_DECLARATION = "I have read this docket. Lobos Contracting keeps this docket, my name, my signature and the internet address I signed from as the record of this work.";
export const CLIENT_TOO_FAST = "Too many tries - wait a minute and try again.";

// ---------- what goes on the link ----------

// Exactly what the client is shown and signs. Built field by field (never a signature), from the saved draft and its job,
// checked as a docket is - only a complete docket can go on a link.
export type SnapshotTask = { n: number; description: string; men: number | null; start: string | null; finish: string | null; hours: number | null; hoursCalc: number | null };
export type SnapshotItem = { n: number; quantity: number | null; unit: string; type: string; comment: string | null };
export type Snapshot = {
  v: 1;
  job: { id: string; projectId: string | null; day: string; night: boolean; projectName: string; jobNo: string | null; address: string | null; client: string | null };
  supervisor: string; // whose draft it is (the person on site) - or, office: true, the office login that prepared it
  office?: true; // prepared in the office (16 Dec 2026) - "Prepared in the office by <supervisor>"; absent on a phone's draft
  ticks: string[]; otherText: string | null; tasks: SnapshotTask[]; items: SnapshotItem[]; note: string | null; photoIds: string[]; replaces: number | null;
};
export type SnapshotJob = Snapshot["job"];

// A draft's content + its job -> the snapshot, or what's still missing (the words a Send would give).
export function buildSnapshot(c: DraftContent, job: SnapshotJob, supervisor: string, mode?: ItemMode, office = false): Snapshot | { error: string } {
  const p = parseDocket({
    jobId: job.id, ticks: c.ticks, otherText: c.otherText, tasks: c.tasks, items: c.items, note: c.note, photoIds: c.photoIds, replaces: c.replaces,
    customerName: "Client", customerPosition: "", lobosPosition: "", customerSignature: "data:image/png;base64,x", lobosSignature: "data:image/png;base64,x",
  }, mode);
  if ("error" in p) return p;
  const label = (s: string | null) => (s ? linkLabel(s, "") || null : null);
  return {
    v: 1,
    job: { id: job.id, projectId: job.projectId, day: job.day, night: job.night, projectName: linkLabel(job.projectName, "Job").slice(0, 200), jobNo: label(job.jobNo), address: label(job.address), client: label(job.client) },
    supervisor: linkLabel(supervisor, office ? "the office" : "the supervisor").slice(0, 80),
    ...(office ? { office: true as const } : {}),
    ticks: p.ticks, otherText: p.otherText,
    tasks: p.tasks.map((t) => ({ n: t.n, description: t.description, men: t.men, start: t.start, finish: t.finish, hours: t.hours, hoursCalc: t.hoursCalc })),
    items: p.items.map((x) => ({ n: x.n, quantity: x.quantity, unit: x.unit, type: x.type, comment: x.comment })),
    note: p.note, photoIds: p.photoIds, replaces: p.replaces,
  };
}
// The one way a snapshot is written down (the store hashes exactly this string).
export const snapshotJson = (s: Snapshot) => JSON.stringify(s);
export function readSnapshot(json: string): Snapshot | null {
  try {
    const s = JSON.parse(json) as Snapshot;
    return s && s.v === 1 && s.job && Array.isArray(s.tasks) && Array.isArray(s.items) && Array.isArray(s.ticks) && Array.isArray(s.photoIds) ? s : null;
  } catch { return null; }
}
// One project per link: the project's id, or the board job's own id when it has no project.
export const projectKeyOf = (job: { id: string; projectId: string | null }) => job.projectId ?? `JOB:${job.id}`;

// ---------- the states ----------

export type RequestState = "OPEN" | "CLOSED" | "EXPIRED" | "CANCELLED";
export type ItemState = "OPEN" | "SIGNED" | "DECLINED";
type ReqTimes = { closedAt: Date | null; cancelledAt: Date | null; expiresAt: Date };
type ItemTimes = { signedAt: Date | null; declinedAt: Date | null };
export const requestState = (r: ReqTimes, now: Date): RequestState =>
  r.cancelledAt ? "CANCELLED" : r.closedAt ? "CLOSED" : r.expiresAt.getTime() <= now.getTime() ? "EXPIRED" : "OPEN";
export const itemState = (i: ItemTimes): ItemState => (i.signedAt ? "SIGNED" : i.declinedAt ? "DECLINED" : "OPEN");
// The lock: a draft is with the client while its item is still open on a link that is still open.
export const isLive = (i: ItemTimes, r: ReqTimes, now: Date) => itemState(i) === "OPEN" && requestState(r, now) === "OPEN";
// The link closes once nothing on it is still waiting.
export const allDone = (items: ItemTimes[]) => items.length > 0 && items.every((i) => itemState(i) !== "OPEN");
export const linkExpiry = (now: Date) => new Date(now.getTime() + SIGN_LINK_LIMITS.days * 86_400_000);
export const stateWords: Record<Exclude<RequestState, "OPEN">, string> = {
  CLOSED: "Every docket on this link has been signed or answered. Thank you - you can close this page.",
  EXPIRED: "This link has run out. Ask Lobos Contracting for a new one.",
  CANCELLED: "This link was cancelled by Lobos Contracting. Ask them for a new one if you still need to sign.",
};

// ---------- what people send ----------

const ID = /^[a-z0-9]{10,40}$/;
export type SendInput = { drafts: { id: string; version: number }[]; includePhotos: boolean; lobosPosition: string | null; lobosSignature: string | null };
// A send from the phone or the office: which drafts (and the version the sender looked at), photos or not, and - from the
// phone only - who signs for Lobos (the position - the name is the sender's own) and the Lobos signature (checked by
// ./signature.ts). An office send has no Lobos signature or position (Ilies, 16 Dec 2026: "no signature require from
// office"); anything sent for them is ignored.
export function parseSend(b: Record<string, unknown>, office = false): SendInput | { error: string } {
  const raw = Array.isArray(b.drafts) ? b.drafts : [];
  if (!raw.length) return { error: "Tick the dockets to send." };
  if (raw.length > SIGN_LINK_LIMITS.draftsPerLink) return { error: `At most ${SIGN_LINK_LIMITS.draftsPerLink} dockets on one link.` };
  const drafts: SendInput["drafts"] = [];
  for (const x of raw) {
    const d = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    if (typeof d.id !== "string" || !ID.test(d.id) || typeof d.version !== "number" || !Number.isInteger(d.version) || d.version < 1) return { error: "A docket couldn't be found - reload and try again." };
    if (drafts.some((y) => y.id === d.id)) continue;
    drafts.push({ id: d.id, version: d.version });
  }
  if (typeof b.includePhotos !== "boolean") return { error: "Say whether the photos go on the link." };
  if (office) return { drafts, includePhotos: b.includePhotos, lobosPosition: null, lobosSignature: null };
  const pos = typeof b.lobosPosition === "string" ? b.lobosPosition : "";
  if (UNSAFE_TEXT.test(pos)) return { error: "Your position has a hidden character in it - type it again." };
  const lobosPosition = line(pos, SIGN_LINK_LIMITS.position + 1);
  if (lobosPosition.length < 2) return { error: "Your position (e.g. Site supervisor)." };
  if (lobosPosition.length > SIGN_LINK_LIMITS.position) return { error: `Your position - at most ${SIGN_LINK_LIMITS.position} characters.` };
  if (hasMoney(lobosPosition)) return { error: MONEY_REFUSED };
  if (typeof b.lobosSignature !== "string" || !b.lobosSignature.startsWith("data:image/png;base64,")) return { error: "Sign for Lobos first." };
  return { drafts, includePhotos: b.includePhotos, lobosPosition, lobosSignature: b.lobosSignature };
}

// Cancelling a link: why (kept with it).
export function parseCancel(b: Record<string, unknown>): { reason: string } | { error: string } {
  const r = typeof b.reason === "string" ? b.reason : "";
  if (UNSAFE_TEXT.test(r)) return { error: "The reason has a hidden character in it - type it again." };
  const reason = line(r, SIGN_LINK_LIMITS.cancelReason + 1);
  if (reason.length < 3) return { error: "Say why the link is being cancelled." };
  if (reason.length > SIGN_LINK_LIMITS.cancelReason) return { error: `The reason - at most ${SIGN_LINK_LIMITS.cancelReason} characters.` };
  if (hasMoney(reason)) return { error: MONEY_REFUSED };
  return { reason };
}

export type ClientAction =
  | { action: "SIGN"; n: number; mark: string; name: string; position: string; signature: string }
  | { action: "DECLINE"; n: number; mark: string; reason: string };
// What the client's page sends for one docket. `n` = the docket's place on the link, `mark` = the snapshot's sha256 the page
// was shown (a different one -> 409, reload).
export function parseClient(b: Record<string, unknown>): ClientAction | { error: string } {
  const n = b.n;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > SIGN_LINK_LIMITS.draftsPerLink) return { error: "Which docket? Reload the page." };
  const mark = typeof b.mark === "string" && /^[0-9a-f]{64}$/.test(b.mark) ? b.mark : null;
  if (!mark) return { error: "This page is out of date - reload it." };
  if (b.action === "DECLINE") {
    const r = typeof b.reason === "string" ? b.reason : "";
    if (UNSAFE_TEXT.test(r)) return { error: "Your reason has characters that can't be kept - type it again." };
    const reason = lines(r, SIGN_LINK_LIMITS.reason + 1);
    if (reason.length < 3) return { error: "Say why you don't agree." };
    if (reason.length > SIGN_LINK_LIMITS.reason) return { error: `At most ${SIGN_LINK_LIMITS.reason} characters.` };
    if (hasMoney(reason)) return { error: "Leave prices and amounts off - say what you don't agree with." };
    return { action: "DECLINE", n, mark, reason };
  }
  if (b.action !== "SIGN") return { error: "Sign it, or say you don't agree." };
  const word = (v: unknown, what: string, max: number): string | { error: string } => {
    const s = typeof v === "string" ? v : "";
    if (UNSAFE_NAME.test(s)) return { error: `Type your ${what} in plain letters.` };
    const t = line(s, max + 1);
    if (t.length < 2) return { error: `Type your ${what}.` };
    if (t.length > max) return { error: `Your ${what} - at most ${max} characters.` };
    if (hasMoney(t)) return { error: MONEY_REFUSED };
    return t;
  };
  const name = word(b.name, "name", SIGN_LINK_LIMITS.name);
  if (typeof name !== "string") return name;
  const position = word(b.position, "position", SIGN_LINK_LIMITS.position);
  if (typeof position !== "string") return position;
  if (b.ack !== true) return { error: "Tick that you've read the docket." };
  if (typeof b.signature !== "string" || !b.signature.startsWith("data:image/png;base64,")) return { error: "Sign in the white box first." };
  return { action: "SIGN", n, mark, name, position, signature: b.signature };
}

// ---------- the phone alerts (no amounts, never the reason) ----------

export type SignLinkAlert = { title: string; body: string; url: string; tag: string };
// "Client didn't agree to a variation docket - <project>". The reason is in the app only.
export function declinedAlert(projectName: string, forOffice: boolean): SignLinkAlert {
  const name = linkLabel(projectName, "");
  const m: SignLinkAlert = {
    title: "Variation docket not agreed",
    body: `Client didn't agree to a variation docket${name ? ` - ${name.slice(0, 100)}` : ""}`,
    url: forOffice ? "/variations#unsigned-drafts" : "?go=variation", tag: "variation-sign-declined",
  };
  return assertNoMoney(JSON.stringify(m)) && !hasMoney(m.body) ? m : { ...m, body: "Client didn't agree to a variation docket" };
}

// ---------- what people get back ----------

// A draft's link, on the supervisor's list and the office's unsigned drafts. Only the latest link of a draft; a signed one
// isn't here (the draft is a docket by then).
export type SignLinkStateDTO = {
  state: "WITH_CLIENT" | "DECLINED" | "CANCELLED" | "EXPIRED";
  requestId: string; sentAt: string; sentBy: string; fromOffice: boolean; expiresAt: string;
  reason: string | null; at: string | null; // DECLINED: the client's words; CANCELLED: why. at: when
};
export type SentLinkDTO = { url: string; expiresAt: string; dockets: number; project: string };

export type ClientDocketDTO = {
  n: number; state: ItemState; mark: string;
  supervisor: string; // the Lobos supervisor on site (the draft's person) - or who prepared it in the office
  preparedInOffice: boolean; // 16 Dec 2026: no supervisor - "Prepared in the office by <supervisor>"
  day: string; night: boolean; ticks: string[]; otherText: string | null; replaces: string | null;
  tasks: { n: number; description: string; men: number | null; start: string | null; finish: string | null; hours: number | null }[];
  totalHours: number;
  items: { n: number; qty: string; type: string; comment: string | null }[];
  note: string | null;
  photos: string[]; // addresses of short-lived photo tickets - only when the sender ticked "Include photos"
  photoCount: number;
  signedBy: string | null; // after signing: the name they typed; "Docket V-0012"
  docketNo: string | null;
};
export type ClientPageDTO = {
  state: RequestState; message: string | null;
  project: string; jobNo: string | null; address: string | null; client: string | null;
  lobos: { name: string; position: string | null } | null; expiresAt: string | null; declaration: string;
  dockets: ClientDocketDTO[];
};
// A link that isn't open shows only its state (IS-005): no project, no docket, no name.
export const closedPage = (state: Exclude<RequestState, "OPEN">): ClientPageDTO => ({
  state, message: stateWords[state], project: "", jobNo: null, address: null, client: null, lobos: null, expiresAt: null, declaration: "", dockets: [],
});
// One docket for the client's page, from its snapshot.
export function clientDocket(s: Snapshot, n: number, state: ItemState, mark: string, photos: string[], signedBy: string | null, number: number | null): ClientDocketDTO {
  return {
    n, state, mark, supervisor: s.supervisor, preparedInOffice: s.office === true, day: s.job.day, night: s.job.night, ticks: s.ticks.map((k) => (k === "OTHER" && s.otherText ? `Other: ${s.otherText}` : tickLabel(k))),
    otherText: s.otherText, replaces: s.replaces ? docketNo(s.replaces) : null,
    tasks: s.tasks.map((t) => ({ n: t.n, description: t.description, men: t.men, start: t.start, finish: t.finish, hours: t.hours })),
    totalHours: r2(s.tasks.reduce((a, t) => a + (t.hours ?? 0), 0)),
    items: s.items.map((x) => ({ n: x.n, qty: itemQty(x.quantity, x.unit), type: x.type, comment: x.comment })),
    note: s.note, photos: state === "OPEN" ? photos : [], photoCount: s.photoIds.length, signedBy, docketNo: number ? docketNo(number) : null,
  };
}

// The office's docket page: how it was signed when it came by link.
export type RemoteSignDTO = {
  clientSignedAt: string; lobosSignedAt: string; lobosWhere: "SITE" | "OFFICE"; lobosName: string; lobosPosition: string | null;
  // An office send: no Lobos signature - "Sent from the office by <sentBy> - no Lobos signature".
  noLobosSignature: boolean;
  sentBy: string; photosShown: boolean;
  // VSL-010: the supervisor the docket is under (the draft's person), apart from whoever signed for Lobos.
  supervisor: string | null;
  // VSL-005: the client signed from the same internet address that made the link - information only, never blocks.
  sameIp: boolean;
};
