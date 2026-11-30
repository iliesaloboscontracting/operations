// Yard collections (Ilies, 30 Nov 2026: "approve the collection plan"). The yard marks a job Ready with a photo
// (as before); then ONLY the owner (Ilies) allocates who brings it to site - anyone holding a live SUPERVISOR or
// DRIVER link. That person sees it under "Collections for you" on their link, taps Collected at the yard (optional
// photo - status ON_THE_WAY), then Delivered on site (photo required, optional note - DONE, outcome "Delivered"), and
// the supervisor who asked is told. Nobody allocated = the supervisor can still collect it himself (DONE /
// "Collected", no Delivered step). Every step is kept forever (SiteRequestEvent + the request's own columns).
// The plain rules - no database code (used in browsers and `npm test`), and never a dollar figure.
import { assertNoMoney } from "../moneyGuard";
import { isOwner } from "../owner";
import { requestNo } from "../requestTypes";
import { ON_THE_WAY } from "./rules";

export const COLLECTOR_KINDS = ["SUPERVISOR", "DRIVER"] as const;
export type CollectorKind = (typeof COLLECTOR_KINDS)[number];
export const isCollectorKind = (k: unknown): k is CollectorKind => typeof k === "string" && (COLLECTOR_KINDS as readonly string[]).includes(k);
export const KIND_WORD: Record<CollectorKind, string> = { SUPERVISOR: "supervisor", DRIVER: "driver" };

// Only the owner allocates (Ilies: "only you"). Every other login - other Admins (the directors), Managers, the
// Building Agent, the coordinator, the yard - may SEE the allocation but is refused (403) when setting it. Known by
// email (lib/owner.ts), never by role.
export const mayAllocate = (u: { email: string | null | undefined } | null | undefined) => !!u && isOwner(u.email);

type Allocatable = { status: string; collectorId?: string | null; collectedAt?: Date | string | null };
// Allocate / change: only while it's READY at the yard and nobody has collected it.
export function allocateError(r: Allocatable): string | null {
  if (r.status === ON_THE_WAY || r.collectedAt) return "It's already been collected - the allocation can't change now.";
  if (r.status === "YARD") return "It isn't ready yet - allocate it once the yard marks it ready.";
  if (r.status !== "READY") return "It isn't waiting at the yard any more.";
  return null;
}
export function unallocateError(r: Allocatable): string | null {
  return allocateError(r) ?? (r.collectorId ? null : "Nobody is allocated to it.");
}

// The supervisor's own "Collected" (self-collect), and the yard's / an Admin's: only while nobody is allocated -
// once allocated, only that person collects it (or the owner takes the allocation off first).
export function allocatedCollectError(r: { collectorId?: string | null; collectorName?: string | null }): string | null {
  return r.collectorId ? `It's allocated to ${r.collectorName ?? "someone"} - they mark it collected on their phone.` : null;
}

// What the allocated person does from their link. Anyone else's link: 404 (it isn't theirs to see).
export type CollectAction = "COLLECTED" | "DELIVERED";
export const COLLECT_ACTIONS: CollectAction[] = ["COLLECTED", "DELIVERED"];
export function collectorActionError(action: string, r: { status: string; collectorId?: string | null }, personId: string): { error: string; status: number } | null {
  if (!r.collectorId || r.collectorId !== personId) return { error: "Not found.", status: 404 };
  if (action === "COLLECTED") {
    if (r.status === "READY") return null;
    return { error: r.status === ON_THE_WAY ? "You've already collected it - tap Delivered on site." : "It isn't waiting at the yard any more.", status: 409 };
  }
  if (action === "DELIVERED") {
    if (r.status === ON_THE_WAY) return null;
    return { error: r.status === "READY" ? "Tap Collected first, when you pick it up from the yard." : "It isn't on its way any more.", status: 409 };
  }
  return { error: "Unknown action.", status: 400 };
}

// The Delivered note ("left with Sam at the gate"): optional, 200 characters, no "$" at all - refused like other link
// text, never trimmed into something the person didn't type.
export const NOTE_MAX = 200;
const DOLLAR = /[$＄﹩]/; // $ ＄ ﹩
export const hasMoney = (t: string) => DOLLAR.test(t) || !assertNoMoney(t);
export function cleanNote(x: unknown): { note: string | null } | { error: string } {
  if (x == null) return { note: null };
  if (typeof x !== "string") return { error: "The note should be words." };
  const t = x.replace(/\s+/g, " ").trim();
  if (!t) return { note: null };
  if (t.length > NOTE_MAX) return { error: `Keep the note under ${NOTE_MAX} characters.` };
  if (hasMoney(t)) return { error: "No prices or amounts in the note, please." };
  return { note: t };
}

// YC-001 (Ilies approved 30 Nov 2026): "Close from the office" - the owner only (mayAllocate), on one that's ON_THE_WAY,
// with a reason (2+ characters, no "$"); it closes as DONE, outcome "Delivered (closed by office)".
export const REASON_MAX = 300;
export function officeCloseError(r: { status: string }): string | null {
  return r.status === ON_THE_WAY ? null : "Only one that's on the way to site can be closed from the office.";
}
export function cleanReason(x: unknown): { reason: string } | { error: string } {
  const t = typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "";
  if (t.length < 2) return { error: "Say why it's being closed from the office." };
  if (t.length > REASON_MAX) return { error: `Keep the reason under ${REASON_MAX} characters.` };
  if (hasMoney(t)) return { error: "No prices or amounts in the reason, please." };
  return { reason: t };
}

// ---------- the collector picker (owner only) ----------

// One row per person and link kind, by name - never a link or its token. A person with both a supervisor's and a
// driver's link shows twice ("driver" / "supervisor"); either of their live links may act once allocated.
export type CollectorChoice = { id: string; name: string; kind: CollectorKind; label: string };
export function collectorChoices(links: { kind: string; resource: { id: string; name: string } | null }[]): CollectorChoice[] {
  const seen = new Map<string, CollectorChoice>();
  for (const l of links) {
    if (!l.resource || !isCollectorKind(l.kind)) continue;
    const key = `${l.resource.id}:${l.kind}`;
    if (!seen.has(key)) seen.set(key, { id: l.resource.id, name: l.resource.name, kind: l.kind, label: `${l.resource.name} (${KIND_WORD[l.kind]})` });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
}

// ---------- phone alerts (amount-free) ----------

// Kill switch YARD_COLLECT_ALERTS=off: nothing is pushed (everything else still works).
export const collectAlertsOn = (env: Record<string, string | undefined> = process.env) => (env.YARD_COLLECT_ALERTS ?? "").trim().toLowerCase() !== "off";
// Words only: what, where, who. Anything with a dollar sign becomes a plain pointer.
const words = (t: string | null | undefined, fallback: string) => (t && !hasMoney(t) ? t.replace(/\s+/g, " ").trim().slice(0, 120) : fallback);
type Alertable = { number: number; summary: string; siteLabel: string };
export type CollectAlert = { title: string; body: string };
export const newCollectionAlert = (r: Alertable): CollectAlert => ({
  title: `New collection - ${requestNo(r.number)}`,
  body: `New collection: ${words(r.summary, "gear at the yard")} for ${words(r.siteLabel, "site")}`,
});
export const collectionRemovedAlert = (r: Alertable): CollectAlert => ({
  title: `${requestNo(r.number)} - not yours to collect any more`,
  body: `${words(r.summary, "The gear")} for ${words(r.siteLabel, "site")} - taken off your collections`,
});
export const deliveredAlert = (r: Alertable): CollectAlert => ({
  title: `${requestNo(r.number)} delivered`,
  body: `Your ${words(r.summary, "gear")} for ${words(r.siteLabel, "site")} has been delivered`,
});
export const ownerDeliveredAlert = (r: Alertable, by: string): CollectAlert => ({
  title: `${requestNo(r.number)} delivered - ${words(r.siteLabel, "site")}`,
  body: `${words(r.summary, "The gear")} - delivered by ${words(by, "the collector")}`,
});

// Rate limit, like the other alerts: the same alert to the same person about the same request at most once every
// 2 minutes (an owner changing his mind back and forth doesn't buzz a phone each time).
export const ALERT_GAP_MS = 2 * 60_000;
export function alertAllowed(memo: Map<string, number>, key: string, now = Date.now()): boolean {
  const last = memo.get(key);
  if (last !== undefined && now - last < ALERT_GAP_MS) return false;
  memo.set(key, now);
  if (memo.size > 2000) for (const [k, at] of memo) if (now - at >= ALERT_GAP_MS) memo.delete(k);
  return true;
}

// Every reply to a link goes through the money guard.
export const linkSafe = (x: unknown) => assertNoMoney(JSON.stringify(x));

// Which photo of a yard job (?which=): the supervisor's own (default), the yard's Ready one, and - yard collections -
// the collector's Collected and Delivered ones. Served by the same routes, behind the same guards, as the Ready photo.
type Photos = { photoFile: string | null; readyPhotoFile: string | null; collectedPhotoFile?: string | null; deliveredPhotoFile?: string | null };
export function photoFileOf(r: Photos | null | undefined, which: string | null): string | null {
  if (!r) return null;
  if (which === "ready") return r.readyPhotoFile;
  if (which === "collected") return r.collectedPhotoFile ?? null;
  if (which === "delivered") return r.deliveredPhotoFile ?? null;
  return r.photoFile;
}
