// The COORDINATOR login (Alex, project coordinator - Ilies "approve phase 1", 2 Nov 2026, and his answers the same day):
// lands on /coordinator; views timesheets, sign-ins, Day Review (+ site logs, daily site report) and the calendar;
// works the Tools register (add, edit, move, delete, faults, toolbox checks - but never creates, renames,
// re-supervises or retires a toolbox) and Hire (add, edit, extend, off-hire - no money in or out, no archiving);
// raises his own purchase requests (never approves); office chat; site & safety documents. Every write he must not
// do is refused, the ones he may do work, and none of his replies carries a "$" + digit.
// Since 6 Dec 2026 (Ilies: "allow him to create new projects. allow access to change project names: give me access to
// put things in the live board" -> "Yes, Alex, live board", "Name, client, address, status"): he works the LIVE board as
// a Manager does (jobs, times, briefs, Active / Stand down, people / plant / hire on, moved, off, copy and clear a day)
// and adds / renames projects. Since 10 Dec 2026 (Ilies: "give alex unrestricted access to allocations allowing him to alter
// and change projects.. only restrictions will be not allow him to send it.. only note he cannot make changes to hours or
// adjust sign in times", then Completed jobs / projects, all project details, board tools, close a day, "Let him see and
// change money") the board and projects are a Manager's for him, money included - CL-001..CL-011 lifted except the Yard /
// TEST names. Still never: the day sheet, the sheet email list, hours or sign-in times (Day Review hours, sign-ins,
// timesheets), the registers' pay / rates, archiving / deleting, re-opening a day, the Assistant or the board assistant.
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
    for (const pg of ["/coordinator", "/command", "/timesheets", "/attendance", "/day-review", "/calendar", "/projects", "/completed", "/tools", "/tools/toolboxes", "/tools/faults", "/hire", "/purchases", "/messages", "/documents"]) {
      const r = await c.text(pg, C);
      t.ok(r.status === 200 && !/Application error/.test(r.text), `page ${pg}`, r.status);
    }

    // (2) What he may look at.
    const q = { week: c.lastWeek, date: c.today };
    for (const pth of [`/api/timesheets?week=${q.week}`, `/api/attendance?date=${q.date}`, `/api/day-review?date=${q.date}`, `/api/day-review/site-logs?date=${q.date}`,
      `/api/day-review/dockets?date=${q.date}`, `/api/calendar?from=${c.lastWeek}&to=${c.today}`, "/api/resources?type=HIRE", "/api/hire-alerts", "/api/hire-checks",
      "/api/tools", "/api/toolboxes", "/api/tool-issues", "/api/purchases", "/api/messages", "/api/documents/status"]) t.status(await read(pth), 200, `view ${pth.split("?")[0]}`);
    const att = await read(`/api/attendance?date=${q.date}`);
    // 11 Nov 2026 (Ilies): each line now carries the location STATUS (gpsStatus: shared / refused / ...) - never the position.
    t.ok(!/"gps(Lat|Lng|Accuracy)/i.test(att.text), "sign-ins carry no GPS position");
    // Since 10 Dec 2026 (Ilies: "give alex unrestricted access to allocations allowing him to alter and change projects", "Let
    // him see and change money"): the board and projects as a Manager sees them, money included. These replies (`look` /
    // `act`) are not in the closing "$" scan - everything else he gets still is.
    const look = async (pth, who = C) => { const r = await c.get(pth, who); const text = await r.text().catch(() => ""); let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body, text }; };
    const act = async (method, pth, body) => { const r = await c.req(method, pth, C, body); const text = await r.text().catch(() => ""); let j = null; try { j = JSON.parse(text); } catch { /* */ } return { status: r.status, body: j }; };
    for (const pth of ["/api/projects", "/api/resources", "/api/resources?type=PERSONNEL", `/api/jobs?date=${q.date}`, "/api/jobs/completed", `/api/day-close?date=${q.date}`, "/api/compliance/flags", "/api/findings/card?for=board", "/api/findings/card"])
      t.status(await look(pth), 200, `board / projects: ${pth}`);
    const keys = (rows) => [...new Set((Array.isArray(rows) ? rows : []).flatMap((r) => Object.keys(r ?? {})))].sort().join(",");
    const [mProj, cProj] = [await look("/api/projects", "MANAGER"), await look("/api/projects")];
    t.ok(keys(cProj.body) === keys(mProj.body) && /contractValue/.test(keys(cProj.body)), "projects: his list is a Manager's - contract values included", `${keys(cProj.body)} | ${keys(mProj.body)}`);
    // AB-008 (Ilies approved 10 Dec 2026): a Manager's shape, less every resource's phone, email, notes, tickets and agency.
    const CUT = ["phone", "email", "notes", "tickets", "agency"];
    const cutRes = (r) => { if (r && typeof r === "object") for (const k of CUT) delete r[k]; return r; };
    const cutDeep = (v) => { if (Array.isArray(v)) v.forEach(cutDeep); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "resource") cutRes(x); cutDeep(x); } return v; };
    const resIn = (v, out = []) => { if (Array.isArray(v)) v.forEach((x) => resIn(x, out)); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "resource" && x && typeof x === "object") out.push(x); resIn(x, out); } return out; };
    const noContact = (list) => list.length > 0 && list.every((r) => CUT.every((k) => !(k in r)));
    const [mPool, cPool] = [await look("/api/resources", "MANAGER"), await look("/api/resources")];
    t.ok(Array.isArray(mPool.body) && mPool.body.some((r) => "phone" in r), "board: a Manager's pool carries contact fields (so the cut below means something)");
    t.ok(cPool.text.length > 2 && cPool.text === JSON.stringify((mPool.body ?? []).map(cutRes)), "board: his Yard pool is a Manager's (rates included, no pay fields) less contact details (AB-008)");
    t.ok(noContact(Array.isArray(cPool.body) ? cPool.body : []), "AB-008: no phone / email / notes / tickets / agency in his /api/resources");
    const cPeople = await look("/api/resources?type=PERSONNEL");
    t.ok(noContact(Array.isArray(cPeople.body) ? cPeople.body : []), "AB-008: no phone / email / notes / tickets / agency in his /api/resources?type=PERSONNEL");
    const [mJobs, cJobs] = [await look(`/api/jobs?date=${q.date}`, "MANAGER"), await look(`/api/jobs?date=${q.date}`)];
    t.ok(cJobs.text === JSON.stringify(cutDeep(mJobs.body)), "board: today's jobs are a Manager's less contact details (AB-008)");
    const jobRes = resIn(cJobs.body);
    t.ok(jobRes.length === 0 || noContact(jobRes), "AB-008: no phone / email / notes / tickets / agency on his /api/jobs allocations", `${jobRes.length} allocations`);
    const cDone = await look("/api/jobs/completed");
    const doneRes = resIn(cDone.body);
    t.ok(doneRes.length === 0 || noContact(doneRes), "AB-008: none on /api/jobs/completed either", `${doneRes.length} allocations`);
    const st = (await read("/api/documents/status")).body;
    t.ok(st && st.canRefresh === false && st.unreadable === undefined, "documents: no Refresh now, no Admin detail");
    t.status(await send("POST", "/api/documents/refresh"), 403, "documents: Refresh now refused");
    const projects = Array.isArray(cProj.body) ? cProj.body : [];
    const log = await c.db.dailyLog.findFirst({ select: { jobId: true }, orderBy: { date: "desc" } }).catch(() => null);
    if (log) {
      const rep = await read(`/api/daily-report/${log.jobId}`);
      t.status(rep, 200, "the daily site report from Day Review");
    } else t.note("no daily log on the copy - the daily site report read isn't exercised");

    // (3) What he may NOT read: Tracking, the day sheet, the email list, the rest of Operations, the AI.
    for (const pth of [`/api/timesheets/export?week=${q.week}`, "/api/tracking", "/api/users", "/api/alerts", "/api/sheet-emails", "/api/directors/overview",
      "/api/accounts/purchases", `/api/daily-report?projectId=${projects[0]?.id ?? "x"}`, "/api/changes", "/api/requests"])
      t.status(await c.get(pth, C), 403, `refused ${pth}`);
    t.status(await send("POST", "/api/assistant/chat", { messages: [{ role: "user", content: "hi" }] }), 403, "the Assistant is refused");
    t.status(await send("POST", "/api/assistant/parse-command", { text: "put Tom on Finley tomorrow" }), 403, "the board assistant is refused");
    t.status(await send("POST", "/api/transcribe", {}), 403, "the board assistant's voice is refused");

    // (4) Hours and sign-in times stay the office's (Ilies, 10 Dec 2026: "he cannot make changes to hours or adjust sign in
    // times"): every write refused.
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

    // (4b) The live board and projects as a Manager (Ilies, 6 Dec 2026 "Yes, Alex, live board"; 10 Dec 2026 the CL-001..
    // CL-011 narrowings lifted - Completed, every job / project field, board tools, closing a day, money), less the walls.
    if (c.hasPath("src/lib/coordinatorBoard.ts")) {
      const D = plusDays(40), tag = Date.now() % 100000;
      const np = await act("POST", "/api/projects", { name: `RC coord project ${tag}`, client: "RC Builders", address: "1 Release St", status: "ACTIVE", startDate: D, dayStart: "7am", dayEnd: "3:30pm", contractValue: 5000, jobNo: `RC-J${tag}`, quoteNo: `RC-Q${tag}` });
      t.status(np, 201, "projects: he adds one with a contract value, job and quote numbers (as a Manager)");
      const pid = np.body?.id;
      t.ok(np.body?.contractValue === 5000, "projects: his reply is a Manager's (the contract value shows)");
      // AB-006 (Ilies approved 10 Dec 2026): a new project of his takes the default 30 - absent or exactly 30, nothing else.
      for (const v of [45, null, ""]) t.status(await send("POST", "/api/projects", { name: `RC coord break ${tag}`, unpaidBreakMinutes: v }), 403, `projects: an unpaid meal break of ${JSON.stringify(v)} refused (it changes people's hours)`);
      if (pid) t.ok((await c.db.project.findUnique({ where: { id: pid }, select: { unpaidBreakMinutes: true } }))?.unpaidBreakMinutes === 30, "AB-006: his project with no break sent has the default 30");
      const p30 = await act("POST", "/api/projects", { name: `RC coord break30 ${tag}`, unpaidBreakMinutes: 30 });
      t.status(p30, 201, "AB-006: a new project with exactly 30 is fine");
      if (p30.body?.id) {
        t.ok((await c.db.project.findUnique({ where: { id: p30.body.id }, select: { unpaidBreakMinutes: true } }))?.unpaidBreakMinutes === 30, "AB-006: stored as 30");
        await c.patch(`/api/projects/${p30.body.id}`, "MANAGER", { archived: true });
      }
      const m45 = await c.post("/api/projects", "MANAGER", { name: `RC mgr break45 ${tag}`, unpaidBreakMinutes: 45 });
      const m45b = await m45.json().catch(() => null);
      t.status(m45, 201, "AB-006: a Manager adds a project with a 45-minute break (unchanged)");
      if (m45b?.id) await c.patch(`/api/projects/${m45b.id}`, "MANAGER", { archived: true });
      t.status(await send("POST", "/api/projects", { name: `RC coord archived ${tag}`, archived: true }), 403, "projects: adding an archived project refused");
      if (pid) {
        const hist = await c.db.recordChange.findMany({ where: { model: "Project", recordId: pid }, select: { field: true, changedById: true, source: true } });
        t.ok(hist.length > 0 && hist.every((h) => h.changedById === U.COORDINATOR.id), "projects: the add is in the project's history with his login", JSON.stringify(hist.slice(0, 3)));
        t.status(await act("PATCH", `/api/projects/${pid}`, { contractValue: 7500, contractValueNotes: "RC variation", jobNo: `RC-J${tag}b`, quoteNo: `RC-Q${tag}b`, regional: true, dayStart: "6am", startDate: plusDays(41), notes: "RC notes" }), 200,
          "projects: contract value, job / quote numbers, regional, hours, start date and notes - straight on, as a Manager");
        t.status(await act("PATCH", `/api/projects/${pid}`, { status: "COMPLETED" }), 200, "projects: he marks it Completed");
        t.status(await act("PATCH", `/api/projects/${pid}`, { name: `RC coord renamed ${tag}` }), 200, "projects: he changes a Completed project");
        t.status(await act("PATCH", `/api/projects/${pid}`, { status: "ACTIVE" }), 200, "projects: he re-opens it (Completed -> Active)");
        const after = await c.db.project.findUnique({ where: { id: pid }, select: { name: true, status: true, archived: true, jobNo: true, contractValue: true, regional: true, unpaidBreakMinutes: true } });
        t.ok(after?.name === `RC coord renamed ${tag}` && after.status === "ACTIVE" && !after.archived && after.jobNo === `RC-J${tag}b` && after.contractValue === 7500 && after.regional === true, "projects: his changes are on the record", JSON.stringify(after));
        const cv = await c.db.recordChange.count({ where: { model: "Project", recordId: pid, field: "contractValue", changedById: U.COORDINATOR.id, source: "Project edit (coordinator)" } });
        t.ok(cv >= 1, "projects: the contract value change is in the history with his name");
        t.status(await send("PATCH", `/api/projects/${pid}`, { unpaidBreakMinutes: 45 }), 403, "projects: changing the unpaid meal break refused (hours)");
        t.status(await act("PATCH", `/api/projects/${pid}`, { unpaidBreakMinutes: after?.unpaidBreakMinutes ?? null, name: `RC coord renamed ${tag}` }), 200, "projects: the break sent back unchanged is a normal save");
        t.status(await send("PATCH", `/api/projects/${pid}`, { archived: true }), 403, "projects: archiving refused");
        t.status(await send("DELETE", `/api/projects/${pid}`), 403, "projects: deleting refused");
        t.status(await look(`/api/history?model=Project&id=${pid}`), 200, "history: a project's history");

        // The live board: jobs with job numbers, Completed and back, allocations on a Completed job, attach / merge.
        const nj = await act("POST", "/api/jobs", { projectId: pid, title: `RC coord renamed ${tag}`, date: D, shift: "DAY", startTime: "7am", endTime: "3:30pm", status: "ACTIVE", siteCode: `RC-J${tag}b`, dateCheckNote: "release check" });
        t.status(nj, 201, "board: he adds a live job with its job number");
        const jid = nj.body?.id;
        if (jid) {
          t.status(await act("PATCH", `/api/jobs/${jid}`, { siteCode: `RC-J${tag}c`, startTime: "6am", endTime: "2:30pm", dayBrief: "Tip fee $450 - cash" }), 200, "board: job number, times and a day brief with an amount");
          t.status(await look(`/api/history?model=Job&id=${jid}`), 200, "history: a job's history (board tools)");
          const people = await c.db.resource.findMany({ where: { type: "PERSONNEL", active: true, maxDaysPerWeek: null, assignments: { none: { job: { date: new Date(D) } } } }, select: { id: true }, take: 3 });
          if (people.length >= 3) {
            const as = await act("POST", "/api/assignments", { jobId: jid, resourceId: people[0].id });
            t.status(as, 201, "board: he puts someone on");
            t.status(await act("PATCH", `/api/jobs/${jid}`, { status: "COMPLETED" }), 200, "board: he marks the job Completed");
            if (as.body?.id) t.status(await act("PATCH", `/api/assignments/${as.body.id}`, { role: "Leading hand" }), 200, "Completed job: he sets a role");
            const as2 = await act("POST", "/api/assignments", { jobId: jid, resourceId: people[1].id });
            t.status(as2, 201, "Completed job: he puts someone on");
            if (as2.body?.id) t.status(await act("DELETE", `/api/assignments/${as2.body.id}`), 200, "Completed job: he takes them off");
            // The days-a-week override stays the Admin's, as for a Manager: a person on 1 day a week, already on another day
            // of D's week (set on the copy), can't be put on D by him - with or without a reason.
            const dow = new Date(`${D}T12:00:00Z`).getUTCDay(); // 0 Sun .. 6 Sat; the week is Mon-Sun
            const other = plusDays(Number((Date.parse(D) - Date.parse(c.today)) / 86_400_000) + (dow === 1 ? 1 : -1));
            const lim = people[2].id;
            await c.db.resource.update({ where: { id: lim }, data: { maxDaysPerWeek: 1 } });
            const oj = await (await c.post("/api/jobs", "MANAGER", { title: `RC limit ${tag}`, date: other, shift: "NIGHT", status: "ACTIVE", dateCheckNote: "release check" })).json().catch(() => null);
            if (oj?.id && (await c.post("/api/assignments", "MANAGER", { jobId: oj.id, resourceId: lim })).status === 201) {
              t.status(await send("POST", "/api/assignments", { jobId: jid, resourceId: lim }), 409, "days-a-week limit: over it refused for him (409)");
              t.status(await send("POST", "/api/assignments", { jobId: jid, resourceId: lim, overrideReason: "short-staffed" }), 403, "override: going over the limit with a reason refused (an Admin's)");
            } else t.note("couldn't set up the days-a-week limit on the copy - the override refusal isn't exercised");
            await c.db.resource.update({ where: { id: lim }, data: { maxDaysPerWeek: null } });
            if (oj?.id) await c.del(`/api/jobs/${oj.id}`, "MANAGER", { reason: "Release check clean-up" });
            t.status(await act("PATCH", `/api/jobs/${jid}`, { status: "ACTIVE" }), 200, "board: he re-opens the job");
            if (as.body?.id) t.status(await act("DELETE", `/api/assignments/${as.body.id}`), 200, "board: he takes them off");
          } else t.note("fewer than 3 free people on the copy - allocations on a Completed job aren't exercised");
          // Attach and merge a loose job (a Manager's tools until 10 Dec 2026).
          const loose = await act("POST", "/api/jobs", { title: `RC loose ${tag}`, date: D, shift: "DAY", status: "ACTIVE", dateCheckNote: "release check" });
          if (t.status(loose, 201, "board: a loose job (no project)") && loose.body?.id)
            t.status(await act("POST", `/api/jobs/${loose.body.id}/merge-into`, { targetJobId: jid, reason: "Release check merge" }), 200, "board: he merges a loose job into its project's job");
          // AB-007 option B (Ilies approved 10 Dec 2026): a loose job WITH sign-ins - its hours would take the project's break.
          const loose3 = await act("POST", "/api/jobs", { title: `RC loose c ${tag}`, date: D, shift: "DAY", status: "ACTIVE", dateCheckNote: "release check" });
          if (t.status(loose3, 201, "board: a loose job to sign someone in on") && loose3.body?.id) {
            const sa = await c.db.siteAttendance.create({ data: { jobId: loose3.body.id, date: D, workerName: "RC Worker", company: "RC Hire", signInAt: new Date(`${D}T20:00:00.000Z`), signInMethod: "MANUAL", allocated: false } });
            const MSG = "Sign-ins on this job - their hours would change; a Manager attaches it.";
            const mr = await act("POST", `/api/jobs/${loose3.body.id}/merge-into`, { targetJobId: jid, reason: "Release check merge" });
            t.ok(mr.status === 409 && mr.body?.error === MSG, "AB-007: his merge of a loose job with sign-ins is refused (409, the message)", JSON.stringify([mr.status, mr.body]));
            const ar = await act("PATCH", `/api/jobs/${loose3.body.id}`, { projectId: pid });
            t.ok(ar.status === 409 && ar.body?.error === MSG, "AB-007: his attach of a loose job with sign-ins is refused (409, the message)", JSON.stringify([ar.status, ar.body]));
            t.ok((await c.db.siteAttendance.findUnique({ where: { id: sa.id }, select: { jobId: true } }))?.jobId === loose3.body.id, "AB-007: nothing moved");
            t.status(await c.post(`/api/jobs/${loose3.body.id}/merge-into`, "MANAGER", { targetJobId: jid, reason: "Release check merge (Manager)" }), 200, "AB-007: a Manager merges it (unchanged)");
            await c.db.siteAttendance.delete({ where: { id: sa.id } }); // the copy only - the job is cancelled below
          }
          const loose2 = await act("POST", "/api/jobs", { title: `RC loose b ${tag}`, date: plusDays(43), shift: "NIGHT", status: "ACTIVE", dateCheckNote: "release check" });
          if (t.status(loose2, 201, "board: another loose job") && loose2.body?.id) {
            t.status(await act("PATCH", `/api/jobs/${loose2.body.id}`, { projectId: pid }), 200, "board: he attaches it to a project (no sign-ins - AB-007 allows it)");
            t.status(await act("PATCH", `/api/jobs/${loose2.body.id}`, { status: "COMPLETED" }), 200, "board: marked Completed");
            t.status(await act("DELETE", `/api/jobs/${loose2.body.id}`, { reason: "Release check" }), 200, "board: he cancels a Completed job (kept, with the reason)");
          }
          const be = await c.db.boardEdit.count({ where: { userId: U.COORDINATOR.id, date: D } });
          t.ok(be >= 2, "board: his changes are in the board history under his login", `${be} rows`);
          t.status(await act("POST", "/api/jobs/copy", { from: plusDays(41), to: plusDays(42) }), 200, "board: copy a day");
          t.status(await act("POST", "/api/jobs/clear", { date: plusDays(42) }), 200, "board: clear a day");
          t.status(await act("PATCH", `/api/jobs/${jid}`, { status: "INACTIVE", notRunning: true }), 200, "board: stand the job down");
          t.status(await act("DELETE", `/api/jobs/${jid}`, { reason: "Release check" }), 200, "board: he cancels the job (kept, with the reason)");
        }
        t.status(await c.patch(`/api/projects/${pid}`, "MANAGER", { archived: true }), 200, "a Manager archives the test project (clean-up)");
        t.status(await send("PATCH", `/api/projects/${pid}`, { name: "RC archived rename" }), 403, "projects: an archived project stays a Manager's");
      }

      // Close a day as a Manager does; re-opening stays an Admin's.
      let DC = plusDays(61);
      while ((await c.db.dayClose.findUnique({ where: { date: DC }, select: { status: true } }))?.status === "CLOSED") DC = plusDays(Number((Date.parse(DC) - Date.parse(c.today)) / 86_400_000) + 1);
      t.status(await act("POST", "/api/day-close", { date: DC, action: "close" }), 200, "Day Review: he closes a day");
      // AB-009 (Ilies approved 10 Dec 2026): his day close is on the owner's strip under that day.
      if (U.OWNER) {
        const ds = await c.json(`/api/board/coordinator-changes?date=${DC}`, "OWNER");
        t.ok(ds.status === 200 && (ds.body?.changes ?? []).some((r) => r.lines.some((l) => /Closed the day$/.test(l))), "AB-009: the owner's strip for that day shows his 'Closed the day'", JSON.stringify(ds.body)?.slice(0, 300));
      }
      t.status(await send("POST", "/api/day-close", { date: DC, action: "reopen", reason: "rc" }), 403, "Day Review: re-opening a closed day refused (an Admin's)");
      t.status(await send("POST", "/api/jobs/clear", { date: DC }), 409, "clear: a closed day refused for him");
      t.status(await c.post("/api/day-close", "ADMIN", { date: DC, action: "reopen", reason: "Release check clean-up" }), 200, "an Admin re-opens it (clean-up)");

      // The Needs attention card on his board: the Operations card, no tender checks; Done / Snooze as a Manager.
      const fc = await look("/api/findings/card?for=board");
      const lines = [...(fc.body?.top ?? []), ...(fc.body?.more ?? [])].flatMap((e) => (e.kind === "ONE" ? [e.line] : e.items ?? []));
      t.ok(fc.status === 200 && lines.every((l) => !/^TENDER_/.test(l.rule ?? "")), "findings: his board card has no tender checks", `${lines.length} lines`);
      const pick = lines.find((l) => l.canAct && l.rule !== "HIRE_OVERDUE");
      if (pick) {
        t.status(await send("POST", `/api/findings/${pick.id}`, { action: "ACKNOWLEDGE" }), 403, "findings: only Done / Snooze from his card");
        t.status(await act("POST", `/api/findings/${pick.id}`, { action: "DISMISS", kind: "ACCEPTED_RISK", until: plusDays(30), reason: "Release check snooze" }), 200, "findings: he snoozes a board-card item 30 days (as a Manager)");
      } else t.note("no open board-card finding on the copy - his Done / Snooze isn't exercised");
      const tender = await c.db.finding.findFirst({ where: { ruleCode: { startsWith: "TENDER_" }, status: { in: ["OPEN", "ACKNOWLEDGED"] } }, select: { id: true } });
      if (tender) t.status(await send("POST", `/api/findings/${tender.id}`, { action: "RESOLVE", note: "rc" }), 404, "findings: a tender check is never his");

      // Still never: the day sheet, the email list, the registers' pay / rates, the history of a register.
      t.status(await send("POST", "/api/board/sends", { date: plusDays(1), how: "COPY" }), 403, "board: sending the day sheet refused");
      t.status(await send("POST", "/api/sheet-emails", { emails: ["rc@loboscontracting.com.au"] }), 403, "board: the sheet email list refused");
      const person = await c.db.resource.findFirst({ where: { type: "PERSONNEL", active: true }, select: { id: true } });
      if (person) {
        t.status(await send("PATCH", `/api/resources/${person.id}`, { role: "Supervisor" }), 403, "registers: a Labour-register edit refused");
        t.status(await send("PATCH", `/api/resources/${person.id}`, { ordinaryRate: 1 }), 403, "registers: a pay rate edit refused");
        t.status(await c.get(`/api/history?model=Resource&id=${person.id}`, C), 403, "history: a register's history refused");
      }
      t.status(await send("POST", "/api/resources", { name: "RC person", type: "PERSONNEL" }), 403, "registers: adding a person refused (hire only)");

      // CL-006 / CL-011 kept: the Yard and test names.
      const tag2 = Date.now() % 100000;
      t.status(await send("POST", "/api/projects", { name: "Yard" }), 400, "CL-006: a project named Yard refused");
      t.status(await send("POST", "/api/projects", { name: "TEST x" }), 400, "CL-006: a project named TEST x refused");
      const yard = await c.db.project.findFirst({ where: { name: { in: ["Yard", "yard", "YARD"] }, archived: false }, select: { id: true, name: true } });
      if (yard) {
        t.status(await send("PATCH", `/api/projects/${yard.id}`, { name: "Yard depot" }), 400, "CL-006: renaming the Yard project refused");
        t.ok((await c.db.project.findUnique({ where: { id: yard.id }, select: { name: true } }))?.name === yard.name, "the Yard project keeps its name");
      } else t.note("no Yard project on the copy - its rename refusal isn't exercised");
      const site = await act("POST", "/api/projects", { name: `RC CL site ${tag2}`, status: "ACTIVE" });
      if (t.status(site, 201, "a site project for the rename test") && site.body?.id) {
        t.status(await send("PATCH", `/api/projects/${site.body.id}`, { name: "TEST rename" }), 400, "CL-006: renaming a site into a test project refused");
        const j = await act("POST", "/api/jobs", { title: `RC CL job ${tag2}`, date: plusDays(55), shift: "NIGHT", status: "ACTIVE", dateCheckNote: "release check" });
        if (j.body?.id) {
          t.status(await send("PATCH", `/api/jobs/${j.body.id}`, { title: "TEST x" }), 400, "CL-011: renaming a job to TEST x refused");
          t.status(await c.del(`/api/jobs/${j.body.id}`, "MANAGER", { reason: "Release check clean-up" }), 200, "a Manager cancels it (clean-up)");
        }
        t.status(await send("POST", "/api/jobs", { title: "TEST x", date: plusDays(55), shift: "DAY", dateCheckNote: "release check" }), 400, "CL-011: a new job named TEST x refused");
        t.status(await c.patch(`/api/projects/${site.body.id}`, "MANAGER", { archived: true }), 200, "a Manager archives it (clean-up)");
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

    // (10) No dollar figure in anything he received (the board and project replies of (2) / (4b) aside - a Manager's, money
    // included, since 10 Dec 2026) - except office chat, where amounts are allowed for every office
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
        // AB-002: a project change by him counts too (today, Sydney - a project change has no board day).
        const renameAt = new Date();
        const ap = await act("POST", "/api/projects", { name: `RC alert project ${tag}`, status: "ACTIVE" });
        t.status(ap, 201, "AB-002: the coordinator adds a project");
        // AB-009: his contact add on a project counts too ("<project>: contacts" under today).
        if (ap.body?.id) t.status(await act("POST", `/api/projects/${ap.body.id}/contacts`, { name: "RC Contact", company: "RC Builders", role: "Site manager" }), 201, "AB-009: the coordinator adds a project contact");
        const todayKey = `${U.COORDINATOR.id}|${c.today}`;
        const laterAll = tick(11);
        const later = mineOnly(laterAll);
        // AB-001: at most 3 day alerts a tick, oldest days first - the rest in one summary. The earlier sections changed
        // other days too, so this day's alert is either its own "made 1 more change" or a SUMMARY line naming it.
        t.ok(later.length === 1 && later[0].changes === 1 && /^Release /.test(later[0].title) && (
          (later[0].kind === "MORE" && /made 1 more change to [A-Z][a-z]{2} \d{1,2} [A-Z][a-z]{2} \(RC alert coord /.test(later[0].title))
          || (later[0].kind === "SUMMARY" && /also changed \d+ other days?: /.test(later[0].title))),
          "batching: 10 minutes on - one 'made 1 more change to <day> (<site>)' alert (or that day in the tick's summary), the coordinator's first name", JSON.stringify(later));
        const singles = (laterAll ?? []).filter((x) => x.kind !== "SUMMARY");
        const summaries = new Set((laterAll ?? []).filter((x) => x.kind === "SUMMARY").map((x) => x.title));
        t.ok(singles.length <= 3 && summaries.size <= 1, "AB-001: at most 3 day alerts and one summary in a tick", JSON.stringify((laterAll ?? []).map((x) => [x.date, x.kind])));
        const todayMarks = await c.db.shiftReminder.findMany({ where: { jobId: todayKey, kind: { startsWith: "COORD_BOARD:" }, sentAt: { gt: renameAt } }, select: { kind: true, people: true } });
        t.ok(todayMarks.length >= 1, "AB-002: his project change is alerted under today (a marker after it)", JSON.stringify(todayMarks));
        const ps = await c.json(`/api/board/coordinator-changes?date=${c.today}`, "OWNER");
        t.ok(ps.status === 200 && (ps.body?.changes ?? []).some((r) => r.lines.some((l) => l.includes(`RC alert project ${tag}`))) && noMoney(JSON.stringify(ps.body ?? {})), "AB-002: today's strip lists his project change, money-free", JSON.stringify(ps.body)?.slice(0, 300));
        t.ok(/no-store/.test((await c.get(`/api/board/coordinator-changes?date=${c.today}`, "OWNER")).headers.get("cache-control") ?? ""), "AB-005: the strip is never cached (no-store)");
        t.ok((ps.body?.changes ?? []).some((r) => r.lines.some((l) => l.endsWith(`RC alert project ${tag}: contacts`))), "AB-009: today's strip lists his contact add ('<project>: contacts' - no contact details)", JSON.stringify(ps.body)?.slice(0, 400));
        t.ok(!JSON.stringify(ps.body ?? {}).includes("RC Contact"), "AB-009: the contact's own details are not on the strip");
        if (ap.body?.id) t.status(await c.patch(`/api/projects/${ap.body.id}`, "MANAGER", { archived: true }), 200, "a Manager archives the test project (clean-up)");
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
