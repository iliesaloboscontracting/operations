// My hours (Ilies, 30 Nov 2026: "approve the my hours plan with share"). A crew member's own week on their own phone, at
// /site/in/hours, from POST /api/site/in/hours with the "my hours" pass (never in an address).
//   (1) Refused without a good pass: none, rubbish, another phone's device id, the pass in the address - 401 with the plain
//       words; an unknown action 400. The hours pass is not a travel pass.
//   (2) Who gets a pass: a sign-in on the supervisor's QR (in its reply); an office / yard / truck point (counts straight
//       away); a site poster - NOT until the supervisor confirms it, then the phone claims it. A claim from another phone,
//       or for another person, gets nothing; a removed sign-in stops the pass working and can't be claimed.
//   (3) The hours are the timesheets' own: a staff member's week = their row on /api/timesheets (every line's hours and
//       lunch, the week total), this week and last week; a hire worker's = their row on /api/timesheets/labour-hire.
//       Status: Open / Approved as the week's lock; accounts' QUERY shows its line.
//   (4) Only this week and the 4 before it (older / later 400); only the person's own lines (no other name); a narrow
//       reply (no ids, no rate, no pay basis); no $ anywhere; read only; 60 a minute per pass (429); the page opens with
//       no login; no outbound call.
// WRITES on the test copy: made-up people (a supervisor + three crew), a project with a job today, a supervisor link, a
// site poster, a yard point, sign-ins (two seeded last week), a QUERY PayWeekReview for this week, one sign-in removed;
// at the end everyone is signed out, links revoked and people switched off.
import { readFileSync } from "node:fs";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const NO_PASS = "Sign in on your supervisor's QR to see your hours here.";
const addDays = (iso, n) => new Date(new Date(iso + "T12:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);

export default {
  id: "my-hours", title: "My hours: the crew's own week on their phone - pass rules (QR yes, unconfirmed poster no, confirmed poster yes), hours = the timesheets', 5-week window, no $",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/app/api/site/in/hours/route.ts") || "needs the my-hours route",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    const net = () => { try { return readFileSync(c.p.netLog, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
    const net0 = net();
    const tag = Date.now().toString(36);
    const today = c.today;
    const phone = []; // every reply a phone got
    const people = [], links = [];
    const keep = async (r) => { const text = await r.text().catch(() => ""); phone.push(text); let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body, text }; };
    const hours = async (body) => keep(await c.post("/api/site/in/hours", null, body));
    const week = async (pass, deviceId, w) => hours({ action: "WEEK", pass, deviceId, ...(w ? { week: w } : {}) });
    const claim = async (me, deviceId) => hours({ action: "CLAIM", me, deviceId });

    // Seed: a project with a day job today whose hours cover the whole day (a poster sign-in works whenever this runs).
    const P = await db.project.create({ data: { name: `RC my hours ${tag}`, status: "ACTIVE", unpaidBreakMinutes: 30 } });
    const job = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${today}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "1am", endTime: "10pm" } });
    const mk = async (x) => { const r = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: `Rc115${x} Tester ${tag}` } }); people.push(r.id); return r; };
    const S = await mk("s"), A = await mk("a"), B = await mk("b"), C = await mk("c");
    for (const r of [S, A, B]) await db.assignment.create({ data: { jobId: job.id, resourceId: r.id } });
    const sup = await makeLink(db, "SUPERVISOR", S.id); links.push(sup.id);
    const poster = await makeLink(db, "POSTER", null, { projectId: P.id }); links.push(poster.id);
    const yard = await makeLink(db, "POSTER", null, { place: "YARD" }); links.push(yard.id);
    const dev = (x) => `rc115${x}${tag}`;
    const qr = async () => {
      const s = await c.json(c.site(sup, "/signin"), null);
      phone.push(JSON.stringify(s.body ?? {}));
      return s.body?.jobs?.find((j) => j.id === job.id)?.qrUrl?.match(/\/in\/([^/?#]+)$/)?.[1] ?? "none";
    };
    const sign = async (code, jobId, action, who, deviceId) => {
      const scan = await c.json(`/api/site/in/${encodeURIComponent(code)}`, null);
      phone.push(JSON.stringify(scan.body ?? {}));
      return keep(await c.post("/api/site/in/sign", null, { ticket: scan.body?.ticket, jobId, action, deviceId, gps: { status: "DENIED" }, ...who }));
    };

    // (1) No pass.
    const none = await week(undefined, dev("a"));
    t.ok(none.status === 401 && none.body?.error === NO_PASS, "no pass: 401 with the plain words", `${none.status} ${none.body?.error ?? ""}`);
    t.status(await week("rubbish.pass", dev("a")), 401, "a made-up pass: 401");
    t.status(await hours({ action: "SOMETHING" }), 400, "an unknown action: 400");
    t.status(await claim({ resourceId: A.id }, dev("a")), 404, "a claim before any sign-in: nothing (404)");

    // (2) The supervisor's QR: the pass comes in the sign-in reply.
    const inA = await sign(await qr(), job.id, "IN", { resourceId: A.id }, dev("a"));
    if (!t.ok(inA.status === 200 && typeof inA.body?.hoursPass?.pass === "string" && typeof inA.body?.hoursPass?.expires === "number", "a supervisor-QR sign-in gives the phone its pass", `${inA.status} ${inA.text.slice(0, 120)}`)) return;
    const passA = inA.body.hoursPass.pass;
    t.ok(!passA.includes(A.id) && !/https?:|\?/.test(passA), "the pass holds no readable id or address");
    const wA = await week(passA, dev("a"));
    t.ok(wA.status === 200 && wA.body?.week?.name === A.name && wA.body.week.days?.length === 7, "with it, the phone reads the person's own week (7 days)", `${wA.status}`);
    t.status(await week(passA, dev("other")), 401, "the same pass from another phone (device id): 401");
    t.status(await keep(await c.get(`/api/site/in/hours?pass=${encodeURIComponent(passA)}&deviceId=${dev("a")}`, null)), 405, "the pass in the address: not accepted (no GET)");
    t.status(await keep(await c.post("/api/site/in/travel", null, { pass: passA, deviceId: dev("a"), action: "STATUS" })), 401, "the hours pass is not a travel pass");
    t.ok(await claim({ resourceId: A.id }, dev("other")).then((r) => r.status === 404), "a claim for A from another phone: nothing");

    // A site poster: no pass until the supervisor confirms; then the phone claims it.
    const inB = await sign(poster.secret, job.id, "IN", { resourceId: B.id }, dev("b"));
    t.ok(inB.status === 200 && inB.body?.hoursPass === undefined, "an unconfirmed site-poster sign-in gives no pass", `${inB.status} ${inB.text.slice(0, 120)}`);
    t.status(await claim({ resourceId: B.id }, dev("b")), 404, "...and nothing to claim while it waits for the supervisor");
    const attB = await db.siteAttendance.findFirst({ where: { resourceId: B.id, jobId: job.id }, orderBy: { signInAt: "desc" } });
    const conf = await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: attB?.id }));
    t.status(conf, 200, "the supervisor confirms B's poster sign-in on their link");
    const clB = await claim({ resourceId: B.id }, dev("b"));
    t.ok(clB.status === 200 && typeof clB.body?.hoursPass?.pass === "string", "once confirmed, the phone claims its pass", `${clB.status}`);
    t.status(await claim({ resourceId: A.id }, dev("b")), 404, "B's phone can't claim a pass for A");
    const wB = await week(clB.body?.hoursPass?.pass, dev("b"));
    t.ok(wB.status === 200 && wB.body?.week?.name === B.name, "B reads B's week", `${wB.status}`);

    // An office / yard / truck point counts straight away.
    const inC = await sign(yard.secret, yard.id, "IN", { resourceId: C.id }, dev("c"));
    t.ok(inC.status === 200 && typeof inC.body?.hoursPass?.pass === "string", "a yard point sign-in gives the pass (it counts straight away)", `${inC.status}`);
    const passC = inC.body?.hoursPass?.pass;
    t.status(await week(passC, dev("c")), 200, "C reads C's week");

    // A hire worker at the yard: keyed by name + company.
    const hire = { name: `Kim Rc${tag}`, company: "Advanced Labour Hire" };
    const inH = await sign(yard.secret, yard.id, "IN", { hire }, dev("h"));
    t.ok(inH.status === 200 && typeof inH.body?.hoursPass?.pass === "string", "a hire worker's point sign-in gives the pass", `${inH.status}`);
    const passH = inH.body?.hoursPass?.pass;
    t.status(await claim({ hire: { name: hire.name, company: "Other Crew Co" } }, dev("h")), 404, "the same name at another company is another person: nothing to claim");

    // (3) Hours = the timesheets'. Sign A and the hire worker out; seed two finished sign-ins last week for each.
    t.status(await sign(await qr(), job.id, "OUT", { resourceId: A.id }, dev("a")), 200, "A signs out on the QR");
    t.status(await sign(yard.secret, yard.id, "OUT", { hire }, dev("h")), 200, "the hire worker signs out at the yard");
    const lw = c.lastWeek;
    const seed = (who, date, h1, h2) => db.siteAttendance.create({ data: {
      place: "YARD", placeLabel: "Yard", date, ...who, deviceId: who.resourceId ? dev("a") : dev("h"),
      signInAt: new Date(`${date}T${h1}:00+11:00`), signOutAt: new Date(`${date}T${h2}:00+11:00`), signInMethod: "POINT", signOutMethod: "POINT", status: "CONFIRMED",
    } });
    await seed({ resourceId: A.id, workerName: A.name }, lw, "06:30", "15:07");
    await seed({ resourceId: A.id, workerName: A.name }, addDays(lw, 1), "07:00", "10:45");
    await seed({ resourceId: null, workerName: hire.name, company: hire.company }, lw, "06:00", "14:20");
    await seed({ resourceId: null, workerName: hire.name, company: hire.company }, addDays(lw, 2), "06:00", "16:00");
    const same = (mine, row, what) => {
      const want = row ? Object.values(row.days).flat() : [];
      const got = (mine?.days ?? []).flatMap((d) => d.lines.filter((l) => l.kind === "SITE"));
      const pairs = (xs, h, b) => xs.map((x) => `${x[h]}|${x[b]}`).sort().join(",");
      t.ok(!!mine && (mine.total ?? -1) === (row?.total ?? 0) && pairs(got, "hours", "lunchMinutes") === pairs(want, "hours", "breakMinutes") && got.length === want.length,
        `${what}: every line's hours and lunch, and the total, equal the timesheet's`, `${got.length}/${want.length} lines`);
    };
    for (const [w, label] of [[c.thisWeek, "this week"], [lw, "last week"]]) {
      const ts = await c.json(`/api/timesheets?week=${w}`, "MANAGER");
      const row = ts.body?.people?.find((p) => p.resourceId === A.id);
      const mine = (await week(passA, dev("a"), w)).body?.week;
      same(mine, row, `staff, ${label}`);
      t.ok(mine?.status === (ts.body?.approval ? "APPROVED" : "OPEN") && mine?.travelTotal === (row?.travelTotal ?? 0), `staff, ${label}: the status follows the week's lock; travel total = the timesheet's`, mine?.status);
      const lh = await c.json(`/api/timesheets/labour-hire?week=${w}&company=all`, "MANAGER");
      const hrow = lh.body?.people?.find((p) => p.name?.toLowerCase() === hire.name.toLowerCase());
      const hmine = (await week(passH, dev("h"), w)).body?.week;
      same(hmine, hrow, `hire, ${label}`);
      t.ok(hmine?.travelTotal === null && (hmine?.days ?? []).every((d) => d.travel.length === 0), `hire, ${label}: no travel`);
    }
    if (!(await c.json(`/api/timesheets?week=${c.thisWeek}`, "MANAGER")).body?.approval) {
      const st = (await week(passA, dev("a"))).body?.week;
      t.ok(st?.statusText === "Open – the office can still change it" && st?.queryText === null, "an open week: 'Open – the office can still change it'");
      await db.payWeekReview.create({ data: { weekStart: c.thisWeek, personKey: A.id, personName: A.name, status: "QUERY", hours: 0, snapshot: "[]", note: `RC115 ${tag}`, by: "Release check", byId: "release-check" } });
      const q = (await week(passA, dev("a"))).body?.week;
      t.ok(q?.queryText === "Accounts have a question about this week – see the office" && !JSON.stringify(q).includes(`RC115 ${tag}`), "accounts' latest decision QUERY: the line shows (never their note)");
    } else t.note("this week is locked on the snapshot - the open-status step was skipped");

    // (4) The window, the person, the reply's shape.
    t.status(await week(passA, dev("a"), addDays(c.thisWeek, -28)), 200, "4 weeks back: shown");
    const old = await week(passA, dev("a"), addDays(c.thisWeek, -35));
    t.ok(old.status === 400 && /last 4 weeks/.test(old.body?.error ?? ""), "5 weeks back: refused (400)", `${old.status}`);
    t.status(await week(passA, dev("a"), addDays(c.thisWeek, 7)), 400, "next week: refused");
    t.status(await week(passA, dev("a"), addDays(c.thisWeek, 1)), 400, "a day that isn't a Monday: refused");
    const mine = (await week(passA, dev("a"))).body?.week ?? {};
    const text = JSON.stringify(mine);
    t.ok(![S.name, B.name, C.name, hire.name].some((n) => text.includes(n)), "A's reply has nobody else's name");
    t.ok(Object.keys(mine).sort().join() === "days,name,nextWeek,prevWeek,queryText,status,statusText,total,travelTotal,weekEnd,weekStart", "the week: just name, dates, days, totals and status", Object.keys(mine).sort().join());
    const ln = (mine.days ?? []).flatMap((d) => d.lines)[0];
    t.ok(!!ln && Object.keys(ln).sort().join() === "flags,hours,in,kind,lunchMinutes,out,place", "a line: place, in / out, lunch, hours, flags - no id", ln ? Object.keys(ln).sort().join() : "no line");
    t.ok(!new RegExp(`${A.id}|${job.id}|${P.id}|payRate|rate|SALARY|attendanceId`).test(text), "no ids, rate or pay basis anywhere in it");

    // A removed sign-in: C's only one goes - the pass stops working and nothing can be claimed.
    const attC = await db.siteAttendance.findFirst({ where: { resourceId: C.id }, orderBy: { signInAt: "desc" } });
    const rm = await c.del(`/api/attendance/${attC?.id}`, "ADMIN", { reason: `RC115 ${tag}` });
    if (rm.status === 200) {
      t.status(await week(passC, dev("c")), 401, "after the office removes C's only sign-in, C's pass is refused");
      t.status(await claim({ resourceId: C.id }, dev("c")), 404, "...and a removed sign-in can't be claimed");
    } else t.block(`couldn't remove C's sign-in (${rm.status}) - week locked on the snapshot?`);

    // Read only: the route writes nothing (same sign-in / review counts before and after a few reads).
    const counts = async () => [await db.siteAttendance.count(), await db.payWeekReview.count(), await db.timesheetWeek.count()].join();
    const before = await counts();
    await week(passA, dev("a"));
    await claim({ resourceId: B.id }, dev("b"));
    t.ok((await counts()) === before, "reading and claiming write nothing");

    // The page opens with no login.
    const pg = await c.text("/site/in/hours", null);
    t.ok(pg.status === 200 && !/Application error/.test(pg.text), "the My hours page opens with no login", pg.status);

    // 60 a minute per pass.
    let ok = 0, limited = null;
    for (let i = 0; i < 70; i++) {
      const r = await c.post("/api/site/in/hours", null, { action: "WEEK", pass: passA, deviceId: dev("a") });
      if (r.status === 200) ok++; else { limited = r.status; break; }
    }
    t.ok(limited === 429 && ok < 60, "the pass is rate-limited (60 a minute, then 429)", `${ok} then ${limited}`);
    t.status(await week(clB.body?.hoursPass?.pass, dev("b")), 200, "...another person's pass isn't held up");

    // No money anywhere a phone looked; nothing called outside.
    const leaked = phone.filter((b) => !noMoney(b));
    t.ok(leaked.length === 0, `no $ figure in any of the ${phone.length} phone replies`, `${leaked.length} with $`);
    t.ok(net() === net0, "no outbound connection attempted during this check");

    // Tidy (test copy).
    await db.siteAttendance.updateMany({ where: { OR: [{ resourceId: { in: people } }, { workerName: { contains: tag } }], signOutAt: null }, data: { signOutAt: new Date(), signOutMethod: "OFFICE" } });
    await db.siteLink.updateMany({ where: { id: { in: links } }, data: { revokedAt: new Date() } });
    await db.resource.updateMany({ where: { id: { in: people } }, data: { active: false } });
  },
};
