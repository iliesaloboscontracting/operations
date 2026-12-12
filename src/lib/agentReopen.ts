// Operations AI (the Building Agent login) may re-open closed days - only when Ilies tells it to (12 Dec 2026, Ilies:
// "your only parrametres around this should be that you are not to reopen them with out my prompt"). What it sends must
// carry his instruction word for word: it becomes the reason on every day's record, and the owner's phone is told each
// time, with the days - so one he didn't ask for shows straight away. Code can't check that he said it; the alert and
// the record are how he would know. Only "Re-open several days" (lib/dayReopen.ts, all or none, up to 31 days, same
// history); the single-day button, re-costing and everything else Admin-only stay an Admin's. Plain rules only.
import { BUILDING_AGENT_EMAIL } from "./session";
import { fmtDay } from "./dates";

type Who = { email: string; role: string };
export const isReopenAgent = (u: Who) => u.role === "MANAGER" && (u.email ?? "").trim().toLowerCase() === BUILDING_AGENT_EMAIL.toLowerCase();
export const AGENT_REOPEN_SOURCE = "Re-open several days (Operations AI, on Ilies's word)";
const MIN = 4, MAX = 250; // the reason is at most 300 with the words around it

// null = fine. No "$": the reason shows on Day Review, which carries no money.
export function instructionError(v: unknown): string | null {
  const s = typeof v === "string" ? v.trim() : "";
  if (s.length < MIN) return "Ilies's instruction is needed, word for word - days are only re-opened when he says so.";
  if (s.length > MAX) return `Keep the instruction under ${MAX} characters.`;
  if (/[$＄﹩]/.test(s)) return "Leave dollar amounts out of the instruction.";
  return null;
}
export const instructionReason = (s: string) => `Ilies: "${s.trim()}"`;

// The owner's alert - days only, its own tag each time so one never replaces another.
export function agentReopenAlert(days: string[], id: string) {
  const list = days.map((d) => fmtDay(d, { weekday: "short", day: "numeric", month: "short" }));
  const shown = list.slice(0, 6).join(", ") + (list.length > 6 ? ` and ${list.length - 6} more` : "");
  return {
    title: `Operations AI re-opened ${days.length} closed day${days.length === 1 ? "" : "s"}`,
    body: `${shown}. If you didn't ask for this, check Day Review.`,
    url: "/day-review",
    tag: `ai-reopen-${id.replace(/[^a-z0-9]/gi, "").slice(0, 20)}`,
  };
}
