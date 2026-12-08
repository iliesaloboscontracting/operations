// "Export signed SWMS" (Ilies, 8 Dec 2026: "after the guys have signed.. it should be relfected as asigned in the swms
// document here. if or when i need to export it i can and its signed" -> "Added pages at the end", "Show who uploaded
// it"). The SWMS PDF exactly as uploaded - every page untouched - followed by Lobos-style "Worker sign-on record" pages:
// who issued it in Operations and when, the declaration each person accepted on the supervisor's phone, then one row a
// signature (name, company / trade, role, their own finger signature, Sydney date and time, who ran the sign-on). As
// many pages as needed. Built on request, never stored. No money (nothing here carries any).
// pdf-lib only (no network, no fonts fetched): Helvetica, so a character it can't draw (Arabic, Chinese ...) shows as "?"
// in the PDF - the name stays as typed in Operations and on the register page.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";

export type SignedRow = {
  name: string; company: string | null; trade: string | null; role: string; at: Date; runBy: string;
  png: Uint8Array | null; afterSignOut?: boolean;
};
export type SignedInput = {
  pdf: Uint8Array;
  title: string; version: number | null; current: boolean;
  project: { name: string; jobNo: string | null; address: string | null } | null;
  issued: { by: string; at: Date };
  rows: SignedRow[];
  generated: { by: string; at: Date };
  logo?: Uint8Array | null; // public/logo.png
};

export const DECLARATION = "Each person below opened this SWMS on the supervisor's phone, ticked \"I've read and understand this SWMS\" and signed with their finger. Their signature, the date and time and the supervisor who ran the sign-on are recorded in Lobos Operations.";
export const ROLE_LABEL: Record<string, string> = { CREW: "Crew", SUPERVISOR: "Supervisor", SUBCONTRACTOR: "Subcontractor - not signed in" };

const NAVY = rgb(0x10 / 255, 0x27 / 255, 0x34 / 255);
const BLUE = rgb(0x01 / 255, 0x84 / 255, 0xb8 / 255);
const GREY = rgb(0.38, 0.4, 0.43);
const LINE = rgb(0.82, 0.85, 0.88);
const SHADE = rgb(0.9, 0.92, 0.94);
// A4 landscape (the Lobos SWMS layout).
const W = 841.89, H = 595.28, M = 40;

export const sydney = (d: Date, withTime = true) => new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney", day: "2-digit", month: "2-digit", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit", hour12: true } : {}),
}).format(d).replace(",", "");

// Only what Helvetica (WinAnsi) can draw; anything else is "?" (and control characters are dropped).
export function drawable(font: PDFFont, s: string): string {
  let out = "";
  for (const ch of (s ?? "").normalize("NFC")) {
    if (/[\u0000-\u001f\u007f-\u009f]/.test(ch)) continue;
    try { font.encodeText(ch); out += ch; } catch { out += "?"; }
  }
  return out;
}
// Cut to fit a width, with "…" when cut ("..." if the font lacks it).
function fit(font: PDFFont, s: string, size: number, width: number): string {
  let t = drawable(font, s);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) t = t.slice(0, -1);
  return `${t.trimEnd()}...`;
}
// Word wrap for the declaration.
function wrap(font: PDFFont, s: string, size: number, width: number): string[] {
  const words = drawable(font, s).split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(next, size) > width && cur) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

// The columns (x from the left margin, width).
const COLS = [
  { key: "n", label: "#", w: 24 },
  { key: "name", label: "Name", w: 140 },
  { key: "company", label: "Company / trade", w: 140 },
  { key: "role", label: "Role", w: 130 },
  { key: "sig", label: "Signature", w: 150 },
  { key: "at", label: "Date and time", w: 95 },
  { key: "runBy", label: "Sign-on run by", w: 82 },
] as const;
const ROW_H = 40, HEAD_H = 20;

export async function buildSignedSwms(inp: SignedInput): Promise<Uint8Array> {
  const doc = await PDFDocument.load(inp.pdf, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let logo: PDFImage | null = null;
  if (inp.logo?.length) { try { logo = await doc.embedPng(inp.logo); } catch { logo = null; } }
  const sigs: (PDFImage | null)[] = [];
  for (const r of inp.rows) {
    let img: PDFImage | null = null;
    if (r.png?.length) { try { img = await doc.embedPng(r.png); } catch { img = null; } }
    sigs.push(img);
  }
  const titleLine = `${inp.title}${inp.version ? ` - v${inp.version}` : ""}${inp.current ? " (current)" : " (superseded)"}`;
  const text = (p: PDFPage, s: string, x: number, y: number, size: number, f = font, color = NAVY) => p.drawText(drawable(f, s), { x, y, size, font: f, color });

  const pages: PDFPage[] = [];
  const newPage = (first: boolean) => {
    const p = doc.addPage([W, H]);
    pages.push(p);
    let y = H - M;
    if (logo) {
      const s = logo.scaleToFit(130, 34);
      p.drawImage(logo, { x: M, y: y - s.height, width: s.width, height: s.height });
    }
    p.drawText(fit(font, `SAFE WORK METHOD STATEMENT  |  ${inp.project?.name ?? ""}`, 8.5, 420), { x: W - M - Math.min(420, font.widthOfTextAtSize(fit(font, `SAFE WORK METHOD STATEMENT  |  ${inp.project?.name ?? ""}`, 8.5, 420), 8.5)), y: y - 22, size: 8.5, font, color: GREY });
    y -= 44;
    p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 1, color: BLUE });
    y -= 26;
    text(p, first ? "WORKER SIGN-ON RECORD" : "WORKER SIGN-ON RECORD (continued)", M, y, 15, bold);
    y -= 8;
    p.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: BLUE });
    y -= 18;
    if (first) {
      const info: [string, string][] = [
        ["SWMS", titleLine],
        ["Project", `${inp.project?.name ?? ""}${inp.project?.jobNo ? ` / ${inp.project.jobNo}` : ""}`],
        ["Address", inp.project?.address ?? ""],
        ["Issued", `Issued in Lobos Operations by ${inp.issued.by} on ${sydney(inp.issued.at)}`],
        ["Signed", `${inp.rows.length} ${inp.rows.length === 1 ? "person" : "people"} signed this version`],
      ];
      for (const [k, v] of info) {
        text(p, k.toUpperCase(), M, y, 8, bold, GREY);
        p.drawText(fit(font, v, 10, W - 2 * M - 80), { x: M + 80, y, size: 10, font, color: NAVY });
        y -= 15;
      }
      y -= 4;
      for (const l of wrap(font, DECLARATION, 9, W - 2 * M)) { text(p, l, M, y, 9, font, GREY); y -= 12; }
      y -= 6;
    }
    // Table header.
    p.drawRectangle({ x: M, y: y - HEAD_H + 6, width: W - 2 * M, height: HEAD_H, color: NAVY });
    let x = M;
    for (const c of COLS) { p.drawText(c.label, { x: x + 5, y: y - 8, size: 8.5, font: bold, color: rgb(1, 1, 1) }); x += c.w; }
    return { p, y: y - HEAD_H + 6 };
  };

  let { p, y } = newPage(true);
  if (!inp.rows.length) {
    text(p, "Nobody has signed this version yet.", M + 5, y - 22, 10, font, GREY);
  }
  inp.rows.forEach((r, i) => {
    if (y - ROW_H < M + 30) ({ p, y } = newPage(false));
    const top = y, bottom = y - ROW_H;
    if (i % 2 === 1) p.drawRectangle({ x: M, y: bottom, width: W - 2 * M, height: ROW_H, color: SHADE });
    p.drawLine({ start: { x: M, y: bottom }, end: { x: W - M, y: bottom }, thickness: 0.5, color: LINE });
    const mid = bottom + ROW_H / 2 - 3;
    let x = M;
    const cell = (s: string, w: number, f = font, size = 9) => { p.drawText(fit(f, s, size, w - 10), { x: x + 5, y: mid, size, font: f, color: NAVY }); };
    for (const c of COLS) {
      if (c.key === "n") cell(String(i + 1), c.w);
      else if (c.key === "name") cell(r.name, c.w, bold);
      else if (c.key === "company") cell([r.company, r.trade].filter(Boolean).join(" / ") || "Lobos Contracting", c.w);
      else if (c.key === "role") cell(ROLE_LABEL[r.role] ?? r.role, c.w, font, 8.5);
      else if (c.key === "sig") {
        const img = sigs[i];
        if (img) {
          const s = img.scaleToFit(c.w - 10, ROW_H - 6);
          p.drawImage(img, { x: x + 5, y: bottom + (ROW_H - s.height) / 2, width: s.width, height: s.height });
        } else p.drawText("(signature on file in Operations)", { x: x + 5, y: mid, size: 7.5, font, color: GREY });
      } else if (c.key === "at") {
        cell(sydney(r.at), c.w, font, 8.5);
        if (r.afterSignOut) p.drawText("signed after signing out", { x: x + 5, y: mid - 10, size: 6.5, font, color: GREY });
      } else if (c.key === "runBy") cell(r.runBy, c.w, font, 8.5);
      x += c.w;
    }
    void top;
    y = bottom;
  });

  // Footers on the added pages.
  const foot = `Lobos Contracting Pty Ltd  |  ${inp.title}${inp.version ? ` v${inp.version}` : ""}  |  Signed copy generated from Lobos Operations ${sydney(inp.generated.at)} by ${inp.generated.by}`;
  pages.forEach((pg, i) => {
    pg.drawLine({ start: { x: M, y: M - 6 }, end: { x: W - M, y: M - 6 }, thickness: 0.5, color: LINE });
    pg.drawText(fit(font, foot, 7.5, W - 2 * M - 120), { x: M, y: M - 18, size: 7.5, font, color: GREY });
    const n = `Sign-on record page ${i + 1} of ${pages.length}`;
    pg.drawText(n, { x: W - M - font.widthOfTextAtSize(n, 7.5), y: M - 18, size: 7.5, font, color: GREY });
  });
  return doc.save();
}

// "Carlora SWMS Rev 1 v2 - signed.pdf" style, safe for a download header.
export function signedFileName(title: string, version: number | null): string {
  const base = `${title}${version ? ` v${version}` : ""} - signed`.normalize("NFKD").replace(/[^\w .()-]+/g, " ").replace(/\s+/g, " ").replace(/^[\s-]+/, "").trim().slice(0, 90) || "SWMS - signed";
  return `${base}.pdf`;
}
