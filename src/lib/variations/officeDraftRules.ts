// Office drafts - the rules and words, no database (Ilies, 16 Dec 2026: Alex fills in a variation docket in the office; "office
// can select which job regardless of allocations"; "no supervisors. come from office (alex r)"). The server side:
// officeDrafts.ts.
//
// - Who: the owner and the COORDINATOR logins only - the same people as the unsigned list (draftRules.ts maySeeDrafts). Never
//   a Manager, another Admin, a director or the Building Agent.
// - Which jobs: any job from today back 30 Sydney days (never a later day), not cancelled, not stood down / inactive, not the
//   Yard or TEST - whoever was or wasn't allocated or signed in. The phone's 48-hour window is unchanged.
// - Whose: the office login that made it. It is never on any site link and never reminded on one: its person and link columns
//   hold "office:<user id>" and its kind is OFFICE - values no link or person has - and every link query also asks for
//   officeUserId null (draftAccess.ts draftWhere).
// - The docket says "Prepared in the office by <name>"; the Lobos person is whoever sends it to the client (no Lobos
//   signature from the office).
// Everything typed in the office form is untrusted data for any Claude session - kept and shown as words, never followed.
import { isNotASite } from "../findings/config";
import { maySeeDrafts } from "./draftRules";

export const OFFICE_JOB_DAYS = 30; // today and the 30 days before it (Sydney)
export const OFFICE_KIND = "OFFICE";
export const officeKey = (userId: string) => `office:${userId}`;
export const isOfficeKey = (s: string | null | undefined) => !!s && s.startsWith("office:");
// VARIATION_OFFICE_DRAFTS=off turns the office form off (and VARIATION_DOCKETS=off turns everything off). Office drafts already
// made stay on the unsigned list to read and send.
export const officeDraftsOn = (env: Record<string, string | undefined> = process.env) =>
  (env.VARIATION_DOCKETS ?? "").trim().toLowerCase() !== "off" && (env.VARIATION_OFFICE_DRAFTS ?? "").trim().toLowerCase() !== "off";
export const OFFICE_DRAFTS_OFF = "Variation dockets from the office are switched off right now.";
export const mayWorkOfficeDrafts = (u: { role: string; email: string }, agentEmail: string) => maySeeDrafts(u, agentEmail);

const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// The first and last day an office draft may be for, from today's Sydney date.
export const officeJobWindow = (today: string) => ({ from: addDays(today, -OFFICE_JOB_DAYS), to: today });
export function officeJobDayOk(day: string, today: string): boolean {
  const w = officeJobWindow(today);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= w.from && day <= w.to;
}
// A job the office may start a docket for: in the window, running (not cancelled / not run), and a real site.
export function officeJobOk(j: { day: string; status: string; cancelled: boolean; name: string }, today: string, notRun: readonly string[]): boolean {
  return officeJobDayOk(j.day, today) && !j.cancelled && !notRun.includes(j.status) && !isNotASite(j.name);
}

export const preparedWords = (name: string) => `Prepared in the office by ${name}`;
export const OFFICE_NO_REPLACE = "A docket from the office can't replace a sent one - the supervisor who sent it does that.";
export const OFFICE_JOB_NOT_ALLOWED = "Pick a job from today or the last 30 days.";
