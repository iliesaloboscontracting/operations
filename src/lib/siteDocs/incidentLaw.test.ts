// Incident reports classed by the law (Ilies, 9 Dec 2026): every s36 / s37 item, the minor cases, the email summary for
// both kinds, the notifiable alert's words and recipients, and the regulator-notification record. Made-up data only.
// `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  NONE_OF_THESE, REGULATOR_KINDS, S36_ITEMS, S37_ITEMS, classWords, classifyIncident, incidentEmail, incidentMailto, lawSections,
  SHOCK_SOURCES, notifiableAlertsOn, otherLines, possiblyNotifiable, readLawList, readShockSource,
} from "./incidentLaw";
import { FORM_UPDATED, incidentAlert, notifiableAlert, notifiableAlertBare, notifiableRecipients, parseIncident, parseReclass, parseRegulator, reclassOn, safeworkLabel } from "./rules";
import { OWNER_EMAIL } from "../owner";
import { assertNoMoney } from "../moneyGuard";

const err = (x: unknown) => (x && typeof x === "object" && "error" in x ? (x as { error: string }).error : null);
const AGENT = "iliesa+agent@loboscontracting.com.au";
const ID = "cm00000000000000000000042";
const NOW = new Date("2026-12-09T03:00:00.000Z"); // 2pm Sydney
const local = (s: string) => new Date(`${s}:00+11:00`);

// ---------- the classifier ----------

test("every s36 item (and death) is NOTIFIABLE, whatever the treatment", () => {
  for (const i of S36_ITEMS) {
    for (const treatment of ["NONE", "FIRST_AID", "MEDICAL", "LOST_TIME"]) {
      const c = classifyIncident({ treatment, s36: [i.key], s37: [] });
      assert.equal(c.cls, "NOTIFIABLE", `${i.key} / ${treatment}`);
      assert.deepEqual(c.reasons, [i.key === "DEATH" ? "DEATH" : "SERIOUS_INJURY"], i.key);
    }
  }
  assert.equal(S36_ITEMS.length, 10);
  assert.deepEqual(S36_ITEMS.map((i) => i.law), ["s35(a)", "s36(b)(i)", "s36(b)(ii)", "s36(b)(iii)", "s36(b)(iv)", "s36(b)(v)", "s36(b)(vi)", "s36(b)(vii)", "s36(b)(viii)", "s36(c)"]);
});

test("admitted to hospital as an in-patient is s36(a) - NOTIFIABLE on its own", () => {
  const c = classifyIncident({ treatment: "ADMITTED", s36: [], s37: [] });
  assert.deepEqual([c.cls, c.reasons], ["NOTIFIABLE", ["SERIOUS_INJURY"]]);
  assert.equal(lawSections({ treatment: "ADMITTED", s36: [], s37: [] }), "s36(a)");
});

test("every s37 item is a dangerous incident - NOTIFIABLE even with nobody hurt", () => {
  for (const i of S37_ITEMS) {
    const c = classifyIncident({ treatment: "NONE", s36: [], s37: [i.key] });
    assert.deepEqual([c.cls, c.reasons], ["NOTIFIABLE", ["DANGEROUS_INCIDENT"]], i.key);
    assert.match(classWords(c), /^dangerous incident \(.+\)$/, i.key);
  }
  assert.equal(S37_ITEMS.length, 10);
  assert.equal(classWords(classifyIncident({ treatment: "NONE", s36: [], s37: ["ELECTRIC_SHOCK"] })), "dangerous incident (electric shock)");
  // An electric shock is never downgraded on a guess (the voltage question is Ilies's call - see incidentLaw.ts).
  assert.equal(classifyIncident({ treatment: "FIRST_AID", s36: [], s37: ["ELECTRIC_SHOCK"] }).cls, "NOTIFIABLE");
});

test("minor cases are NOT_NOTIFIABLE: first aid, a doctor or clinic visit, lost time, a near miss, nothing ticked", () => {
  for (const treatment of ["NONE", "FIRST_AID", "MEDICAL", "LOST_TIME"]) {
    const c = classifyIncident({ treatment, s36: [], s37: [] });
    assert.deepEqual([c.cls, c.reasons], ["NOT_NOTIFIABLE", []], treatment);
    assert.equal(classWords(c), "");
  }
  // Unknown keys never count (a made-up tick can't make or break the class).
  assert.equal(classifyIncident({ treatment: "NONE", s36: ["PAPERCUT"], s37: ["SPILT_COFFEE"] }).cls, "NOT_NOTIFIABLE");
});

test("several reasons at once: the words join them, the sections list them all", () => {
  const c = classifyIncident({ treatment: "ADMITTED", s36: ["DEATH", "BURN"], s37: ["EXPLOSION_FIRE", "ELECTRIC_SHOCK"] });
  assert.deepEqual(c.reasons, ["DEATH", "SERIOUS_INJURY", "DANGEROUS_INCIDENT"]);
  assert.equal(classWords(c), "death and serious injury or illness and dangerous incident (explosion or fire, electric shock)");
  assert.equal(lawSections({ treatment: "ADMITTED", s36: c.s36, s37: c.s37 }), "s36(a), s35(a), s36(b)(iv), s37(b), s37(e)");
});

test("the two questions: a tick list, or None of these on its own", () => {
  assert.deepEqual(readLawList([NONE_OF_THESE], "s36"), []);
  assert.deepEqual(readLawList(["BURN", "EYE", "BURN"], "s36"), ["BURN", "EYE"]);
  assert.deepEqual(readLawList(["ELECTRIC_SHOCK"], "s37"), ["ELECTRIC_SHOCK"]);
  for (const bad of [undefined, null, [], "BURN", [NONE_OF_THESE, "BURN"], ["ELECTRIC_SHOCK"], [1], Array(30).fill("BURN")]) assert.ok(err(readLawList(bad, "s36")), JSON.stringify(bad));
  assert.ok(err(readLawList(["BURN"], "s37")), "an s36 key isn't an s37 answer");
});

// ---------- the email summary ----------

test("email summary, minor: hi, attached, site, person(s) injured, Notifiable: No - no SafeWork anywhere, no recipient", () => {
  const e = incidentEmail({ number: "INC-0007", site: "RC Bondi strip-out, 1 Test St Bondi", occurredAt: "2026-12-08T23:30:00.000Z", injured: ["Sam Test", "Jo Example"], notifiable: false });
  assert.equal(e.subject, "Incident report INC-0007 - RC Bondi strip-out, 1 Test St Bondi - 09/12/2026");
  assert.equal(e.body, ["Hi,", "", "Please see attached incident report.", "", "Site: RC Bondi strip-out, 1 Test St Bondi", "Person(s) injured: Sam Test, Jo Example", "Notifiable: No"].join("\n"));
  assert.doesNotMatch(e.subject + e.body, /safework|regulator|s3[5-9]/i);
  const url = incidentMailto(e);
  assert.ok(url.startsWith("mailto:?subject="), "no address - Ilies picks who each time");
  assert.equal(decodeURIComponent(url.split("&body=")[1]), e.body);
});

test("email summary, notifiable: the same five lines with Notifiable: Yes; nobody injured = None", () => {
  const e = incidentEmail({ number: "INC-0008", site: "RC Wolli Creek", occurredAt: "2026-12-09T01:00:00.000Z", injured: [], notifiable: true });
  assert.equal(e.body.split("\n").filter(Boolean).length, 5);
  assert.match(e.body, /^Person\(s\) injured: None$/m);
  assert.match(e.body, /^Notifiable: Yes$/m);
  assert.doesNotMatch(e.body, /what happened|witness|treatment|body part|hand|reference/i, "nothing else - it's all in the attached PDF");
});

test("IL-005: Injured? is ticked per person - the keys must be on the report; the email lists only those ticked", () => {
  const base = { jobId: "cm00000000000000000000001", type: "INJURY", treatment: "FIRST_AID", bodyPart: "Hand", occurredAt: "2026-12-09T13:00", location: "RC", whatHappened: "RC something happened", immediateAction: "RC done", signature: "x", s36: ["NONE"], s37: ["NONE"] };
  const A = "cm0000000000000000000000a", B = "cm0000000000000000000000b";
  const ok = parseIncident({ ...base, people: [A, B], others: "RC Other One (RC Co)\n\n  RC Other Two  ", injured: [`P:${B}`, "O:1", `P:${B}`] }, NOW, local) as { injured: string[] };
  assert.deepEqual(ok.injured, [`P:${B}`, "O:1"], "deduplicated, in order");
  assert.deepEqual((parseIncident({ ...base, people: [A] }, NOW, local) as { injured: string[] }).injured, [], "none ticked = nobody injured");
  for (const bad of [[`P:${B}`], ["O:0"], ["O:x"], ["X:1"], [7], "P:a"]) assert.ok(err(parseIncident({ ...base, people: [A], injured: bad }, NOW, local)), JSON.stringify(bad));
  assert.deepEqual(otherLines("  a \r\n\n b"), ["a", "b"]);
  // the email: only those ticked; None when nobody; "See the attached report" when the report has no ticks at all (older)
  const e = (injured: string[] | null) => incidentEmail({ number: "INC-0001", site: "RC Site", occurredAt: "2026-12-09T01:00:00.000Z", injured, notifiable: false }).body;
  assert.match(e(["RC Sam"]), /^Person\(s\) injured: RC Sam$/m);
  assert.match(e([]), /^Person\(s\) injured: None$/m);
  assert.match(e(null), /^Person\(s\) injured: See the attached report$/m);
});

test("IL-005: stored keys point at the stored people / other lines; the detail turns them back into names", () => {
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /injuredKeys: JSON\.stringify\(p\.injured\.map\(\(k\) => \(k\.startsWith\("P:"\) \? `P\$\{p\.people\.indexOf\(k\.slice\(2\)\)\}` : `O\$\{k\.slice\(2\)\}`\)\)\)/);
  assert.match(inc, /const injured = injuredNames\(d\.injuredKeys, people, d\.others\);/);
  const form = readFileSync(path.join(__dirname, "..", "..", "components", "site", "IncidentForm.tsx"), "utf8");
  assert.match(form, /injured: injuredNow,/, "the phone sends only ticks that still match someone");
});

test("the email is built by plain code in the detail - never an AI", () => {
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /email: incidentEmail\(\{ number: base\.number, site, occurredAt: base\.occurredAt, injured, notifiable: base\.kind === "OLD_FORM" \? null : base\.notifiable \? true : hasNotified \? null : false \}\)/);
  const ui = readFileSync(path.join(__dirname, "..", "..", "components", "incidents", "Incidents.tsx"), "utf8");
  assert.match(ui, /href=\{incidentMailto\(d\.email\)\}/);
  assert.match(ui, /navigator\.clipboard\?\.writeText\(text\)/, "Copy fallback");
  assert.match(ui, /download=\{file\.fileName\}/, "Download PDF");
  for (const s of [inc, ui, readFileSync(path.join(__dirname, "incidentLaw.ts"), "utf8")]) assert.doesNotMatch(s, /@anthropic-ai|api\.anthropic|openai|nodemailer|sendMail/i);
});

// ---------- the notifiable alert ----------

test("the notifiable alert: number, site and class only - no body part, treatment, name or typed words", () => {
  const a = notifiableAlert({ id: ID, number: 4, projectName: "RC Bondi strip-out", reasons: ["DANGEROUS_INCIDENT"], s37: ["ELECTRIC_SHOCK"] }, `/incidents/${ID}`);
  assert.ok(a);
  assert.equal(a!.title, "Notifiable incident");
  assert.equal(a!.body, "Notifiable incident INC-0004 - RC Bondi strip-out - dangerous incident (electric shock). Open the report.");
  assert.equal(a!.url, `/incidents/${ID}`);
  const s = notifiableAlert({ id: ID, number: 5, projectName: "RC Site", reasons: ["SERIOUS_INJURY"], s37: [] }, `/directors/incidents/${ID}`);
  assert.equal(s!.body, "Notifiable incident INC-0005 - RC Site - serious injury or illness. Open the report.");
  for (const word of ["amputation", "burn", "hand", "eye", "admitted", "first aid", "lost time"]) assert.ok(!JSON.stringify(s).toLowerCase().includes(word), word);
  assert.equal(notifiableAlert({ id: ID, number: 6, projectName: "RC", reasons: [], s37: [] }, "/x"), null, "nothing to say = no alert");
  // LOCK-SCREEN WORDING (Ilies, 9 Dec 2026: "serious incident"): never "death" - a DEATH class reads "Serious incident".
  for (const reasons of [["DEATH"], ["DEATH", "SERIOUS_INJURY"], ["DEATH", "SERIOUS_INJURY", "DANGEROUS_INCIDENT"]]) {
    for (const url of [`/incidents/${ID}`, `/directors/incidents/${ID}`]) {
      const dth = notifiableAlert({ id: ID, number: 8, projectName: "RC Site", reasons, s37: ["FALL_FROM_HEIGHT"] }, url);
      assert.deepEqual([dth?.title, dth?.body, dth?.url], ["Serious incident", "Serious incident INC-0008 - RC Site. Open the report.", url], JSON.stringify(reasons));
      assert.doesNotMatch(JSON.stringify(dth), /death|died|fatal/i);
    }
  }
  assert.doesNotMatch(notifiableAlertBare({ id: ID, number: 8 }, "/x")!.body, /death/i);
  const priced = notifiableAlert({ id: ID, number: 7, projectName: "$450 Coogee job", reasons: ["DANGEROUS_INCIDENT"], s37: ["SPILL"] }, "/x");
  assert.ok(priced && !priced.body.includes("$") && assertNoMoney(JSON.stringify(priced)));
  // A report that isn't notifiable keeps today's owner-only words.
  assert.equal(incidentAlert({ id: ID, number: 9, projectName: "RC Site", supervisor: "RC Sup" })!.body, "Incident report INC-0009 sent - RC Site (RC Sup)");
});

test("notifiable recipients: owner, active directors, active coordinator(s); never the Building Agent; the link each opens", () => {
  const users = [
    { id: "o", email: OWNER_EMAIL, role: "ADMIN", active: true },
    { id: "d1", email: "d1@x.y", role: "DIRECTOR", active: true }, { id: "d0", email: "d0@x.y", role: "DIRECTOR", active: false },
    { id: "c1", email: "c1@x.y", role: "COORDINATOR", active: true },
    { id: "ag", email: AGENT, role: "DIRECTOR", active: true }, { id: "a", email: "a@x.y", role: "ADMIN", active: true }, { id: "m", email: "m@x.y", role: "MANAGER", active: true },
    { id: "v", email: "v@x.y", role: "VIEWER", active: true }, { id: "y", email: "y@x.y", role: "YARD", active: true }, { id: "ac", email: "ac@x.y", role: "ACCOUNTS", active: true },
  ];
  const to = notifiableRecipients(users, OWNER_EMAIL, AGENT, ID);
  assert.deepEqual(to.map((u) => u.id), ["o", "d1", "c1"]);
  assert.deepEqual(to.map((u) => u.url), [`/incidents/${ID}`, `/directors/incidents/${ID}`, `/incidents/${ID}`]);
});

test("kill switch INCIDENT_NOTIFIABLE_ALERTS=off", () => {
  assert.equal(notifiableAlertsOn({}), true);
  assert.equal(notifiableAlertsOn({ INCIDENT_NOTIFIABLE_ALERTS: " OFF " }), false);
  assert.equal(notifiableAlertsOn({ INCIDENT_NOTIFIABLE_ALERTS: "on" }), true);
});

// ---------- the regulator-notification record ----------

test("the SafeWork record: each part's rules, no future times, no amounts, no hidden characters", () => {
  const p = (b: Record<string, unknown>) => parseRegulator(b, NOW, local);
  assert.deepEqual(REGULATOR_KINDS.map((k) => k.key), ["NOTIFIED", "REFERENCE", "SITE", "INSPECTOR", "WRITTEN_NOTICE"]);
  const n = p({ kind: "NOTIFIED", at: "2026-12-09T13:10", text: "RC Owner" }) as { happenedAt: Date; text: string };
  assert.ok(!err(n), err(n) ?? "");
  assert.equal(n.happenedAt.toISOString(), "2026-12-09T02:10:00.000Z");
  assert.equal(err(p({ kind: "NOTIFIED", text: "RC Owner" })), "When was SafeWork NSW notified?");
  assert.equal(err(p({ kind: "NOTIFIED", at: "2026-12-09T13:10" })), "Who notified SafeWork NSW?");
  assert.equal(err(p({ kind: "NOTIFIED", at: "2026-12-09T18:00", text: "RC" })), "That time is in the future.");
  assert.ok(!err(p({ kind: "REFERENCE", text: "RC-12345" })));
  assert.ok(err(p({ kind: "REFERENCE", text: "" })));
  assert.ok(!err(p({ kind: "SITE", yes: true })));
  assert.equal(err(p({ kind: "SITE", yes: false })), "Say what was disturbed and why.");
  assert.ok(!err(p({ kind: "SITE", yes: false, text: "Lead unplugged to make it safe" })));
  assert.ok(err(p({ kind: "SITE" })), "yes or no needed");
  assert.equal(err(p({ kind: "INSPECTOR", yes: true })), "When did the inspector attend?");
  assert.ok(!err(p({ kind: "INSPECTOR", yes: false })));
  assert.equal((p({ kind: "INSPECTOR", yes: false, at: "2026-12-09T13:00" }) as { happenedAt: Date | null }).happenedAt, null, "no time kept when nobody came");
  assert.ok(!err(p({ kind: "WRITTEN_NOTICE", yes: false })));
  assert.ok(!err(p({ kind: "WRITTEN_NOTICE", yes: true })), "asked for, not sent yet");
  assert.ok(!err(p({ kind: "WRITTEN_NOTICE", yes: true, at: "2026-12-09T13:30" })));
  assert.ok(err(p({ kind: "SOMETHING" })));
  assert.match(err(p({ kind: "SITE", yes: false, text: "Moved the $400 lead" })) ?? "", /amounts/);
  assert.match(err(p({ kind: "REFERENCE", text: "RC‮123" })) ?? "", /hidden or control character/);
  assert.match(err(p({ kind: "REFERENCE", text: "RC\u0007123" })) ?? "", /hidden or control character/);
  assert.ok(!err(p({ kind: "SITE", yes: false, text: "Line one\nline two" })), "a new line is fine in the notes");
});

test("the SafeWork record is append-only and only on a notifiable report", () => {
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /if \(!showsNotifiable\(effectiveClass\(d, [^\n]*\), d\)\) return \{ error: "This report isn't notifiable[^"]*", status: 409 \}/);
  assert.match(inc, /prisma\.incidentRegulatorEvent\.create\(\{\s*data: \{ incidentId: id, kind: p\.kind, happenedAt: p\.happenedAt, text: p\.text, yes: p\.yes, byUserId: who\.id, byName: who\.name\.slice\(0, 80\) \}/);
  assert.doesNotMatch(inc, /incidentRegulatorEvent\.(update|upsert|delete)/);
  const schema = readFileSync(path.join(__dirname, "..", "..", "..", "prisma", "schema.prisma"), "utf8");
  const model = schema.match(/model IncidentRegulatorEvent \{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.match(model, /byUserId\s+String/);
  assert.match(model, /byName\s+String/);
  assert.match(model, /createdAt\s+DateTime\s+@default\(now\(\)\)/);
  // The new IncidentReport columns are all optional (additive): old reports keep null and show as sent.
  const report = schema.match(/model IncidentReport \{[\s\S]*?\n\}/)?.[0] ?? "";
  for (const col of ["form", "lawClass", "lawReasons", "s36Items", "s37Items"]) assert.match(report, new RegExp(`\\n\\s+${col}\\s+String\\?`), col);
});

test("a minor report carries no SafeWork wording: the phone shows the box only when NOTIFIABLE", () => {
  const form = readFileSync(path.join(__dirname, "..", "..", "components", "site", "IncidentForm.tsx"), "utf8");
  assert.match(form, /const notifiable = classifyIncident\(\{ treatment, s36: real\(s36\), s37: real\(s37\), shockSource: shockTicked \? shock \|\| "UNKNOWN" : null \}\)\.cls === "NOTIFIABLE";/);
  assert.match(form, /\{notifiable && \(\s*<section className="rounded-2xl border-2 border-red-500/);
  const ui = readFileSync(path.join(__dirname, "..", "..", "components", "incidents", "Incidents.tsx"), "utf8");
  assert.match(ui, /\{notifiable && \(\s*<div className="keep mb-4 border-2 border-red-700/, "the notifiable banner");
  assert.match(ui, /"Handled in-house"/);
  assert.match(ui, /\{d\.regulator && d\.regulatorOpen && <RegulatorForm/, "new SafeWork entries only while notifiable (IL-010: the record itself stays)");
});

// ---------- IL-004: a stale phone page ----------

test("IL-004: a send with neither legal question is from the old page - reload; the new form keeps its draft in the tab", () => {
  const body = { jobId: "cm00000000000000000000001", type: "NEAR_MISS", treatment: "NONE", bodyPart: "Not applicable", occurredAt: "2026-12-09T13:00", location: "RC", people: [], whatHappened: "RC something happened", immediateAction: "RC done", signature: "x" };
  assert.equal(err(parseIncident(body, NOW, local)), FORM_UPDATED);
  assert.equal(FORM_UPDATED, "This form was updated - reload the page and fill it in again.");
  assert.notEqual(err(parseIncident({ ...body, s36: ["NONE"] }, NOW, local)), FORM_UPDATED, "one of them sent = the new form (its own message)");
  const form = readFileSync(path.join(__dirname, "..", "..", "components", "site", "IncidentForm.tsx"), "utf8");
  assert.match(form, /window\.sessionStorage\.setItem\(draftKey, draftJson\)/);
  assert.match(form, /sent\.current = true;\s*try \{ window\.sessionStorage\.removeItem\(draftKey\); \}/, "cleared after a successful Send");
  assert.doesNotMatch(form.match(/const draftJson = JSON\.stringify\(\{[^}]*\}\)/)?.[0] ?? "x sig", /sig/, "the signature is never kept");
});

// ---------- IL-006: the SafeWork record ----------

test("IL-006: the SafeWork record - basedOn (409), times around the incident, 50 a login a day, 16 KB bodies", async () => {
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /if \(body\.basedOn !== undefined\) \{[\s\S]*?if \(\(cur\?\.id \?\? null\) !== body\.basedOn\) return \{ error: JUST_CHANGED, status: 409 \};/);
  assert.match(inc, /p\.happenedAt\.getTime\(\) < d\.occurredAt\.getTime\(\) - 3600_000/);
  assert.match(inc, /export const REGULATOR_DAY_CAP = 50;/);
  assert.match(inc, /count\(\{ where: \{ byUserId: who\.id, createdAt: \{ gte: dayStart \} \} \}\)\) >= REGULATOR_DAY_CAP/);
  // no later than 10 minutes from now
  const p = (at: string) => parseRegulator({ kind: "NOTIFIED", at, text: "RC" }, NOW, local);
  assert.ok(!err(p("2026-12-09T14:09")), "9 minutes ahead is fine");
  assert.equal(err(p("2026-12-09T14:11")), "That time is in the future.");
  const route = readFileSync(path.join(__dirname, "..", "..", "app", "api", "directors", "incidents", "[id]", "regulator", "route.ts"), "utf8");
  assert.match(route, /readJsonCapped\(req\.body\)/);
  const { readJsonCapped, INCIDENT_BODY_MAX } = await import("./jsonCapped");
  assert.equal(INCIDENT_BODY_MAX, 16 * 1024);
  const stream = (s: string) => new Response(s).body;
  assert.deepEqual(await readJsonCapped(stream(JSON.stringify({ kind: "REFERENCE" }))), { b: { kind: "REFERENCE" } });
  assert.equal(((await readJsonCapped(stream(JSON.stringify({ text: "x".repeat(17 * 1024) })))) as { status: number }).status, 413);
  assert.equal(((await readJsonCapped(stream("{nope"))) as { status: number }).status, 400);
});

// ---------- IL-007: the alert's fall-backs ----------

test("IL-007: no full notifiable words -> the number only, no site; nothing at all -> the owner-only alert", () => {
  const b = notifiableAlertBare({ id: ID, number: 12 }, `/incidents/${ID}`);
  assert.deepEqual(b, { title: "Notifiable incident", body: "Notifiable incident INC-0012. Open the report.", url: `/incidents/${ID}`, tag: `incident-${ID}`.slice(0, 40) });
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /notifiableAlert\(d, u\.url\) \?\? notifiableAlertBare\(d, u\.url\)/);
  assert.match(inc, /if \(msgs\.some\(\(m\) => !m\.msg\)\) return null;/);
  assert.match(inc, /if \(sent !== null\) return sent;\s*\}\s*return ownerAlert\(d\);/);
});

// ---------- IL-001: reclassify ----------

test("IL-001: the reclassify input - the legal questions, an optional treatment, why (3-300, no amounts, plain text)", () => {
  const ok = { s36: ["HEAD"], s37: ["NONE"], reason: "Admitted overnight for a scan" };
  const r = parseReclass(ok, "INJURY") as { kind: string; treatment: string | null; s36: string[]; s37: string[] };
  assert.deepEqual([r.kind, r.treatment, r.s36, r.s37], ["RECLASS", null, ["HEAD"], []]);
  assert.equal((parseReclass({ ...ok, treatment: "ADMITTED" }, "INJURY") as { treatment: string }).treatment, "ADMITTED");
  assert.ok(err(parseReclass({ ...ok, treatment: "SURGERY" }, "INJURY")));
  assert.equal(err(parseReclass({ ...ok, reason: "ok" }, "INJURY")), "Say why (a few words).");
  assert.ok(err(parseReclass({ ...ok, reason: "x".repeat(301) }, "INJURY")));
  assert.match(err(parseReclass({ ...ok, reason: "Cost us $400 in downtime" }, "INJURY")) ?? "", /amounts/);
  assert.ok(err(parseReclass({ ...ok, reason: "Admitted\u202E overnight" }, "INJURY")), "hidden characters refused");
  assert.ok(err(parseReclass({ ...ok, s37: undefined }, "INJURY")), "both questions answered");
  assert.equal(err(parseReclass({ ...ok, s37: ["NONE"] }, "DANGEROUS")), "Which dangerous incident was it? Tick it in the list.");
  assert.ok(err(parseReclass({ ...ok, kind: "DELETE" }, "INJURY")));
  assert.equal(reclassOn({}), true);
  assert.equal(reclassOn({ INCIDENT_RECLASS: "off" }), false);
});

test("IL-001: the newest RECLASS decides the class; what was sent stays; old-form reports can be classed", async () => {
  const { effectiveClass } = await import("./incidents");
  const sent = { id: ID, number: 1, day: "2026-12-09", occurredAt: NOW, projectName: "RC", jobNo: null, type: "INJURY", treatment: "MEDICAL", notifiable: false, safeworkCalled: null,
    supervisorName: "RC", createdAt: NOW, form: "LAW_2026_12", lawClass: "NOT_NOTIFIABLE", lawReasons: "[]", s36Items: "[]", s37Items: "[]", bodyPart: "Hand(s)", shockSource: null };
  const ev = (id: string, lawClass: string, x: Partial<{ s36Items: string; s37Items: string; treatment: string; kind: string; lawReasons: string }> = {}) => ({
    id, kind: "RECLASS", treatment: "ADMITTED", s36Items: "[]", s37Items: "[]", lawClass, lawReasons: lawClass === "NOTIFIABLE" ? '["SERIOUS_INJURY"]' : "[]", shockSource: null, reason: "RC why", byName: "RC", createdAt: NOW, ...x,
  });
  assert.deepEqual(effectiveClass(sent, []).kind, "MINOR");
  const up = effectiveClass(sent, [ev("e1", "NOTIFIABLE")]);
  assert.deepEqual([up.kind, up.cls, up.treatment, up.lastEventId, up.reasons], ["NOTIFIABLE", "NOTIFIABLE", "ADMITTED", "e1", ["SERIOUS_INJURY"]]);
  const down = effectiveClass(sent, [ev("e1", "NOTIFIABLE"), ev("e2", "NOT_NOTIFIABLE", { treatment: "MEDICAL" })]);
  assert.deepEqual([down.kind, down.treatment, down.lastEventId], ["MINOR", "MEDICAL", "e2"], "the newest wins");
  const old = { ...sent, form: null, lawClass: null, lawReasons: null, s36Items: null, s37Items: null, notifiable: true };
  assert.equal(effectiveClass(old, []).kind, "OLD_FORM");
  assert.equal(effectiveClass(old, [ev("e1", "NOT_NOTIFIABLE")]).kind, "MINOR", "an old-form report classed under the law");
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /if \(\(before\.lastEventId \?\? null\) !== body\.basedOn\) return \{ error: JUST_CHANGED, status: 409 \};/);
  assert.match(inc, /const wasEver = \(d\.form && d\.lawClass === "NOTIFIABLE"\) \|\| evs\.some\(\(e\) => e\.kind === "RECLASS" && e\.lawClass === "NOTIFIABLE"\);/, "the push goes once");
  assert.match(inc, /alert: p\.kind === "RECLASS" && law\.cls === "NOTIFIABLE" && !wasEver/, "a \"checked\" never pushes");
  assert.match(inc, /if \(p\.kind === "CHECKED" && !possiblyNotifiable\(\{ cls: before\.cls, treatment: before\.treatment, bodyPart: d\.bodyPart, hasClassEvents: evs\.length > 0,\n\s*shockNotCounted: before\.s37\.includes\("ELECTRIC_SHOCK"\) && !shockCounts\(before\.shockSource\) \}\)\) \{/, "IL-012: \"checked\" on a battery / static shock");
  assert.match(inc, /if \(!showsNotifiable\(effectiveClass\(d, \(await classEventsOf\(\[id\]\)\)\.get\(id\) \?\? \[\]\), d\)\) return/, "the SafeWork record follows the class in force");
  assert.doesNotMatch(inc, /incidentClassEvent\.(update|upsert|delete)/);
  const route = readFileSync(path.join(__dirname, "..", "..", "app", "api", "directors", "incidents", "[id]", "class", "route.ts"), "utf8");
  assert.match(route, /await guardIncidentEditors\(\)/);
  assert.match(route, /if \(!reclassOn\(\)\) return NextResponse\.json\(\{ error: "Changing the class is switched off for now\." \}, \{ status: 503 \}\)/);
  assert.match(route, /readJsonCapped\(req\.body\)/);
});

// ---------- IL-002: old-form reports ----------

test("IL-002: an old-form report not reclassified - Notifiable: To be confirmed, no SafeWork wording, no regulator record", () => {
  const e = incidentEmail({ number: "INC-0003", site: "RC Site", occurredAt: "2026-12-01T01:00:00.000Z", injured: null, notifiable: null });
  assert.match(e.body, /\nPerson\(s\) injured: See the attached report\nNotifiable: To be confirmed$/);
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /const showsNotifiable = \(e: Effective, _r\?: unknown\) => e\.kind === "NOTIFIABLE";/, "the stored old flag no longer opens the SafeWork record");
  const ui = readFileSync(path.join(__dirname, "..", "..", "components", "incidents", "Incidents.tsx"), "utf8");
  assert.match(ui, /Old form - not classed under the law; reclassify to confirm\./);
  assert.doesNotMatch(ui, /SAFEWORK_PROMPT_OLD_FORM|May be notifiable/);
});

// ---------- IL-003: "Possibly notifiable - check" ----------

test("IL-003: the office marker - not notifiable, and a doctor / lost time, or beyond first aid to the head, face, eyes, neck or back", () => {
  const m = (treatment: string, bodyPart: string, x: Partial<{ cls: "NOTIFIABLE" | "NOT_NOTIFIABLE" | null; hasClassEvents: boolean }> = {}) =>
    possiblyNotifiable({ cls: "NOT_NOTIFIABLE", treatment, bodyPart, hasClassEvents: false, ...x });
  assert.equal(m("MEDICAL", "Hand"), true);
  assert.equal(m("LOST_TIME", "Knee"), true);
  assert.equal(m("FIRST_AID", "Hand"), false);
  assert.equal(m("NONE", "Not applicable"), false);
  assert.equal(m("FIRST_AID", "Eye(s)"), false, "first aid to the eye isn't beyond first aid");
  for (const p of ["Head", "Face", "Eye(s)", "Neck", "Upper back", "Lower back"]) assert.equal(m("ADMITTED", p), true, p);
  assert.equal(m("MEDICAL", "Hand", { cls: "NOTIFIABLE" }), false, "a notifiable report doesn't need it");
  assert.equal(m("MEDICAL", "Hand", { cls: null }), false, "nor an old-form one (it says reclassify)");
  assert.equal(m("MEDICAL", "Hand", { hasClassEvents: true }), false, "cleared once reclassified or checked");
  // "checked - not notifiable": why only.
  assert.deepEqual(parseReclass({ kind: "CHECKED", reason: "Back at work Monday, no admission" }, "INJURY"), { kind: "CHECKED", treatment: null, s36: [], s37: [], shockSource: null, reason: "Back at work Monday, no admission" });
  assert.equal(err(parseReclass({ kind: "CHECKED", reason: "ok" }, "INJURY")), "Say why (a few words).");
  // Office list and page only - never the print, the email, a push or the site link.
  const ui = readFileSync(path.join(__dirname, "..", "..", "components", "incidents", "Incidents.tsx"), "utf8");
  assert.match(ui, /\{d\.possiblyNotifiable && <CheckMarker d=\{d\} onChanged=\{load\} \/>\}\n\s*<div className="flex flex-col gap-4 lg:flex-row lg:items-start">\n\s*<article id="print-sheet"/, "outside the printed sheet");
  const law = readFileSync(path.join(__dirname, "incidentLaw.ts"), "utf8");
  const emailFn = law.slice(law.indexOf("export function incidentEmail"), law.indexOf("export function incidentMailto"));
  assert.doesNotMatch(emailFn, /possibly/i);
  for (const f of ["rules.ts", "incidents.ts"]) {
    const s = readFileSync(path.join(__dirname, f), "utf8");
    assert.doesNotMatch(s.slice(s.indexOf("export function notifiableAlert"), s.indexOf("export function notifiableAlert") + 1500), /possibly/i, `${f}: never in a push`);
  }
  assert.doesNotMatch(readFileSync(path.join(__dirname, "..", "..", "components", "site", "IncidentForm.tsx"), "utf8"), /possibly notifiable/i, "never on the site link");
});

// ---------- ELECTRIC SHOCK: the power source (Ilies, 9 Dec 2026: "add mains battery etc") ----------

test("electric shock: mains or don't know counts (notifiable); battery / low voltage or static doesn't on its own", () => {
  const c = (src: string | null, s37 = ["ELECTRIC_SHOCK"], x: Partial<{ treatment: string; s36: string[] }> = {}) => classifyIncident({ treatment: "NONE", s36: [], s37, shockSource: src, ...x });
  assert.deepEqual(SHOCK_SOURCES.map((s) => s.label), [
    "Mains power (240 V / 415 V, a lead, plug or corded tool)", "Battery or low voltage (cordless tool, 12-50 V)", "Static", "Don't know",
  ]);
  for (const src of ["MAINS", "UNKNOWN", null]) {
    const r = c(src);
    assert.deepEqual([r.cls, r.reasons, r.counted], ["NOTIFIABLE", ["DANGEROUS_INCIDENT"], ["ELECTRIC_SHOCK"]], String(src));
    assert.equal(classWords({ reasons: r.reasons, s37: r.counted }), "dangerous incident (electric shock)");
  }
  for (const src of ["LOW_VOLTAGE", "STATIC"]) {
    const r = c(src);
    assert.deepEqual([r.cls, r.reasons, r.s37, r.counted], ["NOT_NOTIFIABLE", [], ["ELECTRIC_SHOCK"], []], `${src}: ticked and kept, not counted`);
    // The class then comes from the other answers.
    const f = c(src, ["ELECTRIC_SHOCK", "FALL_FROM_HEIGHT"]);
    assert.deepEqual([f.cls, classWords({ reasons: f.reasons, s37: f.counted }), lawSections({ treatment: "NONE", s36: [], s37: f.counted })], ["NOTIFIABLE", "dangerous incident (fall from height)", "s37(f)"]);
    assert.equal(c(src, ["ELECTRIC_SHOCK"], { treatment: "ADMITTED" }).cls, "NOTIFIABLE");
    // ... and the office marker shows.
    assert.equal(possiblyNotifiable({ cls: "NOT_NOTIFIABLE", treatment: "NONE", bodyPart: "Hand", hasClassEvents: false, shockNotCounted: true }), true);
  }
  // Required when a shock is ticked, on the phone and on a reclassification; dropped otherwise.
  assert.deepEqual(readShockSource(["ELECTRIC_SHOCK"], undefined), { error: "What was the power source? Pick one (Don't know is fine)." });
  assert.ok(typeof readShockSource(["ELECTRIC_SHOCK"], "BATTERY") === "object");
  assert.equal(readShockSource(["ELECTRIC_SHOCK"], "STATIC"), "STATIC");
  assert.equal(readShockSource(["SPILL"], "MAINS"), null);
  assert.equal((parseReclass({ s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], shockSource: "LOW_VOLTAGE", reason: "RC cordless drill" }, "DANGEROUS") as { shockSource: string }).shockSource, "LOW_VOLTAGE");
  assert.match(err(parseReclass({ s36: ["NONE"], s37: ["ELECTRIC_SHOCK"], reason: "RC cordless drill" }, "DANGEROUS")) ?? "", /power source/);
  // The comment cites the guidance and says the Regulation text wasn't fetched.
  const law = readFileSync(path.join(__dirname, "incidentLaw.ts"), "utf8");
  assert.match(law, /SafeWork NSW's guidance/);
  assert.match(law, /WHS Regulation 2025 \(NSW\) on this couldn't be fetched/);
});

// ---------- IL-010: a recorded SafeWork notification never disappears ----------

test("IL-010: the record and the phone's answer stay; only the owner or a director downgrades once SafeWork is told; email To be confirmed", async () => {
  const { DOWNGRADE_DENIED } = await import("./incidents");
  assert.equal(DOWNGRADE_DENIED, "Only Ilies or a director can change this - SafeWork has been told.");
  const inc = readFileSync(path.join(__dirname, "incidents.ts"), "utf8");
  assert.match(inc, /if \(p\.kind === "RECLASS" && law\.cls !== "NOTIFIABLE" && !\(isOwner\(who\.email\) \|\| who\.role === "DIRECTOR"\)\) \{\n\s*const reg = await prisma\.incidentRegulatorEvent\.findMany\(\{ where: \{ incidentId: id \}, select: \{ kind: true, yes: true \} \}\);\n\s*if \(reg\.some\(safeworkInvolved\)\) return \{ error: DOWNGRADE_DENIED, status: 403 \};/);
  // IL-015: "SafeWork involved" = NOTIFIED, a REFERENCE, or an INSPECTOR who attended - the same test in both places.
  const { safeworkInvolved } = await import("./incidents");
  assert.deepEqual([["NOTIFIED", null], ["REFERENCE", null], ["INSPECTOR", true], ["INSPECTOR", false], ["SITE", false], ["WRITTEN_NOTICE", true]].map(([kind, yes]) => safeworkInvolved({ kind: kind as string, yes: yes as boolean | null })),
    [true, true, true, false, false, false]);
  assert.match(inc, /const hasNotified = regRows\.some\(safeworkInvolved\);/);
  assert.match(inc, /if \(base\.notifiable \|\| regRows\.length\) \{/, "the record is shown whatever the class");
  assert.match(inc, /safework: safeworkLabel\(r\.safeworkCalled\),/, "the stored answer always shows");
  assert.match(inc, /notifiable: base\.kind === "OLD_FORM" \? null : base\.notifiable \? true : hasNotified \? null : false/);
  assert.match(inc, /`Classed not notifiable on \$\{sydneyDate\(down\.createdAt\)\} by \$\{down\.byName\} - record kept`/);
  // New entries stay refused while it isn't notifiable.
  assert.match(inc, /if \(!showsNotifiable\(effectiveClass\(d, [^\n]*\), d\)\) return \{ error: "This report isn't notifiable[^"]*", status: 409 \}/);
  const ui = readFileSync(path.join(__dirname, "..", "..", "components", "incidents", "Incidents.tsx"), "utf8");
  assert.match(ui, /\{d\.regulator && d\.regulatorOpen && <RegulatorForm d=\{d\} onChanged=\{load\} \/>\}/);
  assert.match(ui, /\{!notifiable && d\.recordKept && \(/);
  // An old-form stored YES is shown as stored.
  assert.equal(safeworkLabel("YES"), "SafeWork called (asked on the earlier form): Yes - SafeWork has been called");
  const e = incidentEmail({ number: "INC-0002", site: "RC Site", occurredAt: "2026-12-01T01:00:00.000Z", injured: [], notifiable: null });
  assert.match(e.body, /\nNotifiable: To be confirmed$/);
});
