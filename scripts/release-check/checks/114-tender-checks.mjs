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
    ];
    const fixed = () => [
      T("late", { name: `RC114 ${tag} late $5,000 fitout`, dueDate: addDays(today, -3), status: "submitted" }),
      T("soon", { dueDate: today, assignee: "rc-person", status: "estimating" }),
      T("slow", { dueDate: today, assignee: "rc-person", status: "estimating" }),
      T("dupa", { quoteNo: `RC${tag}-DUP`, dueDate: addDays(today, 40) }), T("dupb", { quoteNo: `RC${tag}-DUP2`, status: "lost", dueDate: addDays(today, -60) }),
      T("nodate", { receivedDate: addDays(today, -20), dueDate: addDays(today, 30) }),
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
        tenders: mode === "fixed" ? fixed() : problems(),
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
    const raisedIds = [];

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
      t.ok(after1.length === 5 && after1.every((f) => f.status === "OPEN"), `five tender findings open on the copy (${after1.length})`);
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
      const byKind = Object.fromEntries(after1.map((f) => [f.ruleCode, f]));
      const ids = new Set(after1.map((f) => f.id));
      const want = { OWNER: "/directors/tenders", ADMIN: "/directors/tenders", MANAGER_DIRECTOR: "/directors/tenders", ADMIN_PLAIN: "/estimating", MANAGER: null };
      for (const [who, href] of Object.entries(want)) {
        const r = await c.json("/api/findings/card", who);
        const mineL = lines(r.body).filter((l) => ids.has(l.id));
        const gaps = (r.body?.dataGaps ?? []).filter((l) => ids.has(l.id));
        t.ok(r.status === 200 && mineL.length === 4 && gaps.length === 1 && gaps[0].rule === "TENDER_NO_DUE_DATE", `${who}: the four tender lines on the card, the no-due-date one under data gaps`, JSON.stringify({ s: r.status, n: mineL.length, g: gaps.length }));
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
        t.ok(ov.status === 200 && df.length === 5, `${who}: the Directors overview lists all five`, JSON.stringify({ s: ov.status, n: df.length }));
        t.ok(noMoney(JSON.stringify(df)) && !JSON.stringify(df).includes("$"), `${who}: no money in them there`);
      }
      for (const who of ["MANAGER", "ADMIN_PLAIN"]) t.status(await c.json("/api/directors/overview", who), 403, `${who}: no Directors overview`);
      const one = byKind.TENDER_OVERDUE;
      const d = await c.json(`/api/findings/${one.id}`, "DIRECTOR");
      t.ok(d.status === 200 && d.body?.canAct === true, "a DIRECTOR login reads one and may act on it", JSON.stringify({ s: d.status, a: d.body?.canAct }));
      t.ok(noMoney(JSON.stringify(d.body)) && !JSON.stringify(d.body).includes(String(VALUE)) && !JSON.stringify(d.body).includes(String(SUBMITTED)), "...with no money in the detail, its evidence or its history");
      t.status(await c.post(`/api/findings/${one.id}`, "DIRECTOR", { action: "COMMENT", note: "Release check: chasing the estimator" }), 200, "a DIRECTOR comments on it");
      const m = await c.json(`/api/findings/${one.id}`, "MANAGER");
      t.ok(m.status === 200 && m.body?.canAct === true, "a Manager reads it and may act on it (Operations card)");
      for (const who of ["COORDINATOR", "ACCOUNTS", "YARD", "VIEWER", "TIMESHEETS"]) t.status(await c.json(`/api/findings/${one.id}`, who), 404, `${who}: can't read it`);
      t.status(await c.post(`/api/findings/${one.id}`, "COORDINATOR", { action: "DISMISS", kind: "ACCEPTED_RISK", reason: "x", until: addDays(today, 3) }), 404, "the coordinator can't snooze it");

      // ---- (6) kill switch (read-only runs) ----
      mode = "problems";
      const before6 = seen.filter((s) => s.path === "/api/tenders-board").length;
      const k1 = await runChild("off-all", { off: KINDS.join(","), write: false });
      t.ok(!!k1 && k1.signals.length === 0 && KINDS.every((k) => k1.notChecked.includes(k)), "LCI_RULES_OFF with all five: none raised, all left as they are", JSON.stringify(k1 && { n: k1.signals.length, nc: k1.notChecked }));
      t.ok(seen.filter((s) => s.path === "/api/tenders-board").length === before6, "...and Estimating isn't asked");
      const k2 = await runChild("off-one", { off: "tender_duplicate_number", write: false });
      t.ok(!!k2 && !k2.signals.some((s) => s.kind === "TENDER_DUPLICATE_NUMBER") && k2.signals.some((s) => s.kind === "TENDER_OVERDUE") && k2.notChecked.includes("TENDER_DUPLICATE_NUMBER"), "one code off: only that one is missing");

      // ---- (5) closed when fixed ----
      mode = "fixed";
      const r5 = await runChild("fixed");
      t.ok(!!r5 && r5.signals.filter((s) => s.subject.name.includes(tag)).length === 0, "the fixed board raises nothing");
      const after5 = Object.fromEntries((await ours()).map((f) => [f.ruleCode, f]));
      t.ok(after5.TENDER_NO_DUE_DATE?.status === "RESOLVED" && after5.TENDER_NO_DUE_DATE?.resolvedBy === "System", "T5 (INFO) closes itself on the next run");
      t.ok(KINDS.filter((k) => k !== "TENDER_NO_DUE_DATE").every((k) => OPENISH.includes(after5[k]?.status) && after5[k]?.signalClearedAt), "T1-T4 are marked cleared (they close after one clear day)", JSON.stringify(Object.values(after5).map((f) => [f.ruleCode, f.status, !!f.signalClearedAt])));
      // A clear day passes (on the copy): the cleared-at day moved back two days.
      await db.finding.updateMany({ where: { id: { in: raisedIds }, status: { in: OPENISH } }, data: { signalClearedAt: new Date(Date.now() - 2 * 86_400_000) } });
      const r6 = await runChild("closed");
      t.ok(!!r6 && r6.alerts === 0, "no alert on closing either");
      const after6 = await ours();
      t.ok(after6.every((f) => ["RESOLVED", "VERIFIED"].includes(f.status) && f.resolvedBy === "System"), "all five closed themselves (Resolved by System)", JSON.stringify(after6.map((f) => [f.ruleCode, f.status, f.resolvedBy])));
      const ev = await db.findingEvent.findMany({ where: { findingId: { in: raisedIds }, action: "AUTO_RESOLVED" }, select: { findingId: true, by: true, note: true } });
      t.ok(new Set(ev.map((e) => e.findingId)).size === 5 && ev.every((e) => e.by === "System" && /rule no longer fires/.test(e.note ?? "")), "each with an AUTO_RESOLVED System event: the rule no longer fires");
      t.ok(!ev.some((e) => /past|lapsed/i.test(e.note ?? "")), "fixed, not lapsed");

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
      if (raisedIds.length) await db.finding.updateMany({ where: { id: { in: raisedIds }, status: { in: OPENISH } }, data: { status: "RESOLVED", openKey: null, resolvedBy: "release-check", resolution: "raised by the release check" } }).catch(() => {});
    }
  },
};
