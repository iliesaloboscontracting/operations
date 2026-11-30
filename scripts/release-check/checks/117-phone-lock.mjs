// Phone binding (Ilies, 30 Nov 2026: "approve the phone sign-in rule" - "The only person that should be able to sign in
// anyone else or like tick those guys would be the supervisors or anybody with that supervisor link"). lib/phoneLock.
//   (1) A fresh phone binds to the first person it signs in (counts straight away). Anyone else on it - sign-in, sign-out
//       or status, on the supervisor's QR, a site poster or a point - is refused 409 with the owner's FIRST name only and
//       nothing is saved; the owner signs in and out as before; "Not you?" (phoneMine) on the owner's phone.
//   (2) A known person's new phone: the sign-in goes through held TO_CONFIRM ("New phone - your supervisor will confirm
//       this sign-in."), no hours / travel pass, the phone waits (PENDING) and refuses anyone else; on the supervisor's
//       link it carries the "New phone" warning and "Confirm all" skips it; the Sign-ins page flags it NEW_PHONE. Once
//       the supervisor confirms it the phone is theirs and their old phone is let go (REPLACED) - the next person on it
//       owns it. A rejected one lets the new phone go (NOT_CONFIRMED).
//   (3) Points: a new phone at the yard is held for the OFFICE ("the office will confirm"), the office confirms it on
//       Sign-ins (Status -> Confirmed, with a reason) and the phone is theirs.
//   (4) Labour hire: the typed name is the person - not the company (1 Dec 2026); case / spacing don't matter; another
//       name is refused.
//   (5) Existing phones: one with no binding takes its owner from its sign-ins (most CONFIRMED in 60 days) - someone
//       else is refused, the owner's next sign-in writes the binding (source HISTORY).
//   (6) No device id: held TO_CONFIRM, nothing bound.
//   (7) The supervisor's tick-in is unaffected (no phone, no binding).
//   (8) The office Phones list (/api/attendance/phones): Managers / Admins and the coordinator read it (the Sign-ins page's
//       guard); a VIEWER 403, no login 401; phones masked to the last 4 (never the full id); Release phone: Managers /
//       Admins only (coordinator 403, Operations AI 403), a reason needed (no $), a made-up ref 400, a second release
//       400; released -> the next person to sign in on it becomes the owner; every change in PhoneBindingEvent.
//   (9) No $ in any phone reply; no outbound call.
// WRITES on the test copy: made-up people (a supervisor + crew, two hire workers typed), a project with a job today, a
// supervisor link, a site poster, a yard point, sign-ins (two seeded last week on an old phone), phone bindings and their
// events; at the end everyone is signed out, links revoked and people switched off.
import { readFileSync } from "node:fs";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const NEW_PHONE_SITE = "New phone - your supervisor will confirm this sign-in.";
const NEW_PHONE_POINT = "New phone - the office will confirm this sign-in.";
const warning = (first) => `New phone for ${first} - confirming makes it their phone`; // PL-001
const OUT_ASK = "Ask your supervisor to sign you out.";
const addDays = (iso, n) => new Date(new Date(iso + "T12:00:00Z").getTime() + n * 86_400_000).toISOString().slice(0, 10);
const refusal = (first, ask = "Ask your supervisor to tick you in.") => `This phone is set up for ${first}. ${ask}`; // PL-005: who to ask
const cantOut = (first) => `This phone can't sign ${first} out - ask your supervisor to sign you out.`; // PL-002

export default {
  id: "phone-lock", title: "Phone binding: a phone signs in its owner only (QR, poster, points; in and out), a known person's new phone is held to confirm, the office releases a phone",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/lib/phoneLock/rules.ts") || "needs lib/phoneLock",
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

    const P = await db.project.create({ data: { name: `RC phone lock ${tag}`, status: "ACTIVE", unpaidBreakMinutes: 30 } });
    const job = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${today}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "1am", endTime: "10pm" } });
    const mk = async (x) => { const r = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: `Rc117${x} Tester${tag}` } }); people.push(r.id); return r; };
    const S = await mk("s"), A = await mk("a"), B = await mk("b"), C = await mk("c"), D = await mk("d"), E = await mk("e"), F = await mk("f"), G = await mk("g"), K = await mk("k"), L = await mk("l"), M = await mk("m"), N = await mk("n");
    const Pa = await mk("pa"), Q = await mk("q"), R = await mk("r"), W = await mk("w"); // the security fixes (PL-001..003)
    const V1 = await mk("v1"), V2 = await mk("v2"), V3 = await mk("v3"), V4 = await mk("v4"); // the retest fixes (PL-001/002 reworked, PL-009, PL-010)
    const Lg = await mk("lg"), E1v = await mk("e1v"), E1m = await mk("e1m"), E2v = await mk("e2v"), E2m = await mk("e2m"); // PL-011, PL-012
    for (const r of [S, A, B, C, D, E, F, K, L, Pa, Q, R, W, V1, V2, V3, V4, Lg, E1v, E1m, E2v, E2m]) await db.assignment.create({ data: { jobId: job.id, resourceId: r.id } });
    const sup = await makeLink(db, "SUPERVISOR", S.id); links.push(sup.id);
    const poster = await makeLink(db, "POSTER", null, { projectId: P.id }); links.push(poster.id);
    const yard = await makeLink(db, "POSTER", null, { place: "YARD" }); links.push(yard.id);
    const dev = (x) => `rc117${x}${tag}`;
    const qr = async () => {
      const s = await c.json(c.site(sup, "/signin"), null);
      phone.push(JSON.stringify(s.body ?? {}));
      return s.body?.jobs?.find((j) => j.id === job.id)?.qrUrl?.match(/\/in\/([^/?#]+)$/)?.[1] ?? "none";
    };
    const sign = async (code, jobId, action, who, deviceId) => {
      const scan = await c.json(`/api/site/in/${encodeURIComponent(code)}`, null);
      phone.push(JSON.stringify(scan.body ?? {}));
      return keep(await c.post("/api/site/in/sign", null, { ticket: scan.body?.ticket, jobId, action, ...(deviceId !== undefined ? { deviceId } : {}), gps: { status: "DENIED" }, ...who }));
    };
    const onQr = async (action, who, deviceId) => sign(await qr(), job.id, action, who, deviceId);
    const atYard = (action, who, deviceId) => sign(yard.secret, yard.id, action, who, deviceId);
    const onPoster = (action, who, deviceId) => sign(poster.secret, job.id, action, who, deviceId);
    const lastRow = (resourceId, extra = {}) => db.siteAttendance.findFirst({ where: { resourceId, ...extra }, orderBy: { signInAt: "desc" } });
    const binding = (deviceId) => db.phoneBinding.findUnique({ where: { deviceId } });
    const rows = async (resourceId) => db.siteAttendance.count({ where: { resourceId } });
    const first = (r) => r.name.split(" ")[0];

    try {
      // (1) A fresh phone binds to its first person.
      const inA = await onQr("IN", { resourceId: A.id }, dev("a"));
      t.ok(inA.status === 200 && !(inA.body?.message ?? "").includes("confirm"), "a fresh phone: the first person signs in (counts straight away)", `${inA.status} ${inA.text.slice(0, 120)}`);
      const rowA = await lastRow(A.id);
      t.ok(rowA?.status === "CONFIRMED", "...CONFIRMED", rowA?.status);
      const bA = await binding(dev("a"));
      t.ok(bA?.status === "BOUND" && bA.personKey === `R:${A.id}` && bA.source === "FIRST_SIGN_IN", "...and the phone is now theirs (BOUND, FIRST_SIGN_IN)", `${bA?.status} ${bA?.source}`);
      t.ok((await db.phoneBindingEvent.count({ where: { deviceId: dev("a"), action: "BOUND" } })) === 1, "...one BOUND event kept");

      // Someone else on that phone: refused, first name only, nothing saved - in, out and status; QR and poster.
      const before = await rows(B.id);
      const stB = await onQr("STATUS", { resourceId: B.id }, dev("a"));
      t.ok(stB.status === 200 && stB.body?.refused === refusal(first(A)) && stB.body?.signedIn === false, "another person's STATUS on A's phone: refused with A's first name", `${stB.status} ${stB.text.slice(0, 160)}`);
      const inB = await onQr("IN", { resourceId: B.id }, dev("a"));
      t.ok(inB.status === 409 && inB.body?.error === refusal(first(A)), "...sign-in on the supervisor's QR: 409 with the plain words", `${inB.status} ${inB.body?.error ?? ""}`);
      t.ok(!inB.text.includes(A.name.split(" ").slice(1).join(" ")) && !inB.text.includes(A.id), "...never more than A's first name (no surname, no id)");
      const posterB = await onPoster("IN", { resourceId: B.id }, dev("a"));
      t.status(posterB, 409, "...on the site poster: refused too");
      const yardB = await atYard("IN", { resourceId: B.id }, dev("a"));
      t.ok(yardB.status === 409 && yardB.body?.error === refusal(first(A), "Ask the office to add you."), "...at the yard point: refused too - 'Ask the office' (PL-005)", yardB.body?.error ?? "");
      t.ok((await rows(B.id)) === before, "...and nothing was saved for them", `${before} -> ${await rows(B.id)}`);
      const stA = await onQr("STATUS", { resourceId: A.id }, dev("a"));
      t.ok(stA.status === 200 && stA.body?.signedIn === true && stA.body?.phoneMine === true, "the owner's STATUS: signed in, phoneMine ('Not you?' says only the office can change it)", stA.text.slice(0, 160));

      // B on their own fresh phone, then signed in on A's phone - B's sign-OUT from A's phone is refused; B's own works.
      t.status(await onQr("IN", { resourceId: B.id }, dev("b")), 200, "B signs in on their own fresh phone");
      const outBonA = await onQr("OUT", { resourceId: B.id }, dev("a"));
      t.ok(outBonA.status === 409 && outBonA.body?.error === refusal(first(A), OUT_ASK), "B signing OUT on A's phone: refused - 'Ask your supervisor to sign you out.' (PL-005)", outBonA.body?.error ?? "");
      t.ok(!(await lastRow(B.id))?.signOutAt, "...B is still signed in");
      t.status(await onQr("OUT", { resourceId: B.id }, dev("b")), 200, "B's own phone signs B out");
      t.status(await onQr("OUT", { resourceId: A.id }, dev("a")), 200, "the owner signs out on their phone as before");

      // (2) A known person's new phone: held to confirm, no passes, refuses others; the supervisor's link warns; Confirm all skips it.
      const inA2 = await onQr("IN", { resourceId: A.id }, dev("a2"));
      t.ok(inA2.status === 200 && (inA2.body?.message ?? "").includes(NEW_PHONE_SITE), "A on a new phone: signs in with 'New phone - your supervisor will confirm this sign-in.'", `${inA2.status} ${inA2.body?.message ?? inA2.body?.error ?? ""}`);
      t.ok(inA2.body?.hoursPass === undefined && inA2.body?.travelPass === undefined, "...no hours / travel pass while it's held");
      const rowA2 = await lastRow(A.id);
      t.ok(rowA2?.status === "TO_CONFIRM" && rowA2.deviceId === dev("a2"), "...held TO_CONFIRM", rowA2?.status);
      t.ok((await binding(dev("a2")))?.status === "PENDING", "...the new phone waits (PENDING)");
      t.ok((await binding(dev("a")))?.status === "BOUND", "...the old phone is still A's until it's confirmed");
      const stA2 = await onQr("STATUS", { resourceId: A.id }, dev("a2"));
      t.ok(stA2.body?.phoneMine === true && stA2.body?.newPhone === NEW_PHONE_SITE, "...A's STATUS on it: theirs, still held", stA2.text.slice(0, 160));
      t.status(await onQr("IN", { resourceId: C.id }, dev("a2")), 409, "...a waiting new phone refuses anyone else");
      const supView = await c.json(c.site(sup, "/signin"), null);
      const waiting = supView.body?.jobs?.find((j) => j.id === job.id)?.toConfirm?.find((x) => x.id === rowA2?.id);
      t.ok(waiting?.warning === warning(first(A)), "the supervisor's link lists it to confirm with 'New phone for <first name> - confirming makes it their phone' (PL-001)", waiting?.warning ?? "not listed");
      const all = await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM_ALL", jobId: job.id }));
      t.ok(all.status === 200 && (await db.siteAttendance.findUnique({ where: { id: rowA2.id } }))?.status === "TO_CONFIRM", "...'Confirm all' leaves it for one-by-one", `${all.status} ${all.text.slice(0, 100)}`);
      const day = await c.json(`/api/attendance?date=${today}`, "MANAGER");
      const flagged = day.body?.jobs?.find((j) => j.id === job.id)?.rows?.find((r) => r.id === rowA2.id);
      t.ok(flagged?.flags?.includes("NEW_PHONE") && flagged.flags.includes("TO_CONFIRM"), "the Sign-ins page flags it NEW_PHONE (to confirm)", JSON.stringify(flagged?.flags ?? null));
      // The supervisor confirms: the new phone is A's, the old one is let go - the next person on it owns it.
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowA2.id })), 200, "the supervisor confirms A's new-phone sign-in");
      const stA2b = await onQr("STATUS", { resourceId: A.id }, dev("a2"));
      t.ok(stA2b.body?.phoneMine === true && !stA2b.body?.newPhone, "...A's new phone is now simply theirs (not held)", stA2b.text.slice(0, 160));
      t.ok((await binding(dev("a2")))?.status === "BOUND" && (await binding(dev("a")))?.status === "RELEASED", "...new phone BOUND, the old one RELEASED (replaced)", `${(await binding(dev("a2")))?.status} / ${(await binding(dev("a")))?.status}`);
      t.ok((await db.phoneBindingEvent.count({ where: { deviceId: dev("a"), action: "REPLACED" } })) === 1 && (await db.phoneBindingEvent.count({ where: { deviceId: dev("a2"), action: "CONFIRMED" } })) === 1, "...CONFIRMED and REPLACED kept in the history");
      const inC = await onQr("IN", { resourceId: C.id }, dev("a"));
      t.ok(inC.status === 200 && (await lastRow(C.id))?.status === "CONFIRMED" && (await binding(dev("a")))?.personKey === `R:${C.id}`, "A's old phone: the next person on it (C, no phone yet) becomes its owner", `${inC.status}`);
      t.status(await onQr("IN", { resourceId: A.id }, dev("a")), 409, "...and A is now refused on their old phone");
      t.status(await onQr("OUT", { resourceId: C.id }, dev("a")), 200, "C signs out");
      t.status(await onQr("OUT", { resourceId: A.id }, dev("a2")), 200, "A signs out on the new phone");

      // A rejected new phone lets the phone go.
      t.status(await onQr("IN", { resourceId: D.id }, dev("d")), 200, "D signs in on their phone");
      t.status(await onQr("OUT", { resourceId: D.id }, dev("d")), 200, "...and out");
      t.status(await onQr("IN", { resourceId: D.id }, dev("d2")), 200, "D on a new phone: held");
      const rowD2 = await lastRow(D.id);
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "REJECT", attendanceId: rowD2?.id })), 200, "the supervisor says D wasn't here");
      const inE = await onQr("IN", { resourceId: E.id }, dev("d2"));
      t.ok(inE.status === 200 && (await lastRow(E.id))?.status === "CONFIRMED" && (await binding(dev("d2")))?.personKey === `R:${E.id}`, "a rejected new phone is let go - the next person (E) owns it", `${inE.status} ${(await binding(dev("d2")))?.status}`);
      t.ok((await db.phoneBindingEvent.count({ where: { deviceId: dev("d2"), action: "NOT_CONFIRMED" } })) === 1, "...NOT_CONFIRMED kept");
      t.ok((await binding(dev("d")))?.personKey === `R:${D.id}`, "...D keeps their old phone");
      t.status(await onQr("OUT", { resourceId: E.id }, dev("d2")), 200, "E signs out");

      // (3) Points: a new phone at the yard goes to the office.
      t.status(await atYard("IN", { resourceId: G.id }, dev("g")), 200, "G signs in at the yard on their phone");
      t.status(await atYard("OUT", { resourceId: G.id }, dev("g")), 200, "...and out");
      const inG2 = await atYard("IN", { resourceId: G.id }, dev("g2"));
      t.ok(inG2.status === 200 && (inG2.body?.message ?? "").includes(NEW_PHONE_POINT), "G on a new phone at the yard: 'New phone - the office will confirm this sign-in.'", inG2.body?.message ?? inG2.text.slice(0, 120));
      const rowG2 = await lastRow(G.id);
      t.ok(rowG2?.status === "TO_CONFIRM", "...held TO_CONFIRM (a point normally counts straight away)", rowG2?.status);
      const yday = await c.json(`/api/attendance?date=${today}`, "MANAGER");
      const pRow = yday.body?.points?.flatMap((g) => g.rows)?.find((r) => r.id === rowG2?.id);
      t.ok(pRow?.flags?.includes("NEW_PHONE"), "...the Sign-ins page shows it under Office, yard & trucks, flagged NEW_PHONE", JSON.stringify(pRow?.flags ?? null));
      t.status(await keep(await c.patch(`/api/attendance/${rowG2?.id}`, "MANAGER", { status: "CONFIRMED", reason: "New phone checked" })), 200, "the office confirms it (Status -> Confirmed, with a reason)");
      const stG2 = await atYard("STATUS", { resourceId: G.id }, dev("g2"));
      t.ok(stG2.body?.phoneMine === true && !stG2.body?.newPhone && (await binding(dev("g2")))?.status === "BOUND", "...the new phone is G's", stG2.text.slice(0, 160));
      t.status(await atYard("OUT", { resourceId: G.id }, dev("g2")), 200, "G signs out");

      // (4) Labour hire: the typed name (1 Dec 2026: not the company).
      const hire = { name: `Kim Rc${tag} Lee`, company: "Advanced Labour Hire" };
      t.status(await onQr("IN", { hire }, dev("h")), 200, "a labour hire worker signs in on a fresh phone");
      t.ok((await binding(dev("h")))?.personKey?.startsWith("H:"), "...the phone is theirs by name");
      t.ok((await binding(dev("h")))?.personKey === `H:kim rc${tag.toLowerCase()} lee`, "...the key is the name only - no company", (await binding(dev("h")))?.personKey);
      const otherHire = await onQr("IN", { hire: { name: `Sam Rc${tag} Lee`, company: "Advanced Labour Hire" } }, dev("h"));
      t.ok(otherHire.status === 409 && otherHire.body?.error === refusal("Kim", "Ask your supervisor or the office to add you."), "another hire worker on that phone: refused with 'Kim' - 'your supervisor or the office to add you' (PL-005)", `${otherHire.status} ${otherHire.body?.error ?? ""}`);
      const sameHire = await onQr("STATUS", { hire: { name: hire.name.toUpperCase(), company: "advanced  labour hire" } }, dev("h"));
      t.ok(sameHire.status === 200 && sameHire.body?.phoneMine === true && !sameHire.body?.refused, "...the same worker typed in other case / spacing is still the owner", sameHire.text.slice(0, 120));
      const otherCo = await onQr("STATUS", { hire: { name: hire.name, company: "Advance group" } }, dev("h"));
      t.ok(otherCo.status === 200 && otherCo.body?.phoneMine === true && !otherCo.body?.refused, "...the same worker with ANOTHER company typed is still the owner (1 Dec 2026)", otherCo.text.slice(0, 120));
      t.status(await onQr("OUT", { hire }, dev("h")), 200, "the hire worker signs out on their phone");
      // An old-format binding (written before 1 Dec 2026, with the company) is read as today's name-only key.
      await db.phoneBinding.create({ data: { deviceId: dev("ho"), personKey: `H:old rc${tag.toLowerCase()} hire|lobos`, name: `Old Rc${tag} Hire`, status: "BOUND", source: "FIRST_SIGN_IN", boundAt: new Date(), lastUsedAt: new Date() } });
      const oldSt = await onQr("STATUS", { hire: { name: `Old Rc${tag} Hire`, company: "Advanced Labour Hire" } }, dev("ho"));
      t.ok(oldSt.status === 200 && oldSt.body?.phoneMine === true && !oldSt.body?.refused, "...an old binding with the company in its key: the same name picking Advanced is the owner", oldSt.text.slice(0, 120));
      const oldOther = await onQr("STATUS", { hire: { name: `Ola Rc${tag} Hire`, company: "Advance group" } }, dev("ho"));
      t.ok((typeof oldOther.body?.refused === "string" && oldOther.body.refused.startsWith("This phone is set up for Old")) || oldOther.status === 409, "...and another name on it is still refused", oldOther.text.slice(0, 120));
      t.ok((await binding(dev("ho")))?.personKey === `H:old rc${tag.toLowerCase()} hire`, "...and the old key was written in today's name-only form (PH-003)", (await binding(dev("ho")))?.personKey);
      // PH-002: names the tidy can't read are kept as typed - two of them are two people.
      const ar = { name: "محمد علي", company: "Advanced Labour Hire" }; // no Latin tag - workerKey would keep only the tag (PH-008); each run uses a fresh snapshot copy
      t.status(await onQr("IN", { hire: ar }, dev("ar")), 200, "a hire worker with an Arabic name signs in on a fresh phone");
      t.ok((await binding(dev("ar")))?.personKey?.startsWith("H:~"), "...the phone is theirs by the name as typed (PH-002)", (await binding(dev("ar")))?.personKey);
      const ar2 = await onQr("STATUS", { hire: { name: "عبد الحق", company: "Advanced Labour Hire" } }, dev("ar"));
      t.ok((typeof ar2.body?.refused === "string" && ar2.body.refused.startsWith("This phone is set up for محمد")) || ar2.status === 409, "...another Arabic name on that phone is refused (not one shared 'no name')", ar2.text.slice(0, 120));
      t.status(await onQr("OUT", { hire: ar }, dev("ar")), 200, "...the owner signs out");

      // (5) An existing phone with no binding: its owner from its sign-ins.
      const seed = (who, date) => db.siteAttendance.create({ data: {
        place: "YARD", placeLabel: "Yard", date, resourceId: who.id, workerName: who.name, deviceId: dev("x"), allocated: true,
        signInAt: new Date(`${date}T07:00:00+11:00`), signOutAt: new Date(`${date}T15:00:00+11:00`), signInMethod: "POINT", signOutMethod: "POINT", status: "CONFIRMED",
      } });
      await seed(M, addDays(c.lastWeek, 0)); await seed(M, addDays(c.lastWeek, 1)); await seed(N, addDays(c.lastWeek, 2)); // M: 2, N: 1 (later)
      const list0 = await c.json("/api/attendance/phones", "MANAGER");
      const xRow = list0.body?.phones?.find((p) => p.phone === `…${dev("x").slice(-4)}` && p.owner === M.name);
      t.ok(list0.status === 200 && xRow?.status === "FROM_SIGN_INS" && xRow.people === 2, "Phones lists an old phone with its owner from its sign-ins (most confirmed) and 2 people seen", JSON.stringify(xRow ?? null));
      t.status(await atYard("IN", { resourceId: N.id }, dev("x")), 409, "...someone else (fewer sign-ins on it) is refused");
      t.status(await atYard("IN", { resourceId: M.id }, dev("x")), 200, "...its owner signs in");
      t.ok((await binding(dev("x")))?.source === "HISTORY" && (await lastRow(M.id))?.status === "CONFIRMED", "...and the binding is written down (source HISTORY), the sign-in counts");
      t.status(await atYard("OUT", { resourceId: M.id }, dev("x")), 200, "M signs out");

      // (6) No device id: held, nothing bound.
      const inL = await onQr("IN", { resourceId: L.id }, undefined);
      t.ok(inL.status === 200 && (await lastRow(L.id))?.status === "TO_CONFIRM", "no device id: signs in, held TO_CONFIRM", `${inL.status} ${(await lastRow(L.id))?.status}`);
      t.ok((await db.phoneBindingEvent.count({ where: { attendanceId: (await lastRow(L.id))?.id, action: "NO_DEVICE" } })) === 1, "...recorded so the supervisor / office see why");
      t.status(await onQr("OUT", { resourceId: L.id }, "bad id!"), 200, "...a malformed device id is treated the same (sign-out still works)");

      // (7) The supervisor's tick-in: no phone involved.
      const evBefore = await db.phoneBindingEvent.count();
      const tick = await keep(await c.post(c.site(sup, "/signin"), null, { action: "MANUAL_IN", jobId: job.id, resourceId: K.id }));
      t.ok(tick.status === 200 && (await lastRow(K.id))?.status === "CONFIRMED", "the supervisor ticks someone in as before", `${tick.status} ${tick.text.slice(0, 100)}`);
      t.ok((await db.phoneBindingEvent.count()) === evBefore, "...nothing about phones written");
      const tickA = await keep(await c.post(c.site(sup, "/signin"), null, { action: "MANUAL_IN", jobId: job.id, resourceId: B.id }));
      t.status(tickA, 200, "...and can tick in someone refused on another person's phone");
      const outRow = await lastRow(B.id);
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "MANUAL_OUT", attendanceId: outRow?.id })), 200, "...and sign them out");

      // PL-001 (a): someone else's browser signs Pa in; Pa then signs out on their OWN phone; the supervisor confirms the
      // held line - Pa's phone stays Pa's, the other browser is let go, and Pa's next sign-in on their phone is the owner's.
      t.status(await onQr("IN", { resourceId: Pa.id }, dev("pa")), 200, "PL-001: Pa signs in on their phone");
      t.status(await onQr("OUT", { resourceId: Pa.id }, dev("pa")), 200, "PL-001: ...and out");
      const inX = await onQr("IN", { resourceId: Pa.id }, dev("xa"));
      const rowX = await lastRow(Pa.id);
      t.ok(inX.status === 200 && rowX?.deviceId === dev("xa") && rowX.status === "TO_CONFIRM" && (await binding(dev("xa")))?.status === "PENDING", "PL-001: another browser signs Pa in - held, the browser PENDING", `${inX.status} ${rowX?.status}`);
      t.status(await onQr("OUT", { resourceId: Pa.id }, dev("pa")), 200, "PL-001: Pa signs that line out on their own phone");
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowX?.id })), 200, "PL-001: the supervisor confirms the held line");
      const stPa = await onQr("STATUS", { resourceId: Pa.id }, dev("pa"));
      t.ok(stPa.body?.phoneMine === true && (await binding(dev("pa")))?.status === "BOUND" && (await binding(dev("pa")))?.personKey === `R:${Pa.id}`, "PL-001: Pa's own phone is still BOUND to Pa", stPa.text.slice(0, 120));
      const evX = await db.phoneBindingEvent.findFirst({ where: { deviceId: dev("xa"), action: "NOT_CONFIRMED" } });
      t.ok((await binding(dev("xa")))?.status === "RELEASED" && evX?.reason === "their own phone is still in use", "PL-001: ...the other browser is RELEASED (NOT_CONFIRMED: their own phone is still in use)", evX?.reason ?? "no event");
      t.ok((await db.phoneBindingEvent.count({ where: { deviceId: dev("pa"), action: "REPLACED" } })) === 0, "PL-001: ...and Pa's phone was not replaced");
      const inPa2 = await onQr("IN", { resourceId: Pa.id }, dev("pa"));
      const rowPa2 = await lastRow(Pa.id);
      t.ok(inPa2.status === 200 && rowPa2?.status === "CONFIRMED" && rowPa2.deviceId === dev("pa"), "PL-001: Pa's next sign-in on their own phone counts (OWNER)", `${inPa2.status} ${rowPa2?.status}`);
      t.status(await onQr("OUT", { resourceId: Pa.id }, dev("pa")), 200, "PL-001: Pa signs out");

      // PL-002 (b): a fresh id (or none) can't sign out a line another phone made - refused, the line stays open, nothing bound.
      t.status(await onQr("IN", { resourceId: Q.id }, dev("q")), 200, "PL-002: Q signs in on their phone");
      const outZ = await onQr("OUT", { resourceId: Q.id }, dev("zq"));
      t.ok(outZ.status === 409 && outZ.body?.error === cantOut(first(Q)), "PL-002: a fresh id signing Q out: 409 'This phone can't sign <first> out - ask your supervisor to sign you out.'", `${outZ.status} ${outZ.body?.error ?? ""}`);
      const outNone = await onQr("OUT", { resourceId: Q.id }, undefined);
      t.ok(outNone.status === 409 && outNone.body?.error === cantOut(first(Q)), "PL-002: ...with no device id: the same", `${outNone.status}`);
      const rowQ = await lastRow(Q.id);
      t.ok(!!rowQ && !rowQ.signOutAt && rowQ.status === "CONFIRMED", "PL-002: Q's line is still open and CONFIRMED", `${rowQ?.status} ${rowQ?.signOutAt}`);
      t.ok(!(await binding(dev("zq"))) && (await db.phoneBindingEvent.count({ where: { deviceId: dev("zq") } })) === 0, "PL-002: ...no binding (pending or otherwise) for the fresh id");
      t.status(await onQr("OUT", { resourceId: Q.id }, dev("q")), 200, "PL-002: Q's own phone signs Q out");

      // PL-003 (c): two sign-ins at the same moment on one fresh id for someone with a phone - every line flagged, none in Confirm all.
      t.status(await atYard("IN", { resourceId: R.id }, dev("r")), 200, "PL-003: R signs in at the yard on their phone");
      t.status(await atYard("OUT", { resourceId: R.id }, dev("r")), 200, "PL-003: ...and out");
      const code = await qr();
      const [scanJob, scanYard] = await Promise.all([c.json(`/api/site/in/${encodeURIComponent(code)}`, null), c.json(`/api/site/in/${encodeURIComponent(yard.secret)}`, null)]);
      const both = await Promise.all([
        c.post("/api/site/in/sign", null, { ticket: scanJob.body?.ticket, jobId: job.id, action: "IN", deviceId: dev("r2"), gps: { status: "DENIED" }, resourceId: R.id }).then(keep),
        c.post("/api/site/in/sign", null, { ticket: scanYard.body?.ticket, jobId: yard.id, action: "IN", deviceId: dev("r2"), gps: { status: "DENIED" }, resourceId: R.id }).then(keep),
      ]);
      const rLines = await db.siteAttendance.findMany({ where: { resourceId: R.id, deviceId: dev("r2") } });
      const flaggedR = await db.phoneBindingEvent.findMany({ where: { attendanceId: { in: rLines.map((x) => x.id) }, action: "NEW_PHONE" }, select: { attendanceId: true } });
      t.ok(both.every((x) => x.status === 200) && rLines.length === 2 && rLines.every((x) => flaggedR.some((f) => f.attendanceId === x.id)), "PL-003: both lines from the fresh id are flagged NEW_PHONE", `${both.map((x) => x.status)} lines ${rLines.length} flagged ${flaggedR.length}`);
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM_ALL", jobId: job.id })), 200, "PL-003: the supervisor taps Confirm all");
      const rAfter = await db.siteAttendance.findMany({ where: { id: { in: rLines.map((x) => x.id) } }, select: { status: true } });
      t.ok(rAfter.length === 2 && rAfter.every((x) => x.status === "TO_CONFIRM"), "PL-003: ...Confirm all confirmed neither", rAfter.map((x) => x.status).join(","));

      // PL-001 (d): a genuine phone change - the old phone not used after the hold - still binds and replaces.
      t.status(await onQr("IN", { resourceId: W.id }, dev("w")), 200, "W signs in on their old phone");
      t.status(await onQr("OUT", { resourceId: W.id }, dev("w")), 200, "...and out");
      t.status(await onQr("IN", { resourceId: W.id }, dev("w2")), 200, "W on their new phone: held");
      const rowW2 = await lastRow(W.id);
      t.status(await onQr("OUT", { resourceId: W.id }, dev("w2")), 200, "...signs out on the new phone (the old one isn't used)");
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowW2?.id })), 200, "the supervisor confirms it");
      const stW = await onQr("STATUS", { resourceId: W.id }, dev("w2"));
      const replacedW = await db.phoneBindingEvent.count({ where: { deviceId: dev("w"), action: "REPLACED" } });
      t.ok(stW.body?.phoneMine === true && (await binding(dev("w2")))?.status === "BOUND" && (await binding(dev("w")))?.status === "RELEASED" && replacedW === 1,
        "PL-001: a genuine phone change still binds the new phone and REPLACES the old one", `${(await binding(dev("w2")))?.status} / ${(await binding(dev("w")))?.status} / ${replacedW}`);

      // PL-001 rework (e) - S2 order: a browser holds V1, the supervisor confirms, THEN V1 signs out on their own phone -
      // the use that settles it keeps V1's phone; the browser is let go.
      t.status(await onQr("IN", { resourceId: V1.id }, dev("v1")), 200, "(e) V1 signs in on their phone");
      t.status(await onQr("OUT", { resourceId: V1.id }, dev("v1")), 200, "(e) ...and out");
      t.status(await onQr("IN", { resourceId: V1.id }, dev("xe")), 200, "(e) a browser signs V1 in - held");
      const rowXe = await lastRow(V1.id);
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowXe?.id })), 200, "(e) the supervisor confirms it (nothing else looks at the phones)");
      const outV1 = await onQr("OUT", { resourceId: V1.id }, dev("v1"));
      const evXe = await db.phoneBindingEvent.findFirst({ where: { deviceId: dev("xe"), action: "NOT_CONFIRMED" } });
      t.ok(outV1.status === 200 && (await binding(dev("v1")))?.status === "BOUND" && (await binding(dev("v1")))?.personKey === `R:${V1.id}`
        && (await binding(dev("xe")))?.status === "RELEASED" && evXe?.reason === "their own phone is still in use",
        "(e) V1 signs out on their own phone: 200, own phone BOUND, the browser RELEASED NOT_CONFIRMED", `${outV1.status} ${(await binding(dev("v1")))?.status} ${(await binding(dev("xe")))?.status} ${evXe?.reason ?? ""}`);

      // (f) - S3 order: the browser signs V2 in AND out, the supervisor confirms, then V2 signs in on their own phone.
      t.status(await onQr("IN", { resourceId: V2.id }, dev("v2")), 200, "(f) V2 signs in on their phone");
      t.status(await onQr("OUT", { resourceId: V2.id }, dev("v2")), 200, "(f) ...and out");
      t.status(await onQr("IN", { resourceId: V2.id }, dev("xf")), 200, "(f) a browser signs V2 in - held");
      const rowXf = await lastRow(V2.id);
      t.status(await onQr("OUT", { resourceId: V2.id }, dev("xf")), 200, "(f) ...and out (its own line)");
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowXf?.id })), 200, "(f) the supervisor confirms it");
      const inV2 = await onQr("IN", { resourceId: V2.id }, dev("v2"));
      const rowV2 = await lastRow(V2.id);
      t.ok(inV2.status === 200 && rowV2?.deviceId === dev("v2") && rowV2.status === "CONFIRMED" && (await binding(dev("v2")))?.status === "BOUND" && (await binding(dev("xf")))?.status === "RELEASED",
        "(f) V2 signs in on their own phone: the owner, CONFIRMED; the browser RELEASED", `${inV2.status} ${rowV2?.status} ${(await binding(dev("xf")))?.status}`);
      t.status(await onQr("OUT", { resourceId: V2.id }, dev("v2")), 200, "(f) V2 signs out");

      // (g) - S7: a PENDING browser can't sign out V3's line made on V3's own phone.
      t.status(await onQr("IN", { resourceId: V3.id }, dev("v3")), 200, "(g) V3 signs in on their phone");
      t.status(await onQr("OUT", { resourceId: V3.id }, dev("v3")), 200, "(g) ...and out");
      t.status(await atYard("IN", { resourceId: V3.id }, dev("xg")), 200, "(g) a browser signs V3 in at the yard - held");
      t.status(await atYard("OUT", { resourceId: V3.id }, dev("xg")), 200, "(g) ...and out of its own line");
      t.status(await onQr("IN", { resourceId: V3.id }, dev("v3")), 200, "(g) V3 signs in on their own phone at the job");
      const lineV3 = await lastRow(V3.id, { jobId: job.id });
      const outXg = await onQr("OUT", { resourceId: V3.id }, dev("xg"));
      const lineV3b = await db.siteAttendance.findUnique({ where: { id: lineV3?.id ?? "none" } });
      t.ok(outXg.status === 409 && outXg.body?.error === cantOut(first(V3)) && !!lineV3b && !lineV3b.signOutAt && lineV3b.status === "CONFIRMED",
        "(g) the pending browser signing V3 out of that line: 409, the line stays open", `${outXg.status} ${outXg.body?.error ?? ""} ${lineV3b?.status}`);
      t.status(await onQr("OUT", { resourceId: V3.id }, dev("v3")), 200, "(g) V3 signs out on their own phone");

      // (h) - S8 / PL-009: a fresh id signing V4 IN at the yard while V4 is signed in on their own phone at the job.
      t.status(await onQr("IN", { resourceId: V4.id }, dev("v4")), 200, "(h) V4 signs in on their phone at the job");
      const lineV4 = await lastRow(V4.id, { jobId: job.id });
      const inZh = await atYard("IN", { resourceId: V4.id }, dev("zh"));
      const lineV4b = await db.siteAttendance.findUnique({ where: { id: lineV4?.id ?? "none" } });
      t.ok(inZh.status === 409 && inZh.body?.error === `You're signed in at ${P.name} on another phone - ask the office.`, "(h) 409 'You're signed in at <site> on another phone - ask the office.'", `${inZh.status} ${inZh.body?.error ?? ""}`);
      t.ok(!!lineV4b && !lineV4b.signOutAt && !lineV4b.signOutMethod && lineV4b.status === "CONFIRMED", "(h) V4's line is untouched (still open, CONFIRMED)", `${lineV4b?.status} ${lineV4b?.signOutMethod}`);
      t.ok(!(await binding(dev("zh"))) && (await db.siteAttendance.count({ where: { deviceId: dev("zh") } })) === 0, "(h) nothing saved and nothing bound for the fresh id");
      t.status(await onQr("OUT", { resourceId: V4.id }, dev("v4")), 200, "(h) V4 signs out on their own phone");
      const outEv = await db.phoneBindingEvent.count({ where: { action: "NEW_PHONE_OUT", deviceId: dev("xf") } });
      t.ok(outEv === 1, "PL-010: a held sign-out has its own NEW_PHONE_OUT event", `${outEv}`);

      // PL-011 (Ilies approved 1 Dec 2026): a LEGACY phone (theirs only by its sign-ins) in the S1 order - the owner signs
      // out on it before the supervisor confirms the browser's held line: the phone is written down as theirs, used now,
      // so the confirmed browser is let go.
      const legacy = async (who, d) => { for (const k of [3, 2]) await db.siteAttendance.create({ data: {
        place: "YARD", placeLabel: "Yard", date: addDays(c.today, -k), resourceId: who.id, workerName: who.name, deviceId: d, allocated: true,
        signInAt: new Date(Date.now() - k * 86_400_000), signOutAt: new Date(Date.now() - k * 86_400_000 + 8 * 3_600_000), signInMethod: "POINT", signOutMethod: "POINT", status: "CONFIRMED",
      } }); };
      await legacy(Lg, dev("lg"));
      t.status(await onQr("IN", { resourceId: Lg.id }, dev("xl")), 200, "PL-011: a browser signs Lg in - held (Lg's phone is theirs by its sign-ins)");
      const rowXl = await lastRow(Lg.id, { deviceId: dev("xl") });
      t.ok(rowXl?.status === "TO_CONFIRM" && !(await binding(dev("lg"))), "PL-011: ...held, and Lg's legacy phone has no row yet");
      t.status(await onQr("OUT", { resourceId: Lg.id }, dev("lg")), 200, "PL-011: Lg signs out on their legacy phone (before the confirm)");
      const bLg = await binding(dev("lg"));
      t.ok(bLg?.status === "BOUND" && bLg.source === "HISTORY" && bLg.personKey === `R:${Lg.id}`, "PL-011: ...the legacy phone is written down as Lg's (BOUND, HISTORY)", `${bLg?.status} ${bLg?.source}`);
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowXl?.id })), 200, "PL-011: the supervisor confirms the browser's line");
      t.status(await c.get("/api/attendance/phones", "MANAGER"), 200, "PL-011: the office opens Phones (settles waiting phones)");
      const evXl = await db.phoneBindingEvent.findFirst({ where: { deviceId: dev("xl"), action: "NOT_CONFIRMED" } });
      t.ok((await binding(dev("lg")))?.status === "BOUND" && (await binding(dev("xl")))?.status === "RELEASED" && evXl?.reason === "their own phone is still in use",
        "PL-011: Lg's phone stays theirs; the browser NOT_CONFIRMED (their own phone is still in use)", `${(await binding(dev("lg")))?.status} ${(await binding(dev("xl")))?.status} ${evXl?.reason ?? ""}`);

      // PL-012 (Ilies approved 1 Dec 2026): someone ELSE on the old phone never cancels the owner's confirmed new phone.
      // E1 - a legacy old phone: the mate is refused on it; the owner's new phone becomes theirs.
      await legacy(E1v, dev("qc"));
      t.status(await onQr("IN", { resourceId: E1v.id }, dev("nc")), 200, "E1: the owner signs in on a new phone - held");
      const rowNc = await lastRow(E1v.id, { deviceId: dev("nc") });
      t.status(await onQr("OUT", { resourceId: E1v.id }, dev("nc")), 200, "E1: ...and out on it");
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowNc?.id })), 200, "E1: the supervisor confirms it");
      const mateE1 = await onQr("STATUS", { resourceId: E1m.id }, dev("qc"));
      t.ok(mateE1.status === 200 && mateE1.body?.refused === refusal(first(E1v)), "E1: a mate on the owner's legacy old phone is refused", mateE1.text.slice(0, 140));
      t.ok((await db.phoneBindingEvent.count({ where: { deviceId: dev("nc"), action: "NOT_CONFIRMED" } })) === 0, "E1: ...and that doesn't cancel the owner's new phone");
      const stE1 = await onQr("STATUS", { resourceId: E1v.id }, dev("nc"));
      t.ok(stE1.body?.phoneMine === true && !stE1.body?.newPhone && (await binding(dev("nc")))?.status === "BOUND", "E1: the owner's confirmed new phone is BOUND", `${(await binding(dev("nc")))?.status}`);
      // E2 - a set-up (BOUND) old phone: the mate's try doesn't cancel the new phone; the old phone is let go (replaced).
      t.status(await atYard("IN", { resourceId: E2v.id }, dev("pd")), 200, "E2: the owner signs in on their phone");
      t.status(await atYard("OUT", { resourceId: E2v.id }, dev("pd")), 200, "E2: ...and out");
      t.status(await onQr("IN", { resourceId: E2v.id }, dev("nd")), 200, "E2: the owner signs in on a new phone - held");
      const rowNd = await lastRow(E2v.id, { deviceId: dev("nd") });
      t.status(await onQr("OUT", { resourceId: E2v.id }, dev("nd")), 200, "E2: ...and out on it");
      t.status(await keep(await c.post(c.site(sup, "/signin"), null, { action: "CONFIRM", attendanceId: rowNd?.id })), 200, "E2: the supervisor confirms it");
      const mateE2 = await onQr("IN", { resourceId: E2m.id }, dev("pd"));
      const bNd = await binding(dev("nd")), bPd = await binding(dev("pd"));
      t.ok(bNd?.status === "BOUND" && bNd.personKey === `R:${E2v.id}` && (await db.phoneBindingEvent.count({ where: { deviceId: dev("nd"), action: "NOT_CONFIRMED" } })) === 0,
        "E2: a mate trying the owner's old phone leaves the owner's confirmed new phone BOUND", `${bNd?.status} mate ${mateE2.status}`);
      t.ok(bPd?.personKey !== `R:${E2v.id}` && (await db.phoneBindingEvent.count({ where: { deviceId: dev("pd"), action: "REPLACED" } })) === 1,
        "E2: ...the old phone was let go (REPLACED) - the owner moved", `${bPd?.status}`);
      if (mateE2.status === 200) t.status(await onQr("OUT", { resourceId: E2m.id }, dev("pd")), 200, "E2: the mate signs out");

      // (8) The office Phones list and Release phone.
      const list = await keep(await c.get("/api/attendance/phones", "MANAGER"));
      const bRow = list.body?.phones?.find((p) => p.owner === B.name);
      t.ok(list.status === 200 && bRow?.status === "BOUND" && bRow.phone === `…${dev("b").slice(-4)}`, "Phones: B's phone, masked to its last 4", JSON.stringify(bRow ?? null));
      t.ok(!list.text.includes(dev("b")) && !list.text.includes(dev("a2")) && !list.text.includes(dev("x")), "...never a full device id");
      t.ok(Object.keys(bRow ?? {}).sort().join(",") === "lastUsed,owner,people,phone,ref,since,status", "...only the narrow fields", Object.keys(bRow ?? {}).join(","));
      t.status(await c.get("/api/attendance/phones", "ADMIN"), 200, "an Admin reads it");
      t.status(await c.get("/api/attendance/phones", "COORDINATOR"), 200, "the coordinator reads it (the Sign-ins page's guard)");
      t.status(await c.get("/api/attendance/phones", "VIEWER"), 403, "a VIEWER: 403");
      t.status(await c.get("/api/attendance/phones", null), 401, "no login: 401");
      for (const role of ["TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"]) t.status(await c.get("/api/attendance/phones", role), 403, `${role}: 403`);
      const evRel = await db.phoneBindingEvent.count({ where: { action: "RELEASED" } });
      t.status(await c.post("/api/attendance/phones", "COORDINATOR", { ref: bRow?.ref, reason: "Changed hands" }), 403, "the coordinator can't release a phone");
      t.status(await c.post("/api/attendance/phones", "OPS_AI", { ref: bRow?.ref, reason: "Changed hands" }), 403, "Operations AI can't release a phone");
      t.status(await c.post("/api/attendance/phones", "VIEWER", { ref: bRow?.ref, reason: "Changed hands" }), 403, "a VIEWER can't");
      t.status(await c.post("/api/attendance/phones", "MANAGER", { ref: bRow?.ref }), 400, "no reason: 400");
      t.status(await c.post("/api/attendance/phones", "MANAGER", { ref: bRow?.ref, reason: "Sold it for $50" }), 400, "a reason with an amount: 400");
      t.status(await c.post("/api/attendance/phones", "MANAGER", { ref: "B:madeup123", reason: "Changed hands" }), 400, "a made-up phone: 400");
      t.status(await c.post("/api/attendance/phones", "MANAGER", { ref: "../etc", reason: "Changed hands" }), 400, "a malformed ref: 400");
      t.ok((await db.phoneBindingEvent.count({ where: { action: "RELEASED" } })) === evRel && (await binding(dev("b")))?.status === "BOUND", "...none of those changed anything");
      const rel = await keep(await c.post("/api/attendance/phones", "MANAGER", { ref: bRow?.ref, reason: "Gave the phone to his brother" }));
      t.ok(rel.status === 200 && (await binding(dev("b")))?.status === "RELEASED", "a Manager releases B's phone", `${rel.status} ${rel.text.slice(0, 120)}`);
      const ev = await db.phoneBindingEvent.findFirst({ where: { deviceId: dev("b"), action: "RELEASED" }, orderBy: { at: "desc" } });
      t.ok(ev?.reason === "Gave the phone to his brother" && ev.by && ev.personKey === `R:${B.id}`, "...kept: who, when, why and whose it was");
      t.status(await c.post("/api/attendance/phones", "MANAGER", { ref: bRow?.ref, reason: "Again" }), 400, "...a second release: 400 (already released)");
      const inF = await onQr("IN", { resourceId: F.id }, dev("b"));
      t.ok(inF.status === 200 && (await lastRow(F.id))?.status === "CONFIRMED" && (await binding(dev("b")))?.personKey === `R:${F.id}`, "the next person on a released phone becomes its owner", `${inF.status}`);
      t.status(await onQr("OUT", { resourceId: F.id }, dev("b")), 200, "F signs out");
      const xRef = (await c.json("/api/attendance/phones", "ADMIN")).body?.phones?.find((p) => p.phone === `…${dev("x").slice(-4)}`)?.ref;
      t.status(await c.post("/api/attendance/phones", "ADMIN", { ref: xRef, reason: "Phone replaced" }), 200, "an Admin releases M's phone too");
      const hist = (await c.json("/api/attendance/phones", "MANAGER")).body?.history ?? [];
      t.ok(hist.some((h) => h.action === "RELEASED" && h.reason === "Phone replaced") && hist.every((h) => !String(h.phone).includes(tag)), "...the history lists the releases (phones masked)");

      // (9) No $ anywhere a phone saw; no outbound call.
      t.ok(phone.every((x) => noMoney(x)), "no $ in any phone reply", String(phone.findIndex((x) => !noMoney(x))));
      t.ok(net() === net0, "no outbound call", `${net() - net0}`);
    } finally {
      await db.siteAttendance.updateMany({ where: { OR: [{ resourceId: { in: people } }, { workerName: { contains: tag } }], signOutAt: null }, data: { signOutAt: new Date(), signOutMethod: "OFFICE" } });
      await db.siteLink.updateMany({ where: { id: { in: links } }, data: { revokedAt: new Date() } });
      await db.resource.updateMany({ where: { id: { in: people } }, data: { active: false } });
    }
  },
};
