// Calendar events (Ilies approved 1 Dec 2026: "Events that aren't jobs" - site visits, dilapidations, inductions,
// meetings, deliveries, inspections; who adds / edits: "Managers, Admins + Alex"; src/lib/calendarEvents/).
//   (1) Access, every login: GET /api/calendar/events = Viewer and up + the coordinator (the calendar's own access);
//       timesheets / accounts / director / yard refused, no login 401. Add / change / cancel / restore = Managers,
//       Admins (the owner too), the coordinator and the Building Agent (a MANAGER login) - Viewer, timesheets,
//       accounts, director and yard 403.
//   (2) Validation: a real date inside a year back .. two years ahead, a known kind, clear times, title 2-120, address
//       200, note 1000, a project that exists; any "$" or money phrase in the title, address or note refused.
//   (3) Lost updates: a change / cancel / restore with an old updatedAt -> 409; a cancelled event can't be changed
//       until it's restored; a cancel needs a reason.
//   (4) Append-only history: CREATED, EDITED (before / after of just what changed), CANCELLED (why), RESTORED - one row
//       each, in the database and on GET /api/calendar/events/:id; there is no DELETE.
//   (5) Never a job: an event never shows on the board (/api/jobs), the calendar's jobs (/api/calendar), Day Review or
//       Tracking, and adds no Job row; the replies the Viewer and the coordinator get carry no "$" figure.
// WRITES on the test copy: a handful of events (cancelled at the end - nothing deleted).
import { randomBytes } from "node:crypto";
import { noMoney } from "../lib/context.mjs";

const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
const READERS = ["MANAGER", "MANAGER_DIRECTOR", "ADMIN", "ADMIN_PLAIN", "VIEWER", "COORDINATOR", "OWNER", "OPS_AI"];
const EDITORS = ["MANAGER", "MANAGER_DIRECTOR", "ADMIN", "ADMIN_PLAIN", "COORDINATOR", "OWNER", "OPS_AI"];
const REFUSED_READ = ["TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"];
const REFUSED_WRITE = ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"];

export default {
  id: "calendar-events", title: "Calendar events: who reads / adds, validation and no money, 409 on a stale edit, append-only history, never on the board or costs",
  writes: true, timeoutMs: 600_000,
  applies: (c) => c.hasPath("src/lib/calendarEvents/rules.ts") || "needs lib/calendarEvents/rules.ts",
  async run(t, c) {
    const db = c.db;
    if (!db?.calendarEvent) return t.block("no CalendarEvent table on the test copy");
    for (const k of [...new Set([...READERS, ...REFUSED_READ])]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const tag = `RC119-${randomBytes(3).toString("hex").toUpperCase()}`;
    const D = addDays(c.today, 3);
    const range = `from=${D}&to=${D}`;
    const made = [];
    const body = (o = {}) => ({ date: D, kind: "SITE_VISIT", title: `${tag} site visit`, startTime: "7am", endTime: "9am", ...o });
    const post = async (who, o) => { const r = await c.post("/api/calendar/events", who, body(o)); const j = await r.json().catch(() => null); if (r.status === 201 && j?.id) made.push({ id: j.id, who }); return { status: r.status, body: j }; };

    try {
      // ---- (1) access ----
      for (const k of READERS) t.status(await c.get(`/api/calendar/events?${range}`, k), 200, `GET events as ${k}`);
      for (const k of REFUSED_READ) t.status(await c.get(`/api/calendar/events?${range}`, k), 403, `GET events as ${k}`);
      t.status(await c.get(`/api/calendar/events?${range}`, null), 401, "GET events with no login");
      for (const k of EDITORS) t.status((await post(k, { title: `${tag} by ${k}` })).status, 201, `add an event as ${k}`);
      for (const k of REFUSED_WRITE) t.status((await post(k, { title: `${tag} by ${k}` })).status, 403, `add an event as ${k}`);
      t.status((await post(null, {})).status, 401, "add an event with no login");
      const list = await c.json(`/api/calendar/events?${range}`, "VIEWER");
      const mine = (list.body ?? []).filter((e) => e.title.startsWith(tag));
      t.ok(mine.length === EDITORS.length, `the Viewer sees the ${EDITORS.length} events the editors added (and none from the refused logins)`, `saw ${mine.length}`);
      const coord = mine.find((e) => e.title.endsWith("COORDINATOR"));
      t.ok(coord && coord.kind === "SITE_VISIT" && coord.kindLabel === "Site visit" && coord.startTime === "7am" && coord.cancelled === false, "an event comes back with its kind, label and times");

      const first = made[0];
      const ev = (await c.json(`/api/calendar/events/${first.id}`, "MANAGER")).body?.event;
      for (const k of REFUSED_WRITE) {
        t.status(await c.patch(`/api/calendar/events/${first.id}`, k, { title: `${tag} changed`, expectedUpdatedAt: ev?.updatedAt }), 403, `change an event as ${k}`);
        t.status(await c.post(`/api/calendar/events/${first.id}/cancel`, k, { reason: "test", expectedUpdatedAt: ev?.updatedAt }), 403, `cancel an event as ${k}`);
        t.status(await c.post(`/api/calendar/events/${first.id}/restore`, k, { expectedUpdatedAt: ev?.updatedAt }), 403, `restore an event as ${k}`);
      }
      for (const k of REFUSED_READ) t.status(await c.get(`/api/calendar/events/${first.id}`, k), 403, `GET one event as ${k}`);

      // ---- (2) validation and money ----
      const bad = [
        [{ date: "2026-02-30" }, "a date that doesn't exist"],
        [{ date: addDays(c.today, 800) }, "a date more than two years ahead"],
        [{ date: addDays(c.today, -400) }, "a date more than a year back"],
        [{ kind: "PARTY" }, "an unknown kind"],
        [{ startTime: "TBC" }, "a start time that isn't clear"],
        [{ startTime: null, endTime: "9am" }, "a finish with no start"],
        [{ startTime: "7am", endTime: "07:00" }, "a finish the same as the start"],
        [{ title: "x" }, "a one-letter title"],
        [{ title: `${tag} ${"a".repeat(120)}` }, "a title over 120 characters"],
        [{ address: "a".repeat(201) }, "an address over 200 characters"],
        [{ note: "a".repeat(1001) }, "a note over 1000 characters"],
        [{ projectId: "nope-not-a-project" }, "a project that doesn't exist"],
        [{ title: `${tag} quote $4,500` }, "a $ figure in the title"],
        [{ note: "The builder will pay 500 dollars for this" }, "a money phrase in the note"],
        [{ address: "Pay A$300 at gate 2" }, "a $ figure in the address"],
        [{ title: `${tag} \u202Eevil` }, "a right-to-left override in the title (CE-001)"],
        [{ note: "Zero\u200Bwidth note" }, "a zero-width space in the note (CE-001)"],
        [{ address: "Gate\u2066 3" }, "a bidi isolate in the address (CE-001)"],
      ];
      for (const [o, why] of bad) t.status((await post("MANAGER", o)).status, 400, `refused: ${why}`);
      const proj = await db.project.findFirst({ where: { archived: false }, select: { id: true, name: true } });
      if (proj) {
        const r = await post("COORDINATOR", { title: `${tag} dilapidation`, kind: "DILAPIDATION", projectId: proj.id, address: "Gate 3", note: "Bring the camera" });
        t.ok(r.status === 201 && r.body?.projectId === proj.id && r.body?.projectName === proj.name, "an event linked to a project carries the project's name");
      }

      // ---- (3) + (4) stale edits and the history ----
      const one = (await c.json(`/api/calendar/events/${first.id}`, "MANAGER")).body.event;
      t.status(await c.patch(`/api/calendar/events/${first.id}`, "MANAGER", { title: `${tag} changed`, expectedUpdatedAt: "2020-01-01T00:00:00.000Z" }), 409, "a change made against an old copy");
      t.status(await c.patch(`/api/calendar/events/${first.id}`, "MANAGER", { title: `${tag} changed` }), 409, "a change with no updatedAt");
      t.status(await c.patch(`/api/calendar/events/${first.id}`, "MANAGER", { title: `${tag} costs $90`, expectedUpdatedAt: one.updatedAt }), 400, "a change with a $ figure");
      const ed = await c.patch(`/api/calendar/events/${first.id}`, "COORDINATOR", { title: `${tag} changed`, endTime: "10am", expectedUpdatedAt: one.updatedAt });
      t.status(ed, 200, "the coordinator changes the title and finish");
      const after = await ed.json().catch(() => null);
      t.status(await c.patch(`/api/calendar/events/${first.id}`, "MANAGER", { title: `${tag} again`, expectedUpdatedAt: one.updatedAt }), 409, "a second change from the same old copy (lost update refused)");
      t.status(await c.post(`/api/calendar/events/${first.id}/cancel`, "MANAGER", { expectedUpdatedAt: after?.updatedAt }), 400, "a cancel with no reason");
      t.status(await c.post(`/api/calendar/events/${first.id}/cancel`, "MANAGER", { reason: "Rain\u202E out", expectedUpdatedAt: after?.updatedAt }), 400, "a cancel reason with a bidi override (CE-001)");
      const cn = await c.post(`/api/calendar/events/${first.id}/cancel`, "MANAGER", { reason: "Rained out", expectedUpdatedAt: after?.updatedAt });
      t.status(cn, 200, "cancel with a reason");
      const cancelled = await cn.json().catch(() => null);
      t.ok(cancelled?.cancelled === true && cancelled?.cancelReason === "Rained out", "the event says cancelled, and why");
      t.status(await c.patch(`/api/calendar/events/${first.id}`, "MANAGER", { title: `${tag} x`, expectedUpdatedAt: cancelled?.updatedAt }), 409, "a cancelled event can't be changed until restored");
      const hidden = await c.json(`/api/calendar/events?${range}`, "MANAGER");
      t.ok(!(hidden.body ?? []).some((e) => e.id === first.id), "a cancelled event leaves the calendar");
      const shown = await c.json(`/api/calendar/events?${range}&cancelled=1`, "MANAGER");
      t.ok((shown.body ?? []).some((e) => e.id === first.id && e.cancelled), "... and is still there with cancelled=1 (kept, not deleted)");
      const rs = await c.post(`/api/calendar/events/${first.id}/restore`, "ADMIN", { expectedUpdatedAt: cancelled?.updatedAt });
      t.status(rs, 200, "restore");
      t.status(await c.del(`/api/calendar/events/${first.id}`, "OWNER"), [404, 405], "there is no DELETE");
      const full = (await c.json(`/api/calendar/events/${first.id}`, "VIEWER")).body;
      const acts = (full?.history ?? []).map((h) => h.action).join(",");
      t.ok(acts === "CREATED,EDITED,CANCELLED,RESTORED", "history: CREATED, EDITED, CANCELLED, RESTORED", acts);
      const edit = (full?.history ?? []).find((h) => h.action === "EDITED");
      t.ok(edit && Object.keys(edit.after ?? {}).sort().join() === "endTime,title" && edit.before?.endTime === "9am" && edit.after?.endTime === "10am", "the EDITED row holds only what changed, before and after", JSON.stringify(edit));
      t.ok((full?.history ?? []).find((h) => h.action === "CANCELLED")?.reason === "Rained out", "the CANCELLED row keeps the reason");
      const rows = await db.calendarEventChange.count({ where: { eventId: first.id } });
      t.ok(rows === 4, "four history rows in the database", `got ${rows}`);

      // ---- (5) never a job, never money ----
      const jobsAt = await db.job.count({ where: { date: new Date(D + "T00:00:00.000Z") } });
      const board = await c.text(`/api/jobs?date=${D}`, "MANAGER");
      t.ok(board.status === 200 && !board.text.includes(tag), "the board for that day doesn't show the events");
      const cal = await c.text(`/api/calendar?${range}`, "MANAGER");
      t.ok(cal.status === 200 && !cal.text.includes(tag), "the calendar's jobs for that day don't include them");
      const dr = await c.text(`/api/day-review?date=${D}`, "MANAGER");
      t.ok(!dr.text.includes(tag), "Day Review doesn't include them", `status ${dr.status}`);
      const tr = await c.text(`/api/tracking`, "ADMIN");
      t.ok(!tr.text.includes(tag), "Tracking doesn't include them", `status ${tr.status}`);
      t.ok((await db.job.count({ where: { title: { contains: tag } } })) === 0, "no Job row was made for an event");
      t.ok((await db.job.count({ where: { date: new Date(D + "T00:00:00.000Z") } })) === jobsAt, "the day's job count is unchanged");
      for (const k of ["VIEWER", "COORDINATOR"]) {
        const r = await c.text(`/api/calendar/events?${range}`, k);
        t.ok(r.status === 200 && noMoney(r.text) && !/[$＄﹩]/.test(r.text), `no $ in the events reply to ${k}`);
      }
    } finally {
      // Tidy the copy: cancel what was made (append-only - nothing is deleted; the test copy is thrown away anyway).
      for (const m of made) {
        try {
          const e = (await c.json(`/api/calendar/events/${m.id}`, "MANAGER")).body?.event;
          if (e && !e.cancelled) await c.post(`/api/calendar/events/${m.id}/cancel`, "MANAGER", { reason: "release check tidy-up", expectedUpdatedAt: e.updatedAt });
        } catch { /* best effort */ }
      }
    }
  },
};
