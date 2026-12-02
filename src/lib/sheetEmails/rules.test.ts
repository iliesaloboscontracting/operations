// The allocation email list's plain rules (20 Nov 2026). Made-up example.com / example.org addresses only - the real
// list lives in the database and never goes in a test.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addSummary, buildSheetMailto, encodeAddress, isValidEmail, MAILTO_SAFE_LENGTH, MAX_PASTE_ENTRIES, MAX_SHEET_EMAILS,
  outlookToList, parseEmailBlock, planAdd, tidyReason,
} from "./rules";

test("isValidEmail: plain, strict, lower case", () => {
  for (const ok of ["test1@example.com", "a.b+c@mail.example.org", "o'neil@example.com.au", "x_y-z@sub-1.example.co"])
    assert.equal(isValidEmail(ok), true, ok);
  for (const bad of [
    "", "test1", "@example.com", "test1@", "test1@example", "te st@example.com", "a..b@example.com", ".a@example.com",
    "a.@example.com", "a@@example.com", "a@b@example.com", "a@-example.com", "a@example-.com", "a@example.c",
    "Test1@example.com", "a@example.com.", "a@exa_mple.com", "<a@example.com>", "a;b@example.com", "a,b@example.com",
    `${"a".repeat(65)}@example.com`, `a@${"b".repeat(250)}.com`,
  ])
    assert.equal(isValidEmail(bad), false, bad);
});

test("parseEmailBlock: lines, commas, semicolons; trimmed, lower-cased, repeats counted once", () => {
  const r = parseEmailBlock(" Test1@Example.com \n test2@example.com, test3@example.com;test1@example.com\r\n\n;; ");
  assert.deepEqual(r.entries.map((e) => e.email), ["test1@example.com", "test2@example.com", "test3@example.com"]);
  assert.equal(r.repeated, 1);
  assert.deepEqual(r.invalid, []);
  assert.equal(r.tooMany, false);
});

test("parseEmailBlock: names are kept as labels, Outlook style and side by side", () => {
  const r = parseEmailBlock('Joe Bloggs <joe@example.com>; "Smith, Ann" <ann@example.com>\nBloggs, Fred <fred@example.com>\nSam Lee\tsam@example.com\nmailto:max@example.com');
  assert.deepEqual(r.entries, [
    { email: "joe@example.com", label: "Joe Bloggs" },
    { email: "ann@example.com", label: "Smith, Ann" },
    { email: "fred@example.com", label: "Bloggs, Fred" },
    { email: "sam@example.com", label: "Sam Lee" },
    { email: "max@example.com", label: null },
  ]);
  assert.deepEqual(r.invalid, []);
});

test("parseEmailBlock: invalid entries are named back; hidden characters stripped", () => {
  const zw = String.fromCharCode(0x200b);
  const r = parseEmailBlock(`good@example.com\nnot-an-email\nbad@\nzero${zw}width@example.com\ntwo@ats@example.com\njoe smith@example.com\nJoe\ta@example.com\tb@example.com`);
  assert.deepEqual(r.entries.map((e) => e.email), ["good@example.com", "zerowidth@example.com"]);
  // A space typed inside an address is refused (never read as smith@...); two addresses in one row are refused.
  assert.deepEqual(r.invalid, ["not-an-email", "bad@", "two@ats@example.com", "joe smith@example.com", "Joe\ta@example.com\tb@example.com"]);
});

test("parseEmailBlock: too much at once reads nothing; not text reads nothing", () => {
  const many = Array.from({ length: MAX_PASTE_ENTRIES + 1 }, (_, i) => `t${i}@example.com`).join("\n");
  assert.equal(parseEmailBlock(many).tooMany, true);
  assert.equal(parseEmailBlock(many).entries.length, 0);
  assert.equal(parseEmailBlock("x".repeat(20_001)).tooMany, true);
  assert.deepEqual(parseEmailBlock(42).entries, []);
  assert.deepEqual(parseEmailBlock(null).entries, []);
});

test("parseEmailBlock (SE-005): one very long entry is refused without being read, quickly", () => {
  const started = Date.now();
  const long = "a<" + "@".repeat(19_990);
  const one = parseEmailBlock(long);
  assert.deepEqual(one.entries, []);
  assert.equal(one.invalid.length, 1);
  assert.ok(one.invalid[0].endsWith("..."), "shortened when named back");
  assert.equal(one.invalid[0].length, 60);

  const two = parseEmailBlock("x\n" + long);
  assert.deepEqual(two.entries, []);
  assert.equal(two.invalid.length, 2);
  assert.equal(two.invalid[0], "x");
  assert.ok(two.invalid[1].startsWith("a<@") && two.invalid[1].endsWith("..."), "the long piece is invalid, not merged with x");
  assert.ok(Date.now() - started < 1000, "well under a second");
});

test("parseEmailBlock (SE-005): normal entries still read - split names merge, long labels kept", () => {
  const r = parseEmailBlock('"Smith, Ann" <ann@example.com>\nBloggs, Fred <fred@example.com>');
  assert.deepEqual(r.entries, [
    { email: "ann@example.com", label: "Smith, Ann" },
    { email: "fred@example.com", label: "Bloggs, Fred" },
  ]);
  const label = "Labourer Number One From The Western Sydney Crew Who Works On The Night Shifts X";
  const email = `${"a".repeat(48)}@example.com`;
  assert.equal(label.length, 80);
  assert.equal(email.length, 60);
  const l = parseEmailBlock(`${label} <${email}>`);
  assert.deepEqual(l.entries, [{ email, label }]);
  assert.deepEqual(l.invalid, []);
});

test("planAdd: dedupe against the list, and the cap", () => {
  const parsed = parseEmailBlock("a@example.com\nb@example.com\nb@example.com\nc@example.com");
  const p = planAdd(["a@example.com"], parsed);
  assert.deepEqual(p.toAdd.map((e) => e.email), ["b@example.com", "c@example.com"]);
  assert.equal(p.already, 2); // a (on the list) + the second b
  assert.equal(p.total, 3);
  assert.equal(p.overCap, false);

  const full = Array.from({ length: MAX_SHEET_EMAILS - 1 }, (_, i) => `f${i}@example.com`);
  assert.equal(planAdd(full, parseEmailBlock("one@example.com")).overCap, false, "exactly 100 is fine");
  const over = planAdd(full, parseEmailBlock("one@example.com\ntwo@example.com"));
  assert.equal(over.overCap, true);
  assert.equal(over.total, MAX_SHEET_EMAILS + 1);
  assert.equal(planAdd(full.concat("z@example.com"), parseEmailBlock("f1@example.com")).overCap, false, "already on a full list is no change");
});

test("addSummary and tidyReason", () => {
  assert.equal(addSummary({ added: 3, already: 1, invalid: ["bad@", "x"] }), "Added 3, already on the list 1, not valid: bad@, x");
  assert.equal(addSummary({ added: 0, already: 2, invalid: [] }), "Added 0, already on the list 2");
  assert.equal(tidyReason("  left \n the company  "), "left the company");
  assert.equal(tidyReason(""), null);
  assert.equal(tidyReason(undefined), null);
  assert.equal(tidyReason("x".repeat(400))?.length, 300);
});

test("mailto: To in list order, each address encoded, subject and body exactly as before", () => {
  const m = buildSheetMailto(["b@example.com", "a+x@example.com", "o'neil@example.com"], "Labour – Fri 20 Nov", "Hi & bye\n*1*");
  assert.equal(m.mode, "FULL");
  assert.equal(
    m.href,
    "mailto:b@example.com,a%2Bx@example.com,o'neil@example.com?subject=Labour%20%E2%80%93%20Fri%2020%20Nov&body=Hi%20%26%20bye%0A*1*"
  );
  assert.equal(encodeAddress("a+x@example.com"), "a%2Bx@example.com");
  assert.equal(outlookToList(["b@example.com", "a@example.com"]), "b@example.com; a@example.com");
});

test("mailto: an empty list is exactly today's link", () => {
  const subject = "Labour, Site & Truck Allocations – Fri 20 Nov", body = "short sheet";
  const m = buildSheetMailto([], subject, body);
  assert.equal(m.href, `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`);
  assert.equal(m.mode, "FULL");
});

test("mailto: the ceiling is ~30,000 (under Windows' ~32,767 for a URL), not the old 2,000", () => {
  assert.equal(MAILTO_SAFE_LENGTH, 30_000);
  assert.ok(MAILTO_SAFE_LENGTH < 32_767);
});

test("mailto: a normal day's sheet (4,000+ encoded) and 37 addresses go in whole - today's behaviour kept", () => {
  const to = Array.from({ length: 37 }, (_, i) => `worker${i}@example.com`);
  const body = "📋 *DAY SHIFT*\n".repeat(200);
  assert.ok(encodeURIComponent(body).length > 4000, "a long, real-size sheet");
  const m = buildSheetMailto(to, "Subject", body);
  assert.equal(m.mode, "FULL");
  assert.equal(m.href, `mailto:${to.join(",")}?subject=Subject&body=${encodeURIComponent(body)}`, "the whole sheet, every address");
  // The longest list the cap allows still fits with that sheet.
  const longest = Array.from({ length: MAX_SHEET_EMAILS }, (_, i) => `a.long.address.number${i}@subdomain.example.com`);
  assert.equal(buildSheetMailto(longest, "Subject", body).mode, "FULL");
  // No one on the list: exactly the link before the list existed, even for a long sheet.
  assert.equal(buildSheetMailto([], "Subject", body).href, `mailto:?subject=Subject&body=${encodeURIComponent(body)}`);
});

test("mailto: over the ceiling - the sheet is left out whole, then the To list; never some addresses", () => {
  const to = Array.from({ length: 37 }, (_, i) => `worker${i}@example.com`);
  const body = "📋 *DAY SHIFT*\n".repeat(1600); // ~33,000 encoded
  const noBody = buildSheetMailto(to, "Subject", body);
  assert.equal(noBody.mode, "NO_BODY");
  assert.ok(noBody.href.length <= MAILTO_SAFE_LENGTH);
  assert.ok(!noBody.href.includes("body="));
  assert.ok(noBody.length > MAILTO_SAFE_LENGTH, "reports the full length it would have been");
  assert.deepEqual(noBody.href.slice(7, noBody.href.indexOf("?")).split(","), to, "every address, in order");

  // Even the To list over the ceiling (only reachable with a lower limit, as the list stops at 100).
  const big = Array.from({ length: MAX_SHEET_EMAILS }, (_, i) => `a.long.address.number${i}@subdomain.example.com`);
  const none = buildSheetMailto(big, "Subject", "short", 2000);
  assert.equal(none.mode, "NO_RECIPIENTS");
  assert.equal(none.href, "mailto:?subject=Subject");

  const empty = buildSheetMailto([], "Subject", body);
  assert.equal(empty.mode, "NO_BODY");
  assert.equal(empty.href, "mailto:?subject=Subject");

  // Right at the ceiling.
  const exact = "x".repeat(MAILTO_SAFE_LENGTH - "mailto:?subject=S&body=".length);
  assert.equal(buildSheetMailto([], "S", exact).mode, "FULL");
  assert.equal(buildSheetMailto([], "S", exact + "x").mode, "NO_BODY");
});

// SE-010..SE-012 (Ilies approved 2 Dec 2026): the owner's alert when Operations AI adds addresses, and its daily cap.
import {
  AGENT_DAILY_ADDS, AGENT_DAILY_CAP, AGENT_LIST_FULL, agentAddAlert, agentAlertTag, isLobosAddress, MAX_AGENT_PASTE_CHARS, MAX_ALERT_BODY,
  overAgentDay, SHEET_EMAILS_URL,
} from "./rules";

test("agentAddAlert (SE-010): names every address, outside Lobos first, with a count", () => {
  const a = agentAddAlert(["crew1@loboscontracting.com.au", "stranger@example.com", "other@example.org"], "ckabc123def456ghi789jkl0m");
  assert.match(a.body, /^Operations AI added 3 addresses, 2 outside Lobos: stranger@example\.com, other@example\.org, crew1@loboscontracting\.com\.au\./);
  for (const e of ["crew1@loboscontracting.com.au", "stranger@example.com", "other@example.org"]) assert.ok(a.body.includes(e), e);
  assert.ok(a.body.indexOf("other@example.org") < a.body.indexOf("crew1@loboscontracting.com.au"), "outside Lobos first");
  assert.equal(a.url, SHEET_EMAILS_URL);
  assert.equal(a.sticky, true);
  const one = agentAddAlert(["crew1@loboscontracting.com.au"], "x1");
  assert.match(one.body, /^Operations AI added 1 address, none outside Lobos: crew1@loboscontracting\.com\.au\./);
  assert.equal(isLobosAddress("A@LobosContracting.com.au"), true);
  assert.equal(isLobosAddress("a@loboscontracting.com.au.example.com"), false);
});

test("agentAddAlert (SE-010): each alert has its own tag, never cut into another's (push topic: 32 characters)", () => {
  const ids = ["cmi0abc12000108l4h2xq9z7a", "cmi0abc12000208l4k7pq1m3b", "cmi0abc12000308l4w9rt4n6c"];
  const tags = ids.map((id) => agentAddAlert(["a@example.com"], id).tag);
  assert.equal(new Set(tags).size, ids.length, "unique per add");
  for (const t of tags) {
    assert.ok(t.length <= 32 && /^[A-Za-z0-9_-]+$/.test(t), t);
    assert.notEqual(t, "sheet-emails-agent-add");
  }
  assert.equal(agentAlertTag("cmi0abc12000108l4h2xq9z7a"), "se-add-cmi0abc12000108l4h2xq9z7a");
  const uuids = ["0f8fad5b-d9cb-469f-a165-70867728950e", "7c9e6679-7425-40de-944b-e07fc1f90ae7"];
  const u = uuids.map((k) => agentAlertTag(k));
  assert.ok(u[0] !== u[1] && u.every((t) => t.length <= 32), JSON.stringify(u));
});

test("agentAddAlert (SE-011): an attempt that added nothing is shown too", () => {
  const a = agentAddAlert(["stranger@example.com"], "k1", { added: false, why: "already on the list" });
  assert.equal(a.body, "Operations AI tried to add 1 address, 1 outside Lobos: stranger@example.com - nothing new was added (already on the list).");
  assert.equal(a.sticky, false);
  const none = agentAddAlert([], "k2", { added: false, invalid: 2 });
  assert.equal(none.body, "Operations AI tried to add to the email list - nothing new was added (2 not valid).");
});

test("agentAddAlert (SE-010): trimmed for a push only by Lobos addresses - never an outside one", () => {
  const outside = Array.from({ length: 40 }, (_, i) => `outsider${i}@example.com`);
  const lobos = Array.from({ length: 200 }, (_, i) => `worker${i}@loboscontracting.com.au`);
  const a = agentAddAlert([...lobos, ...outside], "k3", { added: false });
  assert.ok(a.body.length <= MAX_ALERT_BODY, String(a.body.length));
  for (const e of outside) assert.ok(a.body.includes(e), e);
  assert.match(a.body, /and \d+ more @loboscontracting\.com\.au/);
  assert.match(a.body, /240 addresses, 40 outside Lobos/);
  // Anything the agent can paste (MAX_AGENT_PASTE_CHARS) fits whole.
  const most = [];
  for (let i = 0; most.join("\n").length < MAX_AGENT_PASTE_CHARS - 40; i++) most.push(`someone${i}@example.com`);
  const b = agentAddAlert(most, "k4", { added: false });
  for (const e of most) assert.ok(b.body.includes(e), e);
  assert.ok(Buffer.byteLength(JSON.stringify(b)) < 3000, "well inside a push payload");
});

test("overAgentDay (SE-012): 5 a Sydney day, a paste over it refused whole; fixed texts carry no number", () => {
  assert.equal(AGENT_DAILY_ADDS, 5);
  assert.equal(overAgentDay(0, 5), false);
  assert.equal(overAgentDay(4, 1), false);
  assert.equal(overAgentDay(5, 1), true);
  assert.equal(overAgentDay(3, 3), true);
  assert.equal(overAgentDay(9, 0), false, "adding nothing is never over");
  assert.doesNotMatch(AGENT_LIST_FULL + AGENT_DAILY_CAP, /\d/);
});
