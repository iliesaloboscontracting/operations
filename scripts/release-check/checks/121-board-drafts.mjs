// Board drafts (Ilies, 2 Dec 2026: "Yes, build it" - Alex drafts a day's board, nothing goes live until Ilies confirms;
// src/lib/boardDraft/, /board-draft, /api/board-drafts/*).
//   (1) Access: reading a draft = the COORDINATOR login and the owner (by email) only - every other Admin, Manager, the
//       Building Agent, Viewer, director, accounts, timesheets and yard 403, no login 401. Drafting = the coordinator
//       only; deciding (confirm / send back / discard) = the owner only.
//   (2) Drafting: add / move / remove people, add a job (an Inactive project too, with the date reason), cancel a job
//       (reason), set times and the day brief - each stored, NOTHING on the live board changes (jobs, assignments,
//       BoardEdit untouched). A "$" figure or hidden characters refused; the days-a-week limit refuses (DAY_LIMIT, he
//       can't override). The coordinator still can't write the live board or send the day sheet (403).
//   (3) "Ready for Ilies" by the coordinator only.
//   (4) A confirm on a copy the owner didn't see -> 409.
//   (5) Confirm is all-or-nothing: a clash with the live board (a person now over their limit) -> 409 CLASH, nothing
//       applied, CONFIRM_REFUSED kept; withdraw that change (the row is kept) and confirm -> every change applied through
//       the board's own code, the board history names "<owner> (<coordinator>'s draft)", the draft CONFIRMED and closed.
//   (6) Send back needs a money-free note; the coordinator keeps drafting; Discard closes it and changes nothing live.
//   (7) Append-only: no delete of a draft, change or event anywhere in the code; no DELETE route.
//   (8) Kill switch BOARD_DRAFTS=off: every route goes through draftGuard, which answers 503 first.
// Every reply the coordinator gets is money-free.
// WRITES (test copy only, tagged "RC121 <tag>"): four projects, four people, jobs on a Wed / Thu about 160 days ahead,
// two drafts (one confirmed, one discarded) and their live changes.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";

const at = (d) => new Date(`${d}T00:00:00.000Z`);
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const READERS = ["COORDINATOR", "OWNER"];
const REFUSED = ["ADMIN", "ADMIN_PLAIN", "MANAGER", "MANAGER_DIRECTOR", "OPS_AI", "VIEWER", "DIRECTOR", "ACCOUNTS", "TIMESHEETS", "YARD"];
const routeFiles = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === "route.ts") out.push(f); } };
  if (existsSync(dir)) walk(dir);
  return out;
};

export default {
  id: "board-drafts", title: "Board drafts: coordinator drafts, owner alone confirms / sends back / discards; nothing live until confirmed, all-or-nothing on clashes, append-only, money-free, kill switch",
  writes: true, timeoutMs: 600_000,
  applies: (c) => c.hasPath("src/lib/boardDraft/store.ts") || "needs lib/boardDraft/store.ts",
  async run(t, c) {
    const db = c.db;
    if (!db?.boardDraft) return t.block("no BoardDraft table on the test copy");
    for (const k of [...READERS, ...REFUSED]) if (!c.users[k]) return t.block(`no ${k} test login`);
    // A Wednesday ~160 days ahead (inside the 366-day drafting window) and the Thursday after it.
    let D = addDays(c.today, 160);
    while (new Date(D + "T00:00:00Z").getUTCDay() !== 3) D = addDays(D, 1);
    const D2 = addDays(D, 1);
    if (await db.job.count({ where: { date: { in: [at(D), at(D2)] }, cancelledAt: null } })) return t.block(`the snapshot already has jobs on ${D} / ${D2}`);
    if (await db.boardDraft.count({ where: { date: D } })) return t.block(`the snapshot already has a draft on ${D}`);
    const tag = `RC121 ${Date.now().toString(36)}`;

    // ---- seed ----
    const hours = { dayStart: "7am", dayEnd: "3:30pm" };
    const proj = (n, status = "ACTIVE") => db.project.create({ data: { name: `${tag} ${n}`, status, ...hours } });
    const P1 = await proj("Alpha"), P2 = await proj("Bravo"), P3 = await proj("Charlie", "INACTIVE"), P4 = await proj("Delta");
    const person = (n, extra = {}) => db.resource.create({ data: { name: `${tag} ${n}`, type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", ...extra } });
    const A = await person("Arlo"), B = await person("Bea"), L = await person("Lim", { maxDaysPerWeek: 1 }), L2 = await person("Lou", { maxDaysPerWeek: 1 });
    const job = (p, date) => db.job.create({ data: { projectId: p.id, title: p.name, date: at(date), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
    const J1 = await job(P1, D), J2 = await job(P2, D), J3 = await job(P4, D), K = await job(P4, D2);
    await db.assignment.create({ data: { jobId: J1.id, resourceId: A.id } });
    await db.assignment.create({ data: { jobId: K.id, resourceId: L2.id } }); // L2 already used their 1 day this week

    const liveState = async () => JSON.stringify({
      jobs: await db.job.findMany({ where: { date: at(D) }, orderBy: { id: "asc" }, select: { id: true, startTime: true, endTime: true, dayBrief: true, cancelledAt: true, notRunning: true } }),
      asg: await db.assignment.findMany({ where: { job: { date: { in: [at(D), at(D2)] } } }, orderBy: { id: "asc" }, select: { jobId: true, resourceId: true } }),
      edits: await db.boardEdit.count({ where: { date: D } }),
    });
    const view = async (who = "COORDINATOR") => (await c.json(`/api/board-drafts?date=${D}`, who)).body;
    const op = async (body, who = "COORDINATOR") => { const r = await c.post("/api/board-drafts/ops", who, { date: D, ...body }); return { status: r.status, body: await r.json().catch(() => null) }; };
    const seenOf = (v) => ({ status: v?.draft?.status, updatedAt: v?.draft?.updatedAt });

    // ---- (1) access ----
    for (const k of READERS) t.status(await c.get(`/api/board-drafts?date=${D}`, k), 200, `GET a day's draft as ${k}`);
    for (const k of REFUSED) t.status(await c.get(`/api/board-drafts?date=${D}`, k), 403, `GET a day's draft as ${k}`);
    t.status(await c.get(`/api/board-drafts?date=${D}`, null), 401, "GET a day's draft with no login");
    for (const k of REFUSED) t.status(await c.get(`/api/board-drafts/summary`, k), 403, `GET the drafts summary as ${k}`);
    for (const k of [...REFUSED, "OWNER"]) t.status((await op({ kind: "ADD_ASSIGNMENT", jobRef: J1.id, resourceId: B.id }, k)).status, 403, `draft a change as ${k}`);
    t.ok(!(await db.boardDraft.count({ where: { date: D } })), "no draft was opened by a refused login");

    const before = await liveState();

    // ---- (2) drafting ----
    const r1 = await op({ kind: "ADD_ASSIGNMENT", jobRef: J1.id, resourceId: B.id });
    t.status(r1, 201, "coordinator drafts Bea onto Alpha");
    t.status(await op({ kind: "MOVE_ASSIGNMENT", resourceId: A.id, fromRef: J1.id, toRef: J2.id }), 201, "coordinator drafts a move of Arlo from Alpha to Bravo");
    t.status(await op({ kind: "SET_TIMES", jobRef: J2.id, startTime: "6am", endTime: "2:30pm" }), 201, "coordinator drafts Bravo's times");
    t.status(await op({ kind: "SET_BRIEF", jobRef: J1.id, dayBrief: `${tag} bring the long ladder` }), 201, "coordinator drafts Alpha's day brief");
    const noReason = await op({ kind: "ADD_JOB", projectId: P3.id, shift: "DAY" });
    t.ok(noReason.status === 409 && noReason.body?.code === "DATE_WARNING", "a job on an Inactive project needs the date reason first (DATE_WARNING)", `got ${noReason.status} ${noReason.body?.code}`);
    const addJob = await op({ kind: "ADD_JOB", projectId: P3.id, shift: "DAY", dateCheckNote: "Coming back for the strip-out" });
    t.status(addJob, 201, "coordinator drafts a new job on an Inactive project (with the date reason)");
    const jobSeq = addJob.body?.seq;
    const lOnNew = await op({ kind: "ADD_ASSIGNMENT", jobRef: `draft:${jobSeq}`, resourceId: L.id });
    t.status(lOnNew, 201, "coordinator drafts Lim onto the drafted job");
    t.status(await op({ kind: "CANCEL_JOB", jobRef: J3.id, reason: "Client postponed" }), 201, "coordinator drafts cancelling Delta (with a reason)");
    t.status(await op({ kind: "CANCEL_JOB", jobRef: J2.id }), 400, "a cancel with no reason is refused");
    t.status(await op({ kind: "SET_BRIEF", jobRef: J1.id, dayBrief: "Quote $4,500 for the skip" }), 400, "a $ figure in a day brief is refused");
    t.status(await op({ kind: "SET_BRIEF", jobRef: J1.id, dayBrief: "Bring ‮the ladder" }), 400, "hidden characters in a day brief are refused");
    const over = await op({ kind: "ADD_ASSIGNMENT", jobRef: J1.id, resourceId: L2.id });
    t.ok(over.status === 409 && over.body?.code === "DAY_LIMIT", "a person over their days-a-week limit is refused (DAY_LIMIT, no override)", `got ${over.status} ${over.body?.code}`);
    t.status(await op({ kind: "ADD_ASSIGNMENT", jobRef: J1.id, resourceId: L2.id, overrideReason: "needed" }), 409, "the coordinator can't override the days-a-week limit");
    t.status(await c.post("/api/assignments", "COORDINATOR", { jobId: J1.id, resourceId: B.id }), 403, "the coordinator still can't put someone on the live board");
    t.status(await c.patch(`/api/jobs/${J1.id}`, "COORDINATOR", { dayBrief: "x" }), 403, "the coordinator still can't change a live job");
    t.status(await c.post("/api/jobs", "COORDINATOR", { title: "x", date: D, projectId: P1.id }), 403, "the coordinator still can't add a live job");
    t.status(await c.post("/api/board/sends", "COORDINATOR", { date: D, via: "COPY" }), 403, "the coordinator can never send the day sheet");
    t.ok((await liveState()) === before, "nothing on the live board changed while drafting (jobs, allocations, board history)");

    let v = await view();
    t.ok(v?.draft?.status === "OPEN" && v.changes?.length === 7, "the draft is open with the 7 changes", `status ${v?.draft?.status}, ${v?.changes?.length} changes`);
    const newJob = v?.jobs?.find((j) => j.ref === `draft:${jobSeq}`);
    t.ok(!!newJob && newJob.crew?.some((x) => x.resourceId === L.id), "the drafted job shows on the draft board with Lim on it");
    const raw = [JSON.stringify(v), JSON.stringify((await c.json(`/api/board-drafts/summary`, "COORDINATOR")).body), JSON.stringify((await c.json(`/api/board-drafts/options?date=${D}`, "COORDINATOR")).body)];
    t.ok(raw.every(noMoney), "the coordinator's draft, summary and options replies carry no $ figure");

    // ---- (3) ready ----
    const draftId = v?.draft?.id;
    for (const k of ["OWNER", "ADMIN", "MANAGER", "OPS_AI"]) t.status(await c.post(`/api/board-drafts/${draftId}/ready`, k, {}), 403, `"Ready for Ilies" as ${k}`);
    t.status(await c.post(`/api/board-drafts/${draftId}/ready`, "COORDINATOR", {}), 200, `"Ready for Ilies" as the coordinator`);
    v = await view("OWNER");
    t.ok(v?.draft?.status === "READY" && v?.owner === true, "the owner sees the draft READY");
    t.ok((await db.boardDraftEvent.count({ where: { draftId, kind: "READY" } })) === 1, "a READY event is kept");
    for (const k of [...REFUSED, "COORDINATOR"]) {
      t.status(await c.post(`/api/board-drafts/${draftId}/confirm`, k, { seen: seenOf(v) }), 403, `confirm as ${k}`);
      t.status(await c.post(`/api/board-drafts/${draftId}/send-back`, k, { seen: seenOf(v), note: "Fix Bravo" }), 403, `send back as ${k}`);
      t.status(await c.post(`/api/board-drafts/${draftId}/discard`, k, { seen: seenOf(v) }), 403, `discard as ${k}`);
    }

    // ---- (4) stale copy ----
    const stale = await c.post(`/api/board-drafts/${draftId}/confirm`, "OWNER", { seen: { status: "READY", updatedAt: "2020-01-01T00:00:00.000Z" } });
    t.status(stale, 409, "a confirm on a copy the owner didn't see is refused");

    // ---- (5) clash -> nothing applied; withdraw; confirm ----
    await db.assignment.create({ data: { jobId: K.id, resourceId: L.id } }); // Lim now uses their 1 day on the Thursday
    const live1 = await liveState();
    const clash = await c.post(`/api/board-drafts/${draftId}/confirm`, "OWNER", { seen: seenOf(v) });
    const cb = await clash.json().catch(() => null);
    t.ok(clash.status === 409 && cb?.code === "CLASH" && Array.isArray(cb?.clashes) && cb.clashes.length >= 1, "a confirm with a clash is refused (409 CLASH, the clashes listed)", `got ${clash.status} ${cb?.code}`);
    t.ok((await liveState()) === live1, "nothing was applied (all-or-nothing)");
    t.ok((await db.boardDraftEvent.count({ where: { draftId, kind: "CONFIRM_REFUSED" } })) === 1 && !(await db.boardDraftEvent.count({ where: { draftId, kind: "APPLIED" } })), "a CONFIRM_REFUSED event is kept, no APPLIED");
    const opId = (await view()).opIds?.[lOnNew.body?.seq];
    t.status(await c.post(`/api/board-drafts/ops/${opId}/withdraw`, "COORDINATOR", {}), 200, "the coordinator takes Lim's change back");
    const wRow = await db.boardDraftOp.findFirst({ where: { draftId, seq: lOnNew.body?.seq } });
    t.ok(!!wRow?.withdrawnAt, "the withdrawn change is kept with withdrawnAt (not deleted)");
    const stillOld = await c.post(`/api/board-drafts/${draftId}/confirm`, "OWNER", { seen: seenOf(v) });
    t.status(stillOld, 409, "after a change, the owner's old copy can't be confirmed");
    v = await view("OWNER");
    const ok = await c.post(`/api/board-drafts/${draftId}/confirm`, "OWNER", { seen: seenOf(v) });
    const okb = await ok.json().catch(() => null);
    t.ok(ok.status === 200 && okb?.applied === 6, "the owner confirms - 6 changes applied", `got ${ok.status} ${JSON.stringify(okb)?.slice(0, 200)}`);
    const asg = async (jobId, rid) => !!(await db.assignment.findFirst({ where: { jobId, resourceId: rid } }));
    t.ok(await asg(J1.id, B.id), "Bea is on Alpha (live)");
    t.ok((await asg(J2.id, A.id)) && !(await asg(J1.id, A.id)), "Arlo moved from Alpha to Bravo (live)");
    const j2 = await db.job.findUnique({ where: { id: J2.id } }), j1 = await db.job.findUnique({ where: { id: J1.id } }), j3 = await db.job.findUnique({ where: { id: J3.id } });
    t.ok(j2?.startTime === "6am" && j2?.endTime === "2:30pm", "Bravo's times changed (live)", `${j2?.startTime}-${j2?.endTime}`);
    t.ok(j1?.dayBrief === `${tag} bring the long ladder`, "Alpha's day brief changed (live)");
    t.ok(!!j3?.cancelledAt, "Delta is cancelled (live)");
    const made = await db.job.findFirst({ where: { projectId: P3.id, date: at(D), cancelledAt: null } });
    t.ok(!!made && made.startTime === "7am", "the new job on the Inactive project is on the live board with the project's usual hours");
    t.ok(!!made && !(await asg(made.id, L.id)), "the withdrawn change (Lim) was not applied");
    const edits = await db.boardEdit.findMany({ where: { date: D }, select: { by: true } });
    t.ok(edits.length >= 5 && edits.every((e) => /\(.+'s draft\)$/.test(e.by)), "the board history names every change \"<owner> (<coordinator>'s draft)\"", `${edits.length} rows: ${edits.map((e) => e.by).slice(0, 2).join(" | ")}`);
    const done = await db.boardDraft.findUnique({ where: { id: draftId } });
    t.ok(done?.status === "CONFIRMED" && done.openDate === null && !!done.decidedAt, "the draft is CONFIRMED and closed");
    t.ok((await db.boardDraftEvent.count({ where: { draftId, kind: "APPLIED" } })) === 6 && (await db.boardDraftEvent.count({ where: { draftId, kind: "CONFIRMED" } })) === 1, "one APPLIED event per change and a CONFIRMED event are kept");
    t.status(await c.post(`/api/board-drafts/${draftId}/confirm`, "OWNER", { seen: seenOf(v) }), 409, "a decided draft can't be confirmed again");

    // ---- (6) send back, then discard ----
    const live2 = await liveState();
    t.status(await op({ kind: "SET_BRIEF", jobRef: J2.id, dayBrief: "Second draft brief" }), 201, "the coordinator opens a second draft for the day");
    v = await view("OWNER");
    const d2 = v?.draft?.id;
    t.ok(!!d2 && d2 !== draftId, "a new draft (one open draft per day)");
    t.status(await c.post(`/api/board-drafts/${d2}/send-back`, "OWNER", { seen: seenOf(v), note: "Add $300 for parking" }), 400, "a send-back note with a $ figure is refused");
    t.status(await c.post(`/api/board-drafts/${d2}/send-back`, "OWNER", { seen: seenOf(v), note: "" }), 400, "a send-back needs a note");
    t.status(await c.post(`/api/board-drafts/${d2}/send-back`, "OWNER", { seen: seenOf(v), note: "Use the 7am start" }), 200, "the owner sends it back with a note");
    t.ok((await db.boardDraft.findUnique({ where: { id: d2 } }))?.status === "SENT_BACK", "the draft is SENT_BACK");
    t.status(await op({ kind: "SET_TIMES", jobRef: J2.id, startTime: "7am", endTime: "3:30pm" }), 201, "the coordinator keeps drafting after a send back");
    v = await view("OWNER");
    t.status(await c.post(`/api/board-drafts/${d2}/discard`, "OWNER", { seen: seenOf(v), note: "Not needed" }), 200, "the owner discards it");
    const dd = await db.boardDraft.findUnique({ where: { id: d2 } });
    t.ok(dd?.status === "DISCARDED" && dd.openDate === null, "the draft is DISCARDED and closed");
    t.ok((await liveState()) === live2, "a sent-back / discarded draft changed nothing live");
    t.ok((await db.boardDraftOp.count({ where: { draftId: d2 } })) === 2, "the discarded draft's changes are kept");

    // ---- (7) append-only ----
    const src = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };
    const libSrc = ["src/lib/boardDraft/store.ts", "src/lib/boardDraft/rules.ts", "src/lib/boardDraft/guard.ts"].map(src).join("\n");
    const routes = routeFiles(path.join(c.p.appDir, "src", "app", "api", "board-drafts"));
    const all = libSrc + routes.map((f) => readFileSync(f, "utf8")).join("\n");
    t.ok(!/boardDraft(Op|Event)?\.(delete|deleteMany)\b/.test(all), "no code deletes a draft, a change or an event");
    t.ok(!/boardDraftEvent\.(update|updateMany|upsert)\b/.test(all), "no code changes an event");
    const opUpdates = [...libSrc.matchAll(/boardDraftOp\.(update|updateMany)\(([^;]*)/g)].map((m) => m[2]);
    t.ok(opUpdates.every((s) => /data:\s*\{\s*withdrawnAt/.test(s)), "a change row is only ever updated to set withdrawnAt", `${opUpdates.length} update(s)`);
    t.ok(routes.length >= 9 && routes.every((f) => !/export\s+const\s+DELETE\b/.test(readFileSync(f, "utf8"))), "no DELETE route under /api/board-drafts", `${routes.length} route files`);

    // ---- (8) kill switch ----
    t.ok(routes.every((f) => /draftGuard\(/.test(readFileSync(f, "utf8"))), "every board-draft route goes through draftGuard");
    const g = src("src/lib/boardDraft/guard.ts");
    t.ok(/if \(draftsOff\(\)\) return \{ denied: NextResponse\.json\(\{ error: OFF_TEXT, off: true \}, \{ status: 503 \}\) \}/.test(g), "draftGuard answers 503 first when BOARD_DRAFTS=off");
    t.ok(/env\[DRAFT_SWITCH\][^\n]*=== "off"/.test(src("src/lib/boardDraft/rules.ts")) && /DRAFT_SWITCH = "BOARD_DRAFTS"/.test(src("src/lib/boardDraft/rules.ts")), "the switch is BOARD_DRAFTS=off");
  },
};
