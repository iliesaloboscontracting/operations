// Variation dockets filled in in the office (Ilies, 16 Dec 2026: Alex fills one in in the office; "office can select which job
// regardless of allocations"; "no supervisors. come from office (alex r)"; office sends carry no Lobos signature).
//   (1) Who: the office form's view, start, open, save, discard and photo routes - no login 401; MANAGER, ADMIN (not the owner),
//       DIRECTOR, VIEWER and the Building Agent 403; the owner and the COORDINATOR 200.
//   (2) Which jobs: today and the 30 days before - a job 10 days back with NOBODY allocated or signed in is offered and saved; a
//       job 31 days back, tomorrow's, a cancelled one, a stood-down one and a TEST project's are not offered and refused (403).
//   (3) The draft: the phone's checks ("$" refused, replacing a sent docket refused), saved as OPEN under the office login
//       (officeUserId / officeUserName; person + link "office:<id>", kind OFFICE), version-conditional (a stale save 409), the
//       other office login opens and changes it; a photo through the checked upload path (the local fake bucket) - photos only,
//       the office login as its source.
//   (4) Never on any link: the supervisor's drafts list doesn't have it, and the link's open / save / discard / photo / send-to-
//       client by its id are 404.
//   (5) The unsigned list shows it as "Prepared in the office by <name>"; the owner sends it to the client (no pad); while it's
//       with the client an office save 409; the client signs -> a V-number; the docket: "Prepared in the office by <coordinator>",
//       no supervisor (resourceId null, no "Supervisor on site"), kind OFFICE, the owner as the Lobos person, ONE signature (the
//       client's), the client's page said "Prepared in the office by"; the Variations list says it too.
//   (6) A phone's Send without a Lobos signature is still refused; discard (the row kept, DISCARDED; twice 409).
//   (7) No dollar figure in any reply; no outbound call.
// WRITES on the test copy: made-up people, projects, jobs, a link, office drafts, one sign link and one docket (kept -
// append-only), one fake-bucket photo. The link is revoked and the people switched off at the end.
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const JPEG_HEAD = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00]);
const jpeg = (size) => Buffer.concat([JPEG_HEAD, randomBytes(size - JPEG_HEAD.length)]);
const NO = ["MANAGER", "ADMIN", "OPS_AI", "VIEWER", "DIRECTOR"];
const OFF = "/api/variations/office/variation";
const netLines = (c) => { try { return readFileSync(c.p.netLog, "utf8").split("\n").filter(Boolean).length; } catch { return 0; } };
const addDays = (day, n) => { const d = new Date(`${day}T00:00:00.000Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export default {
  id: "variation-office-draft",
  title: "Variation dockets from the office: owner + coordinator only, any job of the last 30 days whatever its allocations, owned by the office login and never on a link, \"Prepared in the office by <name>\", sent to the client with no Lobos signature, no $",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/lib/variations/officeDrafts.ts") || "needs lib/variations/officeDrafts.ts",
  async run(t, c) {
    const db = c.db;
    if (!db) return t.block("no test database handle");
    if (!db.variationSignRequest) return t.block("no VariationSignRequest table - schema not pushed");
    for (const k of ["OWNER", "COORDINATOR", ...NO]) if (!c.users[k]) return t.block(`no ${k} test login`);
    const net0 = netLines(c);
    const tag = Date.now().toString(36);
    const made = { people: [], links: [], projects: [] };
    const seen = [];
    const keep = (what, text) => { seen.push([what, text]); let j = null; try { j = JSON.parse(text); } catch { /* */ } return j; };
    const go = async (method, path, who, body) => {
      const r = await c.req(method, path, who, body);
      const text = await r.text().catch(() => "");
      return { status: r.status, body: keep(`${method} ${path.replace(/\/api\/site\/[^/]+/, "/api/site/<link>")}`, text), text };
    };
    const link = (l, rest, method = "GET", body) => go(method, c.site(l, rest), null, body);
    try {
      // ---- seed ----
      const S = await db.resource.create({ data: { name: `RC Office super ${tag}`, type: "PERSONNEL", category: "Site Manager", role: "Supervisor", status: "AVAILABLE" } });
      made.people.push(S.id);
      const P = await db.project.create({ data: { name: `RC Office job ${tag}`, status: "ACTIVE", client: "RC Builder", address: "3 Test St Mascot", jobNo: "26_997" } });
      const T = await db.project.create({ data: { name: `TEST rc office ${tag}`, status: "ACTIVE" } });
      made.projects.push(P.id, T.id);
      const job = (projectId, title, day, x = {}) => db.job.create({ data: { projectId, title, date: new Date(`${day}T00:00:00.000Z`), shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm", ...x } });
      const J10 = await job(P.id, P.name, addDays(c.today, -10)); // nobody allocated, nobody signed in
      const J30 = await job(P.id, P.name, addDays(c.today, -30), { shift: "NIGHT", startTime: "7pm", endTime: "3am" });
      const J31 = await job(P.id, P.name, addDays(c.today, -31));
      const JF = await job(P.id, P.name, addDays(c.today, 1));
      const JC = await job(P.id, P.name, addDays(c.today, -3), { shift: "NIGHT", startTime: "7pm", endTime: "3am", cancelledAt: new Date() });
      const JS = await job(P.id, P.name, addDays(c.today, -4), { status: "STOOD_DOWN" });
      const JT = await job(T.id, T.name, addDays(c.today, -2));
      const JL = await job(P.id, P.name, c.today); // the supervisor's own job today
      await db.assignment.create({ data: { jobId: JL.id, resourceId: S.id, role: "Supervisor" } });
      const L = await makeLink(db, "SUPERVISOR", S.id);
      made.links.push(L.id);
      const coName = (await db.user.findUnique({ where: { id: c.users.COORDINATOR.id }, select: { name: true } }))?.name;
      const owName = (await db.user.findUnique({ where: { id: c.users.OWNER.id }, select: { name: true } }))?.name;
      const content = (jobId, x = {}) => ({
        jobId, formKey: `rc-od-${tag}-${randomBytes(6).toString("hex")}`, ticks: ["VARIATION", "RUBBISH"], otherText: "",
        tasks: [{ description: `RC office extra wall ${tag}`, men: 3, start: "07:00", finish: "09:00" }], items: [{ quantity: 2, unit: "LOADS", type: "Mixed waste", comment: "" }],
        note: "Asked by the builder on the phone", photoIds: [], customerName: "", customerPosition: "", lobosPosition: "", ...x,
      });

      // ---- (1) who ----
      t.status((await go("GET", OFF, null)).status, 401, "office form: no login");
      for (const k of NO) {
        t.status((await go("GET", OFF, k)).status, 403, `office form view: ${k}`);
        t.status((await go("POST", `${OFF}/drafts`, k, content(J10.id))).status, 403, `office draft start: ${k}`);
        t.status((await go("POST", `${OFF}/media/start`, k, { jobId: J10.id, kind: "PHOTO", mime: "image/jpeg", size: 1000 })).status, 403, `office photo start: ${k}`);
      }
      const vw = await go("GET", OFF, "COORDINATOR");
      t.status(vw.status, 200, "office form view: the coordinator");
      t.status((await go("GET", OFF, "OWNER")).status, 200, "office form view: the owner");
      t.ok(vw.body?.lobosName === coName && vw.body?.office === true && /^office:/.test(vw.body?.personId ?? "") && Array.isArray(vw.body?.sent) && vw.body.sent.length === 0, "the form: prepared by the login, no sent list", JSON.stringify({ n: vw.body?.lobosName, p: vw.body?.personId }));

      // ---- (2) which jobs ----
      const ids = new Set((vw.body?.jobs ?? []).map((j) => j.id));
      t.ok(ids.has(J10.id) && ids.has(J30.id) && ids.has(JL.id), "offered: 10 days back with nobody allocated, 30 days back, today", JSON.stringify([ids.has(J10.id), ids.has(J30.id), ids.has(JL.id)]));
      t.ok(!ids.has(J31.id) && !ids.has(JF.id) && !ids.has(JC.id) && !ids.has(JS.id) && !ids.has(JT.id), "not offered: 31 days back, tomorrow, cancelled, stood down, a TEST project", JSON.stringify([ids.has(J31.id), ids.has(JF.id), ids.has(JC.id), ids.has(JS.id), ids.has(JT.id)]));
      for (const [name, j] of [["31 days back", J31], ["tomorrow", JF], ["cancelled", JC], ["stood down", JS], ["a TEST project", JT]]) t.status((await go("POST", `${OFF}/drafts`, "COORDINATOR", content(j.id))).status, 403, `office draft refused: ${name}`);
      t.ok(/30 days/.test((await go("POST", `${OFF}/drafts`, "COORDINATOR", content(J31.id))).body?.error ?? ""), "the words: today or the last 30 days");

      // ---- (3) the draft ----
      t.status((await go("POST", `${OFF}/drafts`, "COORDINATOR", content(J10.id, { note: "That's $500 extra" }))).status, 400, "a dollar figure refused");
      t.status((await go("POST", `${OFF}/drafts`, "COORDINATOR", content(J10.id, { replaces: "V-0001" }))).status, 400, "replacing a sent docket refused");
      const st = await go("POST", `${OFF}/drafts`, "COORDINATOR", content(J10.id));
      t.status(st.status, 201, "the coordinator saves a draft on a job 10 days back with nobody allocated");
      const D = st.body?.draft;
      const row = await db.variationDraft.findUnique({ where: { id: D?.id ?? "-" } });
      t.ok(row?.status === "OPEN" && row.officeUserId === c.users.COORDINATOR.id && row.officeUserName === coName && row.resourceId === `office:${c.users.COORDINATOR.id}` && row.siteLinkId === row.resourceId && row.linkKind === "OFFICE" && row.jobId === J10.id,
        "kept under the office login - person and link 'office:<id>', kind OFFICE, its job", JSON.stringify({ k: row?.linkKind, r: row?.resourceId?.slice(0, 7) }));
      t.ok(!!row && !/signature|iVBOR/i.test(row.content), "no signature in the draft");
      // photo, through the checked upload path
      const put = async (url, bytes, ct) => (await fetch(url, { method: "PUT", headers: { "Content-Type": ct }, body: bytes })).status;
      const bytes = jpeg(30_000);
      const ps = await go("POST", `${OFF}/media/start`, "COORDINATOR", { area: "VARIATION", jobId: J10.id, draftId: D?.id, kind: "PHOTO", mime: "image/jpeg", size: bytes.length });
      let photoId = null;
      if (ps.status === 201) {
        await put(ps.body.put.url, bytes, ps.body.put.contentType);
        const pd = await go("POST", `${OFF}/media/complete`, "COORDINATOR", { mediaId: ps.body.mediaId });
        photoId = ps.body.mediaId;
        const m = await db.mediaObject.findUnique({ where: { id: photoId } });
        t.ok(pd.status === 200 && pd.body?.ref === `media:${photoId}` && m?.state === "READY" && m.userId === c.users.COORDINATOR.id && m.siteLinkId === null && m.jobId === J10.id, "a photo uploads (the local fake bucket), checked READY, the office login as its source", JSON.stringify({ s: pd.status, st: m?.state }));
        t.status((await go("POST", `${OFF}/media/start`, "COORDINATOR", { jobId: J10.id, kind: "VIDEO", mime: "video/mp4", size: 1000, durationSec: 5 })).status, 400, "a video refused (photos only)");
        t.status((await go("POST", `${OFF}/media/start`, "COORDINATOR", { jobId: J31.id, kind: "PHOTO", mime: "image/jpeg", size: 1000 })).status, 403, "a photo for a job 31 days back refused");
        const bad = jpeg(2000); bad[0] = 0x00;
        const pb = await go("POST", `${OFF}/media/start`, "COORDINATOR", { jobId: J10.id, kind: "PHOTO", mime: "image/jpeg", size: bad.length });
        if (pb.status === 201) { await put(pb.body.put.url, bad, "image/jpeg"); t.status((await go("POST", `${OFF}/media/complete`, "COORDINATOR", { mediaId: pb.body.mediaId })).status, 422, "not really a photo - refused on its bytes"); }
      } else t.note(`photo start ${ps.status} - large uploads not on in this run`);
      const sv = await go("POST", `${OFF}/drafts/${D?.id}`, "OWNER", { ...content(J10.id, { photoIds: photoId ? [photoId] : [] }), version: D?.version });
      t.status(sv.status, 200, "the owner opens the coordinator's office draft and saves a change (with the photo)");
      t.status((await go("POST", `${OFF}/drafts/${D?.id}`, "COORDINATOR", { ...content(J10.id), version: D?.version })).status, 409, "a save from a stale copy 409");
      const op = await go("GET", `${OFF}/drafts/${D?.id}`, "OWNER");
      t.ok(op.status === 200 && op.body?.draft?.startedBy === coName && op.body.draft.content?.tasks?.length === 1 && op.body.draft.content.items?.[0]?.unit === "LOADS", "open: who started it, the task and the load", JSON.stringify({ s: op.status, by: op.body?.draft?.startedBy }));

      // ---- (4) never on any link ----
      const ld = await link(L, "/variation/drafts");
      t.ok(ld.status === 200 && !(ld.body?.rows ?? []).some((r) => r.id === D?.id) && !ld.text.includes(D?.id ?? "-"), "the supervisor's drafts list hasn't got it");
      const lv = await link(L, "/variation");
      t.ok(lv.status === 200 && !lv.text.includes(D?.id ?? "-"), "nor the supervisor's docket screen");
      t.status((await link(L, `/variation/drafts/${D?.id}`)).status, 404, "a link's GET of the office draft's id");
      t.status((await link(L, `/variation/drafts/${D?.id}`, "POST", { ...content(J10.id), version: sv.body?.draft?.version })).status, 404, "a link's save of it");
      t.status((await link(L, `/variation/drafts/${D?.id}/discard`, "POST", { version: sv.body?.draft?.version })).status, 404, "a link's discard of it");
      t.status((await link(L, "/variation/sign-links", "POST", { drafts: [{ id: D?.id, version: sv.body?.draft?.version }], includePhotos: false, lobosPosition: "Site supervisor", lobosSignature: PNG })).status, 404, "a link's send-to-client of it");
      if (photoId) t.status((await link(L, `/variation/media/${photoId}?draft=${D?.id}`)).status, 404, "a link's look at its photo");

      // ---- (5) the list, send, sign ----
      const one = await go("GET", `/api/variations/drafts/${D?.id}`, "COORDINATOR");
      t.ok(one.body?.draft?.office === true && one.body.draft.supervisor === `Prepared in the office by ${coName}`, "the unsigned list: Prepared in the office by <name>", one.body?.draft?.supervisor);
      t.ok((await go("GET", "/api/variations/drafts", "OWNER")).body?.officeDrafts === true, "the list says the office form is on");
      const cur = await db.variationDraft.findUnique({ where: { id: D?.id ?? "-" } });
      const so = await go("POST", "/api/variations/sign-links", "OWNER", { drafts: [{ id: D?.id, version: cur?.version }], includePhotos: true });
      t.status(so.status, 201, "the owner sends it to the client - no pad");
      t.status((await go("POST", `${OFF}/drafts/${D?.id}`, "OWNER", { ...content(J10.id), version: (await db.variationDraft.findUnique({ where: { id: D?.id ?? "-" } }))?.version })).status, 409, "while it's with the client an office save 409");
      const sec = (so.body?.url ?? "").split("/site/vsign/")[1] ?? "";
      const page = await go("GET", `/api/site/vsign/${sec}`, null);
      const pd = page.body?.page?.dockets?.[0];
      t.ok(pd?.preparedInOffice === true && pd.supervisor === coName && page.body?.page?.lobos === null && !page.text.includes(D?.id ?? "-"), "the client's page: prepared in the office by <name>, no Lobos signer line, no ids", JSON.stringify({ p: pd?.preparedInOffice, s: pd?.supervisor }));
      const sg = await go("POST", `/api/site/vsign/${sec}`, null, { action: "SIGN", n: 1, mark: pd?.mark, name: "Kim Builder", position: "PM", ack: true, signature: PNG });
      t.ok(sg.status === 201 && /^V-\d{4,}$/.test(sg.body?.signed ?? ""), "the client signs - a V-number", `${sg.status} ${sg.body?.signed}`);
      const q = await db.variationSignRequest.findFirst({ where: { tokenHash: createHash("sha256").update(sec).digest("hex") }, include: { items: true } });
      const dk = await db.variationDocket.findUnique({ where: { id: q?.items?.[0]?.docketId ?? "-" }, include: { signatures: true } });
      t.ok(!!dk && dk.officePreparedBy === coName && dk.resourceId === null && dk.linkKind === "OFFICE" && /^office:/.test(dk.siteLinkId) && dk.lobosName === owName && dk.lobosPosition === null && dk.jobId === J10.id && dk.day === addDays(c.today, -10),
        "the docket: prepared in the office by the coordinator, no supervisor, the owner as the Lobos person, the job's own day", JSON.stringify({ by: dk?.officePreparedBy === coName, r: dk?.resourceId, k: dk?.linkKind }));
      t.ok(dk?.signatures.length === 1 && dk.signatures[0].role === "CUSTOMER", "one signature - the client's");
      t.ok(!!dk && (!photoId || JSON.parse(dk.photoIds).includes(photoId)), "with its photo");
      t.ok((await db.variationDraft.findUnique({ where: { id: D?.id ?? "-" } }))?.status === "SENT", "the office draft is SENT");
      const det = await go("GET", `/api/variations/${dk?.id}`, "COORDINATOR");
      const dd = det.body?.docket ?? det.body;
      t.ok(dd?.officePreparedBy === coName && dd.remote?.supervisor === null && dd.remote?.noLobosSignature === true && dd.draftStartedBy === null && dd.supervisor === `Prepared in the office by ${coName}`, "the docket page: Prepared in the office by <name>, no 'Supervisor on site', no Lobos signature", JSON.stringify({ p: dd?.officePreparedBy, s: dd?.remote?.supervisor }));
      // The whole list holds other checks' made-up projects (108 / 127 put "$" in their client names on purpose) - only this
      // docket's own row is scanned for money.
      const lr = await c.json("/api/variations", "MANAGER");
      const mine = lr.body?.rows?.find((r) => r.id === dk?.id);
      keep("GET /api/variations (this docket's row)", JSON.stringify(mine ?? null));
      t.ok(mine?.supervisor === `Prepared in the office by ${coName}`, "the Variations list: Prepared in the office by <name>", mine?.supervisor);

      // ---- (6) the phone is unchanged; discard ----
      const phone = await link(L, "/variation", "POST", { ...content(JL.id), customerName: "Kim Builder", customerPosition: "PM", customerSignature: PNG, lobosPosition: "Site supervisor", lobosSignature: "", signedMark: "x" });
      t.status(phone.status, 400, "a phone's Send without a Lobos signature is still refused");
      const D2 = (await go("POST", `${OFF}/drafts`, "OWNER", content(J30.id))).body?.draft;
      t.ok(!!D2, "the owner saves an office draft on a night job 30 days back");
      t.status((await go("POST", `${OFF}/drafts/${D2?.id}/discard`, "MANAGER", { version: D2?.version })).status, 403, "a Manager can't discard it");
      t.status((await go("POST", `${OFF}/drafts/${D2?.id}/discard`, "COORDINATOR", { version: D2?.version })).status, 200, "the coordinator discards it");
      t.ok((await db.variationDraft.findUnique({ where: { id: D2?.id ?? "-" } }))?.status === "DISCARDED", "kept, DISCARDED");
      t.status((await go("POST", `${OFF}/drafts/${D2?.id}/discard`, "COORDINATOR", { version: D2?.version })).status, 409, "discarding it again 409");
      t.status((await go("GET", `${OFF}/drafts/${L.id}`, "OWNER")).status, 404, "the office route by a phone draft's / any other id 404");

      // ---- (7) ----
      const bad = seen.filter(([, text]) => !noMoney(text));
      t.ok(bad.length === 0, "no dollar figure in any reply", bad.map(([w]) => w).join(", "));
      t.ok(netLines(c) === net0, "no outbound call");
    } finally {
      await db.siteLink.updateMany({ where: { id: { in: made.links } }, data: { revokedAt: new Date() } }).catch(() => {});
      await db.resource.updateMany({ where: { id: { in: made.people } }, data: { active: false } }).catch(() => {});
      await db.project.updateMany({ where: { id: { in: made.projects } }, data: { status: "COMPLETED" } }).catch(() => {});
    }
  },
};
