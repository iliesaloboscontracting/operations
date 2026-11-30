// Phone binding (30 Nov 2026, Ilies: "approve the phone sign-in rule" - "The only person that should be able to sign in
// anyone else or like tick those guys would be the supervisors or anybody with that supervisor link"): a crew phone
// signs in its owner, and only its owner. The plain rules - no server imports, so the route, the store and `npm test`
// share them. The database side is lib/phoneLock/store.ts.
//
//   1. A phone is tied to its owner: every phone sign-in path (the supervisor's QR, a site poster, an office / yard /
//      truck point - signing in AND out) checks the phone's device id. A different person on a bound phone is refused
//      (409) with the owner's FIRST name only. The supervisor's tick-in and the office's changes are not affected.
//   2. A person is tied to their phone: someone who already has a phone of their own, signing in from a different,
//      unbound phone, still gets in - held TO_CONFIRM (the supervisor confirms on their link; a point's goes to the
//      office on Sign-ins). Once it is confirmed that phone is theirs and their old phone is let go (replaced).
//   3. A fresh phone binds to the first person it signs in.
//   4. "Not you?" on a phone bound to the person shown says only the office can change it.
//   5. The office releases a phone (Sign-ins -> Phones) - the next person to sign in on it becomes the owner.
//   6. Labour hire: the typed name is the person - the company they pick or type is not part of it (1 Dec 2026, Ilies:
//      "yes build it" - hire workers typed "Lobos", "advanced", "Advance group" before the company list came in, so
//      their own phone must not refuse them for picking Advanced Labour Hire now).
//   7. Sign-out is never blocked outright: the person's own phone always signs them out; anyone else is told to ask
//      their supervisor (who can sign them out on the link).

// How far back a phone's sign-ins say who owns it, and whether a person already has a phone.
export const PHONE_DAYS = 60;
// The sign-in methods that are a phone signing itself in (never MANUAL tick-ins or the office).
export const PHONE_METHODS = ["SUPERVISOR_QR", "POSTER", "POINT"] as const;

export const NOT_YOU_TEXT = "Only the office can change who this phone is for.";
export const NEW_PHONE_SITE = "New phone - your supervisor will confirm this sign-in.";
export const NEW_PHONE_POINT = "New phone - the office will confirm this sign-in.";
export const NO_DEVICE_TEXT = "This phone couldn't be recognised - your supervisor will confirm this sign-in.";
// PL-001 (Ilies approved 30 Nov 2026): the supervisor is told what confirming does.
export const newPhoneWarning = (name: string | null | undefined) => `New phone for ${firstNameOf(name)} - confirming makes it their phone`;

// Kill switch: PHONE_LOCK=off in .env puts sign-in back exactly as it was (no refusals, nothing held, nothing bound).
export const phoneLockOn = (env: Record<string, string | undefined> = process.env) => (env.PHONE_LOCK ?? "").trim().toLowerCase() !== "off";

import { workerKey } from "../labourHire/rules";

// Device ids are chosen by the phone: untrusted strings, the same shape as everywhere else (lib/signin.ts validDeviceId).
export const validDevice = (d: unknown): d is string => typeof d === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(d);

// The person: a register person by their id, a labour hire / subcontract worker by the name they typed - the same tidied
// name key the labour hire timesheet uses (lib/labourHire/rules.ts): case, spaces and punctuation ignored. The company is
// NOT part of it (1 Dec 2026, Ilies) - the same name on that phone is the same worker whatever company they pick.
// PH-002 (Ilies approved 1 Dec 2026): a name the tidy can't read (Arabic, Chinese, only symbols - workerKey says
// "(no name)") is kept as typed instead - lower case, spaces collapsed, "|" taken out - under "H:~", so two such names
// are never one person.
// PH-006 (Ilies approved 1 Dec 2026): the same for a name that mixes in any non-English letter ("محمد Ali") - the tidy
// would keep only "ali". Accented English letters ("José", "Zoë") are plain letters once the accent is off: tidied as before.
const hasOtherScript = (name: string) => /[^\x00-\x7F]/u.test(
  [...name.normalize("NFKD").replace(/[̀-ͯ]/g, "")].filter((ch) => /\p{L}/u.test(ch)).join(""),
);
export function phoneKeyOf(p: { resourceId: string | null; workerName: string; company: string | null }): string {
  if (p.resourceId) return `R:${p.resourceId}`;
  const k = workerKey(p.workerName);
  if (k !== "(no name)" && !hasOtherScript(p.workerName ?? "")) return `H:${k}`.slice(0, 200);
  return `H:~${(p.workerName ?? "").normalize("NFKC").toLowerCase().replace(/\|/g, "").replace(/\s+/g, " ").trim()}`.slice(0, 200);
}
// Keys written before 1 Dec 2026 carried the company ("H:<name>|<company>"): the same person as "H:<name>".
export function canonPhoneKey(k: string): string {
  return k.startsWith("H:") ? k.split("|")[0] : k;
}

// The first name only - never more of who the phone belongs to. Letters, digits, ' and - only; at most 20 characters.
export function firstNameOf(name: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const clean = first.replace(/[^\p{L}\p{N}'-]/gu, "").slice(0, 20);
  return clean || "someone else";
}
// PL-005 (Ilies approved 30 Nov 2026): who to ask depends on where and who - a supervisor ticks in register staff on a
// site; a labour hire worker can't be ticked in (the supervisor or the office adds them); at the office, the yard or a
// truck there is no supervisor; and a sign-out is "sign you out".
export type AskFor = { method: string; hire: boolean; out: boolean };
export function askText(a: AskFor): string {
  if (a.method === "POINT") return a.out ? "Ask the office to sign you out." : "Ask the office to add you.";
  if (a.out) return "Ask your supervisor to sign you out.";
  return a.hire ? "Ask your supervisor or the office to add you." : "Ask your supervisor to tick you in.";
}
export const refusalText = (ownerName: string | null | undefined, a: AskFor = { method: "SUPERVISOR_QR", hire: false, out: false }) =>
  `This phone is set up for ${firstNameOf(ownerName)}. ${askText(a)}`;
// PL-002: a new phone, a pending one (OWNER_PENDING - reopened 30 Nov 2026), or none can't close a sign-in another phone
// made - only lines it made itself, or lines with no device id (a tick-in).
export const outRefused = (d: PhoneDecision, openDevice: string | null, thisDevice: string | null) =>
  (d.kind === "NEW_PHONE" || d.kind === "OWNER_PENDING" || d.kind === "NO_DEVICE") && validDevice(openDevice) && openDevice !== thisDevice;
// PL-009: a held sign-in that would end an open line made on another phone.
export const elsewhereText = (label: string, method: string) =>
  `You're signed in at ${label.replace(/[$＄﹩]\s*[\d.,]+[kKmM]?/g, "").trim() || "another place"} on another phone - ${method === "POINT" ? "ask the office" : "ask your supervisor"}.`;
export const cantSignOutText = (name: string | null | undefined, method: string) =>
  `This phone can't sign ${firstNameOf(name)} out - ${method === "POINT" ? "ask the office" : "ask your supervisor"} to sign you out.`;
export const newPhoneText = (method: string) => (method === "POINT" ? NEW_PHONE_POINT : NEW_PHONE_SITE);

// A phone's owner from its sign-ins (a phone with no binding row yet - existing data): the person with the most CONFIRMED
// phone sign-ins on it in the last PHONE_DAYS days; a tie goes to the one who signed in most recently. The caller passes
// those sign-ins only (confirmed, not removed, phone methods, in the window).
export type OwnerRow = { personKey: string; name: string; signInAt: Date };
export function deriveOwner(rows: readonly OwnerRow[]): { personKey: string; name: string } | null {
  const by = new Map<string, { n: number; last: number; name: string }>();
  for (const r of rows) {
    const t = r.signInAt.getTime();
    const cur = by.get(r.personKey);
    if (!cur) by.set(r.personKey, { n: 1, last: t, name: r.name });
    else {
      cur.n++;
      if (t > cur.last) { cur.last = t; cur.name = r.name; }
    }
  }
  let best: { personKey: string; n: number; last: number; name: string } | null = null;
  for (const [personKey, v] of by) {
    if (!best || v.n > best.n || (v.n === best.n && v.last > best.last)) best = { personKey, ...v };
  }
  return best ? { personKey: best.personKey, name: best.name } : null;
}

// What the phone may do for this person.
//   OWNER     - the phone is theirs: as before.
//   OWNER_PENDING - the phone is theirs but its new-phone sign-in isn't confirmed yet: held TO_CONFIRM again (a phone
//               never skips the check by signing in a second time).
//   REFUSE    - the phone is someone else's: 409 with the owner's first name.
//   FIRST     - an unbound phone and they have no other phone: it goes through and the phone becomes theirs.
//   NEW_PHONE - an unbound phone but they already have one: it goes through held TO_CONFIRM; the phone becomes theirs
//               once it's confirmed (their old one is then let go).
//   NO_DEVICE - no usable device id (storage blocked, or stripped): it goes through held TO_CONFIRM, nothing is bound.
//   OFF       - PHONE_LOCK=off: as before the rule.
export type PhoneDecision =
  | { kind: "OWNER" }
  | { kind: "OWNER_PENDING" }
  | { kind: "REFUSE"; ownerName: string | null }
  | { kind: "FIRST" }
  | { kind: "NEW_PHONE" }
  | { kind: "NO_DEVICE" }
  | { kind: "OFF" };
export function decidePhone(s: { on: boolean; deviceOk: boolean; owner: { personKey: string; name: string | null; pending?: boolean } | null; who: string; hasOtherPhone: boolean }): PhoneDecision {
  if (!s.on) return { kind: "OFF" };
  if (!s.deviceOk) return { kind: "NO_DEVICE" };
  if (s.owner) return canonPhoneKey(s.owner.personKey) !== canonPhoneKey(s.who) ? { kind: "REFUSE", ownerName: s.owner.name } : s.owner.pending ? { kind: "OWNER_PENDING" } : { kind: "OWNER" };
  return s.hasOtherPhone ? { kind: "NEW_PHONE" } : { kind: "FIRST" };
}
// Whether the sign-in (or sign-out) is held for the supervisor / office because of the phone.
export const heldForPhone = (d: PhoneDecision) => d.kind === "NEW_PHONE" || d.kind === "OWNER_PENDING" || d.kind === "NO_DEVICE";
// The words the worker sees for a held one.
export function heldText(d: PhoneDecision, method: string): string | null {
  if (d.kind === "NEW_PHONE" || d.kind === "OWNER_PENDING") return newPhoneText(method);
  if (d.kind === "NO_DEVICE") return method === "POINT" ? "This phone couldn't be recognised - the office will confirm this sign-in." : NO_DEVICE_TEXT;
  return null;
}

// A PENDING phone's held sign-ins, as they stand now: one of them CONFIRMED -> the phone is theirs; every one rejected,
// removed or gone -> NOT_CONFIRMED (the phone is let go); otherwise WAITING.
type Held = { status: string; removedAt: Date | null } | null;
export function pendingOutcome(list: readonly Held[]): "CONFIRMED" | "NOT_CONFIRMED" | "WAITING" {
  if (list.some((a) => !!a && !a.removedAt && a.status === "CONFIRMED")) return "CONFIRMED";
  return list.every((a) => !a || !!a.removedAt || a.status === "REJECTED") ? "NOT_CONFIRMED" : "WAITING";
}

// The office sees a phone as its last 4 characters only.
export const maskDevice = (d: string) => `…${d.slice(-4)}`;

// An office reason to release a phone: 3-200 characters, no "$" amount.
export function releaseReason(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const r = v.replace(/\s+/g, " ").trim().slice(0, 200);
  return r.length >= 3 && !/[$＄﹩]\s*\d/.test(r) ? r : null;
}
