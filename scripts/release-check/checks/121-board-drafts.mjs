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
//   (8) Switch: every route goes through draftGuard - the login checks first (401 / 403), then 503 when off.
//   SWITCHED OFF 9 Dec 2026 (Ilies: "remove his board draft tab from the system" - Alex works the live board directly):
//   (0) on the main test server (BOARD_DRAFTS not set = off): every board-draft route answers 503 { off: true } to the
//       logins that may use it (coordinator, owner; the Admin / Manager summary), 403 / 401 to everyone else as before,
//       nothing written; the coordinator's nav, dashboard and pages no longer have Board drafts, and the board no longer
//       shows the draft banner / Export warning. Then everything below runs on a SECOND test server started with
//       BOARD_DRAFTS=on (the switch brings it back), as 113-intake-relay does.
//   Security fixes BD-001..BD-009 (Ilies, 3 Dec 2026: "approve BD-001 to BD-008, warning for all Admins"):
//   (1) BD-009 every Admin / Manager login reads the drafts summary as date / status / count / who only (full:false) -
//       never the contents; Viewer, director, accounts, timesheets, yard 403. Stop here = the owner only (403 for
//       everyone else).
//   (9) BD-006 every change taken back, then a new one -> 201 (seq after the withdrawn ones).
//   (10) BD-004 a person made inactive after drafting -> confirm 409 CLASH, nothing applied.
//   (11) BD-001 a confirm that stopped part way (simulated: one change applied, the draft STOPPED): the coordinator's add,
//       withdraw and ready 409, discard / send back 409; carrying on after a live times change since drafting 409 CLASH;
//       Stop here -> PARTIAL with "1 of 3", openDate cleared, a PARTIAL event with the counts.
//   (12) BD-007 a live day brief with "$450" -> the draft view still answers 200 (coordinator and owner) with no $ figure.
//   (13) BD-008 over 300 drafted changes in a Sydney day -> 429.
//   (14) Which day (3 Dec 2026): a draft for TODAY can't be confirmed without { ackToday: true } (409 DRAFT_IS_TODAY,
//       nothing applied); with it, it applies. (The page's default day is the unit-tested nextWorkingDay /
//       defaultDraftDay in rules.test.ts.)
// Every reply the coordinator gets is money-free.
// WRITES (test copy only, tagged "RC121 <tag>"): four projects, five people, jobs on a Wed / Thu about 160 days ahead
// and one today, drafts (confirmed, discarded, partly confirmed, today's) and their live changes.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { makeContext, noMoney } from "../lib/context.mjs";
import { startServer, stopServer } from "../lib/server.mjs";
import { portInUse } from "../lib/util.mjs";

const at = (d) => new Date(`${d}T00:00:00.000Z`);
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const READERS = ["COORDINATOR", "OWNER"];
const OFFICE_LEADS = ["ADMIN", "ADMIN_PLAIN", "MANAGER", "MANAGER_DIRECTOR", "OPS_AI"]; // BD-009: see that a draft waits, never what's in it
const OTHERS = ["VIEWER", "DIRECTOR", "ACCOUNTS", "TIMESHEETS", "YARD"];
const REFUSED = [...OFFICE_LEADS, ...OTHERS];
const WAITING_KEYS = "applied,by,changes,date,open,status";
const routeFiles = (dir) => {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.name === "route.ts") out.push(f); } };
  if (existsSync(dir)) walk(dir);
  return out;
};


// Everything the board drafts did before 9 Dec 2026, run against a server with BOARD_DRAFTS=on.
async function drafting(t, c) {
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
    for (const k of OTHERS) t.status(await c.get(`/api/board-drafts/summary`, k), 403, `GET the drafts summary as ${k}`);
    for (const k of OFFICE_LEADS) {
      const r = await c.json(`/api/board-drafts/summary`, k);
      t.ok(r.status === 200 && r.body?.full === false, `BD-009: ${k} reads the waiting summary only (200, full:false)`, `got ${r.status} full=${r.body?.full}`);
    }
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
    // Since 6 Dec 2026 (Ilies: "Yes, Alex, live board") he may also change the live board directly - checks/63-coordinator.mjs
    // covers that; here nothing is written live, so the drafting above leaves the board untouched.
    t.status(await c.post("/api/board/sends", "COORDINATOR", { date: D, via: "COPY" }), 403, "the coordinator can never send the day sheet");
    t.ok((await liveState()) === before, "nothing on the live board changed while drafting (jobs, allocations, board history)");

    let v = await view();
    t.ok(v?.draft?.status === "OPEN" && v.changes?.length === 7, "the draft is open with the 7 changes", `status ${v?.draft?.status}, ${v?.changes?.length} changes`);
    const newJob = v?.jobs?.find((j) => j.ref === `draft:${jobSeq}`);
    t.ok(!!newJob && newJob.crew?.some((x) => x.resourceId === L.id), "the drafted job shows on the draft board with Lim on it");
    const raw = [JSON.stringify(v), JSON.stringify((await c.json(`/api/board-drafts/summary`, "COORDINATOR")).body), JSON.stringify((await c.json(`/api/board-drafts/options?date=${D}`, "COORDINATOR")).body)];
    t.ok(raw.every(noMoney), "the coordinator's draft, summary and options replies carry no $ figure");
    t.ok(JSON.stringify(v?.changes ?? []).includes("Date check: Coming back for the strip-out"), "BD-005: the added job shows its date-check reason");
    for (const k of OFFICE_LEADS) {
      const b = (await c.json(`/api/board-drafts/summary?date=${D}`, k)).body;
      const rows = b?.drafts ?? [];
      t.ok(b?.full === false && rows.length === 1 && rows.every((x) => Object.keys(x).sort().join(",") === WAITING_KEYS) && rows[0].changes === 7 && rows[0].open === true
        && !JSON.stringify(b).includes(v?.draft?.id) && !JSON.stringify(b).includes(tag),
        `BD-009: ${k} sees only that a draft waits (date, status, count, who) - no id, no contents`, JSON.stringify(b).slice(0, 200));
      t.status(await c.get(`/api/board-drafts?date=${D}`, k), 403, `BD-009: ${k} still can't open the draft itself`);
    }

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
      t.status(await c.post(`/api/board-drafts/${draftId}/stop`, k, { seen: seenOf(v) }), 403, `stop here as ${k}`);
    }
    t.status(await c.post(`/api/board-drafts/${draftId}/stop`, "OWNER", { seen: seenOf(v) }), 409, "Stop here on a draft that isn't stopped part way is refused");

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

    // ---- (9) BD-006: take back every change, then add one ----
    const t1 = await op({ kind: "SET_BRIEF", jobRef: J2.id, dayBrief: "Third draft first try" });
    t.status(t1, 201, "the coordinator opens a third draft");
    v = await view();
    const d3 = v?.draft?.id;
    t.status(await c.post(`/api/board-drafts/ops/${v?.opIds?.[t1.body?.seq]}/withdraw`, "COORDINATOR", {}), 200, "the coordinator takes back its only change");
    const briefOp = await op({ kind: "SET_BRIEF", jobRef: J1.id, dayBrief: "Third draft brief" });
    t.ok(briefOp.status === 201 && briefOp.body?.seq === t1.body?.seq + 1, "BD-006: a change after taking back every change is saved (201, the next number)", `got ${briefOp.status} seq ${briefOp.body?.seq}`);

    // ---- (10) BD-004: a person made inactive after drafting ----
    const Pia = await person("Pia");
    const piaOp = await op({ kind: "ADD_ASSIGNMENT", jobRef: J1.id, resourceId: Pia.id });
    t.status(piaOp, 201, "the coordinator drafts Pia onto Alpha");
    const timesOp = await op({ kind: "SET_TIMES", jobRef: J1.id, startTime: "6:30am", endTime: "3pm" });
    t.status(timesOp, 201, "the coordinator drafts Alpha's times");
    t.status(await c.post(`/api/board-drafts/${d3}/ready`, "COORDINATOR", {}), 200, "the third draft is ready");
    await db.resource.update({ where: { id: Pia.id }, data: { active: false } });
    const live3 = await liveState();
    v = await view("OWNER");
    const inact = await c.post(`/api/board-drafts/${d3}/confirm`, "OWNER", { seen: seenOf(v) });
    const ib = await inact.json().catch(() => null);
    t.ok(inact.status === 409 && ib?.code === "CLASH" && JSON.stringify(ib?.clashes ?? []).includes("can't go on the board any more"), "BD-004: a person made inactive after drafting -> 409 CLASH", `got ${inact.status} ${ib?.code} ${JSON.stringify(ib?.clashes ?? []).slice(0, 200)}`);
    t.ok((await liveState()) === live3 && !(await db.boardDraftEvent.count({ where: { draftId: d3, kind: "APPLIED" } })), "BD-004: nothing was applied");
    await db.resource.update({ where: { id: Pia.id }, data: { active: true } });

    // ---- (11) BD-001: stopped part way ----
    // Simulate a confirm that applied the first change (the brief) and stopped: the brief is live, one APPLIED event.
    await db.job.update({ where: { id: J1.id }, data: { dayBrief: "Third draft brief" } });
    await db.boardDraftEvent.create({ data: { draftId: d3, kind: "APPLIED", byId: c.users.OWNER.id, by: "RC121", opSeq: briefOp.body?.seq, detail: "{}" } });
    await db.boardDraft.update({ where: { id: d3 }, data: { status: "STOPPED" } });
    v = await view("OWNER");
    t.ok(v?.draft?.status === "STOPPED" && v?.appliedCount === 1 && v?.totalCount === 3, "the owner sees the draft STOPPED, 1 of 3 applied", `${v?.draft?.status} ${v?.appliedCount}/${v?.totalCount}`);
    t.status(await op({ kind: "SET_BRIEF", jobRef: J2.id, dayBrief: "More" }), 409, "BD-001: the coordinator can't add to a stopped draft");
    const cv = await view();
    t.status(await c.post(`/api/board-drafts/ops/${cv?.opIds?.[piaOp.body?.seq]}/withdraw`, "COORDINATOR", {}), 409, "BD-001: the coordinator can't take a change back from a stopped draft");
    const appliedRow = await db.boardDraftOp.findFirst({ where: { draftId: d3, seq: briefOp.body?.seq } });
    t.status(await c.post(`/api/board-drafts/ops/${appliedRow?.id}/withdraw`, "COORDINATOR", {}), 409, "BD-002: a change already on the live board can't be taken back");
    t.status(await c.post(`/api/board-drafts/${d3}/ready`, "COORDINATOR", {}), 409, "BD-001: a stopped draft can't be marked ready again");
    t.status(await c.post(`/api/board-drafts/${d3}/discard`, "OWNER", { seen: seenOf(v), note: "x" }), 409, "BD-001: a stopped draft can't be discarded (part of it is live)");
    t.status(await c.post(`/api/board-drafts/${d3}/send-back`, "OWNER", { seen: seenOf(v), note: "Fix it" }), 409, "BD-001: a stopped draft can't be sent back");
    await db.job.update({ where: { id: J1.id }, data: { startTime: "5am" } }); // a live times change since drafting
    const live4 = await liveState();
    v = await view("OWNER");
    const resume = await c.post(`/api/board-drafts/${d3}/confirm`, "OWNER", { seen: seenOf(v) });
    const rb = await resume.json().catch(() => null);
    t.ok(resume.status === 409 && rb?.code === "CLASH", "BD-001: carrying on after a live times change since drafting -> 409 CLASH", `got ${resume.status} ${rb?.code}`);
    t.ok((await liveState()) === live4 && (await db.boardDraft.findUnique({ where: { id: d3 } }))?.status === "STOPPED", "nothing more applied; the draft stays STOPPED");
    v = await view("OWNER");
    for (const k of [...REFUSED, "COORDINATOR"]) t.status(await c.post(`/api/board-drafts/${d3}/stop`, k, { seen: seenOf(v) }), 403, `stop here as ${k}`);
    t.status(await c.post(`/api/board-drafts/${d3}/stop`, "OWNER", { seen: { status: "STOPPED", updatedAt: "2020-01-01T00:00:00.000Z" } }), 409, "Stop here on a copy the owner didn't see is refused");
    const stopR = await c.post(`/api/board-drafts/${d3}/stop`, "OWNER", { seen: seenOf(v) });
    const sb = await stopR.json().catch(() => null);
    t.ok(stopR.status === 200 && sb?.applied === 1 && sb?.total === 3, "BD-001: Stop here -> 1 of 3", `got ${stopR.status} ${JSON.stringify(sb)}`);
    const pd = await db.boardDraft.findUnique({ where: { id: d3 } });
    t.ok(pd?.status === "PARTIAL" && pd.openDate === null && !!pd.decidedAt, "the draft is PARTIAL and closed");
    const pe = await db.boardDraftEvent.findFirst({ where: { draftId: d3, kind: "PARTIAL" } });
    t.ok(!!pe && /^1 of 3 changes is on the live board$/.test(pe.note ?? "") && JSON.parse(pe.detail ?? "{}").applied === 1, "a PARTIAL event is kept with the applied count", pe?.note ?? "none");
    t.ok(!(await asg(J1.id, Pia.id)), "the changes not applied stay off the live board");
    const after = await view();
    t.ok(!after?.draft && (after?.lastChanges ?? []).some((x) => x.applied) && (after?.lastChanges ?? []).some((x) => !x.applied), "the closed draft still lists its changes, applied and not applied");

    // ---- (12) BD-007: a $ figure on the live board never reaches the coordinator ----
    await db.job.update({ where: { id: J2.id }, data: { dayBrief: "Parking $450 paid by the client" } });
    const mv = await c.json(`/api/board-drafts?date=${D}`, "COORDINATOR");
    t.ok(mv.status === 200 && noMoney(JSON.stringify(mv.body)), "BD-007: the coordinator's draft view answers 200 with the $ figure taken out", `got ${mv.status}`);
    t.status(await c.get(`/api/board-drafts?date=${D}`, "OWNER"), 200, "BD-007: the owner's draft view answers 200 too");

    // ---- (14) a draft for TODAY needs "confirm anyway" (DRAFT_IS_TODAY) ----
    const todayDrafts = await db.boardDraft.count({ where: { date: c.today, openDate: { not: null } } });
    if (todayDrafts) t.note(`the snapshot already has an open draft for today (${c.today}) - (14) skipped`);
    else {
      const JT = await job(P1, c.today);
      const tOp = await c.post("/api/board-drafts/ops", "COORDINATOR", { date: c.today, kind: "SET_BRIEF", jobRef: JT.id, dayBrief: `${tag} today's brief` });
      t.status(tOp, 201, "the coordinator drafts a change on today's board (a server can't tell he meant tomorrow)");
      const tv = (await c.json(`/api/board-drafts?date=${c.today}`, "OWNER")).body;
      const tId = tv?.draft?.id;
      t.status(await c.post(`/api/board-drafts/${tId}/ready`, "COORDINATOR", {}), 200, "today's draft is ready");
      const tv2 = (await c.json(`/api/board-drafts?date=${c.today}`, "OWNER")).body;
      const noAck = await c.post(`/api/board-drafts/${tId}/confirm`, "OWNER", { seen: seenOf(tv2) });
      const na = await noAck.json().catch(() => null);
      t.ok(noAck.status === 409 && na?.code === "DRAFT_IS_TODAY" && /TODAY's board/.test(na?.error ?? ""), "a confirm on today's draft without ackToday -> 409 DRAFT_IS_TODAY", `got ${noAck.status} ${na?.code}`);
      t.ok((await db.job.findUnique({ where: { id: JT.id } }))?.dayBrief == null && !(await db.boardDraftEvent.count({ where: { draftId: tId, kind: "APPLIED" } })), "nothing was applied");
      const withAck = await c.post(`/api/board-drafts/${tId}/confirm`, "OWNER", { seen: seenOf(tv2), ackToday: true });
      const wa = await withAck.json().catch(() => null);
      t.ok(withAck.status === 200 && wa?.applied === 1, "with ackToday: true it applies", `got ${withAck.status} ${JSON.stringify(wa)?.slice(0, 200)}`);
      t.ok((await db.job.findUnique({ where: { id: JT.id } }))?.dayBrief === `${tag} today's brief`, "today's brief is on the live board");
      t.ok(!(await c.post(`/api/board-drafts/${draftId}/confirm`, "OWNER", { seen: seenOf(v), ackToday: true })).ok, "ackToday changes nothing else (a decided draft still can't be confirmed)");
    }

    // ---- (13) BD-008: 300 drafted changes a login a Sydney day ----
    const coord = c.users.COORDINATOR;
    const mine = await db.boardDraftOp.count({ where: { createdById: coord.id, createdAt: { gte: new Date(Date.now() - 3 * 3600_000) } } });
    const fill = Math.max(0, 300 - mine);
    for (let i = 0; i < fill; i += 100) {
      await db.boardDraftOp.createMany({ data: Array.from({ length: Math.min(100, fill - i) }, (_, k) => ({
        draftId: d2, seq: 1000 + i + k, kind: "SET_BRIEF", payload: "{}", basedOn: "{}", createdById: coord.id, createdBy: `${tag} cap`, withdrawnAt: new Date(),
      })) });
    }
    const capped = await op({ kind: "SET_BRIEF", jobRef: J2.id, dayBrief: "One too many" });
    t.status(capped.status, 429, "BD-008: over 300 drafted changes today -> 429");

    // ---- (7) append-only ----
    const src = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };
    const libSrc = ["src/lib/boardDraft/store.ts", "src/lib/boardDraft/rules.ts", "src/lib/boardDraft/guard.ts"].map(src).join("\n");
    const routes = routeFiles(path.join(c.p.appDir, "src", "app", "api", "board-drafts"));
    const all = libSrc + routes.map((f) => readFileSync(f, "utf8")).join("\n");
    t.ok(!/boardDraft(Op|Event)?\.(delete|deleteMany)\b/.test(all), "no code deletes a draft, a change or an event");
    t.ok(!/boardDraftEvent\.(update|updateMany|upsert)\b/.test(all), "no code changes an event");
    const opUpdates = [...libSrc.matchAll(/boardDraftOp\.(update|updateMany)\(([^;]*)/g)].map((m) => m[2]);
    t.ok(opUpdates.every((s) => /data:\s*\{\s*withdrawnAt/.test(s)), "a change row is only ever updated to set withdrawnAt", `${opUpdates.length} update(s)`);
    t.ok(routes.length >= 10 && routes.every((f) => !/export\s+const\s+DELETE\b/.test(readFileSync(f, "utf8"))), "no DELETE route under /api/board-drafts", `${routes.length} route files`);

    // ---- (8) kill switch ----
    t.ok(routes.every((f) => /draftGuard\(/.test(readFileSync(f, "utf8"))), "every board-draft route goes through draftGuard");
    const g = src("src/lib/boardDraft/guard.ts");
    const offAt = g.indexOf("if (draftsOff()) return { denied: NextResponse.json({ error: OFF_TEXT, off: true }, { status: 503 }) }");
    t.ok(offAt > 0 && offAt > g.indexOf("status: 401") && offAt > g.indexOf("status: 403"), "draftGuard answers 503 when off - after the login checks (401 / 403 first)");
    t.ok(/env\[DRAFT_SWITCH\][^\n]*!== "on"/.test(src("src/lib/boardDraft/rules.ts")) && /DRAFT_SWITCH = "BOARD_DRAFTS"/.test(src("src/lib/boardDraft/rules.ts")), "the switch: off unless BOARD_DRAFTS=on");
}

export default {
  id: "board-drafts", title: "Board drafts: OFF by default (503, tab / card / banner gone); with BOARD_DRAFTS=on - coordinator drafts, owner alone confirms / sends back / discards; nothing live until confirmed, all-or-nothing on clashes, append-only, money-free",
  writes: true, timeoutMs: 900_000,
  applies: (c) => c.hasPath("src/lib/boardDraft/store.ts") || "needs lib/boardDraft/store.ts",
  async run(t, c) {
    const db = c.db;
    if (!db?.boardDraft) return t.block("no BoardDraft table on the test copy");
    for (const k of [...READERS, ...REFUSED]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const src = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };

    // ---- (0) switched off: the main test server runs without BOARD_DRAFTS ----
    const D0 = addDays(c.today, 150);
    const draftsBefore = await db.boardDraft.count(), opsBefore = await db.boardDraftOp.count();
    for (const pth of [`/api/board-drafts?date=${D0}`, "/api/board-drafts/summary", `/api/board-drafts/options?date=${D0}`]) {
      for (const k of READERS) {
        const r = await c.json(pth, k);
        t.ok(r.status === 503 && r.body?.off === true, `off: GET ${pth.split("?")[0]} as ${k} -> 503 { off: true }`, `got ${r.status}`);
      }
      t.status(await c.get(pth, null), 401, `off: GET ${pth.split("?")[0]} with no login is still 401`);
      for (const k of OTHERS) t.status(await c.get(pth, k), 403, `off: GET ${pth.split("?")[0]} as ${k} is still 403`);
    }
    for (const k of OFFICE_LEADS) {
      const r = await c.json("/api/board-drafts/summary", k);
      t.ok(r.status === 503, `off: the waiting summary as ${k} -> 503 (no banner / Export warning to show)`, `got ${r.status}`);
    }
    const offOp = await c.post("/api/board-drafts/ops", "COORDINATOR", { date: D0, kind: "SET_BRIEF", jobRef: "x", dayBrief: "x" });
    t.status(offOp, 503, "off: the coordinator can't draft a change (503)");
    t.status(await c.post("/api/board-drafts/ops", "MANAGER", { date: D0 }), 403, "off: a Manager drafting is still 403");
    t.ok((await db.boardDraft.count()) === draftsBefore && (await db.boardDraftOp.count()) === opsBefore, "off: nothing written");
    const roles = src("src/lib/roles.ts");
    const pagesBlock = roles.slice(roles.indexOf("COORDINATOR_PAGES"), roles.indexOf("] as const", roles.indexOf("COORDINATOR_PAGES")));
    t.ok(pagesBlock.length > 0 && !/^\s*"\/board-draft"/m.test(pagesBlock), "the coordinator's pages no longer include /board-draft (lib/roles.ts)");
    t.ok(!/href: "\/board-draft"/.test(src("src/components/TopNav.tsx")), "no Board drafts item in the coordinator's nav");
    const dash = src("src/app/coordinator/page.tsx");
    t.ok(!/BoardDraftCard|"\/board-draft"/.test(dash), "no Board drafts tile or card on the coordinator's dashboard");
    t.ok(!/DraftWaiting|draftWaiting/.test(src("src/components/Board.tsx").replace(/\/\/[^\n]*/g, "")), "the board no longer shows the draft banner or the Export warning");
    t.ok(c.hasPath("src/components/boardDraft/BoardDraftPage.tsx") && c.hasPath("src/app/board-draft/page.tsx"), "the code is kept (page and components)");

    // ---- with BOARD_DRAFTS=on: a second test server on the same test copy ----
    let port = c.port + 23;
    while (await portInUse(port)) port++;
    const srv = await startServer({ ...c.p, serverLog: path.join(path.dirname(c.p.serverLog), "server-drafts-on.log") }, { ...c.childEnv, BOARD_DRAFTS: "on" }, port);
    try {
      if (srv.error) return t.block(`second server (BOARD_DRAFTS=on): ${srv.error}`);
      const on = await c2json(srv.base, c);
      const probe = await on.json(`/api/board-drafts?date=${D0}`, "COORDINATOR");
      t.ok(probe.status === 200, "BOARD_DRAFTS=on brings the routes back (200 for the coordinator)", `got ${probe.status}`);
      await drafting(t, on);
    } finally {
      await stopServer(srv, port);
    }
  },
};

// The check's context, bound to the second server (its own logins / cookies; the same test copy, users and links).
async function c2json(base, c) {
  const port = Number(new URL(base).port);
  return Object.assign(makeContext({ base, p: c.p, db: c.db, users: c.users, links: c.links, port, options: c.options }), { childEnv: c.childEnv, pre: c.pre });
}
