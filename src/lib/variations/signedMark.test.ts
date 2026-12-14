// What the client signed can't change under their signature, the unsigned drafts list and the 3-day reminder (Ilies, 14 Dec
// 2026: "yes to all 4, 3 days is fine") - the plain rules. The server side and the pushes are release check 108.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ASK_CHANGE, OLD_PAGE, signedMark } from "./signedMark";
import { draftAge, draftRemindersOn, inReminderHours, maySeeDrafts, reminderAlert } from "./draftRules";
import { OWNER_EMAIL } from "../owner";

const src = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const DOCKET = {
  jobId: "jobjobjobjob", formKey: "k", ticks: ["VARIATION", "OTHER"], otherText: "Standby", note: "Gate 3", photoIds: ["photophoto01"],
  tasks: [{ description: "Extra wall", men: 3, start: "07:00", finish: "10:30", hours: null }],
  items: [{ quantity: 2, unit: "LOADS", type: "Mixed waste", comment: "skip" }],
  customerName: "Sam Client", customerPosition: "Site manager", lobosPosition: "Supervisor", replaces: null,
};

test("the mark: the same docket always gives the same one, through JSON and back", () => {
  const m = signedMark(DOCKET);
  assert.match(m, /^s1-[0-9a-z]{22}$/);
  assert.equal(signedMark(JSON.parse(JSON.stringify(DOCKET))), m);
  assert.equal(signedMark({ ...DOCKET, ticks: ["OTHER", "VARIATION"] }), m, "the order the ticks were tapped in doesn't matter");
});

test("the mark: anything the client signed changes it", () => {
  const t = DOCKET.tasks[0], x = DOCKET.items[0];
  const changes: Record<string, object> = {
    job: { jobId: "other" }, "a tick": { ticks: ["VARIATION"] }, other: { otherText: "Standby 2" }, note: { note: "Gate 4" }, "a photo added": { photoIds: ["photophoto01", "photophoto02"] }, "a photo removed": { photoIds: [] },
    "the client's name": { customerName: "Sam Clientt" }, "their position": { customerPosition: "" }, replaces: { replaces: "V-0012" },
    "a task's words": { tasks: [{ ...t, description: "Extra wall." }] }, men: { tasks: [{ ...t, men: 4 }] }, start: { tasks: [{ ...t, start: "07:15" }] }, finish: { tasks: [{ ...t, finish: null }] }, hours: { tasks: [{ ...t, hours: 10.5 }] }, "another task": { tasks: [t, t] }, "no task": { tasks: [] },
    loads: { items: [{ ...x, quantity: 3 }] }, unit: { items: [{ ...x, unit: "M3" }] }, material: { items: [{ ...x, type: "Concrete" }] }, comment: { items: [{ ...x, comment: "" }] }, "another row": { items: [x, x] },
    "words moved from one box to the next": { tasks: [], otherText: "Standby", note: "Gate 3Extra wall" },
  };
  const all = [signedMark(DOCKET), ...Object.values(changes).map((c) => signedMark({ ...DOCKET, ...c }))];
  assert.equal(new Set(all).size, all.length, "every one is different");
});

test("the mark: the supervisor's own sign-off isn't part of what the client signed", () => {
  assert.equal(signedMark({ ...DOCKET, lobosPosition: "Leading hand", lobosSignature: "x", draftId: "d", draftVersion: 4, formKey: "z" }), signedMark(DOCKET));
});

test("the mark: whatever a phone sends, it never falls over", () => {
  for (const b of [{}, { tasks: "x", items: [null, 5], ticks: [7], photoIds: {} }, { tasks: [[]], note: 9 }]) assert.match(signedMark(b as Record<string, unknown>), /^s1-/);
});

test("the phone: every box the client signs is behind the question; the supervisor's sign-off isn't (source)", () => {
  const form = src("src/components/site/VariationDocket.tsx");
  const boxes = ["JobId", "Ticks", "OtherText", "Tasks", "Items", "Note", "Photos", "Replaces", "CustomerName", "CustomerPosition"];
  for (const b of boxes) {
    assert.equal(form.split(`put${b}`).length - 1, 2, `put${b}: its useState and its guard, nowhere else`);
    assert.ok(form.includes(`set${b} = guarded(put${b})`), b);
  }
  assert.ok(/const \[lobosPosition, setLobosPosition\]/.test(form) && /onChange=\{setLobosSig\}/.test(form), "the supervisor's position and signature change freely");
  assert.ok(form.includes("onChange={signClient}") && form.includes("signedMark: signed"));
  assert.ok(form.includes("{ASK_CHANGE}") && form.includes(">Keep it<") && form.includes(">Change it<"));
  assert.equal(ASK_CHANGE, "The client has signed this. Changing it clears their signature, and they'll need to sign again.");
  assert.match(OLD_PAGE, /saved - reload this page/);
});

test("who sees the unsigned drafts: the owner and the coordinator, nobody else", () => {
  const AGENT = "agent@example.test";
  assert.ok(maySeeDrafts({ role: "ADMIN", email: OWNER_EMAIL }, AGENT));
  assert.ok(maySeeDrafts({ role: "COORDINATOR", email: "alex@example.test" }, AGENT));
  for (const role of ["ADMIN", "MANAGER", "VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"]) assert.ok(!maySeeDrafts({ role, email: "someone@example.test" }, AGENT), role);
  assert.ok(!maySeeDrafts({ role: "COORDINATOR", email: " Agent@Example.test" }, AGENT), "never the Building Agent, whatever its role");
});

test("its age counts Sydney days", () => {
  const now = new Date("2026-12-14T01:00:00Z"); // noon on the 14th
  assert.equal(draftAge(new Date("2026-12-13T13:30:00Z"), now), 0); // 12:30am on the 14th
  assert.equal(draftAge(new Date("2026-12-13T12:30:00Z"), now), 1); // 11:30pm on the 13th
  assert.equal(draftAge(new Date("2026-12-04T01:00:00Z"), now), 10);
});

test("the reminder: 7am to 5pm in Sydney, summer and winter; the switch", () => {
  const at = (iso: string) => inReminderHours(new Date(iso));
  assert.deepEqual(["2026-12-13T19:59:59Z", "2026-12-13T20:00:00Z", "2026-12-14T05:59:59Z", "2026-12-14T06:00:00Z"].map(at), [false, true, true, false]); // UTC+11
  assert.deepEqual(["2026-07-13T20:59:59Z", "2026-07-13T21:00:00Z", "2026-07-14T06:59:59Z", "2026-07-14T07:00:00Z"].map(at), [false, true, true, false]); // UTC+10
  assert.ok(draftRemindersOn({}) && !draftRemindersOn({ VARIATION_DRAFT_REMINDER: " OFF " }));
});

test("the reminder's words: the project and the day, or how many - never an amount", () => {
  assert.equal(reminderAlert([]), null);
  const one = reminderAlert([{ projectName: "Wolli Creek", day: "2026-12-11" }])!;
  assert.match(one.body, /^Wolli Creek - variation docket from Fri,? 11 Dec still needs the client's signature\.$/);
  assert.equal(one.url, "?go=variation");
  const d = { projectName: "Wolli Creek", day: "2026-12-11" };
  assert.equal(reminderAlert([d, d, d])!.body, "3 variation dockets still need the client's signature");
  assert.ok(!/[$]|500/.test(JSON.stringify(reminderAlert([{ projectName: "Job $500", day: "2026-12-11" }]))));
});

test("the reminder: marked before it's sent, on condition; nothing typed is logged (source)", () => {
  const s = src("src/lib/variations/draftReminder.ts");
  assert.ok(s.indexOf("data: { remindedAt: now }") > 0 && s.indexOf("data: { remindedAt: now }") < s.indexOf("await pushToSiteLinks("));
  assert.ok(/where: \{ id: d\.id, status: "OPEN", version: d\.version, remindedAt: null \}/.test(s));
  for (const m of s.matchAll(/console\.error\(([^;]*)\)/g)) assert.ok(!/content|name\b(?! :)/.test(m[1].replace("e.name", "")), m[1]);
  assert.match(src("src/instrumentation.ts"), /remindUnsignedDrafts\(\)\.catch/);
});

test("the office's drafts: read only, no photos (source)", () => {
  const s = src("src/lib/variations/draftOffice.ts");
  assert.ok(!/\.(create|update|updateMany|upsert|delete|deleteMany)\(/.test(s));
  for (const f of ["src/app/api/variations/drafts/route.ts", "src/app/api/variations/drafts/[id]/route.ts"]) {
    const r = src(f);
    assert.ok(/guardUnsignedDrafts\(\)/.test(r) && !/export const (POST|PUT|PATCH|DELETE)/.test(r) && !/variationsOn/.test(r), f);
  }
});
