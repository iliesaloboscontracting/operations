// The live board and projects for the COORDINATOR login. Since 10 Dec 2026 (Ilies, 9-10 Dec: "give alex unrestricted
// access to allocations allowing him to alter and change projects.. only restrictions will be not allow him to send it..
// only note he cannot make changes to hours or adjust sign in times", then lifting Completed jobs / projects, all project
// details, board tools, close a day and "Let him see and change money" - "go") he works the board (/command) and the
// projects exactly as a Manager does - the same routes, the same lib/boardOps.ts code and lib/recordPatch.ts checks - and
// sees what a Manager sees (costs, contract values, rates on the board). The coordinator-only narrowings of 6-7 Dec
// (CL-001..CL-005, CL-010) are gone. What stays his own (pure rules - no server imports; `npm test`,
// coordinatorBoard.test.ts):
//  - CL-006 / CL-011 (kept): never a project or job named as the Yard or a test one (lib/findings/config.ts NOT_A_SITE),
//    and the Yard / test projects keep their names;
//  - never archiving (or un-archiving) a project, and an archived project stays a Manager's (403);
//  - never the project's unpaid meal break - it changes people's hours (sign-in hours are worked out with it): a change
//    is 403, the same value sent back is fine.
// The walls kept elsewhere (each route's own guard): the day sheet and its email list, Day Review hours, sign-ins and
// their times, timesheets, travel, the registers (rates, pay), deleting / archiving, re-opening a closed day, the board
// assistant and the Operations Assistant.
import { isNotASite } from "./findings/config";

type Problem = { error: string; status: number };
type Body = Record<string, unknown>;

export const PROJECT_ARCHIVED_REFUSED = "An archived project is changed by a Manager or Admin.";
export const ARCHIVE_REFUSED = "Archiving a project is done by a Manager or Admin.";
export const BREAK_REFUSED = "The unpaid meal break changes people's hours - a Manager or Admin changes it.";
export const NOT_A_SITE_NAME = "That name is kept for the Yard or a test project - use the site's own name.";
export const NOT_A_SITE_RENAME = "The Yard and test projects keep their names - a Manager or Admin changes those.";
// CL-011 (Ilies approved 7 Dec 2026, kept 10 Dec 2026): a job is never named as the Yard or a test job.
export const NOT_A_SITE_JOB = "That name is kept for the Yard or a test job - use the site's own name.";

export type StoredProject = { name: unknown; archived?: unknown; unpaidBreakMinutes?: unknown };

// The unpaid break as the project rules read it (lib/pickProject.ts): blank / null = none, else a number.
const breakOf = (v: unknown): number | null => (v === "" || v === null || v === undefined ? null : Number(v));

// A project body he sent -> the body for the ordinary project rules (pickProject, the Project File checks,
// applyProjectPatch - exactly a Manager's), or why not. `existing` is the stored project for a change (null when adding).
export function coordinatorProjectWrite(body: unknown, existing: StoredProject | null): { body: Body } | Problem {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send the project's details.", status: 400 };
  const b = body as Body;
  if (existing?.archived === true) return { error: PROJECT_ARCHIVED_REFUSED, status: 403 };
  // The same value sent back (the project form sends every field) is not an archive.
  if ("archived" in b && b.archived !== (existing ? existing.archived === true : false)) return { error: ARCHIVE_REFUSED, status: 403 };
  if ("unpaidBreakMinutes" in b) {
    const was = existing ? breakOf(existing.unpaidBreakMinutes) : null;
    const now = breakOf(b.unpaidBreakMinutes);
    if (now !== was) return { error: BREAK_REFUSED, status: 403 };
  }
  // CL-006: the Yard and test projects are not sites - he never makes one, never renames one, never renames into one.
  if ("name" in b) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    const was = existing ? String(existing.name ?? "").trim() : null;
    if (name !== was) {
      if (was !== null && isNotASite(was)) return { error: NOT_A_SITE_RENAME, status: 400 };
      if (isNotASite(name)) return { error: NOT_A_SITE_NAME, status: 400 };
    }
  }
  return { body: b };
}

// A job body he sent (new job: `existing` null; a change: the stored job) -> the body for lib/boardOps.ts (a Manager's
// rules from there on), or why not. Only CL-011 is his own; an unchanged title is fine.
export function coordinatorJobWrite(body: unknown, existing: { title?: unknown } | null): { body: Body } | Problem {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send the job's details.", status: 400 };
  const b = body as Body;
  if (typeof b.title === "string") {
    const t = b.title.trim();
    const was = existing && typeof existing.title === "string" ? existing.title.trim() : null;
    if (t !== was && isNotASite(t)) return { error: NOT_A_SITE_JOB, status: 400 };
  }
  return { body: b };
}

// The role the board's and the projects' replies are cut for: the coordinator sees what a Manager sees there (10 Dec
// 2026) - day and hire rates, costs, contract values - never a pay field (Admin only in lib/serializeResource.ts).
export function boardViewRole<R extends string | null | undefined>(role: R): R | "MANAGER" {
  return role === "COORDINATOR" ? "MANAGER" : role;
}
export const seesProjectMoney = (role: string | null | undefined) => role === "ADMIN" || role === "MANAGER" || role === "COORDINATOR";
