// A person's page (Ilies, 8 Dec 2026: "be able to click of the guys names and have all their information.. tickets with
// photos of the tickets licences with photos of them address etc just everything we have on them" -> who sees it
// "Admins + Managers", photos "Worker sends from phone" + "also let the office add photos", editing "Admins + Managers
// edit"). The plain rules - no server imports, so the office page, the phone page, the routes and `npm test` share them.
//
// - The page (/labour/:id) is for Managers and Admins only - never the Building Agent login (Operations AI), the
//   coordinator, directors, accounts' own login (they keep /accounts/compliance), the yard or viewers.
// - The office adds and edits tickets, adds ticket photos / PDFs (they go straight on), and edits the address, the
//   emergency contact, the start and induction dates. Every change goes in the change history; nothing is deleted.
// - A worker sends a ticket photo from their own phone ("My tickets", proven by the "my hours" pass - a supervisor-QR
//   sign-in of that person on that phone). It waits as "Sent by worker - check" until an Admin / Manager confirms it
//   onto one of their tickets or marks it not right (with why). The phone sees its own tickets' names and expiry dates,
//   whether a photo is on file, and what happened to what it sent - never a ticket number, an address or anyone else.
import { isTicketKind, looksLikeTfnOrBank } from "../compliance/rules";
import { UNSAFE_TEXT } from "../unsafeText";

// The fields the person page edits (pay fields, ABN, employment type and Xero stay on accounts' own screen).
export const DETAIL_KEYS = ["address", "emergencyName", "emergencyPhone", "emergencyRelation", "startDate", "inductionDate"] as const;
export function detailsOnly(b: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of DETAIL_KEYS) if (k in b) out[k] = b[k];
  return out;
}

// What a phone may send, and how often.
export const SEND_LIMITS = { perDay: 10, perMinutePerPass: 12, perMinutePerAddress: 60, listPerMinutePerPass: 30, note: 200 } as const;

const DOLLAR = /[$＄﹩]/;
const ID = /^[A-Za-z0-9_-]{10,40}$/;

// The phone's send: one of their own tickets (ticketId) or the kind of a new one, an optional short note.
export function parseSend(b: Record<string, unknown>): { ticketId: string | null; kind: string | null; note: string | null } | { error: string } {
  const ticketId = typeof b.ticketId === "string" && b.ticketId ? b.ticketId : null;
  const kind = typeof b.kind === "string" && b.kind ? b.kind : null;
  if (!!ticketId === !!kind) return { error: "Pick which ticket it is." };
  if (ticketId && !ID.test(ticketId)) return { error: "Pick which ticket it is." };
  if (kind && !isTicketKind(kind)) return { error: "Pick which ticket it is." };
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > SEND_LIMITS.note) return { error: `Keep the note under ${SEND_LIMITS.note} characters.` };
  if (note && (DOLLAR.test(note) || UNSAFE_TEXT.test(note))) return { error: "Leave prices and odd characters out of the note." };
  if (note && looksLikeTfnOrBank(note, { freeText: true })) return { error: "Leave TFN and bank details out - they stay with accounts." };
  return { ticketId, kind, note: note || null };
}

// The office's "Not right": a short reason the worker will see on their phone.
export function parseRejectReason(v: unknown): { reason: string } | { error: string } {
  const reason = typeof v === "string" ? v.trim() : "";
  if (reason.length < 3) return { error: "Say why (the worker sees this), e.g. blurry - send it again." };
  if (reason.length > 200) return { error: "Keep it under 200 characters." };
  if (DOLLAR.test(reason) || UNSAFE_TEXT.test(reason)) return { error: "Leave prices and odd characters out." };
  if (looksLikeTfnOrBank(reason, { freeText: true })) return { error: "Leave TFN and bank details out." };
  return { reason };
}

export type SendStatus = "PENDING" | "CONFIRMED" | "REJECTED";
export const SEND_STATUS_TEXT: Record<SendStatus, string> = {
  PENDING: "Sent - the office will check it",
  CONFIRMED: "Checked - on your record",
  REJECTED: "Not right",
};
export const OFFICE_STATUS_TEXT: Record<SendStatus, string> = {
  PENDING: "Sent by worker - check",
  CONFIRMED: "Confirmed",
  REJECTED: "Not right",
};

export const NO_TICKET_PASS = "Sign in on your supervisor's QR first - then your tickets show here.";

// The Sydney day a moment falls on (the daily send cap).
export const sydneyDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

// ---------- crew only (PP2-002, Ilies 8 Dec 2026: "crew only") ----------
// The page (and My tickets) cover site crew: never the Office group, and never anyone who holds (or held - switched-off
// logins count) any login other than a Manager's (PP2-011, Ilies approved 8 Dec 2026): the owner, directors, Admins, the
// coordinator, accounts, timesheets, the yard. Matched on the login's register link, its email or its name, so a missing
// link doesn't let one through. Site managers with a Manager login are crew.
export const NOT_CREW_CATEGORIES = ["Office"];
export const NOT_CREW_LOGIN_ROLES = ["ADMIN", "DIRECTOR", "ACCOUNTS", "COORDINATOR", "TIMESHEETS", "YARD"];
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
export function isCrew(
  p: { id: string; category: string | null; name: string; email: string | null },
  logins: { role: string; email: string; name: string; personnelId: string | null }[],
): boolean {
  if (p.category && NOT_CREW_CATEGORIES.includes(p.category)) return false;
  return !logins.some((u) => NOT_CREW_LOGIN_ROLES.includes(u.role) && (u.personnelId === p.id || (!!p.email && norm(u.email) === norm(p.email)) || (!!p.name && norm(u.name) === norm(p.name))));
}
export const NOT_CREW = "This page is for site crew - office staff and directors' details stay with accounts.";
export const MY_TICKETS_OFF = "My tickets is switched off at the moment - ask the office.";
// PP2-007: a phone photo after the phone shrinks it is about 1-2 MB; refuse anything far bigger before reading it.
export const PHONE_MAX_BODY = 4 * 1024 * 1024;
export const PHONE_MAX_DATAURL = 5_600_000; // ~4 MB of photo as base64
// PP2-008: the same login, person and item within this long is one "opened" row.
export const VIEW_DEDUPE_MS = 10 * 60_000;
