import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isSecret, parseSignOff, parseSignRequest } from "./incidentSign";

test("the owner's link: a name and the person's part", () => {
  assert.deepEqual(parseSignRequest({ name: "  Jed   Sharratt ", role: "PERSON" }), { name: "Jed Sharratt", role: "PERSON" });
  assert.deepEqual(parseSignRequest({ name: "Omar E", role: "WITNESS" }), { name: "Omar E", role: "WITNESS" });
  assert.ok("error" in parseSignRequest({ name: "J", role: "PERSON" }));
  assert.ok("error" in parseSignRequest({ name: "Jed", role: "BOSS" }));
  assert.ok("error" in parseSignRequest({ name: "Jed‮", role: "PERSON" }), "hidden characters refused");
});

test("what the person sends: an answer, own words when they don't agree, the tick", () => {
  const ok = parseSignOff({ name: "Jed Sharratt", agrees: true, statement: "", ack: true, signature: "x" });
  assert.ok(!("error" in ok) && ok.agrees === true && ok.statement === null);
  assert.match((parseSignOff({ name: "Jed", agrees: false, statement: "", ack: true }) as { error: string }).error, /don't agree/);
  assert.ok(!("error" in parseSignOff({ name: "Jed", agrees: false, statement: "It was my right hand", ack: true })));
  assert.match((parseSignOff({ name: "Jed", agrees: true, ack: false }) as { error: string }).error, /Tick/);
  assert.match((parseSignOff({ name: "Jed", agrees: "yes", ack: true }) as { error: string }).error, /Pick one/);
  assert.match((parseSignOff({ name: "Jed", agrees: true, statement: "x".repeat(2001), ack: true }) as { error: string }).error, /at most/);
});

test("the secret is 32 random bytes, base64url", () => {
  assert.ok(isSecret("A".repeat(43)));
  assert.ok(!isSecret("A".repeat(42)) && !isSecret("../../x") && !isSecret(undefined));
});

test("the routes: owner-only links, owner / DIRECTOR / COORDINATOR reads (9 Dec 2026), the phone gets no-store money-guarded replies", () => {
  const make = readFileSync("src/app/api/directors/incidents/[id]/sign/route.ts", "utf8");
  const cancel = readFileSync("src/app/api/directors/incidents/[id]/sign/[requestId]/cancel/route.ts", "utf8");
  const sig = readFileSync("src/app/api/directors/incidents/[id]/signoffs/[signOffId]/signature/route.ts", "utf8");
  const phone = readFileSync("src/app/api/site/sign/[secret]/route.ts", "utf8");
  assert.match(make, /export const GET = [\s\S]*?await guardIncidentReaders\(\);/, "the list: the readers");
  assert.match(make, /export const POST = [\s\S]*?await guardIncidents\(\);[\s\S]*?!isOwner\(g\.user\.email\)/, "making a link: the owner only");
  assert.match(make, /if \(!isOwner\(g\.user\.email\)\) return NextResponse\.json\(\{ error: "Only the owner makes signing links\." \}, \{ status: 403 \}\)/);
  assert.match(cancel, /guardIncidents\(\)[\s\S]*!isOwner\(g\.user\.email\)/);
  assert.match(sig, /await guardIncidentReaders\(\)/);
  assert.match(phone, /return safe\(out\)/);
  assert.match(phone, /return safe\(out, 201\)/);
});

test("a witness never sees the injury, and a used / cancelled / run-out link shows no report", () => {
  const src = readFileSync("src/lib/siteDocs/incidentSign.ts", "utf8");
  assert.match(src, /injury: open && role === "PERSON"/);
  assert.match(src, /whatHappened: open \? i\.whatHappened : ""/);
});

test("IS-002: no amounts in the owner's name, the person's name or their own words", () => {
  assert.ok("error" in parseSignRequest({ name: "Jed $500", role: "PERSON" }));
  assert.ok("error" in parseSignOff({ name: "Jed", agrees: false, statement: "They owe me $300", ack: true }));
  assert.ok("error" in parseSignOff({ name: "Jed $5", agrees: true, ack: true }));
});

test("IS-004 / IS-005: the public POST checks the link and caps the body before reading; a dead link says only its state", () => {
  const phone = readFileSync("src/app/api/site/sign/[secret]/route.ts", "utf8");
  assert.ok(phone.indexOf("isSecret(secret)") < phone.indexOf("readCapped(req, MAX_BODY)"), "the link's shape is checked first");
  assert.match(phone, /const MAX_BODY = 400 \* 1024/);
  assert.doesNotMatch(phone, /req\.json\(\)|req\.text\(\)/);
  const src = readFileSync("src/lib/siteDocs/incidentSign.ts", "utf8");
  assert.match(src, /if \(!open\) return \{ page: \{ number: "", project: "", [^}]*forName: "",/);
});
