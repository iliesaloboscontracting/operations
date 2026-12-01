// "New jobs to set up" from SharePoint's "Hand over (Operations ready)" (Ilies approved 1 Dec 2026; src/lib/handover/,
// runbook docs/handover/HANDOVER-SYNC.md). The test server's inbox is a temp folder (HANDOVER_INBOX_DIR, written by
// lib/setup.mjs) - never /srv. This check plays the laptop: it writes scan files there and reads the card.
//   (1) Access, every login: GET /api/calendar/handover = Managers, Admins (the owner too), the Building Agent and the
//       coordinator (read-only: canDecide false, and no file names - only how many, HO-004); Viewer, timesheets,
//       accounts, director, yard 403; no login 401. Deciding (POST /api/calendar/handover/:id) = Managers and Admins
//       only - the Building Agent login (HO-002), the coordinator and the rest 403.
//   (2) Taking a scan in: good folders appear as NEW with their file names and the quote number read from them; a
//       folder with a path / bad characters is left out and counted; a project with the same quote number is offered
//       as a hint; no "$" figure in the reply (a money-ish folder name is cleaned).
//   (3) Decisions: LINK / SET_UP need a project that exists, DISMISS needs a reason (no amounts), REOPEN puts it back;
//       a decision made against an old status -> 409; each is one HandoverFolderEvent row (append-only).
//   (4) A bad file (not JSON, wrong format, older than the last one) is refused as a whole - recorded as a failed
//       sync, nothing deleted; a folder missing from a newer scan stays, marked gone.
// WRITES on the test copy: HandoverFolder / HandoverFolderEvent / HandoverScan rows and one project (archived at the end).
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";

const READERS = ["MANAGER", "MANAGER_DIRECTOR", "ADMIN", "ADMIN_PLAIN", "COORDINATOR", "OWNER", "OPS_AI"];
const REFUSED = ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"];

export default {
  id: "handover-folders", title: "New jobs to set up: the laptop's hand-over folder scan - who reads / decides, strict intake, hints, decisions with history, bad files refused",
  writes: true, timeoutMs: 600_000,
  applies: (c) => c.hasPath("src/lib/handover/rules.ts") || "needs lib/handover/rules.ts",
  async run(t, c) {
    const db = c.db;
    if (!db?.handoverFolder) return t.block("no HandoverFolder table on the test copy");
    for (const k of [...READERS, ...REFUSED]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const inbox = c.p.files ? path.join(c.p.files, "handover-inbox") : null;
    if (!inbox || !existsSync(inbox)) return t.block("the test inbox folder isn't there (lib/setup.mjs writeEnv HANDOVER_INBOX_DIR)");
    const file = path.join(inbox, "handover-latest.json");
    const tag = `RC120 ${randomBytes(3).toString("hex").toUpperCase()}`;
    const q = `29_${String(100 + Math.floor(Math.random() * 900))}`; // a quote number nobody has on the copy
    const at = (minsAgo) => new Date(Date.now() - minsAgo * 60_000).toISOString();
    const write = (o, pad = "") => writeFileSync(file, JSON.stringify(o) + pad + "\n");
    const scan = (folders, minsAgo = 5, extra = {}) => ({ format: "handover-scan.v1", generatedAt: at(minsAgo), folders, ...extra });
    const A = `${tag} prestons 09.10`, B = `${tag} Castle Hill - 18.11`, C = `${tag} Blacktown - 13.10`;
    const get = async (who, all = false) => c.json(`/api/calendar/handover${all ? "?all=1" : ""}`, who);
    const find = (r, name) => (r.body?.folders ?? []).find((f) => f.folderName === name);
    let project = null;

    try {
      // ---- (2) a scan comes in ----
      project = await db.project.create({ data: { name: `${tag} Melito Court`, status: "ACTIVE", quoteNo: q } });
      write(scan([
        { name: A, lastWriteTime: at(60), fileCount: 3, files: [`Lobos Contracting Quote ${q} - Rev B.pdf`, "Photos/IMG_1.jpg", "../../etc/passwd", "Site\u2060Plan.pdf"] },
        { name: B, files: [] },
        { name: C, files: ["Site Plan.pdf"] },
        { name: "../escape", files: [] },
        { name: `${tag} evil\u202Etxt`, files: [] },
        { name: `${tag} Job $5,000 extra`, files: ["Invoice $1,200.pdf"] },
      ]));
      const m = await get("MANAGER");
      t.status(m, 200, "the card as a Manager");
      const fa = find(m, A);
      t.ok(fa && fa.status === "NEW" && fa.workingName === `${tag} prestons` && fa.dateHint === "9 Oct", "a good folder is NEW, with its working name and folder date", JSON.stringify(fa && { s: fa.status, w: fa.workingName, d: fa.dateHint }));
      t.ok(fa && fa.files.join("|") === `Lobos Contracting Quote ${q} - Rev B.pdf|Photos/IMG_1.jpg` && fa.fileCount === 3, "file names kept (a path with .. and a name with U+2060 dropped - HO-003), the count kept", JSON.stringify(fa?.files));
      t.ok(fa && fa.quoteNos.join() === q, "the quote number is read from the file names", JSON.stringify(fa?.quoteNos));
      t.ok(fa && fa.hints.some((h) => h.projectId === project.id && /quote/.test(h.why)), "a project with the same quote number is offered as a hint", JSON.stringify(fa?.hints));
      t.ok(!(m.body?.folders ?? []).some((f) => f.folderName.includes("escape") || f.folderName.includes("\u202E")), "a folder with a path or a direction-override character is left out");
      t.ok((m.body?.lastScan?.refused ?? 0) >= 2 && m.body?.lastScan?.ok === true, "the scan is recorded, with the refused folders counted", JSON.stringify(m.body?.lastScan));
      t.ok((m.body?.lastScan?.droppedNames ?? 0) >= 2, "the dropped file names are counted (HO-003)", JSON.stringify(m.body?.lastScan));
      const moneyish = (m.body?.folders ?? []).find((f) => f.folderName.startsWith(tag) && f.folderName.includes("Job"));
      t.ok(!moneyish || (!moneyish.folderName.includes("$") && moneyish.files.every((n) => !n.includes("$"))), "amounts are taken out of folder and file names", JSON.stringify(moneyish));
      t.ok(m.body?.canDecide === true, "a Manager may decide");

      // ---- (1) access ----
      for (const k of READERS) t.status(await c.get("/api/calendar/handover", k), 200, `GET the card as ${k}`);
      for (const k of REFUSED) t.status(await c.get("/api/calendar/handover", k), 403, `GET the card as ${k}`);
      t.status(await c.get("/api/calendar/handover", null), 401, "GET the card with no login");
      const co = await get("COORDINATOR");
      t.ok(co.body?.canDecide === false && !!find(co, A), "the coordinator sees the list, read-only");
      t.ok(find(co, A)?.files?.length === 0 && find(co, A)?.fileCount === 3 && (co.body?.folders ?? []).every((f) => f.files.length === 0),
        "HO-004: the coordinator gets no file names - only how many", JSON.stringify(find(co, A)));
      const ai = await get("OPS_AI");
      t.ok(ai.body?.canDecide === false && find(ai, A)?.files?.length === 0 && find(ai, A)?.fileCount === 3, "HO-002: the Building Agent login reads it, canDecide false, no file names");
      t.ok(find(m, A)?.files?.length === 2, "a Manager still gets the file names");
      t.ok(noMoney(JSON.stringify(co.body)) && !/[$＄﹩]/.test(JSON.stringify(co.body)), "no $ in the coordinator's reply");
      for (const k of ["COORDINATOR", "OPS_AI", ...REFUSED]) t.status(await c.post(`/api/calendar/handover/${fa.id}`, k, { action: "DISMISS", reason: "test", expectedStatus: "NEW" }), 403, `decide as ${k}`);
      for (const k of REFUSED) t.status(await c.get(`/api/calendar/handover/${fa.id}`, k), 403, `a folder's history as ${k}`);

      // ---- (3) decisions ----
      const fb = find(m, B), fc = find(m, C);
      t.status(await c.post(`/api/calendar/handover/${fa.id}`, "MANAGER", { action: "LINK", expectedStatus: "NEW" }), 400, "LINK with no project");
      t.status(await c.post(`/api/calendar/handover/${fa.id}`, "MANAGER", { action: "LINK", projectId: "not-a-project", expectedStatus: "NEW" }), 400, "LINK to a project that doesn't exist");
      t.status(await c.post(`/api/calendar/handover/${fa.id}`, "MANAGER", { action: "DELETE", expectedStatus: "NEW" }), 400, "an unknown action");
      t.status(await c.post(`/api/calendar/handover/${fa.id}`, "OPS_AI", { action: "LINK", projectId: project.id, expectedStatus: "NEW" }), 403, "HO-002: the Building Agent can't link it");
      t.status(await c.post(`/api/calendar/handover/${fa.id}`, "MANAGER", { action: "LINK", projectId: project.id, expectedStatus: "NEW" }), 200, "a Manager links it to the project");
      t.status(await c.post(`/api/calendar/handover/${fa.id}`, "ADMIN", { action: "LINK", projectId: project.id, expectedStatus: "NEW" }), 409, "a second decision from the same old view");
      t.status(await c.post(`/api/calendar/handover/${fb.id}`, "MANAGER", { action: "DISMISS", expectedStatus: "NEW" }), 400, "Not a job with no reason");
      t.status(await c.post(`/api/calendar/handover/${fb.id}`, "MANAGER", { action: "DISMISS", reason: "Quote was $9,000", expectedStatus: "NEW" }), 400, "Not a job with an amount in the reason");
      t.status(await c.post(`/api/calendar/handover/${fb.id}`, "ADMIN_PLAIN", { action: "DISMISS", reason: "Duplicate folder", expectedStatus: "NEW" }), 200, "Not a job, with a reason");
      t.status(await c.post(`/api/calendar/handover/${fb.id}`, "OWNER", { action: "REOPEN", expectedStatus: "DISMISSED" }), 200, "put back on the list");
      t.status(await c.post(`/api/calendar/handover/${fc.id}`, "MANAGER", { action: "SET_UP", projectId: project.id, expectedStatus: "NEW" }), 200, "set up (after the project form was saved)");
      const after = await get("MANAGER", true);
      const a2 = find(after, A), b2 = find(after, B), c2 = find(after, C);
      t.ok(a2?.status === "LINKED" && a2?.projectId === project.id && a2?.projectName === project.name && !!a2?.decidedByName, "A: linked, with the project and who decided");
      t.ok(b2?.status === "NEW" && !b2?.dismissReason, "B: back to NEW");
      t.ok(c2?.status === "LINKED", "C: set up");
      t.ok(!find(await get("MANAGER"), A), "a decided folder leaves the NEW list");
      const hist = (await c.json(`/api/calendar/handover/${fb.id}`, "COORDINATOR")).body ?? [];
      t.ok(hist.map((h) => h.action).join() === "SEEN,DISMISSED,REOPENED" && hist[1]?.reason === "Duplicate folder", "B's history: SEEN, DISMISSED (why), REOPENED", JSON.stringify(hist.map((h) => h.action)));
      const evRows = await db.handoverFolderEvent.count({ where: { folderId: { in: [fa.id, fb.id, fc.id] } } });
      t.ok(evRows === 7, "one event row per sighting and decision (3 SEEN + LINKED + DISMISSED + REOPENED + SET_UP; refused decisions write none)", `got ${evRows}`);

      // ---- (4) bad files, a folder gone ----
      const before = await db.handoverFolder.count();
      write({ not: "a scan" }, " ".repeat(3));
      let r = await get("MANAGER");
      t.ok(r.body?.lastScan?.ok === false && r.body?.lastScan?.note === "WRONG_FORMAT", "a file in the wrong format is refused as a whole", JSON.stringify(r.body?.lastScan));
      writeFileSync(file, "{ this is not json " + " ".repeat(7));
      r = await get("MANAGER");
      t.ok(r.body?.lastScan?.note === "NOT_JSON", "a file that isn't JSON is refused", JSON.stringify(r.body?.lastScan));
      write(scan([{ name: A, files: [] }], 600), " ".repeat(11));
      r = await get("MANAGER");
      t.ok(r.body?.lastScan?.note === "OLDER_THAN_LAST", "a scan older than the last one taken is refused", JSON.stringify(r.body?.lastScan));
      t.ok((await db.handoverFolder.count()) === before, "nothing was deleted by the bad files");
      write(scan([{ name: A, files: [] }, { name: C, files: [] }], 1, { folderTotal: 612, truncated: true }), " ".repeat(13));
      r = await get("MANAGER", true);
      t.ok(r.body?.lastScan?.ok === true && find(r, B)?.gone === true && find(r, A)?.gone === false, "a newer scan without B: B stays, marked no longer in the folder", JSON.stringify(find(r, B)));
      t.ok(r.body?.lastScan?.truncated === true && r.body?.lastScan?.folderTotal === 612, "HO-007: a list cut at 500 is recorded with the laptop's total", JSON.stringify(r.body?.lastScan));
      t.ok(noMoney(JSON.stringify(r.body)), "no $ figure in the card's reply");
    } finally {
      if (project) await db.project.update({ where: { id: project.id }, data: { archived: true, status: "COMPLETED" } }).catch(() => {});
    }
  },
};
