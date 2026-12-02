// The allocation email list (Ilies, 20 Nov 2026: "add these emails to the automatic email listing when allocations
// goes out into outlook"; answers: the addresses go in To, and everyone on the list gets it every day). Plain rules
// only - no database here: reading a pasted block of addresses, and building the "Open in email" link.
//
// The addresses are workers' personal emails. They live in the database (SheetEmailRecipient) and nowhere else: never
// in code, git, tests (made-up example.com addresses only), seed files, logs, a site link or a DaySheetSend snapshot.

export const MAX_SHEET_EMAILS = 100; // active addresses on the list
export const MAX_PASTE_CHARS = 20_000;
export const MAX_PASTE_ENTRIES = 300;
const MAX_EMAIL = 254;
const MAX_LABEL = 80;
// SE-005 (23 Nov 2026): one pasted entry longer than this is refused without running the name / address patterns on it,
// so a long paste can't tie up the server. A label (80) plus an address (254) and the punctuation fit well under it.
const MAX_ENTRY_CHARS = 400;

// The longest mailto: link "Open in email" will hand to Windows (23 Nov 2026). Ilies sends the day sheet this way
// every day and today's whole sheet (4,000+ characters once encoded) opens in his Outlook with its body, so the link
// carries the full sheet plus the To list up to a ceiling just under Windows' own limit for a URL handed to
// ShellExecute (about 32,767 characters). Only above that ceiling does the email open with the To list and subject
// only, with the sheet copied for pasting (never cut short) - then the To list too, if even that is over it.
export const MAILTO_SAFE_LENGTH = 30_000;

// A plain, strict address: letters, digits and . _ + ' - before the @ (no dot first, last or doubled); a domain of
// dot-separated labels (letters, digits, inner hyphens) ending in a 2-24 letter top level. Lower case only - callers
// lower-case first.
const LOCAL = /^[a-z0-9_+'-]+(\.[a-z0-9_+'-]+)*$/;
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export function isValidEmail(email: string): boolean {
  if (typeof email !== "string" || email.length > MAX_EMAIL || email !== email.toLowerCase()) return false;
  const at = email.lastIndexOf("@");
  if (at < 1 || email.indexOf("@") !== at) return false;
  const local = email.slice(0, at), domain = email.slice(at + 1);
  return local.length <= 64 && LOCAL.test(local) && DOMAIN.test(domain);
}

// Invisible / control characters out, then trimmed. A newline stays (it separates addresses), and so does a tab (it
// separates a name from its address when two spreadsheet columns are pasted).
const clean = (s: string) =>
  s.replace(/[\r\n]+/g, "\n").replace(/[\p{Cc}\p{Cf}]/gu, (c) => (c === "\n" || c === "\t" ? c : "")).trim();

export function tidyLabel(raw: string | null | undefined): string | null {
  const s = clean(raw ?? "").replace(/^["'\s]+|["'\s]+$/g, "").replace(/\s+/g, " ").slice(0, MAX_LABEL).trim();
  return s && !s.includes("@") ? s : null;
}

// Why an address came off the list - optional, one line, 300 characters at most.
export function tidyReason(raw: unknown): string | null {
  const s = typeof raw === "string" ? clean(raw).replace(/\s+/g, " ").slice(0, 300).trim() : "";
  return s || null;
}

export type ParsedEmail = { email: string; label: string | null };
export type ParsedBlock = {
  entries: ParsedEmail[]; // valid, lower-cased, each address once (the first one pasted wins), in the order pasted
  repeated: number; // valid addresses pasted more than once (the extra copies)
  invalid: string[]; // what was pasted for each entry that isn't an address (shortened)
  tooMany: boolean; // more than MAX_PASTE_ENTRIES entries, or more than MAX_PASTE_CHARS characters - nothing read
};

// One address per line, or separated by commas or semicolons. "Joe Bloggs <joe@example.com>" (as Outlook copies
// them) keeps the name as the label; a "Bloggs, Joe <joe@...>" split by its own comma is put back together.
export function parseEmailBlock(text: unknown): ParsedBlock {
  const out: ParsedBlock = { entries: [], repeated: 0, invalid: [], tooMany: false };
  if (typeof text !== "string") return out;
  if (text.length > MAX_PASTE_CHARS) return { ...out, tooMany: true };
  const pieces = clean(text).split(/[\n;,]/).map((p) => p.trim()).filter(Boolean);
  const merged: string[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i], next = pieces[i + 1];
    if (
      p.length <= MAX_ENTRY_CHARS && next && next.length <= MAX_ENTRY_CHARS &&
      !p.includes("@") && !p.includes("<") && /^[^@<>]*<[^<>]*@[^<>]*>$/.test(next) && !next.startsWith("<")
    ) {
      merged.push(`${p}, ${next}`);
      i++;
    } else merged.push(p);
  }
  if (merged.length > MAX_PASTE_ENTRIES) return { ...out, tooMany: true };
  const seen = new Set<string>();
  for (const piece of merged) {
    if (piece.length > MAX_ENTRY_CHARS) {
      out.invalid.push(`${piece.slice(0, 57)}...`);
      continue;
    }
    const named = /^(.*?)<([^<>]*)>$/.exec(piece);
    let label = named ? tidyLabel(named[1]) : null;
    let email = (named ? named[2] : piece).trim().replace(/^mailto:/i, "").toLowerCase();
    // A name and an address in two spreadsheet columns (a tab between): exactly one column holds an @ and it is a
    // valid address - that's the address, the rest is the name. Only a tab counts: "joe smith@example.com" (a space
    // typed inside an address) is refused, never read as smith@example.com.
    if (!named && piece.includes("\t")) {
      const cells = piece.split(/\t+/).map((w) => w.trim()).filter(Boolean);
      const withAt = cells.filter((w) => w.includes("@"));
      const cand = withAt.length === 1 ? withAt[0].replace(/^mailto:/i, "").toLowerCase() : "";
      if (isValidEmail(cand)) {
        email = cand;
        label = tidyLabel(cells.filter((w) => w !== withAt[0]).join(" "));
      }
    }
    if (!isValidEmail(email)) {
      out.invalid.push(piece.length > 60 ? `${piece.slice(0, 57)}...` : piece);
      continue;
    }
    if (seen.has(email)) { out.repeated++; continue; }
    seen.add(email);
    out.entries.push({ email, label });
  }
  return out;
}

// What adding a pasted block does to the list: the new addresses, how many were already on it (or pasted twice), and
// whether the list would go over its cap (then nothing is added - it holds MAX_SHEET_EMAILS).
export function planAdd(active: Iterable<string>, parsed: ParsedBlock) {
  const on = new Set(active);
  const toAdd = parsed.entries.filter((e) => !on.has(e.email));
  const already = parsed.entries.length - toAdd.length + parsed.repeated;
  const total = on.size + toAdd.length;
  return { toAdd, already, total, overCap: total > MAX_SHEET_EMAILS };
}

// "Added 3, already on the list 1, not valid: bob@, x"
export function addSummary(r: { added: number; already: number; invalid: string[] }) {
  const parts = [`Added ${r.added}`, `already on the list ${r.already}`];
  if (r.invalid.length) parts.push(`not valid: ${r.invalid.join(", ")}`);
  return parts.join(", ");
}

// ---------- The Building Agent login (Operations AI) adding addresses ----------
// SE-002 changed 1 Dec 2026 (Ilies: "AI can add, you get an alert"); SE-010..SE-013 approved 2 Dec 2026 ("Approve all",
// "5 a day"): it may add at most AGENT_DAILY_ADDS addresses a Sydney day (rows it added, removed ones too), it never
// learns the size of the list, every attempt pushes the owner with every address, and each row it adds shows a badge
// until a Manager or Admin confirms it.
export const AGENT_DAILY_ADDS = 5;
// Its pastes are short (at most 5 can go on a day), so the owner's alert can always name every address it tried.
export const MAX_AGENT_PASTE_CHARS = 2_000;
export const AGENT_LIST_FULL = "The list is full - ask Ilies.";
export const AGENT_DAILY_CAP = "That's the most Operations AI can add today - ask Ilies to add more.";
export const AGENT_PASTE_TOO_LONG = "That's too much to paste at once - ask Ilies.";
export const AGENT_BADGE = "Added by Operations AI - check";
// Where the owner's alert opens: the board, whose Export -> "Email list" opens the list (no address opens it directly).
export const SHEET_EMAILS_URL = "/command";

const LOBOS_DOMAIN = "@loboscontracting.com.au";
export const isLobosAddress = (email: string) => String(email ?? "").trim().toLowerCase().endsWith(LOBOS_DOMAIN);

// Web Push replaces an undelivered message with the same topic (lib/push.ts: the tag, [A-Za-z0-9_-] only, cut to 32)
// and the phone replaces a shown one with the same tag (public/sw.js) - so each alert gets its own, never cut: the key
// is the first new row's id (a cuid), or a fresh random key for an attempt that added nothing.
export function agentAlertTag(key: string): string {
  const k = String(key ?? "").replace(/[^A-Za-z0-9_-]/g, "");
  const t = `se-add-${k}`;
  return t.length <= 32 ? t : `se-${k.slice(-29)}`;
}

// Long enough for every outside-Lobos address of an agent paste (MAX_AGENT_PASTE_CHARS), short enough for a push.
export const MAX_ALERT_BODY = 2_800;

export type AgentAlert = { title: string; body: string; url: string; tag: string; sticky: boolean };

// The owner's alert for one add by Operations AI. EVERY address is named - outside @loboscontracting.com.au first, with a
// count ("3 addresses, 2 outside Lobos: ..."). Only if the text would be too long for a push are Lobos addresses (never
// an outside one) left off the end as "and N more @loboscontracting.com.au". `added: false` = an attempt that put
// nothing on the list (already there, refused, not valid) - shown too, so a probe can't go unseen.
export function agentAddAlert(
  emails: string[], key: string, opts: { added?: boolean; why?: string | null; invalid?: number } = {},
): AgentAlert {
  const added = opts.added !== false;
  const all = [...new Set(emails.map((e) => String(e ?? "").trim().toLowerCase()).filter(Boolean))];
  const outside = all.filter((e) => !isLobosAddress(e));
  const lobos = all.filter((e) => isLobosAddress(e));
  const n = all.length;
  const count = `${n} address${n === 1 ? "" : "es"}, ${outside.length || "none"} outside Lobos`;
  const extra = [opts.why, opts.invalid ? `${opts.invalid} not valid` : null].filter(Boolean).join("; ");
  const make = (shownLobos: string[]) => {
    const rest = lobos.length - shownLobos.length;
    const list = [...outside, ...shownLobos].join(", ") + (rest ? ` and ${rest} more ${LOBOS_DOMAIN}` : "");
    if (added) return `Operations AI added ${count}: ${list}. Check them on the board (Export > Email list) and remove any you didn't ask for.`;
    const what = n ? `${count}: ${list}` : "to the email list";
    return `Operations AI tried to add ${what} - nothing new was added${extra ? ` (${extra})` : ""}.`;
  };
  let shown = lobos;
  let body = make(shown);
  while (body.length > MAX_ALERT_BODY && shown.length) {
    shown = shown.slice(0, -1);
    body = make(shown);
  }
  return {
    title: added ? "Operations AI added to the email list" : "Operations AI tried the email list",
    body,
    url: SHEET_EMAILS_URL,
    tag: agentAlertTag(key),
    sticky: added,
  };
}

// Whether `toAdd` more would take the agent over its day (already = rows it added since Sydney midnight, removed too).
export const overAgentDay = (already: number, toAdd: number) => toAdd > 0 && already + toAdd > AGENT_DAILY_ADDS;

// One address in a mailto: To - percent-encoded, with the @ left as it is (RFC 6068 allows it, and some mail apps
// split on a literal @). The strict rule above means nothing else in an address needs care.
export const encodeAddress = (email: string) => encodeURIComponent(email).replace(/%40/g, "@");

// For Outlook's To box: semicolons, which classic and the new Outlook both take when pasted.
export const outlookToList = (emails: string[]) => emails.join("; ");

export type MailtoMode =
  | "FULL" // To, subject and the sheet
  | "NO_BODY" // To and subject - the sheet is too long for the link, the user pastes it
  | "NO_RECIPIENTS"; // subject only - even the To list is too long, the user pastes the list, then the sheet

// The "Open in email" link: every address on the list in To (in list order), the subject and sheet exactly as before.
// Never drops some of the addresses or cuts the sheet - whatever doesn't fit is left out whole, and `mode` says so.
export function buildSheetMailto(to: string[], subject: string, body: string, limit = MAILTO_SAFE_LENGTH) {
  const toPart = to.map(encodeAddress).join(",");
  const subj = `subject=${encodeURIComponent(subject)}`;
  const full = `mailto:${toPart}?${subj}&body=${encodeURIComponent(body)}`;
  if (full.length <= limit) return { href: full, mode: "FULL" as MailtoMode, length: full.length };
  const noBody = `mailto:${toPart}?${subj}`;
  if (noBody.length <= limit || !to.length) return { href: noBody, mode: "NO_BODY" as MailtoMode, length: full.length };
  return { href: `mailto:?${subj}`, mode: "NO_RECIPIENTS" as MailtoMode, length: full.length };
}
