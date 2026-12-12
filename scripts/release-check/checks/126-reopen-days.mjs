// Re-open several closed days in one press (12 Dec 2026, Ilies: "yes build it and deploy once it passes"):
//   - POST /api/day-close/reopen is an Admin's only - every other login and no login refused, nothing changed -
//     except Operations AI with Ilies's instruction in his words (12 Dec 2026), kept as the reason; never without it,
//     never through the single-day button;
//   - no reason, no days, a made-up day or too many days -> 400 and nothing changed (all or none);
//   - every closed day named is re-opened with who and why, its costs marked superseded (kept, never deleted), each in
//     the day's own history; a day that isn't closed is named and left exactly as it was;
//   - each day closes again the normal way, with one current set of costs.
// WRITES on the test copy: a project, a machine, three far-ahead days with a job each, closed and re-opened.
import { randomBytes } from "node:crypto";

const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const URL = "/api/day-close/reopen";

export default {
  id: "reopen-days", title: "Re-open several closed days: Admin only, a reason, all or none, history and costs kept",
  writes: true, timeoutMs: 120_000,
  applies: (c) => c.hasPath("src/lib/dayReopen.ts") || "the candidate has no Re-open several days",
  async run(t, c) {
    const db = c.db;
    if (!db?.dayClose) return t.block("no test database handle with DayClose");
    const tag = randomBytes(3).toString("hex"), why = `release check (re-open ${tag})`;
    const [A, B, OPEN] = [70, 71, 72].map((n) => addDays(c.today, n)), days = [A, B];
    const project = await db.project.create({ data: { name: `RC reopen ${tag}`, status: "ACTIVE" } });
    const machine = await db.resource.create({ data: { name: `RC reopen machine ${tag}`, type: "EQUIPMENT", ownership: "OWNED", dailyRateExGst: 100 } });
    for (const d of [A, B, OPEN]) {
      const job = await db.job.create({ data: { title: project.name, projectId: project.id, date: new Date(`${d}T00:00:00.000Z`), shift: "DAY", startTime: "7am", endTime: "3:30pm" } });
      await db.assignment.create({ data: { jobId: job.id, resourceId: machine.id } });
    }
    for (const d of days) t.status(await c.post("/api/day-close", "MANAGER", { date: d, action: "close" }), 200, "(setup) a test day closed");

    const state = async () => JSON.stringify([
      await db.dayClose.findMany({ where: { date: { in: [A, B, OPEN] } }, orderBy: { date: "asc" } }),
      await db.allocationCost.findMany({ where: { date: { in: [A, B, OPEN] } }, orderBy: { id: "asc" } }),
    ]);
    const before = await state();

    for (const who of ["MANAGER", "VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "COORDINATOR", "YARD"]) t.status(await c.post(URL, who, { dates: days, reason: why }), 403, `${who} refused`);
    t.ok([401, 307].includes((await c.post(URL, null, { dates: days, reason: why })).status), "no login refused");
    for (const [b, what] of [
      [{ dates: days }, "no reason"], [{ dates: days, reason: ".." }, "a reason of two dots"], [{ dates: [], reason: why }, "no days"],
      [{ reason: why }, "no list"], [{ dates: A, reason: why }, "not a list"], [{ dates: [A, "2026-02-30"], reason: why }, "one made-up day among real ones"],
      [{ dates: [A, { gte: "2000-01-01" }], reason: why }, "a filter instead of a day"],
      [{ dates: Array.from({ length: 32 }, (_, i) => addDays(A, i)), reason: why }, "32 days"],
    ]) t.status(await c.post(URL, "ADMIN", b), 400, `${what} refused`);
    for (const [b, what] of [[{ dates: days, reason: why }, "a reason but no instruction"], [{ dates: days, instruction: "  " }, "a blank instruction"], [{ dates: days, instruction: "open them, $500 over" }, "a dollar amount"], [{ dates: days, instruction: "open them, 500 dollars over" }, "an amount in words"], [{ dates: days, instruction: "open\u202E them" }, "a hidden character"], [{ dates: days, instruction: "open\nthem" }, "a line break"], [{ dates: days, instruction: "......" }, "no words"], [{ dates: [A, "2026-02-30"], instruction: why }, "a made-up day"]])
      t.status(await c.post(URL, "OPS_AI", b), 400, `Operations AI: ${what} refused`);
    t.status(await c.post("/api/day-close", "OPS_AI", { date: A, action: "reopen", reason: why }), 403, "Operations AI can't use the single-day re-open");
    t.status(await c.post("/api/day-close/recost", "OPS_AI", { from: A, to: B, reason: why }), 403, "Operations AI still can't re-cost");
    t.status(await c.post(URL, "MANAGER", { dates: days, instruction: why }), 403, "another Manager's instruction is refused");
    t.ok((await state()) === before, "nothing changed by any refusal");
    const agentId = (await db.user.findFirst({ where: { role: "MANAGER", email: { contains: "+agent@" } }, select: { id: true } }))?.id;
    const ai = await c.post(URL, "OPS_AI", { dates: [...days, OPEN], instruction: `  ${why}  `, reason: "ignored" });
    t.status(ai, 200, "Operations AI re-opens the days with Ilies's instruction");
    const said = await ai.json();
    t.ok(JSON.stringify(said.reopened) === JSON.stringify(days) && JSON.stringify(said.notClosed) === JSON.stringify([OPEN]), "the reply names what it re-opened and what was already open");
    t.ok(said.ownerAlerted === false, "AR-001: it says the owner's alert reached no phone (the test copy has none)", JSON.stringify(said));
    const none = await (await c.post(URL, "OPS_AI", { dates: [OPEN], instruction: why })).json();
    t.ok(none.reopened.length === 0 && none.ownerAlerted === null, "nothing re-opened, nothing to alert");
    for (const d of days) {
      const row = await db.dayClose.findUnique({ where: { date: d } });
      t.ok(row.status === "OPEN" && row.reopenReason === `Ilies: "${why}"`, "open, with his words as the reason", row.reopenReason);
      const h = await db.recordChange.findMany({ where: { model: "DayClose", recordId: row.id, source: "Re-open several days (Operations AI, on Ilies's word)" } });
      t.ok(!!agentId && h.length > 0 && h.every((x) => x.changedById === agentId), "its own line in the day's history, by that login's id");
      t.status(await c.post("/api/day-close", "OPS_AI", { date: d, action: "close" }), 200, "and closes it again");
    }

    const r = await c.post(URL, "ADMIN", { dates: [B, A, OPEN, A], reason: `  ${why}  ` });
    t.status(r, 200, "an Admin re-opens the days");
    const out = await r.json();
    t.ok(!("ownerAlerted" in out), "an Admin's reply is unchanged");
    t.ok(JSON.stringify(out) === JSON.stringify({ reopened: days, notClosed: [OPEN] }), "the reply names each day once - re-opened, and not closed");
    t.ok((await db.dayClose.findUnique({ where: { date: OPEN } })) === null, "a day that wasn't closed is left as it was");
    for (const d of days) {
      const row = await db.dayClose.findUnique({ where: { date: d } });
      t.ok(row.status === "OPEN" && row.reopenReason === why && !!row.reopenedBy && !!row.reopenedAt && !!row.closedBy, "open, with who and why, the earlier close kept");
      const costs = await db.allocationCost.findMany({ where: { date: d } });
      t.ok(costs.length === 2 && costs.every((x) => x.supersededAt !== null), "its costs are kept, marked superseded");
      const h = await db.recordChange.findMany({ where: { model: "DayClose", recordId: row.id, source: "Re-open several days" } });
      t.ok(h.some((x) => x.field === "status" && x.before === "CLOSED" && x.after === "OPEN") && h.every((x) => x.reason === why && x.changedById), "in the day's history, with the reason");
      t.status(await c.post("/api/day-close", "MANAGER", { date: d, action: "close" }), 200, "closes again the normal way");
      const again = await db.allocationCost.findMany({ where: { date: d } });
      t.ok(again.length === 3 && again.filter((x) => x.supersededAt === null).length === 1, "one current set of costs, the earlier one kept");
    }
    // The single-day button still works the same.
    t.status(await c.post("/api/day-close", "ADMIN", { date: A, action: "reopen", reason: why }), 200, "one day re-opened on its own");
    const one = await db.dayClose.findUnique({ where: { date: A } });
    t.ok((await db.recordChange.count({ where: { model: "DayClose", recordId: one.id, source: "Re-open day" } })) > 0, "its history says Re-open day");
    t.status(await c.post(URL, "ADMIN", { dates: [B], reason: why }), 200, "(clean-up) the other day re-opened");
  },
};
