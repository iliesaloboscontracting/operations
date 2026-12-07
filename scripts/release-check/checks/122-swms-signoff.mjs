// SWMS sign-off (Ilies, 8 Dec 2026: "a tab that allows me to see whos signed the swms and who needs to.. any new
// allocation of someone to a site ... flagged ... me and the onsite supervisor ... or if they already have a link a alert
// sent to them" - "5pm day before + 6am on the day", "Hasn't signed the current version", "Managers, Admins and Alex").
// Seeds, on Mon 30 Mar 2020 (AEDT - far from any live day, so the test server's own tick never sends for it): project P
// with a SWMS v1 (row only) - supervisor S and worker A have signed it, worker B hasn't, worker C hasn't and has a DRIVER
// link; then v2 is added, which A signed and S didn't. Project Q has crew booked and no SWMS at all.
// Checks: (1) the board flags for that day = exactly the people who haven't signed P's current version, nobody on Q;
// (2) who may read the tab / flags (Managers, Admins, the coordinator; not Viewer / accounts / timesheets / yard /
// directors); a bad date 400; no money; (3) the alerts, run directly through tsx with a fake time - 5:30pm the day
// before claims S, B and C (not A, nothing on Q), a second run claims nobody, 6:30am on the day claims them again (a new
// window), the kill switch claims nobody. WRITES on the test copy: two projects, jobs, people, links, SWMS rows,
// signatures, reminder claims.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { noMoney } from "../lib/context.mjs";
import { makeLink } from "../lib/setup.mjs";

const D = "2020-03-30";
const YES = ["MANAGER", "ADMIN", "OWNER", "COORDINATOR"];
const NO = ["VIEWER", "ACCOUNTS", "TIMESHEETS", "YARD", "DIRECTOR"];

export default {
  id: "swms-signoff", title: "SWMS sign-off: who hasn't signed the current version, the board mark, the 5pm / 6am alerts, access",
  writes: true, timeoutMs: 300_000,
  applies: (c) => c.hasPath("src/lib/siteDocs/signoffStore.ts") || "needs lib/siteDocs/signoffStore.ts",
  async run(t, c) {
    const db = c.db, tag = Date.now().toString(36);
    const env = (() => { try { return Object.fromEntries(readFileSync(c.p.envFile, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => { const i = l.indexOf("="); return [l.slice(0, i), l.slice(i + 1).replace(/^"|"$/g, "").trim()]; })); } catch { return {}; } })();
    const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
    const call = (expr, extra = {}) => {
      const mod = "file:///" + path.join(c.p.appDir, "src", "lib", "siteDocs", "signoffStore.ts").split(path.sep).join("/");
      const script = path.join(c.p.files, `rc122-${tag}-${Math.random().toString(36).slice(2, 8)}.mts`);
      writeFileSync(script, `import * as m from ${JSON.stringify(mod)};\nconst r = await (${expr});\nconsole.log("RESULT " + JSON.stringify(r));\nprocess.exit(0);\n`);
      const childEnv = { ...process.env, ...env, ...extra };
      if (!("SWMS_SIGN_ALERTS" in extra)) delete childEnv.SWMS_SIGN_ALERTS;
      let out = "";
      try { out = execFileSync(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env: childEnv, encoding: "utf8", timeout: 120_000 }); } catch (e) { out = String(e?.stdout ?? ""); }
      try { return JSON.parse(out.match(/RESULT (.*)/)?.[1] ?? "null"); } catch { return null; }
    };

    // Seed.
    const person = (n) => db.resource.create({ data: { type: "PERSONNEL", name: `RC Swms ${n} ${tag}`, active: true } });
    const [S, A, B, C, Q1] = await Promise.all([person("Sup"), person("Ann"), person("Ben"), person("Cal"), person("Quin")]);
    const P = await db.project.create({ data: { name: `RC SWMS site ${tag}`, status: "ACTIVE" } });
    const Q = await db.project.create({ data: { name: `RC no-SWMS site ${tag}`, status: "ACTIVE" } });
    const day = new Date(`${D}T00:00:00.000Z`);
    const jobP = await db.job.create({ data: { projectId: P.id, title: P.name, date: day, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
    const jobQ = await db.job.create({ data: { projectId: Q.id, title: Q.name, date: day, shift: "DAY", status: "ACTIVE", startTime: "7am", endTime: "3:30pm" } });
    await db.assignment.create({ data: { jobId: jobP.id, resourceId: S.id, role: "Supervisor" } });
    for (const r of [A, B, C]) await db.assignment.create({ data: { jobId: jobP.id, resourceId: r.id } });
    await db.assignment.create({ data: { jobId: jobQ.id, resourceId: Q1.id } });
    const supLink = await makeLink(db, "SUPERVISOR", S.id);
    await makeLink(db, "DRIVER", C.id);
    const uploader = c.users.MANAGER;
    const file = (v) => db.siteDocFile.create({ data: { projectId: P.id, kind: "SWMS", title: `RC SWMS v${v}`, version: v, fileName: `rc122-${tag}-v${v}.pdf`, originalName: "swms.pdf", mime: "application/pdf", bytes: 10, sha256: "0".repeat(64), uploadedById: uploader.id, uploadedBy: "Release check" } });
    const png = Buffer.from("rc-signature");
    const sign = (f, r, role = "CREW") => db.swmsSignature.create({ data: {
      fileId: f.id, projectId: P.id, version: f.version, role, personKey: `R:${r.id}`, resourceId: r.id, name: r.name, understood: true,
      png, bytes: png.length, sha256: createHash("sha256").update(png).digest("hex"), jobId: jobP.id, siteLinkId: supLink.id, linkKind: "SUPERVISOR", runBy: S.name,
    } });
    const v1 = await file(1);
    await sign(v1, S, "SUPERVISOR");
    await sign(v1, A);
    const v2 = await file(2);
    await sign(v2, A);
    const sorted = (xs) => [...(xs ?? [])].sort().join(",");

    // (1) The board flags: the current version (v2) - S (signed v1 only), B and C; never A; nothing on Q (no SWMS).
    const fl = await c.json(`/api/site-documents/signoff/flags?date=${D}`, "MANAGER");
    t.ok(fl.status === 200, "a Manager reads the board flags", fl.status);
    t.ok(sorted(fl.body?.flags?.[jobP.id]) === sorted([S.id, B.id, C.id]), "flagged: everyone booked who hasn't signed the CURRENT version (an older version doesn't count)", JSON.stringify(fl.body?.flags?.[jobP.id] ?? null));
    t.ok(!fl.body?.flags?.[jobQ.id], "a site with no SWMS uploaded flags nobody");
    t.ok((await c.json("/api/site-documents/signoff/flags?date=not-a-day", "MANAGER")).status === 400, "a bad date is 400");

    // (2) Who may read it.
    for (const who of YES) {
      const a = await c.json(`/api/site-documents/signoff/flags?date=${D}`, who);
      const b = await c.json("/api/site-documents/signoff", who);
      t.ok(a.status === 200 && b.status === 200, `${who} reads the tab and the flags`, `${a.status}/${b.status}`);
    }
    for (const who of NO) {
      if (!c.users[who]) continue;
      const a = await c.json(`/api/site-documents/signoff/flags?date=${D}`, who);
      const b = await c.json("/api/site-documents/signoff", who);
      t.ok(a.status === 403 && b.status === 403, `${who} is refused (403)`, `${a.status}/${b.status}`);
    }
    const tab = await c.get("/api/site-documents/signoff", "MANAGER");
    t.ok(noMoney(await tab.text()), "no dollar figure on the tab");

    // (3) The alerts, with a fake time (AEDT = UTC+11). 5:30pm Sun 29 Mar -> tomorrow's board.
    const mine = (r) => (r?.sent ?? []).filter((s) => s.startsWith(`${P.id}|`) || s.startsWith(`${Q.id}|`)).map((s) => s.split("|")[1]);
    const eve = call(`m.swmsSignTick(new Date("2020-03-29T06:30:00.000Z"), true)`);
    t.ok(eve?.window?.window === "EVE" && eve.window.day === D, "5:30pm is the evening window for the next day", JSON.stringify(eve?.window ?? null));
    t.ok(sorted(mine(eve)) === sorted([S.id, B.id, C.id]), "the evening run flags S, B and C - not A, nobody on the no-SWMS site", JSON.stringify(mine(eve)));
    const again = call(`m.swmsSignTick(new Date("2020-03-29T07:30:00.000Z"), true)`);
    t.ok(again && mine(again).length === 0, "a second evening run flags nobody again (one claim per person + version + window)", JSON.stringify(mine(again)));
    const off = call(`m.swmsSignTick(new Date("2020-03-29T19:30:00.000Z"), true)`, { SWMS_SIGN_ALERTS: "off" });
    t.ok(off && mine(off).length === 0, "SWMS_SIGN_ALERTS=off: nothing", JSON.stringify(off));
    const morn = call(`m.swmsSignTick(new Date("2020-03-29T19:30:00.000Z"), true)`);
    t.ok(morn?.window?.window === "MORN" && sorted(mine(morn)) === sorted([S.id, B.id, C.id]), "6:30am on the day flags them again (the morning window)", JSON.stringify({ w: morn?.window, sent: mine(morn) }));
    const night = call(`m.swmsSignTick(new Date("2020-03-29T15:00:00.000Z"), true)`);
    t.ok(night && night.window === null && mine(night).length === 0, "2am: no window, nothing", JSON.stringify(night));
    const claims = await db.shiftReminder.count({ where: { kind: { startsWith: `SWMS_SIGN:` }, jobId: jobP.id } });
    t.ok(claims === 6, "six claim rows on the job (3 people x 2 windows)", claims);
  },
};
