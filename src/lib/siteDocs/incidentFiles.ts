// The incident report PDF kept with an INC record (Ilies, 8 Dec 2026: "incident reports to also be stored on the
// system" ... "just one pdf in the incident folder and another on the system"). The owner, a DIRECTOR or (since 9 Dec
// 2026, Ilies: "Alex to have full access") the COORDINATOR login attaches the finished report (the incident agent's
// approved PDF) to the record; the page shows the current one. A newer upload becomes the current one - the earlier ones
// are kept (keep everything forever), listed as "earlier versions", never deleted or changed. The bytes live in the
// database (like the signatures), so they are in the nightly SQLite backup and the off-site copy with the record. Same
// walls as the record itself: guardIncidentReaders to list / open, guardIncidentEditors to attach (owner / DIRECTOR /
// COORDINATOR) - never a link, never the Building Agent login (Operations AI), never any AI. A failed save logs the
// database's code only.
import { createHash } from "node:crypto";
import { prisma } from "../prisma";
import { sniffFile } from "./checks";
import { scrubbedError } from "./rules";
import { serial } from "./store";
import { UPLOAD_FILE_MAX } from "../uploadLimits";

type Fail = { error: string; status: number };
const ID = /^[a-z0-9]{10,40}$/;

export type IncidentFileDTO = { id: string; version: number; fileName: string; bytes: number; by: string; at: string; current: boolean };

// A safe display / download name: letters, digits, spaces and . _ - ( ) only, ending in .pdf, at most 120 characters.
export function incidentFileName(name: unknown): string {
  const base = (typeof name === "string" ? name : "").normalize("NFKD").replace(/\.pdf$/i, "")
    .replace(/[^\w .()-]+/g, " ").replace(/\s+/g, " ").replace(/^[\s.-]+/, "").trim().slice(0, 110);
  return `${base || "Incident report"}.pdf`;
}

// A data URL -> the PDF's bytes, or why not. The bytes must really be a PDF (they start "%PDF-" and carry "%%EOF" near
// the end), whatever the name or the data URL's label say. 7 MB at most (the upload limit).
export function checkIncidentPdf(dataUrl: unknown): { bytes: Buffer } | { error: string } {
  if (typeof dataUrl !== "string") return { error: "No file was sent." };
  const m = dataUrl.match(/^data:([^;,]*)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/);
  if (!m) return { error: "That file couldn't be read." };
  const label = m[1].toLowerCase();
  if (label && label !== "application/pdf" && label !== "application/octet-stream") return { error: "Attach the report as a PDF." };
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.length) return { error: "The file is empty." };
  if (bytes.length > UPLOAD_FILE_MAX) return { error: "Too large (7 MB per file)." };
  if (sniffFile(bytes) !== "application/pdf") return { error: "Attach the report as a PDF." };
  if (!bytes.subarray(Math.max(0, bytes.length - 2048)).toString("latin1").includes("%%EOF")) return { error: "That PDF looks cut short - save it again and re-send." };
  return { bytes };
}

export async function incidentFiles(incidentId: string): Promise<IncidentFileDTO[]> {
  if (!ID.test(incidentId)) return [];
  const rows = await prisma.incidentFile.findMany({
    where: { incidentId }, orderBy: { version: "desc" },
    select: { id: true, version: true, fileName: true, bytes: true, byName: true, createdAt: true },
  });
  return rows.map((r, i) => ({ id: r.id, version: r.version, fileName: r.fileName, bytes: r.bytes, by: r.byName, at: r.createdAt.toISOString(), current: i === 0 }));
}

// Attach (or replace) the report PDF. The same file twice is refused (409) - nothing to do.
export async function addIncidentFile(incidentId: string, who: { id: string; name: string }, body: Record<string, unknown>): Promise<{ file: IncidentFileDTO } | Fail> {
  if (typeof incidentId !== "string" || !ID.test(incidentId)) return { error: "not found", status: 404 };
  const pdf = checkIncidentPdf(body.dataUrl);
  if ("error" in pdf) return { error: pdf.error, status: 400 };
  const fileName = incidentFileName(body.fileName);
  const sha256 = createHash("sha256").update(pdf.bytes).digest("hex");
  return serial(async () => {
    const d = await prisma.incidentReport.findUnique({ where: { id: incidentId }, select: { id: true } });
    if (!d) return { error: "not found", status: 404 };
    const last = await prisma.incidentFile.findFirst({ where: { incidentId }, orderBy: { version: "desc" }, select: { version: true, sha256: true } });
    if (last?.sha256 === sha256) return { error: "That PDF is already the current report.", status: 409 };
    try {
      const r = await prisma.incidentFile.create({
        data: { incidentId, version: (last?.version ?? 0) + 1, fileName, bytes: pdf.bytes.length, sha256, data: pdf.bytes, byUserId: who.id, byName: who.name.slice(0, 80) },
        select: { id: true, version: true, fileName: true, bytes: true, byName: true, createdAt: true },
      });
      return { file: { id: r.id, version: r.version, fileName: r.fileName, bytes: r.bytes, by: r.byName, at: r.createdAt.toISOString(), current: true } };
    } catch (e) {
      throw scrubbedError("Saving an incident report PDF", e);
    }
  });
}

export async function incidentFileBytes(incidentId: string, fileId: string): Promise<{ bytes: Buffer; fileName: string } | null> {
  if (!ID.test(incidentId) || !ID.test(fileId)) return null;
  const f = await prisma.incidentFile.findFirst({ where: { id: fileId, incidentId }, select: { data: true, fileName: true } });
  return f ? { bytes: Buffer.from(f.data), fileName: f.fileName } : null;
}
