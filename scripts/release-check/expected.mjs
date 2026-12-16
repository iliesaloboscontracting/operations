// Release check: the KNOWN-EXPECTED results, in one place, so nobody has to remember them.
//
// ACCESS MATRIX - every GET API route without a [dynamic] segment is called as each restricted login. A route listed
// here for that login MAY answer (its own checks look closer); every other route MUST refuse (401 or 403). A new route
// that should be open to one of these logins has to be added here on purpose - that is the point.
export const MAY_ANSWER = {
  // Middleware lets these through without a session. /api/auth/setup GET only says whether the first Admin exists.
  NO_LOGIN: [/^\/api\/auth\/(login|setup|me)$/],
  // TIMESHEETS (Alex, review-only weekly timesheets): guardTimesheetViewer(); /api/queries is only ever this login's own.
  // /api/messages/unread answers a plain { unread: 0 } to logins that don't chat (so the nav can ask for any login).
  // The labour hire hours (/api/timesheets/labour-hire, 11 Nov 2026) are NOT this login's - left out of its pattern on
  // purpose, so the matrix proves they refuse it.
  TIMESHEETS: [/^\/api\/auth\//, /^\/api\/timesheets(\/(?!labour-hire(\/|$))|$)/, /^\/api\/queries$/, /^\/api\/messages\/unread$/],
  // DIRECTOR logins: the Directors screen, plus what it reads (findings, own queries, Xero mirror, info requests,
  // controlled changes to approve, lessons). Everything in Operations refuses them.
  DIRECTOR: [/^\/api\/auth\//, /^\/api\/directors(\/|$)/, /^\/api\/findings(\/|$)/, /^\/api\/queries$/, /^\/api\/xero(\/|$)/,
    /^\/api\/info-requests(\/|$)/, /^\/api\/changes(\/|$)/, /^\/api\/lessons(\/|$)/, /^\/api\/messages(\/|$)/, // + office chat (27 Oct)
    /^\/api\/push$/], // its own phone alerts for the Monday "waiting on you" (10 Nov 2026, checks/79-directors-waiting.mjs)
  // ACCOUNTS (Victoria): the Accounts screen and the invoices inbox; compliance records; the Xero mirror; own queries;
  // purchases; her own phone alerts (/api/push, since 26 Oct); office chat (/api/messages, 27 Oct).
  // Timesheets, view + export (2 Nov 2026): the new GET routes are /api/accounts/timesheets and
  // /api/accounts/timesheets/export - inside the /api/accounts pattern below, so nothing is added here. The Operations
  // /api/timesheets routes are deliberately NOT on this list: the matrix proves they still refuse ACCOUNTS.
  ACCOUNTS: [/^\/api\/auth\//, /^\/api\/accounts(\/|$)/, /^\/api\/invoice-inbox(\/|$)/, /^\/api\/compliance\/(workers|documents)(\/|$)/,
    /^\/api\/xero(\/|$)/, /^\/api\/queries$/, /^\/api\/purchases$/, /^\/api\/info-requests(\/|$)/, /^\/api\/push$/,
    /^\/api\/messages(\/|$)/,
    /^\/api\/history$/], // change history (keep forever, 10 Nov 2026): accounts read their calendar's / inbox's only - 76-keep-forever
  // COORDINATOR (Alex, 2 Nov 2026, Ilies "approve phase 1"): his own screen - timesheets (not the export), sign-ins,
  // Day Review with its site logs / dockets / photos, the calendar (+ the project list it reads), the Hire register
  // (type=HIRE only, money-free) with its alerts and site checks, tools / toolboxes / faults, his own purchase
  // requests, office chat, the site & safety documents, his own queries. checks/63-coordinator.mjs looks closer.
  // + the labour hire hours, view and export (Ilies, 11 Nov 2026 - checks/82-labour-hire-timesheet.mjs).
  // + the calendar's project spans (/api/calendar/spans, 12 Nov 2026 - the same guard as /api/calendar; checks/84-calendar-spans.mjs).
  // + Message at sign-in (/api/attendance/messages, 23 Nov 2026 - he writes them, as "Not in today"; checks/102-signin-messages.mjs).
  // + the Sign-ins page's Phones list, view only (/api/attendance/phones GET, 30 Nov 2026 - the Sign-ins page's own guard;
  //   releasing a phone is Manager / Admin only; checks/117-phone-lock.mjs).
  // + calendar events (/api/calendar/events, 1 Dec 2026 - he adds and changes them; checks/119-calendar-events.mjs) and "New
  //   jobs to set up" read-only (/api/calendar/handover, 1 Dec 2026; checks/120-handover-folders.mjs).
  COORDINATOR: [/^\/api\/auth\//, /^\/api\/timesheets$/, /^\/api\/timesheets\/labour-hire(\/export)?$/, /^\/api\/attendance(\/messages|\/phones)?$/, /^\/api\/day-review$/, /^\/api\/day-review\/dockets$/,
    /^\/api\/day-review\/site-logs(\/photo|\/before-after)?$/, /^\/api\/calendar(\/spans|\/events|\/handover)?$/, /^\/api\/projects$/, /^\/api\/resources$/,
    /^\/api\/hire-(alerts|checks)$/, /^\/api\/tools$/, /^\/api\/toolboxes$/, /^\/api\/tool-issues$/, /^\/api\/stock-takes$/, /^\/api\/purchases$/,
    /^\/api\/messages(\/|$)/, /^\/api\/documents(\/|$)/, /^\/api\/queries$/, /^\/api\/inventory$/,
    /^\/api\/bins$/, // bins out and picked up, view only (23 Nov 2026, guardOrCoordinator; checks/99-bins.mjs)
    /^\/api\/bins\/tipper-loads$/, // tipper loads, view only - the same walls as bins (27 Nov 2026, guardOrCoordinator; checks/112-tipper-loads.mjs)
    /^\/api\/push$/, // his own phone alerts - client's bin delivered (Ilies, 23 Nov 2026; checks/99-bins.mjs)
    /^\/api\/findings\/card$/, // his money-free "For you" card (LCI Stage 1, 25 Nov 2026; checks/107-lci-stage1.mjs)
    /^\/api\/variations\/drafts$/, // "Unsigned drafts", read only - the owner and him (14 Dec 2026, guardUnsignedDrafts; checks/108-variation-dockets.mjs)
    /^\/api\/variations\/office\/variation$/, // the office docket form - the owner and him (Ilies, 16 Dec 2026: "no supoervisors. come from office (alex r)"; guardUnsignedDrafts; checks/128-variation-office-draft.mjs)
    /^\/api\/variations$/, // variation / day dockets + his "Variations to price" card (25 Nov 2026, guardVariations; checks/108-variation-dockets.mjs)
    /^\/api\/site-documents(\/(records|topic))?$/, // site documents: plans, SWMS + register, pre-starts, toolbox talks, topic of the week (25 Nov 2026, guardSiteDocs; checks/109-site-documents.mjs)
    /^\/api\/directors\/incidents$/, // every incident report, read + update (Ilies, 9 Dec 2026: "Yes, Alex, to have full access of those incident reports"; guardIncidentReaders / guardIncidentEditors; checks/109-site-documents.mjs) - signing links stay the owner's
    /^\/api\/site-documents\/signoff(\/flags)?$/, // SWMS sign-off tab + the board mark (8 Dec 2026, guardSiteDocs; checks/122-swms-signoff.mjs)
    /^\/api\/jobs$/, /^\/api\/board\/check$/, // the live board (Ilies, 6 Dec 2026: "Yes, Alex, live board"); /api/resources with no type is its pool (checks/63-coordinator.mjs)
    // + since 10 Dec 2026 (Ilies: "unrestricted access to allocations" - board tools, Completed, close a day, money): the Completed
    // page, Day Review's close (re-open stays an Admin's), the board's ticket flags, a Job's / Project's history (checks/63-coordinator.mjs).
    /^\/api\/jobs\/completed$/, /^\/api\/day-close$/, /^\/api\/compliance\/flags$/, /^\/api\/history$/,
    /^\/api\/board-drafts(\/(summary|options))?$/, // his drafts of a day's board (2 Dec 2026) - switched off 9 Dec 2026 (Ilies: "remove his board draft tab"): 503 for him unless BOARD_DRAFTS=on (checks/121-board-drafts.mjs)
    /^\/api\/receipts$/, /^\/api\/tip-rates$/, // tip dockets only, with $ (Ilies approved 25 Nov 2026, guardTipsOrManager; checks/110-coordinator-tips.mjs)
    /^\/api\/faults(\/(checks|flags|today))?$/], // vehicle & plant faults + pre-start checks (8 Nov 2026, guardFaults; checks/74-prestart.mjs) + "Pre-starts today" (23 Nov 2026, 101-prestart-today)
  // Both: the yard stock take list (/api/stock-takes, Yard Stage B 4 Nov 2026 - Tools access; checks/71-stock-take.mjs)
  // and the consumables inventory (/api/inventory, Yard Stage C 4 Nov 2026 - Tools access; checks/72-inventory.mjs).
  // YARD (the yard computer downstairs, Ilies 4 Nov 2026): the yard jobs (/api/yard/*, guardOrYard), the Tools register,
  // toolboxes and faults (guardTools, the coordinator's tools access), its own phone / desktop alerts (/api/push), and
  // what every login may ask (/api/queries = only its own; /api/messages/unread = { unread: 0 } as it doesn't chat).
  // Nothing else of Operations - no board, Tracking, Hire, purchases, timesheets, sign-ins, chat, documents, Assistant,
  // Directors or Accounts. checks/69-yard-role.mjs looks closer.
  YARD: [/^\/api\/auth\//, /^\/api\/yard(\/|$)/, /^\/api\/tools$/, /^\/api\/toolboxes$/, /^\/api\/tool-issues$/, /^\/api\/stock-takes$/, /^\/api\/push$/,
    /^\/api\/queries$/, /^\/api\/messages\/unread$/, /^\/api\/inventory$/,
    /^\/api\/faults(\/(checks|flags|today))?$/], // vehicle & plant faults + pre-start checks (8 Nov 2026, guardFaults; checks/74-prestart.mjs) + "Pre-starts today" (23 Nov 2026, 101-prestart-today)
};

// Routes that answer ANY signed-in login with a redirect back into the app: the owner-only Xero connect / callback
// refuse a non-owner by sending them back to Accounts data with the reason. The matrix counts a same-site redirect
// from these as a refusal, and FAILS one that points at any other host (e.g. Xero's sign-in).
export const REFUSE_BY_REDIRECT = [/^\/api\/directors\/xero\/(connect|callback)$/];

// AUDIT EXCEPTIONS - npm audit advisories the release owner has accepted, keyed by package + GHSA id (lib/audit.mjs).
// Only an exact match passes, and only while the exception is active: anything new or worse FAILS, and from the expiry
// date (or the event named) the exception stops applying. Add one only with a record in docs/security/EXCEPTIONS.md.
export const AUDIT_EXCEPTIONS = [
  {
    id: "EX-001", // docs/security/EXCEPTIONS.md on main 33e8ec7 - accepted by Ilies (owner), 27 Oct 2026;
    // the minimatch / exceljs entries added 1 Nov 2026 (EXCEPTIONS.md EX-001 "minimatch addition", AUD-001)
    expires: "2027-01-25", // Sydney date; from this day on it no longer applies
    endsAtNextMajor: 16, // or at the Next.js 16 upgrade, whichever comes first
    entries: [
      // postcss <= 8.5.22, only the copy nested in next (build-time CSS).
      { pkg: "postcss", maxSeverity: "high", effectsWithin: ["next"], nodes: [/^node_modules\/next\/node_modules\/postcss$/],
        ghsa: { "GHSA-qx2v-qp2m-jg93": "moderate", "GHSA-6g55-p6wh-862q": "high", "GHSA-fxqj-rqcc-2cmp": "moderate", "GHSA-r28c-9q8g-f849": "high" } },
      // next (moderate) - only as the parent of that postcss.
      // next, source-map-js and uuid are pinned to their one install path and to what may depend on them, like exceljs
      // (OBS-2, Ilies 1 Nov 2026: "pin the other three packages like N-1").
      { pkg: "next", maxSeverity: "moderate", via: ["postcss"], effectsWithin: [], nodes: [/^node_modules\/next$/] },
      { pkg: "source-map-js", maxSeverity: "high", ghsa: { "GHSA-68fv-2mgg-jv7q": "high" }, effectsWithin: [], nodes: [/^node_modules\/source-map-js$/] },
      // Dev dependencies only today (not in the gated --omit=dev audit); listed because EX-001 names it.
      { pkg: "postcss-selector-parser", maxSeverity: "moderate", ghsa: { "GHSA-rj75-hqrm-r3gf": "moderate" } },
      // uuid < 11.1.1, only through exceljs (which calls v4 only).
      { pkg: "uuid", maxSeverity: "moderate", effectsWithin: ["exceljs"], ghsa: { "GHSA-w5hq-g745-h8pq": "moderate" }, nodes: [/^node_modules\/uuid$/] },
      // exceljs itself: a top-level dependency that nothing else depends on, installed in one place (N-1, 1 Nov 2026).
      { pkg: "exceljs", maxSeverity: "moderate", via: ["uuid", "archiver"], effectsWithin: [], nodes: [/^node_modules\/exceljs$/] },
      // minimatch < 11.0.1, only through exceljs 4.4.0 (archiver 5 / unzipper -> glob 7). Every entry below is pinned
      // to today's parents and install paths, so minimatch, glob or any of these reached from outside exceljs FAILS.
      { pkg: "minimatch", maxSeverity: "moderate", effectsWithin: ["glob", "readdir-glob"], ghsa: { "GHSA-g3hv-75wg-m249": "moderate" },
        nodes: [/^node_modules\/minimatch$/, /^node_modules\/readdir-glob\/node_modules\/minimatch$/] },
      // GHSA-c6wh-w8c3-cv3g (glob's absolute `ignore` with braces in root / cwd): added 9 Dec 2026, Ilies accepted
      // ("approve, do it") - the app never calls glob; archiver uses it only in archiver.glob / directory (unused).
      // unzipper is overridden to 0.12.5 the same day (package.json overrides), so fstream / rimraf / its glob are gone.
      { pkg: "glob", maxSeverity: "moderate", via: ["minimatch"], effectsWithin: ["archiver-utils", "rimraf"],
        ghsa: { "GHSA-c6wh-w8c3-cv3g": "moderate" },
        nodes: [/^node_modules\/archiver-utils\/node_modules\/glob$/, /^node_modules\/fstream\/node_modules\/glob$/, /^node_modules\/zip-stream\/node_modules\/glob$/] },
      { pkg: "readdir-glob", maxSeverity: "moderate", via: ["minimatch"], effectsWithin: ["archiver"], nodes: [/^node_modules\/readdir-glob$/] },
      { pkg: "archiver-utils", maxSeverity: "moderate", via: ["glob"], effectsWithin: ["archiver", "zip-stream"],
        nodes: [/^node_modules\/archiver-utils$/, /^node_modules\/zip-stream\/node_modules\/archiver-utils$/] },
      { pkg: "zip-stream", maxSeverity: "moderate", via: ["archiver-utils"], effectsWithin: [], nodes: [/^node_modules\/zip-stream$/] },
      { pkg: "archiver", maxSeverity: "moderate", via: ["archiver-utils", "readdir-glob", "zip-stream"], effectsWithin: ["exceljs"], nodes: [/^node_modules\/archiver$/] },
      { pkg: "rimraf", maxSeverity: "moderate", via: ["glob"], effectsWithin: [], nodes: [/^node_modules\/fstream\/node_modules\/rimraf$/] },
      // GHSA-rfgr-cjwv-66j6 (semver ReDoS in range parsing): added 16 Dec 2026, Ilies accepted ("yes accept semver exception").
      // Production path only next -> sharp -> semver 7.8.5 (sharp compares its own fixed libvips version strings; the image
      // optimiser is refused in middleware). Nothing user-supplied reaches semver. Pinned to that one install path.
      { pkg: "semver", maxSeverity: "moderate", ghsa: { "GHSA-rfgr-cjwv-66j6": "moderate" }, effectsWithin: [], nodes: [/^node_modules\/semver$/] },
    ],
  },
];

// Single results that look like failures but are correct.
export const EXPECTED_NOTES = [
  "/api/users answers 403 to a Manager (only Admins manage logins) - the smoke check expects 403 there, not 200.",
  "/estimating is ADMIN only: a Manager or Director gets 403 (the proxy never forwards the server keys).",
  "Pages are client-gated: a one-page login (TIMESHEETS / ACCOUNTS / DIRECTOR / COORDINATOR / YARD) gets the page shell (200) and is sent home by AppFrame; the DATA behind it is refused by the API (403). The access matrix checks the APIs.",
  "/api/directors/xero/connect and /callback answer a non-owner with a 307 back into the app (refusal by redirect, see REFUSE_BY_REDIRECT).",
  "Xero 'Refresh now' as accounts answers 4xx on the test copy (no Xero keys) - anything but 401/403 is right.",
  "Production benchmarks report estimatingDown on the copy - ESTIMATING_URL points at a closed port on purpose.",
];
