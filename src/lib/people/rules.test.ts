import { test } from "node:test";
import assert from "node:assert/strict";
import { detailsOnly, parseRejectReason, parseSend, sydneyDay } from "./rules";
import { isAgentLogin } from "./agent";

test("the person page edits only the address, emergency contact and dates - never pay, ABN or Xero", () => {
  assert.deepEqual(detailsOnly({ address: "1 A St", abn: "12345678901", employmentType: "CASUAL", xeroSetUp: true, emergencyPhone: "0400", startDate: "2026-01-01" }),
    { address: "1 A St", emergencyPhone: "0400", startDate: "2026-01-01" });
});

test("a phone send names one of their tickets or a kind - not both, not neither", () => {
  assert.ok("error" in parseSend({}));
  assert.ok("error" in parseSend({ ticketId: "cabcdefghij123", kind: "WHITE_CARD" }));
  assert.ok("error" in parseSend({ kind: "NOT_A_KIND" }));
  assert.ok("error" in parseSend({ ticketId: "../../etc" }));
  assert.deepEqual(parseSend({ kind: "WHITE_CARD" }), { ticketId: null, kind: "WHITE_CARD", note: null });
  assert.deepEqual(parseSend({ ticketId: "cabcdefghij123", note: "  renewed  " }), { ticketId: "cabcdefghij123", kind: null, note: "renewed" });
});

test("a phone note: short, no amounts, no hidden characters, no bank details", () => {
  assert.ok("error" in parseSend({ kind: "CPR", note: "x".repeat(201) }));
  assert.ok("error" in parseSend({ kind: "CPR", note: "cost me $120" }));
  assert.ok("error" in parseSend({ kind: "CPR", note: "ok‮evil" }));
  assert.ok("error" in parseSend({ kind: "CPR", note: "BSB 062-000 account 12345678" }));
});

test("Not right needs a reason the worker can read", () => {
  assert.ok("error" in parseRejectReason(""));
  assert.ok("error" in parseRejectReason("no"));
  assert.ok("error" in parseRejectReason("$50 fee"));
  assert.deepEqual(parseRejectReason(" blurry - send it again "), { reason: "blurry - send it again" });
});

test("the Building Agent login is known by its email, any case", () => {
  assert.equal(isAgentLogin("IliesA+Agent@loboscontracting.com.au"), true);
  assert.equal(isAgentLogin("iliesa@loboscontracting.com.au"), false);
  assert.equal(isAgentLogin(null), false);
});

test("the daily send cap counts Sydney days", () => {
  assert.equal(sydneyDay(new Date("2026-12-08T13:30:00Z")), "2026-12-09"); // 00:30 Sydney (AEDT)
  assert.equal(sydneyDay(new Date("2026-12-08T12:30:00Z")), "2026-12-08");
});

import { isCrew } from "./rules";
import { looksLikeWebp } from "../compliance/files";

test("PP2-002 crew only: never the Office group or anyone with an Admin / Director login (link, email or name)", () => {
  const p = (x: Partial<{ id: string; category: string | null; name: string; email: string | null }>) => ({ id: "r1", category: "Labourer", name: "Sam Crew", email: "sam@x.com", ...x });
  const login = (x: Partial<{ role: string; email: string; name: string; personnelId: string | null }>) => ({ role: "ADMIN", email: "boss@x.com", name: "Boss Person", personnelId: null, ...x });
  assert.equal(isCrew(p({}), []), true);
  assert.equal(isCrew(p({ category: "Office" }), []), false);
  assert.equal(isCrew(p({}), [login({ personnelId: "r1" })]), false);
  assert.equal(isCrew(p({}), [login({ email: " SAM@x.com " })]), false);
  assert.equal(isCrew(p({}), [login({ role: "DIRECTOR", name: "sam  crew" })]), false);
  assert.equal(isCrew(p({}), [login({ role: "MANAGER", name: "Sam Crew" })]), true, "a Manager's own register record stays crew");
  assert.equal(isCrew(p({ email: null }), [login({ email: "" })]), true, "no email on either side is not a match");
  // PP2-011: any login but a Manager's, switched off or not (the store reads every login, active or not).
  for (const role of ["COORDINATOR", "ACCOUNTS", "TIMESHEETS", "YARD"]) assert.equal(isCrew(p({}), [login({ role, name: "Sam Crew" })]), false, role);
});

test("PP2-004: a WebP needs RIFF and WEBP, not just RIFF", () => {
  assert.equal(looksLikeWebp(Buffer.from("RIFF\x00\x00\x00\x00WEBPVP8 ", "latin1")), true);
  assert.equal(looksLikeWebp(Buffer.from("RIFF\x00\x00\x00\x00<html><script>", "latin1")), false);
  assert.equal(looksLikeWebp(Buffer.from("RIFF", "latin1")), false);
});
