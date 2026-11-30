import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allowedWeeks, claimable, CLAIM_DAYS, FLAG_TEXT, hit, hoursText, lineTimes, mayGetPass, myWeek, NO_PASS, passKeyFor, passSignIn, pickWeek, QUERY_TEXT,
  resourceIdOfPass, shareText, statusOf, STATUS_TEXT, ticketAllows, TICKET_LIFE_MS, to24h, tooManyPeopleOnPhone, type MyWeek, type TicketPeople,
} from "./rules";
import { makeHoursPass, makeTravelPass, readHoursPass, readTravelPass } from "../signin";
import { dayHours } from "../dayHours";
import { peopleOf, weekDates, type TimesheetLine, type TravelLine } from "../timesheets";
import { linkSafe } from "../dailyLog/rules";

import { nameWithoutAmounts } from "../dailyLog/money";

// My hours (Ilies, 30 Nov 2026: "approve the my hours plan with share").
process.env.AUTH_SECRET ??= "test-secret-test-secret-test-secret";
const src = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const DEV = "abc123def456";
const WEEK = "2026-11-23"; // a Monday
const NOW = Date.UTC(2026, 10, 25, 2);

test("the pass: made for one person and one phone, read back only with that phone, before it runs out", () => {
  const made = makeHoursPass("R:res1", DEV, NOW)!;
  assert.ok(made && made.expires === NOW + 120 * 86_400_000, "120 days");
  assert.deepEqual(readHoursPass(made.pass, DEV, NOW), { passKey: "R:res1", expires: made.expires });
  assert.equal(readHoursPass(made.pass, "otherdevice99", NOW), null, "another phone's device id: refused");
  assert.equal(readHoursPass(made.pass, DEV, made.expires + 1), null, "expired: refused");
  assert.equal(readHoursPass(made.pass, undefined, NOW), null, "no device id: refused");
  assert.equal(readHoursPass(undefined, DEV, NOW), null);
  // Forged: the payload changed to another person (MAC no longer matches), or a made-up MAC.
  const [p, m] = made.pass.split(".");
  const other = Buffer.from(Buffer.from(p, "base64url").toString("utf8").replace(Buffer.from("R:res1").toString("base64url"), Buffer.from("R:res2").toString("base64url"))).toString("base64url");
  assert.notEqual(other, p);
  assert.equal(readHoursPass(`${other}.${m}`, DEV, NOW), null, "another person's key with the old signature: refused");
  assert.equal(readHoursPass(`${p}.${"A".repeat(m.length)}`, DEV, NOW), null, "a made-up signature: refused");
  assert.equal(readHoursPass(`${p}x.${m}`, DEV, NOW), null);
  // The pass only ever says who it was made for.
  assert.equal(readHoursPass(makeHoursPass("R:res2", DEV, NOW)!.pass, DEV, NOW)?.passKey, "R:res2");
  // Bad inputs: no pass is made.
  assert.equal(makeHoursPass("R:res1", "short", NOW), null, "a device id that isn't one");
  assert.equal(makeHoursPass("R:res1", "bad|device|id", NOW), null);
  assert.equal(makeHoursPass("res1", DEV, NOW), null, "a key without R:");
  assert.equal(makeHoursPass("H:joe bloggs|advanced", DEV, NOW), null, "a hire (typed-name) key: never a pass");
  assert.equal(makeHoursPass(`R:${"x".repeat(65)}`, DEV, NOW), null, "too long");
  // A device id from crypto.randomUUID (MH-005) is a valid one.
  assert.ok(makeHoursPass("R:res1", "3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b", NOW));
});

test("the travel pass and the hours pass can't stand in for each other", () => {
  const travel = makeTravelPass("res1", DEV, NOW);
  assert.equal(readHoursPass(travel, DEV, NOW), null, "a travel pass is not an hours pass");
  const hours = makeHoursPass("R:res1", DEV, NOW)!.pass;
  assert.equal(readTravelPass(hours, DEV, NOW), null, "an hours pass is not a travel pass");
  assert.equal(readTravelPass(travel, DEV, NOW), "res1", "(the travel pass itself still works)");
});

test("who: a Labour-register person only - a typed-name hire worker has no pass key (Ilies, 30 Nov 2026)", () => {
  assert.equal(passKeyFor({ resourceId: "res1", name: "Sam" }), "R:res1");
  assert.equal(resourceIdOfPass("R:res1"), "res1");
  assert.equal(passKeyFor({ hire: { name: "Joe Bloggs", company: "Advanced Labour Hire" } }), null, "labour hire: no pass key");
  assert.equal(resourceIdOfPass("H:joe bloggs|advanced"), null);
  assert.equal(passKeyFor(null), null);
  assert.equal(passKeyFor({ resourceId: "bad id with spaces" }), null);
});

// The sign-in reply's decision (lib/myHours/store.ts passForSignIn only adds the phone's people from the database).
const decide = (o: Partial<Parameters<typeof mayGetPass>[0]> = {}) =>
  mayGetPass({ method: "SUPERVISOR_QR", resourceId: "res1", deviceIdOk: true, allocated: true, phonePeople: [], ...o });

test("supervisor QR only (Ilies, 30 Nov 2026): the sign-in reply gives a pass for a supervisor-QR sign-in, never a point, a poster or labour hire", () => {
  assert.equal(decide(), true, "supervisor QR: a pass");
  assert.equal(readHoursPass(makeHoursPass(passKeyFor({ resourceId: "res1" })!, DEV, NOW)!.pass, DEV, NOW)?.passKey, "R:res1", "...made for that person");
  assert.equal(decide({ method: "POINT" }), false, "an office / yard / truck point: no pass");
  assert.equal(decide({ method: "POSTER" }), false, "a site poster: no pass");
  assert.equal(decide({ deviceIdOk: false }), false, "no / a bad device id: no pass");
  assert.equal(decide({ resourceId: null }), false, "a typed-name hire worker on the supervisor's QR: no pass");
  const store = src("./store.ts");
  assert.ok(/mayGetPass\(\{ \.\.\.base, phonePeople: await phonePeople\(deviceId!\) \}\)/.test(store), "passForSignIn decides with mayGetPass and the phone's people");
});

test("MH-002 (a): only a sign-in on a job the person is allocated to - no pass, no claim, not counted for reads", () => {
  assert.equal(decide({ allocated: false }), false, "a supervisor-QR sign-in on a job they aren't on the board for: no pass");
  const now = new Date(NOW);
  const ok = { status: "CONFIRMED", removedAt: null, signInMethod: "SUPERVISOR_QR", deviceId: DEV, allocated: true, signInAt: new Date(NOW - 3_600_000) };
  assert.equal(claimable(ok, DEV, now), true);
  assert.equal(claimable({ ...ok, allocated: false }, DEV, now), false, "...and nothing to claim from it");
  assert.equal(passSignIn({ ...ok, allocated: false }, DEV), false, "...nor does it keep a pass working");
  assert.ok(/allocated: true/.test(src("./store.ts")), "the database look-up asks for allocated sign-ins only");
});

test("MH-002 (b): a phone that signed in more than 2 different people in 30 days gets no pass - the first two keep theirs", () => {
  // Sam, then Alex, then Kim on one phone (person keys as lib/dayHours.ts personKeyFor - the register id).
  assert.equal(tooManyPeopleOnPhone([], "sam"), false, "the first person: a pass");
  assert.equal(tooManyPeopleOnPhone(["sam", "sam"], "sam"), false, "the same person again: still one");
  assert.equal(tooManyPeopleOnPhone(["sam"], "alex"), false, "the second person: a pass");
  assert.equal(tooManyPeopleOnPhone(["sam", "alex"], "kim"), true, "the third person: no pass");
  assert.equal(decide({ resourceId: "kim", phonePeople: ["sam", "alex", "kim"] }), false, "the sign-in reply refuses the third");
  assert.equal(decide({ resourceId: "alex", phonePeople: ["sam", "alex"] }), true);
  assert.equal(tooManyPeopleOnPhone(["sam", "alex", "kim"], "sam"), true, "a new claim on that phone is refused too, for 30 days");
  assert.equal(tooManyPeopleOnPhone(["sam", "hire:joe|advanced"], "kim"), true, "labour hire signed in on the phone count as people too");
  // The first two keep the passes they already have: the per-read check never looks at the phone's people.
  const store = src("./store.ts");
  const still = store.slice(store.indexOf("export async function passStillGood"));
  assert.ok(!/phonePeople|tooManyPeopleOnPhone/.test(still.slice(0, still.indexOf("\n}"))), "passStillGood doesn't apply the people-per-phone rule");
  assert.ok(/tooManyPeopleOnPhone\(await phonePeople\(deviceId, now\), resourceId\)/.test(store), "claimHoursPass applies it");
});

test("everyone on the register counts as Lobos staff: an ABN contractor and a salaried person get a pass and see their week", () => {
  // "Anyone within the system is considered Lobos staff, irrespective of how they're employed" (Ilies, 30 Nov 2026).
  // The pass and the claim only ever look at the register id - never engagement, pay basis or category.
  for (const id of ["abnPerson1", "salaryPerson1", "officeStaff1", "driver1"]) {
    assert.equal(decide({ resourceId: id }), true, id);
    assert.equal(readHoursPass(makeHoursPass(passKeyFor({ resourceId: id })!, DEV, NOW)!.pass, DEV, NOW)?.passKey, `R:${id}`, id);
  }
  // Their weeks come from the timesheet like anyone's: the ABN contractor loses the ordinary lunch, the salaried person none.
  const lines = staffLines([
    { id: "x1", who: "abnPerson1", name: "Abn Contractor", date: "2026-11-23", inAt: "06:30", outAt: "15:00", brk: 30 },
    { id: "x2", who: "salaryPerson1", name: "Sal Aried", date: "2026-11-23", inAt: "07:00", outAt: "15:30", brk: 30, salaried: true },
  ]);
  const people = peopleOf(WEEK, lines);
  const abn = myWeek({ name: "Abn Contractor", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: people.find((p) => p.resourceId === "abnPerson1"), locked: false, review: null });
  const sal = myWeek({ name: "Sal Aried", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: people.find((p) => p.resourceId === "salaryPerson1"), locked: false, review: null });
  assert.deepEqual([abn.days[0].lines[0].hours, abn.days[0].lines[0].lunchMinutes, abn.total], [8, 30, 8]);
  assert.deepEqual([sal.days[0].lines[0].hours, sal.days[0].lines[0].lunchMinutes, sal.total], [8.5, 0, 8.5]);
  // Nothing in My hours filters on how someone is employed (source).
  for (const f of ["./rules.ts", "./store.ts", "../../app/api/site/in/hours/route.ts"]) assert.ok(!/engagement|payRateBasis|category|isSalaried|SALARY/.test(src(f).replace(/\/\/.*$/gm, "")), `${f}: no engagement / pay basis / category filter`);
});

test("the claim: only a not removed supervisor-QR sign-in from this same phone in the last 14 days", () => {
  const now = new Date(NOW);
  const ok = { status: "CONFIRMED", removedAt: null, signInMethod: "SUPERVISOR_QR", deviceId: DEV, allocated: true, signInAt: new Date(NOW - 3_600_000) };
  assert.equal(claimable(ok, DEV, now), true, "supervisor QR");
  assert.equal(claimable({ ...ok, signInMethod: "POSTER" }, DEV, now), false, "a site poster sign-in, even confirmed: no");
  assert.equal(claimable({ ...ok, signInMethod: "POINT" }, DEV, now), false, "an office / yard / truck point: no");
  assert.equal(claimable({ ...ok, signInMethod: "POSTER", status: "TO_CONFIRM" }, DEV, now), false, "an unconfirmed poster sign-in: no");
  assert.equal(claimable({ ...ok, status: "REJECTED" }, DEV, now), false, "rejected: no");
  assert.equal(claimable({ ...ok, removedAt: new Date(NOW) }, DEV, now), false, "removed: no");
  assert.equal(claimable({ ...ok, signInMethod: "MANUAL" }, DEV, now), false, "ticked in by the supervisor: no");
  assert.equal(claimable({ ...ok, signInMethod: "OFFICE" }, DEV, now), false, "added by the office: no");
  assert.equal(claimable({ ...ok, deviceId: "anotherphone1" }, DEV, now), false, "another phone: no");
  assert.equal(claimable({ ...ok, deviceId: null }, DEV, now), false);
  assert.equal(claimable({ ...ok, signInAt: new Date(NOW - (CLAIM_DAYS + 1) * 86_400_000) }, DEV, now), false, "older than 14 days: no");
});

test("the window: this week and the 4 before it - nothing older, nothing ahead, Mondays only", () => {
  assert.deepEqual(allowedWeeks(WEEK), ["2026-11-23", "2026-11-16", "2026-11-09", "2026-11-02", "2026-10-26"]);
  assert.equal(pickWeek(undefined, WEEK), WEEK);
  assert.equal(pickWeek("", WEEK), WEEK);
  assert.equal(pickWeek("2026-10-26", WEEK), "2026-10-26", "4 weeks back");
  assert.equal(pickWeek("2026-10-19", WEEK), null, "5 weeks back: refused");
  assert.equal(pickWeek("2026-11-30", WEEK), null, "next week: refused");
  assert.equal(pickWeek("2026-11-24", WEEK), null, "not a Monday: refused");
  assert.equal(pickWeek(["2026-11-23"], WEEK), null);
  const w = myWeek({ name: "Sam", weekStart: "2026-10-26", dates: weekDates("2026-10-26"), currentWeekStart: WEEK, person: undefined, locked: false, review: null });
  assert.equal(w.prevWeek, null, "no arrow past the oldest week");
  assert.equal(w.nextWeek, "2026-11-02");
  const cur = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: undefined, locked: false, review: null });
  assert.equal(cur.nextWeek, null, "no arrow into next week");
  assert.equal(cur.prevWeek, "2026-11-16");
});

test("the status line", () => {
  assert.deepEqual(statusOf(false, null), { status: "OPEN", statusText: "Open – the office can still change it", queryText: null });
  assert.deepEqual(statusOf(true, null), { status: "APPROVED", statusText: "Approved by the office", queryText: null });
  assert.deepEqual(statusOf(true, "APPROVED"), { status: "APPROVED", statusText: STATUS_TEXT.APPROVED, queryText: null });
  assert.deepEqual(statusOf(true, "QUERY"), { status: "APPROVED", statusText: STATUS_TEXT.APPROVED, queryText: "Accounts have a question about this week – see the office" });
  assert.equal(QUERY_TEXT, statusOf(false, "QUERY").queryText);
});

// Staff lines worked out exactly the way lib/timesheets.ts timesheetLines does (dayHours over the week, salaried = noBreak).
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+11:00`);
type Raw = { id: string; who: string; name: string; date: string; inAt: string; outAt: string | null; brk: number; salaried?: boolean; site?: string; status?: string; edited?: boolean; onSite?: boolean };
function staffLines(raw: Raw[]): TimesheetLine[] {
  const day = dayHours(raw.map((r) => ({ id: r.id, personKey: r.who, date: r.date, start: at(r.date, r.inAt), end: r.outAt ? at(r.date, r.outAt) : null, breakMinutes: r.brk, noBreak: !!r.salaried })), "2026-10-26", "2026-11-02");
  return raw.map((r) => {
    const h = day.get(r.id)!;
    return {
      attendanceId: r.id, date: r.date, resourceId: r.who, name: r.name, role: "Labourer", site: r.site ?? "Example St job", point: false, onSite: !!r.onSite,
      in: new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" }).format(at(r.date, r.inAt)),
      out: r.outAt ? new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "numeric", minute: "2-digit" }).format(at(r.date, r.outAt)) : null,
      breakMinutes: h.breakMinutes, hours: h.hours, status: r.status ?? "CONFIRMED", allocated: true, overlap: h.overlap || undefined,
      changedByOffice: r.edited ? "sign-out 3:00 pm -> 3:30 pm (forgot)" : null,
    };
  });
}
const RAW: Raw[] = [
  { id: "a1", who: "r1", name: "Sam Example", date: "2026-11-23", inAt: "06:30", outAt: "15:00", brk: 30 },
  { id: "a2", who: "r1", name: "Sam Example", date: "2026-11-24", inAt: "06:30", outAt: "15:07", brk: 30, edited: true },
  { id: "a3", who: "r1", name: "Sam Example", date: "2026-11-25", inAt: "06:00", outAt: null, brk: 30 },
  { id: "a4", who: "r1", name: "Sam Example", date: "2026-11-26", inAt: "07:00", outAt: "10:30", brk: 30, site: "Yard" },
  { id: "a5", who: "r1", name: "Sam Example", date: "2026-11-26", inAt: "11:00", outAt: "15:30", brk: 30 },
  { id: "b1", who: "r2", name: "Alex Salary", date: "2026-11-23", inAt: "07:00", outAt: "15:30", brk: 30, salaried: true },
  { id: "c1", who: "r3", name: "Other Person", date: "2026-11-23", inAt: "06:00", outAt: "14:00", brk: 30, site: "Somewhere Else" },
];
const travel: TravelLine[] = [
  { legId: "t1", direction: "OUT", date: "2026-11-27", resourceId: "r1", name: "Sam Example", role: "Labourer", jobId: "j1", site: "Regional job", start: "5:00 am", end: "7:00 am", startAt: "", endAt: "", hours: 2, flag: null, changedByOffice: null },
];

test("staff: the reply is exactly the Timesheets page's row - every line, lunch, hours, total and travel", () => {
  const lines = staffLines(RAW);
  const people = peopleOf(WEEK, lines, travel);
  const sam = people.find((p) => p.resourceId === "r1")!;
  const w = myWeek({ name: "Sam Example", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: sam, locked: false, review: null });
  assert.equal(w.total, sam.total, "week total = the timesheet's");
  assert.equal(w.travelTotal, sam.travelTotal, "travel total = the timesheet's");
  assert.equal(w.days.length, 7);
  for (const d of w.days) {
    const want = sam.days[d.date] ?? [];
    assert.equal(d.lines.length, want.length, d.date);
    d.lines.forEach((l, i) => {
      assert.equal(l.hours, want[i].hours, `${d.date} hours`);
      assert.equal(l.lunchMinutes, want[i].breakMinutes, `${d.date} lunch`);
      assert.equal(l.place, want[i].site);
    });
  }
  assert.equal(w.days.reduce((n, d) => n + d.lines.reduce((m, l) => m + (l.hours ?? 0), 0), 0), w.total, "the lines add up to the total");
  assert.deepEqual(w.days[0].lines[0], { kind: "SITE", place: "Example St job", in: "6:30", out: "15:00", lunchMinutes: 30, hours: 8, flags: [] });
  assert.deepEqual(w.days[1].lines[0].flags, ["CHANGED_BY_OFFICE"]);
  assert.equal(w.days[4].travel[0].hours, 2);
  assert.equal(w.days[5].lines.length, 0, "Saturday: nothing");
  // Only this person: nobody else's line, name or place.
  const text = JSON.stringify(w);
  assert.ok(!text.includes("Other Person") && !text.includes("Somewhere Else") && !text.includes("Alex Salary"));
  // Nothing beyond what's needed: no ids, roles, statuses or office notes.
  assert.ok(!/attendanceId|resourceId|legId|jobId|role|Labourer|forgot|payRate|rate|allocated/.test(text), text.slice(0, 200));
});

test("a salaried person shows no lunch; a day of 4 hours or less has none either", () => {
  const people = peopleOf(WEEK, staffLines(RAW));
  const alex = people.find((p) => p.resourceId === "r2")!;
  const w = myWeek({ name: "Alex", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: alex, locked: false, review: null });
  assert.equal(w.days[0].lines[0].lunchMinutes, 0);
  assert.equal(w.days[0].lines[0].hours, 8.5, "07:00-15:30 with nothing off");
  assert.ok(!JSON.stringify(w).toLowerCase().includes("salary"), "never labelled salary");
  assert.match(shareText(w), /0 min lunch {2}8\.5 h/);
  const sam = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: people.find((p) => p.resourceId === "r1"), locked: false, review: null });
  // Thursday: Yard 3.5 h + site 4.5 h = one day over 4 h, one 30-minute lunch off the longer line only.
  assert.deepEqual(sam.days[3].lines.map((l) => l.lunchMinutes).sort(), [0, 30]);
});

test("a missing sign-out is flagged; someone still on site isn't called missing", () => {
  const lines = staffLines(RAW);
  const w = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, lines).find((p) => p.resourceId === "r1"), locked: false, review: null });
  const wed = w.days[2].lines[0];
  assert.equal(wed.out, null);
  assert.equal(wed.hours, null);
  assert.deepEqual(wed.flags, ["NO_SIGN_OUT"]);
  assert.equal(FLAG_TEXT.NO_SIGN_OUT, "No sign-out – tell your supervisor");
  const still = staffLines([{ ...RAW[2], onSite: true }]);
  const w2 = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, still)[0], locked: false, review: null });
  assert.deepEqual(w2.days[2].lines[0].flags, ["STILL_ON"]);
  assert.equal(lineTimes(w2.days[2].lines[0]), "6:00–still on", "still signed in reads 'still on', not 'no sign-out'");
  assert.equal(lineTimes(wed), "6:00–no sign-out");
  const toConfirm = staffLines([{ ...RAW[0], status: "TO_CONFIRM" }]);
  const w3 = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, toConfirm)[0], locked: false, review: null });
  assert.deepEqual(w3.days[0].lines[0].flags, ["TO_CONFIRM"]);
});

test("a locked week shows the approved snapshot's lines (whatever was passed in), and the status says so", () => {
  const approved = staffLines([RAW[0]]);
  const w = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, approved)[0], locked: true, review: "QUERY" });
  assert.equal(w.total, 8);
  assert.equal(w.statusText, "Approved by the office");
  assert.equal(w.queryText, QUERY_TEXT);
});

test("Share my week: plain text from the reply - day lines, lunch, hours, total, travel, status", () => {
  const people = peopleOf(WEEK, staffLines(RAW.filter((r) => r.who === "r1")), travel);
  const w = myWeek({ name: "Sam Example", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: people[0], locked: true, review: null });
  const text = shareText(w);
  const lines = text.split("\n");
  assert.equal(lines[0], "Sam Example – week of Mon 23 Nov 2026");
  assert.equal(lines[1], "Mon 23 Nov  Example St job  6:30–15:00  30 min lunch  8.0 h");
  assert.ok(lines.includes("Tue 24 Nov  Example St job  6:30–15:07  30 min lunch  8.0 h (changed by the office)"), text);
  assert.ok(lines.includes("Wed 25 Nov  Example St job  6:00–no sign-out  no hours yet (no sign-out – tell your supervisor)"), text);
  assert.ok(lines.includes("Fri 27 Nov  Travel to Regional job  5:00–7:00  2.0 h"), text);
  assert.ok(lines.includes("Sat 28 Nov  –") && lines.includes("Sun 29 Nov  –"), "empty days show –");
  assert.equal(lines.at(-2), `Total ${hoursText(w.total)} (travel 2.0 h)`);
  assert.equal(lines.at(-1), "Status: Approved by the office");
  assert.equal(hoursText(40), "40.0 h");
  assert.equal(hoursText(7.75), "7.75 h");
  const q = shareText({ ...w, queryText: QUERY_TEXT });
  assert.equal(q.split("\n").at(-1), QUERY_TEXT);
});

test("no money anywhere: an amount in a place name is taken out; the reply and the share text pass linkSafe", () => {
  const lines = staffLines([{ ...RAW[0], site: "$5 Bins RC stage 2" }]);
  const w: MyWeek = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, lines)[0], locked: false, review: null, clean: (s) => nameWithoutAmounts(s) || "Site" });
  assert.equal(w.days[0].lines[0].place, "Bins RC stage 2");
  assert.ok(linkSafe(w) && linkSafe(shareText(w)));
  assert.ok(!/\$/.test(JSON.stringify(w)));
});

test("times: the timesheet's 12-hour times as 24-hour H:MM", () => {
  assert.equal(to24h("6:30 am"), "6:30");
  assert.equal(to24h("3:00 pm"), "15:00");
  assert.equal(to24h("12:15 am"), "0:15");
  assert.equal(to24h("12:05 pm"), "12:05");
  assert.equal(to24h("6:30 am"), "6:30");
  assert.equal(to24h(null), null);
  assert.equal(to24h("odd"), "odd");
});

test("the rate limit (MH-004): 20 reads a minute per pass - the 21st is refused - and 120 a minute per address", () => {
  const m = new Map<string, { n: number; at: number }>();
  for (let i = 0; i < 20; i++) assert.equal(hit(m, "pass:p", 20, 60_000, NOW), true);
  assert.equal(hit(m, "pass:p", 20, 60_000, NOW + 1), false, "the 21st read in the minute");
  assert.equal(hit(m, "pass:q", 20, 60_000, NOW + 1), true, "another pass isn't held up");
  assert.equal(hit(m, "pass:p", 20, 60_000, NOW + 60_000), true, "a minute later");
  for (let i = 0; i < 120; i++) assert.equal(hit(m, "week-ip:1.2.3.4", 120, 60_000, NOW), true);
  assert.equal(hit(m, "week-ip:1.2.3.4", 120, 60_000, NOW), false, "the 121st from one address");
  const route = src("../../app/api/site/in/hours/route.ts");
  assert.ok(/WEEK_PER_PASS = 20;/.test(route) && /WEEK_PER_ADDRESS = 120;/.test(route) && /`week-ip:\$\{clientIp\(req\.headers\)\}`/.test(route), "the route uses 20 per pass and 120 per address on WEEK");
});

test("MH-009: the per-pass read limit is keyed on who the pass is for + the phone, not the raw string", () => {
  // unsign reads only the first two "."-parts, so "<pass>.x" is the same pass - it must count against the same 20.
  const p = makeHoursPass("R:res1", DEV, NOW)!.pass;
  assert.deepEqual(readHoursPass(`${p}.x`, DEV, NOW), readHoursPass(p, DEV, NOW), "'<pass>.x' reads as the same pass");
  const route = src("../../app/api/site/in/hours/route.ts");
  assert.ok(/hit\(hits, `pass:\$\{pass\.passKey\}\|\$\{deviceId\}`, WEEK_PER_PASS\)/.test(route), "the limit's key is passKey + device id");
  assert.ok(!/`pass:\$\{body\.pass\}`/.test(route), "never the raw pass string");
  // A renewed pass (a new string, same person and phone) shares the count too.
  const m = new Map<string, { n: number; at: number }>();
  const key = (pass: string) => { const r = readHoursPass(pass, DEV, NOW)!; return `pass:${r.passKey}|${DEV}`; };
  for (let i = 0; i < 20; i++) assert.equal(hit(m, key(i % 2 ? `${p}.x` : p), 20, 60_000, NOW), true);
  assert.equal(hit(m, key(makeHoursPass("R:res1", DEV, NOW - 1000)!.pass), 20, 60_000, NOW), false, "the 21st - with '.x' or a renewed pass - is refused");
});

test("MH-010: one scan's ticket gives hours passes to at most 2 different people; the map stays bounded", () => {
  const s: TicketPeople = new Map();
  assert.equal(ticketAllows(s, "t1", "sam", NOW), true, "first person on the ticket");
  assert.equal(ticketAllows(s, "t1", "alex", NOW + 1000), true, "second person");
  assert.equal(ticketAllows(s, "t1", "kim", NOW + 2000), false, "the third different person on one ticket: no pass");
  assert.equal(ticketAllows(s, "t1", "sam", NOW + 3000), true, "the same person again is fine");
  assert.equal(ticketAllows(s, "t2", "kim", NOW + 3000), true, "another ticket counts on its own");
  assert.equal(TICKET_LIFE_MS, 15 * 60_000);
  ticketAllows(s, "t3", "lee", NOW + TICKET_LIFE_MS + 5000); // t1 / t2 are past the ticket's 15 minutes
  assert.deepEqual([...s.keys()], ["t3"], "expired tickets are pruned");
  const store = src("./store.ts");
  assert.ok(/ticketAllows\(ticketPeople, ticketHash\(ticket\), signIn\.resourceId!\)/.test(store) && /createHash\("sha256"\)\.update\(ticket\)/.test(store), "passForSignIn counts per sha256 of the ticket");
  assert.ok(!/clientIp|x-forwarded-for|cf-connecting-ip/.test(store), "never per address (site wifi / carrier NAT)");
});

test("new device ids (MH-005): crypto.randomUUID when there is one, the old mix otherwise; old ids still valid", () => {
  const device = src("../signinDevice.ts");
  assert.ok(/crypto\.randomUUID\(\)/.test(device) && /if \(!id\) id = store\(DEVICE_KEY, newDeviceId\(\)\)/.test(device), "a stored id is kept; only a missing one is made");
  assert.ok(readHoursPass(makeHoursPass("R:res1", "mi4x2k9ab12cd34e", NOW)!.pass, "mi4x2k9ab12cd34e", NOW), "an old-style id still works");
});

test("read only, pass in the body, the plain refusal words, no money on the reply (source)", () => {
  const route = src("../../app/api/site/in/hours/route.ts");
  const store = src("./store.ts");
  // No database write (a hash's .update() and a Map's .delete() aren't writes).
  for (const s of [route, store]) assert.ok(!/\b(?:prisma|tx)\s*\.\s*\w+\s*\.\s*(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\$executeRaw|\$transaction/.test(s), "no database write anywhere");
  assert.ok(/export const POST/.test(route) && !/export const (GET|PUT|PATCH|DELETE)/.test(route), "POST only - the pass never sits in an address");
  assert.ok(/linkSafe\(x\)/.test(route), "linkSafe on every reply");
  assert.equal(NO_PASS, "Sign in on your supervisor's QR to see your hours here.");
  assert.ok(/timesheetWeek\(weekStart\)/.test(store) && !/labourHire/.test(store), "the hours come from the Timesheets page's own loader; no labour hire path");
  const sign = src("../../app/api/site/in/sign/route.ts");
  assert.ok(/await passForSignIn\(signedIn, deviceId, ticket\.method, body\.ticket\)/.test(sign), "the sign-in reply asks with the saved sign-in (its allocation), the scan's method (supervisor QR only) and the ticket (MH-010)");
  assert.ok(/signInMethod: PASS_METHOD/.test(store) && !/"(POSTER|POINT)"/.test(store), "the claim and the per-read check count supervisor-QR sign-ins only");
  const page = src("../../app/site/in/[code]/page.tsx");
  assert.ok(/forgetMe\(\)/.test(page), "Not you? forgets the hours pass with the rest");
  const device = src("../signinDevice.ts");
  assert.ok(/store\(HOURS_KEY, null\)/.test(device) && /store\(PASS_KEY, null\)/.test(device) && /store\(ME_KEY, null\)/.test(device));
});
