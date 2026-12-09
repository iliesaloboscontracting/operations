// Sign-out on a finished job (9 Dec 2026, Ilies: "we need to implement that, to avoid this happening again"). Tom ticked
// himself and Rio in on the Finley job, was moved to Buckenderra on the board and Finley was marked Completed - the job
// left his link (only allocated jobs show) and the Sign-ins page (Completed jobs hidden), so nobody could sign them out.
//   (1) A job the supervisor's OWN sign-in is still open on (last 20 h, not removed) stays on his link though he's off it
//       and it's Completed - outOnly text, no QR; MANUAL_IN and HANDOVER on it 400; Tick out (MANUAL_OUT) works for his
//       crew and himself; once nobody is on, it's gone. His allocated job still has its QR.
//   (2) Not kept: an open sign-in over 20 h old, a removed one, or someone else's only.
//   (3) Sign-ins page: a Completed job with sign-ins shows (its lines can be fixed / deleted); one without sign-ins doesn't.
// WRITES on the test copy: made-up projects, jobs, people, a supervisor link and sign-ins; signed out / revoked at the end.
import { makeLink } from "../lib/setup.mjs";

export default {
  id: "signout-finished", title: "Sign-out on a finished job: the supervisor's own open sign-in keeps the job on his link for signing out only (no QR, no tick in, no hand-over); Completed jobs with sign-ins show on the Sign-ins page",
  writes: true, timeoutMs: 180_000,
  applies: (c) => c.hasPath("src/lib/signin.ts") || "needs lib/signin.ts",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    const tag = Date.now().toString(36);
    const today = c.today;
    const day = new Date(`${today}T00:00:00.000Z`);
    const yesterday = new Date(day.getTime() - 86_400_000);
    const people = [], links = [], atts = [];
    const keep = async (r) => { const text = await r.text().catch(() => ""); let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body, text }; };
    const mk = async (x) => { const r = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: `Rc124${x} Tester ${tag}` } }); people.push(r.id); return r; };
    const proj = (x) => db.project.create({ data: { name: `RC signout ${x} ${tag}`, status: "ACTIVE", unpaidBreakMinutes: 30 } });
    const job = (p, date = day, status = "ACTIVE") => db.job.create({ data: { projectId: p.id, title: p.name, date, shift: "DAY", status, startTime: "1am", endTime: "10pm" } });
    const att = async (j, r, hoursAgo, extra = {}) => {
      const a = await db.siteAttendance.create({ data: { jobId: j.id, date: j.date.toISOString().slice(0, 10), resourceId: r.id, workerName: r.name, allocated: true, signInAt: new Date(Date.now() - hoursAgo * 3_600_000), signInMethod: "MANUAL", status: "CONFIRMED", runBy: "release-check", ...extra } });
      atts.push(a.id);
      return a;
    };

    // One project per job: a project has one job per day and shift.
    const S = await mk("s"), R = await mk("r"), O = await mk("o");
    const finished = await job(await proj("finished")); // Tom's Finley: he and Rio ticked in, then moved off, then Completed
    const now = await job(await proj("new site")); // where he's on the board now
    const old = await job(await proj("old"), yesterday, "COMPLETED"); // his own open line from 21 h ago
    const removedJob = await job(await proj("removed"), day, "COMPLETED"); // his own open line, removed by the office
    const othersJob = await job(await proj("others"), day, "COMPLETED"); // someone else's open line only
    const empty = await job(await proj("empty"), day, "COMPLETED"); // completed, nobody signed in
    await db.assignment.create({ data: { jobId: now.id, resourceId: S.id } });
    const sAtt = await att(finished, S, 2), rAtt = await att(finished, R, 2);
    await att(old, S, 21);
    await att(removedJob, S, 1, { removedAt: new Date(), removedBy: "release-check", status: "REJECTED" });
    await att(othersJob, O, 1);
    await db.job.update({ where: { id: finished.id }, data: { status: "COMPLETED" } });
    const sup = await makeLink(db, "SUPERVISOR", S.id); links.push(sup.id);
    const view = async () => keep(await c.get(c.site(sup, "/signin"), null));
    const act = async (body) => keep(await c.post(c.site(sup, "/signin"), null, body));

    try {
      // (1) kept for signing out only
      let v = await view();
      t.status(v, 200, "the supervisor's link loads");
      const jf = v.body?.jobs?.find((j) => j.id === finished.id), jn = v.body?.jobs?.find((j) => j.id === now.id);
      t.ok(!!jf, "a Completed job he's been moved off stays on his link while his own sign-in there is open");
      t.ok(!!jf?.outOnly && jf?.qrUrl === null, "...marked sign-out only, with no QR", JSON.stringify({ outOnly: jf?.outOnly, qr: jf?.qrUrl }).slice(0, 200));
      t.ok(!!jn?.qrUrl && !jn?.outOnly, "his allocated job today keeps its QR and isn't sign-out only");
      const names = (jf?.crew ?? []).map((x) => x.name);
      t.ok(names.includes(R.name) && names.includes(S.name), "the crew he ticked in (and himself) are listed on it", names.join(", "));
      t.status(await act({ action: "MANUAL_IN", jobId: finished.id, resourceId: R.id }), 400, "Tick in on a sign-out-only job: refused");
      t.status(await act({ action: "HANDOVER", jobId: finished.id, resourceId: R.id }), 400, "Hand over on a sign-out-only job: refused");
      const ids = (v.body?.jobs ?? []).map((j) => j.id);
      t.ok(![old.id, removedJob.id, othersJob.id, empty.id].some((id) => ids.includes(id)), "(2) not kept: an open line over 20 h old, a removed one, someone else's only, or no sign-ins");
      t.status(await act({ action: "MANUAL_OUT", attendanceId: rAtt.id }), 200, "Tick out his crew on it works");
      t.status(await act({ action: "MANUAL_OUT", attendanceId: sAtt.id }), 200, "...and himself");
      const back = await db.siteAttendance.findMany({ where: { id: { in: [sAtt.id, rAtt.id] } }, select: { signOutAt: true } });
      t.ok(back.length === 2 && back.every((x) => x.signOutAt), "both lines are signed out");
      v = await view();
      t.ok(!(v.body?.jobs ?? []).some((j) => j.id === finished.id), "once nobody is on, the finished job leaves his link");

      // (3) the Sign-ins page
      const page = await keep(await c.get(`/api/attendance?date=${today}`, "MANAGER"));
      t.status(page, 200, "the Sign-ins page loads");
      t.ok(page.text.includes(finished.id) && page.text.includes(othersJob.id), "a Completed job with sign-ins shows on the Sign-ins page");
      t.ok(!page.text.includes(empty.id), "a Completed job with nobody signed in doesn't");
    } finally {
      await db.siteAttendance.updateMany({ where: { id: { in: atts }, signOutAt: null }, data: { signOutAt: new Date() } });
      await db.siteLink.updateMany({ where: { id: { in: links } }, data: { revokedAt: new Date() } });
      await db.resource.updateMany({ where: { id: { in: people } }, data: { active: false } });
    }
  },
};
