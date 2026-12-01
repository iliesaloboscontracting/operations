// "New jobs to set up" (Ilies approved 1 Dec 2026: "the calender should also be in sync with the projects folder" ->
// the SharePoint folder "Hand over (Operations ready)", sent by a laptop daily task; runbook docs/handover/HANDOVER-SYNC.md).
// The plain rules - no server imports, so the store, the routes, the card and `npm test` (rules.test.ts) agree.
//
// - The laptop (scripts/laptop/handover-scan.ps1) lists the folder's sub-folders - one per won job - with their file
//   NAMES only (never a file's contents) and copies one JSON file into the server's inbox over the existing ssh key.
//   No new secret, no new public address, no new outbound connection.
// - Everything in that file is untrusted text: checked strictly here (shape, sizes, characters, counts), any dollar
//   amount taken out, and only ever shown as data.
// - Each sub-folder becomes one HandoverFolder row: NEW until a Manager / Admin decides - "Set up project" (the normal
//   project form, prefilled; nothing is created automatically), "Already set up" (link an existing project) or "Not a
//   job" (with a reason). A folder that leaves SharePoint is never deleted, it just stops being seen.
// - Match hints are plain code: a project whose quote or job number is in the folder's names, or whose name shares a
//   place word with the folder. A hint is never acted on by itself.
import { nameWithoutAmounts } from "../dailyLog/money";
import { assertNoMoney } from "../moneyGuard";
import { UNSAFE_NAME } from "../unsafeText";

export const SCAN_FORMAT = "handover-scan.v1";
export const INBOX_FILE = "handover-latest.json";
// HO-001 (Ilies approved 1 Dec 2026): outside /srv/operations (which the app user may own), root-owned, mode 750, group
// operations - the app can read the scan but never write, rename or delete in it.
export const DEFAULT_INBOX_DIR = "/srv/handover-inbox";
export const MAX_SCAN_BYTES = 512 * 1024;
export const MAX_FOLDERS = 500;
export const MAX_FILES_KEPT = 100; // names kept per folder (fileCount says how many there were)
export const MAX_FILE_COUNT = 100_000;
export const FOLDER_NAME_MAX = 120;
export const FILE_NAME_MAX = 200;
export const MAX_QUOTE_NOS = 10;
export const STALE_SCAN_HOURS = 72; // "is the laptop task running?" after this

// Kill switch: HANDOVER_SYNC=off - the inbox isn't read, the card isn't shown, decisions answer 503.
export const handoverOn = (env: Record<string, string | undefined> = process.env) => (env.HANDOVER_SYNC ?? "").trim().toLowerCase() !== "off";
export const OFF_MESSAGE = "The hand-over folder sync is switched off right now.";
export const inboxDir = (env: Record<string, string | undefined> = process.env) => (env.HANDOVER_INBOX_DIR ?? "").trim() || DEFAULT_INBOX_DIR;

// Who decides: Managers and Admins - never the Building Agent login (Operations AI, a MANAGER login known by its email -
// HO-002, Ilies approved 1 Dec 2026); it reads the card like the coordinator. The coordinator reads the card only.
export const mayDecide = (u: { role: string | null | undefined; email?: string | null }, agentEmail: string) =>
  (u.role === "ADMIN" || u.role === "MANAGER") && (u.email ?? "").trim().toLowerCase() !== agentEmail.trim().toLowerCase();
export const AGENT_REFUSED = "The Building Agent login can read this list but not decide - a Manager or Admin does.";
export const mayReadHandover = (role: string | null | undefined) => role === "ADMIN" || role === "MANAGER" || role === "COORDINATOR";

// HO-003 (Ilies approved 1 Dec 2026): any control, C1, format (zero-width, bidi, U+2060-2064, soft hyphen, tag
// characters), private-use or unassigned code point refuses the name before it is tidied (lib/unsafeText.ts).
const CONTROL = UNSAFE_NAME;
// A folder name: letters (any language), digits, spaces and . , _ - – ( ) & ' # + only - what Windows / SharePoint
// folder names in this folder look like. No slashes, no leading dot, nothing else.
const FOLDER_CHARS = /^[\p{L}\p{M}\p{N} .,_'()&#+\-–]+$/u;
const DOLLAR = /[$＄﹩]/g;

const tidy = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();
const noMoney = (s: string) => {
  const t = nameWithoutAmounts(s).replace(DOLLAR, "").replace(/\s+/g, " ").trim();
  return assertNoMoney(t) ? t : t.replace(/\d/g, "");
};

export function cleanFolderName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (CONTROL.test(v)) return null;
  const t = noMoney(tidy(v));
  if (!t || t.length > FOLDER_NAME_MAX || t.startsWith(".") || !FOLDER_CHARS.test(t)) return null;
  return t;
}

// A file name, or a path inside the job's folder ("Photos/IMG_1.jpg"): no control characters, no "..", no drive or
// leading slash, at most 200 characters. Anything else is dropped (counted, not kept).
export function cleanFileName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  if (CONTROL.test(v)) return null;
  const t = noMoney(tidy(v.replace(/\\/g, "/")));
  if (!t || t.length > FILE_NAME_MAX) return null;
  if (t.startsWith("/") || /^[A-Za-z]:/.test(t) || t.split("/").some((seg) => seg === ".." || seg === "." || seg === "")) return null;
  if (/[<>:"|?*]/.test(t)) return null;
  return t;
}

// Quote numbers in names: "26_408", "Quote (25_083)", "26_408_01" -> 26_408. Two digits (the year, 2x), "_", three
// digits, not part of a longer number ("261411_100" is a drawing number, "28_09_26" a date).
const QUOTE_RE = /(?<![\d_])(2\d_\d{3})(?!\d)/g;
export function quoteNosIn(names: readonly string[]): string[] {
  const out = new Set<string>();
  for (const n of names) for (const m of n.matchAll(QUOTE_RE)) out.add(m[1]);
  return [...out].sort().slice(0, MAX_QUOTE_NOS);
}

// "Castle Hill - 18.11" -> "Castle Hill"; "15.11 - WW Calwell - ACT" -> "WW Calwell - ACT"; "prestons 09.10" -> "prestons".
const DATE_TOKEN = /(?<![\d.])\d{1,2}\.\d{1,2}(?:\.\d{2,4})?(?![\d.])/g;
export function workingName(folder: string): string {
  const t = folder
    .replace(DATE_TOKEN, " ")
    .replace(/\s*[-–]\s*(?:[-–]\s*)+/g, " - ")
    .replace(/^[\s\-–,]+|[\s\-–,]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return t || folder;
}

// The date in the folder's name ("13.10" -> 13 Oct), as words only - never put into a project by itself.
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function dateHint(folder: string): string | null {
  const m = /(?<![\d.])(\d{1,2})\.(\d{1,2})(?![\d])/.exec(folder);
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  if (d < 1 || d > 31 || mo < 1 || mo > 12) return null;
  return `${d} ${MONTHS[mo - 1]}`;
}

export interface ScanFolder {
  name: string;
  lastWriteTime: Date | null;
  files: string[];
  fileCount: number;
  quoteNos: string[];
}
export type ScanResult =
  // droppedNames: file names left out (unsafe characters, a path, too long - HO-003); folderTotal / truncated: how many
  // sub-folders the laptop saw when it had to stop at MAX_FOLDERS (HO-007).
  | { ok: true; generatedAt: Date; folders: ScanFolder[]; refused: number; droppedNames: number; folderTotal: number; truncated: boolean }
  | { ok: false; code: string };

const isoDate = (v: unknown): Date | null => {
  if (typeof v !== "string" || v.length > 40 || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

// The laptop's scan file -> the folders to take in. A wrong shape refuses the whole file (with a code for the log -
// never the file's text); one bad folder is left out and counted.
export function parseScan(text: string, now: Date): ScanResult {
  if (text.length > MAX_SCAN_BYTES) return { ok: false, code: "TOO_BIG" };
  let raw: unknown;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { return { ok: false, code: "NOT_JSON" }; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, code: "NOT_OBJECT" };
  const o = raw as Record<string, unknown>;
  if (o.format !== SCAN_FORMAT) return { ok: false, code: "WRONG_FORMAT" };
  const generatedAt = isoDate(o.generatedAt);
  if (!generatedAt) return { ok: false, code: "NO_TIME" };
  if (generatedAt.getTime() > now.getTime() + 3600_000) return { ok: false, code: "FUTURE_TIME" };
  if (!Array.isArray(o.folders)) return { ok: false, code: "NO_FOLDERS" };
  if (o.folders.length > MAX_FOLDERS) return { ok: false, code: "TOO_MANY_FOLDERS" };
  const seen = new Set<string>();
  const folders: ScanFolder[] = [];
  let refused = 0, droppedNames = 0;
  for (const f of o.folders) {
    if (!f || typeof f !== "object" || Array.isArray(f)) { refused++; continue; }
    const r = f as Record<string, unknown>;
    const name = cleanFolderName(r.name);
    if (!name || seen.has(name.toLowerCase())) { refused++; continue; }
    if (r.files !== undefined && !Array.isArray(r.files)) { refused++; continue; }
    const rawFiles = (r.files as unknown[] | undefined) ?? [];
    if (rawFiles.length > MAX_FILES_KEPT * 10) { refused++; continue; }
    const files: string[] = [];
    for (const x of rawFiles) {
      const c = cleanFileName(x);
      if (!c) { droppedNames++; continue; }
      if (files.length < MAX_FILES_KEPT && !files.includes(c)) files.push(c);
    }
    const fc = r.fileCount;
    const fileCount = typeof fc === "number" && Number.isInteger(fc) && fc >= 0 && fc <= MAX_FILE_COUNT ? Math.max(fc, files.length) : rawFiles.length;
    seen.add(name.toLowerCase());
    folders.push({ name, lastWriteTime: isoDate(r.lastWriteTime), files, fileCount, quoteNos: quoteNosIn([name, ...files]) });
  }
  // HO-007: optional - the laptop's own count of sub-folders, and whether it cut the list at MAX_FOLDERS.
  const ft = o.folderTotal;
  const folderTotal = typeof ft === "number" && Number.isInteger(ft) && ft >= o.folders.length && ft <= 100_000 ? ft : o.folders.length;
  const truncated = o.truncated === true || folderTotal > o.folders.length;
  return { ok: true, generatedAt, folders, refused, droppedNames, folderTotal, truncated };
}

// ---------- match hints ----------

export interface HintProject { id: string; name: string; jobNo: string | null; quoteNo: string | null; status: string }
export interface Hint { projectId: string; name: string; status: string; why: string }
const NOT_PLACE = new Set(["night", "stage", "demolition", "strip", "stripout", "lobos", "quote", "works", "level", "site", "building", "house", "school", "street", "road"]);
const words = (s: string) => (s.toLowerCase().match(/\p{L}{5,}/gu) ?? []).filter((w) => !NOT_PLACE.has(w));

export function matchHints(folder: { name: string; quoteNos: string[] }, projects: readonly HintProject[]): Hint[] {
  const out: Hint[] = [];
  const nos = new Set(folder.quoteNos.map((q) => q.toLowerCase()));
  for (const p of projects) {
    const q = (p.quoteNo ?? "").trim().toLowerCase(), j = (p.jobNo ?? "").trim().toLowerCase();
    const hit = (q && nos.has(q) && `quote ${p.quoteNo!.trim()}`) || (j && nos.has(j) && `job no ${p.jobNo!.trim()}`);
    if (hit) out.push({ projectId: p.id, name: p.name, status: p.status, why: `same ${hit}` });
  }
  if (out.length === 0) {
    const mine = new Set(words(workingName(folder.name)));
    for (const p of projects) {
      const shared = words(p.name).find((w) => mine.has(w));
      if (shared) out.push({ projectId: p.id, name: p.name, status: p.status, why: `name has "${shared}"` });
      if (out.length >= 3) break;
    }
  }
  return out.slice(0, 3);
}

// ---------- decisions ----------

export const ACTIONS = ["SET_UP", "LINK", "DISMISS", "REOPEN"] as const;
export type Action = (typeof ACTIONS)[number];
export const REASON_MIN = 2;
export const REASON_MAX = 300;
export const DISMISS_REASONS = ["Not a job - a folder for something else", "Already on the board under another name", "Job fell through / not going ahead", "Duplicate folder"] as const;

// What a decision needs, and the status it moves from / to. Errors are plain words for a 400 / 409.
export function checkDecision(body: Record<string, unknown>):
  | { ok: true; action: Action; projectId: string | null; reason: string | null; from: string[]; to: "LINKED" | "DISMISSED" | "NEW" }
  | { ok: false; error: string } {
  const action = body.action;
  if (typeof action !== "string" || !(ACTIONS as readonly string[]).includes(action)) return { ok: false, error: "Pick what to do with this folder." };
  const a = action as Action;
  if (a === "SET_UP" || a === "LINK") {
    const id = body.projectId;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return { ok: false, error: "Pick the project." };
    return { ok: true, action: a, projectId: id, reason: null, from: ["NEW"], to: "LINKED" };
  }
  if (a === "DISMISS") {
    const r = typeof body.reason === "string" ? body.reason.replace(/\s+/g, " ").trim() : "";
    if (r.length < REASON_MIN) return { ok: false, error: "Say why it isn't a job." };
    if (r.length > REASON_MAX) return { ok: false, error: `Keep the reason under ${REASON_MAX} characters.` };
    if (CONTROL.test(r) || DOLLAR.test(r) || !assertNoMoney(r)) return { ok: false, error: "Leave amounts out of the reason." };
    return { ok: true, action: a, projectId: null, reason: r, from: ["NEW"], to: "DISMISSED" };
  }
  return { ok: true, action: a, projectId: null, reason: null, from: ["LINKED", "DISMISSED"], to: "NEW" };
}

export const CHANGED = "This folder was just decided by someone else - the list has been reloaded.";

// ---------- what the card gets ----------

export interface HandoverFolderDTO {
  id: string;
  folderName: string;
  workingName: string;
  dateHint: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  gone: boolean; // not in the latest scan any more
  files: string[];
  fileCount: number;
  quoteNos: string[];
  status: "NEW" | "LINKED" | "DISMISSED";
  projectId: string | null;
  projectName: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  dismissReason: string | null;
  hints: Hint[];
}
export interface HandoverScanDTO {
  at: string; generatedAt: string | null; folders: number; accepted: number; refused: number; ok: boolean; note: string | null; stale: boolean;
  droppedNames: number; folderTotal: number | null; truncated: boolean;
}

export const scanIsStale = (generatedAt: Date | null, now: Date) => !generatedAt || now.getTime() - generatedAt.getTime() > STALE_SCAN_HOURS * 3600_000;
