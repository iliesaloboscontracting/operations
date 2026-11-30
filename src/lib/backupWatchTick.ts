// Backup failure alert - the once-a-day check (rules and words in ./backupWatch.ts; runbook docs/backups/BACKUPS-V2.md).
// From 7am Sydney, once a day: read the status files the nightly backups write, and push the OWNER ONLY for each
// problem. Once per Sydney day per backup name, kept in the existing PhotoCapNotice table (resourceId "*backup",
// cap BACKUP_OLD / BACKUP_V2 / BACKUP_DIR, the Sydney day) - the same "sent once" store the media watch uses, so a
// restart doesn't send it again. Read-only on the files; nothing is written outside that one row. BACKUP_ALERTS=off
// stops it; BACKUP_STATUS_DIR moves the folder (default /srv/operations/backup-status).
import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "./prisma";
import { pushToUsers } from "./push";
import { OWNER_EMAIL } from "./owner";
import { alertText, backupAlertsOn, backupProblems, BACKUP_NAMES, checkDue, MAX_STATUS_BYTES, noticeCap, statusDir, type BackupName, type FileRead } from "./backupWatch";

const memo = globalThis as unknown as { __backupWatchDay?: string };

async function exists(p: string) { try { await fs.stat(p); return true; } catch { return false; } }

async function readStatus(file: string): Promise<FileRead> {
  try {
    const st = await fs.stat(file);
    if (!st.isFile() || st.size > MAX_STATUS_BYTES) return { kind: "unreadable" };
    return { kind: "text", text: await fs.readFile(file, "utf8") };
  } catch (e) {
    return (e as { code?: string }).code === "ENOENT" ? { kind: "absent" } : { kind: "unreadable" };
  }
}

export async function backupWatchTick(o: { now?: Date; force?: boolean } = {}): Promise<{ ran: boolean; problems?: string[]; sent?: number }> {
  if (!backupAlertsOn()) return { ran: false };
  const now = o.now ?? new Date();
  const { due, day } = checkDue(now, memo.__backupWatchDay);
  if (!due && !o.force) return { ran: false };
  memo.__backupWatchDay = day;
  const dir = statusDir();
  let dirExists = false;
  try { dirExists = (await fs.stat(dir)).isDirectory(); } catch { dirExists = false; }
  const files = {} as Record<BackupName, FileRead>;
  for (const n of BACKUP_NAMES) files[n] = dirExists ? await readStatus(path.join(dir, `${n}.json`)) : { kind: "absent" };
  const markers = dirExists
    ? { v2Enabled: await exists(path.join(dir, "v2.enabled")), oldRetired: await exists(path.join(dir, "old.retired")), v2Retired: await exists(path.join(dir, "v2.retired")) }
    : { v2Enabled: false, oldRetired: false, v2Retired: false };
  const problems = backupProblems({ now, production: process.env.NODE_ENV === "production", dirExists, files, markers });
  if (!problems.length) return { ran: true, problems: [] };
  const owner = await prisma.user.findFirst({ where: { email: OWNER_EMAIL, active: true }, select: { id: true } });
  let sent = 0;
  for (const p of problems) {
    const key = { resourceId: "*backup", cap: noticeCap(p), day };
    if (await prisma.photoCapNotice.findUnique({ where: { resourceId_cap_day: key }, select: { id: true } })) continue;
    try { await prisma.photoCapNotice.create({ data: key }); } catch (e) { if ((e as { code?: string }).code === "P2002") continue; throw e; }
    console.error("backup watch:", p.name, p.reason); // the journal gets the same news (no path)
    if (!owner) continue;
    const t = alertText(p);
    await pushToUsers([owner.id], { ...t, url: "/", tag: `backup-${p.name}` }, "high").catch((e) => console.error("backup alert push", e instanceof Error ? e.message : "failed"));
    sent++;
  }
  return { ran: true, problems: problems.map((p) => `${p.name}:${p.reason}`), sent };
}
