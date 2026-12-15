// Site documents (Ilies approved 25 Nov 2026: "yes build it, deploy once it passes") - plans, SWMS sign-on, the pre-start
// meeting, the toolbox talk and the incident report on the supervisor's link; the office register; incidents for the
// owner, DIRECTOR and (since 9 Dec 2026) COORDINATOR logins only, classed by the law (WHS Act ss35-37).
//   (1) Links: GET answers a SUPERVISOR link and a HANDOVER link on its own job only (DRIVER, POSTER, OFFICE, switched-off,
//       expired and made-up links 404, nothing saved); the link home says `siteDocs` on those two only.
//   (2) Office uploads by their bytes: a PDF plan, a JPEG plan, a PDF SWMS (v1); HTML called a PDF, a JPEG SWMS 400; the
//       a VIEWER and a DIRECTOR 403 (the Building Agent uploads since 1 Dec 2026). Files: the link opens its own project's plan (application/pdf,
//       nosniff, inline, a CSP), never another project's or an archived one (404).
//   (3) The crew picker: today's sign-ins on that job, people only - not another job's, a removed or rejected sign-in, a
//       truck sign-in or the supervisor; a person not signed in can't sign anything (400).
//   (4) SWMS: a crew member signs v1 (201), again 409, the supervisor signs; v2 is uploaded -> signing v1 409, the same
//       person signs v2 (201); the register and "on site today and not signed" follow; the A4 sheet page loads.
//   (5) Pre-start: crew + supervisor signatures, 201 "Pre-start"; a second is "Pre-start 2"; another job's crew, the same
//       signature twice, a $ amount 400; a late arrival signs on (late), again 409; the record otherwise unchanged.
//       Toolbox talk: the coordinator sets the topic of the week (with a PDF), the link sees it, runs it, the tile says done.
//  (5b) Subcontractors added by name (3 Dec 2026, Ilies: "Add by name"): a SWMS sign-on, a pre-start, a toolbox talk and a
//       late sign-on with { subcontractor: name, company, trade } - stored SUBCONTRACTOR with no sign-in; the same person
//       again (S: or the hire worker's W: key) 409; a staff name, the supervisor's own name, "$", hidden characters 400;
//       no SiteAttendance and no phone binding made; the office register / record / list show them.
//       Security fixes SS-001..SS-005 (Ilies 3 Dec 2026): a hand-over link adds by name (201); a combining grapheme
//       joiner, VS16, a Hangul filler or a Cyrillic look-alike in a name 400; staff typed "Surname First" or
//       "FirstSurname" 400; company "Lobos Contracting" 400; staff / Lobos refusals are counted (SubbieRefusal) toward the
//       60 a day - a link with 60 added by name gets 429 on the 61st (check route, pre-start, SWMS); the check route
//       answers like Send (200 / 400 / 409) and saves no signature; DRIVER / OFFICE / POSTER links 404 with { subcontractor }.
//  (5c) "This talk is for" + crew not signed in (15 Dec 2026): a pre-start for 5 days back (201, forDate stored, the record on
//       today's job, week = that day's week, "... for <day> - signed <day>"); a future date, 31 days back, a made-up date 400;
//       project crew not signed in signs (CREW, R: key, notSignedIn stored, no sign-in) and late; another project's person,
//       someone signed in today, the supervisor 400; signatures keep the real time; SWMS / late sign-on with a date 400.
//       SFD-001..SFD-006 (Ilies approved 15 Dec 2026): someone signed in today on another of the link's jobs on the project
//       isn't offered (400 if sent); a stood-down job's crew isn't offered; "Not signed in on site when they signed" /
//       "Signed in on site <day>" / "On site <day>: yes / no record" on the office record and "On site <day>: N of M" on
//       the list; the same person's identical signature on another record is flagged (201, never refused); a catch-up
//       record's label counts only records for the same day ("Pre-start", the stored seq unchanged); a forDate later than
//       the job's day 400 (yesterday's night shift - only before midday Sydney, when that job is still on the link).
//  (5d) Catch-up talk on a recent project + sign on your own link (Ilies, 15 Dec 2026): a SUPERVISOR link lists the
//       projects its person was on in the last 30 days (not today's); a catch-up toolbox talk there with no crew (201,
//       on their latest job of it, forDate kept even on that job's day); no forDate / a later date / a sign-in pick / a
//       project they weren't on / a hand-over link refused; the other supervisor sees it waiting and signs on their own
//       link (201, CREW, R:<them>, viaLinkId) - twice 409, as anyone else 400, a record with no forDate or on a project
//       they weren't on 404; the office shows "Signed on their own phone (own link)".
//   (6) Incident: sent (201) -> the link gets number, date and type ONLY, never the words again; its photo through the
//       fake bucket is readable on the link only until it's sent. Classed by the law (9 Dec 2026): the legal questions
//       must be answered; a lost-time injury is NOT notifiable (no SafeWork answer kept, "Handled in-house", email
//       "Notifiable: No"); an electric shock is NOTIFIABLE - without the box shown / the answer 400, with it 201
//       (recorded, form + class + reasons stored); an old-form row (made here) shows as stored. The regulator record:
//       owner / DIRECTOR / COORDINATOR add entries (201, kept with who), on a minor report 409, bad input / "$" 400.
//       The access matrix - the owner, DIRECTOR and COORDINATOR read and update (200 / 201); MANAGER, ADMIN (with the
//       director tick), ADMIN_PLAIN, MANAGER_DIRECTOR, VIEWER, ACCOUNTS, TIMESHEETS, YARD and the Building Agent 403 on
//       every read and write; no login 401; signing links: the owner only (DIRECTOR and COORDINATOR 403 on make and
//       cancel); follow-up notes (append-only, stale 409); 10 a day a link (11th 429).
//   (7) The office pages matrix: MANAGER, ADMIN, the owner, COORDINATOR (and the Building Agent, read only) 200; VIEWER,
//       TIMESHEETS, ACCOUNTS, DIRECTOR, YARD 403; no login 401. Signatures image/png with a sandboxing CSP; the Building
//       Agent 403 on a signature.
//   (8) A POST from another site 403; PATCH / PUT / DELETE 405 on link and office routes.
//   (9) The alerts (alertIncident in a tsx child, throwaway VAPID keys, a stub push host): a minor report reaches the
//       owner's phone only, "Incident report INC-xxxx sent - <project> (<supervisor>)"; a notifiable one reaches the
//       owner, the director and the coordinator (never another Admin), "Notifiable incident INC-xxxx - <project> -
//       dangerous incident (electric shock). Open the report."; INCIDENT_NOTIFIABLE_ALERTS=off -> the owner-only words.
//       No health detail, no money.
//  (10) SITE_DOCS=off (routes in a tsx child): the link routes 503, no tile; the office store still reads.
//  (11) No dollar figure in any link reply; no outbound call.
// WRITES on the test copy: made-up people, two projects with a job today each, sign-ins, links of every kind, files,
// SWMS versions, signatures, records, a topic, incident reports (all kept - append-only), a photo, test phone devices.
// Links revoked, people switched off and projects completed at the end.
import { execFileSync } from "node:child_process";
import { createECDH, createHmac, randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, "latin1"), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
// A real, different 2x2 PNG for every signer (the same drawing twice is refused).
let seed = 1;
const sig = () => {
  const n = seed++;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 6;
  const px = (k) => [n & 255, (n >> 8) & 255, k * 40, 255];
  const raw = Buffer.from([0, ...px(1), ...px(2), 0, ...px(3), ...px(4)]);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  return "data:image/png;base64," + png.toString("base64");
};
const PDF = (tag) => Buffer.from(`%PDF-1.4\n% ${tag}\n1 0 obj<< /Type /Catalog >>endobj\ntrailer<< /Root 1 0 R >>\n%%EOF\n`);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]), randomBytes(2000)]);
const dataUrl = (mime, b) => `data:${mime};base64,${b.toString("base64")}`;
// A Sydney wall-clock "YYYY-MM-DDTHH:mm" some minutes from now (negative = earlier), as the office form sends it.
const sydLocal = (mins) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(Date.now() + mins * 60_000)).map((q) => [q.type, q.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; };
const OFFICE_YES = ["MANAGER", "ADMIN", "OWNER", "COORDINATOR"];
const OFFICE_NO = ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"];
// Incident reports: read AND update - the owner, DIRECTOR logins and the COORDINATOR (Ilies, 9 Dec 2026: "Yes, Alex, to
// have full access of those incident reports", "yes, he can update them too"). Signing links: the owner only.
const INC_YES = ["OWNER", "DIRECTOR", "COORDINATOR"];
const INC_NO = ["MANAGER", "ADMIN", "ADMIN_PLAIN", "MANAGER_DIRECTOR", "VIEWER", "ACCOUNTS", "TIMESHEETS", "YARD", "OPS_AI"];

export default {
  id: "site-documents",
  title: "Site documents: SUPERVISOR + own-job HANDOVER links only, crew sign on from today's sign-ins, SWMS versions re-signed, pre-start / toolbox / late sign-on, incidents owner + DIRECTOR + COORDINATOR only and classed by law, files by bytes, append-only, kill switch, no $, no outbound",
  writes: true, timeoutMs: 480_000,
  applies: (c) => c.hasPath("src/lib/siteDocs/rules.ts") || "needs lib/siteDocs/rules.ts",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    for (const k of [...OFFICE_YES, ...OFFICE_NO, ...INC_NO]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const { readFileSync } = await import("node:fs");
    const net = () => { try { return readFileSync(c.p.netLog, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
    const net0 = net();
    const tag = Date.now().toString(36);
    const made = { people: [], links: [], projects: [] };
    const seen = []; // every link reply - scanned for "$" + digit at the end
    const call = async (method, link, rest, body, headers) => {
      const r = await c.req(method, c.site(link, rest), null, body, headers);
      const text = await r.text().catch(() => "");
      seen.push([`${method} ${rest}`, text]);
      let j = null; try { j = JSON.parse(text); } catch { /* */ }
      return { status: r.status, body: j, text, headers: r.headers };
    };
    // SD-001: a document opens through a ticket - POST .../ticket on the link, then GET the url it gives (no cookie, no
    // link secret). -> the mint's status, the url and the file reply.
    const open = async (link, what, id) => {
      const m = await call("POST", link, `/documents/${what}/${id}/ticket`, {});
      if (m.status !== 201 || typeof m.body?.url !== "string") return { status: m.status, mint: m.status, url: null };
      const r = await fetch(c.base + m.body.url, { redirect: "manual" });
      const text = await r.text().catch(() => "");
      seen.push([`GET ${m.body.url.slice(0, 20)}`, text.startsWith("%PDF") ? "" : text]);
      return { status: r.status, mint: m.status, url: m.body.url, text, headers: r.headers };
    };
    const getUrl = async (url) => (await fetch(c.base + url, { redirect: "manual" })).status;
    // A ticket signed here with the test server's AUTH_SECRET (lib/signin.ts makeDocTicket's format) - for expired /
    // other-link tickets.
    const secret = c.childEnv?.AUTH_SECRET ?? null;
    const forge = (kind, fileId, linkId, exp) => {
      const payload = `SD|${kind}|${fileId}|${linkId}|${exp}`;
      const macv = createHmac("sha256", `${secret}:site-signin`).update(payload).digest("base64url").slice(0, 22);
      return `/api/site/doc/${Buffer.from(payload, "utf8").toString("base64url")}.${macv}`;
    };
    try {
      // ---- seed ----
      const mk = async (name, extra = {}) => { const r = await db.resource.create({ data: { name: `${name} ${tag}`, type: "PERSONNEL", category: "Labourer", role: "Labourer", status: "AVAILABLE", ...extra } }); made.people.push(r.id); return r; };
      const S = await mk("RC Doc super S", { category: "Site Manager", role: "Supervisor" }), S2 = await mk("RC Doc super S2", { category: "Site Manager", role: "Supervisor" });
      const H = await mk("RC Doc stand-in H"), D = await mk("RC Doc driver D", { role: "Driver" }), O = await mk("RC Doc office O");
      const W1 = await mk("RC Doc crew W1"), W2 = await mk("RC Doc crew W2"), W3 = await mk("RC Doc removed W3"), W4 = await mk("RC Doc rejected W4"), W5 = await mk("RC Doc other job W5");
      const P = await db.project.create({ data: { name: `RC Doc job ${tag}`, status: "ACTIVE", address: "1 Test St Wolli Creek", jobNo: "26_998" } });
      const Q = await db.project.create({ data: { name: `RC Doc other job ${tag}`, status: "ACTIVE" } });
      made.projects.push(P.id, Q.id);
      const day = new Date(`${c.today}T00:00:00.000Z`);
      const J = await db.job.create({ data: { projectId: P.id, title: P.name, date: day, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const J2 = await db.job.create({ data: { projectId: Q.id, title: Q.name, date: day, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      await db.assignment.create({ data: { jobId: J.id, resourceId: S.id, role: "Supervisor" } });
      await db.assignment.create({ data: { jobId: J2.id, resourceId: S2.id, role: "Supervisor" } });
      const at = new Date(Date.now() - 2 * 3600_000);
      const signIn = (job, data) => db.siteAttendance.create({ data: { jobId: job.id, date: c.today, signInAt: at, signInMethod: "SUPERVISOR_QR", ...data } });
      const a1 = await signIn(J, { resourceId: W1.id, workerName: W1.name }), a2 = await signIn(J, { resourceId: W2.id, workerName: W2.name });
      const aHire = await signIn(J, { resourceId: null, workerName: `RC Hire Joe ${tag}`, company: "Advanced Labour Hire" });
      const aRem = await signIn(J, { resourceId: W3.id, workerName: W3.name, removedAt: new Date(), status: "REJECTED" });
      const aRej = await signIn(J, { resourceId: W4.id, workerName: W4.name, status: "REJECTED" });
      const aSelf = await signIn(J, { resourceId: S.id, workerName: S.name });
      const aOther = await signIn(J2, { resourceId: W5.id, workerName: W5.name });
      const later = new Date(Date.now() + 36 * 3_600_000);
      const L = {
        sup: await makeLink(db, "SUPERVISOR", S.id), sup2: await makeLink(db, "SUPERVISOR", S2.id),
        handover: await makeLink(db, "HANDOVER", H.id, { jobId: J.id, expiresAt: later }),
        driver: await makeLink(db, "DRIVER", D.id), poster: await makeLink(db, "POSTER", null, { projectId: P.id }), office: await makeLink(db, "OFFICE", O.id),
        off: await makeLink(db, "SUPERVISOR", S.id, { revokedAt: new Date() }), expired: await makeLink(db, "HANDOVER", H.id, { jobId: J.id, expiresAt: new Date(Date.now() - 60_000) }),
      };
      for (const l of Object.values(L)) made.links.push(l.id);
      const fake = { secret: "y".repeat(32) };
      const counts = async () => JSON.stringify(await Promise.all([db.swmsSignature.count(), db.siteDocRecord.count(), db.siteDocSignature.count(), db.incidentReport.count()]));

      // ---- (1) links ----
      const n0 = await counts();
      for (const [name, link, want] of [["supervisor", L.sup, 200], ["hand-over", L.handover, 200], ["driver", L.driver, 404], ["poster", L.poster, 404], ["office", L.office, 404], ["switched-off", L.off, 404], ["expired hand-over", L.expired, 404], ["made-up", fake, 404]]) {
        t.status((await call("GET", link, "/documents")).status, want, `GET documents on a ${name} link`);
        if (want !== 200) {
          t.status((await call("POST", link, "/documents/records", { kind: "PRESTART", jobId: J.id, topics: [{ key: "SAFETY" }], crew: [], supervisorSignature: sig() })).status, 404, `POST a pre-start on a ${name} link`);
          t.status((await call("POST", link, "/documents/incident", {})).status, 404, `POST an incident on a ${name} link`);
        }
      }
      t.ok(n0 === (await counts()), "nothing saved by any refused link");
      const homes = {};
      for (const [k, l] of Object.entries({ sup: L.sup, handover: L.handover, office: L.office, driver: L.driver })) homes[k] = (await call("GET", l, "")).body;
      t.ok(!!homes.sup?.siteDocs && !!homes.handover?.siteDocs, "the link home has the Site documents tile on the supervisor and hand-over links", JSON.stringify(homes.sup?.siteDocs));
      t.ok(homes.office && !("siteDocs" in homes.office) && homes.driver && !("siteDocs" in homes.driver), "...and not on the office or driver link");
      t.ok(homes.sup?.siteDocs?.toolboxDue === true, "the tile says the toolbox talk is due this week");

      // ---- (2) office uploads ----
      const up = (who, body) => c.post("/api/site-documents/files", who, body);
      const planP = await up("MANAGER", { projectId: P.id, kind: "PLAN", title: "Level 2 demolition plan", fileName: "plan-l2.pdf", dataUrl: dataUrl("application/pdf", PDF("plan")) });
      t.status(planP, 201, "a Manager uploads a PDF plan");
      const planPId = (await planP.json().catch(() => ({})))?.file?.id ?? "-";
      const photoP = await up("COORDINATOR", { projectId: P.id, kind: "PLAN", title: "Site access photo", fileName: "access.jpg", dataUrl: dataUrl("image/jpeg", JPEG) });
      t.status(photoP, 201, "the coordinator uploads a JPEG plan");
      const photoPId = (await photoP.json().catch(() => ({})))?.file?.id ?? "-";
      const planQ = await up("ADMIN", { projectId: Q.id, kind: "PLAN", title: "Other job plan", fileName: "q.pdf", dataUrl: dataUrl("application/pdf", PDF("q")) });
      const planQId = (await planQ.json().catch(() => ({})))?.file?.id ?? "-";
      // 1 Dec 2026 (Ilies: "this rule doesnt apply to documents created using claude"): the Building Agent uploads the documents
      // it prepares - on the other job, so this project's plan list below is unchanged.
      t.status(await up("OPS_AI", { projectId: Q.id, kind: "PLAN", title: "Agent plan", fileName: "a.pdf", dataUrl: dataUrl("application/pdf", PDF("a")) }), 201, "the Building Agent can upload a document it prepared (1 Dec 2026)");
      const v1r = await up("MANAGER", { projectId: P.id, kind: "SWMS", title: "Demolition SWMS", fileName: "swms.pdf", dataUrl: dataUrl("application/pdf", PDF("swms v1")) });
      const v1 = (await v1r.json().catch(() => ({})))?.file;
      t.ok(v1r.status === 201 && v1?.version === 1, "a SWMS upload is version 1", JSON.stringify(v1));
      const files0 = await db.siteDocFile.count();
      t.status(await up("MANAGER", { projectId: P.id, kind: "PLAN", title: "Evil", fileName: "evil.pdf", dataUrl: dataUrl("application/pdf", Buffer.from("<html><script>alert(1)</script></html>")) }), 400, "HTML called a PDF (magic bytes)");
      t.status(await up("MANAGER", { projectId: P.id, kind: "PLAN", title: "Disguised", fileName: "x.png", dataUrl: dataUrl("image/png", PDF("x")) }), 400, "a PDF labelled PNG");
      t.status(await up("MANAGER", { projectId: P.id, kind: "SWMS", title: "Photo SWMS", fileName: "swms.jpg", dataUrl: dataUrl("image/jpeg", JPEG) }), 400, "a JPEG as a SWMS");
      t.status(await up("MANAGER", { projectId: P.id, kind: "PLAN", title: "Plan $500", fileName: "p.pdf", dataUrl: dataUrl("application/pdf", PDF("p")) }), 400, "a $ in the title");
      for (const who of ["VIEWER", "DIRECTOR", "ACCOUNTS", "YARD", "TIMESHEETS"]) t.status(await up(who, { projectId: P.id, kind: "PLAN", title: "x", fileName: "a.pdf", dataUrl: dataUrl("application/pdf", PDF("a")) }), 403, `${who} can't upload`);
      t.status(await c.req("POST", "/api/site-documents/files", "MANAGER", { projectId: P.id, kind: "PLAN", title: "x", fileName: "a.pdf", dataUrl: dataUrl("application/pdf", PDF("a")) }, { Origin: "https://evil.example" }), 403, "an upload from another site");
      t.ok((await db.siteDocFile.count()) === files0, "nothing saved by any refused upload");
      // Archive one plan: hidden from the link, never deleted.
      t.status(await c.post(`/api/site-documents/files/${photoPId}/archive`, "OPS_AI", { note: "agent tidy" }), 403, "the Building Agent can't archive");
      t.status(await c.post(`/api/site-documents/files/${photoPId}/archive`, "MANAGER", {}), 400, "archiving needs a reason");
      t.status(await c.post(`/api/site-documents/files/${photoPId}/archive`, "MANAGER", { note: "Wrong photo" }), 201, "a Manager archives a plan with a reason");
      t.status(await c.post(`/api/site-documents/files/${photoPId}/archive`, "MANAGER", { note: "Again" }), 409, "...once");
      t.ok(!!(await db.siteDocFile.findUnique({ where: { id: photoPId } })), "the archived file's row is still there");
      const view0 = (await call("GET", L.sup, "/documents")).body;
      const vj = view0?.jobs?.find?.((j) => j.id === J.id);
      t.ok(!!vj && !view0.jobs.some((j) => j.id === J2.id), "the supervisor sees its own job today, not another supervisor's");
      t.ok(vj?.plans?.length === 1 && vj.plans[0].id === planPId, "the link lists its project's plan - not the archived one, not another project's", JSON.stringify(vj?.plans));
      const pf = await open(L.sup, "files", planPId);
      t.ok(pf.mint === 201 && /^\/api\/site\/doc\/[A-Za-z0-9_.-]+$/.test(pf.url ?? "") && !pf.url.includes(L.sup.secret), "SD-001: the link gets a ticket address - with no link secret in it", pf.url ?? String(pf.mint));
      t.ok(pf.status === 200 && pf.headers.get("content-type") === "application/pdf" && pf.headers.get("x-content-type-options") === "nosniff" && /^inline; filename="/.test(pf.headers.get("content-disposition") ?? "") && /default-src 'none'/.test(pf.headers.get("content-security-policy") ?? "") && pf.text.startsWith("%PDF-"),
        "the link opens its plan: application/pdf, nosniff, inline, a CSP", `${pf.status} ${pf.headers.get("content-type")} ${pf.headers.get("content-security-policy")}`);
      t.status((await open(L.sup, "files", planQId)).mint, 404, "another project's plan (cross-project) - no ticket");
      t.status((await open(L.sup2, "files", planPId)).mint, 404, "another supervisor's link can't get a ticket for this project's plan");
      t.status((await open(L.sup, "files", photoPId)).mint, 404, "an archived plan - no ticket");
      t.status((await open(L.sup, "files", "z".repeat(25))).mint, 404, "a made-up file");
      for (const [name, link] of [["driver", L.driver], ["poster", L.poster], ["office", L.office], ["switched-off", L.off], ["expired hand-over", L.expired]]) t.status((await call("POST", link, `/documents/files/${planPId}/ticket`, {})).status, 404, `SD-001: a ${name} link can't get a ticket`);
      // (Not added to the link replies scanned for "$" - a route that no longer exists answers with Next's own 404 page.)
      t.status(await c.req("GET", c.site(L.sup, `/documents/files/${planPId}`), null), [404, 405], "SD-001: the old token-path file address is gone");
      t.status(await getUrl(pf.url.slice(0, -2) + (pf.url.endsWith("AA") ? "BB" : "AA")), 404, "SD-001: a tampered ticket");
      t.status(await getUrl("/api/site/doc/not-a-ticket"), 404, "SD-001: a made-up ticket");
      if (secret) {
        t.status(await getUrl(forge("F", planPId, L.sup.id, Date.now() - 1000)), 404, "SD-001: an expired ticket");
        t.status(await getUrl(forge("F", planPId, L.sup.id, Date.now() + 60 * 60_000)), 404, "SD-001: a ticket for longer than 15 minutes");
        t.status(await getUrl(forge("F", planPId, L.sup2.id, Date.now() + 60_000)), 404, "SD-001: a well-signed ticket for another link (whose jobs aren't on that project)");
        t.status(await getUrl(forge("F", planQId, L.sup.id, Date.now() + 60_000)), 404, "SD-001: a well-signed ticket for another project's file");
        t.status(await getUrl(forge("F", planPId, L.off.id, Date.now() + 60_000)), 404, "SD-001: a well-signed ticket for a switched-off link");
        t.status(await getUrl(forge("F", planPId, L.sup.id, Date.now() + 60_000)), 200, "...a well-signed one for this link and file opens (the forge matches the server's format)");
      } else t.note("no AUTH_SECRET in the child env - the expired / other-link ticket cases were not run");
      // A ticket for a plan archived after it was given out.
      const latePlan = await up("MANAGER", { projectId: P.id, kind: "PLAN", title: "To be archived", fileName: "late.pdf", dataUrl: dataUrl("application/pdf", PDF("late")) });
      const lateId = (await latePlan.json().catch(() => ({})))?.file?.id ?? "-";
      const lateT = await call("POST", L.sup, `/documents/files/${lateId}/ticket`, {});
      t.status(lateT.status, 201, "a ticket for a new plan");
      t.status(await c.post(`/api/site-documents/files/${lateId}/archive`, "MANAGER", { note: "Superseded drawing" }), 201, "...the plan is archived");
      t.status(await getUrl(lateT.body?.url ?? "/api/site/doc/x"), 404, "SD-001: a ticket for a file archived since it was given -> 404");
      const sj = await c.get(`/api/site-documents/files/${photoPId}`, "COORDINATOR");
      t.ok(sj.status === 200 && sj.headers.get("content-type") === "image/jpeg" && /sandbox/.test(sj.headers.get("content-security-policy") ?? ""), "the office still opens the archived JPEG (image/jpeg, sandbox CSP)");

      // ---- (3) the crew picker ----
      const crewIds = (vj?.crew ?? []).map((x) => x.id);
      t.ok(crewIds.includes(a1.id) && crewIds.includes(a2.id) && crewIds.includes(aHire.id), "today's crew on the job: staff and the hire worker", JSON.stringify(crewIds.length));
      t.ok(![aRem.id, aRej.id, aSelf.id, aOther.id].some((x) => crewIds.includes(x)), "never a removed / rejected sign-in, the supervisor, or another job's");
      t.ok(vj?.crew?.find?.((x) => x.id === aHire.id)?.company === "Advanced Labour Hire", "the hire worker shows with their company");

      // ---- (4) SWMS ----
      const swms = (body) => call("POST", L.sup, "/documents/swms", { jobId: J.id, fileId: v1?.id, understood: true, signature: sig(), ...body });
      const nS = await db.swmsSignature.count();
      for (const [name, body, want] of [
        ["another job's crew member", { attendanceId: aOther.id }, 400], ["a removed sign-in", { attendanceId: aRem.id }, 400], ["a rejected sign-in", { attendanceId: aRej.id }, 400],
        ["not ticked", { attendanceId: a1.id, understood: false }, 400], ["no signature", { attendanceId: a1.id, signature: null }, 400],
        ["a JPEG signature", { attendanceId: a1.id, signature: dataUrl("image/png", JPEG) }, 400], ["another supervisor's job", { attendanceId: a1.id, jobId: J2.id }, 403],
        ["a file that isn't the SWMS", { attendanceId: a1.id, fileId: planPId }, 409],
      ]) t.status((await swms(body)).status, want, `SWMS sign-on refused: ${name}`);
      t.ok((await db.swmsSignature.count()) === nS, "nothing saved by any refused SWMS sign-on");
      const s1 = await swms({ attendanceId: a1.id });
      t.status(s1.status, 201, "W1 signs SWMS v1");
      t.status((await swms({ attendanceId: a1.id })).status, 409, "W1 again on v1 (one a person a version)");
      t.status((await swms({ supervisor: true })).status, 201, "the supervisor signs v1");
      t.status((await call("POST", L.handover, "/documents/swms", { jobId: J.id, fileId: v1?.id, understood: true, signature: sig(), attendanceId: aHire.id })).status, 201, "the hand-over link signs the hire worker on (its own job)");
      // IS-007 (Ilies approved 8 Dec 2026): "Export signed SWMS" - who can download it, its headers, and IS-006's plain 422.
      {
        const { PDFDocument } = await import("pdf-lib");
        const real = await PDFDocument.create(); real.addPage([841.89, 595.28]);
        const qs = await up("ADMIN", { projectId: Q.id, kind: "SWMS", title: "RC export SWMS", fileName: "rc-export.pdf", dataUrl: dataUrl("application/pdf", Buffer.from(await real.save())) });
        const qsId = (await qs.json().catch(() => ({})))?.file?.id;
        if (qsId) {
          for (const who of ["MANAGER", "ADMIN", "OWNER", "COORDINATOR"]) {
            const r = await c.get(`/api/site-documents/files/${qsId}/signed`, who);
            t.ok(r.status === 200 && r.headers.get("content-type") === "application/pdf" && /^attachment;/.test(r.headers.get("content-disposition") ?? "") && /no-store/.test(r.headers.get("cache-control") ?? ""), `${who} exports a signed SWMS (PDF, attachment, no-store)`, String(r.status));
          }
          for (const who of [...OFFICE_NO, "OPS_AI", null]) t.status(await c.get(`/api/site-documents/files/${qsId}/signed`, who), who ? 403 : 401, `${who ?? "no login"} can't export a signed SWMS`);
        } else t.ok(false, "the export test SWMS uploaded");
        t.status(await c.get(`/api/site-documents/files/${planQId}/signed`, "MANAGER"), 404, "a plan isn't a SWMS - 404");
        t.status(await c.get(`/api/site-documents/files/${v1?.id}/signed`, "MANAGER"), 422, "IS-006: a PDF that can't be opened is a plain 422 (the app stays up)");
      }
      const v2r = await up("MANAGER", { projectId: P.id, kind: "SWMS", title: "Demolition SWMS rev B", fileName: "swms-b.pdf", dataUrl: dataUrl("application/pdf", PDF("swms v2")) });
      const v2 = (await v2r.json().catch(() => ({})))?.file;
      t.ok(v2r.status === 201 && v2?.version === 2, "a second SWMS upload is version 2");
      t.status((await swms({ attendanceId: a2.id })).status, 409, "signing the superseded v1 after v2 is uploaded");
      t.status((await swms({ attendanceId: a1.id, fileId: v2?.id })).status, 201, "a new version: W1 signs again (v2)");
      const reg1 = (await c.json(`/api/site-documents/swms/${v1?.id}`, "MANAGER")).body;
      const reg2 = (await c.json(`/api/site-documents/swms/${v2?.id}`, "COORDINATOR")).body;
      t.ok(reg1?.signatures?.length === 3 && reg1.file?.current === false && reg2?.signatures?.length === 1 && reg2.file?.current === true, "the register: v1 three sign-ons (superseded), v2 one (current)", JSON.stringify({ a: reg1?.signatures?.length, b: reg2?.signatures?.length }));
      const notSigned = (reg2?.notSigned ?? []).map((x) => x.name);
      t.ok(notSigned.includes(W2.name) && notSigned.some((n) => n.includes("RC Hire Joe")) && !notSigned.includes(W1.name), "on site today and not signed v2: W2 and the hire worker, not W1", JSON.stringify(notSigned));
      const prj = (await c.json(`/api/site-documents?projectId=${P.id}`, "MANAGER")).body;
      t.ok(prj?.currentSwmsId === v2?.id && prj?.swms?.find?.((x) => x.id === v1?.id)?.superseded === true, "the project shows v2 current, v1 superseded");
      const vs = (await call("GET", L.sup, "/documents")).body?.jobs?.find?.((j) => j.id === J.id);
      t.ok(vs?.swms?.id === v2?.id && vs.swms.version === 2 && vs.crew.find((x) => x.id === a1.id)?.swmsSigned === true && vs.crew.find((x) => x.id === a2.id)?.swmsSigned === false, "the link: v2 current, W1 signed, W2 not");
      t.status((await open(L.sup, "files", v1?.id)).mint, 404, "the link can't get a ticket for the superseded SWMS");
      t.status((await open(L.sup, "files", v2?.id)).status, 200, "...it opens the current one");
      t.status(await c.get(`/site-documents/swms/${v2?.id}`, "MANAGER"), 200, "the A4 sign-on sheet page loads");
      // The coordinator from his dashboard (Ilies, 25 Nov 2026: "allow him to upload documents aswell from his dashboard
      // which the crew get on their apps"): a plan and a new SWMS version, then they're on the supervisor's link.
      const v2T = await call("POST", L.sup, `/documents/files/${v2?.id}/ticket`, {});
      const cPlan = await up("COORDINATOR", { projectId: P.id, kind: "PLAN", title: `RC coordinator drawing ${tag}`, fileName: "drawing.pdf", dataUrl: dataUrl("application/pdf", PDF("coord plan")) });
      t.status(cPlan, 201, "the coordinator uploads a plan");
      const cPlanId = (await cPlan.json().catch(() => ({})))?.file?.id ?? "-";
      const cSw = await up("COORDINATOR", { projectId: P.id, kind: "SWMS", title: "Demolition SWMS rev C", fileName: "swms-c.pdf", dataUrl: dataUrl("application/pdf", PDF("swms v3")) });
      const v3 = (await cSw.json().catch(() => ({})))?.file;
      t.ok(cSw.status === 201 && v3?.version === 3, "the coordinator uploads a new SWMS version (v3)", JSON.stringify(v3));
      const vc = (await call("GET", L.sup, "/documents")).body?.jobs?.find?.((j) => j.id === J.id);
      t.ok(vc?.plans?.some?.((p) => p.id === cPlanId) && vc?.swms?.id === v3?.id && vc.swms.version === 3 && vc.crew.every((x) => x.swmsSigned === false), "...both show on the supervisor's link for that project (v3 current, nobody signed it yet)");
      t.status((await open(L.sup, "files", cPlanId)).status, 200, "...and the supervisor opens the coordinator's plan");
      t.status((await open(L.sup2, "files", cPlanId)).mint, 404, "...another project's supervisor can't");
      t.status(await getUrl(v2T.body?.url ?? "/api/site/doc/x"), 404, "SD-001: a ticket for v2, given before v3 was uploaded -> 404 (superseded since)");
      const sum = (await c.json("/api/site-documents?summary=1", "COORDINATOR")).body;
      t.ok(typeof sum?.notSigned === "number" && sum.projects?.some?.((p) => p.id === P.id && p.hasSwms && p.notSigned >= 3), "the coordinator's card summary: people on site today who haven't signed the current SWMS", JSON.stringify(sum?.projects?.find?.((p) => p.id === P.id)));
      for (const who of ["VIEWER", "DIRECTOR", "ACCOUNTS", "YARD"]) t.status(await c.get("/api/site-documents?summary=1", who), 403, `${who} reading the card summary`);
      t.status(await c.get("/coordinator", "COORDINATOR"), 200, "the coordinator's dashboard loads");

      // ---- (5) pre-start ----
      const rec = (link, body) => call("POST", link, "/documents/records", body);
      const pre = (x = {}) => ({ kind: "PRESTART", jobId: J.id, topics: [{ key: "SAFETY", notes: `RC edge protection ${tag}` }, { key: "PPE" }, { key: "OTHER", notes: "Crane lift 10am" }], notes: "",
        crew: [{ attendanceId: a1.id, understood: true, signature: sig() }, { attendanceId: a2.id, understood: true, signature: sig() }], supervisorSignature: sig(), ...x });
      const nR = await counts();
      const dup = sig();
      for (const [name, body] of [
        ["another job's crew", pre({ crew: [{ attendanceId: aOther.id, understood: true, signature: sig() }] })],
        ["the same signature twice", pre({ crew: [{ attendanceId: a1.id, understood: true, signature: dup }], supervisorSignature: dup })],
        ["a $ amount", pre({ notes: "crane hire $900" })], ["no topic", pre({ topics: [] })], ["not ticked", pre({ crew: [{ attendanceId: a1.id, understood: false, signature: sig() }] })],
        ["no supervisor signature", pre({ supervisorSignature: null })],
      ]) t.status((await rec(L.sup, body)).status, 400, `pre-start refused: ${name}`);
      t.status((await rec(L.sup, pre({ jobId: J2.id }))).status, 403, "a pre-start on another supervisor's job");
      t.ok((await counts()) === nR, "nothing saved by any refused pre-start");
      const p1 = await rec(L.sup, pre());
      t.ok(p1.status === 201 && p1.body?.record?.label === "Pre-start", "a pre-start with two crew and the supervisor", `${p1.status} ${p1.body?.error ?? p1.body?.record?.label}`);
      const pid = p1.body?.record?.id ?? "-";
      const p2 = await rec(L.handover, pre({ crew: [] }));
      t.ok(p2.status === 201 && p2.body?.record?.label === "Pre-start 2", "a second one that day is \"Pre-start 2\" (the hand-over link, no crew yet)", p2.body?.record?.label);
      const snapRec = async (id) => JSON.stringify(await db.siteDocRecord.findUnique({ where: { id }, select: { kind: true, seq: true, jobId: true, content: true, notes: true, supervisorName: true, createdAt: true } }));
      const before = await snapRec(pid);
      const late = (x = {}) => call("POST", L.sup, `/documents/records/${pid}/sign`, { attendanceId: aHire.id, understood: true, signature: sig(), ...x });
      t.status((await late({ attendanceId: aOther.id })).status, 400, "a late sign-on by someone not signed in on the job");
      t.status((await call("POST", L.sup2, `/documents/records/${pid}/sign`, { attendanceId: aHire.id, understood: true, signature: sig() })).status, 403, "another supervisor's link can't add to it");
      const l1 = await late();
      t.ok(l1.status === 201 && l1.body?.record?.signed?.some?.((s) => s.late) && l1.body.record.signedCrew.includes(aHire.id), "a late arrival signs on (marked late)", `${l1.status} ${l1.body?.error ?? ""}`);
      t.status((await late()).status, 409, "...once");
      t.status((await late({ attendanceId: a1.id })).status, 409, "someone already on it can't sign twice");
      const sigs = await db.siteDocSignature.findMany({ where: { recordId: pid }, select: { role: true, late: true, attendanceId: true } });
      t.ok(sigs.length === 4 && sigs.filter((s) => s.role === "SUPERVISOR").length === 1 && sigs.filter((s) => s.late).length === 1, "the record: 2 crew + the supervisor + 1 late sign-on", JSON.stringify(sigs.map((s) => [s.role, s.late])));
      t.ok((await snapRec(pid)) === before, "the record itself is unchanged after the late sign-on");

      // ---- toolbox talk + topic of the week ----
      const monday = (() => { const d = new Date(`${c.today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();
      t.status(await c.post("/api/site-documents/topic", "OPS_AI", { week: monday, title: "Agent topic", points: ["x"] }), 403, "the Building Agent can't set the topic");
      t.status(await c.post("/api/site-documents/topic", "COORDINATOR", { week: (() => { const d = new Date(`${monday}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 2); return d.toISOString().slice(0, 10); })(), title: "Not a Monday", points: [] }), 400, "a topic week must be a Monday");
      const tp = await c.post("/api/site-documents/topic", "COORDINATOR", { week: monday, title: `RC Silica dust ${tag}`, points: ["Wet cutting", "P2 masks on"], fileName: "silica.pdf", dataUrl: dataUrl("application/pdf", PDF("topic")) });
      t.status(tp, 201, "the coordinator sets this week's topic with a PDF");
      const vt = (await call("GET", L.sup, "/documents")).body;
      t.ok(vt?.topic?.title === `RC Silica dust ${tag}` && vt.topic.points.length === 2 && vt.topic.hasPdf === true, "the link sees the topic of the week");
      const tf = await open(L.sup, "topic", vt?.topic?.id);
      t.ok(tf.status === 200 && tf.headers.get("content-type") === "application/pdf", "the link opens the topic PDF");
      t.status((await open(L.sup, "topic", "q".repeat(25))).mint, 404, "another topic id - no ticket");
      t.status((await call("POST", L.driver, `/documents/topic/${vt?.topic?.id}/ticket`, {})).status, 404, "SD-001: a driver link can't get a topic ticket");
      const tb = await rec(L.sup, { kind: "TOOLBOX", jobId: J.id, source: "OFFICE", topicId: vt?.topic?.id, points: "Went through wet cutting", sitePoints: "Level 3 slab saw", crew: [{ attendanceId: a2.id, understood: true, signature: sig() }], supervisorSignature: sig() });
      t.ok(tb.status === 201 && tb.body?.record?.label === "Toolbox talk" && tb.body.record.title === `RC Silica dust ${tag}`, "a toolbox talk on the topic of the week", `${tb.status} ${tb.body?.error ?? ""}`);
      t.status((await rec(L.sup, { kind: "TOOLBOX", jobId: J.id, source: "OFFICE", topicId: "x".repeat(25), points: "abc", crew: [], supervisorSignature: sig() })).status, 409, "a stale topic of the week");
      const vt2 = (await call("GET", L.sup, "/documents")).body?.jobs?.find?.((j) => j.id === J.id);
      t.ok(vt2?.toolboxDone === true && (await call("GET", L.sup, "")).body?.siteDocs?.toolboxDue === false, "the tile now says the toolbox talk is done this week");
      const rd = (await c.json(`/api/site-documents/records/${tb.body?.record?.id}`, "MANAGER")).body?.record;
      t.ok(rd?.toolbox?.source === "OFFICE" && rd.toolbox.officePoints?.length === 2 && rd.signatures?.length === 2, "the office's record: the topic, its points and the signatures");
      t.status(await c.get(`/site-documents/records/${pid}`, "COORDINATOR"), 200, "the printable record page loads");

      // ---- (5b) subcontractors added by name (Ilies, 3 Dec 2026: "Add by name" - SWMS, Pre-start, Toolbox talk) ----
      const subbie = { name: `RC Sparky Sam ${tag}`, company: "RC Volt Electrical", trade: "Electrician" };
      const attBefore = await db.siteAttendance.count();
      const bindBefore = await db.phoneBinding.count().catch(() => -1);
      const swV3 = (body) => call("POST", L.sup, "/documents/swms", { jobId: J.id, fileId: v3?.id, understood: true, signature: sig(), ...body });
      const nSub = await db.swmsSignature.count();
      for (const [name, body] of [
        ["a Lobos staff name (active Labour register)", { subcontractor: { name: W2.name, company: "Some Co" } }],
        ["the supervisor's own name", { subcontractor: { name: S.name, company: "Some Co" } }],
        ["a $ in the company", { subcontractor: { ...subbie, company: "Volt $500" } }],
        ["a zero-width character in the name", { subcontractor: { ...subbie, name: `RC Sp​arky ${tag}` } }],
        ["a bidi override in the trade", { subcontractor: { ...subbie, trade: "Elec‮trician" } }],
        ["no company", { subcontractor: { name: subbie.name, company: "" } }],
        ["a name over 80", { subcontractor: { ...subbie, name: "x".repeat(81) } }],
        ["a sign-in and a name together", { subcontractor: subbie, attendanceId: a1.id }],
        ["not ticked", { subcontractor: subbie, understood: false }],
      ]) t.status((await swV3(body)).status, 400, `SWMS add-by-name refused: ${name}`);
      const staffRefusal = await swV3({ subcontractor: { name: W2.name, company: "Some Co" } });
      t.ok(/is Lobos staff - sign them in on the QR first/.test(staffRefusal.body?.error ?? ""), "...a staff name says to sign them in on the QR first", staffRefusal.body?.error);
      t.ok((await db.swmsSignature.count()) === nSub, "nothing saved by any refused add-by-name");
      const sb1 = await swV3({ subcontractor: subbie });
      t.ok(sb1.status === 201 && /RC Sparky Sam/.test(sb1.body?.signed?.name ?? ""), "a subcontractor added by name signs the SWMS (v3)", `${sb1.status} ${sb1.body?.error ?? ""}`);
      const sbRow = await db.swmsSignature.findFirst({ where: { fileId: v3?.id, role: "SUBCONTRACTOR" }, select: { attendanceId: true, resourceId: true, personKey: true, company: true, trade: true } });
      t.ok(!!sbRow && sbRow.attendanceId === null && sbRow.resourceId === null && sbRow.personKey.startsWith("S:") && sbRow.company === subbie.company && sbRow.trade === "Electrician",
        "stored with no sign-in: role SUBCONTRACTOR, attendanceId / resourceId null, S: key, company and trade", JSON.stringify(sbRow));
      const again = await swV3({ subcontractor: { name: subbie.name.toUpperCase(), company: ` ${subbie.company.toLowerCase()} ` } });
      t.ok(again.status === 409 && /has already signed/.test(again.body?.error ?? ""), "the same person again (case / spaces differ) 409 \"has already signed\"", `${again.status} ${again.body?.error}`);
      t.status((await swV3({ attendanceId: aHire.id })).status, 201, "the hire worker signs v3 from the crew list");
      t.status((await swV3({ subcontractor: { name: aHire.workerName, company: "Advanced Labour Hire" } })).status, 409, "...then typing the hire worker's name + company is refused (W: key, already signed)");
      const vSub = (await call("GET", L.sup, "/documents")).body?.jobs?.find?.((j) => j.id === J.id);
      t.ok(vSub?.swms?.subbies?.some?.((n) => /RC Sparky Sam/.test(n) && /subcontractor/.test(n)), "the link lists the subcontractor as signed this version", JSON.stringify(vSub?.swms?.subbies));
      const reg3 = (await c.json(`/api/site-documents/swms/${v3?.id}`, "MANAGER")).body;
      const regSub = reg3?.signatures?.find?.((s) => s.subcontractor === true);
      t.ok(regSub?.name === subbie.name && regSub.company === subbie.company && regSub.trade === "Electrician", "the office SWMS register shows the subcontractor with company and trade", JSON.stringify(regSub));
      t.ok(!(reg3?.notSigned ?? []).some((x) => /RC Sparky Sam/.test(x.name)), "\"on site today and not signed\" never lists them (not on sign-ins)");
      const sheetSrc = (() => { try { return readFileSync(path.join(c.p.appDir, "src/app/site-documents/swms/[id]/page.tsx"), "utf8") + readFileSync(path.join(c.p.appDir, "src/app/site-documents/records/[id]/page.tsx"), "utf8"); } catch { return ""; } })();
      t.ok((sheetSrc.match(/SUBBIE_LABEL/g) ?? []).length >= 4, "the A4 sign-on sheet and the record page show the \"Subcontractor - not signed in\" label (source)");
      // A pre-start and a toolbox talk with a subcontractor in the crew list.
      const subP = { name: `RC Plumber Pat ${tag}`, company: "RC Pipe Co", trade: "" };
      const ps = await rec(L.sup, pre({ crew: [{ attendanceId: a1.id, understood: true, signature: sig() }, { subcontractor: subP, understood: true, signature: sig() }] }));
      t.ok(ps.status === 201 && ps.body?.record?.signed?.some?.((s) => /RC Plumber Pat/.test(s.name) && /subcontractor/.test(s.name)), "a pre-start with a crew member and a subcontractor added by name", `${ps.status} ${ps.body?.error ?? ""}`);
      t.status((await rec(L.sup, pre({ crew: [{ subcontractor: { name: W1.name, company: "X Co" }, understood: true, signature: sig() }] }))).status, 400, "a pre-start with a staff name typed in is refused");
      t.status((await rec(L.sup, pre({ crew: [{ subcontractor: subP, understood: true, signature: sig() }, { subcontractor: { name: subP.name.toLowerCase(), company: subP.company }, understood: true, signature: sig() }] }))).status, 400, "the same subcontractor twice in one send");
      t.status((await rec(L.sup, pre({ crew: [{ subcontractor: { ...subP, trade: "$45 an hour" }, understood: true, signature: sig() }] }))).status, 400, "a $ in the trade on a pre-start");
      const tbs = await rec(L.sup, { kind: "TOOLBOX", jobId: J.id, source: "OWN", title: "Working near live services", points: "Isolations confirmed", crew: [{ subcontractor: subbie, understood: true, signature: sig() }], supervisorSignature: sig() });
      t.ok(tbs.status === 201 && tbs.body?.record?.signed?.some?.((s) => /RC Sparky Sam/.test(s.name)), "a toolbox talk with a subcontractor added by name", `${tbs.status} ${tbs.body?.error ?? ""}`);
      // Late sign-ons by name on the earlier pre-start.
      const lateSub = await call("POST", L.sup, `/documents/records/${pid}/sign`, { subcontractor: subbie, understood: true, signature: sig() });
      t.ok(lateSub.status === 201 && lateSub.body?.record?.signed?.some?.((s) => s.late && /RC Sparky Sam/.test(s.name)), "a subcontractor signs on late (added by name, marked late)", `${lateSub.status} ${lateSub.body?.error ?? ""}`);
      t.status((await call("POST", L.sup, `/documents/records/${pid}/sign`, { subcontractor: subbie, understood: true, signature: sig() })).status, 409, "...once");
      t.status((await call("POST", L.sup, `/documents/records/${pid}/sign`, { subcontractor: { name: aHire.workerName, company: "Advanced Labour Hire" }, understood: true, signature: sig() })).status, 409, "the hire worker (already on it late) can't be typed in again");
      t.status((await call("POST", L.sup, `/documents/records/${pid}/sign`, { subcontractor: { name: W2.name, company: "X Co" }, understood: true, signature: sig() })).status, 400, "a late sign-on with a staff name typed in");
      const rdS = (await c.json(`/api/site-documents/records/${ps.body?.record?.id}`, "MANAGER")).body?.record;
      const rdSub = rdS?.signatures?.find?.((s) => s.subcontractor === true);
      t.ok(rdSub?.name === subP.name && rdSub.company === subP.company && rdSub.trade === null, "the office record shows the subcontractor (company, no trade)", JSON.stringify(rdSub));
      const lst = (await c.json(`/api/site-documents?projectId=${P.id}`, "MANAGER")).body?.records?.find?.((r) => r.id === ps.body?.record?.id);
      t.ok(lst?.subbies === 1 && lst.crew === 1, "the office list counts crew and subcontractors apart", JSON.stringify(lst));
      t.ok((await db.siteAttendance.count()) === attBefore, "no SiteAttendance row was made by any add-by-name sign-on");
      t.ok((await db.phoneBinding.count().catch(() => -1)) === bindBefore, "phone binding untouched");
      const subRows = await db.siteDocSignature.count({ where: { role: "SUBCONTRACTOR", siteLinkId: L.sup.id } }) + await db.swmsSignature.count({ where: { role: "SUBCONTRACTOR", siteLinkId: L.sup.id } });
      t.ok(subRows === 4, "four people added by name on this link today (SWMS, pre-start, toolbox talk, late sign-on)", String(subRows));

      // ---- (5b) security fixes SS-001..SS-005 (Ilies 3 Dec 2026: "SS-001 to SS-005") ----
      const subH = { name: `RC Tiler Tim ${tag}`, company: "RC Tile Co", trade: "Tiler" };
      const hs = await call("POST", L.handover, "/documents/swms", { jobId: J.id, fileId: v3?.id, understood: true, signature: sig(), subcontractor: subH });
      t.ok(hs.status === 201, "SS-005: a hand-over link adds a subcontractor by name (its own job) - 201", `${hs.status} ${hs.body?.error ?? ""}`);
      const sigsBefore = (await db.swmsSignature.count()) + (await db.siteDocSignature.count());
      for (const [name, nm] of [
        ["a combining grapheme joiner", `RC Jo\u034Fe ${tag}`],
        ["a variation selector (VS16)", `RC Joe\uFE0F ${tag}`],
        ["a Hangul filler", `\u3164RC Joe ${tag}`],
        ["a Cyrillic look-alike letter", `RC J\u043Ee ${tag}`],
      ]) {
        t.status((await swV3({ subcontractor: { name: nm, company: "RC Volt Electrical" } })).status, 400, `SS-001: SWMS add-by-name refused: ${name} in the name`);
        t.status((await call("POST", L.sup, "/documents/subcontractor", { subcontractor: { name: nm, company: "RC Volt Electrical" } })).status, 400, `SS-001: the check route refuses ${name} too`);
      }
      t.status((await swV3({ subcontractor: { name: subbie.name, company: "RC V\u043Elt Electrical" } })).status, 400, "SS-001: a Cyrillic look-alike in the company");
      const refBefore = await db.subbieRefusal.count({ where: { siteLinkId: L.sup.id } });
      t.ok(refBefore === 4, "SS-004: the four staff-name refusals above were counted (the supervisor's own name and bad characters are not)", String(refBefore));
      const surnameFirst = W2.name.split(/\s+/).reverse().join(" "), runTogether = W2.name.replace(/\s+/g, "");
      t.status((await swV3({ subcontractor: { name: surnameFirst, company: "Some Co" } })).status, 400, `SS-002: staff typed "Surname First" (${surnameFirst})`);
      t.status((await swV3({ subcontractor: { name: runTogether, company: "Some Co" } })).status, 400, `SS-002: staff typed "FirstSurname" (${runTogether})`);
      const lob = await swV3({ subcontractor: { name: `RC Lobos Lou ${tag}`, company: "Lobos Contracting" } });
      t.ok(lob.status === 400 && /Lobos staff sign in on the QR/.test(lob.body?.error ?? ""), "SS-003: company \"Lobos Contracting\" 400 - sign them in on the QR", `${lob.status} ${lob.body?.error}`);
      // The check route: the same rules as Send, nothing signed.
      const ck = (link, body) => call("POST", link, "/documents/subcontractor", body);
      const ckOk = await ck(L.sup, { subcontractor: { name: `RC Glazier Gus ${tag}`, company: "RC Glass", trade: "" } });
      t.ok(ckOk.status === 200 && ckOk.body?.ok === true, "check on add: a new subcontractor's name is fine (200)", `${ckOk.status} ${ckOk.body?.error ?? ""}`);
      const ckStaff = await ck(L.sup, { subcontractor: { name: W1.name, company: "X Co" } });
      t.ok(ckStaff.status === 400 && /is Lobos staff/.test(ckStaff.body?.error ?? ""), "check on add: a staff name is refused before anyone signs", `${ckStaff.status} ${ckStaff.body?.error}`);
      t.status((await ck(L.sup, { subcontractor: subbie, recordId: pid })).status, 409, "check on add: already on that pre-start (late) - 409");
      t.status((await ck(L.sup, { subcontractor: subbie, jobId: J.id, fileId: v3?.id })).status, 409, "check on add: already signed the current SWMS - 409");
      t.status((await ck(L.sup2, { subcontractor: subbie, recordId: pid })).status, 403, "check on add: another supervisor's pre-start - 403");
      t.ok((await db.swmsSignature.count()) + (await db.siteDocSignature.count()) === sigsBefore + 0, "no signature saved by any refusal or by the check route");
      const refAfter = await db.subbieRefusal.count({ where: { siteLinkId: L.sup.id } });
      t.ok(refAfter === refBefore + 4, "SS-004: Surname First, FirstSurname, the Lobos company and the checked staff name were counted (4 more)", `${refBefore} -> ${refAfter}`);
      // DRIVER / OFFICE / POSTER links never reach add-by-name.
      for (const [name, link] of [["driver", L.driver], ["office", L.office], ["poster", L.poster]]) {
        t.status((await call("POST", link, "/documents/swms", { jobId: J.id, fileId: v3?.id, understood: true, signature: sig(), subcontractor: subH })).status, 404, `SS-005: a ${name} link - SWMS add-by-name 404`);
        t.status((await rec(link, pre({ crew: [{ subcontractor: subH, understood: true, signature: sig() }] }))).status, 404, `SS-005: a ${name} link - pre-start add-by-name 404`);
        t.status((await ck(link, { subcontractor: subH })).status, 404, `SS-005: a ${name} link - check route 404`);
      }
      // The 60 a day: seed 60 SUBCONTRACTOR rows on the second supervisor's link, then the 61st is 429 everywhere.
      await db.swmsSignature.createMany({ data: Array.from({ length: 60 }, (_, i) => ({
        fileId: `rcseedfile${tag}`, projectId: Q.id, version: 1, role: "SUBCONTRACTOR", personKey: `S:rc seed ${i}|rc seed co`, resourceId: null, attendanceId: null,
        name: `RC Seed ${i}`, company: "RC Seed Co", trade: null, understood: true, png: Buffer.from([0]), bytes: 1, sha256: `rcseed${tag}${i}`, jobId: J2.id, siteLinkId: L.sup2.id, linkKind: "SUPERVISOR", runBy: S2.name,
      })) });
      const cap1 = await ck(L.sup2, { subcontractor: { name: `RC Sixty One ${tag}`, company: "RC Late Co" } });
      t.ok(cap1.status === 429 && /60 people added by name today/.test(cap1.body?.error ?? ""), "SS-004: 60 added by name on a link - the 61st is 429 (check route)", `${cap1.status} ${cap1.body?.error}`);
      t.status((await rec(L.sup2, pre({ jobId: J2.id, crew: [{ subcontractor: { name: `RC Sixty One ${tag}`, company: "RC Late Co" }, understood: true, signature: sig() }] }))).status, 429, "SS-004: ...and on a pre-start");
      const refSup2 = await db.subbieRefusal.count({ where: { siteLinkId: L.sup2.id } });
      t.status((await ck(L.sup2, { subcontractor: { name: W1.name, company: "X Co" } })).status, 429, "SS-004: at the cap a staff name gets the cap answer...");
      t.ok((await db.subbieRefusal.count({ where: { siteLinkId: L.sup2.id } })) === refSup2, "...and no more refusal rows are written past the cap");

      // ---- (5c) "This talk is for" an earlier day + Lobos crew not signed in (Ilies, 15 Dec 2026: "we need to adjust the
      // system to have some freedom to sign today for that date without have to reallocate etc") ----
      const dayAdd = (d0, n) => { const d = new Date(`${d0}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
      const mondayOfDay = (d0) => { const d = new Date(`${d0}T00:00:00.000Z`); return dayAdd(d0, -((d.getUTCDay() + 6) % 7)); };
      const d5 = dayAdd(c.today, -5), d10 = dayAdd(c.today, -10);
      const W6 = await mk("RC Doc board only W6"), W7 = await mk("RC Doc signed in last week W7"), W8 = await mk("RC Doc other project W8");
      const W9 = await mk("RC Doc on the night job W9"), W10 = await mk("RC Doc stood down W10"), W11 = await mk("RC Doc yesterday W11");
      const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const shortD = (d0) => { const d = new Date(`${d0}T00:00:00.000Z`); return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MO[d.getUTCMonth()]}`; };
      // W6: on the board on an earlier job of this project (not signed in); W7: signed in on one 10 days ago; W8: on the other
      // project's earlier job only. None is signed in today.
      const Jold = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${d5}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const Jold10 = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${d10}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const Qold = await db.job.create({ data: { projectId: Q.id, title: Q.name, date: new Date(`${d5}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      await db.assignment.create({ data: { jobId: Jold.id, resourceId: W6.id, role: "Labourer" } });
      await db.assignment.create({ data: { jobId: Qold.id, resourceId: W8.id, role: "Labourer" } });
      await signIn(Jold10, { resourceId: W7.id, workerName: W7.name, date: d10, signInAt: new Date(Date.now() - 10 * 864e5) });
      // SFD-001: W6 also signed in on the project 5 days ago (so "On site <d5>: yes"); W9 signed in TODAY on the link's
      // other job on this project (a night shift) - never offered on J. SFD-006: W10 only on a stood-down job of it.
      await signIn(Jold, { resourceId: W6.id, workerName: W6.name, date: d5, signInAt: new Date(Date.now() - 5 * 864e5) });
      const JN = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${c.today}T00:00:00.000Z`), shift: "NIGHT", status: "ACTIVE", startTime: "6pm", endTime: "2am" } });
      await db.assignment.create({ data: { jobId: JN.id, resourceId: S.id, role: "Supervisor" } });
      await signIn(JN, { resourceId: W9.id, workerName: W9.name });
      const Jsd = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${d5}T00:00:00.000Z`), shift: "NIGHT", status: "STOOD_DOWN", startTime: "6pm", endTime: "2am" } });
      await db.assignment.create({ data: { jobId: Jsd.id, resourceId: W10.id, role: "Labourer" } });
      // SFD-002: yesterday's night shift for S on this project (on the link only until midday Sydney).
      const Jy = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${dayAdd(c.today, -1)}T00:00:00.000Z`), shift: "NIGHT", status: "ACTIVE", startTime: "6pm", endTime: "2am" } });
      await db.assignment.create({ data: { jobId: Jy.id, resourceId: S.id, role: "Supervisor" } });
      // SFD-007: W11 signed in on yesterday's job of the project - before midday that job is on the link, but it's not today.
      await db.siteAttendance.create({ data: { jobId: Jy.id, date: dayAdd(c.today, -1), signInAt: new Date(Date.now() - 864e5), signInMethod: "SUPERVISOR_QR", resourceId: W11.id, workerName: W11.name } });
      const attFD = await db.siteAttendance.count(), asgFD = await db.assignment.count();
      const vFD = (await call("GET", L.sup, "/documents")).body;
      const jFD = vFD?.jobs?.find?.((j) => j.id === J.id);
      const pcIds = (jFD?.projectCrew ?? []).map((p) => p.id);
      t.ok(pcIds.includes(W6.id) && pcIds.includes(W7.id), "the link lists Lobos crew on the project in the last 30 days who aren't signed in today (board and sign-ins)", JSON.stringify(jFD?.projectCrew));
      t.ok(!pcIds.includes(W8.id) && !pcIds.includes(W1.id) && !pcIds.includes(S.id), "...never another project's person, someone signed in today (on the crew list) or the supervisor");
      t.ok(vFD?.jobs?.some?.((j) => j.id === JN.id) && !pcIds.includes(W9.id), "SFD-001: someone signed in today on the link's other job on the project (the night shift) isn't offered on this job", JSON.stringify(jFD?.projectCrew));
      t.ok(!pcIds.includes(W10.id), "SFD-006: someone only on a stood-down job of the project isn't offered");
      t.ok(pcIds.includes(W11.id), `SFD-007: someone signed in on yesterday's job of the project is offered on today's job (${vFD?.jobs?.some?.((j) => j.id === Jy.id) ? "yesterday's job on the link - before midday" : "after midday"})`, JSON.stringify(jFD?.projectCrew));
      t.ok((jFD?.projectCrew ?? []).every((p) => JSON.stringify(Object.keys(p).sort()) === '["id","name"]'), "...names and ids only", JSON.stringify(jFD?.projectCrew?.[0]));
      t.ok(vFD?.today === c.today && vFD?.limits?.forDateDays === 30, "the link is told today (Sydney) and the 30-day limit", `${vFD?.today} ${vFD?.limits?.forDateDays}`);
      const nFD = await counts();
      t.status((await rec(L.sup, pre({ forDate: dayAdd(c.today, 1) }))).status, 400, "a pre-start for a future date is refused");
      t.status((await rec(L.sup, pre({ forDate: dayAdd(c.today, -31) }))).status, 400, "a pre-start for 31 days back is refused");
      t.status((await rec(L.sup, pre({ forDate: "2026-02-30" }))).status, 400, "a date that doesn't exist is refused");
      t.status((await rec(L.sup, pre({ crew: [{ resourceId: W8.id, understood: true, signature: sig() }] }))).status, 400, "a person from another project can't be picked");
      t.status((await rec(L.sup, pre({ crew: [{ resourceId: W1.id, understood: true, signature: sig() }] }))).status, 400, "someone signed in today is picked from today's crew, not as not-signed-in");
      t.status((await rec(L.sup, pre({ crew: [{ resourceId: S.id, understood: true, signature: sig() }] }))).status, 400, "the supervisor can't be picked as crew");
      t.status((await rec(L.sup, pre({ crew: [{ resourceId: W9.id, understood: true, signature: sig() }] }))).status, 400, "SFD-001: someone signed in today on the project's other job can't be picked as not signed in");
      t.status((await rec(L.sup, pre({ crew: [{ resourceId: W10.id, understood: true, signature: sig() }] }))).status, 400, "SFD-006: someone only on a stood-down job can't be picked");
      if (vFD?.jobs?.some?.((j) => j.id === Jy.id)) {
        const late = await rec(L.sup, pre({ jobId: Jy.id, forDate: c.today }));
        t.ok(late.status === 400 && /^Pick \w{3} \d{1,2} \w{3} \d{4} or an earlier day\.$/.test(late.body?.error ?? ""), "SFD-002: a forDate later than the job's day (yesterday's night shift, today picked) is refused", `${late.status} ${late.body?.error}`);
      } else {
        t.ok(true, "SFD-002: not testable live after midday Sydney (yesterday's night shift is off the link) - the unit test forDate.test.ts covers the refusal");
      }
      t.status((await call("POST", L.sup, "/documents/swms", { jobId: J.id, fileId: v3?.id, resourceId: W6.id, understood: true, signature: sig() })).status, 400, "a SWMS sign-on can't pick someone not signed in (SWMS unchanged)");
      t.status((await call("POST", L.sup, `/documents/records/${pid}/sign`, { attendanceId: aHire.id, understood: true, signature: sig(), forDate: d5 })).status, 400, "a late sign-on never carries a date");
      t.ok((await counts()) === nFD, "nothing saved by any refused send");
      const y11 = await rec(L.sup, pre({ crew: [{ resourceId: W11.id, understood: true, signature: sig() }] }));
      t.ok(y11.status === 201, "SFD-007: ...and accepted (201)", `${y11.status} ${y11.body?.error ?? ""}`);
      // An earlier date, with a crew member who isn't signed in - the phone also sends a made-up time, which is ignored.
      const t0 = Date.now();
      const sW6 = sig();
      const fd = await rec(L.sup, pre({ forDate: d5, crew: [{ attendanceId: a1.id, understood: true, signature: sig() }, { resourceId: W6.id, understood: true, signature: sW6, signedAt: `${d5}T07:00:00.000Z`, createdAt: `${d5}T07:00:00.000Z` }] }));
      const t1 = Date.now();
      t.ok(fd.status === 201 && fd.body?.record?.forDate === d5 && / for .+ - signed .+/.test(fd.body?.record?.forText ?? ""), "a pre-start for 5 days back (201) - \"Pre-start for <day> - signed <today>\"", `${fd.status} ${fd.body?.error ?? fd.body?.record?.forText}`);
      const fdRow = await db.siteDocRecord.findUnique({ where: { id: fd.body?.record?.id ?? "-" }, select: { jobId: true, day: true, week: true, forDate: true, createdAt: true } });
      t.ok(fdRow?.jobId === J.id && fdRow.day === c.today && fdRow.forDate === d5 && fdRow.week === mondayOfDay(d5), "stored on today's job, its day kept, forDate the earlier day, the week that day's week", JSON.stringify(fdRow));
      const fdSeq = (await db.siteDocRecord.findUnique({ where: { id: fd.body?.record?.id ?? "-" }, select: { seq: true } }))?.seq;
      t.ok(fd.body?.record?.label === "Pre-start" && fdSeq > 1, "SFD-005: the catch-up record is \"Pre-start\" (the first for that day) while its stored seq carries on", `${fd.body?.record?.label} seq ${fdSeq}`);
      const fdSigs = await db.siteDocSignature.findMany({ where: { recordId: fd.body?.record?.id ?? "-" }, select: { role: true, resourceId: true, attendanceId: true, personKey: true, notSignedIn: true, createdAt: true } });
      const w6Sig = fdSigs.find((s) => s.resourceId === W6.id);
      t.ok(!!w6Sig && w6Sig.role === "CREW" && w6Sig.attendanceId === null && w6Sig.personKey === `R:${W6.id}` && w6Sig.notSignedIn === true, "the project crew member not signed in signs: CREW, R: key, no sign-in, notSignedIn stored", JSON.stringify(w6Sig));
      t.ok(fdSigs.filter((s) => s.notSignedIn === true).length === 1, "...only that line is marked not signed in");
      t.ok(fdSigs.length === 3 && fdSigs.every((s) => s.createdAt.getTime() >= t0 - 5_000 && s.createdAt.getTime() <= t1 + 5_000), "every signature keeps its real time (now), never the earlier day or a time from the phone", JSON.stringify(fdSigs.map((s) => s.createdAt)));
      t.ok(fd.body?.record?.signedPeople?.includes?.(W6.id) && fd.body.record.signed.some((s) => s.notSignedIn && s.note === "Not signed in on site when they signed"), "the link shows them on it, marked \"Not signed in on site when they signed\"", JSON.stringify(fd.body?.record?.signed));
      t.status((await call("POST", L.sup, `/documents/records/${fd.body?.record?.id}/sign`, { resourceId: W6.id, understood: true, signature: sig() })).status, 409, "the same person can't sign twice");
      // A late sign-on by someone on the project 10 days ago (sign-in), not signed in today.
      const fdLate = await call("POST", L.sup, `/documents/records/${fd.body?.record?.id}/sign`, { resourceId: W7.id, understood: true, signature: sig() });
      t.ok(fdLate.status === 201 && fdLate.body?.record?.signedPeople?.includes?.(W7.id), "a late sign-on by project crew not signed in (201)", `${fdLate.status} ${fdLate.body?.error ?? ""}`);
      const w7Sig = await db.siteDocSignature.findFirst({ where: { recordId: fd.body?.record?.id ?? "-", resourceId: W7.id }, select: { late: true, notSignedIn: true, attendanceId: true } });
      t.ok(w7Sig?.late === true && w7Sig.notSignedIn === true && w7Sig.attendanceId === null, "...marked late and not signed in", JSON.stringify(w7Sig));
      t.status((await call("POST", L.sup, `/documents/records/${pid}/sign`, { resourceId: W8.id, understood: true, signature: sig() })).status, 400, "a late sign-on by another project's person is refused");
      t.status((await call("POST", L.sup2, `/documents/records/${fd.body?.record?.id}/sign`, { attendanceId: aOther.id, understood: true, signature: sig() })).status, 403, "a record for an earlier day takes late sign-ons on its own job only");
      // Toolbox talks: today's week is still due after a talk for last week; the topic of the week is this week's only.
      const wkTbx = mondayOfDay(c.today);
      const lastWeekDay = dayAdd(wkTbx, -3);
      t.status((await rec(L.sup, { kind: "TOOLBOX", jobId: J.id, forDate: lastWeekDay, source: "OFFICE", topicId: vt?.topic?.id, points: "Went through it", crew: [], supervisorSignature: sig() })).status, 400, "a talk for last week can't use this week's topic of the week");
      const tbOld = await rec(L.sup, { kind: "TOOLBOX", jobId: J.id, forDate: lastWeekDay, source: "OWN", title: "Ladders", points: "Three points of contact", crew: [{ resourceId: W6.id, understood: true, signature: sig() }], supervisorSignature: sig() });
      t.ok(tbOld.status === 201 && tbOld.body?.record?.forDate === lastWeekDay, "a toolbox talk for last week with crew not signed in (201)", `${tbOld.status} ${tbOld.body?.error ?? ""}`);
      t.ok((await db.siteDocRecord.findUnique({ where: { id: tbOld.body?.record?.id ?? "-" }, select: { week: true } }))?.week === mondayOfDay(lastWeekDay), "...it counts for last week, not this week");
      const vFD2 = (await call("GET", L.sup, "/documents")).body?.jobs?.find?.((j) => j.id === J.id);
      t.ok(!vFD2?.prestarts?.some?.((r) => r.id === fd.body?.record?.id) && vFD2?.earlier?.some?.((r) => r.id === fd.body?.record?.id) && vFD2?.earlier?.some?.((r) => r.id === tbOld.body?.record?.id),
        "the link lists them under \"Sent for an earlier day\", not as today's pre-start", JSON.stringify(vFD2?.earlier?.map?.((r) => r.forText)));
      t.ok(!vFD2?.toolboxes?.some?.((r) => r.id === tbOld.body?.record?.id), "a talk for last week isn't this week's toolbox talk");
      // The office: the list, the record and the printable page.
      const lstFD = (await c.json(`/api/site-documents?projectId=${P.id}`, "MANAGER")).body?.records?.find?.((r) => r.id === fd.body?.record?.id);
      t.ok(lstFD?.forDate === d5 && /^Pre-start for \w{3} \d{1,2} \w{3} \d{4} - signed \w{3} \d{1,2} \w{3} \d{4}$/.test(lstFD.forText ?? "") && lstFD.notSignedIn === 2, "the office list: \"Pre-start for <day> - signed <day>\" and 2 not signed in", JSON.stringify(lstFD));
      t.ok(lstFD?.onSite?.day === shortD(d5) && lstFD.onSite.yes === 1 && lstFD.onSite.of === 4, "SFD-001: the office list - \"On site <day>: 1 of 4\" (W6 signed in on the project that day; W1, W7 and the supervisor not)", JSON.stringify(lstFD?.onSite));
      const rdFD = (await c.json(`/api/site-documents/records/${fd.body?.record?.id}`, "COORDINATOR")).body?.record;
      t.ok(rdFD?.forDate === d5 && rdFD.forText === lstFD?.forText && rdFD.signatures?.filter?.((s) => s.notSignedIn).length === 2, "the office record: the earlier day and the not-signed-in marks", JSON.stringify(rdFD?.signatures?.map?.((s) => [s.name, s.notSignedIn])));
      const byName = (n) => rdFD?.signatures?.find?.((s) => s.name.startsWith(n));
      t.ok(byName("RC Doc board only W6")?.note === "Not signed in on site when they signed" && byName("RC Doc signed in last week W7")?.note === "Not signed in on site when they signed", "SFD-001: not-signed-in lines read \"Not signed in on site when they signed\"", JSON.stringify(rdFD?.signatures?.map?.((s) => [s.name, s.note])));
      t.ok(byName("RC Doc crew W1")?.note === `Signed in on site ${shortD(c.today)}`, "SFD-001: a line from today's sign-ins reads \"Signed in on site <the day they signed>\"", byName("RC Doc crew W1")?.note);
      t.ok(byName("RC Doc board only W6")?.onSite === `On site ${shortD(d5)}: yes` && byName("RC Doc crew W1")?.onSite === `On site ${shortD(d5)}: no record` && byName("RC Doc signed in last week W7")?.onSite === `On site ${shortD(d5)}: no record`,
        "SFD-001: each Labour-register signer \"On site <day>: yes / no record\" from the sign-ins on the project that day", JSON.stringify(rdFD?.signatures?.map?.((s) => [s.name, s.onSite])));
      t.ok(rdFD?.signatures?.every?.((s) => !s.sameAs) && !("sha256" in (rdFD?.signatures?.[0] ?? {})) && !("personKey" in (rdFD?.signatures?.[0] ?? {})), "no reused signature on it yet; no hash or key in the reply");
      // SFD-003 (b): the same person, the very same signature bytes, on another record - accepted (201), flagged to the office.
      const fd2 = await rec(L.sup, pre({ forDate: d10, crew: [{ resourceId: W6.id, understood: true, signature: sW6 }] }));
      t.ok(fd2.status === 201 && fd2.body?.record?.label === "Pre-start", "SFD-003: the same signature on another record is never refused (201); SFD-005: it's \"Pre-start\" for its own day", `${fd2.status} ${fd2.body?.error ?? fd2.body?.record?.label}`);
      const rd2 = (await c.json(`/api/site-documents/records/${fd2.body?.record?.id}`, "MANAGER")).body?.record;
      const w6on2 = rd2?.signatures?.find?.((s) => s.name.startsWith("RC Doc board only W6"));
      t.ok(new RegExp(`^Same signature as Pre-start, ${WD.join("|").replace(/^/, "(?:").replace(/$/, ")")} \\d{1,2} \\w{3} \\d{4} / RC Doc job `).test(w6on2?.sameAs ?? "") && rd2.signatures.filter((s) => s.sameAs).length === 1, "SFD-003: the office record shows \"Same signature as <record>, <day> / <project>\" on that line only", JSON.stringify(rd2?.signatures?.map?.((s) => [s.name, s.sameAs])));
      const rdFDb = (await c.json(`/api/site-documents/records/${fd.body?.record?.id}`, "MANAGER")).body?.record;
      t.ok(/^Same signature as Pre-start, /.test(rdFDb?.signatures?.find?.((s) => s.name.startsWith("RC Doc board only W6"))?.sameAs ?? ""), "...and the first record shows it too");
      // SFD-005: today's pre-starts on the link keep their own numbering (Pre-start, Pre-start 2 ...) whatever was caught up.
      const vFD3 = (await call("GET", L.sup, "/documents")).body?.jobs?.find?.((j) => j.id === J.id);
      t.ok((vFD3?.prestarts ?? []).length > 0 && vFD3.prestarts.every((r, i) => r.label === (i === 0 ? "Pre-start" : `Pre-start ${i + 1}`)), "SFD-005: today's pre-starts are numbered among today's only", JSON.stringify(vFD3?.prestarts?.map?.((r) => r.label)));
      t.status(await c.get(`/site-documents/records/${fd.body?.record?.id}`, "MANAGER"), 200, "the printable record page loads");
      t.ok((await db.siteAttendance.count()) === attFD && (await db.assignment.count()) === asgFD, "no sign-in and no board allocation made by any of it");
      // Off the link again for the checks after this one (test rows only).
      await db.job.updateMany({ where: { id: { in: [JN.id, Jy.id] } }, data: { status: "CANCELLED", cancelledAt: new Date() } });

      // ---- (5d) catch-up talk on a recent project, signed on your own link (Ilies, 15 Dec 2026) ----
      const PC = await db.project.create({ data: { name: `RC Doc catch-up ${tag}`, status: "ACTIVE" } });
      const PX = await db.project.create({ data: { name: `RC Doc never there ${tag}`, status: "ACTIVE" } });
      made.projects.push(PC.id, PX.id);
      const Jpc = await db.job.create({ data: { projectId: PC.id, title: PC.name, date: new Date(`${d5}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const Jpc10 = await db.job.create({ data: { projectId: PC.id, title: PC.name, date: new Date(`${d10}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const Jpx = await db.job.create({ data: { projectId: PX.id, title: PX.name, date: new Date(`${d5}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      await db.assignment.create({ data: { jobId: Jpc.id, resourceId: S.id, role: "Supervisor" } });
      await db.assignment.create({ data: { jobId: Jpc10.id, resourceId: S.id, role: "Supervisor" } });
      await db.assignment.create({ data: { jobId: Jpc10.id, resourceId: S2.id, role: "Supervisor" } });
      await db.assignment.create({ data: { jobId: Jpx.id, resourceId: W1.id, role: "Labourer" } });
      const attCU = await db.siteAttendance.count(), asgCU = await db.assignment.count();
      const vCU = (await call("GET", L.sup, "/documents")).body;
      const cuJob = vCU?.catchUp?.find?.((j) => j.catchUpProjectId === PC.id);
      t.ok(cuJob?.id === Jpc.id && cuJob.catchUp === true && !vCU.catchUp.some((j) => j.catchUpProjectId === P.id || j.catchUpProjectId === PX.id), "catch-up: the link lists the recent project (its latest job), never today's project or one they weren't on", JSON.stringify(vCU?.catchUp?.map?.((j) => [j.catchUpProjectId, j.id])));
      const cu = (link, x = {}) => rec(link, { kind: "TOOLBOX", jobId: J.id, catchUpProjectId: PC.id, forDate: d5, source: "OWN", title: "Incident debrief", points: "What happened and what changes", crew: [], supervisorSignature: sig(), ...x });
      const nCU = await counts();
      t.status((await cu(L.sup, { forDate: undefined })).status, 400, "catch-up: the day it was for is required");
      t.status((await cu(L.sup, { forDate: dayAdd(d5, 1) })).status, 400, "catch-up: a day after their latest job there is refused (SFD-002)");
      t.status((await cu(L.sup, { crew: [{ attendanceId: a1.id, understood: true, signature: sig() }] })).status, 400, "catch-up: crew from today's sign-ins can't be picked - the project list only");
      t.status((await cu(L.sup, { catchUpProjectId: PX.id })).status, 403, "catch-up: a project they weren't on in the last 30 days is refused");
      t.status((await cu(L.handover)).status, 403, "catch-up: never on a hand-over link");
      t.ok((await counts()) === nCU, "catch-up: nothing saved by a refused one");
      const cuOk = await cu(L.sup);
      t.ok(cuOk.status === 201 && cuOk.body?.record?.forDate === d5, "catch-up: a toolbox talk for the recent project with no crew (201)", `${cuOk.status} ${cuOk.body?.error ?? ""}`);
      const cuRow = await db.siteDocRecord.findUnique({ where: { id: cuOk.body?.record?.id ?? "-" }, select: { jobId: true, projectId: true, day: true, forDate: true } });
      t.ok(cuRow?.jobId === Jpc.id && cuRow.projectId === PC.id && cuRow.day === d5 && cuRow.forDate === d5, "catch-up: on their latest job of the project, forDate kept even on that job's own day", JSON.stringify(cuRow));
      // B: the other supervisor (on the project 10 days ago, elsewhere today) signs it on their own link.
      const vS2 = (await call("GET", L.sup2, "/documents")).body;
      const wt = vS2?.waiting?.find?.((w) => w.id === cuOk.body?.record?.id);
      t.ok(!!wt && wt.title === "Incident debrief" && / for .+ - signed .+/.test(wt.forText ?? ""), "own link: the talk is waiting for the other supervisor, with what was said", JSON.stringify(wt));
      t.ok(!vS2?.waiting?.some?.((w) => w.id === fd.body?.record?.id), "own link: a talk on a project they weren't on isn't offered");
      const nSelf = await db.siteDocSignature.count();
      const self = (link, id, x = {}) => call("POST", link, `/documents/records/${id}/self`, { understood: true, signature: sig(), ...x });
      t.status((await self(L.sup2, cuOk.body?.record?.id, { resourceId: W1.id })).status, 400, "own link: signing as someone else is refused (resourceId)");
      t.status((await self(L.sup2, cuOk.body?.record?.id, { attendanceId: a1.id })).status, 400, "own link: ...(attendanceId)");
      t.status((await self(L.sup2, cuOk.body?.record?.id, { subcontractor: { name: "Sam Sparky", company: "Volt" } })).status, 400, "own link: ...(a name)");
      t.status((await self(L.sup2, fd.body?.record?.id)).status, 404, "own link: a talk on a project they weren't on is refused");
      t.status((await self(L.handover, cuOk.body?.record?.id)).status, 403, "own link: never on a hand-over link");
      t.status((await self(L.sup2, cuOk.body?.record?.id, { understood: false })).status, 400, "own link: \"I understand\" required");
      t.ok((await db.siteDocSignature.count()) === nSelf, "own link: nothing saved by a refused one");
      const sOk = await self(L.sup2, cuOk.body?.record?.id);
      t.ok(sOk.status === 201, "own link: the other supervisor signs it on their own phone (201)", `${sOk.status} ${sOk.body?.error ?? ""}`);
      const s2Sig = await db.siteDocSignature.findFirst({ where: { recordId: cuOk.body?.record?.id ?? "-", resourceId: S2.id }, select: { role: true, personKey: true, attendanceId: true, viaLinkId: true, siteLinkId: true, createdAt: true } });
      t.ok(s2Sig?.role === "CREW" && s2Sig.personKey === `R:${S2.id}` && s2Sig.attendanceId === null && s2Sig.viaLinkId === L.sup2.id && Date.now() - s2Sig.createdAt.getTime() < 120_000, "own link: CREW, R:<them>, no sign-in, viaLinkId = their link, the real time", JSON.stringify(s2Sig));
      t.status((await self(L.sup2, cuOk.body?.record?.id)).status, 409, "own link: signing twice is 409");
      t.ok(!(await call("GET", L.sup2, "/documents")).body?.waiting?.some?.((w) => w.id === cuOk.body?.record?.id), "own link: no longer waiting once signed");
      // A record with no forDate on that project is never offered.
      const noFor = await db.siteDocRecord.create({ data: { kind: "TOOLBOX", seq: 99, jobId: Jpc10.id, projectId: PC.id, day: d10, week: mondayOfDay(d10), projectName: PC.name, content: JSON.stringify({ source: "OWN", title: "Old", officePoints: [], points: "x", sitePoints: null }), supervisorName: "RC", siteLinkId: L.sup.id, linkKind: "SUPERVISOR" } });
      t.ok(!(await call("GET", L.sup2, "/documents")).body?.waiting?.some?.((w) => w.id === noFor.id), "own link: a record without a day it's for isn't offered");
      t.status((await self(L.sup2, noFor.id)).status, 404, "own link: ...and can't be signed that way");
      const rdCU = (await c.json(`/api/site-documents/records/${cuOk.body?.record?.id}`, "MANAGER")).body?.record;
      const s2Line = rdCU?.signatures?.find?.((x) => x.name.startsWith("RC Doc super S2"));
      t.ok(s2Line?.note === "Signed on their own phone (own link)" && s2Line.onSite === `On site ${shortD(d5)}: no record`, "the office record: \"Signed on their own phone (own link)\" and the On site line", JSON.stringify(s2Line));
      t.ok((await db.siteAttendance.count()) === attCU && (await db.assignment.count()) === asgCU, "catch-up / own link: no sign-in and no board allocation made");

      // ---- (6) incidents ----
      const inc = (link, x = {}) => call("POST", link, "/documents/incident", {
        jobId: J.id, type: "NEAR_MISS", treatment: "NONE", bodyPart: "Not applicable", occurredAt: (() => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(Date.now() - 600_000)).map((q) => [q.type, q.value])); return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`; })(),
        location: "Level 3 east stairs", people: [a1.id], others: "", whatHappened: `RC secret words ${tag}: ply sheet slid off the stack`, immediateAction: "Taped off, re-strapped", witnesses: "",
        s36: ["NONE"], s37: ["NONE"], promptShown: false, safeworkCalled: null, photoIds: [], signature: sig(), ...x,
      });
      const nI = await db.incidentReport.count();
      // Classed by the law (9 Dec 2026): the legal questions answered; a dangerous incident says which; a NOTIFIABLE one
      // needs the box shown and the answer.
      { const old = await inc(L.sup, { s36: undefined, s37: undefined }); t.ok(old.status === 400 && old.body?.error === "This form was updated - reload the page and fill it in again.", "IL-004: a page from before the legal questions is told to reload", String(old.status)); }
      t.status((await inc(L.sup, { s36: undefined })).status, 400, "the s36 question not answered");
      t.status((await inc(L.sup, { s37: ["NONE", "ELECTRIC_SHOCK"] })).status, 400, "\"None of these\" with another tick");
      t.status((await inc(L.sup, { type: "DANGEROUS" })).status, 400, "a dangerous incident that doesn't say which");
      t.status((await inc(L.sup, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], shockSource: "UNKNOWN" })).status, 400, "an electric shock without the SafeWork box shown");
      const noSrc = await inc(L.sup, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], promptShown: true, safeworkCalled: "TOLD" });
      t.ok(noSrc.status === 400 && /power source/.test(noSrc.body?.error ?? ""), "an electric shock without its power source", JSON.stringify(noSrc.body ?? null));
      t.status((await inc(L.sup, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], shockSource: "BATTERY", promptShown: true, safeworkCalled: "TOLD" })).status, 400, "...or with one that isn't on the list");
      t.status((await inc(L.sup, { type: "INJURY", treatment: "ADMITTED", bodyPart: "Hand", promptShown: true })).status, 400, "admitted to hospital without the SafeWork answer");
      t.status((await inc(L.sup, { people: [aOther.id] })).status, 400, "a person not signed in on this job");
      t.status((await inc(L.sup, { whatHappened: "Broke the client's door, about $2,000" })).status, 400, "a $ amount");
      t.status((await inc(L.sup, { jobId: J2.id })).status, 403, "another supervisor's job");
      t.ok((await db.incidentReport.count()) === nI, "nothing saved by any refused report");
      // A photo through the (fake) bucket: readable on the link only until the report is sent.
      const op = (name, body) => call("POST", L.sup, `/documents/media/${name}`, body);
      const bytes = JPEG;
      const st = await op("start", { area: "INCIDENT", jobId: J.id, kind: "PHOTO", mime: "image/jpeg", size: bytes.length });
      let photoId = null;
      if (st.status === 201) {
        await fetch(st.body.put.url, { method: "PUT", headers: { "Content-Type": st.body.put.contentType }, body: bytes });
        const done = await op("complete", { mediaId: st.body.mediaId });
        photoId = done.status === 200 ? st.body.mediaId : null;
        t.ok(!!photoId, "an incident photo uploads (fake bucket, READY)", `${done.status}`);
        t.status((await op("start", { jobId: J.id, kind: "VIDEO", mime: "video/mp4", size: 1000, durationSec: 5 })).status, 400, "a video is refused (photos only)");
        t.status((await op("start", { jobId: J2.id, kind: "PHOTO", mime: "image/jpeg", size: 1000 })).status, 403, "a photo for another supervisor's job");
        t.status((await call("GET", L.sup, `/documents/media/${photoId}`)).status, 302, "the link previews its photo before sending");
      } else t.note(`incident photos couldn't start (${st.status}) - the media bucket isn't set up on this run`);
      const i1 = await inc(L.sup, { photoIds: photoId ? [photoId] : [] });
      t.status(i1.status, 201, "the supervisor sends a near miss");
      const keys = Object.keys(i1.body?.incident ?? {}).sort().join();
      t.ok(keys === "day,number,sentAt,type" && /^INC-\d{4,}$/.test(i1.body.incident.number), "the link gets back number, date and type ONLY", keys);
      const num1 = i1.body?.incident?.number;
      const row1 = await db.incidentReport.findFirst({ where: { number: Number((num1 ?? "INC-0").slice(4)) } });
      const iid = row1?.id ?? "-";
      t.ok(!!row1 && row1.siteLinkId === L.sup.id && row1.people.includes(W1.name) && row1.notifiable === false && row1.lawClass === "NOT_NOTIFIABLE" && row1.form === "LAW_2026_12", "saved with the crew member picked, NOT_NOTIFIABLE, law form");
      if (photoId) {
        t.status((await call("GET", L.sup, `/documents/media/${photoId}`)).status, 404, "after Send the link can't read the photo back");
        t.status((await call("GET", L.sup, `/media/${photoId}`)).status, 404, "...nor through the daily log's media route");
        const po = await c.get(`/api/directors/incidents/${iid}/photo/${photoId}`, "OWNER");
        t.ok(po.status === 302 && /no-store/.test(po.headers.get("cache-control") ?? ""), "the owner opens the photo (a no-store redirect)", `${po.status}`);
        t.status(await c.get(`/api/directors/incidents/${iid}/photo/${photoId}`, "MANAGER"), 403, "a Manager can't");
      }
      const i2 = await inc(L.handover, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], shockSource: "MAINS", promptShown: true, safeworkCalled: "NOT_TOLD", whatHappened: `RC shock words ${tag}: tingle from a lead` });
      t.status(i2.status, 201, "an electric shock with the SafeWork box shown and answered (hand-over link)");
      const row2 = await db.incidentReport.findFirst({ where: { number: Number((i2.body?.incident?.number ?? "INC-0").slice(4)) } });
      t.ok(row2?.notifiable === true && row2.promptShown === true && row2.safeworkCalled === "NOT_TOLD" && row2.linkKind === "HANDOVER", "the prompt and the answer (Management told? Not yet) are recorded");
      t.status((await inc(L.handover, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], shockSource: "MAINS", promptShown: true, safeworkCalled: "NOT_NEEDED" })).status, 400, "...the old SafeWork answers aren't taken on a new report");
      t.ok(row2?.lawClass === "NOTIFIABLE" && row2.lawReasons === JSON.stringify(["DANGEROUS_INCIDENT"]) && row2.s37Items === JSON.stringify(["ELECTRIC_SHOCK"]) && row2.s36Items === "[]", "NOTIFIABLE - dangerous incident (electric shock), stored with its answers");
      t.ok(row2?.shockSource === "MAINS", "...with its power source (mains)");
      const iid2 = row2?.id ?? "-";
      // LOCK-SCREEN WORDING: a death is NOTIFIABLE; its push says "Serious incident" (checked in the alert child below).
      const i7 = await inc(L.handover, { type: "INJURY", treatment: "ADMITTED", bodyPart: "Several parts", s36: ["DEATH"], promptShown: true, safeworkCalled: "TOLD" });
      const iid7 = (await db.incidentReport.findFirst({ where: { number: Number((i7.body?.incident?.number ?? "INC-0").slice(4)) } }))?.id ?? "-";
      t.status(i7.status, 201, "a death is sent (made-up)");
      // A battery (low voltage) shock doesn't count on its own: not notifiable, no red box - and the office marker shows.
      const i6 = await inc(L.handover, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], shockSource: "LOW_VOLTAGE", promptShown: true, safeworkCalled: "TOLD" });
      const row6 = await db.incidentReport.findFirst({ where: { number: Number((i6.body?.incident?.number ?? "INC-0").slice(4)) } });
      t.ok(i6.status === 201 && row6?.lawClass === "NOT_NOTIFIABLE" && row6.promptShown === false && row6.safeworkCalled === null && row6.shockSource === "LOW_VOLTAGE" && row6.s37Items === JSON.stringify(["ELECTRIC_SHOCK"]),
        "a battery / low-voltage shock: kept as ticked, NOT_NOTIFIABLE, no box", JSON.stringify({ s: i6.status, c: row6?.lawClass }));
      const d6 = (await c.json(`/api/directors/incidents/${row6?.id}`, "OWNER")).body?.incident;
      t.ok(d6?.kind === "MINOR" && d6.possiblyNotifiable === true && d6.shockSourceLabel === "Battery or low voltage (cordless tool, 12-50 V)" && d6.classWords === "", "...the office sees its power source and Possibly notifiable - check", JSON.stringify({ k: d6?.kind, p: d6?.possiblyNotifiable }));
      t.status(await c.post(`/api/directors/incidents/${row6?.id}/class`, "OWNER", { s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], reason: "RC it was the lead after all", basedOn: null }), 400, "...a reclassification asks the power source too");
      // IL-012: "checked - not notifiable" works on a battery / static shock's marker too, and clears it.
      const i8 = await inc(L.handover, { type: "DANGEROUS", s37: ["ELECTRIC_SHOCK"], shockSource: "LOW_VOLTAGE" });
      const id8 = (await db.incidentReport.findFirst({ where: { number: Number((i8.body?.incident?.number ?? "INC-0").slice(4)) } }))?.id ?? "-";
      t.ok(i8.status === 201 && (await c.json(`/api/directors/incidents/${id8}`, "OWNER")).body?.incident?.possiblyNotifiable === true, "IL-012: a second battery shock shows the marker");
      t.status(await c.post(`/api/directors/incidents/${id8}/class`, "COORDINATOR", { kind: "CHECKED", reason: "RC cordless drill, 18 V - checked", basedOn: null }), 201, "...\"checked - not notifiable\" is taken (201)");
      const d8 = (await c.json(`/api/directors/incidents/${id8}`, "OWNER")).body?.incident;
      t.ok(d8?.possiblyNotifiable === false && d8.kind === "MINOR", "...and the marker clears, the class stays", JSON.stringify({ p: d8?.possiblyNotifiable, k: d8?.kind }));
      t.status(await c.post(`/api/directors/incidents/${row6?.id}/class`, "OWNER", { s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], shockSource: "MAINS", reason: "RC it was the lead after all", basedOn: null }), 201, "...reclassified as a mains shock");
      const d6b = (await c.json(`/api/directors/incidents/${row6?.id}`, "OWNER")).body?.incident;
      t.ok(d6b?.kind === "NOTIFIABLE" && d6b.classWords === "dangerous incident (electric shock)" && d6b.shockSource === "MAINS", "...then it's notifiable (electric shock)", JSON.stringify({ k: d6b?.kind }));
      // A lost-time injury is NOT notifiable by the law: no box, no answer kept even when the phone sends one.
      const i3 = await inc(L.handover, { type: "INJURY", treatment: "LOST_TIME", bodyPart: "Knee", promptShown: true, safeworkCalled: "YES", people: [], others: "RC Hurt Person (RC Co)\nRC Fine Person (RC Co)", injured: ["O:0"] });
      t.status(i3.status, 201, "a lost-time injury is sent");
      const row3 = await db.incidentReport.findFirst({ where: { number: Number((i3.body?.incident?.number ?? "INC-0").slice(4)) } });
      t.ok(row3?.lawClass === "NOT_NOTIFIABLE" && row3.notifiable === false && row3.promptShown === false && row3.safeworkCalled === null, "...NOT_NOTIFIABLE - no SafeWork answer kept");
      const iid3 = row3?.id ?? "-";
      t.ok(row3?.injuredKeys === JSON.stringify(["O0"]), "IL-005: the Injured? tick is stored against the typed person", String(row3?.injuredKeys));
      t.status((await inc(L.handover, { people: [], others: "RC One", injured: ["O:3"] })).status, 400, "IL-005: an Injured? tick for someone not on the report");
      const zw = await inc(L.handover, { people: [], others: "RC One\n\u200B\u200B", injured: ["O:1"] });
      t.ok(zw.status === 400 && zw.body?.error === "Others involved has a hidden character in it - type the names again.", "IL-011: an Others line of only zero-width characters is refused (400, plain words)", `${zw.status} ${JSON.stringify(zw.body ?? null)}`);
      // A report from the old form (before 9 Dec 2026), made here as the old code saved it: shown exactly as stored.
      const oldNo = ((await db.incidentReport.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1;
      const oldRow = await db.incidentReport.create({ data: {
        number: oldNo, jobId: J.id, projectId: P.id, day: c.today, projectName: P.name, jobNo: null, type: "INJURY", treatment: "MEDICAL", bodyPart: "Hand",
        occurredAt: new Date(Date.now() - 3_600_000), location: "RC old form", people: JSON.stringify([{ name: `RC Old ${tag}`, company: null, staff: true }]), others: null,
        whatHappened: "RC old form report - made-up", immediateAction: "First aid", witnesses: null, serious: false, notifiable: true, promptShown: true, safeworkCalled: "NOT_NEEDED",
        supervisorName: S.name, resourceId: S.id, siteLinkId: L.sup.id, linkKind: "SUPERVISOR",
      } });
      const oldD = (await c.json(`/api/directors/incidents/${oldRow.id}`, "OWNER")).body?.incident;
      t.ok(oldD?.kind === "OLD_FORM" && oldD.treatmentLabel === "Medical treatment" && oldD.notifiable === false && oldD.s36.length === 0 && oldD.lawSections === "" && oldD.regulator === null && oldD.regulatorOpen === false,
        "IL-002: an old-form report shows its old labels, is not classed under the law - no regulator record", JSON.stringify({ k: oldD?.kind, t: oldD?.treatmentLabel, n: oldD?.notifiable }));
      t.ok(oldD?.safework === "SafeWork called (asked on the earlier form): Not needed" && oldD.recordKept === "Old form - not classed under the law - record kept", "IL-010(a): ...its stored SafeWork answer is still shown, record kept", JSON.stringify({ s: oldD?.safework, r: oldD?.recordKept }));
      // IL-010(a): an old-form report with a stored YES shows its answer.
      const oldYes = await db.incidentReport.create({ data: {
        number: oldNo + 1, jobId: J.id, projectId: P.id, day: c.today, projectName: P.name, jobNo: null, type: "INJURY", treatment: "LOST_TIME", bodyPart: "Knee",
        occurredAt: new Date(Date.now() - 3_600_000), location: "RC old form 2", people: JSON.stringify([{ name: `RC Old2 ${tag}`, company: null, staff: true }]), others: null,
        whatHappened: "RC old form report two - made-up", immediateAction: "First aid", witnesses: null, serious: false, notifiable: true, promptShown: true, safeworkCalled: "YES",
        supervisorName: S.name, resourceId: S.id, siteLinkId: L.handover.id, linkKind: "HANDOVER",
      } });
      const oyD = (await c.json(`/api/directors/incidents/${oldYes.id}`, "COORDINATOR")).body?.incident;
      const oyRow = ((await c.json("/api/directors/incidents", "OWNER")).body?.rows ?? []).find((x) => x.id === oldYes.id);
      t.ok(oyD?.safework === "SafeWork called (asked on the earlier form): Yes - SafeWork has been called" && oyRow?.safework === oyD.safework && !!oyD.recordKept,
        "IL-010(a): an old-form report with a stored YES shows its answer (page and list)", JSON.stringify({ s: oyD?.safework }));
      t.ok(/\nPerson\(s\) injured: See the attached report\nNotifiable: To be confirmed$/.test(oldD?.email?.body ?? ""), "...its email: Notifiable: To be confirmed", JSON.stringify(oldD?.email?.body ?? ""));
      t.status(await c.post(`/api/directors/incidents/${oldRow.id}/regulator`, "OWNER", { kind: "REFERENCE", text: "RC-OLD" }), 409, "...no SafeWork record until it's reclassified");
      t.status(await c.post(`/api/directors/incidents/${oldRow.id}/class`, "OWNER", { s36: ["NONE"], s37: ["SPILL"], reason: `RC classed under the law ${tag}`, basedOn: null }), 201, "...reclassified under the law (notifiable)");
      const oldD2 = (await c.json(`/api/directors/incidents/${oldRow.id}`, "COORDINATOR")).body?.incident;
      t.ok(oldD2?.safework === "SafeWork called (asked on the earlier form): Not needed", "...an old report keeps its stored SafeWork answer, shown as stored", String(oldD2?.safework));
      t.ok(oldD2?.kind === "NOTIFIABLE" && !!oldD2.regulator && /\nNotifiable: Yes$/.test(oldD2.email?.body ?? "") && oldD2.sentAs?.classLabel?.startsWith("Sent on the old form"), "...then it's notifiable: the SafeWork record opens, the email says Yes", JSON.stringify({ k: oldD2?.kind }));
      const lv = await call("GET", L.sup, "/documents");
      t.ok(lv.body?.incidents?.some?.((x) => x.number === num1) && lv.body.incidents.every((x) => Object.keys(x).sort().join() === "day,number,sentAt,type") && !lv.text.includes(`RC secret words ${tag}`), "the link's list: number, date and type only - never the words");
      for (const [label, url] of [["list", "/api/directors/incidents"], ["detail", `/api/directors/incidents/${iid}`]]) {
        const r = await c.get(url, "OWNER");
        t.ok(r.status === 200 && /no-store/.test(r.headers.get("cache-control") ?? ""), `SD-004: the incident ${label} is sent no-store`, r.headers.get("cache-control") ?? "");
      }
      for (const who of INC_YES) {
        t.status(await c.get("/api/directors/incidents", who), 200, `${who} lists incident reports`);
        t.status(await c.get(`/api/directors/incidents/${iid}`, who), 200, `${who} opens one`);
        t.status(await c.get(`/api/directors/incidents/${iid}/signature`, who), 200, `${who} sees the signature`);
      }
      for (const who of [...INC_NO, null]) {
        const want = who ? 403 : 401;
        t.status(await c.get("/api/directors/incidents", who), want, `${who ?? "no login"} listing incident reports`);
        t.status(await c.get(`/api/directors/incidents/${iid}`, who), want, `${who ?? "no login"} opening one`);
        t.status(await c.get(`/api/directors/incidents/${iid}/signature`, who), want, `${who ?? "no login"} its signature`);
        t.status(await c.post(`/api/directors/incidents/${iid}/events`, who, { kind: "INVESTIGATION", note: "nosy" }), want, `${who ?? "no login"} adding a note`);
        t.status(await c.post(`/api/directors/incidents/${iid2}/regulator`, who, { kind: "REFERENCE", text: "RC-NOSY" }), want, `${who ?? "no login"} adding to the SafeWork record`);
      }
      // Two kinds by the law: the minor report carries no SafeWork wording; the notifiable one has the regulator record.
      {
        const minor = (await c.json(`/api/directors/incidents/${iid3}`, "COORDINATOR")).body?.incident;
        t.ok(minor?.kind === "MINOR" && minor.regulator === null && minor.notifiable === false, "the COORDINATOR opens a minor report: Handled in-house, no regulator record");
        t.ok(minor?.email?.subject?.startsWith(`Incident report ${minor?.number} - `) && /^Hi,\n\nPlease see attached incident report\.\n\nSite: .+\nPerson\(s\) injured: RC Hurt Person \(RC Co\)\nNotifiable: No$/.test(minor?.email?.body ?? ""),
          "...its email summary: the five lines, Notifiable: No", JSON.stringify(minor?.email ?? null));
        t.ok(!/safework|regulator/i.test(JSON.stringify(minor?.email ?? {})), "...no SafeWork wording in the email");
        // IL-003: "Possibly notifiable - check" on the office list and page only; cleared by "checked - not notifiable".
        const mRow = ((await c.json("/api/directors/incidents", "COORDINATOR")).body?.rows ?? []).find((x) => x.id === iid3);
        t.ok(minor?.possiblyNotifiable === true && mRow?.possiblyNotifiable === true && !/possibly/i.test(minor?.email?.body ?? ""), "IL-003: a lost-time minor report is marked Possibly notifiable - check (list and page), not in the email");
        const i4 = await inc(L.handover, { type: "INJURY", treatment: "FIRST_AID", bodyPart: "Eye(s)" });
        const id4 = (await db.incidentReport.findFirst({ where: { number: Number((i4.body?.incident?.number ?? "INC-0").slice(4)) } }))?.id ?? "-";
        t.ok((await c.json(`/api/directors/incidents/${id4}`, "OWNER")).body?.incident?.possiblyNotifiable === false, "...not on first aid to the eye");
        t.status(await c.post(`/api/directors/incidents/${id4}/class`, "OWNER", { kind: "CHECKED", reason: "RC nothing to check", basedOn: null }), 409, "...\"checked\" only where it shows");
        const i5 = await inc(L.handover, { type: "INJURY", treatment: "MEDICAL", bodyPart: "Hand" });
        const id5 = (await db.incidentReport.findFirst({ where: { number: Number((i5.body?.incident?.number ?? "INC-0").slice(4)) } }))?.id ?? "-";
        t.ok((await c.json(`/api/directors/incidents/${id5}`, "OWNER")).body?.incident?.possiblyNotifiable === true, "...on a doctor's visit");
        t.status(await c.post(`/api/directors/incidents/${id5}/class`, "MANAGER", { kind: "CHECKED", reason: "RC spoke to him", basedOn: null }), 403, "...a Manager can't record it checked");
        t.status(await c.post(`/api/directors/incidents/${id5}/class`, "COORDINATOR", { kind: "CHECKED", reason: "RC spoke to him, back at work", basedOn: null }), 201, "...the COORDINATOR records \"checked - not notifiable\" with why");
        const d5 = (await c.json(`/api/directors/incidents/${id5}`, "OWNER")).body?.incident;
        t.ok(d5?.possiblyNotifiable === false && d5.kind === "MINOR" && d5.reclassified === false && d5.classHistory?.[0]?.kind === "CHECKED", "...the marker clears, the class stays", JSON.stringify({ p: d5?.possiblyNotifiable, k: d5?.kind }));
        const nf = (await c.json(`/api/directors/incidents/${iid2}`, "COORDINATOR")).body?.incident;
        t.ok(nf?.kind === "NOTIFIABLE" && nf.classWords === "dangerous incident (electric shock)" && nf.lawSections === "s37(e)" && nf.regulator && /\nPerson\(s\) injured: None\nNotifiable: Yes$/.test(nf.email?.body ?? ""),
          "the notifiable report: its class, s37(e), the regulator record, email Notifiable: Yes with nobody injured", JSON.stringify({ k: nf?.kind, c: nf?.classWords, s: nf?.lawSections }));
        t.ok(nf?.safework === "Management told: Not yet", "the supervisor's answer: Management told? Not yet", String(nf?.safework));
        const rApi = `/api/directors/incidents/${iid2}/regulator`;
        t.status(await c.post(rApi, "COORDINATOR", { kind: "NOTIFIED", at: sydLocal(-30), text: "RC Coordinator", basedOn: null }), 201, "the COORDINATOR records when SafeWork was notified and by whom");
        t.status(await c.post(rApi, "DIRECTOR", { kind: "NOTIFIED", at: sydLocal(-20), text: "RC Director", basedOn: null }), 409, "IL-006: a page that didn't see that entry is told it just changed");
        t.status(await c.post(rApi, "OWNER", { kind: "NOTIFIED", at: sydLocal(-26 * 60), text: "RC" }), 400, "IL-006: a time well before the incident");
        t.status(await c.post(rApi, "OWNER", { kind: "REFERENCE", text: `RC-${tag}` }), 201, "the owner records the reference number");
        t.status(await c.post(rApi, "DIRECTOR", { kind: "SITE", yes: false, text: "Lead unplugged to make it safe" }), 201, "a DIRECTOR records what was disturbed and why");
        t.status(await c.post(rApi, "OWNER", { kind: "INSPECTOR", yes: true }), 400, "an inspector attended needs a time");
        t.status(await c.post(rApi, "OWNER", { kind: "SITE", yes: false }), 400, "a disturbed site needs what and why");
        t.status(await c.post(rApi, "OWNER", { kind: "REFERENCE", text: "RC $450" }), 400, "no amounts in the record");
        t.status(await c.post(rApi, "OWNER", { kind: "NOTIFIED", at: sydLocal(600), text: "RC" }), 400, "a time in the future");
        t.status(await c.post(`/api/directors/incidents/${iid3}/regulator`, "OWNER", { kind: "REFERENCE", text: "RC-1" }), 409, "no SafeWork record on a minor report");
        const reg = await db.incidentRegulatorEvent.findMany({ where: { incidentId: iid2 }, orderBy: { createdAt: "asc" } });
        t.ok(reg.length === 3 && reg[0].kind === "NOTIFIED" && reg[0].byName && reg[0].byUserId && reg.every((r) => r.createdAt), "kept as new rows, each with who and when", String(reg.length));
        const nf2 = (await c.json(`/api/directors/incidents/${iid2}`, "OWNER")).body?.incident;
        t.ok(nf2?.regulator?.current?.REFERENCE?.text === `RC-${tag}` && nf2.regulator.current.SITE?.yes === false && nf2.regulator.history.length === 3, "the report shows the current answers and keeps the history");
        // IL-010(b) (Ilies, option A): SafeWork has been told - only the owner or a director can class it not notifiable.
        const dApi = `/api/directors/incidents/${iid2}/class`;
        // A "Dangerous incident" type keeps a tick: a battery shock doesn't count, so this classes it not notifiable.
        const down = (basedOn, who) => ({ s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], shockSource: "LOW_VOLTAGE", reason: `RC a cordless tool after all (${who}) ${tag}`, basedOn });
        const coDown = await c.post(dApi, "COORDINATOR", down(null, "coordinator"));
        const coDownBody = await coDown.json().catch(() => null);
        t.ok(coDown.status === 403 && coDownBody?.error === "Only Ilies or a director can change this - SafeWork has been told.", "IL-010(b): the COORDINATOR can't class it not notifiable once SafeWork has been told (403, plain words)", `${coDown.status} ${JSON.stringify(coDownBody)}`);
        const diDown = await c.post(dApi, "DIRECTOR", down(null, "director"));
        t.status(diDown, 201, "...a DIRECTOR can");
        const nf3 = (await c.json(`/api/directors/incidents/${iid2}`, "COORDINATOR")).body?.incident;
        t.ok(nf3?.kind === "MINOR" && nf3.regulatorOpen === false && nf3.regulator?.history?.length === 3 && nf3.regulator.current.NOTIFIED?.text === "RC Coordinator"
          && /^Classed not notifiable on \d{1,2} [A-Z][a-z]{2} \d{4} by .+ - record kept$/.test(nf3.recordKept ?? "") && nf3.safework === "Management told: Not yet",
          "IL-010(a): ...the record stays (read only), the phone's answer stays, \"Classed not notifiable on <date> by <name> - record kept\"", JSON.stringify({ k: nf3?.kind, r: nf3?.recordKept, s: nf3?.safework }));
        t.ok(/\nNotifiable: To be confirmed$/.test(nf3?.email?.body ?? ""), "IL-010(c): ...its email says To be confirmed, never No", JSON.stringify(nf3?.email?.body ?? ""));
        t.status(await c.post(rApi, "OWNER", { kind: "REFERENCE", text: `RC-X-${tag}` }), 409, "...no new SafeWork entries while it isn't notifiable");
        const coUp = await c.post(dApi, "COORDINATOR", { s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], shockSource: "MAINS", reason: `RC it was a shock ${tag}`, basedOn: nf3?.classEventId ?? null });
        t.status(coUp, 201, "...the COORDINATOR can still class it notifiable again");
        const nf4 = (await c.json(`/api/directors/incidents/${iid2}`, "OWNER")).body?.incident;
        t.status(await c.post(dApi, "OWNER", down(nf4?.classEventId ?? null, "owner")), 201, "...and the owner can class it not notifiable");
        const nf5 = (await c.json(`/api/directors/incidents/${iid2}`, "OWNER")).body?.incident;
        t.status(await c.post(dApi, "COORDINATOR", { s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], shockSource: "MAINS", reason: `RC back to notifiable ${tag}`, basedOn: nf5?.classEventId ?? null }), 201, "...(left notifiable for the checks below)");
        // IL-015: "SafeWork involved" = NOTIFIED, a REFERENCE or an INSPECTOR who attended - made-up notifiable reports.
        const mkNf = async (n) => (await db.incidentReport.create({ data: {
          number: ((await db.incidentReport.aggregate({ _max: { number: true } }))._max.number ?? 0) + 1, jobId: J.id, projectId: P.id, day: c.today, projectName: P.name, jobNo: null,
          type: "INJURY", treatment: "MEDICAL", bodyPart: "Head", occurredAt: new Date(Date.now() - 3_600_000), location: `RC IL-015 ${n}`, people: JSON.stringify([]), others: null,
          whatHappened: `RC made-up IL-015 report ${n}`, immediateAction: "First aid", witnesses: null, serious: true, notifiable: true, promptShown: true, safeworkCalled: "TOLD",
          supervisorName: S.name, resourceId: S.id, siteLinkId: L.handover.id, linkKind: "HANDOVER",
          form: "LAW_2026_12", lawClass: "NOTIFIABLE", lawReasons: JSON.stringify(["SERIOUS_INJURY"]), s36Items: JSON.stringify(["HEAD"]), s37Items: "[]", injuredKeys: "[]",
        } })).id;
        const minorBody = (who) => ({ s36: ["NONE"], s37: ["NONE"], treatment: "FIRST_AID", reason: `RC not serious after all (${who}) ${tag}`, basedOn: null });
        const refId = await mkNf("reference");
        t.status(await c.post(`/api/directors/incidents/${refId}/regulator`, "OWNER", { kind: "REFERENCE", text: `RC-REF-${tag}` }), 201, "IL-015: a notifiable report with only a reference number recorded");
        const coRef = await c.post(`/api/directors/incidents/${refId}/class`, "COORDINATOR", minorBody("coordinator"));
        const coRefBody = await coRef.json().catch(() => null);
        t.ok(coRef.status === 403 && coRefBody?.error === "Only Ilies or a director can change this - SafeWork has been told.", "IL-015: ...the COORDINATOR can't class it not notifiable (403, same words)", `${coRef.status} ${JSON.stringify(coRefBody)}`);
        t.status(await c.post(`/api/directors/incidents/${refId}/class`, "DIRECTOR", minorBody("director")), 201, "...a DIRECTOR can");
        const refD = (await c.json(`/api/directors/incidents/${refId}`, "OWNER")).body?.incident;
        t.ok(refD?.kind === "MINOR" && /\nNotifiable: To be confirmed$/.test(refD.email?.body ?? ""), "...and its email says To be confirmed", JSON.stringify({ k: refD?.kind, e: refD?.email?.body }));
        const insId = await mkNf("inspector");
        t.status(await c.post(`/api/directors/incidents/${insId}/regulator`, "OWNER", { kind: "INSPECTOR", yes: false }), 201, "IL-015: a notifiable report with only \"no inspector attended\"");
        t.status(await c.post(`/api/directors/incidents/${insId}/class`, "COORDINATOR", minorBody("coordinator")), 201, "...the COORDINATOR can class it not notifiable (SafeWork not involved)");
        const insD = (await c.json(`/api/directors/incidents/${insId}`, "OWNER")).body?.incident;
        t.ok(insD?.kind === "MINOR" && /\nNotifiable: No$/.test(insD.email?.body ?? ""), "...its email says No", JSON.stringify(insD?.email?.body ?? ""));
        // The coordinator updates the follow-up and attaches the PDF too (Ilies, 9 Dec 2026: "yes, he can update them too").
        t.status(await c.post(`/api/directors/incidents/${iid3}/events`, "COORDINATOR", { kind: "INVESTIGATION", note: "RC coordinator spoke to the builder", from: "OPEN" }), 201, "the COORDINATOR adds a follow-up note");
        const ev = await db.incidentEvent.findFirst({ where: { incidentId: iid3 }, orderBy: { createdAt: "desc" } });
        t.ok(!!ev && ev.status === "INVESTIGATING" && !!ev.byName, "...kept with who and when");
        // IL-001: change the class after Send (the owner, a director or the coordinator), with why; the newest decides.
        const cApi = `/api/directors/incidents/${iid3}/class`;
        const cBody = { s36: ["HEAD"], s37: ["NONE"], reason: `RC admitted for a head scan ${tag}`, basedOn: null };
        for (const who of [...INC_NO, null]) t.status(await c.post(cApi, who, cBody), who ? 403 : 401, `${who ?? "no login"} changing the class`);
        t.status(await c.post(cApi, "COORDINATOR", { ...cBody, reason: "no" }), 400, "IL-001: a class change needs why");
        t.status(await c.post(cApi, "COORDINATOR", { ...cBody, reason: "RC $400 of downtime" }), 400, "...with no amounts");
        t.status(await c.post(cApi, "COORDINATOR", { ...cBody, basedOn: undefined }), 400, "...and the class the page showed");
        const k1 = await c.post(cApi, "COORDINATOR", cBody);
        t.status(k1, 201, "IL-001: the COORDINATOR changes a minor report to notifiable");
        t.status(await c.post(cApi, "DIRECTOR", cBody), 409, "...a page that didn't see that change is told it just changed");
        const re = (await c.json(`/api/directors/incidents/${iid3}`, "OWNER")).body?.incident;
        t.ok(re?.possiblyNotifiable === false, "IL-003: the marker clears once reclassified");
        t.ok(re?.kind === "NOTIFIABLE" && re.reclassified === true && re.classWords === "serious injury or illness" && !!re.regulator && /\nNotifiable: Yes$/.test(re.email?.body ?? ""),
          "...the new class is in force: the page, the SafeWork record, the email", JSON.stringify({ k: re?.kind, w: re?.classWords }));
        t.ok(re?.sentAs?.classLabel?.startsWith("Handled in-house") && re.sentAs.treatmentLabel === "Lost time" && re.classHistory?.length === 1 && re.classHistory[0].reason === cBody.reason && !!re.classHistory[0].by,
          "...what was sent stays and is shown, with who changed it and why", JSON.stringify(re?.sentAs ?? null));
        const lst = ((await c.json("/api/directors/incidents", "DIRECTOR")).body?.rows ?? []).find((x) => x.id === iid3);
        t.ok(lst?.kind === "NOTIFIABLE" && lst.reclassified === true, "...and in the list");
        t.status(await c.post(`/api/directors/incidents/${iid3}/regulator`, "OWNER", { kind: "REFERENCE", text: `RC-RE-${tag}` }), 201, "...the SafeWork record is open on it now");
        const kept = await db.incidentReport.findUnique({ where: { id: iid3 }, select: { lawClass: true, treatment: true } });
        t.ok(kept?.lawClass === "NOT_NOTIFIABLE" && kept.treatment === "LOST_TIME", "...the report row itself is never changed");
      }
      // The incident report PDF kept with the record (Ilies, 8 Dec 2026: "incident reports to also be stored on the system").
      {
        const pdfUrl = (txt) => `data:application/pdf;base64,${Buffer.from(`%PDF-1.4
% RC ${txt}
%%EOF
`, "latin1").toString("base64")}`;
        const up = await c.post(`/api/directors/incidents/${iid}/files`, "OWNER", { fileName: "Report.pdf", dataUrl: pdfUrl(`a ${tag}`) });
        t.status(up, 201, "the owner attaches the report PDF");
        const fid = (await up.json().catch(() => ({})))?.file?.id;
        t.status(await c.post(`/api/directors/incidents/${iid}/files`, "OWNER", { fileName: "Report.pdf", dataUrl: pdfUrl(`a ${tag}`) }), 409, "the same PDF twice is refused");
        t.status(await c.post(`/api/directors/incidents/${iid}/files`, "OWNER", { fileName: "x.pdf", dataUrl: `data:application/pdf;base64,${Buffer.from("not a pdf").toString("base64")}` }), 400, "a file that isn't a PDF is refused");
        t.status(await c.post(`/api/directors/incidents/${iid}/files`, "DIRECTOR", { fileName: "Report v2.pdf", dataUrl: pdfUrl(`b ${tag}`) }), 201, "a DIRECTOR attaches a newer version");
        t.status(await c.post(`/api/directors/incidents/${iid3}/files`, "COORDINATOR", { fileName: "Minor report.pdf", dataUrl: pdfUrl(`c ${tag}`) }), 201, "the COORDINATOR attaches a report PDF");
        t.status(await c.get(`/api/directors/incidents/${iid3}/files`, "COORDINATOR"), 200, "...and lists them");
        const list = (await c.json(`/api/directors/incidents/${iid}/files`, "OWNER")).body?.files ?? [];
        t.ok(list.length === 2 && list[0].current && list[0].version === 2 && !list[1].current, "the newest is current, the earlier one is kept", JSON.stringify(list.map((x) => x.version)));
        if (fid) {
          const g = await c.get(`/api/directors/incidents/${iid}/files/${fid}`, "DIRECTOR");
          t.ok(g.status === 200 && g.headers.get("content-type") === "application/pdf" && /no-store/.test(g.headers.get("cache-control") ?? "") && g.headers.get("x-content-type-options") === "nosniff", "the PDF is served to a DIRECTOR with safe headers");
          for (const who of [...INC_NO, null]) t.status(await c.get(`/api/directors/incidents/${iid}/files/${fid}`, who), who ? 403 : 401, `${who ?? "no login"} can't open the report PDF`);
        } else t.ok(false, "the attached PDF came back with an id");
        for (const who of [...INC_NO, null]) {
          const want = who ? 403 : 401;
          t.status(await c.get(`/api/directors/incidents/${iid}/files`, who), want, `${who ?? "no login"} listing the report PDFs`);
          t.status(await c.post(`/api/directors/incidents/${iid}/files`, who, { fileName: "x.pdf", dataUrl: pdfUrl("nosy") }), want, `${who ?? "no login"} attaching a report PDF`);
        }
      }
      // Signing links: the person involved / a witness signs on their own phone (Ilies, 8 Dec 2026: "a way for the guy
      // affected to sign the report.. similar to how we do swms").
      {
        const sApi = `/api/directors/incidents/${iid}/sign`;
        t.status(await c.post(sApi, "DIRECTOR", { name: "RC Person", role: "PERSON" }), 403, "a DIRECTOR can't make a signing link (owner only)");
        t.status(await c.post(sApi, "COORDINATOR", { name: "RC Person", role: "PERSON" }), 403, "the COORDINATOR can't make a signing link (owner only)");
        for (const who of [...INC_NO, null]) t.status(await c.post(sApi, who, { name: "RC Person", role: "PERSON" }), who ? 403 : 401, `${who ?? "no login"} making a signing link`);
        t.status(await c.post(sApi, "OWNER", { name: "X", role: "PERSON" }), 400, "a one-letter name is refused");
        const mk = async (name, role) => { const r = await c.post(sApi, "OWNER", { name, role }); const j = await r.json().catch(() => ({})); return { status: r.status, path: j.url ? new URL(j.url).pathname : null, id: j.request?.id }; };
        const p = await mk("RC Person", "PERSON");
        const w = await mk("RC Witness", "WITNESS");
        const x = await mk("RC Cancelled", "WITNESS");
        t.ok(p.status === 201 && /^\/site\/sign\/[A-Za-z0-9_-]{43}$/.test(p.path ?? "") && w.status === 201, "the owner makes signing links (/site/sign/<secret>)");
        const phone = async (method, path, body) => { const r = await fetch(c.base + "/api" + path, { method, headers: { "content-type": "application/json", origin: c.base }, body: body ? JSON.stringify(body) : undefined }); const text = await r.text(); seen.push([`${method} /api/site/sign`, text]); let j = null; try { j = JSON.parse(text); } catch { /* */ } return { status: r.status, body: j, text, cc: r.headers.get("cache-control") ?? "" }; };
        if (p.path && w.path && x.path) {
          const pg = await phone("GET", p.path);
          t.ok(pg.status === 200 && pg.body?.page?.state === "OPEN" && pg.body.page.injury && /no-store/.test(pg.cc), "the person's phone opens the report, with the injury, no-store");
          const wg = await phone("GET", w.path);
          t.ok(wg.status === 200 && wg.body?.page?.injury === null && !/"treatment"|"bodyPart"/.test(wg.text), "a witness's page has no injury or treatment");
          t.ok(!/signature|photo|supervisor|events/i.test(Object.keys(pg.body?.page ?? {}).join()), "the phone never gets the supervisor's signature, photos or follow-up");
          t.status((await phone("POST", p.path, { name: "RC Person", agrees: false, statement: "", ack: true, signature: sig() })).status, 400, "not agreeing needs own words");
          t.status((await phone("POST", p.path, { name: "RC Person", agrees: true, ack: true, signature: null })).status, 400, "no signature is refused");
          const ok = await phone("POST", p.path, { name: "RC Person", agrees: false, statement: `It was my other hand ${tag}`, ack: true, signature: sig() });
          t.ok(ok.status === 201 && /^INC-\d{4}$/.test(ok.body?.number ?? ""), "the person signs (does not agree, own words)", String(ok.status));
          t.status((await phone("POST", p.path, { name: "RC Person", agrees: true, ack: true, signature: sig() })).status, 409, "the same link can't sign twice");
          const after = await phone("GET", p.path);
          t.ok(after.body?.page?.state === "SIGNED" && after.body.page.whatHappened === "" && after.body.page.project === "", "a used link shows no report");
          t.status(await c.post(`${sApi}/${x.id}/cancel`, "DIRECTOR", {}), 403, "a DIRECTOR can't cancel a link");
          t.status(await c.post(`${sApi}/${x.id}/cancel`, "COORDINATOR", {}), 403, "the COORDINATOR can't cancel a link (owner only)");
          t.status(await c.post(`${sApi}/${x.id}/cancel`, "OWNER", {}), 200, "the owner cancels a link");
          t.status((await phone("POST", x.path, { name: "RC Cancelled", agrees: true, ack: true, signature: sig() })).status, 409, "a cancelled link can't sign");
          t.status(await c.post(`${sApi}/${p.id}/cancel`, "OWNER", {}), 409, "a signed link can't be cancelled");
          t.status((await phone("GET", "/site/sign/" + "A".repeat(43))).status, 404, "a made-up secret is 404");
          const list = (await c.json(sApi, "DIRECTOR")).body?.requests ?? [];
          const signed = list.find((r) => r.id === p.id);
          t.ok(signed?.state === "SIGNED" && signed.signOff?.agrees === false && signed.signOff.statement?.includes(tag), "a DIRECTOR sees the sign-off and the person's words");
          if (signed?.signOff?.id) {
            t.status(await c.get(`/api/directors/incidents/${iid}/signoffs/${signed.signOff.id}/signature`, "OWNER"), 200, "the owner sees the person's signature");
            for (const who of [...INC_NO, null]) t.status(await c.get(`/api/directors/incidents/${iid}/signoffs/${signed.signOff.id}/signature`, who), who ? 403 : 401, `${who ?? "no login"} can't see the person's signature`);
          }
          for (const who of [...INC_NO, null]) t.status(await c.get(sApi, who), who ? 403 : 401, `${who ?? "no login"} listing signing links`);
        } else t.ok(false, "the signing links came back with addresses");
      }
      const det = (await c.json(`/api/directors/incidents/${iid}`, "DIRECTOR")).body?.incident;
      t.ok(det?.whatHappened?.includes(`RC secret words ${tag}`) && det.status === "OPEN" && det.hasSignature, "a DIRECTOR reads the details, Open");
      const snapInc = async () => JSON.stringify(await db.incidentReport.findUnique({ where: { id: iid } }));
      const b4 = await snapInc();
      t.status(await c.post(`/api/directors/incidents/${iid}/events`, "DIRECTOR", { kind: "INVESTIGATION", note: "Spoke to the crew", from: "OPEN" }), 201, "a DIRECTOR adds an investigation note");
      t.status(await c.post(`/api/directors/incidents/${iid}/events`, "OWNER", { kind: "CLOSED", note: "Done", from: "OPEN" }), 409, "a stale page");
      t.status(await c.post(`/api/directors/incidents/${iid}/events`, "OWNER", { kind: "CLOSED", note: "", from: "INVESTIGATING" }), 400, "closing needs a note");
      t.status(await c.post(`/api/directors/incidents/${iid}/events`, "OWNER", { kind: "CLOSED", note: "New straps on every stack", from: "INVESTIGATING" }), 201, "the owner closes it");
      t.status(await c.req("POST", `/api/directors/incidents/${iid}/events`, "OWNER", { kind: "REOPENED", note: "x y z", from: "CLOSED" }, { Origin: "https://evil.example" }), 403, "a follow-up POST from another site");
      const ev = await db.incidentEvent.findMany({ where: { incidentId: iid }, orderBy: { createdAt: "asc" } });
      t.ok(ev.length === 2 && ev[0].status === "INVESTIGATING" && ev[1].status === "CLOSED" && ev[1].byUserId === c.users.OWNER.id, "both notes kept, with who");
      t.ok((await snapInc()) === b4, "the report itself is byte-for-byte the same");
      for (const pg of ["/incidents", `/incidents/${iid}`, "/directors/incidents"]) t.status(await c.get(pg, pg.startsWith("/directors") ? "DIRECTOR" : "OWNER"), 200, `page ${pg.replace(iid, ":id")} loads`);
      // 10 reports a link a Sydney day.
      let okN = await db.incidentReport.count({ where: { siteLinkId: L.sup.id } }), last = 0;
      while (okN < 11) { const r = await inc(L.sup); last = r.status; if (r.status !== 201) break; okN++; }
      t.ok(okN === 10 && last === 429, "10 incident reports a day on one link; the 11th 429", `${okN} then ${last}`);

      // ---- (7) office pages matrix ----
      const recId = pid;
      const sigRow = await db.siteDocSignature.findFirst({ where: { recordId: recId }, select: { id: true } });
      const swRow = await db.swmsSignature.findFirst({ where: { fileId: v1?.id ?? "-" }, select: { id: true } });
      const officeGets = ["/api/site-documents", `/api/site-documents?projectId=${P.id}`, "/api/site-documents/records", `/api/site-documents/records/${recId}`, `/api/site-documents/swms/${v1?.id}`, "/api/site-documents/topic", `/api/site-documents/files/${planPId}`];
      for (const who of [...OFFICE_YES, "OPS_AI"]) for (const g of officeGets) t.status(await c.get(g, who), 200, `${who} GET ${g.replace(/[a-z0-9]{20,}/g, ":id")}`);
      for (const who of [...OFFICE_NO, null]) {
        const want = who ? 403 : 401;
        for (const g of officeGets) t.status(await c.get(g, who), want, `${who ?? "no login"} GET ${g.replace(/[a-z0-9]{20,}/g, ":id")}`);
        t.status(await c.get(`/api/site-documents/records/${recId}/signature/${sigRow?.id}`, who), want, `${who ?? "no login"} a record signature`);
      }
      const rs = await c.get(`/api/site-documents/records/${recId}/signature/${sigRow?.id}`, "COORDINATOR");
      const rsb = Buffer.from(await rs.arrayBuffer());
      t.ok(rs.status === 200 && rs.headers.get("content-type") === "image/png" && rsb.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) && rs.headers.get("content-security-policy") === "default-src 'none'; sandbox" && /no-store/.test(rs.headers.get("cache-control") ?? ""), "a record signature: a PNG, sandboxing CSP, never cached");
      t.status(await c.get(`/api/site-documents/swms/signature/${swRow?.id}`, "MANAGER"), 200, "a Manager sees a SWMS signature");
      t.status(await c.get(`/api/site-documents/records/${recId}/signature/${sigRow?.id}`, "OPS_AI"), 403, "the Building Agent can't see a record signature");
      t.status(await c.get(`/api/site-documents/swms/signature/${swRow?.id}`, "OPS_AI"), 403, "...or a SWMS signature");
      t.ok((await c.json(`/api/site-documents/records/${recId}`, "OPS_AI")).body?.record?.signaturesHidden === true, "the Building Agent sees the record with 'Signature hidden'");
      t.status(await c.get(`/api/site-documents/records/${"z".repeat(25)}/signature/${sigRow?.id}`, "MANAGER"), 404, "a signature asked for under another record");
      // Since 26 Nov 2026 the office side is the Documents page's Site documents part (Ilies: "Yes, one place:
      // Documents"): /documents loads, /site-documents (and ?projectId=) redirects there with the project kept, and
      // the sub-pages stay where they are.
      for (const who of ["MANAGER", "ADMIN", "COORDINATOR"]) {
        const pg = await c.text("/documents?tab=site", who);
        t.ok(pg.status === 200 && !/Application error|Unhandled Runtime Error/.test(pg.text), `page /documents?tab=site loads for ${who}`, pg.status);
        const r0 = await c.get("/site-documents", who);
        t.ok([307, 308].includes(r0.status) && /\/documents\?tab=site$/.test(r0.headers.get("location") ?? ""), `/site-documents redirects to /documents?tab=site for ${who}`, `${r0.status} ${r0.headers.get("location")}`);
        const r1 = await c.get(`/site-documents?projectId=${P.id}`, who);
        t.ok([307, 308].includes(r1.status) && (r1.headers.get("location") ?? "").endsWith(`/documents?tab=site&projectId=${P.id}`), `/site-documents?projectId= keeps the project for ${who}`, `${r1.status} ${r1.headers.get("location")}`);
        t.status(await c.get("/site-documents/topic", who), 200, `page /site-documents/topic still loads for ${who}`);
      }
      const rx = await c.get("/site-documents?projectId=https://evil.example", "MANAGER");
      t.ok(/^(\/|https?:\/\/(127\.0\.0\.1|localhost)[:/])/.test(rx.headers.get("location") ?? "") && /\/documents\?tab=site$/.test(rx.headers.get("location") ?? ""), "a junk projectId is dropped - the redirect stays on this app", rx.headers.get("location"));
      t.status(await c.get("/site-documents", null), [307, 308], "/site-documents signed out -> redirected (then the sign-in)");
      const srcOf = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };
      const nav = srcOf("src/components/TopNav.tsx");
      t.ok(!/href: "\/site-documents"/.test(nav) && /\{ href: "\/documents", label: "Documents" \}/.test(nav), "no 'Site documents' top-menu item; Documents is there (source)");
      t.ok(/<SiteDocsCard \/>/.test(srcOf("src/app/coordinator/page.tsx")) && /siteDocumentsHref\(\)/.test(srcOf("src/components/siteDocs/SiteDocsCard.tsx")), "the coordinator keeps his card; it opens Documents' Site documents (source)");
      t.ok(/documentsTabsFor\(user\?\.role\)/.test(srcOf("src/app/documents/page.tsx")) && /mayReadSiteDocs\(r\)/.test(srcOf("src/lib/documentsTabs.ts")), "Documents shows Site documents by the same rule as the API (source)");
      const detail = (await c.json(`/api/site-documents/records/${recId}`, "MANAGER")).body;
      t.ok(!JSON.stringify(detail ?? {}).includes("iVBOR") && !Object.keys(detail?.record ?? {}).some((k) => /price|rate|amount|cost/i.test(k)), "the office record carries no signature bytes and no money field");

      // ---- (8) never edited ----
      for (const m of ["PATCH", "PUT", "DELETE"]) {
        t.status((await call(m, L.sup, "/documents/records", {})).status, 405, `${m} on the link's records route`);
        t.status((await call(m, L.sup, "/documents/incident", {})).status, 405, `${m} on the link's incident route`);
        t.status(await c.req(m, `/api/site-documents/files/${planPId}`, "ADMIN", {}), 405, `${m} on an office file`);
        t.status(await c.req(m, `/api/site-documents/records/${recId}`, "ADMIN", {}), 405, `${m} on a record`);
        t.status(await c.req(m, `/api/directors/incidents/${iid}`, "OWNER", {}), 405, `${m} on an incident`);
      }

      // ---- (9) the owner's alert + (10) the kill switch ----
      const sub = () => { const ecdh = createECDH("prime256v1"); ecdh.generateKeys(); return { ecdh, auth: randomBytes(16), keys: { p256dh: ecdh.getPublicKey().toString("base64url") } }; };
      const endpoint = (who) => `https://fcm.googleapis.com/fcm/send/rc-doc-${who}-${tag}-${randomBytes(6).toString("hex")}`;
      const ow = sub(), owEp = endpoint("owner"), adEp = endpoint("admin"), diEp = endpoint("director"), coEp = endpoint("coordinator"), co = sub();
      const reg = (who, ep, s) => c.post("/api/push", who, { subscription: { endpoint: ep, keys: { p256dh: s.keys.p256dh, auth: s.auth.toString("base64url") } }, label: "RC site docs" });
      t.status(await reg("OWNER", owEp, ow), 200, "the owner turns on alerts");
      t.status(await reg("ADMIN", adEp, sub()), 200, "another Admin turns on alerts");
      t.status(await reg("DIRECTOR", diEp, sub()), 200, "a director turns on alerts");
      t.status(await reg("COORDINATOR", coEp, co), 200, "the coordinator turns on alerts");
      const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
      const guard = path.join(c.p.appDir, "scripts", "release-check", "lib", "outbound-guard.cjs");
      const runChild = (name, lines) => {
        const script = path.join(c.p.files, `rc109-${name}-${tag}.mts`);
        writeFileSync(script, lines.join("\n"));
        let out = "";
        try { out = execFileSync(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env: { ...process.env, ...(c.childEnv ?? {}), NODE_OPTIONS: `--require ${JSON.stringify(guard)}`, RELEASE_CHECK_NET_LOG: c.p.netLog }, encoding: "utf8", timeout: 120_000 }); }
        catch (e) { out = String(e?.stdout ?? "") + String(e?.stderr ?? ""); }
        try { return JSON.parse(out.split("\n").find((l) => l.startsWith("RESULT "))?.slice(7) ?? "null"); } catch { return null; }
      };
      const fileUrl = (rel) => "file:///" + path.join(c.p.appDir, ...rel.split("/")).split(path.sep).join("/").replace(/\[/g, "%5B").replace(/\]/g, "%5D");
      if (existsSync(tsxCli) && c.p.files) {
        const res = runChild("alert", [
          `import https from "node:https";`, `import { EventEmitter } from "node:events";`, `import { createRequire } from "node:module";`,
          `const req = createRequire(${JSON.stringify(path.join(c.p.appDir, "package.json"))});`,
          `const webpush = req("web-push"); const keys = webpush.generateVAPIDKeys();`,
          `process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey; process.env.VAPID_SUBJECT = "mailto:release-check@example.test";`,
          `const seen = [];`,
          `https.request = (opts, cb) => { const r = new EventEmitter(); const chunks = []; r.write = (b) => { chunks.push(Buffer.from(b)); return true; }; r.destroy = () => {}; r.setTimeout = () => r;`,
          `  r.end = () => { seen.push({ host: opts.hostname, path: opts.path, body: Buffer.concat(chunks).toString("base64") }); const res = new EventEmitter(); res.statusCode = 201; res.headers = {}; cb(res); process.nextTick(() => res.emit("end")); }; return r; };`,
          `const { alertIncident, reclassify } = await import(${JSON.stringify(fileUrl("src/lib/siteDocs/incidents.ts"))});`,
          `const a = await alertIncident(${JSON.stringify(iid)}); const n1 = seen.length;`,
          `const nf = await alertIncident(${JSON.stringify(iid2)}); const nfSeen = seen.slice(n1); const n1a = seen.length;`,
          `const dth = await alertIncident(${JSON.stringify(iid7)}); const dthSeen = seen.slice(n1a); const n1b = seen.length;`,
          `process.env.INCIDENT_NOTIFIABLE_ALERTS = "off"; const nfOff = await alertIncident(${JSON.stringify(iid2)}); const offSeen = seen.slice(n1b); delete process.env.INCIDENT_NOTIFIABLE_ALERTS; const n1c = seen.length;`,
          // IL-001: a minor report changed to notifiable sends the notifiable push - once (not again after going back and forth).
          `const who = { id: "rc-check-109", name: "RC Check" }; const n1r = seen.length;`,
          `const k1 = await reclassify(${JSON.stringify(iid)}, who, { s36: ["NONE"], s37: ["SPILL"], reason: "RC spill found later", basedOn: null });`,
          `await new Promise((r) => setTimeout(r, 1500)); const rcSeen = seen.slice(n1r); const n1s = seen.length;`,
          `const k2 = await reclassify(${JSON.stringify(iid)}, who, { s36: ["NONE"], s37: ["NONE"], reason: "RC no spill after all", basedOn: k1.classEventId ?? null });`,
          `const k3 = await reclassify(${JSON.stringify(iid)}, who, { s36: ["NONE"], s37: ["SPILL"], reason: "RC a spill after all", basedOn: k2.classEventId ?? null });`,
          `await new Promise((r) => setTimeout(r, 1500)); const again = seen.length - n1s; const n1d = seen.length;`,
          `process.env.SITE_DOCS = "off"; const b = await alertIncident(${JSON.stringify(iid)}); const n2 = seen.length;`,
          `console.log("RESULT " + JSON.stringify({ a, b, n1, n1c, n1d, n2, nf, nfOff, nfSeen, offSeen, dth, dthSeen, k1, k2, k3, rcSeen, again, seen: seen.slice(0, n1) })); process.exit(0);`,
        ]);
        const pathOf = (ep) => new URL(ep).pathname;
        const ownerDevs = new Set((await db.pushDevice.findMany({ where: { user: { active: true, email: c.users.OWNER.email } }, select: { endpoint: true } })).map((d) => { try { const u = new URL(d.endpoint); return `${u.hostname}${u.pathname}`; } catch { return ""; } }));
        const toOw = (res?.seen ?? []).filter((s) => s.path === pathOf(owEp));
        t.ok(!!res && toOw.length === 1, "the incident alert reached the owner's phone (stub push host)", res ? JSON.stringify({ a: res.a, n: res.n1 }) : "child failed");
        t.ok(!!res && res.seen.every((s) => ownerDevs.has(`${s.host}${s.path}`)) && !res.seen.some((s) => s.path === pathOf(adEp) || s.path === pathOf(diEp)), "...the owner's phones only - never another Admin's or a director's");
        t.ok(res?.b === 0 && res?.n2 === res?.n1d, "SITE_DOCS=off: no alert");
        const rcPaths = new Set((res?.rcSeen ?? []).map((s) => s.path));
        t.ok(res?.k1?.kind === "NOTIFIABLE" && rcPaths.has(pathOf(owEp)) && rcPaths.has(pathOf(diEp)) && rcPaths.has(pathOf(coEp)) && !rcPaths.has(pathOf(adEp)),
          "IL-001: changed to notifiable -> the notifiable alert to the owner, the director and the coordinator", JSON.stringify({ k1: res?.k1, n: res?.rcSeen?.length }));
        t.ok(res?.k2?.kind === "MINOR" && res?.k3?.kind === "NOTIFIABLE" && res?.again === 0, "...once: back to minor and notifiable again sends nothing more", JSON.stringify({ k2: res?.k2, k3: res?.k3, again: res?.again }));
        // A NOTIFIABLE report (9 Dec 2026): the owner, the directors and the coordinator - never another Admin.
        const nfPaths = new Set((res?.nfSeen ?? []).map((s) => s.path));
        t.ok(nfPaths.has(pathOf(owEp)) && nfPaths.has(pathOf(diEp)) && nfPaths.has(pathOf(coEp)) && !nfPaths.has(pathOf(adEp)), "the notifiable alert reached the owner, the director and the coordinator - not another Admin", JSON.stringify({ nf: res?.nf }));
        const toCo = (res?.nfSeen ?? []).filter((s) => s.path === pathOf(coEp));
        let coPay = null;
        try { coPay = JSON.parse(createRequire(path.join(c.p.appDir, "package.json"))("http_ece").decrypt(Buffer.from(toCo[0].body, "base64"), { version: "aes128gcm", privateKey: co.ecdh, authSecret: co.auth }).toString("utf8")); }
        catch (e) { t.note(`couldn't decrypt the coordinator's stubbed push: ${String(e?.message ?? e).slice(0, 120)}`); }
        const nfNum = (await db.incidentReport.findUnique({ where: { id: iid2 }, select: { number: true } }))?.number ?? 0;
        t.ok(coPay?.title === "Notifiable incident" && coPay?.url === `/incidents/${iid2}` && coPay?.body === `Notifiable incident INC-${String(nfNum).padStart(4, "0")} - ${P.name} - dangerous incident (electric shock). Open the report.`, "the notifiable alert's words and where it opens", JSON.stringify(coPay));
        // The words on the phone (title + body) - not the JSON keys ("body" is one) - without the tagged project name.
        const coWords = `${coPay?.title ?? ""} ${coPay?.body ?? ""}`.split(P.name).join("");
        t.ok(!!coPay && noMoney(coWords) && !/tingle|lead|shock words|treatment|body|RC Hurt|secret/i.test(coWords), "...no health detail, no typed words, no money");
        // LOCK-SCREEN WORDING (Ilies, 9 Dec 2026: "serious incident"): a death never says "death" - the coordinator too.
        const toCoD = (res?.dthSeen ?? []).filter((s) => s.path === pathOf(coEp));
        let coD = null;
        try { coD = JSON.parse(createRequire(path.join(c.p.appDir, "package.json"))("http_ece").decrypt(Buffer.from(toCoD[0].body, "base64"), { version: "aes128gcm", privateKey: co.ecdh, authSecret: co.auth }).toString("utf8")); }
        catch (e) { t.note(`couldn't decrypt the coordinator's death push: ${String(e?.message ?? e).slice(0, 120)}`); }
        const dNum = (await db.incidentReport.findUnique({ where: { id: iid7 }, select: { number: true } }))?.number ?? 0;
        t.ok(coD?.title === "Serious incident" && coD?.body === `Serious incident INC-${String(dNum).padStart(4, "0")} - ${P.name}. Open the report.` && !/death/i.test(`${coD?.title} ${coD?.body}`.split(P.name).join("")),
          "a death: \"Serious incident INC-000N - <site>. Open the report.\" on the coordinator's phone - never \"death\"", JSON.stringify(coD));
        const offPaths = new Set((res?.offSeen ?? []).map((s) => s.path));
        t.ok(offPaths.has(pathOf(owEp)) && !offPaths.has(pathOf(diEp)) && !offPaths.has(pathOf(coEp)), "INCIDENT_NOTIFIABLE_ALERTS=off: back to the owner-only alert", JSON.stringify({ off: res?.nfOff }));
        let payload = null;
        try { payload = JSON.parse(createRequire(path.join(c.p.appDir, "package.json"))("http_ece").decrypt(Buffer.from(toOw[0].body, "base64"), { version: "aes128gcm", privateKey: ow.ecdh, authSecret: ow.auth }).toString("utf8")); }
        catch (e) { t.note(`couldn't decrypt the stubbed push: ${String(e?.message ?? e).slice(0, 120)}`); }
        t.ok(payload?.title === "Incident report sent" && payload?.url === `/incidents/${iid}` && payload?.body === `Incident report ${num1} sent - ${P.name} (${S.name})`, "the alert's words and where it opens", JSON.stringify(payload));
        // The project's and the supervisor's names carry a random tag (it could spell "w1" or "ply") - checked without them.
        // So does the incident's own id (in the url and the tag) - taken out too (6 Dec 2026: an id failed it intermittently).
        const words = JSON.stringify(payload ?? {}).split(P.name).join("").split(S.name).join("").split(String(iid)).join("");
        t.ok(!!payload && noMoney(words) && !/near miss|injury|treatment|stairs|ply|secret|W1/i.test(words), "no health detail and no money in the alert");

        const k = runChild("off", [
          `process.env.SITE_DOCS = "off";`,
          `const ctx = { params: Promise.resolve({ token: ${JSON.stringify(L.sup.secret)} }) };`,
          `const v = await import(${JSON.stringify(fileUrl("src/app/api/site/[token]/documents/route.ts"))});`,
          `const r = await import(${JSON.stringify(fileUrl("src/app/api/site/[token]/documents/records/route.ts"))});`,
          `const i = await import(${JSON.stringify(fileUrl("src/app/api/site/[token]/documents/incident/route.ts"))});`,
          `const m = await import(${JSON.stringify(fileUrl("src/app/api/site/[token]/documents/media/[op]/route.ts"))});`,
          `const h = await import(${JSON.stringify(fileUrl("src/app/api/site/[token]/route.ts"))});`,
          `const tk = await import(${JSON.stringify(fileUrl("src/app/api/site/[token]/documents/files/[id]/ticket/route.ts"))});`,
          `const dg = await import(${JSON.stringify(fileUrl("src/app/api/site/doc/[ticket]/route.ts"))});`,
          `const tkr = await tk.POST(new Request("http://x/", { method: "POST", body: "{}" }), { params: Promise.resolve({ token: ${JSON.stringify(L.sup.secret)}, id: ${JSON.stringify(planPId)} }) });`,
          `const dgr = await dg.GET(new Request("http://x/"), { params: Promise.resolve({ ticket: "x.y" }) });`,
          `const g = await v.GET(new Request("http://x/"), ctx); const p = await r.POST(new Request("http://x/", { method: "POST", body: "{}" }), ctx);`,
          `const ip = await i.POST(new Request("http://x/", { method: "POST", body: "{}" }), ctx);`,
          `const ms = await m.POST(new Request("http://x/", { method: "POST", body: "{}" }), { params: Promise.resolve({ token: ${JSON.stringify(L.sup.secret)}, op: "start" }) });`,
          `const home = await (await h.GET(new Request("http://x/"), ctx)).json();`,
          `const off = await import(${JSON.stringify(fileUrl("src/lib/siteDocs/office.ts"))});`,
          `const list = await off.officeProjects(); const one = await off.officeProject(${JSON.stringify(P.id)});`,
          `console.log("RESULT " + JSON.stringify({ tk: tkr.status, dg: dgr.status, g: g.status, gBody: await g.json(), p: p.status, ip: ip.status, ms: ms.status, homeHas: "siteDocs" in home, homePerson: home.person, office: { list: list.some((x) => x.id === ${JSON.stringify(P.id)}), one: one?.project?.id === ${JSON.stringify(P.id)} } })); process.exit(0);`,
        ]);
        t.ok(k?.g === 503 && k?.p === 503 && k?.ip === 503 && k?.ms === 503 && /switched off/.test(k?.gBody?.error ?? ""), "SITE_DOCS=off: the link routes 503 with plain words", JSON.stringify(k));
        t.ok(k?.homePerson === S.name && k?.homeHas === false, "...and the link's home has no Site documents tile");
        t.ok(k?.tk === 503 && k?.dg === 503, "SD-001: SITE_DOCS=off - a ticket can't be got (503) and a ticket address 503", JSON.stringify({ tk: k?.tk, dg: k?.dg }));
        t.ok(k?.office?.list === true && k.office.one === true, "...the office still reads", JSON.stringify(k?.office));
      } else t.block("no tsx in the candidate's node_modules - the alert and the kill switch couldn't be run");

      // ---- source: the tile ----
      const src = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };
      t.ok(/info\.siteDocs && \(info\.kind === "SUPERVISOR" \|\| info\.kind === "HANDOVER"\)/.test(src("src/app/site/[token]/page.tsx")), "the tile shows on supervisor and hand-over links only (source)");
      t.ok(/<SiteDocsCard \/>/.test(src("src/app/coordinator/page.tsx")) && /api\/site-documents\/files/.test(src("src/components/siteDocs/UploadForm.tsx")), "the Site documents card (upload) on the coordinator's dashboard (source)");
      t.ok(src("src/components/site/IncidentForm.tsx").includes("MANAGEMENT_PROMPT") && src("src/lib/siteDocs/rules.ts").includes("This may be a notifiable incident. Call management now - management notifies SafeWork. Don't disturb the site until management says so.") && !/13 ?10 ?50/.test(src("src/components/site/IncidentForm.tsx") + src("src/lib/siteDocs/rules.ts")), "the red box: call management; no SafeWork phone number on the link (source)");
      t.ok(src("src/components/incidents/Incidents.tsx").includes("Old form - not classed under the law; reclassify to confirm.") && !src("src/components/incidents/Incidents.tsx").includes("SAFEWORK_PROMPT_OLD_FORM"), "IL-002: an old-form report carries no SafeWork wording (source)");
      t.ok(src("src/components/site/IncidentForm.tsx").includes("{notifiable && (") && src("src/components/site/IncidentForm.tsx").includes("classifyIncident("), "the phone shows the box only when the law classes it notifiable (source)");

      // ---- (11) ----
      const bad = seen.filter(([, text]) => !noMoney(text));
      t.ok(bad.length === 0, "no dollar figure in any link reply", bad.map(([w]) => w).join(", "));
      t.ok(net() === net0, "no outbound call");
    } finally {
      await db.siteLink.updateMany({ where: { id: { in: made.links } }, data: { revokedAt: new Date() } }).catch(() => {});
      await db.resource.updateMany({ where: { id: { in: made.people } }, data: { active: false } }).catch(() => {});
      await db.project.updateMany({ where: { id: { in: made.projects } }, data: { status: "COMPLETED" } }).catch(() => {});
    }
  },
};
