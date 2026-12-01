import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  MAX_FILES_KEPT, MAX_FOLDERS, SCAN_FORMAT, checkDecision, cleanFileName, cleanFolderName, dateHint, handoverOn, inboxDir, matchHints,
  mayDecide, mayReadHandover, parseScan, quoteNosIn, scanIsStale, workingName,
} from "./rules";

const NOW = new Date("2026-12-01T01:00:00Z");
const scan = (folders: unknown[], o: Record<string, unknown> = {}) => JSON.stringify({ format: SCAN_FORMAT, generatedAt: "2026-12-01T00:30:00.000Z", folders, ...o });

test("kill switch and inbox folder", () => {
  assert.equal(handoverOn({}), true);
  assert.equal(handoverOn({ HANDOVER_SYNC: "OFF " }), false);
  assert.equal(inboxDir({}), "/srv/handover-inbox", "HO-001: outside /srv/operations");
  assert.equal(inboxDir({ HANDOVER_INBOX_DIR: " /tmp/x " }), "/tmp/x");
});

const AGENT = "agent@example.test";
test("who reads / decides; HO-002: never the Building Agent login", () => {
  for (const r of ["ADMIN", "MANAGER"]) assert.ok(mayDecide({ role: r, email: "someone@example.test" }, AGENT) && mayReadHandover(r));
  assert.ok(mayReadHandover("COORDINATOR") && !mayDecide({ role: "COORDINATOR", email: "alex@example.test" }, AGENT));
  for (const e of [AGENT, " Agent@Example.TEST "]) assert.equal(mayDecide({ role: "MANAGER", email: e }, AGENT), false, e);
  for (const r of ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD", "", null, "ROOT"])
    assert.ok(!mayReadHandover(r as string) && !mayDecide({ role: r as string, email: "x@example.test" }, AGENT), String(r));
});

test("the real folder names read as expected", () => {
  const cases: [string, string, string | null][] = [
    ["prestons 09.10", "prestons", "9 Oct"],
    ["Castle Hill - 18.11", "Castle Hill", "18 Nov"],
    ["15.11 - WW Calwell - ACT", "WW Calwell - ACT", "15 Nov"],
    ["Alexandria - 06.10 (night)", "Alexandria - (night)", "6 Oct"],
    ["Thales - BARPA - 20.10", "Thales - BARPA", "20 Oct"],
    ["Rivkin Potts Point", "Rivkin Potts Point", null],
  ];
  for (const [name, work, date] of cases) {
    assert.equal(cleanFolderName(name), name);
    assert.equal(workingName(name), work, name);
    assert.equal(dateHint(name), date, name);
  }
  assert.equal(dateHint("Job 45.13"), null);
});

test("folder names: strict characters, no paths, no control or bidi characters", () => {
  for (const bad of ["", "   ", "../etc", "a/b", "a\\b", ".hidden", "x".repeat(121), "name\u0000", "evil\u202Etxt", "<script>", 'a"b', 42, null])
    assert.equal(cleanFolderName(bad), null, JSON.stringify(bad));
  assert.equal(cleanFolderName("  Zürich   Café - 01.12 "), "Zürich Café - 01.12");
  assert.equal(cleanFolderName("Job $5,000 extra"), "Job extra");
});

test("file names: relative only, no ..", () => {
  assert.equal(cleanFileName("Lobos Contracting Quote 26_408 - Rev B.pdf"), "Lobos Contracting Quote 26_408 - Rev B.pdf");
  assert.equal(cleanFileName("Photos\\IMG_1.jpg"), "Photos/IMG_1.jpg");
  for (const bad of ["../secret", "/etc/passwd", "C:\\x.pdf", "a//b", "a/./b", "x".repeat(201), "a\u0007", "a|b", 5]) assert.equal(cleanFileName(bad), null, String(bad));
});

test("HO-003: a name with any invisible / format / private-use / unassigned character is refused before tidying", () => {
  const bad = [
    "Quote 26_408\u{E0041}.pdf", // a Unicode tag character
    "Site\u2060Plan.pdf", // word joiner
    "Demo\u00ADlition.pdf", // soft hyphen
    "evil\u202Efdp.exe", "zero\u200Bwidth.pdf", "joiner\u200D.pdf", "private\uE000.pdf", "unassigned\u{50000}.pdf", "c1\u0085.pdf",
  ];
  for (const n of bad) {
    assert.equal(cleanFileName(n), null, JSON.stringify(n));
    assert.equal(cleanFolderName(n.replace(/\.pdf$|\.exe$/, "")), null, JSON.stringify(n));
  }
  const r = parseScan(scan([{ name: "Job A", files: ["ok.pdf", bad[0], bad[1], bad[2]] }]), NOW);
  assert.ok(r.ok && r.folders[0].files.join() === "ok.pdf" && r.droppedNames === 3, "dropped and counted");
});

test("HO-007: the laptop's folder total and the cut-off are read when sent", () => {
  const plain = parseScan(scan([{ name: "A" }, { name: "B" }]), NOW);
  assert.ok(plain.ok && plain.folderTotal === 2 && plain.truncated === false);
  const cut = parseScan(scan([{ name: "A" }], { folderTotal: 612, truncated: true }), NOW);
  assert.ok(cut.ok && cut.folderTotal === 612 && cut.truncated === true);
  const odd = parseScan(scan([{ name: "A" }, { name: "B" }], { folderTotal: 1, truncated: "yes" }), NOW);
  assert.ok(odd.ok && odd.folderTotal === 2 && odd.truncated === false, "a total below the list, or a non-boolean, is ignored");
});

test("quote numbers from names: 2x_nnn, not drawing numbers or dates", () => {
  assert.deepEqual(
    quoteNosIn([
      "prestons 09.10",
      "261411_100_TWD_PLAN_&_SECTION_REV0.pdf",
      "Lobos Contracting Quote 26_408 - 1 Melito Court Prestons - Rev B.pdf",
      "Rescue Plan - 26_408_01 (Confined Space - OSD Tank).pdf",
      "FW_ Lobos _ Rogers - STAGE 2 - 28_09_26.msg",
      "Demolition Quote (25_083) - 25_083 - 48-54 Railway Crescent, Jannali.pdf",
      "26_068 - Cranebrook High School.pdf",
    ]),
    ["25_083", "26_068", "26_408"]
  );
  assert.deepEqual(quoteNosIn(["S0004447_Lobos_01Sep26_14_30 - Signed.pdf", "26024 - Help Ahead - DM01.pdf"]), []);
});

test("a good scan is taken in; bad folders are left out and counted", () => {
  const r = parseScan(
    scan([
      { name: "prestons 09.10", lastWriteTime: "2026-10-09T09:51:12Z", fileCount: 8, files: ["Lobos Contracting Quote 26_408 - Rev B.pdf", "../x", "Photos/IMG_1.jpg"] },
      { name: "../escape", files: [] },
      { name: "PRESTONS 09.10", files: [] }, // a duplicate, any case
      "not an object",
      { name: "Castle Hill - 18.11" },
    ]),
    NOW
  );
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.refused, 3);
  assert.deepEqual(r.folders.map((f) => f.name), ["prestons 09.10", "Castle Hill - 18.11"]);
  assert.deepEqual(r.folders[0].files, ["Lobos Contracting Quote 26_408 - Rev B.pdf", "Photos/IMG_1.jpg"]);
  assert.equal(r.folders[0].fileCount, 8);
  assert.deepEqual(r.folders[0].quoteNos, ["26_408"]);
  assert.equal(r.folders[1].fileCount, 0);
});

test("a wrong shape refuses the whole file", () => {
  assert.deepEqual(parseScan("not json", NOW), { ok: false, code: "NOT_JSON" });
  assert.deepEqual(parseScan("[]", NOW), { ok: false, code: "NOT_OBJECT" });
  assert.deepEqual(parseScan(scan([], { format: "v0" }), NOW), { ok: false, code: "WRONG_FORMAT" });
  assert.deepEqual(parseScan(scan([], { generatedAt: "yesterday" }), NOW), { ok: false, code: "NO_TIME" });
  assert.deepEqual(parseScan(scan([], { generatedAt: "2026-12-02T00:00:00Z" }), NOW), { ok: false, code: "FUTURE_TIME" });
  assert.deepEqual(parseScan(scan([], { folders: {} }), NOW), { ok: false, code: "NO_FOLDERS" });
  assert.deepEqual(parseScan(scan(Array.from({ length: MAX_FOLDERS + 1 }, (_, i) => ({ name: `F${i}` }))), NOW), { ok: false, code: "TOO_MANY_FOLDERS" });
  assert.deepEqual(parseScan("x".repeat(600 * 1024), NOW), { ok: false, code: "TOO_BIG" });
  assert.equal(parseScan("\uFEFF" + scan([]), NOW).ok, true, "a byte-order mark is fine");
});

test("file names kept per folder are capped; the count says how many there were", () => {
  const files = Array.from({ length: 250 }, (_, i) => `IMG_${i}.jpg`);
  const r = parseScan(scan([{ name: "Big job", files, fileCount: 250 }]), NOW);
  assert.ok(r.ok && r.folders[0].files.length === MAX_FILES_KEPT && r.folders[0].fileCount === 250);
});

const projects = [
  { id: "p1", name: "1 Melito Court Prestons", jobNo: "26_171", quoteNo: "26_408", status: "ACTIVE" },
  { id: "p2", name: "Castle Hill Shopping Centre", jobNo: null, quoteNo: null, status: "ACTIVE" },
  { id: "p3", name: "Bronte House", jobNo: "26_408", quoteNo: null, status: "COMPLETED" },
];

test("hints: same quote / job number first, else a shared place word", () => {
  assert.deepEqual(matchHints({ name: "prestons 09.10", quoteNos: ["26_408"] }, projects).map((h) => [h.projectId, h.why]), [["p1", "same quote 26_408"], ["p3", "same job no 26_408"]]);
  assert.deepEqual(matchHints({ name: "Castle Hill - 18.11", quoteNos: [] }, projects).map((h) => h.projectId), ["p2"]);
  assert.deepEqual(matchHints({ name: "Demolition night stage", quoteNos: [] }, projects), [], "common words are not places");
});

test("decisions: what each needs", () => {
  assert.equal(checkDecision({}).ok, false);
  assert.equal(checkDecision({ action: "DELETE" }).ok, false);
  assert.equal(checkDecision({ action: "LINK" }).ok, false);
  const link = checkDecision({ action: "LINK", projectId: "p1" });
  assert.ok(link.ok && link.to === "LINKED" && link.from.join() === "NEW");
  assert.ok(checkDecision({ action: "SET_UP", projectId: "p1" }).ok);
  assert.equal(checkDecision({ action: "DISMISS" }).ok, false);
  assert.equal(checkDecision({ action: "DISMISS", reason: "x" }).ok, false);
  assert.equal(checkDecision({ action: "DISMISS", reason: "Quote was $5000" }).ok, false);
  const d = checkDecision({ action: "DISMISS", reason: "  Duplicate   folder " });
  assert.ok(d.ok && d.reason === "Duplicate folder" && d.to === "DISMISSED");
  const re = checkDecision({ action: "REOPEN" });
  assert.ok(re.ok && re.to === "NEW" && re.from.includes("LINKED") && re.from.includes("DISMISSED"));
});

test("a scan over 3 days old is stale", () => {
  assert.equal(scanIsStale(null, NOW), true);
  assert.equal(scanIsStale(new Date(NOW.getTime() - 71 * 3600_000), NOW), false);
  assert.equal(scanIsStale(new Date(NOW.getTime() - 73 * 3600_000), NOW), true);
});

test("append-only and read-only: no delete of a folder, no change to its events or scans, nothing written to the inbox", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const f = path.join(d, e);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(ts|tsx)$/.test(e) && !e.endsWith(".test.ts")) files.push(f);
    }
  };
  walk(path.join(process.cwd(), "src"));
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/handoverFolder\.(delete|deleteMany)\b/.test(s), `${f} deletes a folder`);
    assert.ok(!/handover(FolderEvent|Scan)\.(update|updateMany|upsert|delete|deleteMany)\b/.test(s), `${f} changes history`);
  }
  const store = readFileSync(path.join(process.cwd(), "src", "lib", "handover", "store.ts"), "utf8");
  assert.ok(!/fs\.(writeFile|appendFile|rm|unlink|rename|mkdir|copyFile)/.test(store), "the store only reads the inbox");
});
