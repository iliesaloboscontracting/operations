// Board drafts (Ilies, 2 Dec 2026: "allow allocations to be drafted by Alex, but cannot be sent until confirmed by myself.
// And he does this through his own login. But no other access, no editing of people. So all that still remains
// restricted. Allowing him to move the resources around is what we are allowing." - a separate draft, not the live
// board; he may move / add / remove people and plant, add or cancel a job on a day, change a job's times / brief; only
// the owner sends the sheet). The plain rules - no server imports, `npm test` (rules.test.ts):
//  - what a drafted change looks like and the checks on what's typed (no "$" or money phrase, no hidden characters);
//  - the draft laid over the live board (what Alex sees - each changed tile marked);
//  - the clash check at confirm: each change records the live board it was drafted against, and anything that has
//    changed there since stops the whole confirm (nothing is applied);
//  - who may draft (the COORDINATOR login) and who decides (the owner only, by email).
import { assertNoMoney } from "../moneyGuard";
import { stripMoney } from "../dailyLog/money";
import { timeTextProblem } from "../shiftTimes";
import { UNSAFE_TEXT } from "../unsafeText";
import { sydney } from "../boardGuard/rules";

// Switched OFF by default since 9 Dec 2026 (Ilies: "remove his board draft tab from the system" - Alex has worked the
// live board directly since 6 Dec, so drafts are redundant). The code and every record are kept; BOARD_DRAFTS=on brings
// the routes back. Off -> every draft route 503 (after the login checks), the page says it's off.
export const DRAFT_SWITCH = "BOARD_DRAFTS";
export const draftsOffIn = (env: Record<string, string | undefined>) => (env[DRAFT_SWITCH] ?? "").trim().toLowerCase() !== "on";

export const OP_KINDS = ["ADD_ASSIGNMENT", "MOVE_ASSIGNMENT", "REMOVE_ASSIGNMENT", "ADD_JOB", "CANCEL_JOB", "SET_TIMES", "SET_BRIEF"] as const;
export type OpKind = (typeof OP_KINDS)[number];
// BD-001 (3 Dec 2026): once any change is on the live board the draft is APPLYING, then CONFIRMED - or STOPPED if a
// change was refused part way (still open: the owner carries on confirming or stops there -> PARTIAL, closed).
export const OPEN_STATUSES = ["OPEN", "READY", "SENT_BACK", "APPLYING", "STOPPED"] as const;
export const isOpenStatus = (s: string) => (OPEN_STATUSES as readonly string[]).includes(s);
// Alex can change the draft (add / take back / Ready) only while nothing of it has gone on the live board.
export const LOCKED_STATUSES = ["APPLYING", "STOPPED"] as const;
export const isLockedStatus = (s: string) => (LOCKED_STATUSES as readonly string[]).includes(s);

export const BRIEF_MAX = 2000;
export const REASON_MIN = 3; // as a live cancel (lib/jobCancel.ts)
export const REASON_MAX = 300;
export const NOTE_MIN = 2;
export const NOTE_MAX = 500;
export const DATE_NOTE_MAX = 200;
export const DAYS_AHEAD = 366;
export const MAX_OPS = 200; // per draft - a runaway page can't fill it
export const REALERT_MS = 10 * 60_000; // a change after "Ready" re-alerts the owner at most every 10 minutes
export const STALE_APPLY_MS = 2 * 60_000; // a confirm that stopped half way (server restart) can be confirmed again after this
export const DAILY_OP_CAP = 300; // BD-008: changes one login may draft in a Sydney day (taken-back ones count)
// BD-003: a confirm touches the draft after every change it applies - stale = no touch for STALE_APPLY_MS.
export const isStaleApply = (status: string, updatedAt: Date, now: Date) => status === "APPLYING" && now.getTime() - updatedAt.getTime() >= STALE_APPLY_MS;

// Who: the COORDINATOR login drafts; the owner (by email - lib/owner.ts) decides. Nobody else does either - not another
// Admin, a Manager, a director or the Building Agent login (a MANAGER).
export const mayDraft = (role: string | null | undefined) => role === "COORDINATOR";
export const mayDecide = (email: string | null | undefined, ownerEmail: string) => (email ?? "").toLowerCase() === ownerEmail.toLowerCase();
export const mayRead = (u: { role: string; email: string } | null | undefined, ownerEmail: string) => !!u && (mayDraft(u.role) || mayDecide(u.email, ownerEmail));
// BD-009 (Ilies, 3 Dec 2026: "warning for all Admins"): every ADMIN / MANAGER login sees that a draft is waiting for a
// day (date, how many changes, where it stands) - a warning on the board and before sending the sheet, never its contents.
export const maySeeWaiting = (role: string | null | undefined) => role === "ADMIN" || role === "MANAGER";

// ---------- text ----------
const DOLLAR = /[$＄﹩]/;
export const hasMoney = (s: string) => DOLLAR.test(s) || stripMoney(s).removed || !assertNoMoney(s);
export const MONEY_REFUSED = "Leave prices and amounts off - the coordinator's screen carries no dollar figures.";
const unsafe = (label: string) => `${label} has characters that can't be saved (hidden or control characters).`;

// A typed box: trimmed; refused if it has hidden characters or a dollar figure / money phrase. null = left empty.
export function cleanText(v: unknown, label: string, max: number, opts: { min?: number; multiline?: boolean } = {}): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v == null || v === "") return opts.min ? { ok: false, error: `${label} is needed.` } : { ok: true, value: null };
  if (typeof v !== "string") return { ok: false, error: `${label} must be text.` };
  if (UNSAFE_TEXT.test(v)) return { ok: false, error: unsafe(label) };
  let t = v.replace(/\r\n?/g, "\n");
  t = opts.multiline ? t.trim() : t.replace(/[\t\n]+/g, " ").trim();
  if (!t) return opts.min ? { ok: false, error: `${label} is needed.` } : { ok: true, value: null };
  if (opts.min && t.length < opts.min) return { ok: false, error: `${label} is too short.` };
  if (t.length > max) return { ok: false, error: `${label} is too long (${max} characters at most).` };
  if (hasMoney(t)) return { ok: false, error: MONEY_REFUSED };
  return { ok: true, value: t };
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DRAFT_REF = /^draft:(\d{1,4})$/;
export const draftRef = (seq: number) => `draft:${seq}`;
export const draftSeqOf = (ref: string) => { const m = DRAFT_REF.exec(ref); return m ? Number(m[1]) : null; };
const isRef = (v: unknown): v is string => typeof v === "string" && (ID.test(v) || DRAFT_REF.test(v));
const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export const isDay = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
export const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
// Today and later days only (Sydney), up to a year ahead.
export function draftDateProblem(date: unknown, today: string): string | null {
  if (!isDay(date)) return "Pick a real day (YYYY-MM-DD).";
  if (date < today) return "That day has gone - drafts are for today and later days only.";
  if (date > addDays(today, DAYS_AHEAD)) return "That's more than a year ahead.";
  return null;
}

// ---------- the drafted changes ----------
export type AddAssignment = { kind: "ADD_ASSIGNMENT"; jobRef: string; resourceId: string; resourceName: string; role: string | null };
export type MoveAssignment = { kind: "MOVE_ASSIGNMENT"; resourceId: string; resourceName: string; fromRef: string; toRef: string };
export type RemoveAssignment = { kind: "REMOVE_ASSIGNMENT"; resourceId: string; resourceName: string; jobRef: string };
export type AddJob = { kind: "ADD_JOB"; projectId: string; title: string; shift: "DAY" | "NIGHT"; startTime: string | null; endTime: string | null; dayBrief: string | null; dateCheckNote: string | null };
export type CancelJob = { kind: "CANCEL_JOB"; jobRef: string; reason: string };
export type SetTimes = { kind: "SET_TIMES"; jobRef: string; startTime: string | null; endTime: string | null };
export type SetBrief = { kind: "SET_BRIEF"; jobRef: string; dayBrief: string | null };
export type OpPayload = AddAssignment | MoveAssignment | RemoveAssignment | AddJob | CancelJob | SetTimes | SetBrief;

// What the live board held when the change was drafted (checked again at confirm - findClashes).
export type BasedOn =
  | { draft: true } // about a job or tile this draft made itself - nothing live to compare
  | { onJob: boolean } // ADD_ASSIGNMENT on a live job: was the person already on it live?
  | { assignmentId: string | null } // MOVE / REMOVE: the live allocation it starts from (null = a tile this draft made)
  | { slotJobId: string | null } // ADD_JOB: the live job already in that project / shift slot (must be none)
  | { live: true } // CANCEL_JOB on a live job
  | { startTime: string | null; endTime: string | null } // SET_TIMES on a live job
  | { dayBrief: string | null }; // SET_BRIEF on a live job

export type DraftOp = { seq: number; payload: OpPayload; basedOn: BasedOn; by?: string; at?: string };

// The shape check of what the page sends (names come from the server, not the page - the store fills them in).
export function parseOpInput(input: Record<string, unknown>): { ok: true; op: OpPayload } | { ok: false; error: string } {
  const kind = input?.kind;
  if (typeof kind !== "string" || !(OP_KINDS as readonly string[]).includes(kind)) return { ok: false, error: "Unknown kind of change." };
  switch (kind as OpKind) {
    case "ADD_ASSIGNMENT": {
      if (!isRef(input.jobRef) || !isId(input.resourceId)) return { ok: false, error: "Pick the job and who / what to put on it." };
      return { ok: true, op: { kind: "ADD_ASSIGNMENT", jobRef: input.jobRef, resourceId: input.resourceId, resourceName: "", role: null } };
    }
    case "MOVE_ASSIGNMENT": {
      if (!isRef(input.fromRef) || !isRef(input.toRef) || !isId(input.resourceId)) return { ok: false, error: "Pick who / what to move and where to." };
      if (input.fromRef === input.toRef) return { ok: false, error: "That's the job it's already on." };
      return { ok: true, op: { kind: "MOVE_ASSIGNMENT", resourceId: input.resourceId, resourceName: "", fromRef: input.fromRef, toRef: input.toRef } };
    }
    case "REMOVE_ASSIGNMENT": {
      if (!isRef(input.jobRef) || !isId(input.resourceId)) return { ok: false, error: "Pick who / what to take off." };
      return { ok: true, op: { kind: "REMOVE_ASSIGNMENT", resourceId: input.resourceId, resourceName: "", jobRef: input.jobRef } };
    }
    case "ADD_JOB": {
      if (!isId(input.projectId)) return { ok: false, error: "Pick the project." };
      const shift = input.shift === "NIGHT" ? "NIGHT" : input.shift == null || input.shift === "DAY" ? "DAY" : null;
      if (!shift) return { ok: false, error: "Shift must be day or night." };
      const t = times(input);
      if (!t.ok) return t;
      const brief = cleanText(input.dayBrief, "Day brief", BRIEF_MAX, { multiline: true });
      if (!brief.ok) return brief;
      const note = cleanText(input.dateCheckNote, "Reason", DATE_NOTE_MAX);
      if (!note.ok) return note;
      return { ok: true, op: { kind: "ADD_JOB", projectId: input.projectId, title: "", shift, startTime: t.start, endTime: t.end, dayBrief: brief.value, dateCheckNote: note.value } };
    }
    case "CANCEL_JOB": {
      if (!isRef(input.jobRef)) return { ok: false, error: "Pick the job." };
      const r = cleanText(input.reason, "The reason", REASON_MAX, { min: REASON_MIN });
      if (!r.ok) return { ok: false, error: r.error.startsWith("The reason is") ? "Say why the job is being cancelled." : r.error };
      return { ok: true, op: { kind: "CANCEL_JOB", jobRef: input.jobRef, reason: r.value! } };
    }
    case "SET_TIMES": {
      if (!isRef(input.jobRef)) return { ok: false, error: "Pick the job." };
      const t = times(input);
      if (!t.ok) return t;
      return { ok: true, op: { kind: "SET_TIMES", jobRef: input.jobRef, startTime: t.start, endTime: t.end } };
    }
    case "SET_BRIEF": {
      if (!isRef(input.jobRef)) return { ok: false, error: "Pick the job." };
      const b = cleanText(input.dayBrief, "Day brief", BRIEF_MAX, { multiline: true });
      if (!b.ok) return b;
      return { ok: true, op: { kind: "SET_BRIEF", jobRef: input.jobRef, dayBrief: b.value } };
    }
  }
}
function times(input: Record<string, unknown>): { ok: true; start: string | null; end: string | null } | { ok: false; error: string } {
  const p = timeTextProblem({ startTime: input.startTime ?? null, endTime: input.endTime ?? null });
  if (p) return { ok: false, error: p };
  const s = cleanText(input.startTime, "Start time", 16);
  if (!s.ok) return s;
  const e = cleanText(input.endTime, "Finish time", 16);
  if (!e.ok) return e;
  return { ok: true, start: s.value, end: e.value };
}

// ---------- the live board, and the draft laid over it ----------
export type LiveCrew = { assignmentId: string; resourceId: string; name: string; type: string; category: string | null; role: string | null };
export type LiveJob = {
  id: string; projectId: string | null; title: string; shift: string; startTime: string | null; endTime: string | null;
  dayBrief: string | null; notRunning: boolean; status: string; crew: LiveCrew[];
};
export type LiveDay = { date: string; jobs: LiveJob[] };

export type DraftCrew = {
  resourceId: string; name: string; type: string; category: string | null; role: string | null;
  live: boolean; // on this job on the live board
  change: null | "added" | "moved"; from?: string; seq?: number;
};
export type DraftGone = { resourceId: string; name: string; change: "removed" | "moved"; to?: string; seq: number };
export type DraftJob = {
  ref: string; liveId: string | null; projectId: string | null; title: string; shift: string;
  startTime: string | null; endTime: string | null; dayBrief: string | null; notRunning: boolean;
  before: { startTime: string | null; endTime: string | null; dayBrief: string | null };
  added: boolean; addedSeq?: number; cancelled: boolean; cancelReason?: string; cancelSeq?: number;
  timesSeq?: number; briefSeq?: number;
  crew: DraftCrew[]; gone: DraftGone[];
};
export type Problem = { seq: number; text: string };

const jobLabel = (j: { title: string; shift: string }) => (j.shift === "NIGHT" ? `${j.title} (night)` : j.title);

export function overlayFrom(live: LiveDay): DraftJob[] {
  return live.jobs.map((j) => ({
    ref: j.id, liveId: j.id, projectId: j.projectId, title: j.title, shift: j.shift,
    startTime: j.startTime, endTime: j.endTime, dayBrief: j.dayBrief, notRunning: j.notRunning,
    before: { startTime: j.startTime, endTime: j.endTime, dayBrief: j.dayBrief },
    added: false, cancelled: false,
    crew: j.crew.map((c) => ({ resourceId: c.resourceId, name: c.name, type: c.type, category: c.category, role: c.role, live: true, change: null })),
    gone: [],
  }));
}

// One change laid on the draft board (mutates `jobs`). A string = why it doesn't fit (nothing changed).
export type ResourceInfo = { name: string; type: string; category: string | null; role: string | null };
export function applyOp(jobs: DraftJob[], op: DraftOp, info: (resourceId: string) => ResourceInfo | null): string | null {
  const p = op.payload;
  const find = (ref: string) => jobs.find((j) => j.ref === ref) ?? null;
  const openJob = (ref: string, what = "That job"): { error: string } | { job: DraftJob } => {
    const j = find(ref);
    if (!j) return { error: `${what} isn't on the board for this day any more.` };
    if (j.cancelled) return { error: `${jobLabel(j)} is cancelled in this draft.` };
    return { job: j };
  };
  switch (p.kind) {
    case "ADD_ASSIGNMENT": {
      const t = openJob(p.jobRef);
      if ("error" in t) return t.error;
      if (t.job.crew.some((c) => c.resourceId === p.resourceId)) return `${p.resourceName} is already on ${jobLabel(t.job)}.`;
      const r = info(p.resourceId) ?? { name: p.resourceName, type: "PERSONNEL", category: null, role: p.role };
      const wasLive = t.job.gone.some((g) => g.resourceId === p.resourceId) && !!t.job.liveId;
      t.job.gone = t.job.gone.filter((g) => g.resourceId !== p.resourceId);
      t.job.crew.push({ resourceId: p.resourceId, name: r.name, type: r.type, category: r.category, role: p.role ?? r.role, live: wasLive, change: wasLive ? null : "added", seq: op.seq });
      return null;
    }
    case "MOVE_ASSIGNMENT": {
      const from = find(p.fromRef);
      if (!from) return "The job it was on isn't on the board for this day any more.";
      const tile = from.crew.find((c) => c.resourceId === p.resourceId);
      if (!tile) return `${p.resourceName} isn't on ${jobLabel(from)} in this draft.`;
      const t = openJob(p.toRef, "The job to move to");
      if ("error" in t) return t.error;
      if (t.job.crew.some((c) => c.resourceId === p.resourceId)) return `${p.resourceName} is already on ${jobLabel(t.job)}.`;
      from.crew = from.crew.filter((c) => c !== tile);
      if (tile.live) from.gone.push({ resourceId: p.resourceId, name: tile.name, change: "moved", to: jobLabel(t.job), seq: op.seq });
      const back = t.job.gone.find((g) => g.resourceId === p.resourceId);
      t.job.gone = t.job.gone.filter((g) => g !== back);
      t.job.crew.push({ ...tile, live: !!back, change: back ? null : "moved", from: jobLabel(from), seq: op.seq });
      return null;
    }
    case "REMOVE_ASSIGNMENT": {
      const j = find(p.jobRef);
      if (!j) return "That job isn't on the board for this day any more.";
      const tile = j.crew.find((c) => c.resourceId === p.resourceId);
      if (!tile) return `${p.resourceName} isn't on ${jobLabel(j)} in this draft.`;
      j.crew = j.crew.filter((c) => c !== tile);
      if (tile.live) j.gone.push({ resourceId: p.resourceId, name: tile.name, change: "removed", seq: op.seq });
      return null;
    }
    case "ADD_JOB": {
      const slot = jobs.find((j) => !j.cancelled && j.projectId === p.projectId && j.shift === p.shift);
      if (slot) return `${p.title} already has a ${p.shift === "NIGHT" ? "night" : "day"} job on this day.`;
      jobs.push({
        ref: draftRef(op.seq), liveId: null, projectId: p.projectId, title: p.title, shift: p.shift,
        startTime: p.startTime, endTime: p.endTime, dayBrief: p.dayBrief, notRunning: false,
        before: { startTime: null, endTime: null, dayBrief: null },
        added: true, addedSeq: op.seq, cancelled: false, crew: [], gone: [],
      });
      return null;
    }
    case "CANCEL_JOB": {
      const t = openJob(p.jobRef);
      if ("error" in t) return t.error;
      if (t.job.added) return `${jobLabel(t.job)} was added in this draft - take that change back instead of cancelling it.`;
      t.job.cancelled = true;
      t.job.cancelReason = p.reason;
      t.job.cancelSeq = op.seq;
      return null;
    }
    case "SET_TIMES": {
      const t = openJob(p.jobRef);
      if ("error" in t) return t.error;
      t.job.startTime = p.startTime;
      t.job.endTime = p.endTime;
      t.job.timesSeq = op.seq;
      return null;
    }
    case "SET_BRIEF": {
      const t = openJob(p.jobRef);
      if ("error" in t) return t.error;
      t.job.dayBrief = p.dayBrief;
      t.job.briefSeq = op.seq;
      return null;
    }
  }
}

// The whole draft over the live board, in order. A change that no longer fits (an earlier one was taken back, say) is a
// problem - shown to the coordinator and the owner, and it stops a confirm.
export function buildOverlay(live: LiveDay, ops: DraftOp[], info: (resourceId: string) => ResourceInfo | null = () => null): { jobs: DraftJob[]; problems: Problem[] } {
  const jobs = overlayFrom(live);
  const problems: Problem[] = [];
  for (const op of [...ops].sort((a, b) => a.seq - b.seq)) {
    const why = applyOp(jobs, op, info);
    if (why) problems.push({ seq: op.seq, text: why });
  }
  return { jobs, problems };
}

// What the live board holds now that a change was drafted against (BasedOn), for a new change. jobs = the draft board
// before the change (refs), live = the live board now.
export function basedOnFor(p: OpPayload, live: LiveDay, jobs: DraftJob[]): BasedOn {
  const liveJob = (ref: string) => live.jobs.find((j) => j.id === ref) ?? null;
  switch (p.kind) {
    case "ADD_ASSIGNMENT": {
      const j = liveJob(p.jobRef);
      return j ? { onJob: j.crew.some((c) => c.resourceId === p.resourceId) } : { draft: true };
    }
    case "MOVE_ASSIGNMENT":
    case "REMOVE_ASSIGNMENT": {
      const ref = p.kind === "MOVE_ASSIGNMENT" ? p.fromRef : p.jobRef;
      const tile = jobs.find((j) => j.ref === ref)?.crew.find((c) => c.resourceId === p.resourceId);
      const a = tile?.live ? liveJob(ref)?.crew.find((c) => c.resourceId === p.resourceId) : null;
      return { assignmentId: a?.assignmentId ?? null };
    }
    case "ADD_JOB": {
      const j = live.jobs.find((x) => x.projectId === p.projectId && x.shift === p.shift);
      return { slotJobId: j?.id ?? null };
    }
    case "CANCEL_JOB":
      return liveJob(p.jobRef) ? { live: true } : { draft: true };
    case "SET_TIMES": {
      const j = liveJob(p.jobRef);
      return j ? { startTime: j.startTime, endTime: j.endTime } : { draft: true };
    }
    case "SET_BRIEF": {
      const j = liveJob(p.jobRef);
      return j ? { dayBrief: j.dayBrief } : { draft: true };
    }
  }
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").trim() === (b ?? "").trim();

// The confirm's clash check: each change against the live board as it is now. Any clash -> nothing is applied and the
// owner sees why. live = the live board now; `slotTaken` = project|shift slots that have a live (not cancelled) job of
// any status on the day - a completed job is off the board but still holds its slot.
// applied = this draft's changes already on the live board (a confirm that stopped part way, BD-001): a difference
// one of them explains (same person, or the same job's times / brief) is not a clash.
export function findClashes(live: LiveDay, ops: DraftOp[], slotTaken: (projectId: string, shift: string) => boolean = () => false, applied: DraftOp[] = []): Problem[] {
  const out: Problem[] = [];
  const touchedPeople = new Set(applied.flatMap((o) => ("resourceId" in o.payload ? [o.payload.resourceId] : [])));
  const touched = (kind: "SET_TIMES" | "SET_BRIEF", ref: string) => applied.some((o) => o.payload.kind === kind && o.payload.jobRef === ref);
  const liveJob = (ref: string) => live.jobs.find((j) => j.id === ref) ?? null;
  const gone = (ref: string) => draftSeqOf(ref) == null && !liveJob(ref);
  for (const op of [...ops].sort((a, b) => a.seq - b.seq)) {
    const p = op.payload, b = op.basedOn as Record<string, unknown>;
    const say = (text: string) => out.push({ seq: op.seq, text });
    switch (p.kind) {
      case "ADD_ASSIGNMENT": {
        if (gone(p.jobRef)) { say(`The job ${p.resourceName} was to go on is no longer on the live board.`); break; }
        const j = liveJob(p.jobRef);
        if (j && "onJob" in b && !touchedPeople.has(p.resourceId) && j.crew.some((c) => c.resourceId === p.resourceId) !== b.onJob)
          say(b.onJob ? `${p.resourceName} was taken off ${jobLabel(j)} on the live board since this was drafted.` : `${p.resourceName} has since been put on ${jobLabel(j)} on the live board.`);
        break;
      }
      case "MOVE_ASSIGNMENT":
      case "REMOVE_ASSIGNMENT": {
        const ref = p.kind === "MOVE_ASSIGNMENT" ? p.fromRef : p.jobRef;
        if (gone(ref)) { say(`The job ${p.resourceName} was on is no longer on the live board.`); break; }
        if (p.kind === "MOVE_ASSIGNMENT" && gone(p.toRef)) { say(`The job ${p.resourceName} was to move to is no longer on the live board.`); break; }
        const id = "assignmentId" in b ? (b.assignmentId as string | null) : null;
        if (id && !touchedPeople.has(p.resourceId)) {
          const j = liveJob(ref);
          if (!j?.crew.some((c) => c.assignmentId === id)) say(`${p.resourceName} is no longer on ${j ? jobLabel(j) : "that job"} on the live board - someone moved or took them off since.`);
        }
        break;
      }
      case "ADD_JOB": {
        const taken = live.jobs.find((j) => j.projectId === p.projectId && j.shift === p.shift);
        if (taken || slotTaken(p.projectId, p.shift)) say(`${p.title} now has a ${p.shift === "NIGHT" ? "night" : "day"} job on the live board for this day.`);
        break;
      }
      case "CANCEL_JOB": {
        if (gone(p.jobRef)) say("The job to cancel is no longer on the live board (cancelled or completed already).");
        break;
      }
      case "SET_TIMES": {
        if (gone(p.jobRef)) { say("The job is no longer on the live board."); break; }
        const j = liveJob(p.jobRef);
        if (j && "startTime" in b && !touched("SET_TIMES", p.jobRef) && (!same(j.startTime, b.startTime as string | null) || !same(j.endTime, b.endTime as string | null)))
          say(`${jobLabel(j)}'s times were changed on the live board since this was drafted (now ${j.startTime ?? "-"} to ${j.endTime ?? "-"}).`);
        break;
      }
      case "SET_BRIEF": {
        if (gone(p.jobRef)) { say("The job is no longer on the live board."); break; }
        const j = liveJob(p.jobRef);
        if (j && "dayBrief" in b && !touched("SET_BRIEF", p.jobRef) && !same(j.dayBrief, b.dayBrief as string | null)) say(`${jobLabel(j)}'s day brief was changed on the live board since this was drafted.`);
        break;
      }
    }
  }
  return out;
}

// Each change in plain words, before -> after (the owner's review, the coordinator's list). Titles come from the draft
// board (jobs) or the op itself.
export type ChangeLine = { seq: number; kind: OpKind; what: string; before: string; after: string };
export function describe(op: DraftOp, jobs: DraftJob[], live: LiveDay): ChangeLine {
  const p = op.payload;
  const title = (ref: string) => {
    const j = jobs.find((x) => x.ref === ref) ?? null;
    const l = live.jobs.find((x) => x.id === ref) ?? null;
    return j ? jobLabel(j) : l ? jobLabel(l) : "a job no longer on the board";
  };
  const t = (s: string | null, e: string | null) => (s || e ? `${s ?? "?"} - ${e ?? "?"}` : "no times");
  const line = (what: string, before: string, after: string): ChangeLine => ({ seq: op.seq, kind: p.kind, what, before, after });
  switch (p.kind) {
    case "ADD_ASSIGNMENT": return line(`Put ${p.resourceName} on ${title(p.jobRef)}`, `Not on ${title(p.jobRef)}`, `On ${title(p.jobRef)}`);
    case "MOVE_ASSIGNMENT": return line(`Move ${p.resourceName}`, `On ${title(p.fromRef)}`, `On ${title(p.toRef)}`);
    case "REMOVE_ASSIGNMENT": return line(`Take ${p.resourceName} off ${title(p.jobRef)}`, `On ${title(p.jobRef)}`, "Off the job");
    case "ADD_JOB": return line(`Add a ${p.shift === "NIGHT" ? "night" : "day"} job for ${p.title}`, "No job",
      `${jobLabel(p)}, ${t(p.startTime, p.endTime)}${p.dateCheckNote ? `. Date check: ${p.dateCheckNote}` : ""}`); // BD-005: the owner sees the reason
    case "CANCEL_JOB": return line(`Cancel ${title(p.jobRef)}`, "On the board", `Cancelled: ${p.reason}`);
    case "SET_TIMES": {
      const b = op.basedOn as { startTime?: string | null; endTime?: string | null };
      return line(`Times for ${title(p.jobRef)}`, "startTime" in b ? t(b.startTime ?? null, b.endTime ?? null) : "as drafted", t(p.startTime, p.endTime));
    }
    case "SET_BRIEF": {
      const b = op.basedOn as { dayBrief?: string | null };
      const short = (s: string | null | undefined) => (s ? (s.length > 80 ? `${s.slice(0, 80)}...` : s) : "no brief");
      return line(`Day brief for ${title(p.jobRef)}`, "dayBrief" in b ? short(b.dayBrief) : "as drafted", short(p.dayBrief));
    }
  }
}

// A change with its draft-job refs (draft:<seq>) swapped for the real job a confirm made from that ADD_JOB (BD-001:
// a confirm that stopped part way carries on against the live board).
export function remapRefs(op: DraftOp, realId: (seq: number) => string | null | undefined): DraftOp {
  const fix = (ref: string) => { const s = draftSeqOf(ref); return s == null ? ref : realId(s) ?? ref; };
  const p = { ...op.payload } as Record<string, unknown>;
  for (const k of ["jobRef", "fromRef", "toRef"]) if (typeof p[k] === "string") p[k] = fix(p[k] as string);
  return { ...op, payload: p as OpPayload };
}

// Ops that point at a job this draft added (draft:<seq>) - taken back with it.
export function dependents(ops: DraftOp[], seq: number): number[] {
  const ref = draftRef(seq);
  return ops.filter((o) => {
    const p = o.payload as Record<string, unknown>;
    return o.seq !== seq && [p.jobRef, p.fromRef, p.toRef].includes(ref);
  }).map((o) => o.seq);
}

// ---------- alerts (amount-free) ----------
const first = (name: string) => (name || "").trim().split(/\s+/)[0] || "The coordinator";
export const DAY_LABEL = (iso: string) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`)).replace(",", "");
export const changesWord = (n: number) => `${n} change${n === 1 ? "" : "s"}`;
export const readyAlert = (by: string, date: string, n: number, today?: string) => ({
  title: `${first(by)}'s draft for ${DAY_LABEL(date)} - ${changesWord(n)}`,
  body: `${draftHeading(date, today)}. Not live yet - open it to confirm, send back or discard.`,
});
export const sentBackAlert = (owner: string, date: string, note: string) => ({
  title: `${first(owner)} sent back your draft for ${DAY_LABEL(date)}`,
  body: note.length > 140 ? `${note.slice(0, 140)}...` : note,
});
export const decidedAlert = (owner: string, date: string, how: "CONFIRMED" | "DISCARDED") => ({
  title: how === "CONFIRMED" ? `${first(owner)} confirmed your draft for ${DAY_LABEL(date)}` : `${first(owner)} discarded your draft for ${DAY_LABEL(date)}`,
  body: how === "CONFIRMED" ? "It's on the live board now." : "Nothing from it went on the board.",
});
// BD-001: how much of a draft is on the live board ("3 of 7 changes are on the live board").
export const partWord = (applied: number, total: number) => `${applied} of ${changesWord(total)} ${applied === 1 ? "is" : "are"} on the live board`;
export const partialAlert = (owner: string, date: string, applied: number, total: number) => ({
  title: `${first(owner)} stopped your draft for ${DAY_LABEL(date)} part way`,
  body: `${partWord(applied, total)} - the rest was not applied.`,
});
export const shouldRealert = (alertedAt: Date | null, now: Date) => !alertedAt || now.getTime() - alertedAt.getTime() >= REALERT_MS;
// The name a confirmed change is recorded under in the board history: the owner, on the coordinator's draft.
export const actorName = (owner: string, by: string) => `${owner} (${first(by)}'s draft)`;
export { first as firstName };

// ---------- which day (3 Dec 2026, Ilies: "Yes, build it") ----------
// Alex drafted Friday's changes on Thursday's board - the page opened on today - and they were confirmed onto Thursday.
// The page now opens on the next working day, says the day in large type, and asks before a draft for today.
const WEEKDAY = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay(); // 0 Sun .. 6 Sat
// The next working day after a Sydney day: Mon-Thu -> the next day; Fri, Sat, Sun -> Monday.
export const nextWorkingDay = (today: string) => addDays(today, ({ 5: 3, 6: 2 } as Record<number, number>)[WEEKDAY(today)] ?? 1);
export const DRAFT_PICK_STATUSES = ["OPEN", "READY", "SENT_BACK", "STOPPED"] as const;
// The day /board-draft opens on (no ?date=): an open draft for a later day (the earliest), else the next working day.
export function defaultDraftDay(today: string, drafts: { date: string; status: string }[]): string {
  const later = drafts.filter((d) => d.date > today && (DRAFT_PICK_STATUSES as readonly string[]).includes(d.status)).map((d) => d.date).sort();
  return later[0] ?? nextWorkingDay(today);
}
// "FRIDAY 4 DECEMBER"
export const dayWords = (iso: string) => {
  const p = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).formatToParts(new Date(`${iso}T12:00:00Z`));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("weekday")} ${g("day")} ${g("month")}`.toUpperCase();
};
export const dayTag = (iso: string, today: string) => (iso === today ? "Today" : iso === addDays(today, 1) ? "Tomorrow" : null);
// "Draft for FRIDAY 4 DECEMBER (Tomorrow)" - the page heading, the owner's confirm panel, the card and the ready push.
export const draftHeading = (iso: string, today?: string) => {
  const tag = today ? dayTag(iso, today) : null;
  return `Draft for ${dayWords(iso)}${tag ? ` (${tag})` : ""}`;
};
// A draft for today (or an earlier day) needs the owner's "confirm anyway" - on the server too (409 DRAFT_IS_TODAY).
export const needsTodayAck = (date: string, today: string) => date <= today;
export const DAY_UNDER_WAY_MINUTES = 5 * 60; // a day is "already under way" from 5am Sydney
export const sydneyNow = (d = new Date()) => sydney(d);
// Alex's first change of a session on a draft for today or an earlier day.
export const didYouMeanText = (date: string, today: string) => {
  const next = nextWorkingDay(today);
  return date === today
    ? `This draft is for TODAY (${DAY_LABEL(date)}) – did you mean ${DAY_LABEL(next)}?`
    : `This draft is for ${DAY_LABEL(date)}, which has gone – did you mean ${DAY_LABEL(next)}?`;
};
// The owner's Confirm on a draft for today / an earlier day.
export const confirmTodayText = (date: string, today: string, nowMinutes: number) =>
  date < today
    ? `This draft changes ${DAY_LABEL(date)}'s board, which has gone – confirm anyway?`
    : `This draft changes TODAY's board (${DAY_LABEL(date)})${nowMinutes >= DAY_UNDER_WAY_MINUTES ? ", which is already under way" : ""} – confirm anyway?`;
export const DRAFT_IS_TODAY = "DRAFT_IS_TODAY";
