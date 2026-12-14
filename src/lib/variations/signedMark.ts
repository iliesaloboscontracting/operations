// What the client signed (Ilies, 14 Dec 2026, "yes to all 4": changing a docket after the client signs clears their
// signature, and they sign again). The phone works this mark out the moment the client lifts the pen and sends it with the
// docket; the server works it out again from what arrived and refuses a docket whose words, hours, rows or photos aren't
// the ones the mark was made from (store.ts sendDocket).
//
// What it proves: the docket that was sent is the same one, box for box, that was on the phone when the pen was lifted.
// What it can't prove: that the client read it, or that a person set on it didn't make up a mark - the phone makes the
// mark, so it catches a mistake (or a screen that missed clearing a signature), not a deliberate forgery.
//
// In it: the job, the ticks and "Other", the task and load / equipment rows, the note, the photos, the docket it replaces,
// and the client's own name and position. Not in it: the supervisor's position and signature (signed after the client), the
// draft's id and version. No imports - the phone and the server run the same lines.

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" ? v : null);
const rows = (v: unknown, pick: (r: Row) => unknown[]) => (Array.isArray(v) ? v.map((x) => pick(x && typeof x === "object" ? (x as Row) : {})) : []);
const list = (v: unknown) => (Array.isArray(v) ? v.map(text) : []);

export function signedWords(b: Row): string {
  return JSON.stringify([
    text(b.jobId), list(b.ticks).sort(), text(b.otherText),
    rows(b.tasks, (t) => [text(t.description), num(t.men), text(t.start), text(t.finish), num(t.hours)]),
    rows(b.items, (x) => [num(x.quantity), text(x.unit), text(x.type), text(x.comment)]),
    text(b.note), list(b.photoIds), text(b.replaces), text(b.customerName), text(b.customerPosition),
  ]);
}

// A short fingerprint of those words (cyrb53, twice with different seeds). Not a secret and not security - see above.
function fingerprint(s: string, seed: number): string {
  let a = 0xdeadbeef ^ seed, b = 0x41c6ce57 ^ seed;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36).padStart(11, "0");
}
export const signedMark = (b: Row): string => { const s = signedWords(b); return `s1-${fingerprint(s, 1)}${fingerprint(s, 2)}`; };

// ---------- the words ----------

export const ASK_CHANGE = "The client has signed this. Changing it clears their signature, and they'll need to sign again.";
export const SIGNED_CHANGED = "The docket changed after the client signed it, so it wasn't sent. Both sign again, then send it.";
// A page opened before this rule came in sends no mark. Its words are saved as a draft first (drafts.ts keepFromOldPage).
export const OLD_PAGE = "This page is out of date, so the docket wasn't sent. What you typed is saved - reload this page, open it under Drafts, and both sign again.";
