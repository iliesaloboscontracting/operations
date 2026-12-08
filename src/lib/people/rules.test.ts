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
