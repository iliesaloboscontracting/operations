import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import {
  CHANGED, EVENT_KINDS, KIND_LABEL, checkEdit, checkEvent, checkReason, dayWindow, diffFields, hasMoney, mayEditEvents, MONEY_REFUSED,
  sameStamp, sortEvents, timeWords, type EventFields,
} from "./rules";

const TODAY = "2026-12-01";
const base = { date: "2026-12-03", kind: "SITE_VISIT", title: "Site visit with the builder" };

test("a plain event is accepted and tidied", () => {
  const r = checkEvent({ ...base, startTime: " 7am ", endTime: "9:30am", address: "  12  Smith St\tParramatta ", note: "Bring the\r\nPPE " }, TODAY);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(r.value, { date: "2026-12-03", kind: "SITE_VISIT", title: "Site visit with the builder", startTime: "7am", endTime: "9:30am", projectId: null, address: "12 Smith St Parramatta", note: "Bring the\nPPE" });
});

test("every kind has a label; an unknown kind is refused", () => {
  for (const k of EVENT_KINDS) assert.ok(KIND_LABEL[k]);
  assert.equal(checkEvent({ ...base, kind: "PARTY" }, TODAY).ok, false);
  assert.equal(checkEvent({ ...base, kind: undefined }, TODAY).ok, false);
});

test("who may edit: Managers, Admins and the coordinator only", () => {
  for (const r of ["ADMIN", "MANAGER", "COORDINATOR"]) assert.equal(mayEditEvents(r), true, r);
  for (const r of ["VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD", "", null, undefined, "SUPERADMIN"]) assert.equal(mayEditEvents(r as string), false, String(r));
});

test("dates: a real day, inside a year back .. two years ahead", () => {
  const w = dayWindow(TODAY);
  assert.equal(w.from, "2025-11-30");
  assert.equal(w.to, "2028-12-01");
  assert.equal(checkEvent({ ...base, date: w.from }, TODAY).ok, true);
  assert.equal(checkEvent({ ...base, date: w.to }, TODAY).ok, true);
  for (const d of ["2025-11-29", "2028-12-02", "2026-02-30", "2026-13-01", "1/12/2026", "", null, 20261201])
    assert.equal(checkEvent({ ...base, date: d }, TODAY).ok, false, String(d));
});

test("times: the board's words, clear ones only", () => {
  for (const t of ["7am", "3:30pm", "15:30", "0630", "12pm"]) assert.equal(checkEvent({ ...base, startTime: t }, TODAY).ok, true, t);
  for (const t of ["TBC", "3:30", "25:00", "morning", "7am-ish and later on", 7]) assert.equal(checkEvent({ ...base, startTime: t }, TODAY).ok, false, String(t));
  assert.equal(checkEvent({ ...base, startTime: "7am", endTime: "07:00" }, TODAY).ok, false, "same as the start");
  assert.equal(checkEvent({ ...base, endTime: "9am" }, TODAY).ok, false, "a finish with no start");
  assert.equal(checkEvent({ ...base, startTime: "10pm", endTime: "2am" }, TODAY).ok, true, "a night inspection runs past midnight");
});

test("lengths: title 2-120, address 200, note 1000", () => {
  assert.equal(checkEvent({ ...base, title: "x" }, TODAY).ok, false);
  assert.equal(checkEvent({ ...base, title: "   " }, TODAY).ok, false);
  assert.equal(checkEvent({ ...base, title: "a".repeat(120) }, TODAY).ok, true);
  assert.equal(checkEvent({ ...base, title: "a".repeat(121) }, TODAY).ok, false);
  assert.equal(checkEvent({ ...base, address: "a".repeat(201) }, TODAY).ok, false);
  assert.equal(checkEvent({ ...base, note: "a".repeat(1000) }, TODAY).ok, true);
  assert.equal(checkEvent({ ...base, note: "a".repeat(1001) }, TODAY).ok, false);
  assert.equal(checkEvent({ ...base, title: "Bad\u0007bell" }, TODAY).ok, false);
});

test("CE-001: hidden, control and direction characters are refused in every text box; emoji still work", () => {
  const bad = [
    "Site visit \u202Egnp.exe", // right-to-left override
    "Meet \u2066at\u2069 gate", // bidi isolates
    "Zero\u200Bwidth", "Word\u2060joiner", "Invisible\u2064plus", "Soft\u00ADhyphen",
    "C1\u0085control", "Bell\u0007", "Tag \u{E0041}char", "Private \uE000use", "Unassigned \u{50000}",
  ];
  for (const s of bad) {
    for (const k of ["title", "address", "note"]) {
      const r = checkEvent({ ...base, [k]: `${s} text` }, TODAY);
      assert.ok(!r.ok && /hidden or control/.test(r.error), `${k}: ${JSON.stringify(s)}`);
    }
    assert.equal(checkReason(`${s} rain`).ok, false, `reason: ${JSON.stringify(s)}`);
  }
  // Emoji with a joiner (U+200D) and the presentation selector (U+FE0F) are fine.
  const ok = checkEvent({ ...base, title: "Toolbox talk 👷\u200D♂️ ⚠️ safety", note: "Bring PPE ✔️\n\tand water" }, TODAY);
  assert.ok(ok.ok, JSON.stringify(ok));
});

test("no money in any box", () => {
  for (const s of ["Quote $5,000", "costs 500 dollars", "$ 20", "A$300 deposit", "paid 1.2k", "＄40"]) assert.equal(hasMoney(s), true, s);
  for (const s of ["Meet at gate 3", "Level 5 handover", "26_408 Prestons", "7am induction for 12 people"]) assert.equal(hasMoney(s), false, s);
  for (const k of ["title", "address", "note"]) {
    const r = checkEvent({ ...base, [k]: "Price is $1200 for this one" }, TODAY);
    assert.ok(!r.ok && r.error === MONEY_REFUSED, k);
  }
  const reason = checkReason("Client wanted $500 off");
  assert.ok(!reason.ok && reason.error === MONEY_REFUSED);
});

test("project id: optional, a plain id only", () => {
  assert.equal(checkEvent({ ...base, projectId: "" }, TODAY).ok, true);
  const r = checkEvent({ ...base, projectId: "clx123abc" }, TODAY);
  assert.ok(r.ok && r.value.projectId === "clx123abc");
  for (const id of ["../x", "a b", 5, "x".repeat(41)]) assert.equal(checkEvent({ ...base, projectId: id }, TODAY).ok, false, String(id));
});

const current: EventFields = { date: "2026-12-03", startTime: "7am", endTime: null, kind: "MEETING", title: "Weekly meeting", projectId: null, address: null, note: null };

test("an edit lays the sent fields over the current ones; diff lists only what changed", () => {
  const r = checkEdit(current, { title: "Weekly meeting moved", endTime: "8am", somethingElse: "ignored" }, TODAY);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(diffFields(current, r.value), { before: { title: "Weekly meeting", endTime: null }, after: { title: "Weekly meeting moved", endTime: "8am" } });
  assert.equal(diffFields(current, { ...current }), null);
  assert.equal(checkEdit(current, { title: "$90 lunch" }, TODAY).ok, false);
});

test("an old event (outside the window) can still have its words changed, not moved to another old day", () => {
  const old = { ...current, date: "2024-01-10" };
  const r = checkEdit(old, { note: "Minutes filed" }, TODAY);
  assert.ok(r.ok && r.value.date === "2024-01-10" && r.value.note === "Minutes filed");
  assert.equal(checkEdit(old, { date: "2024-01-11" }, TODAY).ok, false);
});

test("cancel reason: needed, 2-300 characters", () => {
  assert.equal(checkReason("").ok, false);
  assert.equal(checkReason("x").ok, false);
  assert.equal(checkReason("Rained out").ok, true);
  assert.equal(checkReason("a".repeat(301)).ok, false);
});

test("the conditional write's stamp must match exactly", () => {
  const d = new Date("2026-12-01T01:02:03.456Z");
  assert.equal(sameStamp("2026-12-01T01:02:03.456Z", d), true);
  assert.equal(sameStamp("2026-12-01T01:02:03.457Z", d), false);
  assert.equal(sameStamp(undefined, d), false);
  assert.ok(CHANGED.includes("just changed"));
});

test("sorting: by day, then start time, untimed last; time words", () => {
  const list = sortEvents([
    { date: "2026-12-03", startTime: null, title: "B" },
    { date: "2026-12-03", startTime: "3pm", title: "C" },
    { date: "2026-12-02", startTime: null, title: "Z" },
    { date: "2026-12-03", startTime: "7am", title: "A" },
  ]);
  assert.deepEqual(list.map((e) => e.title), ["Z", "A", "C", "B"]);
  assert.equal(timeWords({ startTime: "7am", endTime: "9am" }), "7am – 9am");
  assert.equal(timeWords({ startTime: "7am", endTime: null }), "7am");
  assert.equal(timeWords({ startTime: null, endTime: null }), "");
});

// Append-only: nothing in the code updates or deletes a CalendarEventChange row, and no code deletes a CalendarEvent.
test("append-only: no update / delete path on the history, no delete of an event", () => {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const f = path.join(d, e);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(ts|tsx)$/.test(e) && !e.endsWith(".test.ts")) files.push(f);
    }
  };
  walk(path.join(process.cwd(), "src"));
  for (const f of files) {
    const s = readFileSync(f, "utf8");
    assert.ok(!/calendarEventChange\.(update|updateMany|upsert|delete|deleteMany)\b/.test(s), `${f} changes event history`);
    assert.ok(!/calendarEvent\.(delete|deleteMany)\b/.test(s), `${f} deletes an event`);
  }
});
