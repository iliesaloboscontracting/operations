// The allocation email list (Ilies, 20 Nov 2026: "add these emails to the automatic email listing when allocations
// goes out into outlook"; the addresses go in To, everyone on the list every day). Checks: only Managers / Admins see
// or change the list (every other login and no login refused); a pasted block is trimmed, lower-cased and deduped,
// invalid addresses refused and named back; removing keeps the row (soft remove, with who / when / why) and adding it
// again makes a new row; the list stops at 100; the addresses never reach a DaySheetSend snapshot or a site link; the
// code makes no outbound call; "Open in email" carries the whole sheet plus the list up to a 30,000-character link
// (23 Nov 2026 - today's behaviour kept), and only above that leaves the sheet out whole. Made-up example.com addresses only.
// WRITES on the test copy: SheetEmailRecipient rows (all taken off the list again at the end), one DaySheetSend.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const API = "/api/sheet-emails";

export default {
  id: "sheet-emails", title: "Allocation email list: Managers / Admins only, dedupe, soft remove, cap 100, never on a link or a send snapshot",
  writes: true, timeoutMs: 180_000,
  applies: (c) => c.hasPath("src/lib/sheetEmails/rules.ts") || "needs lib/sheetEmails",
  async run(t, c) {
    const db = c.db, tag = Date.now().toString(36);
    if (!db.sheetEmailRecipient) return t.block("the copy's Prisma client has no SheetEmailRecipient (schema not pushed)");
    const addr = (n) => `rc-${tag}-${n}@example.com`;
    const add = (who, text) => c.post(API, who, { action: "add", text });
    const list = async (who = "MANAGER") => (await c.json(API, who)).body;

    // (1) Who may see or change the list.
    for (const who of ["COORDINATOR", "VIEWER", "TIMESHEETS", "ACCOUNTS", "DIRECTOR", "YARD"]) {
      t.status(await c.get(API, who), 403, `the list refused for ${who}`);
      t.status(await add(who, addr("x")), 403, `adding refused for ${who}`);
      t.status(await c.post(API, who, { action: "remove", id: "x" }), 403, `removing refused for ${who}`);
    }
    // SE-002: the Building Agent login (Operations AI) is a Manager, but never reads the list or removes an address.
    // 1 Dec 2026 (Ilies: "AI can add, you get an alert"): it may ADD - the owner is pushed every time.
    t.status(await c.get(API, "OPS_AI"), 403, "the list refused for Operations AI");
    const aiAddr = `rcai-${tag}@example.com`;
    const aiAdd = await add("OPS_AI", aiAddr);
    const aiBody = await aiAdd.json().catch(() => ({}));
    t.ok(aiAdd.status === 200 && aiBody.added === 1 && Array.isArray(aiBody.addedEmails) && aiBody.addedEmails[0] === aiAddr && !("active" in aiBody),
      "Operations AI can add an address (it gets back only what it added, never the list)", `${aiAdd.status} ${JSON.stringify(aiBody).slice(0, 160)}`);
    const aiRow = await db.sheetEmailRecipient.findFirst({ where: { email: aiAddr, active: true } });
    t.ok(!!aiRow && !!aiRow.addedBy, "...stored, with who added it", aiRow?.addedBy);
    const routeSrc = (() => { try { return readFileSync(path.join(c.p.appDir, "src/app/api/sheet-emails/route.ts"), "utf8"); } catch { return ""; } })();
    t.ok(/byAgent && r\.addedEmails\.length\) void alertOwnerAgentAdd\(/.test(routeSrc) && /findFirst\(\{ where: \{ email: OWNER_EMAIL, active: true \}/.test(routeSrc),
      "...and every add by Operations AI pushes the owner (only the owner)");
    t.status(await c.post(API, "MANAGER", { action: "remove", id: aiRow?.id, reason: "release check tidy" }), 200, "a Manager takes the release check's address off again");
    t.status(await c.get(API, null), 401, "the list refused with no login");
    t.status(await add(null, addr("x")), 401, "adding refused with no login");
    t.ok((await db.sheetEmailRecipient.count({ where: { email: addr("x") } })) === 0, "nothing was stored by a refused add");
    t.status(await c.get(API, "MANAGER"), 200, "a Manager sees the list");
    t.status(await c.get(API, "ADMIN"), 200, "an Admin sees the list");

    // (2) A pasted block: 5 entries, one repeated (in another case), one invalid.
    const paste = `  ${addr(1).toUpperCase()} \nRC Two <${addr(2)}>; ${addr(3)}, ${addr(1)}\nnot-an-email@`;
    const r1 = await add("MANAGER", paste);
    t.status(r1, 200, "a Manager adds a pasted block");
    const b1 = await r1.json().catch(() => ({}));
    t.ok(b1.added === 3 && b1.already === 1 && Array.isArray(b1.invalid) && b1.invalid.length === 1, "added 3, already 1, 1 not valid", JSON.stringify({ a: b1.added, al: b1.already, i: b1.invalid?.length }));
    t.ok(/^Added 3, already on the list 1, not valid: not-an-email@$/.test(b1.message ?? ""), "the summary names the invalid one", b1.message);
    const rows = await db.sheetEmailRecipient.findMany({ where: { email: { contains: `rc-${tag}-` } } });
    t.ok(rows.length === 3 && rows.every((r) => r.active && r.activeEmail === r.email && r.email === r.email.toLowerCase().trim()), "three rows, trimmed and lower-cased, active", rows.length);
    t.ok(rows.find((r) => r.email === addr(2))?.label === "RC Two", "a pasted name is kept as the label");
    t.ok(rows.every((r) => !!r.addedBy && !!r.addedAt), "who added each one and when is kept");
    const aiTarget = rows.find((r) => r.email === addr(1));
    t.status(await c.post(API, "OPS_AI", { action: "remove", id: aiTarget?.id }), 403, "removing refused for Operations AI");
    t.ok((await db.sheetEmailRecipient.findUnique({ where: { id: aiTarget?.id ?? "-" } }))?.active === true, "...and the row is still on the list");
    const r2 = await (await add("ADMIN", addr(2))).json().catch(() => ({}));
    t.ok(r2.added === 0 && r2.already === 1, "adding an address already on the list adds nothing", JSON.stringify(r2));
    t.ok((await db.sheetEmailRecipient.count({ where: { email: addr(2) } })) === 1, "...still one row for it");

    // (3) Invalid addresses refused (nothing stored).
    const bad = ["plainword", "a@b", "two@@example.com", "sp ace@example.com", `rc-${tag}..dots@example.com`, `<rc-${tag}@example.com`];
    const rb = await (await add("MANAGER", bad.join("\n"))).json().catch(() => ({}));
    t.ok(rb.added === 0 && rb.invalid?.length === bad.length, "every invalid address refused and named back", JSON.stringify({ a: rb.added, i: rb.invalid?.length }));
    t.status(await c.post(API, "MANAGER", { action: "add", text: Array.from({ length: 301 }, (_, i) => addr(`p${i}`)).join("\n") }), 400, "more than 300 at once is refused");

    // (4) Soft remove: kept, with who / when / why; off the list; adding again makes a new row, the old one stays.
    const two = rows.find((r) => r.email === addr(2));
    t.status(await c.post(API, "MANAGER", { action: "remove", id: "no-such-id" }), 404, "removing an unknown id -> 404");
    t.status(await c.post(API, "MANAGER", { action: "remove", id: two?.id, reason: "left the company" }), 200, "a Manager removes one");
    t.status(await c.post(API, "ADMIN", { action: "remove", id: two?.id }), 409, "removing it twice -> 409");
    const gone = await db.sheetEmailRecipient.findUnique({ where: { id: two?.id ?? "-" } });
    t.ok(!!gone && gone.active === false && gone.activeEmail === null && !!gone.removedAt && !!gone.removedBy && gone.removedReason === "left the company", "the row is kept, marked removed, with who / when / why");
    const l1 = await list();
    t.ok(!l1.active.some((r) => r.email === addr(2)) && l1.removed.some((r) => r.email === addr(2)), "it shows under Removed, not on the list");
    t.status(await add("ADMIN", addr(2)), 200, "an Admin puts it back");
    const both = await db.sheetEmailRecipient.findMany({ where: { email: addr(2) }, orderBy: { addedAt: "asc" } });
    t.ok(both.length === 2 && both[0].active === false && both[1].active === true, "put back = a new row; the removed one is kept", both.length);
    const l2 = await list();
    t.ok(l2.active.some((r) => r.email === addr(2)) && !l2.removed.some((r) => r.email === addr(2)), "back on the list, no longer under Removed");

    // (5) The cap: 100 active addresses.
    const room = 100 - l2.active.length;
    t.ok(l2.max === 100, "the list says it holds 100", l2.max);
    if (room > 0) t.status(await add("MANAGER", Array.from({ length: room }, (_, i) => addr(`f${i}`)).join("\n")), 200, `filling the list to 100 (${room} more)`);
    t.ok((await db.sheetEmailRecipient.count({ where: { active: true } })) === 100, "the list holds 100");
    const over = await add("MANAGER", addr("over"));
    t.status(over, 409, "a 101st address is refused");
    t.ok(/holds 100/.test(JSON.stringify(await over.json().catch(() => ({})))), "...saying the list holds 100");
    t.ok((await db.sheetEmailRecipient.count({ where: { email: addr("over") } })) === 0, "...and nothing is stored");
    const r100 = await (await add("MANAGER", addr(1))).json().catch(() => ({}));
    t.ok(r100.added === 0 && r100.already === 1, "re-pasting one already on a full list is fine", JSON.stringify(r100));

    // (6) Never in a DaySheetSend snapshot or on a site link.
    // SE-004: the snapshot's real addresses (active and removed; never this check's own) - looked for below, COUNTS
    // ONLY: no address ever goes in a message or detail.
    const real = [...new Set((await db.sheetEmailRecipient.findMany({ where: { NOT: { email: { contains: `rc-${tag}-` } } }, select: { email: true } }))
      .map((r) => String(r.email ?? "").trim().toLowerCase()).filter(Boolean))];
    const send = await c.post("/api/board/sends", "MANAGER", { date: c.today, how: "EMAIL" });
    t.status(send, [201, 429], "the board records an email send");
    const latest = await db.daySheetSend.findFirst({ orderBy: { sentAt: "desc" } });
    const sendReply = JSON.stringify(await send.json().catch(() => ({})));
    const sendText = JSON.stringify(latest ?? {}) + sendReply;
    t.ok(!sendText.includes("@example.com") && !sendText.includes(`rc-${tag}`), "no address in the send record or its reply");
    const linkReplies = [];
    for (const l of [c.links?.sup, c.links?.office, c.links?.poster, c.links?.driver].filter(Boolean)) {
      for (const p of [c.site(l), c.sitePage(l)]) linkReplies.push((await c.text(p, null)).text);
    }
    if (!linkReplies.length) t.note("no site links in the snapshot - link replies not checked");
    t.ok(linkReplies.every((x) => !x.includes(`rc-${tag}`) && !x.includes("@example.com")), "no address on a supervisor / office link", linkReplies.length);
    // SE-004: every send record, the new send's reply, every link reply and the Assistant's routes (as a Manager, body
    // text whatever the status) - none may hold a real address from the list.
    const hay = [sendReply, ...linkReplies];
    for (const s of await db.daySheetSend.findMany()) hay.push(JSON.stringify(s));
    for (const p of [`/api/jobs?date=${c.today}`, "/api/tracking", "/api/projects", "/api/resources", "/api/documents?scope=site&q=a"])
      hay.push((await c.text(p, "MANAGER")).text);
    const haystack = hay.join("\n").toLowerCase();
    const hits = real.filter((e) => haystack.includes(e)).length;
    if (real.length === 0) t.note("no real addresses in the snapshot - only the check's own were looked for");
    t.ok(hits === 0, "no real list address in a send record, a link reply or an Assistant route", `${hits} of ${real.length} found`);
    const src = (rel) => { try { return readFileSync(path.join(c.p.appDir, rel), "utf8"); } catch { return ""; } };
    const walk = (rel) => {
      const dir = path.join(c.p.appDir, rel), out = [];
      const go = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) go(f); else if (/\.tsx?$/.test(e.name)) out.push(readFileSync(f, "utf8")); } };
      try { go(dir); } catch { /* missing */ }
      return out;
    };
    const linkSrc = [...walk("src/app/site"), ...walk("src/app/api/site"), ...walk("src/lib/boardGuard")];
    t.ok(linkSrc.length > 0 && linkSrc.every((s) => !/sheetEmail|SheetEmail/.test(s)), "no site-link or send-record code reads the list", linkSrc.length);

    // (7) No outbound call: the list's code fetches nothing (the run's no-outbound check covers the server as a whole).
    const own = [src("src/lib/sheetEmails/rules.ts"), src("src/lib/sheetEmails/store.ts"), src("src/app/api/sheet-emails/route.ts")];
    t.ok(own.every((s) => s && !/\bfetch\(|https?:\/\/|node:http|node:net|require\(["']https?/.test(s.replace(/\/\/[^\n]*/g, ""))), "the list's server code makes no outbound call");
    t.ok(!/console\.(log|info|warn|error)/.test(own.join("\n")), "the list's server code logs nothing");

    // (8) "Open in email" keeps today's behaviour (23 Nov 2026): the whole sheet in the body plus the list in To, up to a
    // ~30,000-character link (under Windows' ~32,767 ShellExecute limit); only above that the sheet is left out whole.
    // Run the real rules in a tsx child on today's real day sheet (built from the board's own jobs) and a long one.
    const modalSrc = src("src/components/DaySheetModal.tsx");
    t.ok(/buildSheetMailto\(emails \?\? \[\], subject, text\)/.test(modalSrc), "the day sheet builds its link with the default ceiling (no lower limit passed)");
    t.ok(!/data-mailto=\{/.test(modalSrc) && !/=\{mail\.href\}/.test(modalSrc), "the email link is never written into the page"); // SE-003
    const tsxCli = path.join(c.p.appDir, "node_modules", "tsx", "dist", "cli.mjs");
    if (existsSync(tsxCli) && c.p.files) {
      const jobs = (await c.json(`/api/jobs?date=${c.today}`, "MANAGER")).body;
      const input = path.join(c.p.files, `rc97-jobs-${tag}.json`);
      const script = path.join(c.p.files, `rc97-mailto-${tag}.mts`);
      writeFileSync(input, JSON.stringify(Array.isArray(jobs) ? jobs : []));
      const lib = (f) => JSON.stringify("file:///" + path.join(c.p.appDir, "src", "lib", ...f.split("/")).split(path.sep).join("/"));
      writeFileSync(script, [
        `import { readFileSync } from "node:fs";`,
        `import { buildDaySheet } from ${lib("daySheet.ts")};`,
        `import { buildSheetMailto, MAILTO_SAFE_LENGTH } from ${lib("sheetEmails/rules.ts")};`,
        `const to = Array.from({ length: 37 }, (_, i) => "rc97-worker" + i + "@example.com");`,
        `const s = buildDaySheet(JSON.parse(readFileSync(${JSON.stringify(input)}, "utf8")), ${JSON.stringify(c.today)});`,
        `const long = s.body + "\\n" + "Site notes line for a busy day - crew, plant, trucks and times.\\n".repeat(60);`,
        `const huge = "x".repeat(MAILTO_SAFE_LENGTH);`,
        `const pick = (m, body) => ({ mode: m.mode, len: m.href.length, hasBody: m.href.includes("&body=" + encodeURIComponent(body)), toOk: m.href.startsWith("mailto:" + to.join(",") + "?") });`,
        `console.log("RESULT " + JSON.stringify({ limit: MAILTO_SAFE_LENGTH, today: pick(buildSheetMailto(to, s.subject, s.body), s.body), long: { enc: encodeURIComponent(long).length, ...pick(buildSheetMailto(to, s.subject, long), long) }, huge: pick(buildSheetMailto(to, s.subject, huge), huge) }));`,
      ].join("\n"));
      let out = "";
      try { out = execFileSync(process.execPath, [tsxCli, script], { cwd: c.p.appDir, env: { ...process.env, ...(c.childEnv ?? {}) }, encoding: "utf8", timeout: 120_000 }); }
      catch (e) { out = String(e?.stdout ?? "") + String(e?.stderr ?? ""); }
      let r = null;
      try { r = JSON.parse(out.split("\n").find((l) => l.startsWith("RESULT "))?.slice(7) ?? "null"); } catch { /* checked below */ }
      t.ok(r?.limit === 30000, "the link ceiling is 30,000 characters", r ? r.limit : out.slice(0, 160));
      t.ok(r?.today?.mode === "FULL" && r.today.hasBody && r.today.toOk, "today's real day sheet + 37 addresses: the whole sheet in the body, every address in To", JSON.stringify(r?.today ?? null));
      t.ok(r?.long?.enc > 4000 && r.long.mode === "FULL" && r.long.hasBody && r.long.toOk, "a 4,000+ character (encoded) sheet + 37 addresses still opens whole", JSON.stringify(r?.long ?? null));
      t.ok(r?.huge?.mode === "NO_BODY" && !r.huge.hasBody && r.huge.toOk && r.huge.len <= 30000, "over the ceiling: To and subject only, the sheet left out whole (copied for pasting)", JSON.stringify(r?.huge ?? null));
      t.ok(/Copy email list/.test(modalSrc), "the day sheet still has \"Copy email list\"");
    } else t.block("no tsx in the candidate's node_modules - the email link couldn't be built");

    // Tidy: take off everything this check added, so later checks see an empty list.
    for (const r of await db.sheetEmailRecipient.findMany({ where: { active: true, email: { contains: `rc-${tag}-` } } }))
      await c.post(API, "MANAGER", { action: "remove", id: r.id, reason: "release check tidy-up" });
    t.ok((await db.sheetEmailRecipient.count({ where: { active: true, email: { contains: `rc-${tag}-` } } })) === 0, "tidied: this check's addresses are off the list (rows kept)");
  },
};
