// My hours (Ilies, 30 Nov 2026: "approve the my hours plan with share"). A Labour-register person's own week on their own
// phone, at /site/in/hours, from POST /api/site/in/hours with the "my hours" pass (never in an address).
//   (1) Refused without a good pass: none, rubbish, another phone's device id, the pass in the address - 401 with the plain
//       words; an unknown action 400. The hours pass is not a travel pass.
//   (2) Who gets a pass - "supervisor QR only for the hours pass", "approve MH-002": a register person's ALLOCATED sign-in
//       on the supervisor's live QR (in its reply), any engagement / pay basis ("Anyone within the system is considered
//       Lobos staff" - an ABN contractor on salary too). No pass and nothing to claim for: an office / yard / truck point;
//       a site poster, even once the supervisor confirms it; a typed-name labour hire worker, even on the supervisor's QR;
//       a sign-in on a job the person isn't allocated to; the third different person signed in on one phone within 30
//       days (the first two keep their passes, but a new claim on that phone is refused); the third different person on
//       ONE scan's ticket, even on three new phones (MH-010). A claim from another phone or for another person gets
//       nothing; a removed sign-in stops the pass working and can't be claimed.
//   (3) The hours are the Timesheets page's own: the week = the person's row on /api/timesheets (every line's hours and
//       lunch, the week total), this week and last week, and the ABN contractor's (no lunch - salaried). Status: Open /
//       Approved as the week's lock; accounts' QUERY shows its line.
//   (4) Only this week and the 4 before it (older / later 400); only the person's own lines (no other name); a narrow
//       reply (no ids, no rate, no pay basis); no $ anywhere; read only; WEEK 20 reads a minute per pass (the 21st 429 -
//       MH-004), "<pass>.x" counting against the same 20 (MH-009); the page opens with no login; no outbound call.
// WRITES on the test copy: made-up people (a supervisor + 13 crew, one an ABN contractor on salary), a project with a
// job today, a supervisor link, a site poster, a yard point, sign-ins (two seeded last week), a QUERY PayWeekReview for
// this week, one sign-in removed; at the end everyone is signed out, links revoked and people switched off.
import { readFileSync } from "node:fs";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const NO_PASS = "Sign in on your supervisor's QR to see your hours here.";
const addDays = (iso, n) => new Date(new Date(iso + "T12:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);

export default {
  id: "my-hours", title: "My hours: the register person's own week on their phone - pass rules (allocated supervisor QR only, no points / posters / labour hire, max 2 people a phone), hours = the timesheet's, 5-week window, 20 reads a minute, no $",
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
    const mk = async (x, extra = {}) => { const r = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: `Rc115${x} Tester ${tag}`, ...extra } }); people.push(r.id); return r; };
    const S = await mk("s"), A = await mk("a"), B = await mk("b"), C = await mk("c"), D = await mk("d"), F = await mk("f");
    const E = await mk("e", { category: "Office", role: "Contractor", engagement: "ABN", payRateBasis: "SALARY" });
    const X = await mk("x"), Y = await mk("y"), Z = await mk("z");
    const T1 = await mk("t1"), T2 = await mk("t2"), T3 = await mk("t3");
    for (const r of [S, A, B, D, E, X, Y, Z, T1, T2, T3]) await db.assignment.create({ data: { jobId: job.id, resourceId: r.id } }); // F and C: not on the board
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
    const qrIn = async (who, deviceId) => sign(await qr(), job.id, "IN", who, deviceId);

    // (1) No pass.
    const none = await week(undefined, dev("a"));
    t.ok(none.status === 401 && none.body?.error === NO_PASS, "no pass: 401 with the plain words", `${none.status} ${none.body?.error ?? ""}`);
    t.status(await week("rubbish.pass", dev("a")), 401, "a made-up pass: 401");
    t.status(await hours({ action: "SOMETHING" }), 400, "an unknown action: 400");
    t.status(await claim({ resourceId: A.id }, dev("a")), 404, "a claim before any sign-in: nothing (404)");

    // (2) An allocated sign-in on the supervisor's QR: the pass comes in the sign-in reply.
    const inA = await qrIn({ resourceId: A.id }, dev("a"));
    if (!t.ok(inA.status === 200 && typeof inA.body?.hoursPass?.pass === "string" && typeof inA.body?.hoursPass?.expires === "number", "an allocated supervisor-QR sign-in gives the phone its pass", `${inA.status} ${inA.text.slice(0, 120)}`)) return;
    const passA = inA.body.hoursPass.pass;
    t.ok(!passA.includes(A.id) && !/https?:|\?/.test(passA), "the pass holds no readable id or address");
    const wA = await week(passA, dev("a"));
    t.ok(wA.status === 200 && wA.body?.week?.name === A.name && wA.body.week.days?.length === 7, "with it, the phone reads the person's own week (7 days)", `${wA.status}`);
    t.status(await week(passA, dev("other")), 401, "the same pass from another phone (device id): 401");
    t.status(await keep(await c.get(`/api/site/in/hours?pass=${encodeURIComponent(passA)}&deviceId=${dev("a")}`, null)), 405, "the pass in the address: not accepted (no GET)");
    t.status(await keep(await c.post("/api/site/in/travel", null, { pass: passA, deviceId: dev("a"), action: "STATUS" })), 401, "the hours pass is not a travel pass");
    t.status(await claim({ resourceId: A.id }, dev("other")), 404, "a claim for A from another phone: nothing");
    t.status(await claim({ resourceId: A.id }, dev("a")), 200, "A's own phone can claim again (a renewal) from that sign-in");

    // A site poster: no pass - not before the supervisor confirms it, and not after.
    const inB = await sign(poster.secret, job.id, "IN", { resourceId: B.id }, dev("b"));
    t.ok(inB.status === 200 && inB.body?.hoursPass === undefined, "a site-poster sign-in gives no pass", `${inB.status} ${inB.text.slice(0, 120)}`);
    t.status(await claim({ resourceId: B.id }, dev("b")), 404, "...and nothing to claim while it waits for the supervisor");
    const attB = await db.siteAttendance.findFirst({ where: { resourceId: B.id, jobId: job.id }, orderBy: { signInAt: "desc" } });
    t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: attB?.id })), 200, "the supervisor confirms B's poster sign-in on their link");
    t.ok((await db.siteAttendance.findUnique({ where: { id: attB?.id ?? "none" }, select: { status: true } }))?.status === "CONFIRMED", "...it is CONFIRMED now");
    t.status(await claim({ resourceId: B.id }, dev("b")), 404, "a confirmed site-poster sign-in still gives nothing to claim (supervisor QR only)");
    t.status(await claim({ resourceId: A.id }, dev("b")), 404, "B's phone can't claim a pass for A");

    // An office / yard / truck point: no pass, nothing to claim.
    const inC = await sign(yard.secret, yard.id, "IN", { resourceId: C.id }, dev("c"));
    t.ok(inC.status === 200 && inC.body?.ok === true && inC.body?.hoursPass === undefined, "a yard point sign-in goes through but gives no pass", `${inC.status}`);
    t.status(await claim({ resourceId: C.id }, dev("c")), 404, "...and nothing to claim from it");

    // A typed-name labour hire worker: no pass even on the supervisor's QR ("the hire worker is never going to have access").
    const hire = { name: `Kim Rc${tag}`, company: "Advanced Labour Hire" };
    const inH = await qrIn({ hire }, dev("h"));
    t.ok(inH.status === 200 && inH.body?.ok === true && inH.body?.hoursPass === undefined, "a labour hire worker's supervisor-QR sign-in goes through but gives no pass", `${inH.status} ${inH.text.slice(0, 120)}`);
    t.status(await claim({ hire }, dev("h")), 404, "...and a labour hire worker can't claim one");

    // MH-002 (a): a supervisor-QR sign-in on a job F isn't allocated to.
    const inF = await qrIn({ resourceId: F.id }, dev("f"));
    const attF = await db.siteAttendance.findFirst({ where: { resourceId: F.id, jobId: job.id }, orderBy: { signInAt: "desc" }, select: { allocated: true } });
    t.ok(inF.status === 200 && inF.body?.ok === true && attF?.allocated === false && inF.body?.hoursPass === undefined, "MH-002: a supervisor-QR sign-in on a job they aren't allocated to goes through but gives no pass", `${inF.status} ${attF?.allocated}`);
    t.status(await claim({ resourceId: F.id }, dev("f")), 404, "MH-002: ...and nothing to claim from it");

    // MH-002 (b): one phone signs in X, Y, then Z - the third gets no pass; the first two keep theirs.
    const inX = await qrIn({ resourceId: X.id }, dev("m"));
    const inY = await qrIn({ resourceId: Y.id }, dev("m"));
    const inZ = await qrIn({ resourceId: Z.id }, dev("m"));
    t.ok(typeof inX.body?.hoursPass?.pass === "string" && typeof inY.body?.hoursPass?.pass === "string", "MH-002: one phone - the first and second people get a pass", `${inX.status} ${inY.status}`);
    t.ok(inZ.status === 200 && inZ.body?.ok === true && inZ.body?.hoursPass === undefined, "MH-002: the third different person on that phone signs in but gets no pass", `${inZ.status}`);
    t.status(await claim({ resourceId: Z.id }, dev("m")), 404, "MH-002: ...and can't claim one on that phone");
    t.status(await week(inX.body?.hoursPass?.pass, dev("m")), 200, "MH-002: the first person's pass still works");
    t.status(await claim({ resourceId: X.id }, dev("m")), 404, "MH-002: a new claim on that phone is refused (30 days)");

    // MH-010: ONE scan's ticket, three allocated people on three brand-new phones - the third gets no pass.
    {
      const scan = await c.json(`/api/site/in/${encodeURIComponent(await qr())}`, null);
      phone.push(JSON.stringify(scan.body ?? {}));
      const once = async (who, d) => keep(await c.post("/api/site/in/sign", null, { ticket: scan.body?.ticket, jobId: job.id, action: "IN", deviceId: d, gps: { status: "DENIED" }, resourceId: who.id }));
      const r1 = await once(T1, dev("n1")), r2 = await once(T2, dev("n2")), r3 = await once(T3, dev("n3"));
      t.ok(typeof r1.body?.hoursPass?.pass === "string" && typeof r2.body?.hoursPass?.pass === "string", "MH-010: one ticket - the first two people get a pass", `${r1.status} ${r2.status}`);
      t.ok(r3.status === 200 && r3.body?.ok === true && r3.body?.hoursPass === undefined, "MH-010: the third different person on the same ticket (a new phone) signs in but gets no pass", `${r3.status} ${r3.text.slice(0, 120)}`);
      t.ok(!!(await db.siteAttendance.findFirst({ where: { resourceId: T3.id, jobId: job.id, signOutAt: null } })), "MH-010: ...the third person's sign-in is saved");
    }

    // D (removed further down) and the ABN contractor on salary E: allocated supervisor-QR sign-ins.
    const inD = await qrIn({ resourceId: D.id }, dev("d"));
    const passD = inD.body?.hoursPass?.pass;
    t.ok(inD.status === 200 && typeof passD === "string", "D's supervisor-QR sign-in gives the pass", `${inD.status}`);
    const inE = await qrIn({ resourceId: E.id }, dev("e"));
    const passE = inE.body?.hoursPass?.pass;
    t.ok(inE.status === 200 && typeof passE === "string", "an ABN contractor on salary gets the pass like anyone on the register", `${inE.status}`);

    // (3) Hours = the timesheet's. Sign A and E out; seed two finished sign-ins last week for A.
    t.status(await sign(await qr(), job.id, "OUT", { resourceId: A.id }, dev("a")), 200, "A signs out on the QR");
    t.status(await sign(await qr(), job.id, "OUT", { resourceId: E.id }, dev("e")), 200, "E signs out on the QR");
    const lw = c.lastWeek;
    const seed = (date, h1, h2) => db.siteAttendance.create({ data: {
      place: "YARD", placeLabel: "Yard", date, resourceId: A.id, workerName: A.name, deviceId: dev("a"),
      signInAt: new Date(`${date}T${h1}:00+11:00`), signOutAt: new Date(`${date}T${h2}:00+11:00`), signInMethod: "POINT", signOutMethod: "POINT", status: "CONFIRMED",
    } });
    await seed(lw, "06:30", "15:07");
    await seed(addDays(lw, 1), "07:00", "10:45");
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
      same(mine, row, `A, ${label}`);
      t.ok(mine?.status === (ts.body?.approval ? "APPROVED" : "OPEN") && mine?.travelTotal === (row?.travelTotal ?? 0), `A, ${label}: the status follows the week's lock; travel total = the timesheet's`, mine?.status);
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
    t.ok(![S.name, B.name, C.name, D.name, E.name, F.name, X.name, hire.name].some((n) => text.includes(n)), "A's reply has nobody else's name");
    t.ok(Object.keys(mine).sort().join() === "days,name,nextWeek,prevWeek,queryText,status,statusText,total,travelTotal,weekEnd,weekStart", "the week: just name, dates, days, totals and status", Object.keys(mine).sort().join());
    const ln = (mine.days ?? []).flatMap((d) => d.lines)[0];
    t.ok(!!ln && Object.keys(ln).sort().join() === "flags,hours,in,kind,lunchMinutes,out,place", "a line: place, in / out, lunch, hours, flags - no id", ln ? Object.keys(ln).sort().join() : "no line");
    t.ok(!new RegExp(`${A.id}|${job.id}|${P.id}|payRate|rate|SALARY|attendanceId`).test(text), "no ids, rate or pay basis anywhere in it");

    // A removed sign-in: D's only one goes - the pass stops working and nothing can be claimed.
    t.status(await week(passD, dev("d")), 200, "D reads D's week");
    const attD = await db.siteAttendance.findFirst({ where: { resourceId: D.id }, orderBy: { signInAt: "desc" } });
    const rm = await c.del(`/api/attendance/${attD?.id}`, "ADMIN", { reason: `RC115 ${tag}` });
    if (rm.status === 200) {
      t.status(await week(passD, dev("d")), 401, "after the office removes D's only sign-in, D's pass is refused");
      t.status(await claim({ resourceId: D.id }, dev("d")), 404, "...and a removed sign-in can't be claimed");
    } else t.block(`couldn't remove D's sign-in (${rm.status}) - week locked on the snapshot?`);

    // Read only: the route writes nothing (same sign-in / review counts before and after a few reads).
    const counts = async () => [await db.siteAttendance.count(), await db.payWeekReview.count(), await db.timesheetWeek.count()].join();
    const before = await counts();
    await week(passA, dev("a"));
    await claim({ resourceId: B.id }, dev("b"));
    t.ok((await counts()) === before, "reading and claiming write nothing");

    // The page opens with no login.
    const pg = await c.text("/site/in/hours", null);
    t.ok(pg.status === 200 && !/Application error/.test(pg.text), "the My hours page opens with no login", pg.status);

    // The ABN contractor's week = their timesheet row (no lunch - salaried), then MH-004: 20 reads a minute per pass.
    const tsE = await c.json(`/api/timesheets?week=${c.thisWeek}`, "MANAGER");
    const eWeek = (await week(passE, dev("e"))).body?.week; // read 1 of this pass
    same(eWeek, tsE.body?.people?.find((p) => p.resourceId === E.id), "the ABN contractor on salary, this week");
    t.ok((eWeek?.days ?? []).flatMap((d) => d.lines).every((l) => l.lunchMinutes === 0) && !/ABN|SALARY|engagement/i.test(JSON.stringify(eWeek ?? {})), "...no lunch off, and nothing about how they're employed in the reply");
    // MH-009: "<pass>.x" is the same pass to the server - it reads fine and counts against the same 20.
    let ok = eWeek ? 1 : 0, limited = null, dotX = 0;
    for (let i = 0; i < 30; i++) {
      const r = await c.post("/api/site/in/hours", null, { action: "WEEK", pass: i % 2 ? `${passE}.x` : passE, deviceId: dev("e") });
      if (r.status === 200) { ok++; if (i % 2) dotX++; } else { limited = r.status; break; }
    }
    t.ok(dotX > 0, "MH-009: '<pass>.x' is read as the same pass", `${dotX}`);
    t.ok(ok === 20 && limited === 429, "MH-004 / MH-009: WEEK takes 20 reads a minute per pass, '<pass>.x' included - the 21st gets 429", `${ok} then ${limited}`);
    t.status(await week(passA, dev("a")), 200, "...another person's pass isn't held up");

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
