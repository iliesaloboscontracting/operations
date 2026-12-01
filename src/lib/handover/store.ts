// "New jobs to set up" - the database and inbox side (rules in ./rules.ts, runbook docs/handover/HANDOVER-SYNC.md).
// syncHandover() reads the one scan file the laptop puts in the inbox (HANDOVER_INBOX_DIR, default
// /srv/handover-inbox/handover-latest.json - root-owned, group operations, HO-001) when it has changed - from the instrumentation tick and when the
// card is opened - and upserts a HandoverFolder per sub-folder. It only ever READS the inbox (never writes, moves or
// deletes there) and never deletes a row. Decisions are conditional on the folder's status (409 if someone else just
// decided it) and each one writes a HandoverFolderEvent in the same transaction.
import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "../prisma";
import type { AuthUser } from "../auth";
import {
  CHANGED, INBOX_FILE, MAX_SCAN_BYTES, checkDecision, dateHint, handoverOn, inboxDir, matchHints, parseScan, scanIsStale, workingName,
  type HandoverFolderDTO, type HandoverScanDTO, type HintProject,
} from "./rules";

const memo = globalThis as unknown as { __handoverSig?: string; __handoverRun?: Promise<SyncResult> | null };
export type SyncResult = { ran: boolean; ok?: boolean; code?: string; accepted?: number; refused?: number; added?: number };
const LAPTOP = "Laptop scan";

async function record(o: {
  generatedAt?: Date | null; folders: number; accepted: number; refused: number; ok: boolean; note?: string;
  droppedNames?: number; folderTotal?: number | null; truncated?: boolean;
}) {
  await prisma.handoverScan.create({
    data: {
      generatedAt: o.generatedAt ?? null, folders: o.folders, accepted: o.accepted, refused: o.refused, ok: o.ok, note: o.note ?? null,
      droppedNames: o.droppedNames ?? 0, folderTotal: o.folderTotal ?? null, truncated: o.truncated ?? false,
    },
  });
}

async function syncOnce(force: boolean): Promise<SyncResult> {
  const file = path.join(inboxDir(), INBOX_FILE);
  let st;
  try { st = await fs.lstat(file); } catch { return { ran: false, code: "NO_FILE" }; }
  if (!st.isFile()) { // a link or a folder in its place is never followed
    const sig = `bad:${st.mtimeMs}`;
    if (memo.__handoverSig !== sig) { memo.__handoverSig = sig; await record({ folders: 0, accepted: 0, refused: 0, ok: false, note: "NOT_A_FILE" }); }
    return { ran: true, ok: false, code: "NOT_A_FILE" };
  }
  const sig = `${st.mtimeMs}:${st.size}`;
  if (!force && memo.__handoverSig === sig) return { ran: false };
  memo.__handoverSig = sig;
  if (st.size > MAX_SCAN_BYTES) { await record({ folders: 0, accepted: 0, refused: 0, ok: false, note: "TOO_BIG" }); return { ran: true, ok: false, code: "TOO_BIG" }; }
  const text = await fs.readFile(file, "utf8");
  const now = new Date();
  const scan = parseScan(text, now);
  if (!scan.ok) {
    console.error("handover sync: scan refused", scan.code); // the code only - never the file's text
    await record({ folders: 0, accepted: 0, refused: 0, ok: false, note: scan.code });
    return { ran: true, ok: false, code: scan.code };
  }
  // An older scan than the newest one taken (e.g. a stale copy put back) never moves lastSeenAt backwards.
  const last = await prisma.handoverScan.findFirst({ where: { ok: true }, orderBy: { generatedAt: "desc" }, select: { generatedAt: true } });
  if (last?.generatedAt && scan.generatedAt < last.generatedAt) {
    await record({ generatedAt: scan.generatedAt, folders: scan.folders.length, accepted: 0, refused: scan.refused, ok: false, note: "OLDER_THAN_LAST" });
    return { ran: true, ok: false, code: "OLDER_THAN_LAST" };
  }
  const existing = new Map(
    (await prisma.handoverFolder.findMany({ where: { folderName: { in: scan.folders.map((f) => f.name) } }, select: { id: true, folderName: true } })).map((r) => [r.folderName, r.id])
  );
  let added = 0;
  for (const f of scan.folders) {
    const data = { lastSeenAt: scan.generatedAt, lastWriteTime: f.lastWriteTime, files: JSON.stringify(f.files), fileCount: f.fileCount, quoteNos: JSON.stringify(f.quoteNos) };
    const id = existing.get(f.name);
    if (id) await prisma.handoverFolder.update({ where: { id }, data });
    else {
      try {
        await prisma.$transaction(async (tx) => {
          const row = await tx.handoverFolder.create({ data: { folderName: f.name, firstSeenAt: scan.generatedAt, ...data } });
          await tx.handoverFolderEvent.create({ data: { folderId: row.id, action: "SEEN", byName: LAPTOP } });
        });
        added++;
      } catch (e) {
        if ((e as { code?: string }).code !== "P2002") throw e; // made by a parallel run - fine
      }
    }
  }
  await record({
    generatedAt: scan.generatedAt, folders: scan.folders.length + scan.refused, accepted: scan.folders.length, refused: scan.refused, ok: true,
    droppedNames: scan.droppedNames, folderTotal: scan.folderTotal, truncated: scan.truncated,
  });
  return { ran: true, ok: true, accepted: scan.folders.length, refused: scan.refused, added };
}

// One run at a time (the tick and a card opening can arrive together): each call waits for the one before it, then
// looks at the file itself - so a card opened just after a new file landed never gets the previous file's result.
export async function syncHandover(o: { force?: boolean } = {}): Promise<SyncResult> {
  if (!handoverOn()) return { ran: false, code: "OFF" };
  const prev = memo.__handoverRun ?? Promise.resolve({ ran: false } as SyncResult);
  const run: Promise<SyncResult> = prev.catch(() => ({ ran: false }) as SyncResult).then(() => syncOnce(!!o.force));
  memo.__handoverRun = run;
  run.finally(() => { if (memo.__handoverRun === run) memo.__handoverRun = null; }).catch(() => {});
  return run;
}

const parseList = (s: string): string[] => {
  try { const v = JSON.parse(s); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []; } catch { return []; }
};

export async function listHandover(o: { all: boolean }): Promise<{ folders: HandoverFolderDTO[]; counts: Record<string, number>; lastScan: HandoverScanDTO | null }> {
  const now = new Date();
  const [rows, grouped, scan, lastOk, projects] = await Promise.all([
    prisma.handoverFolder.findMany({ where: o.all ? {} : { status: "NEW" }, orderBy: [{ firstSeenAt: "desc" }, { folderName: "asc" }], take: 500 }),
    prisma.handoverFolder.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.handoverScan.findFirst({ orderBy: { at: "desc" } }),
    prisma.handoverScan.findFirst({ where: { ok: true }, orderBy: { generatedAt: "desc" }, select: { generatedAt: true } }),
    prisma.project.findMany({ where: { archived: false }, select: { id: true, name: true, jobNo: true, quoteNo: true, status: true } }),
  ]);
  const hintProjects: HintProject[] = projects;
  const names = new Map(projects.map((p) => [p.id, p.name]));
  const folders: HandoverFolderDTO[] = rows.map((r) => {
    const quoteNos = parseList(r.quoteNos);
    return {
      id: r.id,
      folderName: r.folderName,
      workingName: workingName(r.folderName),
      dateHint: dateHint(r.folderName),
      firstSeenAt: r.firstSeenAt.toISOString(),
      lastSeenAt: r.lastSeenAt.toISOString(),
      gone: !!lastOk?.generatedAt && r.lastSeenAt < lastOk.generatedAt,
      files: parseList(r.files),
      fileCount: r.fileCount,
      quoteNos,
      status: (["NEW", "LINKED", "DISMISSED"].includes(r.status) ? r.status : "NEW") as HandoverFolderDTO["status"],
      projectId: r.projectId,
      projectName: r.projectId ? names.get(r.projectId) ?? "(archived project)" : null,
      decidedByName: r.decidedByName,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      dismissReason: r.dismissReason,
      hints: r.status === "NEW" ? matchHints({ name: r.folderName, quoteNos }, hintProjects) : [],
    };
  });
  const counts: Record<string, number> = { NEW: 0, LINKED: 0, DISMISSED: 0 };
  for (const g of grouped) counts[g.status] = g._count._all;
  const lastScan: HandoverScanDTO | null = scan
    ? {
        at: scan.at.toISOString(), generatedAt: scan.generatedAt?.toISOString() ?? null, folders: scan.folders, accepted: scan.accepted,
        refused: scan.refused, ok: scan.ok, note: scan.note, stale: scanIsStale(lastOk?.generatedAt ?? null, now),
        droppedNames: scan.droppedNames, folderTotal: scan.folderTotal, truncated: scan.truncated,
      }
    : null;
  return { folders, counts, lastScan };
}

type Out = { ok: true } | { ok: false; status: number; error: string };

export async function decideHandover(user: AuthUser, id: string, body: Record<string, unknown>): Promise<Out> {
  const d = checkDecision(body);
  if (!d.ok) return { ok: false, status: 400, error: d.error };
  const f = await prisma.handoverFolder.findUnique({ where: { id } });
  if (!f) return { ok: false, status: 404, error: "That folder isn't on the list any more." };
  if (typeof body.expectedStatus === "string" && body.expectedStatus !== f.status) return { ok: false, status: 409, error: CHANGED };
  if (!d.from.includes(f.status)) return { ok: false, status: 409, error: CHANGED };
  if (d.projectId && !(await prisma.project.findFirst({ where: { id: d.projectId, archived: false }, select: { id: true } })))
    return { ok: false, status: 400, error: "That project isn't one we know." };
  const now = new Date();
  const data =
    d.to === "NEW"
      ? { status: "NEW", projectId: null, decidedById: null, decidedByName: null, decidedAt: null, dismissReason: null }
      : { status: d.to, projectId: d.projectId, decidedById: user.id, decidedByName: user.name, decidedAt: now, dismissReason: d.reason };
  const done = await prisma.$transaction(async (tx) => {
    const n = await tx.handoverFolder.updateMany({ where: { id, status: f.status }, data });
    if (n.count !== 1) return false;
    await tx.handoverFolderEvent.create({
      data: { folderId: id, action: d.action === "DISMISS" ? "DISMISSED" : d.action === "LINK" ? "LINKED" : d.action === "REOPEN" ? "REOPENED" : "SET_UP", byId: user.id, byName: user.name, projectId: d.projectId ?? f.projectId, reason: d.reason },
    });
    return true;
  });
  if (!done) return { ok: false, status: 409, error: CHANGED };
  return { ok: true };
}

export async function folderHistory(id: string) {
  const rows = await prisma.handoverFolderEvent.findMany({ where: { folderId: id }, orderBy: { at: "asc" }, take: 200 });
  return rows.map((r) => ({ id: r.id, at: r.at.toISOString(), action: r.action, byName: r.byName, projectId: r.projectId, reason: r.reason }));
}

// The instrumentation tick: a cheap stat of the inbox file, read again only when it has changed.
export async function handoverTick() {
  await syncHandover();
}
