// Operations AI (the Building Agent login) may re-open closed days - only when Ilies tells it to (12 Dec 2026, Ilies:
// "your only parrametres around this should be that you are not to reopen them with out my prompt"). What it sends must
// carry his instruction word for word: it becomes the reason on every day's record, and the owner's phone is told each
// time, with the days - so one he didn't ask for shows straight away. Code can't check that he said it; the alert and
// the record are how he would know, so the reply says whether the alert reached a phone (ownerAlerted, AR-001) and Day
// Review shows who re-opened an open day and why (AR-003). Only "Re-open several days" (lib/dayReopen.ts, all or none,
// up to 31 days, same history); the single-day button, re-costing and everything else Admin-only stay an Admin's. No
// daily limit (AR-002: Ilies, 12 Dec 2026, "no daily limit"). Plain rules only.
import { fmtDay } from "./dates";
import { isAgentLogin } from "./people/agent";
import { stripMoney } from "./dailyLog/money";
import { UNSAFE_TEXT } from "./unsafeText";

// Known by its email whatever its role (AR-005): made an Admin, it would still need his words and still alert him. The
// route's guard keeps out every role below a Manager.
export const isReopenAgent = (u: { email: string }) => isAgentLogin(u.email);
export const AGENT_REOPEN_SOURCE = "Re-open several days (Operations AI, on Ilies's word)";
const MIN = 4, MAX = 250; // the reason is at most 300 with the words around it

// null = fine. The reason shows on Day Review, which carries no money, as Ilies's own words - so no amounts, nothing
// invisible, one line (AR-004).
export function instructionError(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (UNSAFE_TEXT.test(s) || /[\r\n\t]/.test(s)) return "Plain words on one line only.";
  if (s.length < MIN || !/\p{L}/u.test(s)) return "Ilies's instruction is needed, word for word - days are only re-opened when he says so.";
  if (s.length > MAX) return `Keep the instruction under ${MAX} characters.`;
  if (/[$\uFF04\uFE69]|\d\s*(k|grand)\b/i.test(s) || stripMoney(s).removed) return "Leave dollar amounts out - quote only the words about re-opening.";
  return null;
}
export const instructionReason = (s: string) => `Ilies: "${s.trim()}"`;

// The owner's alert - days only, its own tag each time so one never replaces another. The year shows when it isn't this
// one (AR-003).
export function agentReopenAlert(days: string[], id: string, today: string) {
  const list = days.map((d) => fmtDay(d, { weekday: "short", day: "numeric", month: "short", ...(d.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) }));
  const shown = list.slice(0, 6).join("; ") + (list.length > 6 ? ` and ${list.length - 6} more` : "");
  return {
    title: `Operations AI re-opened ${days.length} closed day${days.length === 1 ? "" : "s"}`,
    body: `${shown}. If you didn't ask for this, check Day Review.`,
    url: "/day-review",
    tag: `ai-reopen-${id.replace(/[^a-z0-9]/gi, "").slice(0, 20)}`,
  };
}
