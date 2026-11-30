// Smarter calendar bars + "Finished?" (Ilies, 30 Nov 2026: "Make the smarter bars change ... Yes, build it" and the
// daily update "Board auto + Outlook proposals"; src/lib/calendarSpans.ts, src/lib/findings/lciRules.ts finishedChecks).
//   (1) Bars: three synthetic ACTIVE projects with a TBC finish on the test copy -
//       IDLE   staffed until 8 working days ago, nothing booked since: GET /api/calendar/spans from today on doesn't
//              draw it (and doesn't list it); a range taking in its last weeks draws it to its last booked day, not
//              clipped at the end, tbcEnd LAST_BOOKED;
//       AHEAD  staffed until the same day, plus an uncrewed booking 3 days ahead: drawn to that booking, never to the
//              edge of the view;
//       NEVER  a past start, never on the board: listed under "No dates yet" as NOTHING_BOOKED, not drawn.
//       No "$" in the reply.
//   (2) Finding: loadSignals() (read-only, in a tsx child against the test copy) raises PROJECT_FINISHED_CHECK for IDLE
//       only (not AHEAD - booked ahead; not NEVER - never staffed), MEDIUM, OPERATIONAL, linking to the project page;
//       the engine's plan (this kind, these projects only, the real planRun / applyOps) opens it and asks for no phone
//       alert; the owner / Admin / Manager card shows it with Done / Snooze, the coordinator's card never; the
//       project's status is unchanged (nothing automatic).
//   (3) Closed when booked again: a new staffed job today on IDLE -> the next run marks it cleared.
// WRITES on the test copy: three projects (archived + COMPLETED at the end), their jobs and assignments, and the
// finding raised here (closed at the end - nothing deleted).
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";

const KIND = "PROJECT_FINISHED_CHECK";
const OPENISH = ["OPEN", "ACKNOWLEDGED", "ACTIONED"];
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const isWeekend = (iso) => [0, 6].includes(new Date(iso + "T00:00:00Z").getUTCDay());
const workingDaysBack = (iso, n) => { let d = iso; for (let k = 0; k < n; ) { d = addDays(d, -1); if (!isWeekend(d)) k++; } return d; };
const day = (iso) => new Date(iso + "T00:00:00.000Z");
const lines = (card) => [...(card?.top ?? []), ...(card?.more ?? [])].flatMap((e) => (e.kind === "ONE" ? [e.line] : e.items ?? []));

export default {
  id: "calendar-bars", title: "Calendar bars stop at the last booked day (finish TBC); \"Finished?\" for a project idle 5+ working days, not one booked ahead",
  writes: true, timeoutMs: 900_000,
  applies: (c) => (c.hasPath("src/lib/calendarSpans.ts") && c.hasPath("src/lib/findings/lciRules.ts")) || "needs lib/calendarSpans.ts and lib/findings/lciRules.ts",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    for (const k of ["OWNER", "ADMIN", "MANAGER", "COORDINATOR"]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
    if (!existsSync(tsxCli) || !c.p.files) return t.block("no tsx in the candidate's node_modules - the findings layer couldn't be run");
    const crew = await db.resource.findFirst({ where: { type: "PERSONNEL", active: true }, select: { id: true } });
    if (!crew) return t.block("no active PERSONNEL resource on the copy to staff a job with");

    const tag = randomBytes(3).toString("hex").toUpperCase();
    const today = c.today;
    const last = workingDaysBack(today, 8); // IDLE / AHEAD: last staffed day, 8 working days ago
    const ahead = addDays(today, 3);
    const start = addDays(last, -14);
    const made = { projects: [], jobs: [] };
    const project = async (label, o = {}) => {
      const p = await db.project.create({ data: { name: `RC116 ${label} ${tag}`, status: "ACTIVE", startDate: start, expectedCompletion: "TBC", ...o } });
      made.projects.push(p.id);
      return p;
    };
    const job = async (p, iso, staffed) => {
      const j = await db.job.create({ data: { projectId: p.id, title: p.name, date: day(iso), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      made.jobs.push(j.id);
      if (staffed) await db.assignment.create({ data: { jobId: j.id, resourceId: crew.id, role: "Labourer" } });
      return j;
    };

    const guard = path.join(c.p.appDir, "scripts", "release-check", "lib", "outbound-guard.cjs");
    const fileUrl = (rel) => "file:///" + path.join(c.p.appDir, ...rel.split("/")).split(path.sep).join("/");
    // loadSignals (read-only) + the engine's plan for this kind on these projects only.
    const runChild = async (name, ids) => {
      const script = path.join(c.p.files, `rc116-${name}-${tag}.mts`);
      writeFileSync(script, [
        `const { loadSignals } = await import(${JSON.stringify(fileUrl("src/lib/findings/load.ts"))});`,
        `const { latestByKey, planRun, alertsDue } = await import(${JSON.stringify(fileUrl("src/lib/findings/engine.ts"))});`,
        `const { applyOps } = await import(${JSON.stringify(fileUrl("src/lib/findings/apply.ts"))});`,
        `const { prisma } = await import(${JSON.stringify(fileUrl("src/lib/prisma.ts"))});`,
        `const ids = ${JSON.stringify(ids)};`,
        `const keys = ids.map((id) => "${KIND}:PROJECT:" + id);`,
        `const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" });`,
        `const { signals, notChecked, today } = await loadSignals();`,
        `const mine = signals.filter((s) => s.kind === "${KIND}" && ids.includes(s.projectId));`,
        `const rows = await prisma.finding.findMany({ where: { ruleCode: "${KIND}", dedupeKey: { in: keys } }, select: { id: true, dedupeKey: true, ruleCode: true, severity: true, status: true, currentValue: true, signalClearedAt: true, clearRuns: true, resolvedWhileFiring: true, resolvedAt: true, verifiedAt: true, dismissKind: true, suppressUntil: true, seenCount: true, createdAt: true, audience: true, outcomeResult: true } });`,
        `const now = new Date();`,
        `const ops = planRun(mine, latestByKey(rows), { now, today, sydneyDay: (d) => fmt.format(d) }, notChecked);`,
        `const written = await prisma.$transaction(async (tx) => applyOps(tx, ops, now), { timeout: 60000 });`,
        `console.log("RESULT " + JSON.stringify({ today, signals: mine, notChecked, ops: ops.length, alerts: alertsDue(written, true).length, wantAlert: ops.filter((o) => o.alert).length }));`,
        `await prisma.$disconnect(); process.exit(0);`,
      ].join("\n"));
      const env = { ...process.env, ...(c.childEnv ?? {}), NODE_OPTIONS: `--require ${JSON.stringify(guard)}`, RELEASE_CHECK_NET_LOG: c.p.netLog, LCI_RULES_OFF: "" };
      let out = "";
      try { out = (await promisify(execFile)(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env, encoding: "utf8", timeout: 600_000, maxBuffer: 64 * 1024 * 1024, windowsHide: true })).stdout; }
      catch (e) { out = String(e?.stdout ?? "") + String(e?.stderr ?? ""); }
      try { return JSON.parse(out.split("\n").find((l) => l.startsWith("RESULT "))?.slice(7) ?? "null"); } catch { return null; }
    };

    try {
      // ---- the three projects ----
      const IDLE = await project("idle");
      const AHEAD = await project("ahead");
      const NEVER = await project("never");
      for (const p of [IDLE, AHEAD]) for (let d = start; d <= last; d = addDays(d, 1)) if (!isWeekend(d)) await job(p, d, true);
      await job(AHEAD, ahead, false); // booked ahead, nobody on it yet

      // ---- (1) bars ----
      const fwd = await c.json(`/api/calendar/spans?from=${today}&to=${addDays(today, 60)}`, "MANAGER");
      t.status(fwd, 200, "spans from today on: 200");
      const sp = (r, id) => (r.body?.spans ?? []).find((s) => s.projectId === id);
      const nd = (r, id) => (r.body?.noDates ?? []).find((s) => s.projectId === id);
      t.ok(!sp(fwd, IDLE.id) && !nd(fwd, IDLE.id), "IDLE (finish TBC, nothing booked after its last day): not drawn from today on - it no longer runs to the edge of the view");
      const a = sp(fwd, AHEAD.id);
      t.ok(!!a && a.to === ahead && a.clippedEnd === false && a.tbcEnd?.reason === "LAST_BOOKED" && a.tbcEnd?.until === ahead,
        "AHEAD (finish TBC, booked 3 days ahead): drawn to that booking, not to the edge", JSON.stringify(a && { to: a.to, ce: a.clippedEnd, e: a.tbcEnd }));
      t.ok(!sp(fwd, NEVER.id) && nd(fwd, NEVER.id)?.reason === "NOTHING_BOOKED", "NEVER (past start, nothing on the board): listed under No dates yet, not drawn", JSON.stringify(nd(fwd, NEVER.id)));
      const past = await c.json(`/api/calendar/spans?from=${addDays(last, -20)}&to=${today}`, "MANAGER");
      const i = sp(past, IDLE.id);
      t.ok(!!i && i.to === last && i.clippedEnd === false && i.finishTbc === true && i.tbcEnd?.reason === "LAST_BOOKED" && i.tbcEnd?.until === last,
        "IDLE in a range taking in its last weeks: drawn to its last booked day, marked finish TBC", JSON.stringify(i && { to: i.to, ce: i.clippedEnd, e: i.tbcEnd }));
      t.ok(noMoney(JSON.stringify(fwd.body)) && noMoney(JSON.stringify(past.body)), "no $ figure in the spans replies");

      // ---- (2) the finding ----
      const ids = [IDLE.id, AHEAD.id, NEVER.id];
      const r1 = await runChild("raise", ids);
      if (!t.ok(!!r1, "the findings layer ran against the test copy")) return;
      t.ok(!r1.notChecked.includes(KIND), "the rule ran (not listed as not checked)");
      const got = r1.signals.map((s) => s.projectId);
      t.ok(got.length === 1 && got[0] === IDLE.id, "raised for IDLE only - not AHEAD (booked ahead), not NEVER (never staffed)", JSON.stringify(got.map((g) => ids.indexOf(g))));
      const s = r1.signals[0];
      t.ok(!!s && s.severity === "MEDIUM" && s.audience === "OPERATIONAL" && s.href === `/projects/${IDLE.id}` && s.dedupeKey === `${KIND}:PROJECT:${IDLE.id}`,
        "MEDIUM, operational, linking to the project page, keyed by project", JSON.stringify(s && { sev: s.severity, aud: s.audience }));
      t.ok(!!s && /nothing booked since .+\. Finished\? Mark it Completed, or Inactive if it's coming back\.$/.test(s.title) && s.values?.workingDaysIdle >= 5,
        "the words ask \"Finished?\" and the idle count is 5+ working days", JSON.stringify(s?.values));
      t.ok(!!s && noMoney(JSON.stringify(s)), "no money in the finding");
      t.ok(r1.wantAlert === 0 && r1.alerts === 0, "no phone alert asked for or due");
      const f1 = await db.finding.findFirst({ where: { ruleCode: KIND, dedupeKey: `${KIND}:PROJECT:${IDLE.id}`, status: { in: OPENISH } } });
      t.ok(!!f1, "the finding is open on the copy");
      for (const who of ["OWNER", "ADMIN", "MANAGER"]) {
        const card = await c.json("/api/findings/card", who);
        const l = lines(card.body).find((x) => x.id === f1?.id);
        t.ok(card.status === 200 && !!l && l.href === `/projects/${IDLE.id}` && l.canAct === true && l.severity === "MEDIUM",
          `${who}: on the Needs attention card, linking to the project, Done / Snooze available`, JSON.stringify({ s: card.status, l: !!l, a: l?.canAct }));
      }
      const co = await c.json("/api/findings/card", "COORDINATOR");
      t.ok(co.status === 200 && ![...lines(co.body), ...(co.body?.dataGaps ?? [])].some((x) => x.rule === KIND), "the coordinator's card never has it");
      const still = await db.project.findUnique({ where: { id: IDLE.id }, select: { status: true } });
      t.ok(still?.status === "ACTIVE", "nothing automatic: the project is still ACTIVE");

      // ---- (3) booked again -> cleared ----
      await job(IDLE, today, true);
      const r2 = await runChild("booked", ids);
      t.ok(!!r2 && r2.signals.length === 0, "booked today: the rule no longer fires");
      const f2 = f1 ? await db.finding.findUnique({ where: { id: f1.id } }) : null;
      t.ok(!!f2 && (!!f2.signalClearedAt || !OPENISH.includes(f2.status)), "the finding is marked cleared (it closes itself after its window)", JSON.stringify(f2 && { st: f2.status, c: !!f2.signalClearedAt }));
    } finally {
      await db.finding.updateMany({ where: { ruleCode: KIND, projectId: { in: made.projects }, status: { in: OPENISH } }, data: { status: "RESOLVED", openKey: null, resolvedBy: "release-check", resolution: "raised by the release check" } }).catch(() => {});
      if (made.projects.length) await db.project.updateMany({ where: { id: { in: made.projects } }, data: { status: "COMPLETED", archived: true } }).catch(() => {});
    }
  },
};
