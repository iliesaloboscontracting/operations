// "Send to client to sign" (Ilies, 16 Dec 2026: "i need a way to send variation dockets to clients to sign ... they sign and the
// links closes"; "i want the ability to send to client from the office as well. myself and alex"; a "Don't agree" button;
// photos "an option"; no counter-sign path; then the same day "no signature require from office" - an office send has no
// Lobos signature; and VSL-001..VSL-010, Ilies "Approve all").
//   (1) A supervisor's link sends two of its OPEN drafts of one project, signing for Lobos: 201 with a /site/vsign/<43> address
//       (only its sha256 kept), 7 days; refused with nothing made: drafts of two projects, an unfinished draft, a stale
//       version, no Lobos signature, a driver / poster / switched-off link, another supervisor's draft.
//   (2) The lock: while a draft is on a live link, save / discard / the ordinary Send 409 with the words, and a second link
//       for it 409.
//   (3) The client's page (no login): the dockets - no internal ids, no money, a mark each; a made-up or malformed address 404;
//       photos only when ticked, through a 10-minute ticket (a forged ticket 404).
//   (4) The client signs one: a missing tick / a signature identical to the Lobos one / no mark 400, a different mark 409;
//       then 201 with a V-number straight away - both signatures (the Lobos one = the link's), the draft SENT with it,
//       VariationDocketForm vsign-<item>, the office docket page's remote record; signing it again 409.
//   (5) "Don't agree" on the other: 200, its draft OPEN again (saves), and with nothing waiting the link closes - the page
//       then shows only its state and every write 409.
//   (6) The office: the owner and the COORDINATOR send - no pad, no position, no Lobos signature (anything sent for them is
//       ignored), kept as OFFICE with the login's name and the sender's address (createdIp); MANAGER, ADMIN, the Building
//       Agent, VIEWER, DIRECTOR 403, no login 401; the client signs -> the docket has the CUSTOMER signature only, no LOBOS
//       row, and says "Sent from the office by <name> - no Lobos signature"; the unsigned list shows the link and the sender.
//   (7) Cancel: a reason needed; another supervisor 404; the owner cancels; the page shows CANCELLED only, writes 409, the
//       draft unlocked; a second cancel 409; MANAGER, ADMIN, DIRECTOR and the Building Agent 403 on the office cancel.
//   (8) Expired: a link past its 7 days shows EXPIRED only, writes 409, the draft unlocked.
//   (9) Caps: 30 links a sender a Sydney day (the 31st 429), the client's page 60 reads a minute a link (429), a sign body
//       over 400 KB 413.
//  (10) In a tsx child (stub push host, throwaway VAPID keys - nothing leaves the machine): "Don't agree" alerts the
//       supervisor link that may finish the draft, the owner and the coordinator - "Client didn't agree to a variation
//       docket - <project>", never the reason; the kill switches VARIATION_SIGN_LINKS=off and VARIATION_DOCKETS=off -> 503;
//       VSL-003: with the links switched off a draft that is on a live link saves (not locked), and once they're back on the
//       client's sign on the old link is 409.
//  (11) No dollar figure in any link or client reply; no outbound call.
// WRITES on the test copy: made-up people, two projects with a job today each, links, drafts, sign links and dockets (kept -
// append-only), one media row, test push devices. Links revoked and people switched off at the end.
import { execFileSync } from "node:child_process";
import { createECDH, createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const CHROME_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAQCAYAAABQrvyxAAABAElEQVR4AdSU0Q2DIBRFXzqIMziAMziAiziD/07iJM7gAK7Q9jS5BBpTqQJRE3L1AXIOUR7Pm18Pu/mVVGBZFqOV3JMkAkAPw2B1XbvGM/XcMqcEAAS0foOTgvXr6qOm/pR5SAAYgAUnoL7vbRxHa5pGpc8npbEaz3w34OTNXwIsLBhSawO+rquRXdfZNE02z3MRmSiBGHDJKKuqshIyPwWOgEvAz5wymwKpwH0J3aeWCQRygkvAzxQygYBOCS3CT6mfU7VcGSvTtm2A4ATYfV5Cb0lw1vtucOwdAJrjBJjE8VdqxwWwl3D5MhzP1DTPCVDwO3i+WtviCwSuBhzD8wIAAP//z7+xigAAAAZJREFUAwDlCsFw2LDIgQAAAABJRU5ErkJggg==";
const WITH_CLIENT = "This docket is with the client to sign – cancel the link to change it";
const OFFICE_NO = ["MANAGER", "ADMIN", "OPS_AI", "VIEWER", "DIRECTOR"];
const netLines = (c) => { try { return readFileSync(c.p.netLog, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };

export default {
  id: "variation-sign-link",
  title: "Variation dockets - send to client to sign: one-off link (hash only, 7 days), Lobos signs first (site or office: owner + coordinator only), drafts locked while out, client signs -> docket straight away / Don't agree -> draft back, closes when done, cancel, expiry, caps, alert, kill switches, no $",
  writes: true, timeoutMs: 600_000,
  applies: (c) => c.hasPath("src/lib/variations/signLinks.ts") || "needs lib/variations/signLinks.ts",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    if (!db.variationSignRequest) return t.block("no VariationSignRequest table - schema not pushed");
    for (const k of ["OWNER", "COORDINATOR", ...OFFICE_NO]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const net0 = netLines(c);
    const tag = Date.now().toString(36);
    const made = { people: [], links: [], projects: [] };
    const seen = [];
    const keep = (what, text) => { seen.push([what, text]); let j = null; try { j = JSON.parse(text); } catch { /* */ } return j; };
    const call = async (method, link, rest, body) => {
      const r = await c.req(method, c.site(link, rest), null, body);
      const text = await r.text().catch(() => "");
      return { status: r.status, body: keep(`${method} ${rest}`, text), text };
    };
    const secretOf = (url) => (url ?? "").split("/site/vsign/")[1] ?? "";
    const client = async (method, secret, body, rest = "") => {
      const r = await c.req(method, `/api/site/vsign/${secret}${rest}`, null, body);
      const text = await r.text().catch(() => "");
      return { status: r.status, body: keep(`client ${method}`, text), text, headers: r.headers };
    };
    try {
      // ---- seed ----
      const mk = async (name, extra = {}) => { const r = await db.resource.create({ data: { name: `${name} ${tag}`, type: "PERSONNEL", category: "Site Manager", role: "Supervisor", status: "AVAILABLE", ...extra } }); made.people.push(r.id); return r; };
      const S = await mk("RC Vsign super S"), S2 = await mk("RC Vsign super S2"), D = await mk("RC Vsign driver D", { category: "Labourer", role: "Driver" });
      const P = await db.project.create({ data: { name: `RC Vsign job ${tag}`, status: "ACTIVE", client: "RC Builder $900 Pty", address: "2 Test St Mascot", jobNo: "26_998" } });
      const Q = await db.project.create({ data: { name: `RC Vsign other ${tag}`, status: "ACTIVE" } });
      made.projects.push(P.id, Q.id);
      const day = new Date(`${c.today}T00:00:00.000Z`);
      const J = await db.job.create({ data: { projectId: P.id, title: P.name, date: day, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const JQ = await db.job.create({ data: { projectId: Q.id, title: Q.name, date: day, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
      const J2 = await db.job.create({ data: { projectId: P.id, title: P.name, date: day, shift: "NIGHT", status: "ACTIVE", startTime: "7pm", endTime: "3am" } });
      for (const [jobId, resourceId] of [[J.id, S.id], [JQ.id, S.id], [J2.id, S2.id]]) await db.assignment.create({ data: { jobId, resourceId, role: "Supervisor" } });
      const L = {
        sup: await makeLink(db, "SUPERVISOR", S.id), sup2: await makeLink(db, "SUPERVISOR", S2.id),
        driver: await makeLink(db, "DRIVER", D.id), poster: await makeLink(db, "POSTER", null, { projectId: P.id }),
        off: await makeLink(db, "SUPERVISOR", S.id, { revokedAt: new Date() }),
      };
      for (const l of Object.values(L)) made.links.push(l.id);
      const full = (jobId, x = {}) => ({
        jobId, formKey: `rc-vs-${tag}-${randomBytes(6).toString("hex")}`, ticks: ["VARIATION"], otherText: "",
        tasks: [{ description: `RC extra wall ${tag}`, men: 2, start: "07:00", finish: "09:00" }], items: [{ quantity: 1, unit: "LOADS", type: "Mixed waste", comment: "" }],
        note: "Gate 2", photoIds: [], customerName: "", customerPosition: "", lobosPosition: "Site supervisor", ...x,
      });
      const draft = async (link, body) => { const r = await call("POST", link, "/variation/drafts", body); return r.body?.draft ?? null; };
      const dRow = (id) => db.variationDraft.findUnique({ where: { id: id ?? "-" } });
      // a docket photo (the local fake bucket's row only - the client's page gets a ticket for it)
      const photo = await db.mediaObject.create({ data: { area: "VARIATION", kind: "PHOTO", mime: "image/jpeg", bytes: 1000, objectKey: `VARIATION/rc/${tag}-${randomBytes(4).toString("hex")}.jpg`, state: "READY", siteLinkId: L.sup.id, jobId: J.id } });
      const A = await draft(L.sup, full(J.id, { photoIds: [photo.id] }));
      const B = await draft(L.sup, full(J.id, { note: "Second one" }));
      const C = await draft(L.sup, full(JQ.id));
      const E = await draft(L.sup, { jobId: J.id, formKey: `rc-vs-${tag}-empty0000001` });
      const X = await draft(L.sup2, full(J2.id));
      t.ok(!!A && !!B && !!C && !!E && !!X, "five drafts saved (four of S's, one of S2's)", JSON.stringify([A?.id, B?.id, C?.id, E?.id, X?.id]));
      const pick = (...ds) => ds.map((d) => ({ id: d.id, version: d.version }));
      const sendL = (link, drafts, x = {}) => call("POST", link, "/variation/sign-links", { drafts, includePhotos: false, lobosPosition: "Site supervisor", lobosSignature: CHROME_PNG, ...x });
      const reqs = () => db.variationSignRequest.count();

      // ---- (1) send from the phone ----
      const r0 = await reqs();
      const refused = [
        ["two projects on one link", L.sup, pick(A, C), {}, 400],
        ["an unfinished draft", L.sup, pick(E), {}, 400],
        ["a stale version", L.sup, [{ id: A.id, version: A.version + 5 }], {}, 409],
        ["no Lobos signature", L.sup, pick(A), { lobosSignature: "" }, 400],
        ["no position", L.sup, pick(A), { lobosPosition: "" }, 400],
        ["a driver link", L.driver, pick(A), {}, 404],
        ["a poster link", L.poster, pick(A), {}, 404],
        ["a switched-off link", L.off, pick(A), {}, 404],
        ["another supervisor's draft", L.sup2, pick(A), {}, 404],
      ];
      for (const [name, link, drafts, x, want] of refused) t.status((await sendL(link, drafts, x)).status, want, `send refused: ${name}`);
      t.ok(/one project/.test((await sendL(L.sup, pick(A, C))).body?.error ?? ""), "the one-project words");
      t.ok((await reqs()) === r0, "nothing made by a refused send");
      const s1 = await sendL(L.sup, pick(A, B), { includePhotos: true });
      t.status(s1.status, 201, "the supervisor sends two dockets of one project to the client");
      const sec1 = secretOf(s1.body?.url);
      t.ok(/^[A-Za-z0-9_-]{43}$/.test(sec1) && s1.body?.dockets === 2, "a /site/vsign/<43-character secret> address for 2 dockets", s1.body?.url?.replace(sec1, "<secret>"));
      const q1 = await db.variationSignRequest.findFirst({ where: { tokenHash: createHash("sha256").update(sec1).digest("hex") }, include: { items: { orderBy: { n: "asc" } } } });
      t.ok(!!q1 && q1.createdKind === "LINK" && q1.createdById === S.id && q1.lobosName === S.name && q1.createdLinkId === L.sup.id, "kept as the supervisor's link, signed for Lobos by them");
      t.ok(!!q1 && !JSON.stringify({ ...q1, lobosPng: null }).includes(sec1), "only the address's sha256 is kept");
      t.ok(!!q1 && Math.abs(q1.expiresAt.getTime() - q1.createdAt.getTime() - 7 * 86_400_000) < 1000, "7 days");
      t.ok(q1?.items.length === 2 && q1.items.every((i) => createHash("sha256").update(i.snapshot).digest("hex") === i.snapshotSha256 && !/iVBOR|signature/i.test(i.snapshot)), "each docket's snapshot and its sha256 - no signature in it");
      const aRow = await dRow(A.id);
      t.ok(aRow?.status === "OPEN" && aRow.version === A.version + 1 && q1?.items[0].draftVersion === aRow.version, "the draft is claimed (its version moves on), still OPEN");

      // ---- (2) the lock ----
      const sv = await call("POST", L.sup, `/variation/drafts/${A.id}`, { ...full(J.id), version: aRow.version });
      t.ok(sv.status === 409 && sv.body?.error === WITH_CLIENT, "lock: saving it 409 with the words", `${sv.status} ${sv.body?.error}`);
      t.status((await call("POST", L.sup, `/variation/drafts/${A.id}/discard`, { version: aRow.version })).status, 409, "lock: discarding it");
      const os = await call("POST", L.sup, "/variation", { ...full(J.id), customerName: "Sam", customerSignature: PNG, lobosSignature: CHROME_PNG, draftId: A.id, draftVersion: aRow.version, signedMark: "x" });
      t.status(os.status, 409, "lock: the ordinary Send");
      t.status((await sendL(L.sup, [{ id: A.id, version: aRow.version }])).status, 409, "lock: a second link for it");

      // ---- (3) the client's page ----
      t.status((await client("GET", "x".repeat(43))).status, 404, "a made-up address");
      t.status((await client("GET", "short")).status, 404, "a malformed address");
      const g1 = await client("GET", sec1);
      t.status(g1.status, 200, "the client opens the link (no login)");
      const pg = g1.body?.page;
      t.ok(/no-store/.test(g1.headers.get("cache-control") ?? ""), "never cached");
      t.ok(pg?.state === "OPEN" && pg.dockets?.length === 2 && pg.project === P.name && pg.lobos?.name === S.name, "both dockets, the project and who signed for Lobos", JSON.stringify({ s: pg?.state, n: pg?.dockets?.length }));
      t.ok(!!pg && !g1.text.includes(A.id) && !g1.text.includes(J.id) && !g1.text.includes(P.id) && !g1.text.includes(photo.id) && !g1.text.includes(S.id), "no internal ids on the client's page");
      t.ok(!!pg && !g1.text.includes("$") && /RC Builder/.test(pg.client ?? ""), "no money (the $ in the client's name taken out)");
      t.ok(pg?.dockets?.[0]?.supervisor === S.name && pg.dockets[0].tasks?.[0]?.hours === 4 && /^[0-9a-f]{64}$/.test(pg.dockets[0].mark ?? ""), "the supervisor, the task hours (2 men x 2 h) and a mark", JSON.stringify(pg?.dockets?.[0]?.tasks));
      const ph = pg?.dockets?.[0]?.photos?.[0] ?? "";
      t.ok(/^\/api\/site\/vsign\/photo\//.test(ph) && pg.dockets[1].photos.length === 0, "photos ticked: a ticket address for the docket that has one");
      t.status((await c.req("GET", ph, null)).status, [302, 307], "the photo ticket opens the photo");
      t.status((await c.req("GET", `/api/site/vsign/photo/${"A".repeat(30)}.${"B".repeat(22)}`, null)).status, 404, "a forged photo ticket");

      // ---- (4) the client signs docket 1 ----
      const signBody = (n, x = {}) => ({ action: "SIGN", n, mark: pg.dockets[n - 1].mark, name: "Sam Builder", position: "Site manager", ack: true, signature: PNG, ...x });
      const dk0 = await db.variationDocket.count();
      t.status((await client("POST", sec1, signBody(1, { ack: false }))).status, 400, "sign: the 'I have read it' tick missing");
      t.status((await client("POST", sec1, signBody(1, { signature: CHROME_PNG }))).status, 400, "sign: the same picture as the Lobos signature");
      t.status((await client("POST", sec1, signBody(1, { mark: undefined }))).status, 400, "sign: no mark");
      t.status((await client("POST", sec1, signBody(1, { mark: "b".repeat(64) }))).status, 409, "sign: a different mark (the page is out of date)");
      t.status((await client("POST", sec1, signBody(1, { name: "Sam $500" }))).status, 400, "sign: money in the name");
      t.ok((await db.variationDocket.count()) === dk0, "nothing made by those");
      const sg = await client("POST", sec1, signBody(1));
      t.status(sg.status, 201, "the client signs docket 1");
      t.ok(/^V-\d{4,}$/.test(sg.body?.signed ?? ""), "it gets a V-number straight away", sg.body?.signed);
      t.status((await client("POST", sec1, signBody(1))).status, 409, "signing it again");
      const it1 = await db.variationSignRequestItem.findFirst({ where: { requestId: q1.id, n: 1 } });
      const dk1 = await db.variationDocket.findUnique({ where: { id: it1?.docketId ?? "-" }, include: { signatures: true, tasks: true } });
      const sigOf = (role) => dk1?.signatures.find((s) => s.role === role);
      t.ok(!!dk1 && sigOf("CUSTOMER")?.sha256 === it1.clientSha256 && sigOf("LOBOS")?.sha256 === q1.lobosSha256 && dk1.customerName === "Sam Builder" && dk1.lobosName === S.name, "the docket has both signatures - the client's and the link's Lobos one");
      t.ok(!!dk1 && dk1.jobId === J.id && dk1.siteLinkId === L.sup.id && dk1.resourceId === S.id && dk1.tasks.length === 1 && JSON.parse(dk1.photoIds).includes(photo.id), "on the draft's job, under the supervisor, with the snapshot's tasks and photo");
      const a2 = await dRow(A.id);
      t.ok(a2?.status === "SENT" && a2.docketId === dk1?.id, "the draft is SENT with its docket");
      t.ok(!!(await db.variationDocketForm.findUnique({ where: { formKey: `vsign-${it1?.id}` } })), "the docket's form mark (vsign-<item>)");
      t.ok(!!it1?.signedAt && it1.clientName === "Sam Builder" && it1.clientPosition === "Site manager", "the answer kept on the link: name, position, when");
      const od = await c.json(`/api/variations/${dk1?.id}`, "MANAGER");
      const rem = od.body?.docket?.remote ?? od.body?.remote;
      t.ok(rem?.lobosWhere === "SITE" && rem.lobosName === S.name && !!rem.clientSignedAt && rem.photosShown === true, "the office docket: signed remotely by link, Lobos signed on site", JSON.stringify(rem));

      // ---- (5) "Don't agree" on docket 2 ----
      const dec = { action: "DECLINE", n: 2, mark: pg.dockets[1].mark };
      t.status((await client("POST", sec1, { ...dec, reason: "no" })).status, 400, "decline: too short");
      t.status((await client("POST", sec1, { ...dec, reason: "Should be $300" })).status, 400, "decline: an amount");
      const dc = await client("POST", sec1, { ...dec, reason: `Hours are wrong ${tag}` });
      t.ok(dc.status === 200 && dc.body?.declined === true, "the client doesn't agree with docket 2", `${dc.status}`);
      const b2 = await dRow(B.id);
      t.ok(b2?.status === "OPEN" && b2.docketId === null, "its draft is OPEN again");
      t.status((await call("POST", L.sup, `/variation/drafts/${B.id}`, { ...full(J.id, { note: "Fixed hours" }), version: b2.version })).status, 200, "...and can be saved again");
      t.ok(!!(await db.variationSignRequest.findUnique({ where: { id: q1.id } }))?.closedAt, "nothing left waiting - the link closed");
      const gc = await client("GET", sec1);
      t.ok(gc.body?.page?.state === "CLOSED" && gc.body.page.dockets.length === 0 && gc.body.page.project === "", "a closed link shows only its state");
      t.status((await client("POST", sec1, { ...dec, reason: "again please" })).status, 409, "writes on a closed link");
      const lst = (await call("GET", L.sup, "/variation/drafts")).body;
      const bRowList = lst?.rows?.find((r) => r.id === B.id);
      t.ok(bRowList?.signLink?.state === "DECLINED" && bRowList.signLink.reason === `Hours are wrong ${tag}`, "the phone's list shows what the client said", JSON.stringify(bRowList?.signLink));

      // ---- (6) the office ----
      const B3 = await dRow(B.id);
      // "no signature require from office" (Ilies, 16 Dec 2026): no pad, no position.
      const sendO = (who, drafts, x = {}) => c.req("POST", "/api/variations/sign-links", who, { drafts, includePhotos: false, ...x });
      t.status(await sendO(null, pick(B3)), 401, "office send: no login");
      for (const k of OFFICE_NO) t.status(await sendO(k, pick(B3)), 403, `office send: ${k}`);
      t.status((await c.req("GET", "/api/variations/sign-links", "OWNER")).status, 405, "no list here (POST only)");
      t.status(await sendO("COORDINATOR", []), 400, "office send: nothing ticked");
      const os1 = await sendO("COORDINATOR", pick(B3), { lobosPosition: "Ignored", lobosSignature: CHROME_PNG });
      const osb = await os1.json().catch(() => null);
      t.status(os1.status, 201, "the coordinator sends a draft to the client from the office - no pad needed");
      const sec2 = secretOf(osb?.url);
      const q2 = await db.variationSignRequest.findFirst({ where: { tokenHash: createHash("sha256").update(sec2).digest("hex") } });
      const coName = (await db.user.findUnique({ where: { id: c.users.COORDINATOR.id }, select: { name: true } }))?.name;
      t.ok(q2?.createdKind === "OFFICE" && q2.createdById === c.users.COORDINATOR.id && q2.createdByName === coName && q2.lobosName === null && q2.lobosPosition === null && q2.lobosPng === null && q2.lobosSha256 === null, "kept as an office send - the coordinator's name, no Lobos signature or position (what was sent for them ignored)");
      const ul = await c.json("/api/variations/drafts", "COORDINATOR");
      const ulRow = (await c.json(`/api/variations/drafts/${B.id}`, "COORDINATOR")).body?.draft; // other checks' drafts may fill the first page
      t.ok(ulRow?.signLink?.state === "WITH_CLIENT" && ulRow.signLink.fromOffice === true && ul.body?.signer === coName && ul.body?.signLinks === true, "the unsigned list: With client, sent from the office; the signer is the login", JSON.stringify(ulRow?.signLink));
      const g2 = (await client("GET", sec2)).body?.page;
      const so = await client("POST", sec2, { action: "SIGN", n: 1, mark: g2?.dockets?.[0]?.mark, name: "Pat Builder", position: "PM", ack: true, signature: PNG });
      t.status(so.status, 201, "the client signs the office's link");
      const it2 = await db.variationSignRequestItem.findFirst({ where: { requestId: q2?.id ?? "-" } });
      const od2 = await c.json(`/api/variations/${it2?.docketId}`, "OWNER");
      const rem2 = od2.body?.docket?.remote ?? od2.body?.remote;
      t.ok(rem2?.lobosWhere === "OFFICE" && rem2.noLobosSignature === true && rem2.sentBy === coName, "the docket says it was sent from the office by whom, no Lobos signature", JSON.stringify(rem2));
      t.ok(od2.body?.docket?.signatures?.customer === true && od2.body?.docket?.signatures?.lobos === false, "the office page: the client's signature only", JSON.stringify(od2.body?.docket?.signatures));
      t.ok(/^Sent from the office by .+ - no Lobos signature$/.test((await c.json("/api/variations", "OWNER")).body?.rows?.find((r) => r.id === it2?.docketId)?.supervisor ?? ""), "the Variations list: Sent from the office by <name> - no Lobos signature");
      const dk2 = await db.variationDocket.findUnique({ where: { id: it2?.docketId ?? "-" }, include: { signatures: true } });
      t.ok(dk2?.resourceId === S.id && dk2.lobosName === coName && dk2.lobosPosition === null && (await dRow(B.id))?.status === "SENT", "the docket stays under the supervisor; the office person is its Lobos name; the draft SENT");
      t.ok(dk2?.signatures.length === 1 && dk2.signatures[0].role === "CUSTOMER", "one signature - the client's; no LOBOS row", JSON.stringify(dk2?.signatures.map((x) => x.role)));
      t.status((await c.req("GET", `/api/variations/${dk2?.id}/signature/lobos`, "OWNER")).status, 404, "no Lobos signature image to serve");
      t.status((await c.req("GET", `/api/variations/${dk2?.id}/signature/customer`, "OWNER")).status, 200, "the client's signature image");

      // ---- (7) cancel ----
      const C1 = await dRow(C.id);
      const s3 = await sendL(L.sup, pick(C1));
      const sec3 = secretOf(s3.body?.url);
      const q3 = await db.variationSignRequest.findFirst({ where: { tokenHash: createHash("sha256").update(sec3).digest("hex") } });
      t.status(s3.status, 201, "a link for the other project's draft");
      t.status((await call("POST", L.sup, `/variation/sign-links/${q3?.id}/cancel`, { reason: "x" })).status, 400, "cancel: a reason needed");
      t.status((await call("POST", L.sup2, `/variation/sign-links/${q3?.id}/cancel`, { reason: "not mine" })).status, 404, "cancel: another supervisor");
      for (const k of ["MANAGER", "ADMIN", "DIRECTOR", "OPS_AI"]) t.status((await c.req("POST", `/api/variations/sign-links/${q3?.id}/cancel`, k, { reason: "Needs a change" })).status, 403, `cancel in the office: ${k}`);
      t.status((await c.req("POST", `/api/variations/sign-links/${q3?.id}/cancel`, "OWNER", { reason: "Needs a change" })).status, 200, "the owner cancels it");
      t.status((await c.req("POST", `/api/variations/sign-links/${q3?.id}/cancel`, "OWNER", { reason: "Needs a change" })).status, 409, "a second cancel");
      const gx = (await client("GET", sec3)).body?.page;
      t.ok(gx?.state === "CANCELLED" && gx.dockets.length === 0, "a cancelled link shows only its state");
      t.status((await client("POST", sec3, { action: "DECLINE", n: 1, mark: "c".repeat(64), reason: "too late now" })).status, 409, "writes on a cancelled link");
      const c2 = await dRow(C.id);
      t.status((await call("POST", L.sup, `/variation/drafts/${C.id}`, { ...full(JQ.id, { note: "Changed after cancel" }), version: c2.version })).status, 200, "the draft unlocked - it saves");

      // ---- (8) expired ----
      const C3 = await dRow(C.id);
      const s4 = await sendL(L.sup, pick(C3));
      const sec4 = secretOf(s4.body?.url);
      await db.variationSignRequest.updateMany({ where: { tokenHash: createHash("sha256").update(sec4).digest("hex") }, data: { expiresAt: new Date(Date.now() - 60_000) } });
      const ge = (await client("GET", sec4)).body?.page;
      t.ok(ge?.state === "EXPIRED" && ge.dockets.length === 0, "a link past its 7 days shows only that it ran out");
      t.status((await client("POST", sec4, { action: "DECLINE", n: 1, mark: "c".repeat(64), reason: "too late now" })).status, 409, "writes on an expired link");
      const c4 = await dRow(C.id);
      t.status((await call("POST", L.sup, `/variation/drafts/${C.id}`, { ...full(JQ.id), version: c4.version })).status, 200, "the draft unlocked once it ran out");
      t.ok((await call("GET", L.sup, "/variation/drafts")).body?.rows?.find((r) => r.id === C.id)?.signLink?.state === "EXPIRED", "the phone's list says it ran out");

      // ---- (9) caps ----
      t.status((await c.req("POST", `/api/site/vsign/${sec3}`, null, { action: "SIGN", n: 1, mark: "d".repeat(64), name: "Big", position: "Big", ack: true, signature: "data:image/png;base64," + "A".repeat(420 * 1024) })).status, 413, "a sign body over 400 KB");
      let reads = 0;
      for (let i = 0; i < 61; i++) reads = (await c.req("GET", `/api/site/vsign/${sec3}`, null)).status;
      t.status(reads, 429, "the client's page: 60 reads a minute a link");
      const lp = Buffer.from(CHROME_PNG.slice(22), "base64");
      for (let i = 0; i < 30; i++) await db.variationSignRequest.create({ data: { tokenHash: createHash("sha256").update(`rc-${tag}-${i}`).digest("hex"), projectKey: P.id, projectId: P.id, projectName: P.name, createdKind: "LINK", createdById: S2.id, createdByName: S2.name, createdLinkId: L.sup2.id, createdLinkKind: "SUPERVISOR", lobosName: S2.name, lobosPng: lp, lobosBytes: lp.length, lobosSha256: "e".repeat(64), expiresAt: new Date(Date.now() + 86_400_000), cancelledAt: new Date(), cancelReason: "rc cap" } });
      const capped = await sendL(L.sup2, pick(X));
      t.ok(capped.status === 429 && /30 links/.test(capped.body?.error ?? ""), "the 31st link of a sender's day 429", `${capped.status}`);

      // ---- (10) the decline alert + kill switches (tsx child, stub push host) ----
      // VSL-003: C on a fresh live link - the child switches the links off, saves C (not locked), then signs on the old link (409).
      const C5 = await dRow(C.id);
      const s5 = await sendL(L.sup, pick(C5));
      const sec5 = secretOf(s5.body?.url);
      t.status(s5.status, 201, "VSL-003: a fresh link for C");
      const c5Locked = await call("POST", L.sup, `/variation/drafts/${C.id}`, { ...full(JQ.id), version: (await dRow(C.id)).version });
      t.status(c5Locked.status, 409, "VSL-003: with the links on, C is locked");
      const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
      const guard = path.join(c.p.appDir, "scripts", "release-check", "lib", "outbound-guard.cjs");
      const fileUrl = (rel) => "file:///" + path.join(c.p.appDir, ...rel.split("/")).split(path.sep).join("/").replace(/\[/g, "%5B").replace(/\]/g, "%5D");
      if (existsSync(tsxCli) && c.p.files) {
        const sub = () => { const ecdh = createECDH("prime256v1"); ecdh.generateKeys(); return { ecdh, auth: randomBytes(16), keys: { p256dh: ecdh.getPublicKey().toString("base64url") } }; };
        const ep = (who) => `https://fcm.googleapis.com/fcm/send/rc-vs-${who}-${tag}-${randomBytes(6).toString("hex")}`;
        const co = sub(), ow = sub(), su = sub(), coEp = ep("coord"), owEp = ep("owner"), adEp = ep("admin"), suEp = ep("sup"), s2Ep = ep("sup2");
        const reg = (who, e, s) => c.post("/api/push", who, { subscription: { endpoint: e, keys: { p256dh: s.keys.p256dh, auth: s.auth.toString("base64url") } }, label: "RC vsign" });
        t.status(await reg("COORDINATOR", coEp, co), 200, "the coordinator turns on alerts");
        t.status(await reg("OWNER", owEp, ow), 200, "the owner turns on alerts");
        t.status(await reg("ADMIN", adEp, sub()), 200, "another Admin turns on alerts");
        await db.siteLinkPushDevice.create({ data: { siteLinkId: L.sup.id, endpoint: suEp, p256dh: su.keys.p256dh, auth: su.auth.toString("base64url") } });
        const s2s = sub();
        await db.siteLinkPushDevice.create({ data: { siteLinkId: L.sup2.id, endpoint: s2Ep, p256dh: s2s.keys.p256dh, auth: s2s.auth.toString("base64url") } });
        const script = path.join(c.p.files, `rc127-${tag}.mts`);
        writeFileSync(script, [
          `import https from "node:https";`, `import { EventEmitter } from "node:events";`, `import { createRequire } from "node:module";`,
          `const req = createRequire(${JSON.stringify(path.join(c.p.appDir, "package.json"))});`,
          `const keys = req("web-push").generateVAPIDKeys(); process.env.VAPID_PUBLIC_KEY = keys.publicKey; process.env.VAPID_PRIVATE_KEY = keys.privateKey; process.env.VAPID_SUBJECT = "mailto:release-check@example.test";`,
          `const seen = [];`,
          `https.request = (opts, cb) => { const r = new EventEmitter(); const chunks = []; r.write = (b) => { chunks.push(Buffer.from(b)); return true; }; r.destroy = () => {}; r.setTimeout = () => r;`,
          `  r.end = () => { seen.push({ host: opts.hostname, path: opts.path, body: Buffer.concat(chunks).toString("base64") }); const res = new EventEmitter(); res.statusCode = 201; res.headers = {}; cb(res); process.nextTick(() => res.emit("end")); }; return r; };`,
          `const m = await import(${JSON.stringify(fileUrl("src/lib/variations/signLinks.ts"))});`,
          `const a = await m.alertDeclined(${JSON.stringify(C.id)}, ${JSON.stringify(P.name)});`,
          `process.env.VARIATION_SIGN_LINKS = "off";`,
          `const off1 = await m.clientPage(${JSON.stringify(sec3)}); const off2 = await m.clientAct(${JSON.stringify(sec3)}, {}, null);`,
          `const n1 = seen.length; const quiet = await m.alertDeclined(${JSON.stringify(C.id)}, "x"); const n2 = seen.length;`,
          `process.env.VARIATION_SIGN_LINKS = ""; process.env.VARIATION_DOCKETS = "off"; const off3 = await m.clientPage(${JSON.stringify(sec3)});`,
          `process.env.VARIATION_DOCKETS = ""; process.env.VARIATION_SIGN_LINKS = "off";`,
          `const st = await import(${JSON.stringify(fileUrl("src/lib/variations/store.ts"))}); const dr = await import(${JSON.stringify(fileUrl("src/lib/variations/drafts.ts"))});`,
          `const lk = await st.resolveVariationLink(${JSON.stringify(L.sup.secret)}); const pr = await import(${JSON.stringify(fileUrl("src/lib/prisma.ts"))});`,
          `const ver = (await pr.prisma.variationDraft.findUnique({ where: { id: ${JSON.stringify(C.id)} } })).version;`,
          `const offSave = lk ? await dr.saveDraft(lk, ${JSON.stringify(C.id)}, { ...${JSON.stringify(full(JQ.id, { note: "Saved while links were off" }))}, version: ver }) : { error: "no link" };`,
          `process.env.VARIATION_SIGN_LINKS = "";`,
          `const pg5 = await m.clientPage(${JSON.stringify(sec5)}); const mk5 = pg5?.page?.dockets?.[0]?.mark ?? "";`,
          `const onSign = await m.clientAct(${JSON.stringify(sec5)}, { action: "SIGN", n: 1, mark: mk5, name: "Late Signer", position: "PM", ack: true, signature: ${JSON.stringify(PNG)} }, null);`,
          `const offSaveOk = !!offSave && !("error" in offSave);`,
          `console.log("RESULT " + JSON.stringify({ a, off1, off2, off3, n1, n2, quiet, seen, offSaveOk, offSaveErr: offSave?.error ?? null, onSign: { status: onSign?.status ?? 200, error: onSign?.error ?? null } })); process.exit(0);`,
        ].join("\n"));
        let out = "";
        try { out = execFileSync(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env: { ...process.env, ...(c.childEnv ?? {}), NODE_OPTIONS: `--require ${JSON.stringify(guard)}`, RELEASE_CHECK_NET_LOG: c.p.netLog }, encoding: "utf8", timeout: 120_000 }); }
        catch (e) { out = String(e?.stdout ?? "") + String(e?.stderr ?? ""); }
        let res = null; try { res = JSON.parse(out.split("\n").find((l) => l.startsWith("RESULT "))?.slice(7) ?? "null"); } catch { /* below */ }
        const pathOf = (e) => new URL(e).pathname;
        const to = (e) => (res?.seen ?? []).filter((s) => s.path === pathOf(e));
        t.ok(!!res && to(coEp).length === 1 && to(owEp).length === 1 && to(suEp).length === 1, "decline alert: the coordinator, the owner and the supervisor's link", res ? JSON.stringify({ links: res.a?.links?.length, users: res.a?.users?.length, n: res.n1 }) : out.slice(0, 200));
        t.ok(!!res && to(adEp).length === 0 && to(s2Ep).length === 0, "...never another Admin or another supervisor");
        let payload = null;
        try { payload = JSON.parse(createRequire(path.join(c.p.appDir, "package.json"))("http_ece").decrypt(Buffer.from(to(coEp)[0].body, "base64"), { version: "aes128gcm", privateKey: co.ecdh, authSecret: co.auth }).toString("utf8")); }
        catch (e) { t.note(`couldn't decrypt the stubbed push: ${String(e?.message ?? e).slice(0, 120)}`); }
        t.ok(payload?.body === `Client didn't agree to a variation docket - ${P.name}` && !JSON.stringify(payload).includes("Hours are wrong") && noMoney(JSON.stringify(payload)), "its words - the project, never the reason, no money", JSON.stringify(payload));
        t.ok(res?.off1?.status === 503 && res?.off2?.status === 503 && res?.n2 === res?.n1, "VARIATION_SIGN_LINKS=off: 503, no alert");
        t.ok(res?.off3?.status === 503, "VARIATION_DOCKETS=off: 503 too");
        t.ok(res?.offSaveOk === true, "VSL-003: with VARIATION_SIGN_LINKS=off, a draft on a live link saves (not locked)", String(res?.offSaveErr));
        t.ok(res?.onSign?.status === 409, "VSL-003: links back on - the client's sign on the old link is 409", JSON.stringify(res?.onSign));
        const c6 = await dRow(C.id);
        t.ok(c6?.status === "OPEN" && !(await db.variationSignRequestItem.findFirst({ where: { draftId: C.id, signedAt: { not: null } } })), "VSL-003: no docket made, the draft still OPEN");
      } else t.block("no tsx in the candidate's node_modules - the alert and the kill switch couldn't be run");

      // ---- (11) ----
      const bad = seen.filter(([, text]) => !noMoney(text));
      t.ok(bad.length === 0, "no dollar figure in any link or client reply", bad.map(([w]) => w).join(", "));
      t.ok(netLines(c) === net0, "no outbound call");
    } finally {
      await db.siteLink.updateMany({ where: { id: { in: made.links } }, data: { revokedAt: new Date() } }).catch(() => {});
      await db.resource.updateMany({ where: { id: { in: made.people } }, data: { active: false } }).catch(() => {});
      await db.project.updateMany({ where: { id: { in: made.projects } }, data: { status: "COMPLETED" } }).catch(() => {});
    }
  },
};
