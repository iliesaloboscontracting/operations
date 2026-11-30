// Phone binding (30 Nov 2026, Ilies: "approve the phone sign-in rule") - the plain rules. The database side (binding,
// settling, release, the sign-in route) is checked end to end by scripts/release-check/checks/117-phone-lock.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NEW_PHONE_POINT, NEW_PHONE_SITE, NOT_YOU_TEXT, PHONE_DAYS, PHONE_METHODS, decidePhone, deriveOwner, firstNameOf, heldForPhone, heldText, maskDevice,
  askText, cantSignOutText, elsewhereText, newPhoneWarning, outRefused, pendingOutcome, phoneKeyOf, canonPhoneKey, phoneLockOn, refusalText, releaseReason, validDevice,
} from "./rules";

const at = (h: number, day = 1) => new Date(Date.UTC(2026, 10, day, h));
const on = { on: true, deviceOk: true };

test("the person: a register person by id, labour hire by the typed name only (tidied) - not the company", () => {
  assert.equal(phoneKeyOf({ resourceId: "res1", workerName: "Sam Smith", company: null }), "R:res1");
  const joe = phoneKeyOf({ resourceId: null, workerName: "Joe Bloggs", company: "Advanced Labour Hire" });
  assert.equal(joe, "H:joe bloggs", "name only - no company in the key");
  assert.equal(phoneKeyOf({ resourceId: null, workerName: "  JOE   bloggs ", company: "advanced  labour hire" }), joe, "case and spacing don't make a different person");
  assert.equal(
    phoneKeyOf({ resourceId: null, workerName: "Sam O'Brien", company: "Advanced Labour Hire Pty Ltd" }),
    phoneKeyOf({ resourceId: null, workerName: "sam obrien", company: "advanced" }),
    "the labour hire timesheet's keys: punctuation ignored, the company's built-in spellings folded in",
  );
  assert.equal(phoneKeyOf({ resourceId: null, workerName: "Joe Bloggs", company: "Lobos" }), phoneKeyOf({ resourceId: null, workerName: "Joe Bloggs", company: "Advanced Labour Hire" }), "1 Dec 2026: the same name with another company is the same worker on their phone");
  assert.equal(phoneKeyOf({ resourceId: null, workerName: "Tom L", company: null }), "H:tom l", "no company at all: the same key");
  assert.notEqual(phoneKeyOf({ resourceId: null, workerName: "Tom L", company: "Lobos" }), phoneKeyOf({ resourceId: null, workerName: "Tom M", company: "Lobos" }), "another name is another person");
  assert.equal(canonPhoneKey("H:tom l|lobos"), "H:tom l", "an old key (with the company) is today's name-only key");
  assert.equal(canonPhoneKey("H:tom l"), "H:tom l");
  assert.equal(canonPhoneKey("R:res1"), "R:res1", "register keys untouched");
  // PH-002: names the tidy can't read are kept as typed - never one shared "(no name)" person.
  const ar1 = phoneKeyOf({ resourceId: null, workerName: "محمد علي", company: "Advanced" });
  const ar2 = phoneKeyOf({ resourceId: null, workerName: "عبد الحق", company: "Advanced" });
  const zh = phoneKeyOf({ resourceId: null, workerName: "王 伟", company: null });
  assert.ok(ar1.startsWith("H:~") && ar2.startsWith("H:~") && zh.startsWith("H:~"), ar1);
  assert.notEqual(ar1, ar2, "two different Arabic names are two people");
  assert.notEqual(ar1, zh);
  assert.equal(phoneKeyOf({ resourceId: null, workerName: "  محمد   علي ", company: "Other" }), ar1, "spacing and company don't matter");
  assert.notEqual(phoneKeyOf({ resourceId: null, workerName: "--", company: null }), phoneKeyOf({ resourceId: null, workerName: "##", company: null }), "symbol-only names aren't one person");
  assert.ok(!phoneKeyOf({ resourceId: null, workerName: "a|b ☺", company: null }).includes("|") || phoneKeyOf({ resourceId: null, workerName: "a|b ☺", company: null }) === "H:a b", "a key never holds '|'");
  assert.ok(!phoneKeyOf({ resourceId: null, workerName: "☺|☺", company: null }).includes("|"), "...not even a kept-as-typed one");
  // PH-006: a name mixing in non-English letters is kept as typed too - never just its English part.
  const mixed1 = phoneKeyOf({ resourceId: null, workerName: "محمد Ali", company: null });
  const mixed2 = phoneKeyOf({ resourceId: null, workerName: "عبد Ali", company: null });
  const plainAli = phoneKeyOf({ resourceId: null, workerName: "Ali", company: null });
  assert.ok(mixed1.startsWith("H:~") && mixed2.startsWith("H:~"), mixed1);
  assert.notEqual(mixed1, mixed2, "two mixed-script names are two people");
  assert.notEqual(mixed1, plainAli, "...and neither is plain 'Ali'");
  assert.equal(plainAli, "H:ali");
  assert.equal(phoneKeyOf({ resourceId: null, workerName: "José Zoë", company: null }), "H:jose zoe", "accented English letters: tidied as before");
  assert.equal(phoneKeyOf({ resourceId: null, workerName: "Sam O'Brien", company: null }), "H:sam obrien", "an apostrophe doesn't count as another script");
  assert.equal(canonPhoneKey(ar1), ar1, "a kept-as-typed key is left alone");
  assert.equal(decidePhone({ ...on, owner: { personKey: ar1, name: "محمد علي" }, who: ar2, hasOtherPhone: false }).kind, "REFUSE", "another non-Latin name on a bound phone: refused");
  assert.equal(decidePhone({ ...on, owner: { personKey: ar1, name: "محمد علي" }, who: ar1, hasOtherPhone: false }).kind, "OWNER");
});

test("the owner from a phone's sign-ins: the most confirmed in 60 days, ties to the most recent", () => {
  assert.equal(deriveOwner([]), null, "no confirmed sign-ins: nobody");
  const rows = [
    { personKey: "R:a", name: "Alex A", signInAt: at(7, 1) },
    { personKey: "R:a", name: "Alex A", signInAt: at(7, 2) },
    { personKey: "R:b", name: "Ben B", signInAt: at(7, 3) },
  ];
  assert.deepEqual(deriveOwner(rows), { personKey: "R:a", name: "Alex A" }, "two beats one, even if the one is later");
  const tie = [...rows, { personKey: "R:b", name: "Ben B", signInAt: at(7, 4) }];
  assert.deepEqual(deriveOwner(tie), { personKey: "R:b", name: "Ben B" }, "a tie goes to the most recent");
  const tie2 = [{ personKey: "R:b", name: "Ben B", signInAt: at(6, 1) }, { personKey: "R:a", name: "Alex A", signInAt: at(9, 1) }];
  assert.equal(deriveOwner(tie2)?.personKey, "R:a", "1-1: the later one");
  assert.equal(PHONE_DAYS, 60);
  assert.deepEqual([...PHONE_METHODS], ["SUPERVISOR_QR", "POSTER", "POINT"], "phone paths only - never MANUAL tick-ins or the office");
});

test("a bound phone refuses anyone else; the owner goes through as before", () => {
  const owner = { personKey: "R:a", name: "Alex Andrews" };
  assert.deepEqual(decidePhone({ ...on, owner, who: "R:a", hasOtherPhone: false }), { kind: "OWNER" });
  assert.deepEqual(decidePhone({ ...on, owner, who: "R:b", hasOtherPhone: false }), { kind: "REFUSE", ownerName: "Alex Andrews" });
  assert.equal(decidePhone({ ...on, owner, who: "R:b", hasOtherPhone: true }).kind, "REFUSE", "...whether or not they have a phone of their own");
  // Labour hire on a phone bound to a register person, and the other way round.
  assert.equal(decidePhone({ ...on, owner, who: "H:joe bloggs|advanced", hasOtherPhone: false }).kind, "REFUSE");
  const hireOwner = { personKey: "H:joe bloggs|advanced", name: "Joe Bloggs" };
  assert.equal(decidePhone({ ...on, owner: hireOwner, who: "H:joe bloggs|advanced", hasOtherPhone: false }).kind, "OWNER", "hire: the same name + company is the owner");
  assert.equal(decidePhone({ ...on, owner: hireOwner, who: "H:jo bloggs|advanced", hasOtherPhone: false }).kind, "REFUSE", "hire: another name is someone else");
  assert.equal(decidePhone({ ...on, owner: hireOwner, who: "H:joe bloggs", hasOtherPhone: false }).kind, "OWNER", "hire: an old key with the company still matches today's name-only key");
  assert.equal(decidePhone({ ...on, owner: { personKey: "H:joe bloggs", name: "Joe Bloggs" }, who: "H:jo bloggs", hasOtherPhone: false }).kind, "REFUSE", "name only, another name: refused");
  assert.equal(decidePhone({ ...on, owner: hireOwner, who: "R:a", hasOtherPhone: false }).kind, "REFUSE");
  assert.equal(heldForPhone({ kind: "OWNER" }), false, "the owner is never held");
  assert.equal(heldForPhone({ kind: "REFUSE", ownerName: "x" }), false);
});

test("an unbound phone: the first-ever person binds straight away; a known person's new phone is held to confirm", () => {
  const first = decidePhone({ ...on, owner: null, who: "R:a", hasOtherPhone: false });
  assert.deepEqual(first, { kind: "FIRST" });
  assert.equal(heldForPhone(first), false, "first person on a fresh phone: counts straight away");
  const fresh = decidePhone({ ...on, owner: null, who: "R:a", hasOtherPhone: true });
  assert.deepEqual(fresh, { kind: "NEW_PHONE" });
  assert.equal(heldForPhone(fresh), true, "a new phone for someone with a phone: held TO_CONFIRM");
  // Still waiting: the same phone signing them in again is held again (it never skips the check).
  const again = decidePhone({ ...on, owner: { personKey: "R:a", name: "Alex", pending: true }, who: "R:a", hasOtherPhone: true });
  assert.deepEqual(again, { kind: "OWNER_PENDING" });
  assert.equal(heldForPhone(again), true);
  assert.equal(decidePhone({ ...on, owner: { personKey: "R:a", name: "Alex", pending: true }, who: "R:b", hasOtherPhone: false }).kind, "REFUSE", "a waiting phone still refuses anyone else");
});

test("no usable device id: held to confirm, nothing bound; PHONE_LOCK=off: as before", () => {
  const none = decidePhone({ on: true, deviceOk: false, owner: null, who: "R:a", hasOtherPhone: false });
  assert.deepEqual(none, { kind: "NO_DEVICE" });
  assert.equal(heldForPhone(none), true, "stripping the device id is not a way round the rule");
  const off = decidePhone({ on: false, deviceOk: true, owner: { personKey: "R:a", name: "Alex" }, who: "R:b", hasOtherPhone: true });
  assert.deepEqual(off, { kind: "OFF" });
  assert.equal(heldForPhone(off), false);
  assert.equal(phoneLockOn({}), true, "on unless switched off");
  assert.equal(phoneLockOn({ PHONE_LOCK: "off" }), false);
  assert.equal(phoneLockOn({ PHONE_LOCK: " OFF " }), false);
  assert.equal(phoneLockOn({ PHONE_LOCK: "on" }), true);
});

test("device ids are untrusted strings: [A-Za-z0-9_-]{6,64}", () => {
  assert.equal(validDevice("rc117abc"), true);
  assert.equal(validDevice("3f0c2a1e-5b7d-4c11-9a2b-0e8f7d6c5b4a"), true, "a UUID");
  for (const bad of [undefined, null, 12345678, "", "short", "has space here", "semi;colon00", "x".repeat(65), "<script>alert</script>"]) assert.equal(validDevice(bad), false, String(bad));
});

test("the refusal names the owner by first name only", () => {
  assert.equal(refusalText("Alex Andrews"), "This phone is set up for Alex. Ask your supervisor to tick you in.");
  assert.equal(firstNameOf("  Mary-Jane   O'Neil Smith "), "Mary-Jane");
  assert.equal(firstNameOf(""), "someone else");
  assert.equal(firstNameOf(null), "someone else");
  assert.ok(!refusalText("Alex Andrews").includes("Andrews"), "never the surname");
  assert.equal(firstNameOf("<b>Bob</b> Jones"), "bBobb", "no markup characters");
  assert.ok(firstNameOf("A".repeat(50)).length <= 20, "short");
  assert.ok(!/\$/.test(refusalText("$500 Bob")), "no amount");
});

test("posters and points follow the same rules - only the words of a held one differ", () => {
  for (const method of ["SUPERVISOR_QR", "POSTER", "POINT"]) {
    assert.equal(decidePhone({ ...on, owner: { personKey: "R:a", name: "Alex" }, who: "R:b", hasOtherPhone: false }).kind, "REFUSE", method);
  }
  assert.equal(heldText({ kind: "NEW_PHONE" }, "SUPERVISOR_QR"), NEW_PHONE_SITE);
  assert.equal(heldText({ kind: "NEW_PHONE" }, "POSTER"), NEW_PHONE_SITE);
  assert.equal(heldText({ kind: "NEW_PHONE" }, "POINT"), NEW_PHONE_POINT, "a point's goes to the office");
  assert.equal(NEW_PHONE_SITE, "New phone - your supervisor will confirm this sign-in.");
  assert.equal(heldText({ kind: "OWNER" }, "POSTER"), null);
  assert.equal(heldText({ kind: "FIRST" }, "POINT"), null);
  assert.ok(heldText({ kind: "NO_DEVICE" }, "SUPERVISOR_QR")?.includes("supervisor"));
  assert.ok(heldText({ kind: "NO_DEVICE" }, "POINT")?.includes("office"));
  assert.equal(NOT_YOU_TEXT, "Only the office can change who this phone is for.");
});

test("the supervisor's tick-in and the office are not phone paths", () => {
  // The route only checks phones for its own methods; MANUAL / OFFICE never reach it, and the owner's own history comes
  // from the phone methods only.
  for (const m of ["MANUAL", "OFFICE"]) assert.equal((PHONE_METHODS as readonly string[]).includes(m), false, m);
});

test("a waiting new phone: one confirmed -> theirs; every one rejected / removed -> let go; else waiting", () => {
  const c = { status: "CONFIRMED", removedAt: null }, w = { status: "TO_CONFIRM", removedAt: null }, r = { status: "REJECTED", removedAt: null };
  const removed = { status: "CONFIRMED", removedAt: new Date() };
  assert.equal(pendingOutcome([w]), "WAITING");
  assert.equal(pendingOutcome([c]), "CONFIRMED");
  assert.equal(pendingOutcome([w, c]), "CONFIRMED", "any one confirmed");
  assert.equal(pendingOutcome([r]), "NOT_CONFIRMED");
  assert.equal(pendingOutcome([r, null, removed]), "NOT_CONFIRMED", "rejected, gone or removed");
  assert.equal(pendingOutcome([r, w]), "WAITING", "one still waiting");
  assert.equal(pendingOutcome([]), "NOT_CONFIRMED");
});

test("the office: phones masked to the last 4; a release needs a plain reason", () => {
  assert.equal(maskDevice("3f0c2a1e-5b7d-4c11-9a2b-0e8f7d6c5b4a"), "…5b4a");
  assert.equal(maskDevice("abcdef").length, 5);
  assert.equal(releaseReason("New phone, gave this one to his son"), "New phone, gave this one to his son");
  assert.equal(releaseReason("  ok  "), null, "too short");
  assert.equal(releaseReason(undefined), null);
  assert.equal(releaseReason("Paid $50 for it"), null, "no amounts");
  assert.equal(releaseReason("x".repeat(500))?.length, 200);
});

test("PL-005: who to ask depends on where and who", () => {
  const owner = "Alex Andrews";
  assert.equal(refusalText(owner, { method: "SUPERVISOR_QR", hire: false, out: false }), "This phone is set up for Alex. Ask your supervisor to tick you in.");
  assert.equal(refusalText(owner, { method: "POSTER", hire: false, out: false }), "This phone is set up for Alex. Ask your supervisor to tick you in.");
  assert.equal(refusalText(owner, { method: "SUPERVISOR_QR", hire: true, out: false }), "This phone is set up for Alex. Ask your supervisor or the office to add you.", "a hire worker can't be ticked in");
  assert.equal(refusalText(owner, { method: "POINT", hire: false, out: false }), "This phone is set up for Alex. Ask the office to add you.", "office / yard / truck: no supervisor");
  assert.equal(refusalText(owner, { method: "POINT", hire: true, out: false }), "This phone is set up for Alex. Ask the office to add you.");
  assert.equal(refusalText(owner, { method: "SUPERVISOR_QR", hire: false, out: true }), "This phone is set up for Alex. Ask your supervisor to sign you out.");
  assert.equal(refusalText(owner, { method: "POSTER", hire: true, out: true }), "This phone is set up for Alex. Ask your supervisor to sign you out.");
  assert.equal(refusalText(owner, { method: "POINT", hire: false, out: true }), "This phone is set up for Alex. Ask the office to sign you out.");
  assert.equal(askText({ method: "POINT", hire: true, out: true }), "Ask the office to sign you out.");
});

test("PL-002 / PL-001: a new phone can't sign out another phone's line; the supervisor's warning says what confirming does", () => {
  assert.equal(cantSignOutText("Ben Brown", "SUPERVISOR_QR"), "This phone can't sign Ben out - ask your supervisor to sign you out.");
  assert.equal(cantSignOutText("Ben Brown", "POSTER"), "This phone can't sign Ben out - ask your supervisor to sign you out.");
  assert.equal(cantSignOutText("Ben Brown", "POINT"), "This phone can't sign Ben out - ask the office to sign you out.");
  assert.ok(!cantSignOutText("Ben Brown", "POINT").includes("Brown"), "first name only");
  assert.equal(newPhoneWarning("Ben Brown"), "New phone for Ben - confirming makes it their phone");
  assert.equal(newPhoneWarning(null), "New phone for someone else - confirming makes it their phone");
});

test("PL-002 (reopened): a new phone, a pending one or none closes only lines it made, or lines with no device id", () => {
  const mine = "phone-aaaa", other = "phone-bbbb";
  for (const kind of ["NEW_PHONE", "OWNER_PENDING"] as const) {
    assert.equal(outRefused({ kind }, other, mine), true, `${kind}: another phone's line refused`);
    assert.equal(outRefused({ kind }, mine, mine), false, `${kind}: its own line is fine`);
    assert.equal(outRefused({ kind }, null, mine), false, `${kind}: a tick-in (no device id) is fine`);
  }
  assert.equal(outRefused({ kind: "NO_DEVICE" }, other, null), true, "no device id: another phone's line refused");
  assert.equal(outRefused({ kind: "NO_DEVICE" }, null, null), false);
  assert.equal(outRefused({ kind: "OWNER" }, other, mine), false, "the owner's own phone signs them out wherever the line was made");
  assert.equal(outRefused({ kind: "FIRST" }, other, mine), false);
});

test("PL-009: a held sign-in that would end a line made on another phone", () => {
  assert.equal(elsewhereText("Smith St", "SUPERVISOR_QR"), "You're signed in at Smith St on another phone - ask your supervisor.");
  assert.equal(elsewhereText("Smith St", "POSTER"), "You're signed in at Smith St on another phone - ask your supervisor.");
  assert.equal(elsewhereText("Smith St", "POINT"), "You're signed in at Smith St on another phone - ask the office.");
  assert.ok(!/\$/.test(elsewhereText("Job $5,000", "POINT")), "no amount");
  assert.equal(elsewhereText("", "POINT"), "You're signed in at another place on another phone - ask the office.");
});
