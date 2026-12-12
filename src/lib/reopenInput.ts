// What an Admin sends to re-open closed days, checked in plain code - shared by the route and the Day Review box (no
// database here, so the browser can use it). The re-opening itself is in lib/dayReopen.ts.
import { isISODate } from "./dateRules";

export const REOPEN_MAX_DAYS = 31;
export const REOPEN_REASON_MAX = 300;

// Plain checks on what the Admin sent; null = fine.
export function reopenInputError(dates: unknown, reason: unknown): string | null {
  if (!Array.isArray(dates) || dates.length === 0) return "Pick at least one day.";
  if (dates.length > REOPEN_MAX_DAYS) return `At most ${REOPEN_MAX_DAYS} days at a time.`;
  if (!dates.every(isISODate)) return "One of those isn't a real day.";
  const r = typeof reason === "string" ? reason.trim() : "";
  if (r.length < 3) return "Say why, in a few words (this is recorded).";
  if (r.length > REOPEN_REASON_MAX) return `Keep the reason under ${REOPEN_REASON_MAX} characters.`;
  return null;
}

// The days in a link's ?reopen=2026-11-03,2026-11-04 - only fills the box in; nothing happens until an Admin presses
// the button and says OK. Real days only, each once, in order, at most REOPEN_MAX_DAYS.
export function reopenDatesFromLink(v: string | null | undefined): string[] {
  return Array.from(new Set((v ?? "").slice(0, 1000).split(",").map((d) => d.trim()).filter(isISODate))).sort().slice(0, REOPEN_MAX_DAYS);
}
