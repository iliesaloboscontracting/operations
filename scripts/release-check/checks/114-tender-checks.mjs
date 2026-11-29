// Tender register checks (Ilies, 28 Nov 2026: "approve tender checks"; src/lib/findings/tenderRules.ts) - LCI findings
// from Estimating's tenders-board.v1. Estimating isn't running in the release check, so a FAKE one answers on
// 127.0.0.1 (a stub in this process: the board, the key checked, every request recorded). The findings layer runs in a
// tsx child against the test copy with ESTIMATING_URL = the stub and a throwaway BOARD_SECRET (the test server itself
// has no key - its own engine runs leave these findings alone, as when Estimating is off).
//   (1) Wiring: loadSignals() (read-only) asks the stub once, GET only, with the key, for from = 1 Jan last year and
//       to = a year ahead, and turns the fake board into all five kinds; the feed's values and the "$" typed into a
//       tender's name are nowhere in them.
//   (2) Raised: the engine's plan (tender findings only, the real planRun / applyOps) opens T1-T5 - HIGH / MEDIUM x3 /
//       INFO, audience COMMERCIAL, linking to Directors -> Tenders - and asks for no phone alert (alertsDue empty).
//   (3) Skipped, not closed: Estimating down (nothing listening), answering 503, the wrong schema, the key unset -
//       loadSignals lists all five as not checked and the plan touches none of them (rows byte-for-byte unchanged).
//   (4) Who sees them: the owner / Admin (ticked) / Admin (plain) / Manager / Manager with the tick get them on the
//       Needs attention card (INFO under data gaps), each "Fix" link one they can open (Directors -> Tenders with
//       director access, /estimating for a plain Admin, none for a Manager); the coordinator's card never; VIEWER /
//       ACCOUNTS / YARD / TIMESHEETS / DIRECTOR have no card (403). The Directors overview lists them for the owner,
//       the ticked Admin / Manager and a DIRECTOR login (Manager / plain Admin 403); a DIRECTOR reads one and comments
//       (200), the coordinator / accounts / yard / viewer get 404. No "$", no fake value, in any of those replies.
//   (5) Closed when fixed: the stub's board fixed -> T5 (INFO) closes on the next run, T1-T4 are marked cleared; a
//       clear day later (signalClearedAt moved back on the copy) they close themselves - AUTO_RESOLVED by System.
//   (6) Kill switch: LCI_RULES_OFF with all five codes - Estimating isn't asked and all five are not checked; one code
//       off - only that one is missing.
//   (7) No write to Estimating (the stub saw GETs only; no write call in the rules / loader source); no outbound call.
// WRITES on the test copy: the tender findings raised here and their events (all closed at the end - nothing deleted).
import http from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";

const KINDS = ["TENDER_OVERDUE", "TENDER_DUE_SOON_UNASSIGNED", "TENDER_DUE_SOON_NOT_STARTED", "TENDER_DUPLICATE_NUMBER", "TENDER_NO_DUE_DATE"];
const ALL_KINDS = [...KINDS, "TENDER_REVIEW_QUEUE", "TENDER_SUBMITTED_NO_OUTCOME"]; // + T6 / T7 (29 Nov 2026)
const OPENISH = ["OPEN", "ACKNOWLEDGED", "ACTIONED"];
const netLines = (c) => { try { return readFileSync(c.p.netLog, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const lines = (card) => [...(card?.top ?? []), ...(card?.more ?? [])].flatMap((e) => (e.kind === "ONE" ? [e.line] : e.items ?? []));

export default {
  id: "tender-checks", title: "Tender checks: raised from a fake Estimating board, no money, never pushed, skipped (not closed) when it's down, who sees them, closed when fixed",
  writes: true, timeoutMs: 900_000,
  applies: (c) => c.hasPath("src/lib/findings/tenderRules.ts") || "needs lib/findings/tenderRules.ts",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    for (const k of ["OWNER", "ADMIN", "ADMIN_PLAIN", "MANAGER", "MANAGER_DIRECTOR", "COORDINATOR", "VIEWER", "ACCOUNTS", "TIMESHEETS", "YARD", "DIRECTOR"]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
    if (!existsSync(tsxCli) || !c.p.files) return t.block("no tsx in the candidate's node_modules - the findings layer couldn't be run");
    const net0 = netLines(c);
    const tag = randomBytes(3).toString("hex").toUpperCase();
    const today = c.today;
    const SECRET = randomBytes(24).toString("base64url");
    const VALUE = 1234567, SUBMITTED = 7654321;

    // ---- the fake board ----
    const T = (id, x) => ({ id: `rc114-${tag}-${id}`, version: 1, quoteNo: `RC${tag}-${id}`, name: `RC114 ${tag} ${id}`, client: "Release check", status: "received",
      receivedDate: addDays(today, -2), dueDate: null, assignee: null, valueEstimate: VALUE, submittedValue: SUBMITTED, folderUrl: "", portalUrl: "", ...x });
    const problems = () => [
      T("late", { name: `RC114 ${tag} late $5,000 fitout`, dueDate: addDays(today, -3) }), // T1 (and a "$" in its name)
      T("soon", { dueDate: today }), // T2: due today, nobody assigned
      T("slow", { dueDate: today, assignee: "rc-person" }), // T3: due today, assigned, not started
      T("dupa", { quoteNo: `RC${tag}-DUP`, dueDate: addDays(today, 40) }), T("dupb", { quoteNo: `rc${tag.toLowerCase()}-dup `, status: "lost", dueDate: addDays(today, -60) }), // T4
      T("nodate", { receivedDate: addDays(today, -20) }), // T5
      T("snz", { dueDate: addDays(today, -4) }), T("dn", { dueDate: addDays(today, -5) }), // two more T1s: a Manager snoozes / marks done (TC-001 B)
    ];
    // T6 / T7 (29 Nov 2026): a register with a review queue and old submitted tenders - every row has a due date ahead, so
    // only the two summaries fire. "summaryFixed": reviewed (needsReview false) and decided (won).
    const summary = (fixedUp = false) => [
      ...Array.from({ length: 12 }, (_, i) => T(`rq${String(i).padStart(2, "0")}`, { name: `RC114 ${tag} review $${i}000 job ${i}`, dueDate: addDays(today, 30),
        needsReview: !fixedUp, needsReviewSince: fixedUp ? null : addDays(today, -20 + i) })), // 4-20 days waiting
      T("rq3d", { dueDate: addDays(today, 30), needsReview: !fixedUp, needsReviewSince: fixedUp ? null : addDays(today, -3) }), // exactly 3 days - not counted
      ...Array.from({ length: 3 }, (_, i) => T(`sb${i}`, { status: fixedUp ? "won" : "submitted", dueDate: addDays(today, -90), submittedDate: addDays(today, -70 - i) })),
      T("sb60", { status: "submitted", dueDate: addDays(today, -70), submittedDate: addDays(today, -60) }), // exactly 60 days - not counted
      T("sbnone", { status: "submitted", dueDate: addDays(today, -70), submittedDate: null }), // no submittedDate - not counted
    ];
    const fixed = () => [
      T("late", { name: `RC114 ${tag} late $5,000 fitout`, dueDate: addDays(today, -3), status: "submitted" }),
      T("soon", { dueDate: today, assignee: "rc-person", status: "estimating" }),
      T("slow", { dueDate: today, assignee: "rc-person", status: "estimating" }),
      T("dupa", { quoteNo: `RC${tag}-DUP`, dueDate: addDays(today, 40) }), T("dupb", { quoteNo: `RC${tag}-DUP2`, status: "lost", dueDate: addDays(today, -60) }),
      T("nodate", { receivedDate: addDays(today, -20), dueDate: addDays(today, 30) }),
      T("snz", { dueDate: addDays(today, -4), status: "submitted" }), T("dn", { dueDate: addDays(today, -5), status: "submitted" }),
    ];
    let mode = "problems";
    const seen = [];
    const server = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      seen.push({ method: req.method, path: u.pathname, from: u.searchParams.get("from"), to: u.searchParams.get("to"), key: req.headers["x-lobos-board"] === SECRET });
      const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
      if (u.pathname !== "/api/tenders-board" || req.method !== "GET") return send(404, { error: "not here" });
      if (req.headers["x-lobos-board"] !== SECRET) return send(403, { error: "key", code: "board-key" });
      if (mode === "503") return send(503, { error: "busy" });
      if (mode === "bad") return send(200, { schema_version: "tenders-board.v0", tenders: problems() });
      send(200, {
        schema_version: "tenders-board.v1", generated_at: new Date().toISOString(), as_at: today, period: { from: u.searchParams.get("from"), to: u.searchParams.get("to") },
        routing: { configured: true, people: [{ key: "rc-person", name: `RC Person ${tag}`, scope: "test" }] },
        counts: {}, byPerson: {}, bySource: {}, byWeek: [], values_ex_gst: { submitted: SUBMITTED, won: null, openPipeline: VALUE },
        tenders: mode === "fixed" ? fixed() : mode === "summary" ? summary() : mode === "summaryFixed" ? summary(true) : problems(),
      });
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const STUB = `http://127.0.0.1:${server.address().port}`;
    const guard = path.join(c.p.appDir, "scripts", "release-check", "lib", "outbound-guard.cjs");
    const fileUrl = (rel) => "file:///" + path.join(c.p.appDir, ...rel.split("/")).split(path.sep).join("/");

    // One run of the findings layer in a tsx child: loadSignals (read-only) + the engine's plan for the tender findings.
    // Async on purpose: the stub answers from THIS process, so the child must not block its event loop.
    const runChild = async (name, { url = STUB, key = SECRET, off = "", write = true } = {}) => {
      const script = path.join(c.p.files, `rc114-${name}-${tag}.mts`);
      writeFileSync(script, [
        `const { loadSignals } = await import(${JSON.stringify(fileUrl("src/lib/findings/load.ts"))});`,
        `const { latestByKey, planRun, alertsDue } = await import(${JSON.stringify(fileUrl("src/lib/findings/engine.ts"))});`,
        `const { applyOps } = await import(${JSON.stringify(fileUrl("src/lib/findings/apply.ts"))});`,
        `const { TENDER_KINDS } = await import(${JSON.stringify(fileUrl("src/lib/findings/config.ts"))});`,
        `const { prisma } = await import(${JSON.stringify(fileUrl("src/lib/prisma.ts"))});`,
        `const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });`,
        `const { signals, notChecked, today } = await loadSignals();`,
        `const mine = signals.filter((s) => TENDER_KINDS.includes(s.kind));`,
        `const rows = await prisma.finding.findMany({ where: { ruleCode: { in: [...TENDER_KINDS] } }, select: { id: true, dedupeKey: true, ruleCode: true, severity: true, status: true, currentValue: true, signalClearedAt: true, clearRuns: true, resolvedWhileFiring: true, resolvedAt: true, verifiedAt: true, dismissKind: true, suppressUntil: true, seenCount: true, createdAt: true, audience: true, outcomeResult: true } });`,
        `const now = new Date();`,
        `const ops = planRun(mine, latestByKey(rows), { now, today, sydneyDay: (d) => fmt.format(d) }, notChecked);`,
        `const written = ${write ? "await prisma.$transaction(async (tx) => applyOps(tx, ops, now), { timeout: 60000 })" : "[]"};`,
        `console.log("RESULT " + JSON.stringify({ today, signals: mine, notChecked: notChecked.filter((k) => TENDER_KINDS.includes(k)), ops: ops.length, opKeys: ops.map((o) => o.key), alerts: alertsDue(written, true).length, wantAlert: ops.filter((o) => o.alert).length }));`,
        `await prisma.$disconnect(); process.exit(0);`,
      ].join("\n"));
      const env = { ...process.env, ...(c.childEnv ?? {}), ESTIMATING_URL: url, NODE_OPTIONS: `--require ${JSON.stringify(guard)}`, RELEASE_CHECK_NET_LOG: c.p.netLog, LCI_RULES_OFF: off };
      if (key) env.BOARD_SECRET = key; else delete env.BOARD_SECRET;
      let out = "";
      try { out = (await promisify(execFile)(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env, encoding: "utf8", timeout: 240_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true })).stdout; }
      catch (e) { out = String(e?.stdout ?? "") + String(e?.stderr ?? ""); }
      try { return JSON.parse(out.split("\n").find((l) => l.startsWith("RESULT "))?.slice(7) ?? "null"); } catch { return null; }
    };
    const ours = () => db.finding.findMany({ where: { ruleCode: { in: KINDS }, subjectName: { contains: tag } }, orderBy: { ruleCode: "asc" } });
    const snapshotOf = async () => JSON.stringify(await ours());
    const raisedIds = [], seededIds = [];

    try {
      // ---- (1) + (2) raised ----
      const r1 = await runChild("raise");
      if (!t.ok(!!r1, "the findings layer ran against the fake board")) return;
      const boardCalls = seen.filter((s) => s.path === "/api/tenders-board");
      t.ok(boardCalls.length === 1 && boardCalls[0].key, "loadSignals asked the board once, with the key", JSON.stringify(boardCalls));
      const year = Number(today.slice(0, 4));
      t.ok(boardCalls[0]?.from === `${year - 1}-01-01` && boardCalls[0]?.to === addDays(today, 366), "...for every open tender plus the closed ones since 1 January last year", JSON.stringify(boardCalls[0]));
      const kindsSeen = [...new Set(r1.signals.map((s) => s.kind))].sort();
      t.ok(JSON.stringify(kindsSeen) === JSON.stringify([...KINDS].sort()), "all five kinds raised from the fake board", JSON.stringify(kindsSeen));
      t.ok(r1.notChecked.length === 0, "nothing listed as not checked when the board answered", JSON.stringify(r1.notChecked));
      const sev = Object.fromEntries(r1.signals.map((s) => [s.kind, s.severity]));
      t.ok(sev.TENDER_OVERDUE === "HIGH" && sev.TENDER_DUE_SOON_UNASSIGNED === "MEDIUM" && sev.TENDER_DUE_SOON_NOT_STARTED === "MEDIUM" && sev.TENDER_DUPLICATE_NUMBER === "MEDIUM" && sev.TENDER_NO_DUE_DATE === "INFO", "severities HIGH / MEDIUM x3 / INFO", JSON.stringify(sev));
      t.ok(r1.signals.every((s) => s.audience === "COMMERCIAL" && s.href === "/directors/tenders" && s.projectId === null), "audience COMMERCIAL, linking to Directors -> Tenders");
      const sigText = JSON.stringify(r1.signals);
      t.ok(!sigText.includes("$") && noMoney(sigText) && !sigText.includes(String(VALUE)) && !sigText.includes(String(SUBMITTED)) && !/valueEstimate|submittedValue/.test(sigText), "no $ and no feed value anywhere in the findings (the $ in a name taken out)");
      t.ok(r1.wantAlert === 0 && r1.alerts === 0, "no phone alert asked for or due");
      const after1 = await ours();
      raisedIds.push(...after1.map((f) => f.id));
      const sid = (x) => `rc114-${tag}-${x}`;
      const bySubject = Object.fromEntries(after1.map((f) => [f.subjectId, f]));
      const EXTRA = new Set([bySubject[sid("snz")]?.id, bySubject[sid("dn")]?.id]);
      const mainIds = after1.filter((f) => !EXTRA.has(f.id)).map((f) => f.id);
      t.ok(after1.length === 7 && after1.every((f) => f.status === "OPEN") && mainIds.length === 5, `seven tender findings open on the copy - the five kinds plus two more overdue (${after1.length})`);
      t.ok(after1.every((f) => noMoney(`${f.title} ${f.currentValue} ${f.subjectName}`) && !`${f.title}${f.currentValue}`.includes("$")), "no $ in what was stored");

      // ---- (3) skipped, not closed ----
      mode = "fixed"; // even with the problems fixed, a run that can't read the board must not touch them
      const base = await snapshotOf();
      for (const [label, opts, m] of [["down", { url: "http://127.0.0.1:9" }, "fixed"], ["503", {}, "503"], ["bad format", {}, "bad"], ["key unset", { key: null }, "fixed"]]) {
        mode = m;
        const r = await runChild(`skip-${label.replace(/\s/g, "")}`, opts);
        t.ok(!!r && KINDS.every((k) => r.notChecked.includes(k)) && r.signals.length === 0, `Estimating ${label}: all five not checked, none raised`, JSON.stringify(r && { nc: r.notChecked, n: r.signals.length }));
        t.ok(!!r && r.ops === 0, `Estimating ${label}: the engine plans nothing for the tender findings`, JSON.stringify(r?.opKeys));
        t.ok((await snapshotOf()) === base, `Estimating ${label}: the open findings are left exactly as they were (not cleared, not closed)`);
      }

      // ---- (4) who sees them ----
      const ids = new Set(after1.map((f) => f.id));
      const want = { OWNER: "/directors/tenders", ADMIN: "/directors/tenders", MANAGER_DIRECTOR: "/directors/tenders", ADMIN_PLAIN: "/estimating", MANAGER: null };
      for (const [who, href] of Object.entries(want)) {
        const r = await c.json("/api/findings/card", who);
        const mineL = lines(r.body).filter((l) => ids.has(l.id));
        const gaps = (r.body?.dataGaps ?? []).filter((l) => ids.has(l.id));
        t.ok(r.status === 200 && mineL.length === 6 && gaps.length === 1 && gaps[0].rule === "TENDER_NO_DUE_DATE", `${who}: the six tender lines on the card, the no-due-date one under data gaps`, JSON.stringify({ s: r.status, n: mineL.length, g: gaps.length }));
        t.ok([...mineL, ...gaps].every((l) => l.href === href), `${who}: each Fix link is one they can open (${href ?? "none"})`, JSON.stringify([...mineL, ...gaps].map((l) => l.href)));
        const mineText = JSON.stringify([...mineL, ...gaps]);
        t.ok(noMoney(mineText) && !mineText.includes("$") && !JSON.stringify(r.body).includes(String(VALUE)) && !JSON.stringify(r.body).includes(String(SUBMITTED)), `${who}: no money in the tender lines (and no feed value anywhere on the card)`);
      }
      const co = await c.json("/api/findings/card", "COORDINATOR");
      t.ok(co.status === 200 && ![...lines(co.body), ...(co.body?.dataGaps ?? [])].some((l) => ids.has(l.id) || KINDS.includes(l.rule)), "the coordinator's card never has them");
      for (const who of ["VIEWER", "ACCOUNTS", "YARD", "TIMESHEETS", "DIRECTOR"]) t.status(await c.json("/api/findings/card", who), 403, `${who}: no card`);
      for (const who of ["OWNER", "ADMIN", "MANAGER_DIRECTOR", "DIRECTOR"]) {
        const ov = await c.json("/api/directors/overview", who);
        const df = (ov.body?.findings ?? []).filter((f) => ids.has(f.id));
        t.ok(ov.status === 200 && df.length === 7, `${who}: the Directors overview lists all seven`, JSON.stringify({ s: ov.status, n: df.length }));
        t.ok(noMoney(JSON.stringify(df)) && !JSON.stringify(df).includes("$"), `${who}: no money in them there`);
      }
      for (const who of ["MANAGER", "ADMIN_PLAIN"]) t.status(await c.json("/api/directors/overview", who), 403, `${who}: no Directors overview`);
      const one = bySubject[sid("late")];
      const d = await c.json(`/api/findings/${one.id}`, "DIRECTOR");
      t.ok(d.status === 200 && d.body?.canAct === true, "a DIRECTOR login reads one and may act on it", JSON.stringify({ s: d.status, a: d.body?.canAct }));
      t.ok(noMoney(JSON.stringify(d.body)) && !JSON.stringify(d.body).includes(String(VALUE)) && !JSON.stringify(d.body).includes(String(SUBMITTED)), "...with no money in the detail, its evidence or its history");
      t.status(await c.post(`/api/findings/${one.id}`, "DIRECTOR", { action: "COMMENT", note: "Release check: chasing the estimator" }), 200, "a DIRECTOR comments on it");
      const m = await c.json(`/api/findings/${one.id}`, "MANAGER");
      t.ok(m.status === 200 && m.body?.canAct === true, "a Manager reads it and may act on it (Operations card)");
      for (const who of ["COORDINATOR", "ACCOUNTS", "YARD", "VIEWER", "TIMESHEETS"]) t.status(await c.json(`/api/findings/${one.id}`, who), 404, `${who}: can't read it`);
      t.status(await c.post(`/api/findings/${one.id}`, "COORDINATOR", { action: "DISMISS", kind: "ACCEPTED_RISK", reason: "x", until: addDays(today, 3) }), 404, "the coordinator can't snooze it");

      // ---- TC-001 C: the Building Agent login reads them but never changes one ----
      if (c.users.OPS_AI) {
        const before = JSON.stringify(await db.finding.findUnique({ where: { id: one.id } }));
        const evBefore = await db.findingEvent.count({ where: { findingId: one.id } });
        const ag = await c.json("/api/findings/card", "OPS_AI");
        const agLines = [...lines(ag.body), ...(ag.body?.dataGaps ?? [])].filter((l) => ids.has(l.id));
        t.ok(ag.status === 200 && agLines.length === 7 && agLines.every((l) => l.canAct === false), "TC-001 C: the Building Agent sees the tender lines with no Done / Snooze", JSON.stringify({ s: ag.status, n: agLines.length }));
        const agd = await c.json(`/api/findings/${one.id}`, "OPS_AI");
        t.ok(agd.status === 200 && agd.body?.canAct === false, "...reads one, and may not act on it");
        for (const [label, body] of [["Done", { action: "RESOLVE", note: "rc agent" }], ["Snooze", { action: "DISMISS", kind: "ACCEPTED_RISK", reason: "rc agent", until: addDays(today, 3) }],
          ["false alarm", { action: "DISMISS", kind: "FALSE_ALARM", reason: "rc agent" }], ["acknowledge", { action: "ACKNOWLEDGE" }], ["comment", { action: "COMMENT", note: "rc agent" }]]) {
          t.status(await c.post(`/api/findings/${one.id}`, "OPS_AI", body), 403, `TC-001 C: Building Agent ${label} on a tender finding`);
        }
        t.status(await c.post(`/api/findings/${one.id}/queries`, "OPS_AI", { question: "rc agent asking", userId: c.users.DIRECTOR.id }), 403, "TC-001 C: Building Agent query on a tender finding");
        t.ok(JSON.stringify(await db.finding.findUnique({ where: { id: one.id } })) === before && (await db.findingEvent.count({ where: { findingId: one.id } })) === evBefore, "...and nothing changed (the finding and its history as they were)");
      } else t.note("no OPS_AI test login - the Building Agent walls weren't exercised");

      // ---- TC-001 B: closed by a Manager while still true -> still on the Directors overview, marked ----
      const snz = bySubject[sid("snz")], dn = bySubject[sid("dn")];
      t.status(await c.post(`/api/findings/${snz.id}`, "MANAGER", { action: "DISMISS", kind: "ACCEPTED_RISK", reason: "Release check: waiting on the builder", until: addDays(today, 3) }), 200, "a Manager snoozes a tender finding (still allowed)");
      t.status(await c.post(`/api/findings/${dn.id}`, "MANAGER", { action: "RESOLVE", note: "Release check: chased it" }), 200, "a Manager marks one Done while it's still overdue");
      const mgrName = (await db.user.findUnique({ where: { id: c.users.MANAGER.id }, select: { name: true } }))?.name ?? "";
      for (const who of ["OWNER", "DIRECTOR"]) {
        const ov = await c.json("/api/directors/overview", who);
        const s1 = (ov.body?.findings ?? []).find((f) => f.id === snz.id), d1 = (ov.body?.findings ?? []).find((f) => f.id === dn.id);
        t.ok(s1?.stillShowing === `Snoozed by ${mgrName} until ${addDays(today, 3)} - still overdue`, `${who}: the snoozed one is still on the Directors overview, marked`, JSON.stringify(s1?.stillShowing));
        t.ok(d1?.stillShowing === `Done by ${mgrName} - still overdue`, `${who}: the Done one too, marked`, JSON.stringify(d1?.stillShowing));
        t.ok(!(ov.body?.findings ?? []).some((f) => f.stillShowing && !KINDS.includes(f.ruleCode)), `${who}: only both-screens kinds are kept that way`);
      }

      // ---- TC-005: the other walls over HTTP ----
      const seed = (k, ruleCode, audience, severity) => db.finding.create({ data: {
        ruleCode, subjectType: "RESOURCE", subjectId: `rc114-${tag}-${k}`, subjectName: `RC114 ${tag} ${k}`, dedupeKey: `${ruleCode}:RESOURCE:rc114-${tag}-${k}`, openKey: `${ruleCode}:RESOURCE:rc114-${tag}-${k}`,
        severity, audience, title: `RC114 ${tag} ${k}`, href: "/command", status: "OPEN", createdBy: "release-check" } });
      const opsF = await seed("ops", "NO_SUPERVISOR", "OPERATIONAL", "MEDIUM"), dirF = await seed("dir", "COST_VS_CONTRACT", "COMMERCIAL", "MEDIUM");
      seededIds.push(opsF.id, dirF.id);
      t.status(await c.json(`/api/findings/${opsF.id}`, "DIRECTOR"), 404, "TC-005: a DIRECTOR login can't read an Operations-screen finding (NO_SUPERVISOR)");
      t.status(await c.post(`/api/findings/${opsF.id}`, "DIRECTOR", { action: "COMMENT", note: "rc director" }), [403, 404], "TC-005: ...nor act on it (refused)");
      t.status(await c.post(`/api/findings/${dirF.id}`, "MANAGER", { action: "RESOLVE", note: "rc manager" }), 403, "TC-005: a Manager can't act on a Directors-only finding (COST_VS_CONTRACT)");
      const unchanged = await db.finding.findMany({ where: { id: { in: [opsF.id, dirF.id] } }, select: { status: true } });
      t.ok(unchanged.every((f) => f.status === "OPEN"), "...and both are as they were");

      // ---- (6) kill switch (read-only runs) ----
      mode = "problems";
      const before6 = seen.filter((s) => s.path === "/api/tenders-board").length;
      const k1 = await runChild("off-all", { off: ALL_KINDS.join(","), write: false });
      t.ok(!!k1 && k1.signals.length === 0 && ALL_KINDS.every((k) => k1.notChecked.includes(k)), "LCI_RULES_OFF with all seven: none raised, all left as they are", JSON.stringify(k1 && { n: k1.signals.length, nc: k1.notChecked }));
      t.ok(seen.filter((s) => s.path === "/api/tenders-board").length === before6, "...and Estimating isn't asked");
      const k2 = await runChild("off-one", { off: "tender_duplicate_number", write: false });
      t.ok(!!k2 && !k2.signals.some((s) => s.kind === "TENDER_DUPLICATE_NUMBER") && k2.signals.some((s) => s.kind === "TENDER_OVERDUE") && k2.notChecked.includes("TENDER_DUPLICATE_NUMBER"), "one code off: only that one is missing");

      // ---- (5) closed when fixed ----
      mode = "fixed";
      const r5 = await runChild("fixed");
      t.ok(!!r5 && r5.signals.filter((s) => s.subject.name.includes(tag)).length === 0, "the fixed board raises nothing");
      const after5 = Object.fromEntries((await ours()).filter((f) => mainIds.includes(f.id)).map((f) => [f.ruleCode, f]));
      const ov5 = await c.json("/api/directors/overview", "OWNER");
      t.ok(!(ov5.body?.findings ?? []).some((f) => EXTRA.has(f.id)), "TC-001 B: once the rule stops firing, the snoozed / Done ones drop off the Directors overview");
      t.ok(after5.TENDER_NO_DUE_DATE?.status === "RESOLVED" && after5.TENDER_NO_DUE_DATE?.resolvedBy === "System", "T5 (INFO) closes itself on the next run");
      t.ok(KINDS.filter((k) => k !== "TENDER_NO_DUE_DATE").every((k) => OPENISH.includes(after5[k]?.status) && after5[k]?.signalClearedAt), "T1-T4 are marked cleared (they close after one clear day)", JSON.stringify(Object.values(after5).map((f) => [f.ruleCode, f.status, !!f.signalClearedAt])));
      // A clear day passes (on the copy): the cleared-at day moved back two days.
      await db.finding.updateMany({ where: { id: { in: mainIds }, status: { in: OPENISH } }, data: { signalClearedAt: new Date(Date.now() - 2 * 86_400_000) } });
      const r6 = await runChild("closed");
      t.ok(!!r6 && r6.alerts === 0, "no alert on closing either");
      const after6 = (await ours()).filter((f) => mainIds.includes(f.id));
      t.ok(after6.every((f) => ["RESOLVED", "VERIFIED"].includes(f.status) && f.resolvedBy === "System"), "all five closed themselves (Resolved by System)", JSON.stringify(after6.map((f) => [f.ruleCode, f.status, f.resolvedBy])));
      const ev = await db.findingEvent.findMany({ where: { findingId: { in: mainIds }, action: "AUTO_RESOLVED" }, select: { findingId: true, by: true, note: true } });
      t.ok(new Set(ev.map((e) => e.findingId)).size === 5 && ev.every((e) => e.by === "System" && /rule no longer fires/.test(e.note ?? "")), "each with an AUTO_RESOLVED System event: the rule no longer fires");
      t.ok(!ev.some((e) => /past|lapsed/i.test(e.note ?? "")), "fixed, not lapsed");

      // ---- T6 / T7 (29 Nov 2026): ONE summary each, not one per tender ----
      const SUMS = ["TENDER_REVIEW_QUEUE", "TENDER_SUBMITTED_NO_OUTCOME"];
      const sums = async () => Object.fromEntries((await db.finding.findMany({ where: { ruleCode: { in: SUMS } }, include: { evidence: true } })).map((f) => [f.ruleCode, f]));
      mode = "summary";
      const q1 = await runChild("summary");
      const sumSigs = (q1?.signals ?? []).filter((s) => SUMS.includes(s.kind));
      t.ok(sumSigs.length === 2 && (q1?.signals ?? []).filter((s) => !SUMS.includes(s.kind)).length === 0, "T6 / T7: exactly two summary findings from the register, nothing per tender", JSON.stringify((q1?.signals ?? []).map((s) => s.kind)));
      const qS = sumSigs.find((s) => s.kind === "TENDER_REVIEW_QUEUE"), wS = sumSigs.find((s) => s.kind === "TENDER_SUBMITTED_NO_OUTCOME");
      t.ok(qS?.severity === "MEDIUM" && qS?.values?.tenders === 12 && qS?.title === `12 tenders waiting in the review queue (oldest since ${addDays(today, -20)})`, "T6: MEDIUM, counts the 12 waiting over 3 days (not the one at exactly 3)", JSON.stringify(qS && { s: qS.severity, v: qS.values, t: qS.title }));
      t.ok(qS?.evidence?.length === 10 && qS.evidence[0].recordId === `rc114-${tag}-rq00` && qS.evidence[9].recordId === `rc114-${tag}-rq09`, "T6: the oldest 10 as evidence, oldest first");
      t.ok(wS?.severity === "INFO" && wS?.values?.tenders === 3 && /^3 tenders submitted over 60 days ago with no result - chase the builders$/.test(wS?.title ?? ""), "T7: counts the 3 over 60 days (not exactly 60, not the one with no submittedDate)", JSON.stringify(wS && { s: wS.severity, v: wS.values }));
      t.ok(sumSigs.every((s) => !JSON.stringify(s).includes("$") && noMoney(JSON.stringify(s))) && q1?.alerts === 0 && q1?.wantAlert === 0, "T6 / T7: no money in them (the $ in the names taken out), no phone alert");
      const sum1 = await sums();
      t.ok(SUMS.every((k) => sum1[k]?.status === "OPEN"), "...both stored, open");
      const sumIds = new Set(SUMS.map((k) => sum1[k]?.id));
      const oc = await c.json("/api/findings/card", "OWNER");
      t.ok(lines(oc.body).some((l) => l.id === sum1.TENDER_REVIEW_QUEUE?.id) && (oc.body?.dataGaps ?? []).some((l) => l.id === sum1.TENDER_SUBMITTED_NO_OUTCOME?.id), "the owner's card: the review queue as a line, the submitted ones under data gaps");
      const mc = await c.json("/api/findings/card", "MANAGER");
      t.ok([...lines(mc.body), ...(mc.body?.dataGaps ?? [])].filter((l) => sumIds.has(l.id)).every((l) => l.href === null), "a Manager's card: no link he can't open");
      t.ok(![...lines((await c.json("/api/findings/card", "COORDINATOR")).body), ...[]].some((l) => sumIds.has(l.id)), "never on the coordinator's card");
      const dov = await c.json("/api/directors/overview", "DIRECTOR");
      t.ok((dov.body?.findings ?? []).filter((f) => sumIds.has(f.id)).length === 2, "the Directors overview lists both for a DIRECTOR");
      if (c.users.OPS_AI) t.status(await c.post(`/api/findings/${sum1.TENDER_REVIEW_QUEUE?.id}`, "OPS_AI", { action: "RESOLVE", note: "rc agent" }), 403, "the Building Agent can't close the review-queue summary");
      // TC-009: the oldest 10 in the finding's values (refreshed each run), shown in its detail.
      const qd = await c.json(`/api/findings/${sum1.TENDER_REVIEW_QUEUE?.id}`, "OWNER");
      const oldestLines = String(qd.body?.finding?.currentValue?.oldest ?? "").split("\n").filter(Boolean);
      t.ok(qd.status === 200 && oldestLines.length === 10 && oldestLines[0].startsWith(`${addDays(today, -20)} - `) && oldestLines.every((l, i) => i === 0 || l >= oldestLines[i - 1]), "TC-009: the review queue's detail lists its oldest 10, oldest first", JSON.stringify(oldestLines.slice(0, 2)));
      t.ok(!oldestLines.join("\n").includes("$") && noMoney(oldestLines.join("\n")), "TC-009: ...with no money (the $ in the names taken out)");
      t.ok(/<ul[^>]*>\{oldest\.map/.test(readFileSync(path.join(c.p.appDir, "src", "components", "directors", "FindingPanel.tsx"), "utf8")), "TC-009: the panel shows them as plain text (source)");
      mode = "summaryFixed";
      await runChild("summary-fixed");
      const sum2 = await sums();
      t.ok(sum2.TENDER_SUBMITTED_NO_OUTCOME?.status === "RESOLVED" && OPENISH.includes(sum2.TENDER_REVIEW_QUEUE?.status) && !!sum2.TENDER_REVIEW_QUEUE?.signalClearedAt, "reviewed and decided: T7 (INFO) closes on the next run, T6 is marked cleared");
      await db.finding.updateMany({ where: { id: sum2.TENDER_REVIEW_QUEUE?.id, status: { in: OPENISH } }, data: { signalClearedAt: new Date(Date.now() - 2 * 86_400_000) } });
      await runChild("summary-closed");
      const sum3 = await sums();
      t.ok(["RESOLVED", "VERIFIED"].includes(sum3.TENDER_REVIEW_QUEUE?.status) && sum3.TENDER_REVIEW_QUEUE?.resolvedBy === "System", "a clear day later T6 closes itself");
      raisedIds.push(...[...sumIds].filter(Boolean));

      // ---- TC-008: a summary can be snoozed to a date, never called a false alarm ----
      mode = "summary";
      await runChild("summary-again"); // the queue comes back: the same finding reopens
      const qId = sum1.TENDER_REVIEW_QUEUE?.id;
      const qBefore = await db.finding.findUnique({ where: { id: qId } });
      t.ok(OPENISH.includes(qBefore?.status), "the review queue is back (reopened)", qBefore?.status);
      const evN = await db.findingEvent.count({ where: { findingId: qId } });
      const fa = await c.post(`/api/findings/${qId}`, "MANAGER", { action: "DISMISS", kind: "FALSE_ALARM", reason: "Release check: not real" });
      t.ok(fa.status === 400 && /Snooze it to a date - this one counts every waiting tender/.test((await fa.json().catch(() => ({})))?.error ?? ""), "TC-008: a Manager's false alarm on the review-queue summary -> 400 with the words", String(fa.status));
      const qAfter = await db.finding.findUnique({ where: { id: qId } });
      t.ok(JSON.stringify(qAfter) === JSON.stringify(qBefore) && (await db.findingEvent.count({ where: { findingId: qId } })) === evN, "...and nothing changed");
      t.status(await c.post(`/api/findings/${qId}`, "MANAGER", { action: "DISMISS", kind: "ACCEPTED_RISK", reason: "Release check: builders on leave", until: addDays(today, 5) }), 200, "TC-008: a Manager snoozes it to a date");
      const sov = await c.json("/api/directors/overview", "OWNER");
      const sq = (sov.body?.findings ?? []).find((f) => f.id === qId);
      t.ok(sq?.stillShowing === `Snoozed by ${mgrName} until ${addDays(today, 5)} - tenders still waiting in the review queue`, "TC-008: ...and it stays on the Directors overview, marked", JSON.stringify(sq?.stillShowing));
      mode = "summaryFixed";
      await runChild("summary-fixed-again"); // the queue cleared: the snoozed one drops off
      t.ok(!((await c.json("/api/directors/overview", "OWNER")).body?.findings ?? []).some((f) => f.id === qId), "once the queue is clear it drops off");

      // ---- (7) no write to Estimating, no outbound ----
      t.ok(seen.length > 0 && seen.every((s) => s.method === "GET"), "the fake Estimating saw GETs only - nothing written back", JSON.stringify([...new Set(seen.map((s) => s.method))]));
      const src = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };
      const rulesSrc = src("src/lib/findings/tenderRules.ts"), loadSrc = src("src/lib/findings/load.ts");
      const loaderPart = loadSrc.slice(loadSrc.indexOf("export async function loadTenderBoard"));
      t.ok(!/fetch\(|estimatingCall|method:\s*"(POST|PUT|PATCH|DELETE)"/.test(rulesSrc) && /loadBoard\(tenderBoardPeriod\(today\)\)/.test(loaderPart) && !/assignTender|logQuote|method:/.test(loaderPart), "the rules make no call and the loader only reads the board (source)");
      t.ok(/tenders,\s*\n/.test(loadSrc) && /notChecked\(\{ wonTenders, labourVsBudget, tenders \}\)/.test(loadSrc), "the engine's loader passes the board to buildSignals and its not-checked list (source)");
      t.ok(netLines(c) === net0, "no outbound call during the check");
    } finally {
      server.close();
      // Close anything still open (nothing deleted).
      if (seededIds.length) await db.finding.updateMany({ where: { id: { in: seededIds }, status: { in: OPENISH } }, data: { status: "RESOLVED", openKey: null, resolvedBy: "release-check", resolution: "seeded by the release check" } }).catch(() => {});
      if (raisedIds.length) await db.finding.updateMany({ where: { id: { in: raisedIds }, status: { in: OPENISH } }, data: { status: "RESOLVED", openKey: null, resolvedBy: "release-check", resolution: "raised by the release check" } }).catch(() => {});
    }
  },
};
