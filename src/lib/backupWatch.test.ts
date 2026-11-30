import { test } from "node:test";
import assert from "node:assert/strict";
import { alertText, backupAlertsOn, backupProblems, checkDue, cleanSteps, noticeCap, statusDir, type BackupProblem, type FileRead, type WatchInput } from "./backupWatch";

// 1 Dec 2026, Sydney is AEDT (UTC+11): 08:00 Sydney = 21:00 UTC the day before.
const NOW = new Date("2026-11-30T21:00:00Z");
const status = (o: Record<string, unknown>): FileRead => ({ kind: "text", text: JSON.stringify(o) });
const good = (name: string, hoursAgo = 6) => status({ name, ok: true, finishedAt: new Date(NOW.getTime() - hoursAgo * 3600_000).toISOString(), failed: [], freeGb: 54.2 });
const input = (o: Partial<WatchInput> = {}): WatchInput => ({
  now: NOW, production: true, dirExists: true,
  files: { old: good("old"), v2: { kind: "absent" } },
  markers: { v2Enabled: false, oldRetired: false, v2Retired: false },
  ...o,
});

test("all good: the old backup ok and recent, v2 not installed yet -> nothing", () => {
  assert.deepEqual(backupProblems(input()), []);
});

test("a failed step is reported with its step names", () => {
  const p = backupProblems(input({ files: { old: status({ name: "old", ok: false, finishedAt: NOW.toISOString(), failed: ["database", "receipt-files"] }), v2: { kind: "absent" } } }));
  assert.deepEqual(p, [{ name: "old", reason: "FAILED", steps: ["database", "receipt-files"] }]);
});

test("ok:true but a failed list is still a failure", () => {
  const p = backupProblems(input({ files: { old: status({ name: "old", ok: true, finishedAt: NOW.toISOString(), failed: ["estimating"] }), v2: { kind: "absent" } } }));
  assert.equal(p[0].reason, "FAILED");
});

test("stale: finished more than 26 hours ago; 25 hours is fine", () => {
  assert.deepEqual(backupProblems(input({ files: { old: good("old", 27), v2: { kind: "absent" } } })), [{ name: "old", reason: "STALE", steps: [] }]);
  assert.deepEqual(backupProblems(input({ files: { old: good("old", 25), v2: { kind: "absent" } } })), []);
});

test("missing or unreadable old status file is a problem", () => {
  assert.deepEqual(backupProblems(input({ files: { old: { kind: "absent" }, v2: { kind: "absent" } } })), [{ name: "old", reason: "MISSING", steps: [] }]);
  assert.equal(backupProblems(input({ files: { old: { kind: "unreadable" }, v2: { kind: "absent" } } }))[0].reason, "UNREADABLE");
  assert.equal(backupProblems(input({ files: { old: { kind: "text", text: "not json" }, v2: { kind: "absent" } } }))[0].reason, "UNREADABLE");
  assert.equal(backupProblems(input({ files: { old: status({ name: "v2", ok: true, finishedAt: NOW.toISOString() }), v2: { kind: "absent" } } }))[0].reason, "UNREADABLE", "a file naming another backup isn't trusted");
  assert.equal(backupProblems(input({ files: { old: status({ name: "old", ok: true, finishedAt: "yesterday-ish" }), v2: { kind: "absent" } } }))[0].reason, "UNREADABLE");
});

test("v2 is ignored until it first appears (or the installer's v2.enabled marker is there)", () => {
  assert.deepEqual(backupProblems(input()), [], "no v2.json, no marker: not checked");
  assert.deepEqual(backupProblems(input({ markers: { v2Enabled: true, oldRetired: false, v2Retired: false } })), [{ name: "v2", reason: "MISSING", steps: [] }]);
  assert.deepEqual(backupProblems(input({ files: { old: good("old"), v2: good("v2", 30) } })), [{ name: "v2", reason: "STALE", steps: [] }], "once it has appeared it is checked");
  assert.deepEqual(backupProblems(input({ files: { old: good("old"), v2: good("v2") } })), []);
});

test("retired markers stop the checks (switch-over: old.retired)", () => {
  assert.deepEqual(backupProblems(input({ files: { old: { kind: "absent" }, v2: good("v2") }, markers: { v2Enabled: true, oldRetired: true, v2Retired: false } })), []);
  assert.deepEqual(backupProblems(input({ files: { old: good("old"), v2: { kind: "absent" } }, markers: { v2Enabled: true, oldRetired: false, v2Retired: true } })), []);
});

test("no status folder: quiet on a dev machine, one problem in production", () => {
  assert.deepEqual(backupProblems(input({ dirExists: false, production: false })), []);
  assert.deepEqual(backupProblems(input({ dirExists: false, production: true })), [{ name: "dir", reason: "NO_DIR", steps: [] }]);
});

test("once a Sydney day, from 7am", () => {
  const at = (sydney: string) => new Date(`${sydney}+11:00`);
  assert.deepEqual(checkDue(at("2026-12-01T06:59:00"), undefined), { due: false, day: "2026-12-01" }, "before 7am: not yet");
  assert.deepEqual(checkDue(at("2026-12-01T07:00:00"), undefined), { due: true, day: "2026-12-01" });
  assert.equal(checkDue(at("2026-12-01T15:00:00"), "2026-12-01").due, false, "already checked today");
  assert.equal(checkDue(at("2026-12-02T07:30:00"), "2026-12-01").due, true, "the next day");
  assert.equal(checkDue(new Date("2026-11-30T20:30:00Z"), undefined).due, true, "20:30 UTC is 7:30am Sydney the next day");
  // the per-name once-a-day key: one row per backup name and Sydney day
  const caps = (["old", "v2", "dir"] as const).map((name) => noticeCap({ name, reason: "MISSING", steps: [] }));
  assert.deepEqual(caps, ["BACKUP_OLD", "BACKUP_V2", "BACKUP_DIR"]);
});

test("kill switch and folder setting", () => {
  assert.equal(backupAlertsOn({}), true);
  assert.equal(backupAlertsOn({ BACKUP_ALERTS: "off" }), false);
  assert.equal(backupAlertsOn({ BACKUP_ALERTS: " OFF " }), false);
  assert.equal(backupAlertsOn({ BACKUP_ALERTS: "on" }), true);
  assert.equal(statusDir({}), "/srv/operations/backup-status");
  assert.equal(statusDir({ BACKUP_STATUS_DIR: "/tmp/x" }), "/tmp/x");
});

test("reads exactly what the scripts write (output copied from test runs of both scripts)", () => {
  const oldOk = '{"name":"old","ok":true,"finishedAt":"2026-11-30T15:31:12Z","failed":[],"freeGb":54.2}\n';
  const oldBad = '{"name":"old","ok":false,"finishedAt":"2026-11-30T15:31:21Z","failed":["database","tool-photos"],"freeGb":54.0}\n';
  const v2Bad = '{"name":"v2","ok":false,"finishedAt":"2026-11-30T15:52:02Z","failed":["low-disk-no-snapshot","low-disk"],"freeGb":3.1}\n';
  const v2NoFree = '{"name":"v2","ok":true,"finishedAt":"2026-11-30T15:52:02Z","failed":[],"freeGb":null}\n';
  const f = (text: string): FileRead => ({ kind: "text", text });
  assert.deepEqual(backupProblems(input({ files: { old: f(oldOk), v2: f(v2NoFree) } })), []);
  assert.deepEqual(backupProblems(input({ files: { old: f(oldBad), v2: f(v2Bad) } })), [
    { name: "old", reason: "FAILED", steps: ["database", "tool-photos"] },
    { name: "v2", reason: "FAILED", steps: ["low-disk-no-snapshot", "low-disk"] },
  ]);
});

test("the alert text never carries a path, only step names", () => {
  const steps = cleanSteps(["database", "/srv/operations/receipt-files", "tool-photos(rsync exit 23)", "C:\\x", "estimating", 7, "database"]);
  assert.deepEqual(steps, ["database", "estimating"], "paths, details and duplicates are dropped");
  const all: BackupProblem[] = [
    { name: "old", reason: "FAILED", steps },
    { name: "old", reason: "FAILED", steps: [] },
    { name: "v2", reason: "MISSING", steps: [] },
    { name: "v2", reason: "STALE", steps: [] },
    { name: "old", reason: "UNREADABLE", steps: [] },
    { name: "dir", reason: "NO_DIR", steps: [] },
  ];
  for (const p of all) {
    const t = alertText(p);
    assert.doesNotMatch(t.title + t.body, /[\\/]|\.json|srv|backups/i, `${p.name} ${p.reason}`);
    assert.match(t.body, /^Last night's backup didn't finish: .+\. The live app is fine - check the server\.$/);
  }
  assert.equal(alertText(all[0]).body, "Last night's backup didn't finish: database, estimating. The live app is fine - check the server.");
  assert.equal(alertText(all[2]).body, "Last night's backup didn't finish: not run. The live app is fine - check the server.");
  // and a path smuggled into the status file never reaches the words
  const p = backupProblems(input({ files: { old: status({ name: "old", ok: false, finishedAt: NOW.toISOString(), failed: ["/etc/passwd", "../x", "database"] }), v2: { kind: "absent" } } }));
  assert.deepEqual(p[0].steps, ["database"]);
});
