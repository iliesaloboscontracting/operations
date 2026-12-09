// Coordinator board alerts (9 Dec 2026, Ilies: "just let me know when alex has made changes to the board so theres no
// cross over"). Since 6 Dec the coordinator (Alex) changes the live board himself; every change is already a BoardEdit
// row (lib/boardGuard/store.ts logBoardEdit / logBoardRemoval, with his user id). The owner - and only the owner - gets:
//  - a phone alert the first time the coordinator changes a board day: "Alex is changing the board for Thu 10 Dec - <site>";
//  - after that, his further changes to that day batched: at most one alert a board day every 10 minutes, "Alex made N
//    more changes to Thu 10 Dec (<up to 3 sites>, ...)";
//  - on his own board, for the day he is looking at, a strip when the coordinator changed it in the last 2 hours.
// Never the owner's own changes or any other login's. Amount-free: site names come from job titles (typed by the office -
// untrusted data), so every amount is taken out and the text is checked with assertNoMoney before it goes anywhere.
// The plain rules - no server imports, `npm test` (rules.test.ts). Kill switch COORDINATOR_BOARD_ALERTS=off (push and strip).
import { assertNoMoney } from "../moneyGuard";
import { nameWithoutAmounts } from "../dailyLog/money";
import { UNSAFE_NAME } from "../unsafeText";

export const ALERT_SWITCH = "COORDINATOR_BOARD_ALERTS";
export const alertsOffIn = (env: Record<string, string | undefined>) => (env[ALERT_SWITCH] ?? "").trim().toLowerCase() === "off";

export const BATCH_MS = 10 * 60_000; // at most one alert a board day every 10 minutes
export const SESSION_GAP_MS = 2 * 3_600_000; // no alert for this day in the last 2 hours -> the next change is a "first" again
export const LOOKBACK_MS = 30 * 60_000; // with no recent alert, only changes from the last 30 minutes are news
export const SETTLE_MS = 5_000; // a change still being written as the tick reads is left to the next tick
export const STRIP_WINDOW_MS = 2 * 3_600_000; // the board strip: changes in the last 2 hours
export const STRIP_LIST_MAX = 20; // the strip's "Show changes" list
export const SITES_SHOWN = 3;
export const MARKER_KIND = "COORD_BOARD"; // ShiftReminder kind prefix - one row per alert sent (jobId = "<userId>|<date>", sentAt = up to when it counted)

export type Edit = { at: Date; action: string; detail: string | null };

// The coordinator's first name from his user name ("Alex Smith" -> "Alex") - never hard-coded.
export const firstName = (name: string | null | undefined) => (name ?? "").trim().split(/\s+/)[0] || "The coordinator";

// "Thu 10 Dec" for a board day (YYYY-MM-DD - a calendar day, so read at noon UTC: no time zone can move it).
export const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
// "3:42pm", Sydney time.
export const timeLabel = (d: Date) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit", hour12: true }).format(d).replace(/\s/g, "").toLowerCase();

// A site name fit for an alert: no amount, no hidden characters, not too long.
export function cleanSite(s: string): string {
  const t = nameWithoutAmounts(s.replace(new RegExp(UNSAFE_NAME.source, "gu"), "")).replace(/\s+/g, " ").trim();
  return t.length > 60 ? `${t.slice(0, 59)}…` : t;
}

// The site a history line is about, from the words the board writes (lib/boardOps.ts, lib/jobCancel.ts) - for a move,
// where the person went. COPY / CLEAR (a whole day) and anything else: none.
export function siteOf(action: string, detail: string | null | undefined): string | null {
  const d = (detail ?? "").trim();
  if (!d) return null;
  let m: RegExpMatchArray | null = null;
  switch (action) {
    case "ASSIGN": { const i = d.lastIndexOf(" -> "); return i >= 0 ? d.slice(i + 4) : null; } // "Joe -> Myers (night)"
    case "MOVE": { // "Joe: Myers -> Bravo" (+ " (already there - this tile removed)")
      const t = d.replace(/ \(already there - this tile removed\)$/, "");
      const i = t.lastIndexOf(" -> ");
      return i >= 0 ? t.slice(i + 4) : null;
    }
    case "ROLE": m = d.match(/^.+? at (.+?): /); return m ? m[1] : null; // "Joe at Myers: Labourer -> Supervisor"
    case "REMOVE": { const i = d.indexOf(" off "); return i >= 0 ? d.slice(i + 5) : null; } // "Joe off Myers"
    case "JOB_ADD": return d.replace(/ \(brought back - it had been cancelled\)$/, ""); // "Myers"
    case "JOB_EDIT": { const i = d.indexOf(": "); return i > 0 ? d.slice(0, i) : null; } // "Myers: times, day brief"
    case "JOB_CANCEL": m = d.match(/^(.+?) cancelled \(/); return m ? m[1] : null; // "Myers cancelled (2 allocations taken off): why"
    default: return null;
  }
}

// Up to 3 different sites, in the order they were first changed; ", ..." when there were more.
export function sitesText(edits: Edit[]): string {
  const seen: string[] = [];
  for (const e of [...edits].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const raw = siteOf(e.action, e.detail);
    const s = raw ? cleanSite(raw) : "";
    if (s && !seen.includes(s)) seen.push(s);
  }
  if (!seen.length) return "";
  return seen.slice(0, SITES_SHOWN).join(", ") + (seen.length > SITES_SHOWN ? ", ..." : "");
}

// Which changes are new since the last alert for this coordinator + board day, and whether to alert now.
//  - nothing new -> no alert;
//  - no alert for this day in the last 2 hours -> FIRST, straight away;
//  - else 10 minutes since the last alert -> MORE (every change since then, together); before that, wait.
export function sinceFor(lastSentAt: Date | null, now: Date): Date {
  return lastSentAt && now.getTime() - lastSentAt.getTime() < SESSION_GAP_MS ? lastSentAt : new Date(now.getTime() - LOOKBACK_MS);
}
export function planAlert(pending: number, lastSentAt: Date | null, now: Date): "FIRST" | "MORE" | null {
  if (pending <= 0) return null;
  if (!lastSentAt || now.getTime() - lastSentAt.getTime() >= SESSION_GAP_MS) return "FIRST";
  if (now.getTime() - lastSentAt.getTime() >= BATCH_MS) return "MORE";
  return null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// The alert's words. Amount-free: if anything still looked like money the sites are left out.
export function alertText(kind: "FIRST" | "MORE", name: string, date: string, edits: Edit[]): { title: string; body: string } {
  const who = firstName(name);
  const sites = sitesText(edits);
  const last = edits.reduce<Date | null>((m, e) => (!m || e.at > m ? e.at : m), null);
  const make = (s: string) =>
    kind === "FIRST"
      ? { title: `${who} is changing the board for ${dayLabel(date)}${s ? ` - ${s}` : ""}`, body: `${plural(edits.length, "change")} so far${last ? `, last at ${timeLabel(last)}` : ""}. Tap to open ${dayLabel(date)} on the board.` }
      : { title: `${who} made ${plural(edits.length, "more change")} to ${dayLabel(date)}${s ? ` (${s})` : ""}`, body: `${last ? `Last at ${timeLabel(last)}. ` : ""}Tap to open ${dayLabel(date)} on the board.` };
  const out = make(sites);
  if (assertNoMoney(out.title + "\n" + out.body) && !/[$＄﹩]/.test(out.title + out.body)) return out;
  const plain = make("");
  return assertNoMoney(plain.title + "\n" + plain.body) ? plain : { title: `${who} changed the board`, body: "Tap to open the board." };
}

// The strip on the owner's board: "Alex changed this day 5 times - last at 3:42pm".
export const stripText = (name: string, n: number, last: Date) => `${firstName(name)} changed this day ${n === 1 ? "once" : `${n} times`} - last at ${timeLabel(last)}`;
// One line of the strip's list: "3:40pm Joe -> Myers" - amounts taken out, hidden characters dropped.
export function listLine(e: Edit): string {
  const d = nameWithoutAmounts((e.detail ?? e.action).replace(new RegExp(UNSAFE_NAME.source, "gu"), "")).slice(0, 200);
  return `${timeLabel(e.at)} ${d}`;
}

// ShiftReminder marker: jobId "<userId>|<date>", kind "COORD_BOARD:<n>" - the n-th alert for that coordinator + day.
// (jobId, kind) is unique, so two ticks (or two servers on one database) that both decide to send the same alert race
// for the same row and only one sends; a restart never repeats one.
export const markerKey = (userId: string, date: string) => `${userId}|${date}`;
export const markerKind = (n: number) => `${MARKER_KIND}:${n}`;
