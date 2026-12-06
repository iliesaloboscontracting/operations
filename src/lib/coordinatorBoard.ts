// The live board and projects for the COORDINATOR login (6 Dec 2026, Ilies: "allow him to create new projects. allow
// access to change project names: give me access to put things in the live board" -> "Yes, Alex, live board" and
// "Name, client, address, status"). He works the live allocations board as a Manager does - jobs, times, day brief,
// people and plant on and off - through the board's own code (lib/boardOps.ts and the board routes), so every board rule
// applies to him unchanged. On top of that, these rules (pure - no server imports; `npm test`, coordinatorBoard.test.ts):
//  - what he reads: a board tile is an allow-list (never a rate, a pay field, a phone or a register note), and every
//    amount typed into free text is taken out (coordinatorHire.ts shownText / withoutAmounts);
//  - what he writes to a job: status Active or Stand down only (a Manager marks a job complete), and a text field
//    holding an amount he only sees stripped stays the office's (strippedTextWrite - saving the form never loses it);
//  - projects: he adds one (name, client, address, Active / Stand down, and its start day and usual hours) and changes
//    an existing one's name, client, address and Active <-> Stand down. Any other field (contract value, job / quote
//    number, Regional, notes, completion, archive...) is refused with 400, never silently dropped. A Completed or
//    archived project stays a Manager's (403).
// Never sending the day sheet, the sheet email list, closing a day, Day Review, the registers or anything with money.
import { UNSAFE_TEXT } from "./unsafeText";
import { NO_AMOUNTS_IN_TEXT, shownText, strippedTextWrite, withoutAmounts } from "./coordinatorHire";
import { isISODate } from "./dateRules";

type Problem = { error: string; status: number };
type Body = Record<string, unknown>;

// ---------- projects ----------

export const COORDINATOR_PROJECT_CREATE_FIELDS: readonly string[] = ["name", "client", "address", "status", "startDate", "dayStart", "dayEnd", "nightStart", "nightEnd"];
export const COORDINATOR_PROJECT_EDIT_FIELDS: readonly string[] = ["name", "client", "address", "status"];
export const COORDINATOR_PROJECT_STATUSES: readonly string[] = ["ACTIVE", "INACTIVE"];
const TEXT_LIMITS: Record<string, [number, number]> = { name: [2, 120], client: [0, 120], address: [0, 200] };
const TIME_FIELDS = ["dayStart", "dayEnd", "nightStart", "nightEnd"] as const;
const TIME_MAX = 16; // the board's own limit on a time's text (lib/shiftTimes.ts TIME_TEXT_MAX)
const LABEL: Record<string, string> = { name: "Name", client: "Client", address: "Address", dayStart: "Day start", dayEnd: "Day finish", nightStart: "Night start", nightEnd: "Night finish" };

export const PROJECT_STATUS_REFUSED = "From here a project is Active or Stand down - a Manager or Admin marks one Completed.";
export const PROJECT_COMPLETED_REFUSED = "A completed project is changed by a Manager or Admin.";
export const PROJECT_ARCHIVED_REFUSED = "An archived project is changed by a Manager or Admin.";
export const PLAIN_TEXT = "Use plain letters and numbers - no hidden characters.";

export type StoredProject = { name: unknown; client?: unknown; address?: unknown; status?: unknown; archived?: unknown };

// A project body he sent -> the body to hand to the ordinary project rules (pickProject, the Project File checks,
// applyProjectPatch), or why not. `existing` is the stored project for a change (null when adding).
export function coordinatorProjectWrite(body: unknown, existing: StoredProject | null): { body: Body } | Problem {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send the project's details.", status: 400 };
  const b = body as Body;
  if (existing?.archived === true) return { error: PROJECT_ARCHIVED_REFUSED, status: 403 };
  if (existing && existing.status === "COMPLETED") return { error: PROJECT_COMPLETED_REFUSED, status: 403 };
  const allowed = existing ? COORDINATOR_PROJECT_EDIT_FIELDS : COORDINATOR_PROJECT_CREATE_FIELDS;
  const other = Object.keys(b).filter((k) => !allowed.includes(k));
  if (other.length) {
    const what = existing ? "name, client, address and status" : "name, client, address, status, start date and usual hours";
    return { error: `Only the project's ${what} can be set from here (not ${other.join(", ")}).`, status: 400 };
  }

  const out: Body = {};
  if ("status" in b) {
    if (!COORDINATOR_PROJECT_STATUSES.includes(String(b.status))) return { error: PROJECT_STATUS_REFUSED, status: 400 };
    out.status = b.status;
  }
  for (const f of ["name", "client", "address"] as const) {
    if (!(f in b)) continue;
    const v = b[f];
    if (v != null && typeof v !== "string") return { error: `${LABEL[f]} must be text.`, status: 400 };
    const s = typeof v === "string" ? v.trim() : "";
    const [min, max] = TEXT_LIMITS[f];
    if (f === "name" && !s) return { error: "Give the project a name.", status: 400 };
    if (s && (s.length < min || s.length > max)) return { error: `${LABEL[f]} must be ${min}-${max} characters.`, status: 400 };
    if (UNSAFE_TEXT.test(s) || /[\r\n\t]/.test(s)) return { error: PLAIN_TEXT, status: 400 };
    if (s.includes("$")) return { error: NO_AMOUNTS_IN_TEXT, status: 400 };
    const w = strippedTextWrite(f, s || null, existing ? { stored: existing[f] } : null);
    if (w === "unchanged") continue;
    if (w !== "ok") return w;
    out[f] = s || null;
  }
  if (!existing && !out.name) return { error: "Give the project a name.", status: 400 };
  if ("startDate" in b) {
    const v = b.startDate;
    if (v != null && v !== "" && !isISODate(v)) return { error: "Start date must be a real date (YYYY-MM-DD).", status: 400 };
    out.startDate = v || null;
  }
  for (const f of TIME_FIELDS) {
    if (!(f in b)) continue;
    const v = b[f];
    if (v != null && typeof v !== "string") return { error: `${LABEL[f]} must be text, like "7am".`, status: 400 };
    const s = typeof v === "string" ? v.trim() : "";
    if (s.length > TIME_MAX) return { error: `${LABEL[f]} is too long - use something like "7am" or "21:30".`, status: 400 };
    if (UNSAFE_TEXT.test(s) || /[\r\n\t]/.test(s)) return { error: PLAIN_TEXT, status: 400 };
    if (s.includes("$")) return { error: NO_AMOUNTS_IN_TEXT, status: 400 };
    out[f] = s || null;
  }
  return { body: out };
}

// A project as he gets it back after a save - names, place, status and hours, amounts in text taken out.
export function coordinatorProjectReply(p: Record<string, unknown>) {
  const pick = ["id", "name", "client", "address", "status", "startDate", "dayStart", "dayEnd", "nightStart", "nightEnd", "jobNo", "archived"];
  return withoutAmounts(Object.fromEntries(pick.filter((k) => k in p).map((k) => [k, p[k]])));
}

// ---------- jobs ----------

export const COORDINATOR_JOB_STATUSES: readonly string[] = ["ACTIVE", "INACTIVE"];
export const JOB_STATUS_REFUSED = "From here a job is Active or Stand down - a Manager marks a job complete.";
export const JOB_TEXT_FIELDS: readonly string[] = ["title", "client", "siteCode", "siteAddress", "dayBrief"];

// A job body he sent (new job: `existing` null; a change: the stored job) -> the body for lib/boardOps.ts, or why not.
// Everything else about the job goes through the board's own checks, exactly as for a Manager.
export function coordinatorJobWrite(body: unknown, existing: Record<string, unknown> | null): { body: Body } | Problem {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send the job's details.", status: 400 };
  const b = { ...(body as Body) };
  if ("status" in b && b.status != null && !COORDINATOR_JOB_STATUSES.includes(String(b.status))) return { error: JOB_STATUS_REFUSED, status: 400 };
  for (const f of JOB_TEXT_FIELDS) {
    if (!(f in b) || b[f] == null) continue;
    if (typeof b[f] !== "string") return { error: "Job details must be text.", status: 400 };
    const s = b[f] as string;
    // A day brief keeps its line breaks; every other field is one line.
    if (UNSAFE_TEXT.test(s) || (f !== "dayBrief" && /[\r\n]/.test(s))) return { error: PLAIN_TEXT, status: 400 };
    const w = strippedTextWrite(f === "title" ? "name" : "notes", s, existing ? { stored: existing[f] } : null);
    if (w === "unchanged") { delete b[f]; continue; }
    if (w !== "ok") return w;
    if (s.includes("$")) return { error: NO_AMOUNTS_IN_TEXT, status: 400 };
  }
  return { body: b };
}

// An allocation he puts on, moves or re-roles: the role is a short plain word (the board's dropdown), never an amount.
// Everything else (closed day, off-hired gear, the days-a-week limit - which only an Admin may go over) is the board's.
export function coordinatorAssignmentProblem(body: unknown): Problem | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Send the allocation.", status: 400 };
  const role = (body as Body).role;
  if (role == null || role === "") return null;
  if (typeof role !== "string" || role.length > 40) return { error: "Pick a role from the list.", status: 400 };
  if (UNSAFE_TEXT.test(role) || /[\r\n\t]/.test(role)) return { error: PLAIN_TEXT, status: 400 };
  if (role.includes("$")) return { error: NO_AMOUNTS_IN_TEXT, status: 400 };
  return null;
}

// ---------- what he reads ----------

// One board tile (a resource) for him: an allow-list, so a field added to Resource later never reaches him by default.
// The board needs who / what it is, its register section and role, rego, status, the hire dates that take off-hired
// gear off the board, the full-time mark and where it's booked - never a rate, pay field, phone, email, ticket or note.
const TILE_TEXT = ["name", "category", "role", "identifier", "detail", "serviceDue", "loadSize", "agency", "hireStart", "hireEnd"] as const;
const TILE_PLAIN = ["id", "type", "status", "ownership", "onHireDate", "offHireDate", "offHiredOn", "hireStatus", "hireProjectId"] as const;
export const TILE_NEVER: readonly string[] = [
  "rate", "dailyRateExGst", "hireRate", "hireRateUnit", "hireDeliveryCost", "hireCollectionCost", "payRateBasis", "annualSalary",
  "ordinaryRate", "nightRate", "travelRate", "regionalDayRate", "regionalNightRate", "saturdayRate", "sundayRate", "payRateConfirmed",
  "payRateNotes", "engagement", "gstRegistered", "payClass", "maxDaysPerWeek", "phone", "email", "tickets", "notes", "hireRef", "hireSource",
];

export function toCoordinatorTile(r: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const f of TILE_PLAIN) out[f] = r[f] ?? null;
  for (const f of TILE_TEXT) out[f] = f === "name" ? shownText("name", r.name) ?? "" : shownText(f === "agency" || f === "role" ? f : "notes", r[f]);
  out.active = r.active !== false;
  out.fullTime = r.fullTime === true;
  // The ResourceDTO shape, money-free: these exist on the type but are never sent to him.
  Object.assign(out, { phone: null, email: null, tickets: null, notes: null, payClass: null });
  if (Array.isArray(r.assignments)) {
    out.assignments = (r.assignments as { id: string; job?: { id: string; title: unknown; date: unknown; shift: unknown } }[]).map((a) => ({
      id: a.id,
      ...(a.job ? { job: { id: a.job.id, title: shownText("name", a.job.title) ?? "", date: a.job.date, shift: a.job.shift } } : {}),
    }));
  }
  return out;
}

// Any board reply for him (jobs with their allocations, an allocation, a job just saved): every `resource` becomes a
// tile (above), then every amount in free text is taken out. Arrays and plain objects are walked; dates are left alone.
export function forCoordinatorBoard<T>(x: T): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) return v;
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) => [
        k,
        k === "resource" && val && typeof val === "object" && !Array.isArray(val) ? toCoordinatorTile(val as Record<string, unknown>) : walk(val),
      ]));
    }
    return v;
  };
  return withoutAmounts(walk(x)) as T;
}
