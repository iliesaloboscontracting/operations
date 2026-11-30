// Yard collections (Ilies, 30 Nov 2026: "approve the collection plan"). The supervisor asks -> the yard marks it Ready
// with a photo (as before) -> ONLY the owner allocates who brings it (anyone holding a live SUPERVISOR or DRIVER link,
// listed by name and link kind, never a token) -> that person taps Collected (ON_THE_WAY, optional photo) -> on site
// Delivered (photo required, optional note, no "$") -> DONE "Delivered", the requesting supervisor alerted. Every
// other login sees the allocation but gets 403 setting it; only the allocated person's link acts; the moves are
// conditional (two taps can't both win); nobody allocated = self-collect as before; nothing deleted; no money on any
// link. WRITES synthetic people, a project, site links and yard requests (with tiny photos) to the copy.
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

export default {
  id: "yard-collect", title: "Yard collections: owner-only allocation, the allocated link's Collected -> Delivered with a photo, conditional moves, self-collect kept, no money",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/lib/yard/collect.ts") || "needs the yard collections feature (lib/yard/collect.ts)",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    if (!c.users.OWNER) return t.block("no owner test login (lib/setup.mjs makeSpecialUsers) - owner-only allocation can't be exercised");
    const tag = Date.now().toString(36);
    const mk = (name, extra = {}) => db.resource.create({ data: { name: `${name} ${tag}`, type: "PERSONNEL", category: "Labourer", role: "General labour", status: "AVAILABLE", ...extra } });
    const S = await mk("RC Col super S", { category: "Site Manager", role: "Supervisor" });
    const S2 = await mk("RC Col super T", { category: "Site Manager", role: "Supervisor" });
    const D = await mk("RC Col driver D", { category: "Truck Driver" });
    const D2 = await mk("RC Col driver E", { category: "Truck Driver" });
    const O = await mk("RC Col office O");
    const P = await db.project.create({ data: { name: `RC Col job ${tag}`, status: "ACTIVE" } });
    const J = await db.job.create({ data: { projectId: P.id, title: P.name, date: new Date(`${c.today}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
    const L = {
      sup: await makeLink(db, "SUPERVISOR", S.id),
      sup2: await makeLink(db, "SUPERVISOR", S2.id),
      drv: await makeLink(db, "DRIVER", D.id),
      drvOff: await makeLink(db, "DRIVER", D2.id, { revokedAt: new Date() }),
      handover: await makeLink(db, "HANDOVER", S2.id, { jobId: J.id, expiresAt: new Date(Date.now() + 36 * 3_600_000) }),
      office: await makeLink(db, "OFFICE", O.id),
    };
    const secrets = Object.values(L).map((l) => l.secret);
    const seen = []; // every link / yard reply - scanned for money at the end
    const call = async (method, pth, who, body) => {
      const r = await c.req(method, pth, who, body);
      const text = await r.text().catch(() => "");
      seen.push([`${method} ${pth}`, text]);
      let j = null; try { j = JSON.parse(text); } catch { /* */ }
      return { status: r.status, body: j };
    };
    const row = (id) => db.siteRequest.findUnique({ where: { id } });
    const events = async (id) => (await db.siteRequestEvent.findMany({ where: { requestId: id }, orderBy: { at: "asc" }, select: { action: true } })).map((e) => e.action);
    const neededBy = new Date(Date.now() + 26 * 3600_000).toISOString();
    // A supervisor's request straight to the yard, then the YARD login marks it ready with a photo.
    const readyJob = async (item) => {
      const a = await c.req("POST", c.site(L.sup, "/requests"), null, { kind: "TOOLS", priority: "HIGH", neededBy, projectId: P.id, details: { item: `${item} ${tag}`, qty: "1" }, sendTo: "YARD" });
      const id = (await a.json().catch(() => null))?.request?.id;
      if (!id) return null;
      const r = await c.patch(`/api/yard/${id}`, "YARD", { action: "READY", photo: PNG });
      return r.status === 200 ? id : null;
    };
    const put = (id, who, body) => call("PUT", `/api/yard/${id}/collector`, who, body);

    // (1) The picker: owner only, names + link kinds, never a token; live SUPERVISOR / DRIVER links only.
    const list = await call("GET", "/api/yard/collectors", "OWNER");
    const mine = (list.body?.collectors ?? []).filter((x) => x.name.endsWith(tag));
    t.ok(list.status === 200 && mine.some((x) => x.id === D.id && x.kind === "DRIVER" && x.label.endsWith("(driver)")) && mine.some((x) => x.id === S2.id && x.kind === "SUPERVISOR" && x.label.endsWith("(supervisor)")),
      "the owner's picker lists people with a live driver / supervisor link, by name and link kind", list.status);
    t.ok(!mine.some((x) => x.id === D2.id), "a switched-off link's person isn't offered");
    t.ok(!mine.some((x) => x.id === O.id), "an OFFICE link's person isn't offered");
    t.ok(mine.every((x) => Object.keys(x).sort().join(",") === "id,kind,label,name"), "each choice is id / name / kind / label only");
    t.ok(!secrets.some((s) => JSON.stringify(list.body ?? {}).includes(s)), "no link token in the picker");
    const refused = [["ADMIN", 403], ["ADMIN_PLAIN", 403], ["MANAGER", 403], ["MANAGER_DIRECTOR", 403], ["OPS_AI", 403], ["COORDINATOR", 403], ["YARD", 403], ["VIEWER", 403], ["DIRECTOR", 403], ["ACCOUNTS", 403], ["TIMESHEETS", 403], [null, 401]].filter(([w]) => !w || c.users[w]);
    for (const [who, want] of refused) t.status(await c.get("/api/yard/collectors", who), want, `the picker as ${who ?? "no login"}`);

    // (2) Allocation: owner only, READY only.
    const id1 = await readyJob("RC grinder");
    if (!t.ok(!!id1, "a ready yard job (supervisor -> YARD login marks it ready with a photo)")) return;
    for (const [who, want] of refused) {
      t.status(await c.put(`/api/yard/${id1}/collector`, who, { collectorId: D.id, kind: "DRIVER" }), want, `allocating as ${who ?? "no login"}`);
      t.status(await c.del(`/api/yard/${id1}/collector`, who), want, `removing an allocation as ${who ?? "no login"}`);
    }
    t.ok(!(await row(id1))?.collectorId, "nothing was allocated by any of those");
    const a2 = await c.req("POST", c.site(L.sup, "/requests"), null, { kind: "TOOLS", priority: "HIGH", neededBy, projectId: P.id, details: { item: `RC not ready ${tag}` }, sendTo: "YARD" });
    const notReady = (await a2.json().catch(() => null))?.request?.id;
    if (notReady) t.status(await c.put(`/api/yard/${notReady}/collector`, "OWNER", { collectorId: D.id, kind: "DRIVER" }), 409, "allocating one the yard hasn't got ready -> 409");
    t.status(await c.put(`/api/yard/${id1}/collector`, "OWNER", { collectorId: D2.id, kind: "DRIVER" }), 400, "allocating to someone whose only link is switched off -> 400");
    t.status(await c.put(`/api/yard/${id1}/collector`, "OWNER", { collectorId: S2.id, kind: "DRIVER" }), 400, "the wrong link kind for that person -> 400");
    const al = await put(id1, "OWNER", { collectorId: D.id, kind: "DRIVER" });
    t.ok(al.status === 200 && al.body?.job?.collection?.collector === D.name && al.body?.job?.collection?.collectorKind === "driver", "the owner allocates it to the driver", al.status);
    const r1 = await row(id1);
    t.ok(r1?.collectorId === D.id && r1?.collectorKind === "DRIVER" && !!r1?.allocatedAt && !!r1?.allocatedBy && r1?.status === "READY", "allocation stored (who / kind / when / by), still READY");

    // (3) Everyone else SEES it.
    const mg = await call("GET", "/api/yard", "MANAGER");
    t.ok(mg.body?.jobs?.find((j) => j.id === id1)?.collection?.collector === D.name && mg.body?.canAllocate === false, "a Manager sees 'Allocated to' on /yard (canAllocate false)");
    t.ok((await c.json("/api/yard", "OWNER")).body?.canAllocate === true, "the owner may allocate");
    t.ok((await c.json("/api/yard", "ADMIN")).body?.canAllocate === false, "another Admin may not");
    t.ok((await c.json("/api/requests", "ADMIN")).body?.requests?.find((r) => r.id === id1)?.collectorName === D.name, "Requests shows the allocation to an Admin");

    // (4) Once allocated, nobody else collects it.
    t.status(await c.patch(c.site(L.sup, `/requests/${id1}`), null, { action: "COLLECTED" }), 409, "the requesting supervisor's self-collect -> 409 while allocated");
    t.status(await c.patch(`/api/yard/${id1}`, "YARD", { action: "COLLECTED" }), 409, "the YARD login's Collected -> 409");
    t.status(await c.patch(`/api/requests/${id1}`, "ADMIN", { action: "COLLECTED" }), 409, "an Admin's Collected on Requests -> 409");
    const supHome = (await call("GET", c.site(L.sup))).body;
    t.ok(supHome && supHome.readyToCollect === 0, "the supervisor's 'ready to collect' doesn't count one someone else brings", supHome?.readyToCollect);
    const supReq = (await c.json(c.site(L.sup, "/requests"), null)).body?.requests?.find((r) => r.id === id1);
    t.ok(supReq?.yard?.collection?.collector === D.name, "the supervisor sees who will bring it");

    // (5) The collector's link: only theirs; other links refused.
    const home = (await call("GET", c.site(L.drv))).body;
    t.ok(home?.kind === "DRIVER" && home?.collections >= 1, "the driver's home counts it ('Collections for you')", home?.collections);
    const cl = await call("GET", c.site(L.drv, "/collections"));
    const mineRow = cl.body?.collections?.find((x) => x.id === id1);
    t.ok(cl.status === 200 && mineRow?.status === "READY" && mineRow?.hasReadyPhoto && mineRow?.site === P.name, "the driver's link lists it with the site and the yard's photo", cl.status);
    t.status(await c.get(c.site(L.drv, `/collections/${id1}/photo?which=ready`), null), 200, "the driver sees the yard's Ready photo");
    t.status(await c.get(c.site(L.drv, `/collections/${id1}/photo?which=request`), null), 404, "... but never the supervisor's own request photo");
    t.ok(!(await c.json(c.site(L.sup2, "/collections"), null)).body?.collections?.some((x) => x.id === id1), "another supervisor's link doesn't list it");
    t.status(await c.patch(c.site(L.sup2, `/collections/${id1}`), null, { action: "COLLECTED" }), 404, "another supervisor's link can't collect it");
    t.status(await c.get(c.site(L.sup2, `/collections/${id1}/photo?which=ready`), null), 404, "... or see its photo");
    for (const [name, link] of [["HANDOVER", L.handover], ["OFFICE", L.office], ["switched-off DRIVER", L.drvOff]]) {
      t.status(await c.get(c.site(link, "/collections"), null), 404, `a ${name} link has no collections`);
      t.status(await c.patch(c.site(link, `/collections/${id1}`), null, { action: "COLLECTED" }), 404, `a ${name} link can't act`);
    }

    // (6) Reallocate before Collected: the old link loses it.
    t.status((await put(id1, "OWNER", { collectorId: S2.id, kind: "SUPERVISOR" })).status, 200, "the owner changes it to a supervisor");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "COLLECTED" }), 404, "the driver's link can't act any more");
    t.ok((await c.json(c.site(L.sup2, "/collections"), null)).body?.collections?.some((x) => x.id === id1), "the new supervisor's link lists it");
    t.status((await put(id1, "OWNER", { collectorId: D.id, kind: "DRIVER" })).status, 200, "... and back to the driver");

    // (7) Collected -> Delivered.
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "DELIVERED", photo: PNG }), 409, "Delivered before Collected -> 409");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "PICKED" }), 400, "an unknown action -> 400");
    const col = await call("PATCH", c.site(L.drv, `/collections/${id1}`), null, { action: "COLLECTED", photo: PNG });
    t.ok(col.status === 200 && col.body?.collection?.status === "ON_THE_WAY" && col.body?.collection?.hasCollectedPhoto, "Collected (with a photo) -> on the way", col.status);
    const r2 = await row(id1);
    t.ok(!!r2?.collectedAt && r2?.collectedBy === D.name && !!r2?.collectedPhotoFile, "collected time / who / photo stored");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "COLLECTED" }), 409, "Collected twice -> 409");
    t.status(await c.put(`/api/yard/${id1}/collector`, "OWNER", { collectorId: S2.id, kind: "SUPERVISOR" }), 409, "reallocating after Collected -> 409");
    t.status(await c.del(`/api/yard/${id1}/collector`, "OWNER"), 409, "removing it after Collected -> 409");
    t.status(await c.patch(`/api/requests/${id1}`, "ADMIN", { action: "DECLINE", reason: "x" }), 400, "an Admin can't decline one on its way");
    t.status(await c.patch(`/api/requests/${id1}`, "ADMIN", { action: "PULL_BACK" }), 400, "... or pull it back");
    t.status(await c.patch(c.site(L.sup, `/requests/${id1}`), null, { action: "CANCEL" }), 409, "the supervisor can't cancel one on its way");
    t.ok((await row(id1))?.status === "ON_THE_WAY", "still on the way");
    const yl = (await call("GET", "/api/yard", "YARD")).body?.jobs?.find((j) => j.id === id1);
    t.ok(yl?.status === "ON_THE_WAY" && yl?.collection?.onTheWay, "the yard's list shows it on the way");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "DELIVERED" }), 400, "Delivered without a photo -> 400");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "DELIVERED", photo: PNG, note: "they paid $40 cash" }), 400, "a note with an amount -> 400");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "DELIVERED", photo: PNG, note: "x".repeat(201) }), 400, "a note over 200 characters -> 400");
    t.ok((await row(id1))?.status === "ON_THE_WAY", "nothing changed by the refused ones");
    const del = await call("PATCH", c.site(L.drv, `/collections/${id1}`), null, { action: "DELIVERED", photo: PNG, note: "left with Sam at the gate" });
    t.ok(del.status === 200 && del.body?.collection?.delivered && del.body?.collection?.deliveredNote === "left with Sam at the gate", "Delivered with a photo and a note", del.status);
    const r3 = await row(id1);
    t.ok(r3?.status === "DONE" && r3?.outcome === "Delivered" && !!r3?.doneAt && !!r3?.deliveredPhotoFile && r3?.deliveredBy === D.name, "-> DONE, outcome 'Delivered', photo / who / when kept");
    t.status(await c.patch(c.site(L.drv, `/collections/${id1}`), null, { action: "DELIVERED", photo: PNG }), 409, "Delivered twice -> 409");
    const ev = await events(id1);
    t.ok(["SENT_TO_YARD", "YARD_READY", "ALLOCATED", "COLLECTED", "DELIVERED"].every((a) => ev.includes(a)) && ev.filter((a) => a === "ALLOCATED").length === 3, "the history keeps every step (3 allocations, collected, delivered)", ev.join(","));
    t.status(await c.patch(`/api/requests/${id1}`, "ADMIN", { action: "REOPEN" }), 400, "a delivered one can't be reopened - its record stays");

    // (8) Who sees the photos afterwards: the office as for the Ready photo; the supervisor who asked; not other links.
    for (const which of ["collected", "delivered"]) {
      t.status(await c.get(`/api/requests/${id1}/photo?which=${which}`, "MANAGER"), 200, `a Manager sees the ${which} photo on Requests`);
      t.status(await c.get(`/api/yard/${id1}/photo?which=${which}`, "MANAGER"), 200, `... and on /yard`);
      t.status(await c.get(`/api/yard/${id1}/photo?which=${which}`, "VIEWER"), 403, `a Viewer can't see the ${which} photo`);
      t.status(await c.get(c.site(L.drv, `/collections/${id1}/photo?which=${which}`), null), 200, `the driver sees their ${which} photo`);
      t.status(await c.get(c.site(L.sup2, `/requests/${id1}/photo?which=${which}`), null), 404, `another supervisor can't see the ${which} photo`);
    }
    t.status(await c.get(c.site(L.sup, `/requests/${id1}/photo?which=delivered`), null), 200, "the supervisor who asked sees the delivered photo");
    const supDone = (await c.json(c.site(L.sup, "/requests"), null)).body?.requests?.find((r) => r.id === id1);
    t.ok(supDone?.yard?.delivered === true && supDone?.yard?.collection?.deliveredNote === "left with Sam at the gate", "the supervisor sees it delivered, with the note");
    const yd = (await call("GET", "/api/yard", "YARD")).body?.jobs?.find((j) => j.id === id1);
    t.ok(yd?.status === "DONE" && yd?.delivered === true, "the yard's 7-day list includes the delivered one");
    t.ok((await c.json(c.site(L.drv, "/collections"), null)).body?.collections?.some((x) => x.id === id1 && x.delivered), "the driver sees it under 'Delivered - last 2 days'");

    // (9) Self-collect still works when nobody is allocated (allocate, take it off, the supervisor collects).
    const id3 = await readyJob("RC bags");
    if (t.ok(!!id3, "a second ready job")) {
      t.status((await put(id3, "OWNER", { collectorId: D.id, kind: "DRIVER" })).status, 200, "allocated");
      t.status(await c.del(`/api/yard/${id3}/collector`, "OWNER"), 200, "the owner takes the allocation off");
      t.status(await c.del(`/api/yard/${id3}/collector`, "OWNER"), 400, "taking it off twice -> 400");
      t.ok(!(await row(id3))?.collectorId && (await events(id3)).includes("UNALLOCATED"), "allocation cleared, UNALLOCATED recorded");
      const sc = await c.patch(c.site(L.sup, `/requests/${id3}`), null, { action: "COLLECTED" });
      const r4 = await row(id3);
      t.ok(sc.status === 200 && r4?.status === "DONE" && r4?.outcome === "Collected" && !r4?.deliveredAt, "the supervisor self-collects -> DONE 'Collected', no Delivered step", sc.status);
    }

    // (10) Races: two Collected taps at once -> one wins, the other 409; the second never writes.
    const id4 = await readyJob("RC race");
    if (t.ok(!!id4, "a third ready job")) {
      await put(id4, "OWNER", { collectorId: D.id, kind: "DRIVER" });
      const [x, y] = await Promise.all([c.patch(c.site(L.drv, `/collections/${id4}`), null, { action: "COLLECTED" }), c.patch(c.site(L.drv, `/collections/${id4}`), null, { action: "COLLECTED" })]);
      t.ok([x.status, y.status].sort().join(",") === "200,409", "two Collected taps at once: one 200, one 409", `${x.status},${y.status}`);
      t.ok((await events(id4)).filter((a) => a === "COLLECTED").length === 1, "one COLLECTED event");
    }
    // Pulling back an allocated READY one takes the allocation off (recorded).
    const id5 = await readyJob("RC pull back");
    if (t.ok(!!id5, "a fourth ready job")) {
      await put(id5, "OWNER", { collectorId: D.id, kind: "DRIVER" });
      t.status(await c.patch(`/api/requests/${id5}`, "ADMIN", { action: "PULL_BACK", note: "ordering instead" }), 200, "an Admin pulls an allocated one back");
      const r5 = await row(id5);
      t.ok(r5?.status === "SEEN" && !r5?.collectorId && (await events(id5)).includes("UNALLOCATED"), "-> SEEN, allocation off, UNALLOCATED recorded");
      t.ok(!(await c.json(c.site(L.drv, "/collections"), null)).body?.collections?.some((x) => x.id === id5), "gone from the driver's collections");
    }

    // (12) Security fixes (Ilies approved YC-001..YC-005, 30 Nov 2026).
    // YC-001: "Close from the office" - owner only, ON_THE_WAY only, reason without $, conditional.
    const id6 = await readyJob("RC stuck");
    if (t.ok(!!id6, "YC-001: a job to get stuck on the way")) {
      await put(id6, "OWNER", { collectorId: D.id, kind: "DRIVER" });
      t.status(await c.post(`/api/yard/${id6}/office-close`, "OWNER", { reason: "Sam rang" }), 409, "YC-001: closing one that isn't on the way yet -> 409");
      t.status(await c.patch(c.site(L.drv, `/collections/${id6}`), null, { action: "COLLECTED" }), 200, "YC-001: the driver collects it (then never taps Delivered)");
      for (const [who, want] of [["ADMIN", 403], ["ADMIN_PLAIN", 403], ["MANAGER", 403], ["MANAGER_DIRECTOR", 403], ["OPS_AI", 403], ["DIRECTOR", 403], ["COORDINATOR", 403], ["YARD", 403], ["VIEWER", 403], [null, 401]].filter(([w]) => !w || c.users[w]))
        t.status(await c.post(`/api/yard/${id6}/office-close`, who, { reason: "Sam rang - on site" }), want, `YC-001: office close as ${who ?? "no login"}`);
      t.status(await c.post(`/api/yard/${id6}/office-close`, "OWNER", { reason: "x" }), 400, "YC-001: no real reason -> 400");
      t.status(await c.post(`/api/yard/${id6}/office-close`, "OWNER", { reason: "cost us $40" }), 400, "YC-001: a reason with an amount -> 400");
      t.ok((await row(id6))?.status === "ON_THE_WAY", "YC-001: still on the way after the refusals");
      const oc = await call("POST", `/api/yard/${id6}/office-close`, "OWNER", { reason: "Sam rang - it is on site, phone flat" });
      const r6 = await row(id6);
      t.ok(oc.status === 200 && r6?.status === "DONE" && r6?.outcome === "Delivered (closed by office)" && !!r6?.doneAt, "YC-001: the owner closes it -> DONE, 'Delivered (closed by office)'", oc.status);
      t.ok((await events(id6)).includes("DELIVERED_OFFICE"), "YC-001: event DELIVERED_OFFICE recorded");
      t.status(await c.post(`/api/yard/${id6}/office-close`, "OWNER", { reason: "again" }), 409, "YC-001: a second close -> 409");
      t.ok((await events(id6)).filter((e) => e === "DELIVERED_OFFICE").length === 1, "YC-001: one DELIVERED_OFFICE event");
      t.ok((await c.json(c.site(L.sup, "/requests"), null)).body?.requests?.find((r) => r.id === id6)?.yard?.closedByOffice === true, "YC-001: the supervisor sees it closed by the office");
    }
    // YC-003: an allocation crossing a cancel never leaves a collector on the CANCELLED row (tried 3 times).
    for (let i = 0; i < 3; i++) {
      const idc = await readyJob(`RC cancel race ${i}`);
      if (!idc) { t.block("YC-003: couldn't make a ready job"); break; }
      const [pa, ca] = await Promise.all([put(idc, "OWNER", { collectorId: D.id, kind: "DRIVER" }), c.patch(c.site(L.sup, `/requests/${idc}`), null, { action: "CANCEL" })]);
      const rc = await row(idc);
      t.ok(rc?.status === "CANCELLED" ? !rc.collectorId && [200, 409].includes(pa.status) : rc?.status === "READY" && rc.collectorId === D.id && ca.status === 409,
        `YC-003 (${i + 1}): allocation vs cancel - a CANCELLED row has no collector; otherwise the cancel was refused`, `${pa.status},${ca.status},${rc?.status}`);
    }
    // YC-004: two allocations at once - whoever wins is the one stored, one ALLOCATED event per success.
    const id7 = await readyJob("RC double allocate");
    if (t.ok(!!id7, "YC-004: a ready job")) {
      const [p1, p2] = await Promise.all([put(id7, "OWNER", { collectorId: D.id, kind: "DRIVER" }), put(id7, "OWNER", { collectorId: S2.id, kind: "SUPERVISOR" })]);
      const ok = [[p1, D.id], [p2, S2.id]].filter(([x]) => x.status === 200);
      const r7 = await row(id7);
      t.ok([p1.status, p2.status].every((st) => st === 200 || st === 409) && ok.length >= 1 && ok.some(([, pid]) => pid === r7?.collectorId), "YC-004: each answer is 200 or 409, and the stored collector is one that got 200", `${p1.status},${p2.status}`);
      t.ok((await events(id7)).filter((e) => e === "ALLOCATED").length === ok.length, "YC-004: one ALLOCATED event per success");
    }
    // YC-002 (an assignee's DRIVER link gets no office to-do push) is proved with a fake push sink: src/lib/requestAlerts.test.ts.
    // YC-005: the push test reaches a DRIVER link (503 here - no push keys on the test copy - never 404); OFFICE / POSTER still 404.
    const poster = await makeLink(db, "POSTER", null, { projectId: P.id });
    const dt = await c.post(c.site(L.drv, "/push/test"), null, {});
    t.ok(dt.status !== 404 && [200, 502, 503].includes(dt.status), "YC-005: a DRIVER link reaches the push test (503 'not set up' without push keys)", dt.status);
    t.status(await c.post(c.site(L.office, "/push/test"), null, {}), 404, "YC-005: a personal OFFICE link still 404");
    t.status(await c.post(c.site(poster, "/push/test"), null, {}), 404, "YC-005: a POSTER link still 404");
    t.status(await c.post(c.site(L.drvOff, "/push/test"), null, {}), 404, "YC-005: a switched-off DRIVER link 404");

    // (11) Pages and phone alerts; and no dollar figure anywhere a link or the yard reads.
    t.status(await c.get(c.site(L.drv, "/push"), null), 200, "a driver's link can turn on collection alerts");
    t.status(await c.get(c.site(L.office, "/push"), null), 404, "a personal OFFICE link still can't");
    const pg = await c.text(c.sitePage(L.drv), null);
    t.ok(pg.status === 200 && !/Application error/.test(pg.text), "the driver link's page", pg.status);
    for (const [path, who] of [["/yard", "OWNER"], ["/requests", "OWNER"]]) {
      const r = await c.text(path, who);
      t.ok(r.status === 200 && !/Application error/.test(r.text), `page ${path} as the owner`, r.status);
    }
    for (const pth of [c.site(L.drv, "/collections"), c.site(L.drv), c.site(L.sup2, "/collections")]) await call("GET", pth, null);
    const leaks = seen.filter(([, text]) => !noMoney(text)).map(([p]) => c.scrub(p));
    t.ok(leaks.length === 0, `no "$" + digit in any of the ${seen.length} collection / yard / link replies`, leaks.join(", "));
    t.ok(!seen.some(([, text]) => secrets.some((s) => text.includes(s))), "no link token in any reply");
  },
};
