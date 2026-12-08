// A person's page + "My tickets" (Ilies, 8 Dec 2026: "click of the guys names and have all their information.. tickets
// with photos of the tickets licences with photos of them address etc" -> "Admins + Managers" see and edit, photos
// "Worker sends from phone" + "also let the office add photos").
//   (1) Walls: /api/labour/:id and every route under it - Managers and Admins only; the Building Agent login (a MANAGER
//       login), the coordinator, viewers, directors, accounts, the yard and timesheets 403; no login 401.
//   (2) The office: adds a ticket, a photo straight on (shown back through the person route only), edits the address /
//       emergency contact (pay fields, ABN and Xero ignored), archives and restores - each in the change history; a
//       ticket / file of another person is 404 through this person.
//   (3) The phone: no pass 401; a pass from an allocated supervisor-QR sign-in lists their own tickets (names, expiry,
//       "photo on file" - never the number, the address or anyone else), sends a photo ("Sent by worker - check"), the
//       same photo twice 409, a PDF / a "$" note refused, another person's ticket refused; the office confirms it onto a
//       ticket (a file appears, the phone sees "Checked") or "Not right" with a reason (the phone sees it); a second
//       decision 409; the Labour page's checks line lists them while waiting.
//   (4) No $ in any phone reply; nothing called outside.
// WRITES on the test copy: made-up people (a supervisor, two crew), a project with a job today, a supervisor link,
// sign-ins, tickets, compliance files and ticket submissions; at the end sign-ins closed, the link revoked, people off.
import { readFileSync } from "node:fs";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

// A tiny real PNG / JPEG header (the server checks the first bytes) with some filler so each is a different photo.
const png = (n) => "data:image/png;base64," + Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(`rc123 photo ${n} ${Date.now()}`)]).toString("base64");
const jpg = (n) => "data:image/jpeg;base64," + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`rc123 jpg ${n} ${Date.now()}`), Buffer.from([0xff, 0xd9])]).toString("base64");
const NO = ["OPS_AI", "COORDINATOR", "VIEWER", "DIRECTOR", "ACCOUNTS", "YARD", "TIMESHEETS"];

export default {
  id: "person-page", title: "Person page + My tickets: Managers / Admins only (never Operations AI), office tickets / photos / details with history, phone photos checked before they count, no $ on the phone",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/app/api/labour/[id]/route.ts") || "needs the person page routes",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    const net = () => { try { return readFileSync(c.p.netLog, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
    const net0 = net();
    const tag = Date.now().toString(36);
    const today = c.today;
    const phone = [], people = [], links = [];
    const keep = async (r) => { const text = await r.text().catch(() => ""); phone.push(text); let body = null; try { body = JSON.parse(text); } catch { /* not JSON */ } return { status: r.status, body, text }; };
    const tix = async (body) => keep(await c.post("/api/site/in/tickets", null, body));

    const P = await db.project.create({ data: { name: `RC person ${tag}`, status: "ACTIVE" } });
    const job = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${today}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "1am", endTime: "10pm" } });
    const mk = async (x) => { const r = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: `Rc123${x} Tester ${tag}` } }); people.push(r.id); return r; };
    const S = await mk("s"), A = await mk("a"), B = await mk("b");
    for (const r of [S, A, B]) await db.assignment.create({ data: { jobId: job.id, resourceId: r.id } });
    const sup = await makeLink(db, "SUPERVISOR", S.id); links.push(sup.id);
    const base = `/api/labour/${A.id}`;

    // (1) Walls.
    for (const who of NO) t.status(await c.get(base, who), 403, `${who} can't open a person's page`);
    t.status(await c.get(base, null), 401, "no login: 401");
    for (const who of ["OPS_AI", "COORDINATOR", "VIEWER"]) {
      t.status(await c.put(base, who, { address: "x" }), 403, `${who} can't change details`);
      t.status(await c.post(`${base}/tickets`, who, { kind: "WHITE_CARD" }), 403, `${who} can't add a ticket`);
    }
    t.status(await c.get("/api/labour/checks", "OPS_AI"), 403, "Operations AI can't read who has photos waiting");
    t.status(await c.get(`/api/labour/${A.id}x`, "MANAGER"), 404, "an unknown person: 404");

    // (2) The office.
    const add = await c.post(`${base}/tickets`, "MANAGER", { kind: "WHITE_CARD", number: "WC-RC123", expiryDate: "2030-01-01" });
    const ticketId = (await add.json().catch(() => ({}))).id;
    if (!t.ok(add.status === 200 && ticketId, "a Manager adds a ticket", add.status)) return;
    const ph = await c.post(`${base}/files`, "ADMIN", { ticketId, dataUrl: png(1), originalName: "front.png" });
    t.status(ph, 200, "an Admin adds a photo straight on (office upload)");
    t.status(await c.put(base, "MANAGER", { address: "1 Test St, Sydney", emergencyName: "Pat Tester", emergencyPhone: "0400 000 000", abn: "12345678901", employmentType: "CASUAL", xeroSetUp: true }), 200, "a Manager saves the address and emergency contact");
    const ob = await db.workerOnboarding.findUnique({ where: { resourceId: A.id } });
    t.ok(ob?.address === "1 Test St, Sydney" && !ob?.abn && !ob?.employmentType && !ob?.xeroSetUp, "...pay fields, ABN, employment type and Xero are left alone", JSON.stringify({ abn: ob?.abn, et: ob?.employmentType, x: ob?.xeroSetUp }));
    const prof = await c.json(base, "MANAGER");
    const pt = prof.body?.tickets?.find((x) => x.id === ticketId);
    t.ok(prof.status === 200 && pt?.files?.length === 1 && prof.body?.details?.emergencyName === "Pat Tester", "the page shows the ticket, its photo and the details", prof.status);
    const fileId = pt?.files?.[0]?.id;
    const img = await c.get(`${base}/files/${fileId}`, "MANAGER");
    t.ok(img.status === 200 && img.headers.get("content-type") === "image/png" && img.headers.get("x-content-type-options") === "nosniff", "the photo opens through the person route (image, nosniff)", img.status);
    t.status(await c.get(`/api/labour/${B.id}/files/${fileId}`, "MANAGER"), 404, "...but not through another person");
    t.status(await c.post(`/api/labour/${B.id}/tickets/${ticketId}`, "MANAGER", { action: "ARCHIVE", reason: "test" }), 404, "another person's ticket can't be changed through this person");
    t.status(await c.post(`${base}/tickets/${ticketId}`, "MANAGER", { action: "ARCHIVE", reason: "entered by mistake" }), 200, "archive with a reason");
    t.status(await c.post(`${base}/tickets/${ticketId}`, "MANAGER", { action: "RESTORE" }), 200, "...and restore");
    const hist = (await c.json(base, "ADMIN")).body?.history ?? [];
    const fields = new Set(hist.map((h) => h.field));
    t.ok(["kind", "photo", "address", "emergencyName", "status"].every((f) => fields.has(f)), "every change is in the history (ticket, photo, address, contact, archive / restore)", [...fields].join(","));
    t.status(await c.get(`/api/history?model=WorkerOnboarding&id=${ob?.id}`, "MANAGER"), 403, "the shared history route doesn't serve it (the person page only)");

    // (3) The phone.
    const dev = (x) => `rc123${x}${tag}`;
    t.status(await tix({ action: "LIST", deviceId: dev("a") }), 401, "no pass: 401");
    t.status(await tix({ action: "LIST", pass: "rubbish", deviceId: dev("a") }), 401, "a made-up pass: 401");
    const s = await c.json(c.site(sup, "/signin"), null);
    const code = s.body?.jobs?.find((j) => j.id === job.id)?.qrUrl?.match(/\/in\/([^/?#]+)$/)?.[1] ?? "none";
    const scan = await c.json(`/api/site/in/${encodeURIComponent(code)}`, null);
    const inA = await keep(await c.post("/api/site/in/sign", null, { ticket: scan.body?.ticket, jobId: job.id, action: "IN", deviceId: dev("a"), gps: { status: "DENIED" }, resourceId: A.id }));
    const pass = inA.body?.hoursPass?.pass;
    if (!t.ok(typeof pass === "string", "an allocated supervisor-QR sign-in gives the phone its pass", `${inA.status} ${inA.text.slice(0, 120)}`)) return;
    t.status(await tix({ action: "LIST", pass, deviceId: dev("other") }), 401, "the pass on another phone: 401");
    const list = await tix({ action: "LIST", pass, deviceId: dev("a") });
    const mine = list.body?.mine;
    t.ok(list.status === 200 && mine?.tickets?.some((x) => x.id === ticketId && x.hasPhoto && x.expiryDate === "2030-01-01"), "the phone lists their own ticket, its expiry and 'photo on file'", list.status);
    t.ok(!/WC-RC123|1 Test St|Pat Tester|Rc123b/.test(list.text), "...never the ticket number, the address, the contact or anyone else");
    const back2 = jpg(2);
    const sendOk = await tix({ action: "SEND", pass, deviceId: dev("a"), ticketId, dataUrl: back2, note: "back of the card" });
    t.ok(sendOk.status === 200 && sendOk.body?.mine?.sent?.[0]?.statusText?.startsWith("Sent"), "the phone sends a photo of that ticket - 'Sent - the office will check it'", sendOk.status);
    t.status(await tix({ action: "SEND", pass, deviceId: dev("a"), ticketId, dataUrl: back2, note: "back of the card" }), 409, "the same photo twice: 409");
    t.status(await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "CPR", dataUrl: "data:application/pdf;base64,JVBERi0xLjQK" }), 400, "a PDF from the phone: refused (photos only)");
    t.status(await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "CPR", dataUrl: png(3), note: "cost me $90" }), 400, "a $ in the note: refused");
    const bTicket = await db.workerTicket.create({ data: { resourceId: B.id, kind: "CPR", createdBy: "rc" } });
    t.status(await tix({ action: "SEND", pass, deviceId: dev("a"), ticketId: bTicket.id, dataUrl: png(4) }), 400, "another person's ticket: refused");
    const newKind = await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "FIRST_AID", dataUrl: png(5) });
    t.status(newKind, 200, "a ticket that isn't on their record yet (pick the kind)");
    const waiting = (await c.json("/api/labour/checks", "MANAGER")).body?.people ?? [];
    t.ok(waiting.some((w) => w.id === A.id && w.count === 2), "the Labour page's line lists them with 2 photos waiting", JSON.stringify(waiting.filter((w) => w.id === A.id)));
    const subs = (await c.json(base, "MANAGER")).body?.sent ?? [];
    const onTicket = subs.find((x) => x.ticketId === ticketId), asNew = subs.find((x) => x.kind === "FIRST_AID");
    t.ok(onTicket?.statusText === "Sent by worker - check" && asNew, "the page shows both as 'Sent by worker - check'");
    t.status(await c.get(`${base}/sent/${onTicket?.id}`, "MANAGER"), 200, "the office opens the phone photo");
    t.status(await c.get(`${base}/sent/${onTicket?.id}`, "OPS_AI"), 403, "...Operations AI can't");
    t.status(await c.post(`${base}/sent/${onTicket?.id}`, "MANAGER", { action: "CONFIRM", ticketId }), 200, "a Manager confirms it onto the ticket");
    t.status(await c.post(`${base}/sent/${onTicket?.id}`, "ADMIN", { action: "CONFIRM", ticketId }), 409, "...a second decision: 409");
    t.status(await c.post(`${base}/sent/${asNew?.id}`, "MANAGER", { action: "REJECT", reason: "no" }), 400, "'Not right' needs a reason the worker can read");
    t.status(await c.post(`${base}/sent/${asNew?.id}`, "MANAGER", { action: "REJECT", reason: "blurry - send it again" }), 200, "'Not right' with a reason");
    const after = (await c.json(base, "MANAGER")).body;
    t.ok(after?.tickets?.find((x) => x.id === ticketId)?.files?.length === 2, "the confirmed photo is now on the ticket");
    const back = await tix({ action: "LIST", pass, deviceId: dev("a") });
    const st = back.body?.mine?.sent ?? [];
    t.ok(st.some((x) => x.status === "CONFIRMED" && x.statusText.startsWith("Checked")) && st.some((x) => x.status === "REJECTED" && x.reason === "blurry - send it again"), "the phone sees 'Checked' and 'Not right: blurry - send it again'");
    t.ok(((await c.json("/api/labour/checks", "MANAGER")).body?.people ?? []).every((w) => w.id !== A.id), "nothing left waiting for them");
    const pg = await c.text("/site/in/tickets", null);
    t.ok(pg.status === 200 && !/Application error/.test(pg.text), "the My tickets page opens with no login", pg.status);
    t.status(await c.get(`/labour/${A.id}`, "MANAGER"), 200, "the person page loads");

    // (5) Security fixes PP2-001..PP2-008 (Ilies approved 8 Dec 2026: "approve PP2-001 to PP2-007, crew only, PP2-008 yes").
    // PP2-001: accounts' own fields never reach the person page's history.
    t.status(await c.put(`/api/compliance/workers/${A.id}`, "ACCOUNTS", { abn: "51824753556", employmentType: "CASUAL", notes: "accounts-only note rc123", address: "2 Other St" }), 200, "accounts edit ABN, employment type and notes on their own screen");
    const h1 = (await c.json(base, "MANAGER")).body?.history ?? [];
    t.ok(!h1.some((h) => ["abn", "employmentType", "notes", "xeroSetUp", "contractSigned", "policiesSigned"].includes(h.field)) && !JSON.stringify(h1).includes("51824753556") && !JSON.stringify(h1).includes("accounts-only note"),
      "PP2-001: the person page's history never shows ABN, employment type, Xero or accounts' notes", h1.map((h) => h.field).join(","));
    t.ok(h1.some((h) => h.field === "address" && h.after === "2 Other St"), "...the address change still shows");
    // PP2-002: crew only - an Office person and a register record matching an Admin login have no person page.
    const O = await mk("o"); await db.resource.update({ where: { id: O.id }, data: { category: "Office" } });
    t.status(await c.get(`/api/labour/${O.id}`, "MANAGER"), 404, "PP2-002: an Office person has no person page (Managers)");
    t.status(await c.get(`/api/labour/${O.id}`, "ADMIN"), 404, "...nor for Admins");
    const adminName = c.users.ADMIN?.name;
    if (adminName) {
      const L = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: adminName } }); people.push(L.id);
      t.status(await c.get(`/api/labour/${L.id}`, "MANAGER"), 404, "PP2-002: a register record matching an Admin login (by name) has no person page");
      const crewList = (await c.json("/api/labour/checks", "MANAGER")).body?.crew ?? [];
      t.ok(crewList.includes(A.id) && !crewList.includes(O.id) && !crewList.includes(L.id), "...and the Labour page links crew names only");
    }
    // PP2-011: a register record matching the coordinator's login (any login but a Manager's) has no page either.
    const coordName = c.users.COORDINATOR?.name;
    if (coordName) {
      const K = await db.resource.create({ data: { type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", name: coordName } }); people.push(K.id);
      t.status(await c.get(`/api/labour/${K.id}`, "MANAGER"), 404, "PP2-011: a register record matching the coordinator's login has no person page");
    }
    // PP2-012: two ticket saves at once both go through (the second waits for the first).
    const two = await Promise.all(["CONFINED_SPACE", "GAS_TEST"].map((kind) => c.post(`${base}/tickets`, "MANAGER", { kind })));
    t.ok(two.every((r) => r.status === 200), "PP2-012: two ticket saves at once - both saved", two.map((r) => r.status).join(","));
    // PP2-003: a new-ticket confirm is all-or-nothing; two at once make one ticket.
    const n1 = await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "CPR", dataUrl: png(6) });
    const n2 = await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "HEIGHTS", dataUrl: png(7) });
    t.ok(n1.status === 200 && n2.status === 200, "two more phone photos sent (CPR, heights)");
    const pend = ((await c.json(base, "MANAGER")).body?.sent ?? []).filter((x) => x.status === "PENDING");
    const cpr = pend.find((x) => x.kind === "CPR"), hts = pend.find((x) => x.kind === "HEIGHTS");
    const before = await db.workerTicket.count({ where: { resourceId: A.id } });
    t.status(await c.post(`${base}/sent/${cpr?.id}`, "MANAGER", { action: "CONFIRM", newTicket: { kind: "CPR", issueDate: "2026-05-01", expiryDate: "2026-01-01" } }), 400, "PP2-003: a new ticket that can't be made (expiry before issue) - refused");
    const cprRow = await db.ticketSubmission.findUnique({ where: { id: cpr?.id ?? "-" } });
    t.ok(cprRow?.status === "PENDING" && (await db.workerTicket.count({ where: { resourceId: A.id } })) === before, "...nothing made, the photo still waiting", cprRow?.status);
    const both = await Promise.all([1, 2].map(() => c.post(`${base}/sent/${hts?.id}`, "MANAGER", { action: "CONFIRM", newTicket: { kind: "HEIGHTS", expiryDate: "2029-06-30" } })));
    const codes = both.map((r) => r.status).sort().join(",");
    t.ok(codes === "200,409" && (await db.workerTicket.count({ where: { resourceId: A.id, kind: "HEIGHTS" } })) === 1, "PP2-003: two confirms at once - one ticket, one 409", codes);
    // PP2-004: a fake WebP (RIFF + HTML) is refused; accounts' file route sends a CSP.
    const fakeWebp = "data:image/webp;base64," + Buffer.from("RIFF\x10\x00\x00\x00<html><script>alert(1)</script>", "latin1").toString("base64");
    t.status(await c.post(`${base}/files`, "MANAGER", { ticketId, dataUrl: fakeWebp, originalName: "x.webp" }), 400, "PP2-004: a fake WebP from the office: refused");
    t.status(await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "SILICA", dataUrl: fakeWebp }), 400, "PP2-004: a fake WebP from the phone: refused");
    const acc = await c.get(`/api/compliance/files/${fileId}`, "ACCOUNTS");
    t.ok(acc.status === 200 && /default-src 'none'/.test(acc.headers.get("content-security-policy") ?? ""), "PP2-004: accounts' file route sends a CSP", acc.status);
    // PP2-007: nothing over 4 MB is read.
    const big = await c.req("POST", "/api/site/in/tickets", null, { action: "SEND", pass, deviceId: dev("a"), kind: "SILICA", dataUrl: "data:image/png;base64," + "A".repeat(4_400_000) });
    t.status(big, 413, "PP2-007: a body over 4 MB: 413");
    // PP2-008: who opened the page - the owner sees it, nobody else.
    const ownerView = (await c.json(base, "OWNER")).body?.views;
    t.ok(Array.isArray(ownerView) && ownerView.some((v) => v.what === "PAGE") && ownerView.some((v) => v.what === "SENT"), "PP2-008: the owner sees who opened the page and the phone photos", JSON.stringify((ownerView ?? []).slice(0, 3)));
    t.ok((await c.json(base, "ADMIN")).body?.views === null && (await c.json(base, "MANAGER")).body?.views === null, "...other Admins and Managers don't");
    const views = await db.personPageView.count({ where: { resourceId: A.id, what: "PAGE" } });
    await c.json(base, "MANAGER");
    t.ok((await db.personPageView.count({ where: { resourceId: A.id, what: "PAGE" } })) === views, "...the same login opening it again within 10 minutes is one row");
    // PP2-005: someone switched off on the register loses My tickets.
    await db.resource.update({ where: { id: A.id }, data: { active: false } });
    t.status(await tix({ action: "LIST", pass, deviceId: dev("a") }), 401, "PP2-005: switched off on the register - LIST 401");
    t.status(await tix({ action: "SEND", pass, deviceId: dev("a"), kind: "SILICA", dataUrl: png(8) }), 401, "...SEND 401");
    await db.resource.update({ where: { id: A.id }, data: { active: true } });

    // (4) No money on the phone; nothing called outside.
    const leaked = phone.filter((b) => !noMoney(b));
    t.ok(leaked.length === 0, `no $ figure in any of the ${phone.length} phone replies`, `${leaked.length} with $`);
    t.ok(net() === net0, "no outbound connection attempted during this check");

    await db.siteAttendance.updateMany({ where: { resourceId: { in: people }, signOutAt: null }, data: { signOutAt: new Date(), signOutMethod: "OFFICE" } });
    await db.siteLink.updateMany({ where: { id: { in: links } }, data: { revokedAt: new Date() } });
    await db.resource.updateMany({ where: { id: { in: people } }, data: { active: false } });
  },
};
