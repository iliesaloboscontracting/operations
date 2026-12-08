// "Export signed SWMS" - gathers one SWMS version (any version, current or superseded), its PDF as uploaded and every
// signature on it, and builds the signed copy (`buildSignedSwms`). Read only: nothing is written, nothing is stored -
// the copy is built on each request. Signatures leave only through this route and the register's own signature route,
// both refused to the Building Agent login.
import { readFile } from "fs/promises";
import path from "path";
import { prisma } from "../prisma";
import { readSiteDocFile } from "./files";
import { projectSwms } from "./store";
import { buildSignedSwms, signedFileName } from "./signedSwms";
import { signedAfterSignOut } from "./rules";

const ID = /^[a-z0-9]{10,40}$/;

async function logo(): Promise<Uint8Array | null> {
  try { return new Uint8Array(await readFile(path.join(process.cwd(), "public", "logo.png"))); } catch { return null; }
}

// IS-006 (Ilies approved 8 Dec 2026): one export at a time (its own chain - never holding up crew sign-ons), and a PDF
// that pdf-lib can't open (encrypted, broken) is a plain "can't be opened" instead of an error.
const g = globalThis as unknown as { __signedSwmsChain?: Promise<unknown> };
function oneAtATime<T>(f: () => Promise<T>): Promise<T> {
  const run = (g.__signedSwmsChain ?? Promise.resolve()).then(f, f);
  g.__signedSwmsChain = run.catch(() => undefined);
  return run;
}
export const UNREADABLE = "This SWMS PDF can't be opened for export (it may be locked or damaged) - open the SWMS itself instead.";

export async function signedSwms(fileId: string, generatedBy: string, now = new Date()): Promise<{ bytes: Uint8Array; name: string } | { error: string } | null> {
  return oneAtATime(() => buildFor(fileId, generatedBy, now));
}
async function buildFor(fileId: string, generatedBy: string, now: Date): Promise<{ bytes: Uint8Array; name: string } | { error: string } | null> {
  if (!ID.test(fileId)) return null;
  const f = await prisma.siteDocFile.findUnique({ where: { id: fileId }, select: { id: true, projectId: true, kind: true, title: true, version: true, fileName: true, mime: true, uploadedBy: true, createdAt: true } });
  if (!f || f.kind !== "SWMS" || !f.projectId || f.mime !== "application/pdf") return null;
  const [p, sigs, sw, pdf, lg] = await Promise.all([
    prisma.project.findUnique({ where: { id: f.projectId }, select: { name: true, jobNo: true, address: true } }),
    prisma.swmsSignature.findMany({ where: { fileId }, orderBy: { createdAt: "asc" }, select: { role: true, name: true, company: true, trade: true, createdAt: true, runBy: true, png: true, attendanceId: true } }),
    projectSwms(f.projectId),
    readSiteDocFile(f.fileName),
    logo(),
  ]);
  const attIds = [...new Set(sigs.map((s) => s.attendanceId).filter((x): x is string => !!x))];
  const outs = attIds.length ? await prisma.siteAttendance.findMany({ where: { id: { in: attIds } }, select: { id: true, signOutAt: true } }) : [];
  const outBy = new Map(outs.map((a) => [a.id, a.signOutAt]));
  let bytes: Uint8Array;
  try {
  bytes = await buildSignedSwms({
    pdf: new Uint8Array(pdf),
    title: f.title, version: f.version, current: sw.current?.id === f.id,
    project: p ? { name: p.name, jobNo: p.jobNo, address: p.address } : null,
    issued: { by: f.uploadedBy, at: f.createdAt },
    rows: sigs.map((s) => ({
      name: s.name, company: s.company, trade: s.trade, role: s.role, at: s.createdAt, runBy: s.runBy,
      png: s.png ? new Uint8Array(s.png) : null,
      afterSignOut: s.attendanceId ? signedAfterSignOut(s.createdAt, outBy.get(s.attendanceId)) : false,
    })),
    generated: { by: generatedBy, at: now },
    logo: lg,
  });
  } catch {
    return { error: UNREADABLE };
  }
  return { bytes, name: signedFileName(f.title, f.version) };
}
