// "Send to client to sign" (Ilies, 16 Dec 2026) - the plain rules and the shape of the code: node --import tsx --test.
// The database side (the lock, a second answer, a race, the docket made, decline, cancel, expiry, who may) is release
// check 127.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { linkSafe } from "./rules";
import { parseDraft, type DraftContent } from "./draftRules";
import {
  CLIENT_DECLARATION, DRAFT_WITH_CLIENT, ONE_PROJECT, SIGN_LINK_LIMITS, allDone, buildSnapshot, clientDocket, clientLobosLine, closedPage, isOfficeSend, declinedAlert, isLive, itemState,
  linkExpiry, parseCancel, parseClient, parseSend, projectKeyOf, readSnapshot, requestState, signLinksOn, snapshotJson, type Snapshot, type SnapshotJob,
} from "./signLinkRules";

const src = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const PNG = "data:image/png;base64,iVBORw0KGgo=";
const MARK = "a".repeat(64);
const JOB: SnapshotJob = { id: "jobjobjobjob", projectId: "projprojproj", day: "2026-12-15", night: false, projectName: "Prestons", jobNo: "26_408", address: "1 Main St", client: "Builder Co" };
const content = (x: Record<string, unknown>): DraftContent => { const d = parseDraft(x); assert.ok(!("error" in d), JSON.stringify(d)); return d as DraftContent; };
const FULL = content({
  ticks: ["VARIATION"], tasks: [{ description: "Extra wall", men: 3, start: "7:00", finish: "10:30", hours: null }],
  items: [{ quantity: 2, unit: "LOADS", type: "Mixed waste", comment: "" }], note: "Gate 3", photoIds: ["photophoto01"],
});
const snap = (c = FULL): Snapshot => { const s = buildSnapshot(c, JOB, "Tom Supervisor", "LOADS"); assert.ok(!("error" in s), JSON.stringify(s)); return s as Snapshot; };

test("the switch: off with VARIATION_SIGN_LINKS=off, and with VARIATION_DOCKETS=off", () => {
  assert.equal(signLinksOn({}), true);
  assert.equal(signLinksOn({ VARIATION_SIGN_LINKS: "OFF" }), false);
  assert.equal(signLinksOn({ VARIATION_DOCKETS: "off" }), false);
});

test("the snapshot: only a complete docket goes on a link; the same draft always gives the same hash", () => {
  const empty = buildSnapshot(content({}), JOB, "Tom", "LOADS");
  assert.ok("error" in empty, "an empty draft is refused");
  const a = snapshotJson(snap()), b = snapshotJson(snap());
  const h = (s: string) => createHash("sha256").update(s).digest("hex");
  assert.equal(h(a), h(b));
  assert.notEqual(h(a), h(snapshotJson(snap(content({ ...FULL, note: "Gate 4" })))), "a change changes the mark");
  const back = readSnapshot(a)!;
  assert.deepEqual(back, snap());
  assert.equal(back.tasks[0].hours, 10.5, "hours from start - finish x men, as a docket");
  assert.equal(readSnapshot("not json"), null);
  assert.equal(readSnapshot(JSON.stringify({ v: 2 })), null);
  // No signature can ever be in it - the snapshot is built field by field.
  assert.ok(!/png|signature/i.test(a));
});

test("one project per link", () => {
  assert.equal(projectKeyOf({ id: "j1", projectId: "p1" }), "p1");
  assert.equal(projectKeyOf({ id: "j1", projectId: null }), "JOB:j1");
  assert.match(ONE_PROJECT, /one project/);
});

test("the states: open, closed when every docket is answered, expired, cancelled - and the lock", () => {
  const now = new Date("2026-12-16T01:00:00Z");
  const live = { closedAt: null, cancelledAt: null, expiresAt: linkExpiry(now) };
  assert.equal(linkExpiry(now).getTime() - now.getTime(), 7 * 86_400_000);
  assert.equal(requestState(live, now), "OPEN");
  assert.equal(requestState({ ...live, expiresAt: now }, now), "EXPIRED", "expiry is exclusive");
  assert.equal(requestState({ ...live, cancelledAt: now }, now), "CANCELLED");
  assert.equal(requestState({ ...live, closedAt: now }, now), "CLOSED");
  const waiting = { signedAt: null, declinedAt: null };
  const signed = { signedAt: now, declinedAt: null };
  const declined = { signedAt: null, declinedAt: now };
  assert.deepEqual([itemState(waiting), itemState(signed), itemState(declined)], ["OPEN", "SIGNED", "DECLINED"]);
  // Locked only while its docket waits on an open link.
  assert.equal(isLive(waiting, live, now), true);
  assert.equal(isLive(declined, live, now), false, "a decline hands the draft back");
  assert.equal(isLive(waiting, { ...live, cancelledAt: now }, now), false, "cancelling unlocks");
  assert.equal(isLive(waiting, { ...live, expiresAt: new Date(now.getTime() - 1) }, now), false, "running out unlocks");
  assert.equal(allDone([signed, declined]), true);
  assert.equal(allDone([signed, waiting]), false);
  assert.equal(allDone([]), false);
  assert.match(DRAFT_WITH_CLIENT, /cancel the link to change it/);
});

test("what a sender sends", () => {
  const good = { drafts: [{ id: "draftdraft01", version: 3 }], includePhotos: false, lobosPosition: "Operations Manager", lobosSignature: PNG };
  assert.ok(!("error" in parseSend(good)));
  assert.ok("error" in parseSend({ ...good, drafts: [] }));
  assert.ok("error" in parseSend({ ...good, drafts: [{ id: "x", version: 1 }] }));
  assert.ok("error" in parseSend({ ...good, includePhotos: "yes" }), "photos must be said - off by default on the screen");
  assert.ok("error" in parseSend({ ...good, lobosPosition: "x" }));
  assert.ok("error" in parseSend({ ...good, lobosPosition: "Boss $500" }));
  assert.ok("error" in parseSend({ ...good, lobosPosition: "Ma​nager" }), "hidden characters refused");
  assert.ok("error" in parseSend({ ...good, lobosSignature: "" }), "a phone send still needs a Lobos signature");
  assert.ok("error" in parseSend({ drafts: good.drafts, includePhotos: false }), "a phone send without a signature or position is refused");
  // An office send has no Lobos signature or position (Ilies, 16 Dec 2026: "no signature require from office").
  const off = parseSend({ drafts: good.drafts, includePhotos: true }, true);
  assert.ok(!("error" in off), "an office send without a pad is fine");
  if (!("error" in off)) { assert.equal(off.lobosSignature, null); assert.equal(off.lobosPosition, null); }
  const offExtra = parseSend(good, true);
  assert.ok(!("error" in offExtra) && offExtra.lobosSignature === null && offExtra.lobosPosition === null, "anything sent for them from the office is ignored");
  assert.ok("error" in parseSend({ drafts: [], includePhotos: true }, true));
  assert.ok("error" in parseSend({ ...good, drafts: Array.from({ length: SIGN_LINK_LIMITS.draftsPerLink + 1 }, (_, i) => ({ id: `draftdraft${String(i).padStart(2, "0")}`, version: 1 })) }));
  const dup = parseSend({ ...good, drafts: [good.drafts[0], good.drafts[0]] });
  assert.ok(!("error" in dup) && dup.drafts.length === 1);
  assert.ok("error" in parseCancel({ reason: "x" }));
  assert.ok("error" in parseCancel({ reason: "price $200 wrong" }));
  assert.ok(!("error" in parseCancel({ reason: "Needs a change" })));
});

test("what the client sends", () => {
  const sign = { action: "SIGN", n: 1, mark: MARK, name: "Sam Client", position: "Site manager", ack: true, signature: PNG };
  assert.ok(!("error" in parseClient(sign)));
  assert.ok("error" in parseClient({ ...sign, ack: false }), "must tick that they've read it");
  assert.ok("error" in parseClient({ ...sign, mark: "short" }), "no mark = an out of date page");
  assert.ok("error" in parseClient({ ...sign, name: "S" }));
  assert.ok("error" in parseClient({ ...sign, name: "x".repeat(81) }));
  assert.ok("error" in parseClient({ ...sign, position: "P" }));
  assert.ok("error" in parseClient({ ...sign, n: 0 }));
  assert.ok("error" in parseClient({ ...sign, signature: "" }));
  const decline = { action: "DECLINE", n: 2, mark: MARK, reason: "Hours are wrong" };
  assert.ok(!("error" in parseClient(decline)));
  assert.ok("error" in parseClient({ ...decline, reason: "no" }), "3 characters at least");
  assert.ok("error" in parseClient({ ...decline, reason: "x".repeat(501) }));
  assert.ok("error" in parseClient({ ...decline, reason: "Should be $400" }), "no amounts");
  assert.ok("error" in parseClient({ ...decline, reason: "Wrong‮hours" }), "hidden characters refused");
  assert.ok("error" in parseClient({ ...decline, action: "MAYBE" }));
});

test("the client's page: no money, no ids, and a closed link shows only its state", () => {
  const s = snap();
  const d = clientDocket(s, 1, "OPEN", MARK, ["/api/site/vsign/photo/t1"], null, null);
  assert.equal(d.supervisor, "Tom Supervisor");
  assert.equal(d.totalHours, 10.5);
  assert.deepEqual(d.items.map((x) => x.qty), ["2 loads"]);
  assert.equal(d.photoCount, 1);
  const text = JSON.stringify(d);
  assert.ok(linkSafe(d));
  assert.ok(!text.includes(JOB.id) && !text.includes("projprojproj") && !text.includes("photophoto01"), "no internal ids");
  assert.deepEqual(clientDocket(s, 1, "SIGNED", MARK, ["/x"], "Sam", 12).photos, [], "photos only while it waits");
  assert.equal(clientDocket(s, 1, "SIGNED", MARK, [], "Sam", 12).docketNo, "V-0012");
  // Money in a job name never reaches the client.
  const money = buildSnapshot(FULL, { ...JOB, projectName: "Prestons $5,000 job" }, "Tom", "LOADS") as Snapshot;
  assert.ok(!money.job.projectName.includes("$"));
  for (const st of ["CLOSED", "EXPIRED", "CANCELLED"] as const) {
    const p = closedPage(st);
    assert.deepEqual([p.project, p.dockets.length, p.lobos, p.address], ["", 0, null, null]);
    assert.ok(p.message && linkSafe(p));
  }
});

test("the decline alert: amount-free, never the reason", () => {
  const a = declinedAlert("Prestons", true);
  assert.equal(a.body, "Client didn't agree to a variation docket - Prestons");
  assert.equal(a.url, "/variations#unsigned-drafts");
  assert.equal(declinedAlert("Prestons", false).url, "?go=variation");
  assert.ok(!/\$/.test(JSON.stringify(declinedAlert("Job $5,000", true))));
});

test("the store: conditional writes, nothing deleted, the docket made the same way (source)", () => {
  const s = src("src/lib/variations/signLinks.ts");
  assert.ok(!/variationSignRequest(Item)?\.(update|delete|deleteMany|upsert)\(/.test(s), "status changes are conditional updateMany only");
  assert.ok(!/variationDraft\.(update|delete|deleteMany|upsert)\(/.test(s));
  // Every draft write is conditional on OPEN + the version (as drafts.test.ts asks of the drafts' own files).
  for (const m of s.matchAll(/variationDraft\.updateMany\(\{ where: \{([^}]*)\}/g)) assert.ok(/status: "OPEN", version:/.test(m[1]), m[1]);
  // Answers: conditional on nobody having answered yet.
  for (const m of s.matchAll(/variationSignRequestItem\.updateMany\(\{\s*where: \{([^}]*)\}/g)) assert.ok(/signedAt: null|docketId: null/.test(m[1]), m[1]);
  assert.match(s, /where: \{ id: requestId, cancelledAt: null, closedAt: null, expiresAt: \{ gt: now \} \}/, "a cancel only of a live link");
  assert.match(s, /allocateNumber\(/);
  assert.match(s, /serial\(/);
  assert.match(s, /formKey: `vsign-\$\{item\.id\}`/, "VariationDocketForm idempotency");
  assert.match(s, /void alertSigned\(made\.id\)/, "the usual signed alert");
  assert.match(s, /role: "CUSTOMER"[\s\S]*role: "LOBOS"/, "both signatures on a phone-sent docket");
  assert.match(s, /\.\.\.\(lobos\.lobosPng && lobos\.lobosBytes != null && lobos\.lobosSha256 \? \[\{ role: "LOBOS"/, "an office send: the client's signature only, no LOBOS row");
  assert.match(s, /q\.lobosSha256 && client\.sha256 === q\.lobosSha256/, "the two signatures can't be identical - where there is a Lobos one");
  assert.match(s, /if \(sender\.kind === "LINK"\) \{\s*const parsed = parseSignature/, "only the phone signs for Lobos");
  assert.ok(!/waiting for the supervisor|countersign|counter-sign/i.test(s), "no counter-sign path (Ilies, 16 Dec 2026)");
  // No outbound connection, no email or SMS.
  assert.ok(!/fetch\(|nodemailer|twilio|sendMail|smtp/i.test(s));
  // The lock sits where save, discard and the ordinary Send all go through.
  assert.match(src("src/lib/variations/draftAccess.ts"), /if \(await liveItemFor\(draft\.id, now\)\) return \{ error: DRAFT_WITH_CLIENT, status: 409 \}/);
  assert.ok(!/\.(create|update|updateMany|upsert|delete|deleteMany)\(/.test(src("src/lib/variations/signLinkLock.ts")), "the lock only reads");
});

test("the routes: POST only for the office, no-login client page under /site and /api/site (source)", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = path.join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
  const office = walk(path.join(process.cwd(), "src/app/api/variations/sign-links"));
  assert.ok(office.length >= 2);
  for (const f of office) {
    const r = readFileSync(f, "utf8");
    assert.ok(/guardUnsignedDrafts\(\)/.test(r) && !/export const (GET|PUT|PATCH|DELETE)/.test(r), f);
  }
  const client = src("src/app/api/site/vsign/[secret]/route.ts");
  assert.match(client, /isVSignSecret\(secret\)/);
  assert.match(client, /signBodyBytes/);
  assert.ok(client.indexOf("isVSignSecret(secret)", client.indexOf("export const POST")) < client.indexOf("cappedBody("), "the link's shape before the body");
  for (const f of walk(path.join(process.cwd(), "src/app/api/site/vsign"))) assert.ok(!/export const (PUT|PATCH|DELETE)/.test(readFileSync(f, "utf8")), f);
});

test("VSL-001: the address is checked first, the link only once it's found; the map is capped (source)", () => {
  const r = src("src/app/api/site/vsign/[secret]/route.ts");
  for (const m of ["GET", "POST"]) {
    const at = r.indexOf(`export const ${m}`);
    assert.ok(r.indexOf("ipTooFast(", at) > at && r.indexOf("ipTooFast(", at) < r.indexOf(m === "GET" ? "clientPage(" : "clientAct(", at), m);
  }
  assert.match(r, /clientPage\(secret, new Date\(\), \(id\) => linkTooFast\("read", id\)\)/);
  assert.match(r, /clientAct\(secret, read\.b, ipOf\(req\), new Date\(\), \(id\) => linkTooFast\("write", id\)\)/);
  const s = src("src/lib/variations/signLinks.ts");
  for (const f of ["clientPage", "clientAct"]) {
    const at = s.indexOf(`export async function ${f}(`);
    const found = s.indexOf("requestFor(", at);
    assert.ok(found > at && s.indexOf("tooFast?.(", at) > found, `${f}: the link's count only after requestFor finds it`);
  }
  const route = src("src/lib/variations/signLinkRoute.ts");
  assert.match(route, /MAX_KEYS = 10_000/);
  assert.ok(!/clientTooFast/.test(route + r));
});

test("VSL-002: no secret from a vsign / sign address is logged", async () => {
  const { logPath } = await import("../apiHandler");
  const secret = "S3cretS3cretS3cretS3cretS3cretS3cretS3cretAB";
  assert.equal(logPath(`/api/site/vsign/${secret}`), "/api/site/vsign/[secret]");
  assert.equal(logPath(`/api/site/vsign/photo/${secret}`), "/api/site/vsign/photo/[ticket]");
  assert.equal(logPath(`/api/site/sign/${secret}`), "/api/site/sign/[secret]");
  assert.equal(logPath(`/api/site/${secret}/variation`), "/api/site/[link]/variation");
  assert.equal(logPath(`/api/site/in/${secret}`), "/api/site/in/[code]");
  // A route that throws: the log line never carries the secret.
  const { withErrorHandling } = await import("../apiHandler");
  const lines: string[] = [];
  const was = console.error;
  console.error = (...a: unknown[]) => { lines.push(a.map(String).join(" ")); };
  try {
    const h = withErrorHandling(async () => { throw new Error("boom"); });
    const req = { method: "POST", nextUrl: { pathname: `/api/site/vsign/${secret}` } } as unknown as Parameters<typeof h>[0];
    const res = await h(req, {} as never);
    assert.equal(res.status, 500);
  } finally { console.error = was; }
  assert.ok(lines.length > 0 && lines.every((l) => !l.includes(secret)), lines.join("\n"));
});

test("VSL-003 / VSL-004 / VSL-008: switched off = not locked; a stray tidy and the reminder skip a draft with the client (source)", () => {
  const lock = src("src/lib/variations/signLinkLock.ts");
  assert.match(lock, /requestId: string \} \| null> \{\s*if \(!signLinksOn\(\)\) return null;/);
  assert.match(lock, /if \(on\) out\.set\(r\.draftId, \{ \.\.\.base, state: "WITH_CLIENT"/);
  assert.match(src("src/lib/variations/store.ts"), /if \(stray && !\(await liveItemFor\(stray\.id, now, tx\)\)\)/);
  const rem = src("src/lib/variations/draftReminder.ts");
  assert.ok(rem.indexOf("if (await liveItemFor(d.id, now)) continue;") > 0 && rem.indexOf("if (await liveItemFor(d.id, now)) continue;") < rem.indexOf("remindedAt: now"));
});

test("VSL-006: the client's words name the internet address", () => {
  assert.match(CLIENT_DECLARATION, /my name, my signature and the internet address I signed from/);
});

test("VSL-007: links are made only with the https photos address (loopback http for tests); never the request's host", async () => {
  const { vsignBase, vsignUrl } = await import("./signLinkRoute");
  assert.equal(vsignBase({ SITE_BASE_URL: "https://photos.lobostools.com.mx" }), "https://photos.lobostools.com.mx");
  assert.equal(vsignBase({ SITE_BASE_URL: "https://photos.lobostools.com.mx/" }), "https://photos.lobostools.com.mx");
  assert.equal(vsignBase({}), null);
  assert.equal(vsignBase({ SITE_BASE_URL: "" }), null);
  assert.equal(vsignBase({ SITE_BASE_URL: "http://photos.lobostools.com.mx" }), null, "plain http refused");
  assert.equal(vsignBase({ SITE_BASE_URL: "http://127.0.0.1:3011" }), "http://127.0.0.1:3011", "loopback for the release check");
  assert.equal(vsignBase({ SITE_BASE_URL: "https://u:p@photos.lobostools.com.mx" }), null);
  assert.equal(vsignBase({ SITE_BASE_URL: "not a url" }), null);
  assert.equal(vsignUrl("https://photos.lobostools.com.mx", "abc"), "https://photos.lobostools.com.mx/site/vsign/abc");
  for (const f of ["src/app/api/variations/sign-links/route.ts", "src/app/api/site/[token]/variation/sign-links/route.ts"]) {
    const r = src(f);
    assert.match(r, /if \(!base\) return draftReply\(\{ error: SIGN_LINKS_NOT_SET_UP \}, 503\)/, f);
    assert.ok(!/req\.(nextUrl|url|headers\.get\("host"\))/.test(r.replace(/req\.headers\.get\("cf-connecting-ip"\)/g, "")), f);
  }
});

test("VSL-009: noindex on the client's page and its API", () => {
  const cfg = src("next.config.js");
  assert.match(cfg, /source: "\/site\/vsign\/:path\*", headers: \[\{ key: "X-Robots-Tag", value: "noindex/);
  assert.match(cfg, /source: "\/api\/site\/vsign\/:path\*", headers: \[\{ key: "X-Robots-Tag", value: "noindex/);
  assert.match(src("src/app/site/vsign/[secret]/layout.tsx"), /robots: \{ index: false, follow: false/);
  assert.match(src("src/app/site/vsign/[secret]/page.tsx"), /visibilitychange/, "photo tickets renewed when the page comes back");
});

test("VSL-005 / VSL-010 and the office send: what the docket page shows (source)", () => {
  const st = src("src/lib/variations/store.ts");
  assert.match(st, /sameIp: !!i\.ip && !!q\.createdIp && i\.ip === q\.createdIp/);
  assert.match(st, /supervisor: draft\?\.officeUserId \? null : person\?\.name \?\? draft\?\.personName \?\? null/); // an office draft: no supervisor (16 Dec 2026)
  assert.match(st, /noLobosSignature: isOfficeSend\(q\)/);
  const page = src("src/app/variations/[id]/page.tsx");
  assert.match(page, /Signed from the same internet address that made the link\./);
  assert.match(page, /Supervisor on site: \{d\.remote\.supervisor\}/);
  assert.match(page, /Sent from the office by \{d\.remote\.sentBy\} on \{when\(d\.remote\.lobosSignedAt\)\} - no Lobos signature\./);
  assert.match(page, /d\.remote\?\.noLobosSignature\s*\? <OfficeSent/);
  const send = src("src/lib/variations/signLinks.ts");
  assert.match(send, /createdIp: sender\.ip/);
  assert.match(send, /parseSend\(body, sender\.kind === "OFFICE"\)/);
  // The office panel sends no pad and no position.
  const ui = src("src/components/variations/SignLinkSend.tsx");
  assert.match(ui, /\{!office && <SignaturePad/);
});

test("VSL-011: an office send is told by the link's kind only - a phone send whose supervisor has an empty name is still signed by Lobos", () => {
  const phone = { createdKind: "LINK", lobosName: "", lobosPosition: "Site supervisor", lobosSha256: "b".repeat(64) };
  assert.equal(isOfficeSend(phone), false);
  assert.deepEqual(clientLobosLine(phone), { name: "Lobos Contracting", position: "Site supervisor" }, "the client page still shows a Lobos sign-off");
  const office = { createdKind: "OFFICE", lobosName: null, lobosPosition: null, lobosSha256: null };
  assert.equal(isOfficeSend(office), true);
  assert.equal(clientLobosLine(office), null);
  // The same one test everywhere: the docket page's record, the office list / card, the client page and the docket's position.
  const st = src("src/lib/variations/store.ts");
  assert.match(st, /request: \{ createdKind: "OFFICE" \}/);
  assert.doesNotMatch(st, /lobosName: null \}/);
  assert.doesNotMatch(st, /!q\.lobosName/);
  assert.match(st, /officeRow\(r, "TO_PRICE", repl, new Map\(\), office\)/, "the coordinator's card passes the office set");
  assert.match(st, /office: Set<string>\): OfficeRowDTO/, "no default - every caller says which dockets were office sends");
  const send = src("src/lib/variations/signLinks.ts");
  assert.match(send, /lobos: clientLobosLine\(q\)/);
  assert.match(send, /lobosPosition: isOfficeSend\(q\) \? null : q\.lobosPosition/);
  assert.doesNotMatch(send, /lobos: q\.lobosName \?/);
});
