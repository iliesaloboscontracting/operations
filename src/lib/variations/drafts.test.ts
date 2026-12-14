// Variation docket drafts (Ilies, 14 Dec 2026) - the plain rules: node --import tsx --test. The database side (conflicts,
// double sends, whose draft it is) is release check 108.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { LIMITS, MONEY_REFUSED, linkSafe, parseDocket } from "./rules";
import { DRAFT_CHANGED, DRAFT_LIMITS, backupsFor, cursorOf, draftSent, draftSummary, formKeyOf, manyDraftsAlert, startedEarlier, parseCursor, parseDraft, readDraft, tidyHidden, type DraftContent } from "./draftRules";
import { startDraft } from "./drafts";
import type { ResolvedLink } from "../siteLinks";

const src = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
const ok = (x: DraftContent | { error: string }): DraftContent => { assert.ok(!("error" in x), JSON.stringify(x)); return x as DraftContent; };
const err = (x: DraftContent | { error: string }): string => { assert.ok("error" in x, "expected a refusal"); return (x as { error: string }).error; };
const FULL = {
  jobId: "jobjobjobjob", ticks: ["VARIATION", "OTHER"], otherText: "Standby",
  tasks: [{ description: "Extra partition wall\nlevel 2", men: 3, start: "7:00", finish: "10:30", hours: null }, { description: "Night cut", men: null, start: "22:00", finish: null, hours: 5.5 }],
  items: [{ quantity: 2, unit: "LOADS", type: "Mixed waste", comment: "" }], note: "Gate 3", photoIds: ["photophoto01"],
  customerName: "Sam Client", customerPosition: "", lobosPosition: "Site supervisor", replaces: "V-0012",
};

test("a draft can be as empty as you like", () => {
  const d = ok(parseDraft({ jobId: "x" }));
  assert.deepEqual(d, { v: 1, ticks: [], otherText: "", tasks: [], items: [], note: "", photoIds: [], customerName: "", customerPosition: "", lobosPosition: "", replaces: null });
  assert.equal(draftSummary(d), "Nothing filled in yet");
  // Gaps a docket wouldn't take are kept: a start with no finish, loads with no material, men over the docket's limit.
  const gaps = ok(parseDraft({ tasks: [{ start: "07:00" }, { men: 60 }], items: [{ quantity: 3 }] }));
  assert.deepEqual([gaps.tasks[0].start, gaps.tasks[0].finish, gaps.tasks[1].men, gaps.items[0].type], ["07:00", null, 60, ""]);
  assert.ok("error" in parseDocket({ ...gaps, jobId: "x" }), "...and the docket still refuses them");
});

test("what's saved comes back exactly, and the same again the next time", () => {
  const d = ok(parseDraft(FULL));
  assert.deepEqual(readDraft(JSON.stringify(d)), d);
  assert.deepEqual(ok(parseDraft(d as unknown as Record<string, unknown>)), d);
  assert.equal(d.tasks[0].description, "Extra partition wall\nlevel 2");
  assert.equal(d.tasks[0].start, "07:00");
  assert.equal(d.tasks[1].hours, 5.5, "typed hours are kept");
  assert.equal(d.replaces, 12);
  assert.equal(draftSummary(d), "Extra partition wall · 2 tasks · 1 load row · 1 photo");
});

test("no signature is ever kept - whatever a phone sends", () => {
  const sig = "data:image/png;base64,iVBORw0KGgo=";
  const d = ok(parseDraft({ ...FULL, customerSignature: sig, lobosSignature: sig, signatures: [sig], tasks: [{ description: "Wall", signature: sig }] }));
  assert.ok(!/signature|iVBOR|base64/i.test(JSON.stringify(d)));
  assert.ok(!/signature|iVBOR|base64/i.test(JSON.stringify(readDraft(JSON.stringify({ ...d, customerSignature: sig })))));
  const form = src("src/components/site/VariationDocket.tsx");
  const save = form.slice(form.indexOf("async function saveDraft()"), form.indexOf("const content ="));
  assert.ok(save.length > 100 && !/customerSignature|lobosSignature/.test(save), "the phone doesn't send them with a draft either");
  const typed = form.slice(form.indexOf("type Form = {"), form.indexOf("};", form.indexOf("type Form = {")));
  assert.ok(!/sig/i.test(typed.replace(/Signatures?/g, "")) && !/Sig\b/.test(typed), "nor keeps them with the unsaved words");
});

test("amounts are refused in every box of a draft", () => {
  for (const x of [{ note: "client agreed 1200 dollars" }, { note: "$450" }, { otherText: "$5" }, { customerName: "Sam $9" }, { customerPosition: "$1" }, { lobosPosition: "$1" },
    { tasks: [{ description: "Wall $450" }] }, { items: [{ type: "Skip $380" }] }, { items: [{ type: "Skip", comment: "cost $10" }] }]) {
    assert.equal(err(parseDraft(x)), MONEY_REFUSED, JSON.stringify(x));
  }
  // One that got in some other way never comes back out.
  const back = readDraft(JSON.stringify({ note: "agreed $450 today", tasks: [{ description: "wall $1,200" }] }));
  assert.ok(linkSafe(back) && !JSON.stringify(back).includes("$"), JSON.stringify(back));
});

test("hidden characters are refused by name; the phone takes them out first", () => {
  for (const ch of ["\u200b", "\u202e", "\u2066", "\u0007", "\ufeff"]) assert.match(err(parseDraft({ customerName: `Sam${ch}Client` })), /client's name.*hidden character/i);
  assert.equal(tidyHidden("Sam\u200b\u202eClient 👷\u200d♂️"), "SamClient 👷\u200d♂️");
  assert.equal(readDraft(JSON.stringify({ note: "a\u202eb" })).note, "ab");
});

test("too long or too many is refused in words, never cut short", () => {
  assert.equal(err(parseDraft({ note: "x".repeat(LIMITS.note + 1) })), `The note: at most ${LIMITS.note} characters.`);
  assert.equal(ok(parseDraft({ note: "x".repeat(LIMITS.note) })).note.length, LIMITS.note);
  assert.match(err(parseDraft({ tasks: Array(LIMITS.tasks + 1).fill({}) })), /At most 20 task rows/);
  assert.match(err(parseDraft({ items: Array(LIMITS.items + 1).fill({}) })), /At most 30 load rows/);
  assert.match(err(parseDraft({ photoIds: Array.from({ length: LIMITS.photos + 1 }, (_, i) => `photophoto${10 + i}`) })), /At most 10 photos/);
  assert.match(err(parseDraft({ tasks: [{ men: "lots" }] })), /Task 1, men/);
  assert.match(err(parseDraft({ tasks: [{ start: "7am" }] })), /Task 1, start/);
  assert.match(err(parseDraft({ ticks: ["NOPE"] })), /Tick from the list/);
  assert.match(err(parseDraft({ items: [{ unit: "BUCKETS" }] })), /unit/);
});

test("every box full still fits one save, with room", () => {
  const long = (n: number) => "\u4e2d".repeat(n); // 3 bytes a letter
  const body = { ...FULL, note: long(LIMITS.note), tasks: Array(LIMITS.tasks).fill({ description: long(LIMITS.description), men: 50, start: "07:00", finish: "15:30", hours: 100.25 }), items: Array(LIMITS.items).fill({ quantity: 500, unit: "LOADS", type: long(LIMITS.type), comment: long(LIMITS.comment) }) };
  ok(parseDraft(body));
  assert.ok(Buffer.byteLength(JSON.stringify(body)) < DRAFT_LIMITS.bodyBytes * 0.75, String(Buffer.byteLength(JSON.stringify(body))));
});

test("a broken stored draft opens empty, it doesn't fall over", () => {
  for (const x of ["", "null", "[]", "{", "{\"tasks\":5,\"ticks\":{},\"photoIds\":[7]}"]) assert.equal(readDraft(x).tasks.length, 0);
});

test("a hand-over draft's back-up: whoever handed over, else the job's supervisors - never the stand-in, never anyone else", () => {
  const crew = [{ id: "a", name: "Ann Lead" }, { id: "b", name: "Bob Lead" }, { id: "s", name: "Stan Din" }];
  assert.deepEqual(backupsFor(crew, "s", "Ann Lead (site)"), ["a"]);
  assert.deepEqual(backupsFor(crew, "s", "The Office"), ["a", "b"]);
  assert.deepEqual(backupsFor(crew, "s", "Cal Other (site)"), ["a", "b"], "handed over by someone not on the job: the job's own");
  assert.deepEqual(backupsFor([crew[2]], "s", "Stan Din (site)"), []);
});

test("the list's cursor, the form's key, the office's line", () => {
  const r = { savedAt: new Date("2026-12-14T03:00:00.123Z"), id: "abcdefghijkl" };
  assert.deepEqual(parseCursor(cursorOf(r)), { at: r.savedAt, id: r.id });
  for (const bad of [null, "", "1_2", "x_abcdefghijkl", "1765681200123_ABC; DROP"]) assert.equal(parseCursor(bad), null);
  assert.equal(formKeyOf("2f1c7c1e-1111-4222-8333-444455556666"), "2f1c7c1e-1111-4222-8333-444455556666");
  for (const bad of [null, 5, "short", "x".repeat(65), "has space in it here"]) assert.equal(formKeyOf(bad), null);
  assert.equal(startedEarlier("2026-12-14", "2026-12-16"), true);
  assert.equal(startedEarlier("2026-12-14", "2026-12-14"), false);
  assert.equal(draftSent("V-0012"), "This draft has already been sent - it's V-0012.");
  assert.equal(DRAFT_CHANGED, "This draft was changed on another phone - open it again.");
});

test("VDR-004: the owner's alert about a lot of drafts is a name and a count, never an amount", () => {
  assert.equal(manyDraftsAlert("Sam Test").body, "Sam Test has started more than 100 drafts today.");
  assert.ok(!/\$|900/.test(JSON.stringify(manyDraftsAlert("Sam $900"))));
  assert.equal(DRAFT_LIMITS.startedPerDay, 500);
  const s = src("src/lib/variations/drafts.ts"), w = src("src/lib/variations/draftWatch.ts");
  assert.ok(s.indexOf("throw new NotStarted({ error: DRAFT_DAY_FULL") > s.indexOf("prisma.$transaction("), "counted in the transaction that writes it");
  assert.ok(/OWNER_EMAIL, active: true/.test(w) && /pushToUsers\(\[owner\.id\]/.test(w) && w.indexOf("photoCapNotice.create") < w.indexOf("pushToUsers(["), "the owner only, marked before it's sent");
});

test("VDR-001, VDR-003, VDR-006, VDR-009: the rules are in the one place each (source)", () => {
  const a = src("src/lib/variations/draftAccess.ts"), st = src("src/lib/variations/store.ts");
  assert.match(a, /resourceId: me, linkKind: "HANDOVER", OR:/);
  const k = a.slice(a.indexOf("export async function sentWithKey"), a.indexOf("export async function draftOfForm"));
  assert.ok(k.indexOf("return KEY_USED") > 0 && k.indexOf("return KEY_USED") < k.indexOf("docketNo("), "someone else's key is answered before any number is read out");
  assert.ok(st.indexOf("sentWithKey(link, formKey)") < st.indexOf("parseDocket(body)") && (st.match(/sentWithKey\(link, formKey\)/g) ?? []).length === 3);
  assert.match(src("prisma/schema.prisma"), /model VariationDocketForm \{\s+formKey +String +@id[^\n]*\n\s+docketId +String +@unique/);
  assert.match(src("src/app/api/site/[token]/variation/route.ts"), /tooFast\("read", link\.person\.id\) \?\? safe\(await linkView\(link\)\)/);
});

test("VDR-010 / VDR-011: starting a draft waits its turn with the sends; a Send has its own size limit", async () => {
  const drafts = src("src/lib/variations/drafts.ts"), store = src("src/lib/variations/store.ts"), route = src("src/app/api/site/[token]/variation/route.ts");
  assert.match(drafts, /await serial\(\(\) => prisma\.\$transaction\(/);
  assert.equal(drafts.split("serial(() =>").length - 1, 1, "only the write, so it's never inside itself");
  assert.ok(!/startDraft|keepFromOldPage/.test(store), "a send never starts a draft from inside the chain");
  assert.match(route, /cappedBody\(req, DRAFT_LIMITS\.sendBytes/);
  assert.match(route, /oldPageTooBig\(read\.b\)/);
  // Two signatures at their 200 KB limit and every box full still fit.
  assert.ok(2 * Math.ceil((200 * 1024 * 4) / 3) + DRAFT_LIMITS.bodyBytes < DRAFT_LIMITS.sendBytes);
  // One at a time, in order, and one that fails doesn't stop the next.
  const { serial } = await import("./serial");
  let inside = 0, most = 0;
  const job = (n: number) => serial(async () => { most = Math.max(most, ++inside); await new Promise((r) => setTimeout(r, 2)); inside--; if (n === 2) throw new Error("no"); return n; });
  const out = await Promise.allSettled([0, 1, 2, 3, 4].map(job));
  assert.equal(most, 1);
  assert.deepEqual(out.map((o) => o.status), ["fulfilled", "fulfilled", "rejected", "fulfilled", "fulfilled"]);
});

test("a link that can't send a docket can't start a draft", async () => {
  const link = { id: "l", kind: "OFFICE", jobId: null, person: { id: "p", name: "P" }, shared: false } as unknown as ResolvedLink;
  const r = await startDraft(link, { jobId: "x" });
  assert.ok("error" in r && r.status === 403);
});

test("drafts are never deleted, never alert anyone, and only Send touches a docket (source)", () => {
  const files = readdirSync(path.join(process.cwd(), "src/lib/variations")).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));
  const all = files.map((f) => src(`src/lib/variations/${f}`)).join("\n");
  assert.ok(!/variationDraft\.(delete|deleteMany|upsert)\(/.test(all));
  assert.ok(!/variationDraft\.update\(/.test(all), "always conditional: updateMany on the status and version");
  for (const m of all.matchAll(/variationDraft\.updateMany\(\{\s*where: \{([^}]*)\}/g)) assert.match(m[1], /status: "OPEN", version:/);
  for (const f of ["drafts.ts", "draftAccess.ts", "draftRules.ts", "draftRoute.ts"]) {
    const s = src(`src/lib/variations/${f}`);
    assert.ok(!/pushTo|alertSigned|console\./.test(s), `${f}: no alert, no log line`);
    assert.ok(!/variationDocket\.create/.test(s), f);
  }
  const store = src("src/lib/variations/store.ts");
  const tx = store.slice(store.indexOf("prisma.$transaction(async (tx)"), store.indexOf("throw new DraftMoved()"));
  assert.ok(/create\(tx, number\)/.test(tx) && /tx\.variationDraft\.updateMany/.test(tx), "the docket and the draft's SENT are one transaction");
});
