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
  DRAFT_WITH_CLIENT, ONE_PROJECT, SIGN_LINK_LIMITS, allDone, buildSnapshot, clientDocket, closedPage, declinedAlert, isLive, itemState,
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
  assert.ok("error" in parseSend({ ...good, lobosSignature: "" }), "an office send needs a Lobos signature");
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
  assert.match(s, /role: "CUSTOMER"[\s\S]*role: "LOBOS"/, "both signatures on every docket");
  assert.match(s, /client\.sha256 === q\.lobosSha256/, "the two signatures can't be identical");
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
