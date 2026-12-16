# Security exceptions (accepted risks)

Each entry: what, why it's accepted, who accepted it, when it expires. An exception ends at its expiry date, at the
event named, or as soon as the reason stops being true - whichever comes first.

## EX-001 - npm audit: postcss / next, uuid / exceljs, minimatch / exceljs (accepted 27 Oct 2026; minimatch added 1 Nov 2026)

- **What:** the gated production audit (`npm audit --omit=dev`) reports 2 high and 10 moderate advisories on main and
  every release candidate (main 2fe2321, 1 Nov 2026; postcss-selector-parser below is dev-only and adds one more in a
  full `npm audit`):
  - postcss <= 8.5.22, nested in next 15.5 (high). The only fix is next@16, a major upgrade.
  - source-map-js 1.0.0 - 1.2.1 (high).
  - postcss-selector-parser < 6.1.5 (moderate).
  - next (moderate; this is the postcss item).
  - uuid < 11.1.1 via exceljs 4.4.0 (moderate).
  - minimatch < 11.0.1 (GHSA-g3hv-75wg-m249, moderate), only through exceljs 4.4.0: archiver 5.3.2 -> archiver-utils /
    readdir-glob / zip-stream -> glob 7.2.3 -> minimatch 3.1.5 / 5.1.9, and unzipper -> fstream -> rimraf -> glob. npm
    audit also lists archiver, archiver-utils, glob, readdir-glob, rimraf, zip-stream and exceljs. (eslint's copy is a
    dev dependency, outside the gated `--omit=dev` audit.)
- **Why accepted:** the security review (lobos-security-assurance, 27 Oct 2026) found none of them reachable at run
  time:
  - postcss, source-map-js and postcss-selector-parser only run at `next build`, on the app's own CSS;
    `next start` never processes CSS or source maps from users.
  - exceljs only calls uuid v4. The advisory is in v3 / v5 / v6 with a caller-supplied buffer.
  - Don't take npm's suggested "fix" for exceljs: it's a downgrade to 3.4.0.
  - minimatch only runs inside archiver.glob / archiver.directory / archiver-utils file.glob and rimraf's glob. The
    app calls none of them: exceljs uses archiver only in its streaming WorkbookWriter (append / file, never glob),
    and unzipper -> fstream only in its streaming reader's Extract; Operations uses neither - only `wb.xlsx.load`
    (JSZip) in `src/lib/invoiceSheet.ts` and `src/lib/docsearch/extract-core.mjs`, and CSV is the app's own parser. No
    user-supplied string ever reaches a glob pattern. Security review (lobos-security-assurance, 31 Oct 2026,
    AUD-001).
  - No safe fix: exceljs 4.4.0 is the latest release; forcing minimatch 11 under glob 7 is an unsupported pairing.
- **Accepted by:** Ilies (owner), 27 Oct 2026: "approve ... exception" - "accepting the package weakness for 90 days
  so releases can go out meanwhile".
  minimatch addition: Ilies (owner), 1 Nov 2026: "accept the minimatch exception".
- **Expires:** 25 Jan 2027, or at the Next.js 16 upgrade, or as soon as the app processes user-supplied CSS / source
  maps - whichever comes first.
  For the minimatch entries it also ends at once if Operations starts using exceljs's streaming WorkbookWriter /
  WorkbookReader, calls archiver, glob, minimatch, readdir-glob or rimraf directly, or passes any user-supplied string
  to a glob; and it is replaced by the upgrade as soon as a stable exceljs release drops archiver 5.
- **Meanwhile:**
  - apply `npm audit fix` (no --force) for source-map-js and postcss-selector-parser on a branch, as a small change;
  - plan the Next.js 16 upgrade through the permission gate;
  - the release check's audit step treats exactly these advisories as accepted until the expiry date, and fails on
    anything new.

### EX-001 addition, 9 Dec 2026 - glob GHSA-c6wh-w8c3-cv3g; unzipper fixed instead

- **What:** two new advisories in exceljs 4.4.0's tree turned the gated audit red: unzipper <= 0.12.3 (Zip Slip on
  Extract, GHSA-2756-j7rr-9464, high) and glob <= 14.0.5 (absolute `ignore` bypassed when root / cwd contain braces,
  GHSA-c6wh-w8c3-cv3g, moderate).
- **unzipper: fixed, not accepted.** package.json `overrides` pins exceljs's unzipper to 0.12.5 (the only lockfile
  change is unzipper's own tree: fstream, its rimraf / glob and older helpers are gone). Checked: `wb.xlsx.load`,
  `wb.xlsx.read` (stream) and CSV write all work; exceljs now reports moderate only. Deploy needs `npm ci`.
- **glob: accepted** under EX-001's reasoning - the app never calls glob; archiver uses it only in archiver.glob /
  archiver.directory, which nothing calls; no user-supplied path or pattern reaches it.
- **Accepted by:** Ilies (owner), 9 Dec 2026: "approve, do it" (override unzipper to the fixed version, accept the glob
  advisory). Same expiry and end conditions as EX-001.

### EX-001 addition, 16 Dec 2026 - semver GHSA-rfgr-cjwv-66j6

- **What:** a new moderate advisory turned the gated audit red: semver 6.0.0 - 6.3.1 || 7.0.0 - 7.8.5, "Regular Expression
  Denial of Service (ReDoS) in range parsing" (GHSA-rfgr-cjwv-66j6). In production it comes in only through next 15.5.29
  -> sharp 0.35.5 -> semver 7.8.5 (`node_modules/semver`); the other copies are dev-only (eslint-config-next and its
  plugins), outside the gated `--omit=dev` audit. No package or lockfile change on the release that raised it.
- **Why accepted:** security review (lobos-security-assurance, 16 Dec 2026, VSL review): sharp only compares its own
  fixed libvips version strings at load; the Next image optimiser (`/_next/image`) is refused in middleware; Operations
  never calls semver and no user-supplied or remote string reaches a semver range parser.
- **Accepted by:** Ilies (owner), 16 Dec 2026: "yes accept semver exception". Same expiry and end conditions as EX-001,
  and it ends at once if Operations calls semver directly, turns the image optimiser on, or passes any outside string to
  a version comparison. Meanwhile: pin a fixed semver with an npm `overrides` entry (or take the next / sharp release
  that carries it) as a small separate change.

## EX-002 - the owner may approve Operations AI's admin-kind change proposals (SEC-008, accepted 28 Oct 2026)

- **What:** `SAME_PERSON` (`lib/samePerson.ts`) pairs the owner's login with the Building Agent's, so neither
  approves the other's proposals. One narrow exception (`aiOwnerMayApprove` in `lib/changes/config.ts`): the owner
  may approve a proposal from Operations AI (the Building Agent's email on an active MANAGER login, checked at the
  time of the decision) for the seven admin kinds only - TIP_RATE_ADD, TIP_RATE_RETIRE, INVOICED_COST_REMOVE,
  RESOURCE_RATE, RESOURCE_ENGAGEMENT, WORKER_TICKET, COMPLIANCE_DOC. Never his own proposal, never another kind;
  contract values stay with the director logins; purchases are unchanged. Design:
  `docs/lci/ADMIN-CHANGE-KINDS-DESIGN.md`.
- **Why accepted / residual risk:** Ilies drives the agent session, so his approval of its proposal is not a
  second, independent person. This gives him no new power - as owner he can already make all seven changes directly
  on the Admin screens. Each proposal still carries before -> after, why and its source, and is logged; approvers
  must check the sources on each card before approving.
- **Accepted by:** Ilies (owner), through the lead, 28 Oct 2026 (security review of 6e6f2c0: SEC-001..007 approved,
  SEC-008 = this register entry).
- **Expires / review:** review by 29 January 2027 (Ilies, 29 Oct 2026: three months). It ends sooner, at once, if
  the agent can act without Ilies driving it, or if any of the seven kinds gains a power the owner doesn't already
  have.
- **Rollback:** `CONTROLLED_CHANGES_OFF=TIP_RATE_ADD,TIP_RATE_RETIRE,INVOICED_COST_REMOVE,RESOURCE_RATE,RESOURCE_ENGAGEMENT,WORKER_TICKET,COMPLIANCE_DOC`
  in `.env` switches the seven kinds off (proposals can still be read; nothing is approved), or remove
  `aiOwnerMayApprove` from the seven rules to keep the kinds with another Admin approving.
- **Daily cap (SEC-002) raised, 29 Oct 2026:** Ilies: "dont limit the cap to 20 just do it all today" (to clear the
  ~120 Admin items from the 28 Oct drive check in one day). The cap is now `AI_CHANGE_DAILY_LIMIT` in `.env`
  (blank = 20, max 1000), set to 300 on the server. Residual risk: more phone alerts (still at most one every 2
  minutes) and a larger approval queue; masking (SEC-001, SEC-009..012) is unaffected. Put it back by removing the
  line from `.env` and restarting.

## EX-003 - owner-accepted findings from the 2 Nov 2026 releases (COORDINATOR, regional travel, purchase quotes)

Ilies (owner) declined these fixes or accepted these risks when they were put to him by ID on 2 Nov 2026. Each was
reviewed by lobos-security-assurance. Review all of them by **2 February 2027**, or earlier at the trigger shown.

- **CO-002 (Medium, accepted):** the COORDINATOR login's money stripping only catches amounts written with a plain
  "$". Free-text amounts like "450/day", "48,500 ex GST", "4500$" or a full-width dollar sign can reach Alex's screens
  from project / hire / Day Review / tool notes.
  - Ilies: "alex can see figures this is okay".
  - Review trigger: a role change for Alex, or a second COORDINATOR login.
- **CO-003..CO-006 (Low, not approved):**
  - CO-003: document search names and snippets aren't stripped for COORDINATOR.
  - CO-004: a non-owner Admin's role change on a login with director access leaves a stale directorAccess tick.
  - CO-005: tool deletes keep no record of who deleted what.
  - CO-006: release check 63 doesn't cover every money shape.
- **Rollback note for COORDINATOR (d27a253 / 45fab23):** before rolling back to anything older than d27a253, switch
  every COORDINATOR login to TIMESHEETS (or deactivate it). Older builds fail open on an unknown role.
- **AT-002..AT-004, AT-006, AT-007 (Low, not approved), regional travel:**
  - AT-002: a crafted device id can make a travel pass never expire. With AT-001 in place, a pass is only ever issued
    after a genuine supervisor-QR sign-in by an allocated person; a crafted one can only be killed by rotating
    AUTH_SECRET.
  - AT-003: a leaver's pass keeps working for Start travel / Arrived.
  - AT-004: a worker's own travel taps aren't refused for an already-approved week, and payroll files read live legs.
  - AT-006: the public travel route has no rate limit.
  - AT-007: gaps in release checks 65 / 66.
- **AT-005 (Medium, deferred):** travel times are self-declared (up to about 16 h a day) with no sense check.
  - Ilies: "Later, before travel is paid".
  - It **must** be resolved before any travel pay is applied from the pay-run file's Travel hours column.
- **PQ-007 (Info, accepted):** the Building Agent login (a Manager) sees all supplier quotes and prices.
  - Ilies: "Yes, like any Manager".
  - Quote files are untrusted data for any Claude session.
- **PQ-011 (Info):** the 20-quote-files-a-day cap can be slightly exceeded by simultaneous sends. Each request is still
  capped at 30 MB.

## EX-004 - owner-accepted findings from the 24 Nov 2026 travel pay and sign-in messages builds (TP-002, TP-004, SM-003, SM-006)

Ilies (owner) accepted these risks when they were put to him by ID on 23-24 Nov 2026, through the lead. Each was
reviewed by lobos-security-assurance. Review all of them by **24 February 2027**, or earlier at the trigger shown.

- **TP-002 (accepted 24 Nov 2026), travel pay:** a link-holder declares their own travel mode on the phone ("I'm
  driving my own car/ute" = paid in full, "I'm a passenger" = 1 hour less each way). Nothing checks the choice.
  - Mitigation: only people with their own SUPERVISOR or DRIVER link record travel at all, and since TP-007b only an
    Admin makes a DRIVER link (`src/app/api/site-links/route.ts`). The office can correct the mode with a reason
    (TravelEdit), and a locked week refuses changes. Crew without a link record nothing (their travel is worked out
    from the driver, `lib/travel/derive.ts`).
  - Related: AT-005 (EX-003) still applies - travel times are self-declared and must be sense-checked before travel
    pay is applied from the pay-run file.
  - Review trigger: a new kind of link that can record travel, or travel pay applied automatically from the file.
- **TP-004 (accepted 24 Nov 2026), travel pay:** a leg with hours but no mode (recorded before the phone asked) has
  no paid figure, shows amber ("mode not recorded") and does not block the week's approval.
  - Ilies: "stay amber".
  - Its pay-run "Travel paid hours" cell is left blank, and the summary file counts those legs, so it can't be paid by
    mistake. TP-003 drops a person from the pay-run if the count changes after accounts approved them.
  - Review trigger: travel pay applied without a person checking the amber legs.
- **SM-003 (accepted 23 Nov 2026), sign-in messages:** the Building Agent login may send sign-in messages, but only
  text Ilies approved word for word.
  - Ilies: "Let my login send".
  - Review trigger: the agent able to send without Ilies driving the session, or any message not approved word for
    word.
- **SM-006 (accepted 24 Nov 2026), sign-in messages:** a phone that has signed in on fixed QR codes (office, yard,
  truck points or posters) can become "known" to the messages for its person.
  - Ilies: "Accept for now".
  - Review trigger: messages carrying anything beyond office notes, or a report of a phone shared between people.