// Office drafts (Ilies, 16 Dec 2026: "office can select which job regardless of allocations"; "no supervisors. come from office
// (alex r)") - the plain rules and the shape of the code: node --import tsx --test. The database side (a link can't reach one,
// a job with no crew saved, the 403 matrix on the routes, the client signs one) is release check 128.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { OWNER_EMAIL } from "../owner";
import { NOT_RUN } from "../dailyLog/store";
import { OFFICE_JOB_DAYS, isOfficeKey, mayWorkOfficeDrafts, officeDraftsOn, officeJobDayOk, officeJobOk, officeJobWindow, officeKey, preparedWords } from "./officeDraftRules";
import { buildSnapshot, clientDocket, readSnapshot, snapshotJson, type SnapshotJob } from "./signLinkRules";
import { parseDraft, type DraftContent } from "./draftRules";
import { signedAlert } from "./rules";

const src = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const AGENT = "agent@example.test";

test("the 30-day job rule: today and the 30 days before, never a later day", () => {
  assert.equal(OFFICE_JOB_DAYS, 30);
  assert.deepEqual(officeJobWindow("2026-12-16"), { from: "2026-11-16", to: "2026-12-16" });
  assert.equal(officeJobDayOk("2026-12-16", "2026-12-16"), true, "today");
  assert.equal(officeJobDayOk("2026-12-06", "2026-12-16"), true, "10 days ago");
  assert.equal(officeJobDayOk("2026-11-16", "2026-12-16"), true, "30 days ago");
  assert.equal(officeJobDayOk("2026-11-15", "2026-12-16"), false, "31 days ago is refused");
  assert.equal(officeJobDayOk("2026-12-17", "2026-12-16"), false, "tomorrow is refused");
  assert.equal(officeJobDayOk("2026-03-01", "2026-03-01"), true);
  assert.equal(officeJobDayOk("2026-01-30", "2026-03-01"), true, "across February");
  assert.equal(officeJobDayOk("2026-01-29", "2026-03-01"), false);
  assert.equal(officeJobDayOk("nonsense", "2026-12-16"), false);
});

test("which jobs: running, a real site - whoever was or wasn't allocated (there is no allocation input at all)", () => {
  const ok = (x: Partial<{ day: string; status: string; cancelled: boolean; name: string }>) =>
    officeJobOk({ day: "2026-12-06", status: "SCHEDULED", cancelled: false, name: "Prestons", ...x }, "2026-12-16", NOT_RUN);
  assert.equal(ok({}), true, "a job with no crew is fine");
  assert.equal(ok({ cancelled: true }), false);
  for (const s of NOT_RUN) assert.equal(ok({ status: s }), false, s);
  assert.equal(ok({ name: "Yard" }), false);
  assert.equal(ok({ name: "TEST project" }), false);
  assert.equal(ok({ day: "2026-11-15" }), false);
  assert.equal(officeJobOk.length, 3);
  // The server's job list asks the database for the days and running jobs only - never assignments or sign-ins.
  const store = src("src/lib/variations/officeDrafts.ts");
  const list = store.slice(store.indexOf("export async function officeJobs"), store.indexOf("// One job, if the office"));
  assert.doesNotMatch(list, /assignment|attendance|resourceId|loggableJobs/i);
});

test("access: the owner and the COORDINATOR only - Managers, other Admins, directors, the Building Agent 403", () => {
  assert.equal(mayWorkOfficeDrafts({ role: "ADMIN", email: OWNER_EMAIL }, AGENT), true);
  assert.equal(mayWorkOfficeDrafts({ role: "COORDINATOR", email: "alex@loboscontracting.com.au" }, AGENT), true);
  for (const role of ["ADMIN", "MANAGER", "DIRECTOR", "VIEWER", "ACCOUNTS", "TIMESHEETS", "YARD"]) assert.equal(mayWorkOfficeDrafts({ role, email: "someone@loboscontracting.com.au" }, AGENT), false, role);
  assert.equal(mayWorkOfficeDrafts({ role: "MANAGER", email: AGENT }, AGENT), false, "the Building Agent");
  // Every office route goes through the one gate (the unsigned list's guard first, then the switches).
  const gate = src("src/lib/variations/officeDraftRoute.ts");
  assert.match(gate, /guardUnsignedDrafts\(\)/);
  for (const r of ["route.ts", "drafts/route.ts", "drafts/[id]/route.ts", "drafts/[id]/discard/route.ts", "media/[op]/route.ts"]) {
    const s = src(`src/app/api/variations/office/variation/${r}`);
    assert.match(s, /officeGate\("(change|read)"\)/, r);
    assert.doesNotMatch(s, /guard\(|guardOrCoordinator/, r);
  }
  // ...and every function checks again.
  const store = src("src/lib/variations/officeDrafts.ts");
  for (const f of ["officeView", "startOfficeDraft", "saveOfficeDraft", "openOfficeDraft", "discardOfficeDraft"]) assert.match(store.slice(store.indexOf(`function ${f}`)), /^[^\n]*\n\s*if \(!may\(user\)\) return NO;/, f);
});

test("the switches: VARIATION_DOCKETS=off and VARIATION_OFFICE_DRAFTS=off", () => {
  assert.equal(officeDraftsOn({}), true);
  assert.equal(officeDraftsOn({ VARIATION_OFFICE_DRAFTS: "off" }), false);
  assert.equal(officeDraftsOn({ VARIATION_OFFICE_DRAFTS: " OFF " }), false);
  assert.equal(officeDraftsOn({ VARIATION_DOCKETS: "off" }), false);
});

test("an office draft never shows on any link: draftWhere and the reminder ask for officeUserId null; its keys match no link", () => {
  const access = src("src/lib/variations/draftAccess.ts");
  assert.match(access, /export async function draftWhere[^]*?return \{ AND: \[NOT_OFFICE, await linkDrafts\(link, now\)\] \};/);
  assert.match(access, /export const NOT_OFFICE: Prisma\.VariationDraftWhereInput = \{ officeUserId: null \};/);
  // findDraft (every link's way to a draft by id - open, save, discard, send, photos, sign links) goes through draftWhere.
  assert.match(access, /findFirst\(\{ where: \{ AND: \[\{ id \}, await draftWhere\(link, now\)\] \} \}\)/);
  assert.match(access, /const mine: Prisma\.VariationDraftWhereInput = \{ AND: \[\{ status: "OPEN" \}, await draftWhere\(link, now\)\] \};/);
  assert.match(src("src/lib/variations/draftReminder.ts"), /const due = \{ status: "OPEN", officeUserId: null,/);
  const k = officeKey("ckuser0000000001");
  assert.equal(k, "office:ckuser0000000001");
  assert.equal(isOfficeKey(k), true);
  assert.doesNotMatch(k, /^[a-z0-9]{10,40}$/, "never a link or resource id's shape");
  const store = src("src/lib/variations/officeDrafts.ts");
  assert.match(store, /resourceId: key, personName: user\.name\.slice\(0, 80\), siteLinkId: key, linkKind: OFFICE_KIND, backupIds: "\[\]", officeUserId: user\.id/);
  // A link can't send one to the client either (sendFromLink loads through findDraft).
  assert.match(src("src/lib/variations/signLinks.ts"), /\(id\) => findDraft\(link, id, now\), body, now\)/);
});

test("the docket says \"Prepared in the office by Alex R\": the list, the print, the alert, the client's page", () => {
  assert.equal(preparedWords("Alex R"), "Prepared in the office by Alex R");
  const alert = signedAlert({ id: "d1", number: 12, projectName: "Prestons", supervisor: preparedWords("Alex R") });
  assert.equal(alert?.body, "Variation V-0012 signed - Prestons (Prepared in the office by Alex R)");
  const store = src("src/lib/variations/store.ts");
  assert.match(store, /supervisor: r\.officePreparedBy \? preparedWords\(r\.officePreparedBy\) :/);
  assert.match(store, /supervisor: d\.officePreparedBy \? preparedWords\(d\.officePreparedBy\) : d\.lobosName/);
  assert.match(store, /supervisor: draft\?\.officeUserId \? null :/, "no 'Supervisor on site' for an office draft");
  assert.match(src("src/app/variations/[id]/page.tsx"), /Prepared in the office by \{d\.officePreparedBy\}/);
  const signed = src("src/lib/variations/signLinks.ts");
  assert.match(signed, /officePreparedBy: draft\.officeUserId \?/);
  assert.match(signed, /resourceId: q\.createdKind === "LINK" \? q\.createdById : draft\.officeUserId \? null : draft\.resourceId/);
  // The client's page: "Prepared in the office by" instead of "Lobos supervisor".
  const JOB: SnapshotJob = { id: "jobjobjobjob", projectId: "projprojproj", day: "2026-12-06", night: false, projectName: "Prestons", jobNo: null, address: null, client: null };
  const c = parseDraft({ jobId: JOB.id, ticks: ["VARIATION"], tasks: [{ description: "Extra strip-out", men: 2, start: "07:00", finish: "09:00" }], items: [{ quantity: 1, unit: "LOADS", type: "Mixed waste" }] }) as DraftContent;
  assert.ok(!("error" in c));
  const office = buildSnapshot(c, JOB, "Alex R", "LOADS", true);
  assert.ok(!("error" in office));
  const s = readSnapshot(snapshotJson(office as never))!;
  assert.equal(s.office, true);
  assert.equal(clientDocket(s, 1, "OPEN", "m", [], null, null).preparedInOffice, true);
  const phone = buildSnapshot(c, JOB, "Omar", "LOADS");
  assert.ok(!("error" in phone) && !("office" in phone), "a phone's snapshot is unchanged");
  assert.match(src("src/app/site/vsign/[secret]/page.tsx"), /d\.preparedInOffice \? "Prepared in the office by" : "Lobos supervisor"/);
});

test("office drafts: the phone's checks, no correction of a sent docket, the day cap per office login, the lock", () => {
  const store = src("src/lib/variations/officeDrafts.ts");
  assert.match(store, /const content = parseDraft\(body\);/);
  assert.match(store, /if \(content\.replaces !== null\) return \{ error: OFFICE_NO_REPLACE, status: 400 \};/);
  assert.match(store, /count\(\{ where: \{ officeUserId: user\.id, createdAt: \{ gte: dayStart\(now\) \} \} \}\)/);
  assert.match(store, /if \(await liveItemFor\(draft\.id, now\)\) return \{ error: DRAFT_WITH_CLIENT, status: 409 \};/);
  assert.match(store, /where: \{ id: d\.draft\.id, status: "OPEN", version: d\.draft\.version, \.\.\.OFFICE_DRAFT \}/);
  assert.match(src("src/app/api/variations/office/variation/drafts/route.ts"), /draftBody\(req\)/, "128 KB a save");
  // Photos: images only, through the checked upload path, the office login's own caps.
  assert.match(store, /if \(kind !== "PHOTO"\) return \{ error: "Only photos here\.", status: 400 \};/);
  assert.match(store, /source: \{ userId: user\.id, takenBy: user\.name \}/);
  assert.match(src("src/lib/media/protocol.ts"), /s\.userId \? \{ userId: s\.userId \}/);
});
