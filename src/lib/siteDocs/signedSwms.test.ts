import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { buildSignedSwms, drawable, signedFileName, type SignedRow } from "./signedSwms";

// A 1x1 PNG (a real finger signature is a bigger PNG of the same kind).
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));

async function swmsPdf(pages: number) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) d.addPage([841.89, 595.28]).drawText(`Method page ${i + 1}`, { x: 40, y: 500, size: 14, font: f });
  return d.save();
}
const row = (i: number, over: Partial<SignedRow> = {}): SignedRow => ({
  name: `Worker ${i}`, company: null, trade: null, role: "CREW", at: new Date("2026-12-08T21:15:00Z"), runBy: "Pol", png: PNG, ...over,
});
async function textOf(bytes: Uint8Array) {
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  const { text, totalPages } = await extractText(pdf, { mergePages: true });
  return { text: String(text), pages: totalPages };
}

test("the SWMS pages stay as they were and the sign-on pages are added at the end", async () => {
  const rows = Array.from({ length: 15 }, (_, i) => row(i + 1));
  rows[2] = row(3, { name: "محمد Ali", png: null });
  rows[3] = row(4, { role: "SUBCONTRACTOR", company: "Sparky Co", trade: "Electrician" });
  rows[4] = row(5, { afterSignOut: true });
  const out = await buildSignedSwms({
    pdf: await swmsPdf(3), title: "Lobos SWMS - Test Site", version: 2, current: true,
    project: { name: "Test Site", jobNo: "26_999", address: "1 Test St" },
    issued: { by: "Agent", at: new Date("2026-12-07T22:00:00Z") },
    rows, generated: { by: "Ilies", at: new Date("2026-12-09T01:00:00Z") },
    logo: new Uint8Array(readFileSync("public/logo.png")),
  });
  const { text, pages } = await textOf(out);
  assert.equal(pages, 5, "3 SWMS pages + 2 sign-on pages for 15 people");
  assert.match(text, /Method page 1[\s\S]*Method page 3[\s\S]*WORKER SIGN-ON RECORD/);
  assert.match(text, /Issued in Lobos Operations by Agent on 08\/12\/2026 9:00 am/);
  assert.match(text, /15 people signed this version/);
  assert.match(text, /Worker 15/);
  assert.match(text, /\? Ali/, "letters Helvetica can't draw show as ?");
  assert.match(text, /signature on file in Operations/);
  assert.match(text, /Sparky Co \/ Electrician/);
  assert.match(text, /Subcontractor - not signed in/);
  assert.match(text, /signed after signing out/);
  assert.match(text, /09\/12\/2026 8:15 am/, "Sydney time");
  assert.match(text, /Sign-on record page 2 of 2/);
  assert.match(text, /v2 \(current\)/);
  assert.doesNotMatch(text, /\$/);
});

test("nobody signed yet still exports, marked superseded", async () => {
  const out = await buildSignedSwms({
    pdf: await swmsPdf(1), title: "Old", version: 1, current: false, project: null,
    issued: { by: "Alex", at: new Date() }, rows: [], generated: { by: "Ilies", at: new Date() },
  });
  const { text, pages } = await textOf(out);
  assert.equal(pages, 2);
  assert.match(text, /Nobody has signed this version yet/);
  assert.match(text, /\(superseded\)/);
});

test("file name and drawable text", async () => {
  assert.equal(signedFileName("Lobos SWMS - Carlora / Rev 1", 2), "Lobos SWMS - Carlora Rev 1 v2 - signed.pdf");
  assert.equal(signedFileName("", null), "signed.pdf");
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  assert.equal(drawable(f, "José\u0007 李"), "José ?");
});

test("the route refuses the Building Agent and downloads as an attachment", () => {
  const src = readFileSync("src/app/api/site-documents/files/[id]/signed/route.ts", "utf8");
  assert.match(src, /guardSiteDocs\(\)/);
  assert.match(src, /isAgent\(g\.user\)\) return NextResponse\.json\([^)]*\{ status: 403 \}/);
  assert.match(src, /attachment; filename=/);
});

test("IS-006: a file pdf-lib can't open throws (the store turns it into a plain 422), one export at a time", async () => {
  await assert.rejects(buildSignedSwms({ pdf: new Uint8Array(Buffer.from("not a pdf")), title: "x", version: 1, current: true, project: null, issued: { by: "a", at: new Date() }, rows: [], generated: { by: "b", at: new Date() } }));
  const store = readFileSync("src/lib/siteDocs/signedSwmsStore.ts", "utf8");
  assert.match(store, /return oneAtATime\(\(\) => buildFor\(/);
  assert.match(store, /catch \{\n    return \{ error: UNREADABLE \};/);
  assert.match(readFileSync("src/app/api/site-documents/files/[id]/signed/route.ts", "utf8"), /status: 422/);
});
