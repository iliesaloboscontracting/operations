import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkIncidentPdf, incidentFileName } from "./incidentFiles";

const pdf = (body: string) => `data:application/pdf;base64,${Buffer.from(body, "latin1").toString("base64")}`;

test("the report must really be a whole PDF, 7 MB at most", () => {
  assert.ok("bytes" in checkIncidentPdf(pdf("%PDF-1.7\n...\n%%EOF\n")));
  assert.match((checkIncidentPdf(pdf("hello")) as { error: string }).error, /PDF/);
  assert.match((checkIncidentPdf(pdf("%PDF-1.7 no end")) as { error: string }).error, /cut short/);
  assert.match((checkIncidentPdf(`data:image/png;base64,${Buffer.from("%PDF-1.7\n%%EOF").toString("base64")}`) as { error: string }).error, /PDF/);
  assert.match((checkIncidentPdf(pdf("%PDF-" + "x".repeat(7 * 1024 * 1024) + "%%EOF")) as { error: string }).error, /Too large/);
  assert.match((checkIncidentPdf(42) as { error: string }).error, /No file/);
});

test("file names are tidied for the download header", () => {
  assert.equal(incidentFileName("Lobos Incident Report - LC-IR-26-1204-01 - Electric Shock Hammer Drill.pdf"), "Lobos Incident Report - LC-IR-26-1204-01 - Electric Shock Hammer Drill.pdf");
  assert.equal(incidentFileName('../../etc/"x".PDF'), "etc x.pdf");
  assert.equal(incidentFileName(""), "Incident report.pdf");
});

test("the routes: readers GET, editors POST (owner, DIRECTOR, COORDINATOR - 9 Dec 2026), and the file is served with safe headers", () => {
  const post = readFileSync("src/app/api/directors/incidents/[id]/files/route.ts", "utf8");
  const get = readFileSync("src/app/api/directors/incidents/[id]/files/[fileId]/route.ts", "utf8");
  assert.match(post, /export const GET = [\s\S]*?await guardIncidentReaders\(\)/);
  assert.match(post, /export const POST = [\s\S]*?await guardIncidentEditors\(\)/);
  assert.match(get, /await guardIncidentReaders\(\)/);
  assert.match(get, /fileReply\(f\.bytes, "application\/pdf"/);
});
