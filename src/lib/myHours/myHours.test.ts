import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  allowedWeeks, claimable, CLAIM_DAYS, FLAG_TEXT, hireOfPass, hit, hoursText, lineTimes, myWeek, NO_PASS, passKeyFor, personKeyOfPass, pickWeek, QUERY_TEXT,
  shareText, statusOf, STATUS_TEXT, to24h, type MyWeek,
} from "./rules";
import { makeHoursPass, makeTravelPass, readHoursPass, readTravelPass } from "../signin";
import { dayHours, personKeyFor } from "../dayHours";
import { peopleOf, weekDates, type TimesheetLine, type TravelLine } from "../timesheets";
import { hireWeek, type HireLine } from "../labourHire/week";
import { aliasMap, resolveCompany, workerKey } from "../labourHire/rules";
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
  assert.equal(makeHoursPass("res1", DEV, NOW), null, "a key without R: / H:");
  assert.equal(makeHoursPass(`H:${"x".repeat(200)}|co`, DEV, NOW), null, "too long");
});

test("the travel pass and the hours pass can't stand in for each other", () => {
  const travel = makeTravelPass("res1", DEV, NOW);
  assert.equal(readHoursPass(travel, DEV, NOW), null, "a travel pass is not an hours pass");
  const hours = makeHoursPass("R:res1", DEV, NOW)!.pass;
  assert.equal(readTravelPass(hours, DEV, NOW), null, "an hours pass is not a travel pass");
  assert.equal(readTravelPass(travel, DEV, NOW), "res1", "(the travel pass itself still works)");
});

test("a hire worker's pass: tidied name + company, a '|' in the name can't shift the fields", () => {
  const key = passKeyFor({ hire: { name: "  Sam   O'Brien ", company: "Advanced Labour Hire" } })!;
  assert.equal(key, "H:sam o'brien|advanced labour hire");
  assert.equal(personKeyOfPass(key), personKeyFor(null, "Sam O'Brien", "Advanced Labour Hire"), "the same key payroll and the day-hours rule use");
  assert.equal(personKeyOfPass("R:res1"), personKeyFor("res1", "Sam", null));
  assert.deepEqual(hireOfPass(key), { name: "sam o'brien", company: "advanced labour hire" });
  const odd = passKeyFor({ hire: { name: "Sam|Smith", company: "Co Co" } })!;
  const back = readHoursPass(makeHoursPass(odd, DEV, NOW)!.pass, DEV, NOW);
  assert.equal(back?.passKey, odd);
  assert.equal(passKeyFor({ resourceId: "res1", name: "Sam" }), "R:res1");
  assert.equal(passKeyFor({ hire: { name: "S", company: "Co" } }), null, "a name that short isn't a sign-in");
  assert.equal(passKeyFor(null), null);
  assert.equal(passKeyFor({ resourceId: "bad id with spaces" }), null);
});

test("the claim: only a CONFIRMED, not removed scan sign-in from this same phone in the last 14 days", () => {
  const now = new Date(NOW);
  const ok = { status: "CONFIRMED", removedAt: null, signInMethod: "SUPERVISOR_QR", deviceId: DEV, signInAt: new Date(NOW - 3_600_000) };
  assert.equal(claimable(ok, DEV, now), true, "supervisor QR");
  assert.equal(claimable({ ...ok, signInMethod: "POSTER" }, DEV, now), true, "a site poster sign-in once the supervisor confirmed it");
  assert.equal(claimable({ ...ok, signInMethod: "POINT" }, DEV, now), true, "an office / yard / truck point");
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
  const w = myWeek({ name: "Sam", weekStart: "2026-10-26", dates: weekDates("2026-10-26"), currentWeekStart: WEEK, person: undefined, hire: false, locked: false, review: null });
  assert.equal(w.prevWeek, null, "no arrow past the oldest week");
  assert.equal(w.nextWeek, "2026-11-02");
  const cur = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: undefined, hire: false, locked: false, review: null });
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
  const w = myWeek({ name: "Sam Example", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: sam, hire: false, locked: false, review: null });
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
  const w = myWeek({ name: "Alex", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: alex, hire: false, locked: false, review: null });
  assert.equal(w.days[0].lines[0].lunchMinutes, 0);
  assert.equal(w.days[0].lines[0].hours, 8.5, "07:00-15:30 with nothing off");
  assert.ok(!JSON.stringify(w).toLowerCase().includes("salary"), "never labelled salary");
  assert.match(shareText(w), /0 min lunch {2}8\.5 h/);
  const sam = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: people.find((p) => p.resourceId === "r1"), hire: false, locked: false, review: null });
  // Thursday: Yard 3.5 h + site 4.5 h = one day over 4 h, one 30-minute lunch off the longer line only.
  assert.deepEqual(sam.days[3].lines.map((l) => l.lunchMinutes).sort(), [0, 30]);
});

test("a missing sign-out is flagged; someone still on site isn't called missing", () => {
  const lines = staffLines(RAW);
  const w = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, lines).find((p) => p.resourceId === "r1"), hire: false, locked: false, review: null });
  const wed = w.days[2].lines[0];
  assert.equal(wed.out, null);
  assert.equal(wed.hours, null);
  assert.deepEqual(wed.flags, ["NO_SIGN_OUT"]);
  assert.equal(FLAG_TEXT.NO_SIGN_OUT, "No sign-out – tell your supervisor");
  const still = staffLines([{ ...RAW[2], onSite: true }]);
  const w2 = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, still)[0], hire: false, locked: false, review: null });
  assert.deepEqual(w2.days[2].lines[0].flags, ["STILL_ON"]);
  assert.equal(lineTimes(w2.days[2].lines[0]), "6:00–still on", "still signed in reads 'still on', not 'no sign-out'");
  assert.equal(lineTimes(wed), "6:00–no sign-out");
  const toConfirm = staffLines([{ ...RAW[0], status: "TO_CONFIRM" }]);
  const w3 = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, toConfirm)[0], hire: false, locked: false, review: null });
  assert.deepEqual(w3.days[0].lines[0].flags, ["TO_CONFIRM"]);
});

test("labour hire: the reply is exactly the labour hire timesheet's row, keyed by name + company; no travel", () => {
  const hl = (id: string, date: string, workerName: string, company: string, inAt: string, outAt: string | null): HireLine => ({
    attendanceId: id, date, workerName, company, site: "Example St job", point: false, onSite: false, in: inAt, out: outAt,
    breakMinutes: 0, hours: null, status: "CONFIRMED", allocated: true, changedByOffice: null, flags: [],
  });
  const raw = [
    hl("h1", "2026-11-23", "Joe Bloggs", "Advanced Labour Hire", "6:30 am", "3:00 pm"),
    hl("h2", "2026-11-24", "joe  bloggs", "Advanced", "6:30 am", "2:30 pm"),
    hl("h3", "2026-11-23", "Joe Bloggs", "Other Crew Co", "7:00 am", "3:00 pm"),
    hl("h4", "2026-11-23", "Kim Other", "Advanced", "7:00 am", "3:00 pm"),
  ];
  // Hours as hireLines works them out (dayHoursFor with payRule - the staff rule).
  const day = dayHours(raw.map((r) => ({ id: r.attendanceId, personKey: personKeyFor(null, r.workerName, r.company), date: r.date, start: at(r.date, to24h(r.in)!.padStart(5, "0")), end: at(r.date, to24h(r.out)!.padStart(5, "0")), breakMinutes: 30, deviceId: "d1" })), "2026-10-26", "2026-11-02");
  const lines = raw.map((r) => ({ ...r, hours: day.get(r.attendanceId)!.hours, breakMinutes: day.get(r.attendanceId)!.breakMinutes }));
  const hw = hireWeek(WEEK, lines, [], "all");
  const key = passKeyFor({ hire: { name: "Joe Bloggs", company: "Advanced Labour Hire" } })!;
  const h = hireOfPass(key)!;
  const group = `${resolveCompany(h.company, aliasMap([]))}|${workerKey(h.name)}`;
  const person = hw.people.find((p) => p.resourceId === group)!;
  assert.ok(person, "the pass finds the worker's timesheet row");
  const w = myWeek({ name: person.name, weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person, hire: true, locked: false, review: null });
  assert.equal(w.total, person.total, "total = the labour hire timesheet's");
  assert.equal(w.total, 8 + 7.5);
  assert.equal(w.days[0].lines.length, 1, "the other company's Joe Bloggs is another person");
  assert.equal(w.days[1].lines.length, 1, "'joe  bloggs' at 'Advanced' is the same worker (the timesheet's grouping)");
  assert.equal(w.travelTotal, null, "no travel for hire");
  assert.ok(w.days.every((d) => d.travel.length === 0));
  assert.ok(!JSON.stringify(w).includes("Kim Other"));
  assert.ok(!/Total .*travel/.test(shareText(w)));
});

test("a locked week shows the approved snapshot's lines (whatever was passed in), and the status says so", () => {
  const approved = staffLines([RAW[0]]);
  const w = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, approved)[0], hire: false, locked: true, review: "QUERY" });
  assert.equal(w.total, 8);
  assert.equal(w.statusText, "Approved by the office");
  assert.equal(w.queryText, QUERY_TEXT);
});

test("Share my week: plain text from the reply - day lines, lunch, hours, total, travel, status", () => {
  const people = peopleOf(WEEK, staffLines(RAW.filter((r) => r.who === "r1")), travel);
  const w = myWeek({ name: "Sam Example", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: people[0], hire: false, locked: true, review: null });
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
  const w: MyWeek = myWeek({ name: "Sam", weekStart: WEEK, dates: weekDates(WEEK), currentWeekStart: WEEK, person: peopleOf(WEEK, lines)[0], hire: false, locked: false, review: null, clean: (s) => nameWithoutAmounts(s) || "Site" });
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

test("the rate limit: 60 a minute per key, then refused until the minute passes", () => {
  const m = new Map<string, { n: number; at: number }>();
  for (let i = 0; i < 60; i++) assert.equal(hit(m, "p", 60, 60_000, NOW), true);
  assert.equal(hit(m, "p", 60, 60_000, NOW + 1), false, "the 61st");
  assert.equal(hit(m, "q", 60, 60_000, NOW + 1), true, "another pass isn't held up");
  assert.equal(hit(m, "p", 60, 60_000, NOW + 60_000), true, "a minute later");
});

test("read only, pass in the body, the plain refusal words, no money on the reply (source)", () => {
  const route = src("../../app/api/site/in/hours/route.ts");
  const store = src("./store.ts");
  for (const s of [route, store]) assert.ok(!/\.(create|createMany|update|updateMany|upsert|delete|deleteMany|executeRaw)\s*\(/.test(s), "no write anywhere");
  assert.ok(/export const POST/.test(route) && !/export const (GET|PUT|PATCH|DELETE)/.test(route), "POST only - the pass never sits in an address");
  assert.ok(/linkSafe\(x\)/.test(route), "linkSafe on every reply");
  assert.equal(NO_PASS, "Sign in on your supervisor's QR to see your hours here.");
  assert.ok(/timesheetWeek\(weekStart\)/.test(store) && /labourHireWeek\(weekStart, "all"\)/.test(store), "the hours come from the timesheets' own loaders");
  const sign = src("../../app/api/site/in/sign/route.ts");
  assert.ok(/passForSignIn\(who, deviceId, !toConfirm\)/.test(sign), "the sign-in reply gives a pass only when the sign-in counts straight away");
  const page = src("../../app/site/in/[code]/page.tsx");
  assert.ok(/forgetMe\(\)/.test(page), "Not you? forgets the hours pass with the rest");
  const device = src("../signinDevice.ts");
  assert.ok(/store\(HOURS_KEY, null\)/.test(device) && /store\(PASS_KEY, null\)/.test(device) && /store\(ME_KEY, null\)/.test(device));
});
