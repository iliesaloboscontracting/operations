// The COORDINATOR login (Alex, project coordinator - Ilies "approve phase 1", 2 Nov 2026, and his answers the same day):
// lands on /coordinator; views timesheets, sign-ins, Day Review (+ site logs, daily site report) and the calendar;
// works the Tools register (add, edit, move, delete, faults, toolbox checks - but never creates, renames,
// re-supervises or retires a toolbox) and Hire (add, edit, extend, off-hire - no money in or out, no archiving);
// raises his own purchase requests (never approves); office chat; site & safety documents. Every write he must not
// do is refused, the ones he may do work, and none of his replies carries a "$" + digit.
// Since 6 Dec 2026 (Ilies: "allow him to create new projects. allow access to change project names: give me access to
// put things in the live board" -> "Yes, Alex, live board", "Name, client, address, status"): he works the LIVE board as
// a Manager does (jobs, times, briefs, Active / Stand down, people / plant / hire on, moved, off, copy and clear a day)
// with money-free replies, and adds / renames projects (name, client, address, Active <-> Stand down only). Never the
// day sheet, the sheet email list, closing a day, the registers, a Completed project or any money field.
// WRITES a hire item, a tool (deleted again), a fault, a purchase request, a chat thread, a project, a job (cancelled
// again) and board history to the copy; (11) two jobs on an untouched day ~83 days ahead (cancelled again) and the owner's
// alert records for the coordinator's changes (ShiftReminder COORD_BOARD:n).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";
import { AMOUNT as ACCOUNTS_AMOUNT } from "./52-purchases-s6.mjs";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export default {
  id: "coordinator", title: "Coordinator login: own screen, view-only areas, tools & hire work, no dollar figures",
  writes: true, timeoutMs: 480_000,
  applies: (c) => c.hasPath("src/lib/coordinatorHire.ts") || "needs the COORDINATOR role (lib/coordinatorHire.ts)",
  async run(t, c) {
    const U = c.users, C = "COORDINATOR";
    if (!U.COORDINATOR) return t.block("no COORDINATOR test login (lib/setup.mjs TEST_ROLES)");
    const plusDays = (n) => { const d = new Date(c.today + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const seen = []; // every reply body he got - scanned for "$" + digit at the end
    const read = async (pth) => { const r = await c.get(pth, C); const text = await r.text().catch(() => ""); seen.push([pth, text]); let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body, text }; };
    const send = async (method, pth, body) => { const r = await c.req(method, pth, C, body); const text = await r.text().catch(() => ""); seen.push([`${method} ${pth}`, text]); let j = null; try { j = JSON.parse(text); } catch { /* */ } return { status: r.status, body: j }; };

    // (1) Sign-in, home, who he is.
    const s = await c.login(C);
    t.ok(s.body.home === "/coordinator", "COORDINATOR lands on /coordinator", JSON.stringify(s.body));
    const me = (await c.json("/api/auth/me", C)).body;
    const u = me?.user ?? me;
    t.ok(u?.role === C && u?.directorAccess === false, "me: role COORDINATOR, no director access");
    for (const pg of ["/coordinator", "/command", "/timesheets", "/attendance", "/day-review", "/calendar", "/tools", "/tools/toolboxes", "/tools/faults", "/hire", "/purchases", "/messages", "/documents"]) {
      const r = await c.text(pg, C);
      t.ok(r.status === 200 && !/Application error/.test(r.text), `page ${pg}`, r.status);
    }

    // (2) What he may look at.
    const q = { week: c.lastWeek, date: c.today };
    for (const pth of [`/api/timesheets?week=${q.week}`, `/api/attendance?date=${q.date}`, `/api/day-review?date=${q.date}`, `/api/day-review/site-logs?date=${q.date}`,
      `/api/day-review/dockets?date=${q.date}`, `/api/calendar?from=${c.lastWeek}&to=${c.today}`, "/api/projects", "/api/resources?type=HIRE", "/api/hire-alerts", "/api/hire-checks",
      "/api/tools", "/api/toolboxes", "/api/tool-issues", "/api/purchases", "/api/messages", "/api/documents/status"]) t.status(await read(pth), 200, `view ${pth.split("?")[0]}`);
    const att = await read(`/api/attendance?date=${q.date}`);
    // 11 Nov 2026 (Ilies): each line now carries the location STATUS (gpsStatus: shared / refused / ...) - never the position.
    t.ok(!/"gps(Lat|Lng|Accuracy)/i.test(att.text), "sign-ins carry no GPS position");
    const projects = (await read("/api/projects")).body ?? [];
    t.ok(Array.isArray(projects) && projects.every((p) => !("contractValue" in p) && !("costToDate" in p && p.costToDate != null)), "the project list has no contract value or cost");
    const st = (await read("/api/documents/status")).body;
    t.ok(st && st.canRefresh === false && st.unreadable === undefined, "documents: no Refresh now, no Admin detail");
    t.status(await send("POST", "/api/documents/refresh"), 403, "documents: Refresh now refused");
    const log = await c.db.dailyLog.findFirst({ select: { jobId: true }, orderBy: { date: "desc" } }).catch(() => null);
    if (log) {
      const rep = await read(`/api/daily-report/${log.jobId}`);
      t.status(rep, 200, "the daily site report from Day Review");
    } else t.note("no daily log on the copy - the daily site report read isn't exercised");

    // (3) What he may NOT read: other registers, Tracking, the rest of Operations.
    for (const pth of ["/api/resources?type=PERSONNEL", "/api/resources?category=LABOUR", "/api/resources?type=HIRE,PERSONNEL", "/api/resources?type=EQUIPMENT", `/api/timesheets/export?week=${q.week}`,
      "/api/tracking", "/api/users", "/api/alerts", "/api/sheet-emails", `/api/day-close?date=${q.date}`, "/api/directors/overview", "/api/accounts/purchases", `/api/daily-report?projectId=${projects[0]?.id ?? "x"}`, "/api/changes", "/api/requests"])
      t.status(await c.get(pth, C), 403, `refused ${pth}`);
    t.status(await send("POST", "/api/assistant/chat", { messages: [{ role: "user", content: "hi" }] }), 403, "the Assistant is refused");

    // (4) View-only areas: every write refused.
    t.status(await send("POST", "/api/timesheets", { week: q.week, action: "approve" }), 403, "timesheets: approve refused");
    t.status(await send("POST", "/api/timesheets", { week: q.week, action: "reopen", reason: "rc" }), 403, "timesheets: reopen refused");
    const a = await c.db.siteAttendance.findFirst({ select: { id: true } });
    t.status(await send("POST", "/api/attendance", { place: "OFFICE", signInAt: `${c.today}T07:00`, reason: "rc", hire: { name: "RC Person", company: "RC Co" } }), 403, "sign-ins: add refused");
    if (a) {
      t.status(await send("PATCH", `/api/attendance/${a.id}`, { signInAt: `${c.today}T06:00`, reason: "rc" }), 403, "sign-ins: change a time refused");
      t.status(await send("DELETE", `/api/attendance/${a.id}`, { reason: "rc" }), 403, "sign-ins: delete refused");
    }
    t.status(await send("POST", "/api/attendance/sign-out", { id: a?.id ?? "x" }), 403, "sign-ins: sign out refused");
    t.status(await send("POST", "/api/attendance/poster", { projectId: projects[0]?.id ?? "x" }), 403, "sign-ins: poster refused");
    t.status(await send("POST", "/api/day-review/actual", { jobId: "x", resourceId: "x", actualHours: 8 }), 403, "Day Review: saving hours refused");
    t.status(await send("DELETE", "/api/day-review/actual?jobId=x&resourceId=x"), 403, "Day Review: removing a row refused");
    t.status(await send("POST", "/api/day-close", { date: q.date, action: "close" }), 403, "Day Review: closing the day refused");
    if (projects[0]) t.status(await send("PATCH", `/api/projects/${projects[0].id}`, { notes: "rc" }), 400, "a project's notes: refused (400 - not one of his fields)");

    // (4b) The live board and projects (Ilies, 6 Dec 2026: "Yes, Alex, live board" and "Name, client, address, status").
    if (c.hasPath("src/lib/coordinatorBoard.ts")) {
      const TILE_NEVER = ["dailyRateExGst", "hireRate", "ordinaryRate", "nightRate", "annualSalary", "payRateBasis", "phone", "email", "notes", "maxDaysPerWeek", "engagement"];
      const pool = await read("/api/resources");
      t.status(pool, 200, "the board's Yard pool (no type) - his money-free tiles");
      const tiles = Array.isArray(pool.body) ? pool.body : [];
      t.ok(tiles.length > 0 && tiles.every((r) => TILE_NEVER.every((k) => r[k] == null)), "pool tiles carry no rate, pay field, phone, email, note or limit", JSON.stringify(tiles.find((r) => TILE_NEVER.some((k) => r[k] != null)) ?? null));
      const jobs = await read(`/api/jobs?date=${q.date}`);
      t.status(jobs, 200, "the live board's jobs for today");
      const nested = (Array.isArray(jobs.body) ? jobs.body : []).flatMap((j) => (j.assignments ?? []).map((a) => a.resource ?? {}));
      t.ok(nested.every((r) => TILE_NEVER.every((k) => r[k] == null)), "every allocation's resource is a money-free tile");
      t.status(await read(`/api/board/check?date=${q.date}&purpose=edit`), 200, "the allocation guard asks him too");

      // Projects: add, rename, Active <-> Stand down. Anything else 400, Completed / archived 403.
      const D = plusDays(40), tag = Date.now() % 100000;
      t.status(await send("POST", "/api/projects", { name: `RC coord project ${tag}`, contractValue: 5000 }), 400, "projects: a contract value on add is refused (400, not dropped)");
      t.status(await send("POST", "/api/projects", { name: `RC coord project ${tag}`, jobNo: "J-1" }), 400, "projects: a job number on add is refused");
      t.status(await send("POST", "/api/projects", { name: `RC coord project ${tag}`, status: "COMPLETED" }), 400, "projects: added as Completed refused");
      t.status(await send("POST", "/api/projects", { name: "Quote $4,500 job" }), 400, "projects: a $ figure in the name refused");
      t.status(await send("POST", "/api/projects", { name: "RC \u202Ehidden" }), 400, "projects: hidden characters refused");
      const np = await send("POST", "/api/projects", { name: `RC coord project ${tag}`, client: "RC Builders", address: "1 Release St", status: "ACTIVE", startDate: D, dayStart: "7am", dayEnd: "3:30pm" });
      t.status(np, 201, "projects: he adds one (name, client, address, status, start date, hours)");
      const pid = np.body?.id;
      t.ok(!!np.body && !("contractValue" in np.body) && !("notes" in np.body), "projects: his reply carries no contract value or notes");
      if (pid) {
        const hist = await c.db.recordChange.findMany({ where: { model: "Project", recordId: pid }, select: { field: true, changedById: true, source: true } });
        t.ok(hist.length > 0 && hist.every((h) => h.changedById === U.COORDINATOR.id), "projects: the add is in the project's history with his login", JSON.stringify(hist.slice(0, 3)));
        t.status(await send("PATCH", `/api/projects/${pid}`, { name: `RC coord renamed ${tag}`, address: "2 Release St" }), 200, "projects: he renames it and changes the address");
        t.status(await send("PATCH", `/api/projects/${pid}`, { status: "INACTIVE" }), 200, "projects: Active -> Stand down");
        t.status(await send("PATCH", `/api/projects/${pid}`, { status: "ACTIVE" }), 200, "projects: Stand down -> Active");
        for (const [body, what] of [[{ contractValue: 1 }, "a contract value"], [{ jobNo: "J-9" }, "a job number"], [{ archived: true }, "archiving"], [{ regional: true }, "the Regional flag"], [{ status: "COMPLETED" }, "Completed"], [{ startDate: D }, "the start date (an edit)"]])
          t.status(await send("PATCH", `/api/projects/${pid}`, body), 400, `projects: ${what} refused`);
        const after = await c.db.project.findUnique({ where: { id: pid }, select: { name: true, address: true, status: true, archived: true, jobNo: true, contractValue: true } });
        t.ok(after?.name === `RC coord renamed ${tag}` && after.address === "2 Release St" && after.status === "ACTIVE" && !after.archived && after.jobNo == null && after.contractValue == null, "projects: only his fields changed", JSON.stringify(after));
        const renames = await c.db.recordChange.count({ where: { model: "Project", recordId: pid, field: "name", changedById: U.COORDINATOR.id, source: "Project edit (coordinator)" } });
        t.ok(renames >= 1, "projects: the rename is in the history with his name");
        const done = await c.db.project.findFirst({ where: { status: "COMPLETED", archived: false }, select: { id: true, name: true } });
        if (done) {
          t.status(await send("PATCH", `/api/projects/${done.id}`, { status: "ACTIVE" }), 403, "projects: a Completed project stays a Manager's (no Completed -> Active)");
          t.status(await send("PATCH", `/api/projects/${done.id}`, { name: "RC rename" }), 403, "projects: a Completed project can't be renamed by him");
        } else t.note("no Completed project on the copy - the Completed refusal isn't exercised");

        // The live board: a job on his project, people on / moved / re-roled / off, times and brief, stand down, cancel.
        const nj = await send("POST", "/api/jobs", { projectId: pid, title: `RC coord renamed ${tag}`, date: D, shift: "DAY", startTime: "7am", endTime: "3:30pm", status: "ACTIVE", dateCheckNote: "release check" });
        t.status(nj, 201, "board: he adds a live job");
        const jid = nj.body?.id;
        t.status(await send("POST", "/api/jobs", { title: "RC completed", date: D, status: "COMPLETED", dateCheckNote: "release check" }), 400, "board: a job added as Completed refused");
        if (jid) {
          t.status(await send("PATCH", `/api/jobs/${jid}`, { startTime: "6am", endTime: "2:30pm", dayBrief: "Bring the long ladder" }), 200, "board: times and day brief");
          t.status(await send("PATCH", `/api/jobs/${jid}`, { dayBrief: "Skip quote $4,500" }), 400, "board: a $ figure in a day brief refused");
          t.status(await send("PATCH", `/api/jobs/${jid}`, { status: "COMPLETED" }), 400, "board: marking a job Completed refused");
          const people = await c.db.resource.findMany({ where: { type: "PERSONNEL", active: true, maxDaysPerWeek: null, assignments: { none: { job: { date: new Date(D) } } } }, select: { id: true }, take: 2 });
          if (people.length) {
            const as = await send("POST", "/api/assignments", { jobId: jid, resourceId: people[0].id });
            t.status(as, 201, "board: he puts someone on");
            t.ok(as.body && TILE_NEVER.every((k) => as.body?.resource?.[k] == null), "board: the reply's resource is a money-free tile");
            if (as.body?.id) {
              t.status(await send("PATCH", `/api/assignments/${as.body.id}`, { role: "Leading hand" }), 200, "board: he sets a role");
              t.status(await send("PATCH", `/api/assignments/${as.body.id}`, { role: "Rate $55" }), 400, "board: a $ figure as a role refused");
              t.status(await send("DELETE", `/api/assignments/${as.body.id}`), 200, "board: he takes them off");
            }
          } else t.note("no free person on the copy - putting someone on isn't exercised");
          const be = await c.db.boardEdit.count({ where: { userId: U.COORDINATOR.id, date: D } });
          t.ok(be >= 2, "board: his changes are in the board history under his login", `${be} rows`);
          t.status(await send("POST", "/api/jobs/copy", { from: plusDays(41), to: plusDays(42) }), 200, "board: copy a day");
          t.status(await send("POST", "/api/jobs/clear", { date: plusDays(42) }), 200, "board: clear a day");
          t.status(await send("PATCH", `/api/jobs/${jid}`, { status: "INACTIVE", notRunning: true }), 200, "board: stand the job down");
          t.status(await send("DELETE", `/api/jobs/${jid}`, { reason: "Release check" }), 200, "board: he cancels the job (kept, with the reason)");
        }
        // Still never: the day sheet, the email list, closing a day, the registers.
        t.status(await send("POST", "/api/board/sends", { date: plusDays(1), how: "COPY" }), 403, "board: sending the day sheet refused");
        t.status(await send("POST", "/api/sheet-emails", { emails: ["rc@loboscontracting.com.au"] }), 403, "board: the sheet email list refused");
        t.status(await send("POST", "/api/day-close", { date: q.date, action: "close" }), 403, "board: closing a day refused");
        const person = await c.db.resource.findFirst({ where: { type: "PERSONNEL", active: true }, select: { id: true } });
        if (person) t.status(await send("PATCH", `/api/resources/${person.id}`, { role: "Supervisor" }), 403, "registers: a Labour-register edit refused");
        t.status(await send("POST", "/api/resources", { name: "RC person", type: "PERSONNEL" }), 403, "registers: adding a person refused (hire only)");
        const anyJob = await c.db.job.findFirst({ where: { cancelledAt: null }, select: { id: true } });
        if (anyJob) t.status(await send("POST", `/api/jobs/${anyJob.id}/merge-into`, { projectId: pid }), 403, "board: merging a job into a project stays a Manager's");
        t.status(await c.patch(`/api/projects/${pid}`, "MANAGER", { archived: true }), 200, "a Manager archives the test project (clean-up)");
      }
      // (4c) Security fixes CL-001..CL-006 (Ilies approved 6 Dec 2026) - the coordinator only; a Manager's board is unchanged.
      if (c.hasPath("src/lib/coordinatorBoardServer.ts")) {
        const D2 = plusDays(50), D3 = plusDays(51), tag2 = Date.now() % 100000;
        const mk = async (title, extra = {}) => (await c.post("/api/jobs", "MANAGER", { title, date: D2, shift: "DAY", status: "ACTIVE", dateCheckNote: "release check", ...extra })).json().catch(() => null);
        const run = await mk(`RC CL running ${tag2}`, { dayBrief: "Tip fee $450 - cash" });
        const done = await mk(`RC CL completed ${tag2}`, { dayBrief: "Finished - keep" });
        const people = await c.db.resource.findMany({ where: { type: "PERSONNEL", active: true, maxDaysPerWeek: null, assignments: { none: { job: { date: { in: [new Date(D2), new Date(D3)] } } } } }, select: { id: true }, take: 3 });
        if (t.ok(!!run?.id && !!done?.id && people.length >= 3, "set-up: a Manager puts two jobs and three people on a day (one job then marked Completed on the copy)")) {
          const onRun = await (await c.post("/api/assignments", "MANAGER", { jobId: run.id, resourceId: people[0].id })).json().catch(() => null);
          const onDone = await (await c.post("/api/assignments", "MANAGER", { jobId: done.id, resourceId: people[1].id })).json().catch(() => null);
          await c.db.job.update({ where: { id: done.id }, data: { status: "COMPLETED" } });
          // CL-001 / CL-003
          t.status(await send("PATCH", `/api/jobs/${run.id}`, { projectId: pid ?? "x" }), 400, "CL-001: attaching a live job to a project (PATCH projectId) refused");
          t.status(await send("PATCH", `/api/jobs/${run.id}`, { colorTag: "orange", cancelledAt: null }), 400, "CL-001: a field off his list refused (400, not dropped)");
          t.status(await send("PATCH", `/api/jobs/${run.id}`, { siteCode: "RC-999" }), 400, "CL-003: changing a job number refused");
          t.status(await send("POST", "/api/jobs", { title: "RC CL numbered", date: D2, shift: "NIGHT", siteCode: "RC-1", dateCheckNote: "release check" }), 400, "CL-003: a job number on a new job refused");
          // CL-002: the completed job and the allocation on it
          t.status(await send("PATCH", `/api/jobs/${done.id}`, { status: "ACTIVE" }), 403, "CL-002: a completed job's status stays a Manager's");
          t.status(await send("POST", "/api/assignments", { jobId: done.id, resourceId: people[2].id }), 403, "CL-002: putting someone on a completed job refused");
          if (onDone?.id) {
            t.status(await send("PATCH", `/api/assignments/${onDone.id}`, { role: "Leading hand" }), 403, "CL-002: re-roling an allocation on a completed job refused");
            t.status(await send("PATCH", `/api/assignments/${onDone.id}`, { jobId: run.id }), 403, "CL-002: moving an allocation off a completed job refused");
            t.status(await send("DELETE", `/api/assignments/${onDone.id}`), 403, "CL-002: taking an allocation off a completed job refused");
          }
          if (onRun?.id) t.status(await send("PATCH", `/api/assignments/${onRun.id}`, { jobId: done.id }), 403, "CL-002: moving an allocation onto a completed job refused");
          t.status(await send("DELETE", `/api/jobs/${done.id}`, { reason: "Release check" }), 403, "CL-002: cancelling a completed job refused");
          // The days-a-week override stays the Admin's
          t.status(await send("POST", "/api/assignments", { jobId: run.id, resourceId: people[2].id, overrideReason: "short-staffed" }), 403, "override: through a new allocation refused");
          if (onRun?.id) t.status(await send("PATCH", `/api/assignments/${onRun.id}`, { role: "Labourer", overrideReason: "short-staffed" }), 403, "override: through an allocation change refused");
          t.status(await send("PATCH", `/api/jobs/${run.id}`, { date: D3, overrideReason: "short-staffed" }), 403, "override: through a job date move refused");
          // CL-004: plain short text
          for (const [what, body] of [["a $ in the date-check reason", { date: D3, dateCheckNote: "client paid $500" }], ["a bidi character in the date-check reason", { date: D3, dateCheckNote: "ok‮note" }],
            ["a $ in the start time", { startTime: "7am $50" }], ["a bidi character in the start time", { startTime: "7am‮" }], ["a null status", { status: null }]])
            t.status(await send("PATCH", `/api/jobs/${run.id}`, body), 400, `CL-004: ${what} refused`);
          t.status(await send("POST", "/api/jobs", { title: "RC CL colour", date: D2, shift: "NIGHT", colorTag: "red", dateCheckNote: "release check" }), 400, "CL-004: a colour off the board's set refused");
          for (const [what, reason] of [["a $", "Refund $400"], ["a bidi character", "Bad‮reason"], ["too short", "ab"]])
            t.status(await send("DELETE", `/api/jobs/${run.id}`, { reason }), 400, `CL-004: a cancel reason with ${what} refused`);
          // Copy a day that has jobs, then clear it (and the day itself): a completed job and the office's brief stay.
          const cp = await send("POST", "/api/jobs/copy", { from: D2, to: D3 });
          t.status(cp, 200, "copy: a day with jobs copies");
          t.status(await send("POST", "/api/jobs/clear", { date: D3 }), 200, "clear: the copied day clears");
          const cl = await send("POST", "/api/jobs/clear", { date: D2 });
          t.status(cl, 200, "clear: the day with a completed job");
          const doneAfter = await c.db.job.findUnique({ where: { id: done.id }, select: { dayBrief: true, status: true, _count: { select: { assignments: true } } } });
          t.ok(doneAfter?.status === "COMPLETED" && doneAfter.dayBrief === "Finished - keep" && doneAfter._count.assignments === 1, "CL-002: clear leaves a completed job exactly as it was (brief and allocation)", JSON.stringify(doneAfter));
          const runAfter = await c.db.job.findUnique({ where: { id: run.id }, select: { dayBrief: true, _count: { select: { assignments: true } } } });
          t.ok(runAfter?.dayBrief === "Tip fee $450 - cash" && runAfter._count.assignments === 0, "CL-005: clear takes the allocations off but keeps a brief holding an amount (the office's)", JSON.stringify(runAfter));
          t.ok(cl.body?.completedKept === 1 && cl.body?.briefsKept === 1 && /completed job/.test(cl.body?.note ?? "") && /the office's/.test(cl.body?.note ?? ""), "the clear's reply says what was left", JSON.stringify(cl.body));
          // A closed day: his clear is refused (a Manager's clear is not asserted - unchanged, CL-007 not approved).
          const closed = await c.db.dayClose.findFirst({ where: { status: "CLOSED" }, select: { date: true } });
          if (closed) t.status(await send("POST", "/api/jobs/clear", { date: closed.date }), 409, "clear: a closed day refused for him");
          else t.note("no closed day on the copy - his closed-day clear refusal isn't exercised");
          t.status(await c.del(`/api/jobs/${run.id}`, "MANAGER", { reason: "Release check clean-up" }), 200, "a Manager cancels the test job (clean-up)");
        }
        // CL-006: the Yard and test projects
        t.status(await send("POST", "/api/projects", { name: "Yard" }), 400, "CL-006: a project named Yard refused");
        t.status(await send("POST", "/api/projects", { name: "TEST x" }), 400, "CL-006: a project named TEST x refused");
        const yard = await c.db.project.findFirst({ where: { name: { in: ["Yard", "yard", "YARD"] }, status: { not: "COMPLETED" }, archived: false }, select: { id: true, name: true } });
        if (yard) {
          t.status(await send("PATCH", `/api/projects/${yard.id}`, { name: "Yard depot" }), 400, "CL-006: renaming the Yard project refused");
          t.ok((await c.db.project.findUnique({ where: { id: yard.id }, select: { name: true } }))?.name === yard.name, "the Yard project keeps its name");
        } else t.note("no open Yard project on the copy - its rename refusal isn't exercised");
        const site = await send("POST", "/api/projects", { name: `RC CL site ${tag2}`, status: "ACTIVE" });
        if (t.status(site, 201, "a site project for the rename test") && site.body?.id) {
          t.status(await send("PATCH", `/api/projects/${site.body.id}`, { name: "TEST rename" }), 400, "CL-006: renaming a site into a test project refused");
          t.status(await c.patch(`/api/projects/${site.body.id}`, "MANAGER", { archived: true }), 200, "a Manager archives it (clean-up)");
        }
      }
      // (4d) Retest fixes CL-010, CL-011 (Ilies approved 7 Dec 2026) - the coordinator only.
      if (c.hasPath("src/lib/coordinatorBoardServer.ts")) {
        const D4 = plusDays(55), D5 = plusDays(56), tag3 = Date.now() % 100000, title = `RC CL copy ${tag3}`;
        const mkOn = async (date) => (await c.post("/api/jobs", "MANAGER", { title, date, shift: "DAY", status: "ACTIVE", dateCheckNote: "release check" })).json().catch(() => null);
        const src = await mkOn(D4);
        const dst = await mkOn(D5);
        const ppl = await c.db.resource.findMany({ where: { type: "PERSONNEL", active: true, maxDaysPerWeek: null, assignments: { none: { job: { date: { in: [new Date(D4), new Date(D5)] } } } } }, select: { id: true }, take: 2 });
        if (t.ok(!!src?.id && !!dst?.id && ppl.length >= 2, "set-up: a Manager puts the same one-off job on two days, one person on each (the target then marked Completed on the copy)")) {
          await c.post("/api/assignments", "MANAGER", { jobId: src.id, resourceId: ppl[0].id });
          await c.post("/api/assignments", "MANAGER", { jobId: dst.id, resourceId: ppl[1].id });
          await c.db.job.update({ where: { id: dst.id }, data: { status: "COMPLETED" } });
          const count = async () => (await c.db.job.findUnique({ where: { id: dst.id }, select: { _count: { select: { assignments: true } } } }))?._count.assignments;
          const before = await count();
          // CL-010: his copy leaves the completed target job alone and says so.
          const cp = await send("POST", "/api/jobs/copy", { from: D4, to: D5 });
          t.status(cp, 200, "CL-010: his copy onto a day with a completed job runs");
          t.ok(before === 1 && (await count()) === 1, "CL-010: the completed job's allocations are unchanged by his copy", JSON.stringify({ before, after: await count() }));
          t.ok(cp.body?.completedKept === 1 && /1 completed job left as it is - a Manager's/.test(cp.body?.note ?? ""), "CL-010: his copy's reply reports the completed job as kept", JSON.stringify(cp.body));
          // CL-011: a job is never named as a test job - changed or new.
          t.status(await send("PATCH", `/api/jobs/${src.id}`, { title: "TEST x" }), 400, "CL-011: renaming a job to TEST x refused");
          t.ok((await c.db.job.findUnique({ where: { id: src.id }, select: { title: true } }))?.title === title, "...and the job keeps its name");
          t.status(await send("POST", "/api/jobs", { title: "TEST x", date: D4, shift: "NIGHT", dateCheckNote: "release check" }), 400, "CL-011: a new job named TEST x refused");
          // A Manager's copy is unchanged (CL-010 is his only): it still fills the completed job in.
          const mcp = await c.post("/api/jobs/copy", "MANAGER", { from: D4, to: D5 });
          const mbody = await mcp.json().catch(() => ({}));
          t.ok(mcp.status === 200 && (await count()) === 2 && !("completedKept" in mbody), "a Manager's copy is unchanged - it fills the completed job in as before", JSON.stringify({ status: mcp.status, after: await count() }));
          t.status(await c.del(`/api/jobs/${src.id}`, "MANAGER", { reason: "Release check clean-up" }), 200, "a Manager cancels the source job (clean-up)");
        }
      }

      // Other logins unchanged.
      for (const who of ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"]) {
        if (!U[who]) continue;
        t.status(await c.post("/api/projects", who, { name: "RC nope" }), 403, `${who}: adding a project still refused`);
        t.status(await c.post("/api/jobs", who, { title: "RC nope", date: D }), 403, `${who}: a live job still refused`);
      }
    } else t.note("the build has no lib/coordinatorBoard.ts - the live board for the coordinator isn't checked");

    // (5) Tools: register, edit, move, fault, delete - yes. Toolboxes: contents and checks only.
    const ph = await send("POST", "/api/tools/photos", { kind: "PLATE", dataUrl: PNG });
    t.status(ph, 201, "tools: a plate photo is stored");
    if (ph.body?.id) t.ok(![401, 403].includes((await send("POST", "/api/tools/read", { platePhotoId: ph.body.id })).status), "tools: plate reading is open to him (no AI key on the copy, so it can't finish)");
    const tool = await send("POST", "/api/tools", { name: "RC coordinator drill", serialNumber: `RC-COORD-${Date.now()}`, condition: "Good", ownership: "OWNED", heldBy: "Yard" });
    t.status(tool, 201, "tools: a new tool is registered");
    const toolId = tool.body?.id;
    const box = await c.db.toolbox.findFirst({ where: { active: true }, select: { id: true, name: true, supervisorId: true, notes: true } });
    if (toolId) {
      t.status(await send("PATCH", `/api/tools/${toolId}`, { notes: "checked by rc", condition: "Good" }), 200, "tools: edit a tool");
      // 4 Nov 2026 (the Hire rule on Tools, where the build has it): a note with an amount he only sees stripped is
      // kept when he saves the form, and he can't change it (409).
      if (c.hasPath("src/lib/toolTextWrite.ts")) {
        t.status(await c.patch(`/api/tools/${toolId}`, "MANAGER", { notes: "Repair quote $450 from Hilti" }), 200, "a Manager adds a tool note with an amount");
        const shown = (await read(`/api/tools/${toolId}`)).body?.notes;
        t.status(await send("PATCH", `/api/tools/${toolId}`, { notes: shown, condition: "Good" }), 200, "tools: the note sent back as shown is a normal save");
        t.status(await send("PATCH", `/api/tools/${toolId}`, { notes: "Sent to Hilti" }), 409, "tools: changing a note holding an amount he can't see is refused");
        t.ok((await c.db.tool.findUnique({ where: { id: toolId }, select: { notes: true } }))?.notes === "Repair quote $450 from Hilti", "the Manager's tool note is untouched");
      }
      if (box) {
        t.status(await send("PATCH", `/api/tools/${toolId}`, { toolboxId: box.id, moveReason: "rc move in" }), 200, "toolboxes: move a tool in");
        t.status(await send("PATCH", `/api/tools/${toolId}`, { toolboxId: null, moveReason: "rc move out" }), 200, "toolboxes: move it back out");
      }
      const issue = await send("POST", `/api/tools/${toolId}/issues`, { description: "rc fault" });
      t.status(issue, 201, "faults: report one");
      const issueId = issue.body?.id ?? (await c.db.toolIssue.findFirst({ where: { toolId }, select: { id: true } }))?.id;
      if (issueId) t.status(await send("PATCH", `/api/tool-issues/${issueId}`, { status: "CLOSED", resolution: "rc closed" }), 200, "faults: close it");
      t.status(await send("DELETE", `/api/tools/${toolId}`), 200, "tools: delete (= retire, keep forever) a tool (Ilies: allowed)");
      t.ok(!!(await c.db.tool.findUnique({ where: { id: toolId } }))?.retiredAt, "the tool is retired - kept, off the register (keep forever, 10 Nov 2026)");
    }
    t.status(await send("POST", "/api/toolboxes", { name: "RC coordinator box" }), 403, "toolboxes: create refused");
    if (box) {
      t.status(await send("PATCH", `/api/toolboxes/${box.id}`, { name: "RC renamed" }), 403, "toolboxes: rename refused");
      t.status(await send("PATCH", `/api/toolboxes/${box.id}`, { supervisorId: null }), 403, "toolboxes: change supervisor refused");
      t.status(await send("PATCH", `/api/toolboxes/${box.id}`, { notes: "rc" }), 403, "toolboxes: notes refused");
      t.status(await send("PATCH", `/api/toolboxes/${box.id}`, { active: false, toolsToYard: true }), 403, "toolboxes: remove / retire refused");
      const still = await c.db.toolbox.findUnique({ where: { id: box.id }, select: { name: true, active: true, supervisorId: true, notes: true } });
      t.ok(still && still.name === box.name && still.active && still.supervisorId === box.supervisorId && still.notes === box.notes, "the toolbox is unchanged");
      t.status(await send("POST", `/api/toolboxes/${box.id}/check`, { photoIds: [] }), 400, "toolboxes: a check by photo reaches its own rules (not refused)");
    } else t.note("no active toolbox on the copy - toolbox refusals not exercised");

    // (6) Hire: add, extend, off-hire - no money in or out, no archiving, no other register.
    const MONEY = ["hireRate", "hireRateUnit", "hireDeliveryCost", "hireCollectionCost", "rate", "dailyRateExGst", "ordinaryRate", "payRateNotes"];
    t.status(await send("POST", "/api/resources", { type: "HIRE", category: "PLANT", ownership: "HIRED", name: "RC rated", hireRate: 450, hireRateUnit: "DAY" }), 400, "hire: adding with a rate refused");
    t.status(await send("POST", "/api/resources", { type: "PERSONNEL", name: "RC person", category: "Labourer" }), 403, "hire: adding to another register refused");
    t.status(await send("POST", "/api/resources", { type: "HIRE", category: "PLANT", ownership: "HIRED", name: "RC note", notes: "$300 delivery" }), 400, "hire: an amount in the notes refused");
    const add = await send("POST", "/api/resources", { type: "HIRE", category: "PLANT", ownership: "HIRED", name: `RC coordinator excavator ${Date.now() % 100000}`, agency: "RC Hire", hireStatus: "BOOKED", onHireDate: c.today, offHireDate: plusDays(5) });
    t.status(add, 201, "hire: a new hire item");
    const hid = add.body?.id;
    t.ok(hid && MONEY.every((f) => !(f in add.body)), "hire: the reply has no money field");
    if (hid) {
      t.status(await send("PATCH", `/api/resources/${hid}`, { offHireDate: plusDays(12), hireStatus: "ON_HIRE" }), 200, "hire: extend it");
      t.status(await c.patch(`/api/resources/${hid}`, "MANAGER", { hireRate: 450, hireRateUnit: "DAY", hireDeliveryCost: 120, notes: "Delivery $120, keys in the box" }), 200, "a Manager adds the rate and a note with an amount");
      for (const [f, v] of [["hireRate", 1], ["hireRate", null], ["hireDeliveryCost", 0], ["rate", "$1/day"], ["hireRateUnit", "WEEK"], ["dailyRateExGst", 1], ["ordinaryRate", 1]])
        t.status(await send("PATCH", `/api/resources/${hid}`, { [f]: v }), 400, `hire: changing ${f} refused`);
      t.status(await send("PATCH", `/api/resources/${hid}`, { active: false }), 403, "hire: archiving by PATCH refused");
      t.status(await send("DELETE", `/api/resources/${hid}`), 403, "hire: archiving (DELETE) refused");
      t.status(await send("PATCH", `/api/resources/${hid}`, { type: "VEHICLE" }), 400, "hire: moving it to another register refused");
      t.status(await send("PATCH", `/api/resources/${hid}`, { notes: "Keys at the gate" }), 409, "hire: a note holding an amount he can't see stays the office's");
      const list = await read("/api/resources?type=HIRE&category=PLANT");
      const row = (list.body ?? []).find((r) => r.id === hid);
      t.ok(row && MONEY.every((f) => !(f in row)) && /amount not recorded/.test(row.notes ?? ""), "hire: he sees it with no rate and the amount taken out of the note", JSON.stringify(row ?? null).slice(0, 200));
      if (row) t.status(await send("PATCH", `/api/resources/${hid}`, { ...row, hireStatus: "RETURNED", offHireDate: c.today }), 200, "hire: off-hire it, sending the whole form back");
      const db = await c.db.resource.findUnique({ where: { id: hid } });
      t.ok(db && db.hireRate === 450 && db.hireDeliveryCost === 120 && db.notes === "Delivery $120, keys in the box" && db.hireStatus === "RETURNED" && db.active,
        "hire: the Manager's rate and note are untouched; status Returned; still active", JSON.stringify({ r: db?.hireRate, s: db?.hireStatus }));
      const other = await c.db.resource.findFirst({ where: { type: "PERSONNEL", active: true }, select: { id: true } });
      if (other) t.status(await send("PATCH", `/api/resources/${other.id}`, { notes: "rc" }), 403, "hire: a Personnel-register entry can't be changed");
      t.status(await c.del(`/api/resources/${hid}`, "MANAGER"), 200, "a Manager archives the test item (clean-up)");
    }

    // (7) Purchases: raise and see his own; never approve.
    const WHAT = `RC coordinator - ladder ${Date.now() % 100000}`;
    t.status(await send("POST", "/api/purchases", { what: WHAT, why: "release check", qty: "1" }), 201, "purchases: he raises one");
    const mine = await read("/api/purchases");
    const pr = (mine.body?.requests ?? []).find((r) => r.what === WHAT);
    // PQ-005: no silent passes - his own request, its quotes and everyone else's list must all be there.
    // Accounts' own amount and note never reach him - not the field names, and not the amount 52-purchases-s6 set.
    t.ok(!/amountExGst|accountsNote/.test(mine.text) && !mine.text.includes(String(ACCOUNTS_AMOUNT)), "purchases: no accounts' amount or note anywhere in his list");
    if (t.ok(!!pr && Array.isArray(pr.quotes), "purchases: he sees his own, with its quotes")) {
      t.status(await send("POST", `/api/directors/purchases/${pr.id}`, { action: "APPROVE", version: pr.version }), 403, "purchases: he can't approve");
      t.status(await send("POST", `/api/accounts/purchases/${pr.id}`, { action: "ORDERED" }), 403, "purchases: he can't mark it ordered");
      // 2 Nov 2026 (Ilies): his own can take another supplier's quote, prices and all, while it's with the approvers.
      t.status(await send("POST", `/api/purchases/${pr.id}`, { action: "ADD_QUOTE", quote: { supplier: "RC Ladders", priceExGst: 289, details: "Includes delivery $25" }, version: pr.version }), 200, "purchases: he adds a supplier's quote to his own");
    }
    // Everyone's requests, read-only (Ilies, 2 Nov 2026) - with their prices, never accounts' own amount or note.
    const others = mine.body?.others;
    if (t.ok(Array.isArray(others) && others.length > 0, "purchases: he sees everyone else's requests (52-purchases-s6 made some)")) {
      t.ok(others.every((r) => r.canEdit === false && Array.isArray(r.quotes)), "purchases: everyone else's requests are read-only for him, with their quotes");
      t.status(await send("POST", `/api/purchases/${others[0].id}`, { action: "EDIT", why: "rc", version: others[0].version }), 404, "purchases: he can't change someone else's");
    }

    // (8) Office chat, same rules as every office login.
    const th = await send("POST", "/api/messages", { toUserId: U.MANAGER.id, body: "Release check coordinator message" });
    t.status(th, 201, "messages: he starts a one-to-one with a Manager");
    t.status(await send("POST", "/api/messages", { toUserId: U.MANAGER.id, body: "his TFN is 123 456 782" }), 400, "messages: a TFN is refused");
    const dir = await read("/api/messages/directory");
    t.ok(dir.status === 200, "messages: the directory");

    // (9) Users: only the owner gives, takes away or creates COORDINATOR (Ilies, 2 Nov 2026: "Only you (the owner)");
    // director access never goes with it; other logins unchanged.
    const newLogin = (who) => c.post("/api/users", who, { name: `RC coordinator ${who} ${Date.now()}`, email: `rc-coord-${who.toLowerCase()}-${Date.now()}@release-check.test`, role: C, password: "Release-check-pass-1" });
    t.status(await newLogin("ADMIN_PLAIN"), 403, "a non-owner Admin can't create a COORDINATOR login");
    t.status(await c.patch(`/api/users/${U.VIEWER.id}`, "ADMIN_PLAIN", { role: C }), 403, "a non-owner Admin can't make a login a COORDINATOR");
    t.status(await c.patch(`/api/users/${U.COORDINATOR.id}`, "ADMIN_PLAIN", { role: "VIEWER" }), 403, "a non-owner Admin can't take COORDINATOR away");
    t.ok((await c.db.user.findUnique({ where: { id: U.VIEWER.id }, select: { role: true } }))?.role === "VIEWER" && (await c.db.user.findUnique({ where: { id: U.COORDINATOR.id }, select: { role: true } }))?.role === C, "both logins are unchanged");
    if (U.OWNER) {
      const made = await newLogin("OWNER");
      t.status(made, 201, "the owner creates a COORDINATOR login");
      const madeId = (await made.json().catch(() => ({}))).id;
      if (madeId) t.status(await c.patch(`/api/users/${madeId}`, "OWNER", { role: "VIEWER" }), 200, "the owner takes COORDINATOR away");
      t.status(await c.patch(`/api/users/${U.COORDINATOR.id}`, "OWNER", { directorAccess: true }), 400, "even the owner can't give a COORDINATOR login director access");
    } else t.note("no owner login on the copy - the owner's COORDINATOR changes aren't exercised");
    t.status(await c.get("/api/hire-alerts", "TIMESHEETS"), 403, "a TIMESHEETS login is still refused Hire");
    t.status(await c.get(`/api/timesheets?week=${q.week}`, "TIMESHEETS"), 200, "a TIMESHEETS login still reviews timesheets");
    if (c.links.office) t.status(await c.get(c.site(c.links.office, "/todo"), null), 200, "an OFFICE link's to-do still works");

    // (10) No dollar figure in anything he received - except office chat, where amounts are allowed for every office
    // login (Ilies, 27 Oct 2026: "DOLLAR VALUES ARE APPROVED WITHIN THE OFFICE CHATS AND MESSAGES"), and purchase
    // requests, whose quotes and prices he sees like a Manager (Ilies, 2 Nov 2026 - unlike Hire's rates, on purpose).
    const scanned = seen.filter(([p]) => !/\/api\/messages|\/api\/purchases/.test(p));
    const leaks = scanned.filter(([, text]) => !noMoney(text)).map(([p]) => p);
    t.ok(leaks.length === 0, `no "$" + digit in any of his ${scanned.length} replies (office chat and purchase requests aside)`, leaks.join(", "));

    // (11) The owner is told when the coordinator changes the live board (9 Dec 2026, Ilies: "just let me know when alex
    // has made changes to the board so theres no cross over"; lib/coordinatorBoardAlerts). A board day nobody has
    // touched: the owner's own change -> no alert record; the coordinator's change -> exactly ONE alert record for the
    // owner (the server's own minute tick, ShiftReminder "COORD_BOARD:1" on "<coordinator id>|<day>"); a second change
    // straight after -> nothing more until 10 minutes have passed (the tick run directly with a fake time), then one
    // "made 1 more change" alert. The strip: the owner reads it (200, money-free), every other login 403, no login 401.
    if (!U.OWNER) t.note("no owner login on the copy - the coordinator board alerts aren't exercised");
    else {
      const tag = Date.now().toString(36);
      let DA = plusDays(83);
      while (await c.db.boardEdit.count({ where: { date: DA } }) || await c.db.job.count({ where: { date: new Date(DA) } })) DA = plusDays(Number((Date.parse(DA) - Date.parse(c.today)) / 86_400_000) + 1);
      const key = (uid) => `${uid}|${DA}`;
      const markers = (uid) => c.db.shiftReminder.findMany({ where: { jobId: key(uid), kind: { startsWith: "COORD_BOARD:" } }, select: { kind: true, people: true, sentAt: true } });
      const own = await (await c.post("/api/jobs", "OWNER", { title: `RC alert owner ${tag}`, date: DA, shift: "DAY", status: "ACTIVE", dateCheckNote: "release check" })).json().catch(() => null);
      t.ok(!!own?.id, "alerts: the owner adds a job on an untouched day");
      const mineJob = await send("POST", "/api/jobs", { title: `RC alert coord ${tag}`, date: DA, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm", dateCheckNote: "release check" });
      t.status(mineJob, 201, "alerts: the coordinator adds a job on that day");
      const mid = mineJob.body?.id;
      let rows = [];
      for (let i = 0; i < 40 && !rows.length; i++) { await new Promise((r) => setTimeout(r, 3000)); rows = await markers(U.COORDINATOR.id); }
      t.ok(rows.length === 1 && rows[0].kind === "COORD_BOARD:1" && rows[0].people === 1, "alerts: the coordinator's change -> exactly one owner alert record (within the server's minute tick)", JSON.stringify(rows));
      t.ok((await markers(U.OWNER.id)).length === 0, "alerts: no alert record for the owner's own change");
      t.ok((await c.db.shiftReminder.count({ where: { kind: { startsWith: "COORD_BOARD:" }, jobId: { endsWith: `|${DA}` }, NOT: { jobId: key(U.COORDINATOR.id) } } })) === 0, "alerts: no alert record for anyone else's change on that day");

      // The strip on the owner's board.
      const strip = await c.json(`/api/board/coordinator-changes?date=${DA}`, "OWNER");
      const row = strip.body?.changes?.find?.((r) => r.count >= 1);
      t.ok(strip.status === 200 && strip.body?.off === false && row && /changed this day once - last at \d{1,2}:\d{2}(am|pm)$/.test(row.text) && row.lines.some((l) => l.includes(`RC alert coord ${tag}`)), "strip: the owner sees 'changed this day once - last at <time>' with the line", JSON.stringify(strip.body)?.slice(0, 300));
      t.ok(noMoney(JSON.stringify(strip.body ?? {})), "strip: no dollar figure");
      for (const k of ["COORDINATOR", "ADMIN", "ADMIN_PLAIN", "MANAGER", "MANAGER_DIRECTOR", "OPS_AI", "VIEWER", "DIRECTOR", "ACCOUNTS", "TIMESHEETS", "YARD"]) if (U[k]) t.status(await c.get(`/api/board/coordinator-changes?date=${DA}`, k), 403, `strip: ${k} 403`);
      t.status(await c.get(`/api/board/coordinator-changes?date=${DA}`, null), 401, "strip: no login 401");
      t.status(await c.get("/api/board/coordinator-changes?date=nope", "OWNER"), 400, "strip: a bad date 400");

      // Batching, through the tick itself (tsx, fake times) - the push goes nowhere on a test server (no VAPID keys).
      if (mid) {
        t.status(await send("PATCH", `/api/jobs/${mid}`, { dayBrief: "Bring the long ladder" }), 200, "alerts: a second change by the coordinator");
        const envFile = (() => { try { return Object.fromEntries(readFileSync(c.p.envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "").trim()]; })); } catch { return {}; } })();
        const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
        const tick = (offsetMin, extra = {}) => {
          const mod = "file:///" + path.join(c.p.appDir, "src", "lib", "coordinatorBoardAlerts", "store.ts").split(path.sep).join("/");
          const script = path.join(c.p.files, `rc63-${tag}-${Math.random().toString(36).slice(2, 8)}.mts`);
          writeFileSync(script, `import * as m from ${JSON.stringify(mod)};\nconst r = await m.coordinatorBoardTick(new Date(Date.now() + ${offsetMin} * 60_000));\nconsole.log("RESULT " + JSON.stringify(r));\nprocess.exit(0);\n`);
          const env = { ...process.env, ...envFile, ...extra };
          if (!("COORDINATOR_BOARD_ALERTS" in extra)) delete env.COORDINATOR_BOARD_ALERTS;
          let out = "";
          try { out = execFileSync(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env, encoding: "utf8", timeout: 120_000 }); } catch (e) { out = String(e?.stdout ?? ""); }
          try { return JSON.parse(out.match(/RESULT (.*)/)?.[1] ?? "null"); } catch { return null; }
        };
        const mineOnly = (r) => (r ?? []).filter((x) => x.userId === U.COORDINATOR.id && x.date === DA);
        const soon = tick(1);
        t.ok(Array.isArray(soon) && mineOnly(soon).length === 0 && (await markers(U.COORDINATOR.id)).length === 1, "batching: a minute later - nothing more (at most one alert a day every 10 minutes)", JSON.stringify(soon));
        t.ok(mineOnly(tick(11, { COORDINATOR_BOARD_ALERTS: "off" })).length === 0, "kill switch COORDINATOR_BOARD_ALERTS=off: nothing");
        const later = mineOnly(tick(11));
        t.ok(later.length === 1 && later[0].kind === "MORE" && later[0].changes === 1 && /made 1 more change to [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \(RC alert coord /.test(later[0].title) && /^Release made/.test(later[0].title), "batching: 10 minutes on - one 'made 1 more change to <day> (<site>)' alert, the coordinator's first name", JSON.stringify(later));
        t.ok(later.every((x) => noMoney(x.title + x.body)), "batching: the alert's words carry no dollar figure");
        const after = await markers(U.COORDINATOR.id);
        t.ok(after.length === 2 && after.some((r) => r.kind === "COORD_BOARD:2" && r.people === 1), "batching: the second alert record (COORD_BOARD:2, 1 change)", JSON.stringify(after));
        t.ok(mineOnly(tick(12)).length === 0, "batching: run again straight after - nothing repeated");
        t.status(await c.del(`/api/jobs/${mid}`, "MANAGER", { reason: "Release check clean-up" }), 200, "a Manager cancels the coordinator's test job (clean-up)");
      }
      if (own?.id) t.status(await c.del(`/api/jobs/${own.id}`, "MANAGER", { reason: "Release check clean-up" }), 200, "a Manager cancels the owner's test job (clean-up)");
    }
  },
};
