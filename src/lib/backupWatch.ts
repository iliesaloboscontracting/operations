// Backup failure alert (30 Nov 2026, Ilies: "yes, add the backup failure alert"; BU-001d, runbook
// docs/backups/BACKUPS-V2.md). The nightly server backups (the old /usr/local/bin/operations-backup and
// operations-backup-v2) each write a small status file, as root, readable by the app:
//   <BACKUP_STATUS_DIR>/<name>.json  =  { "name", "ok", "finishedAt" (ISO), "failed": [step names], "freeGb" }
// Once a Sydney day from 7am the app reads them (backupWatchTick.ts) and pushes the OWNER ONLY when one is missing,
// unreadable, not ok, or older than 26 hours. This file is the plain decision logic and the alert words - no I/O.
//
// Which names are checked:
//  - "old": always, unless <dir>/old.retired exists (the switch-over step creates it).
//  - "v2": only once v2.json has appeared or the installer's <dir>/v2.enabled marker exists (so it is ignored until
//    v2 is installed), and never with <dir>/v2.retired.
// No directory: on a dev machine nothing at all; in production (NODE_ENV=production) one alert a day of its own.
// The alert never carries a path: only step names that look like step names (a-z, 0-9, "-").

export const BACKUP_NAMES = ["old", "v2"] as const;
export type BackupName = (typeof BACKUP_NAMES)[number];
export const STALE_HOURS = 26;
export const CHECK_FROM_HOUR = 7; // Sydney
export const DEFAULT_STATUS_DIR = "/srv/backup-status"; // root 755, files 644 - the app reads, never writes
export const MAX_STATUS_BYTES = 4096;

export type FileRead = { kind: "absent" } | { kind: "unreadable" } | { kind: "text"; text: string };
export type WatchInput = {
  now: Date;
  production: boolean;
  dirExists: boolean;
  files: Record<BackupName, FileRead>;
  markers: { v2Enabled: boolean; oldRetired: boolean; v2Retired: boolean };
};
export type BackupProblem = { name: BackupName | "dir"; reason: "NO_DIR" | "MISSING" | "UNREADABLE" | "FAILED" | "STALE"; steps: string[] };

export const backupAlertsOn = (env: Record<string, string | undefined> = process.env) => (env.BACKUP_ALERTS ?? "").trim().toLowerCase() !== "off";
export const statusDir = (env: Record<string, string | undefined> = process.env) => (env.BACKUP_STATUS_DIR ?? "").trim() || DEFAULT_STATUS_DIR;

const STEP_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Step names only: anything else (a path, a sentence, a number) is never shown. At most 8. */
export function cleanSteps(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const s of v) if (typeof s === "string" && STEP_RE.test(s) && !out.includes(s)) out.push(s);
  return out.slice(0, 8);
}

type Parsed = { ok: boolean; finishedAt: Date; failed: string[] };
export function parseStatus(text: string, name: BackupName): Parsed | null {
  if (text.length > MAX_STATUS_BYTES) return null;
  let j: unknown;
  try { j = JSON.parse(text); } catch { return null; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return null;
  const o = j as Record<string, unknown>;
  if (o.name !== name || typeof o.ok !== "boolean" || typeof o.finishedAt !== "string") return null;
  const finishedAt = new Date(o.finishedAt);
  if (Number.isNaN(finishedAt.getTime())) return null;
  if (o.failed !== undefined && !Array.isArray(o.failed)) return null;
  return { ok: o.ok, finishedAt, failed: cleanSteps(o.failed) };
}

function isExpected(name: BackupName, i: WatchInput): boolean {
  if (name === "old") return !i.markers.oldRetired;
  return !i.markers.v2Retired && (i.markers.v2Enabled || i.files.v2.kind !== "absent");
}

/** What is wrong right now (empty = all good, or nothing to check). */
export function backupProblems(i: WatchInput): BackupProblem[] {
  if (!i.dirExists) return i.production ? [{ name: "dir", reason: "NO_DIR", steps: [] }] : [];
  const out: BackupProblem[] = [];
  for (const name of BACKUP_NAMES) {
    if (!isExpected(name, i)) continue;
    const f = i.files[name];
    if (f.kind === "absent") { out.push({ name, reason: "MISSING", steps: [] }); continue; }
    if (f.kind === "unreadable") { out.push({ name, reason: "UNREADABLE", steps: [] }); continue; }
    const p = parseStatus(f.text, name);
    if (!p) { out.push({ name, reason: "UNREADABLE", steps: [] }); continue; }
    if (!p.ok || p.failed.length) { out.push({ name, reason: "FAILED", steps: p.failed }); continue; }
    if (i.now.getTime() - p.finishedAt.getTime() > STALE_HOURS * 3600_000) out.push({ name, reason: "STALE", steps: [] });
  }
  return out;
}

const sydneyParts = (d: Date) => {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return { day: `${g("year")}-${g("month")}-${g("day")}`, hour: Number(g("hour")) };
};

/** Check once per Sydney day, from 7am. `lastDay` = the Sydney day already checked. */
export function checkDue(now: Date, lastDay: string | undefined): { due: boolean; day: string } {
  const { day, hour } = sydneyParts(now);
  return { due: hour >= CHECK_FROM_HOUR && lastDay !== day, day };
}

/** The key that makes it once per Sydney day per backup name (PhotoCapNotice resourceId "*backup"). */
export const noticeCap = (p: BackupProblem) => `BACKUP_${p.name.toUpperCase()}`;

const LABEL: Record<BackupProblem["name"], string> = { old: "Server backup", v2: "Server backup (v2)", dir: "Server backup" };
/** The push words. No path, no file name - step names at most. */
export function alertText(p: BackupProblem): { title: string; body: string } {
  const what =
    p.reason === "FAILED" ? (p.steps.length ? p.steps.join(", ") : "a step failed")
    : p.reason === "UNREADABLE" ? "its status couldn't be read"
    : p.reason === "NO_DIR" ? "not run (no backup status on the server)"
    : "not run";
  return { title: `${LABEL[p.name]} problem`, body: `Last night's backup didn't finish: ${what}. The live app is fine - check the server.` };
}
