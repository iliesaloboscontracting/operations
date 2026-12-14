// Runs once when the server starts. Background check (21 Oct 2026): every
// minute, re-alert Ilies's phone about Urgent site requests still unopened,
// send any request reminders that have come due, alert supervisors 15
// minutes before their shift starts and at the finish when crew are still
// signed in (2 Dec 2026), and pilot
// supervisors at 19:00 when a job has no daily log.
// The runtime check must be written exactly like this so the Node-only code
// is left out of the edge build.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { realertUnopenedUrgent } = await import("./lib/requestAlerts");
    const { alertDueReminders } = await import("./lib/requestReminders");
    const { remindAtFinish } = await import("./lib/signOutReminders");
    const { alertShiftStart } = await import("./lib/shiftStartAlert");
    const { swmsSignTick } = await import("./lib/siteDocs/signoffStore");
    const { remindUnsignedDrafts } = await import("./lib/variations/draftReminder");
    const { recordWeeklySnapshot } = await import("./lib/insights/snapshot");
    const { runFindings } = await import("./lib/findings/store");
    const { nightlyXeroSync } = await import("./lib/xero/live/service");
    const { remindDailyLogs } = await import("./lib/dailyLog/reminders");
    const { expireProposals } = await import("./lib/changes/store");
    const { readWaiting } = await import("./lib/receipts/runner");
    const { tipTick } = await import("./lib/receipts/tipStore");
    const { alertAccountsDue } = await import("./lib/accounts/store");
    const { nightlyDocIndex } = await import("./lib/docsearch/service");
    const { eveningBoardCheck } = await import("./lib/boardGuard/store");
    const { signInAlertsTick } = await import("./lib/signinAlerts");
    const { remindUnconfirmedPosters } = await import("./lib/confirmReminders");
    const { mondayWaitingTick } = await import("./lib/directorsWaiting/store");
    const { abortStaleMultipart } = await import("./lib/media/protocol");
    const { watchBucketUsage } = await import("./lib/media/usage");
    const { backupWatchTick } = await import("./lib/backupWatchTick");
    const { handoverTick } = await import("./lib/handover/store");
    const { nightlyFleetlogPull } = await import("./lib/fleetlog/store");
    const { coordinatorBoardTick } = await import("./lib/coordinatorBoardAlerts/store");
    setInterval(() => {
      // Xero (read-only, G3): once a day from 2am Sydney, after the backup. Does nothing until set up and connected.
      nightlyXeroSync().catch((e) => console.error("xero nightly", e instanceof Error ? e.message : "failed"));
      // Document search (LCI phase 6): once a day from 2:30am Sydney, after the backup and Xero. Does nothing until
      // Microsoft Graph is set up; DOC_SEARCH=off stops it.
      nightlyDocIndex().catch((e) => console.error("document index", e instanceof Error ? e.message : "failed"));
      // Director Insights: this week's KPI snapshot, if not taken yet (looks at most hourly).
      recordWeeklySnapshot().catch((e) => console.error("director snapshot", e));
      // Findings (Phase 2): signals -> stored findings, at most every 30 min, never two at once.
      runFindings().catch((e) => console.error("findings run", e));
      realertUnopenedUrgent().catch((e) => console.error("re-alert check", e));
      // Ilies's reminders on non-urgent requests (23 Oct 2026).
      alertDueReminders().catch((e) => console.error("reminder check", e));
      // Supervisors (2 Dec 2026): 15 min before the start, "Good morning <First> - <site> starts at <start>." once per job per
      // link (SHIFT_START_ALERT=off stops it); at the finish, crew still signed in (SIGNOUT_REMINDER=off stops it).
      alertShiftStart().catch((e) => console.error("shift start alert", e instanceof Error ? e.message : "failed"));
      remindAtFinish().catch((e) => console.error("sign-out reminder check", e instanceof Error ? e.message : "failed"));
      // SWMS sign-off (8 Dec 2026): from 5pm for tomorrow's board and from 6am for today's, people booked on a site who
      // haven't signed its current SWMS - the owner, that day's supervisors and the person's own link, once per person +
      // version + window (every 5 min at most). SWMS_SIGN_ALERTS=off stops it.
      swmsSignTick().catch((e) => console.error("swms sign alerts", e instanceof Error ? e.message : "failed"));
      // Variation docket drafts (Ilies, 14 Dec 2026): 3 days after the last save with no client's signature, one reminder to
      // whoever can finish it, 7am to 5pm (every 5 min at most). VARIATION_DRAFT_REMINDER=off stops it.
      remindUnsignedDrafts().catch((e) => console.error("variation draft reminders", e instanceof Error ? e.name : "failed"));
      // Supervisors on the Daily log (every one with DAILY_LOG_PILOT_LINKS=all): no log by 19:00 (Task K). Off when it's empty.
      remindDailyLogs().catch((e) => console.error("daily log reminder check", e));
      // Controlled changes (LCI phase 4): proposals not decided in time expire. Nothing is pushed.
      expireProposals().catch((e) => console.error("change proposal expiry", e));
      // Receipts (R2): read any receipt / odometer photo still waiting. Off with RECEIPT_READING=off.
      readWaiting().catch((e) => console.error("receipt reading", e instanceof Error ? e.message : "failed"));
      // Receipts (R3): every ten minutes, late tip dockets meet their invoices and dockets meet their trucks.
      tipTick().catch((e) => console.error("tip matching", e instanceof Error ? e.message : "failed"));
      // Accounts calendar (26 Oct 2026): one phone alert per due date to the accounts login.
      alertAccountsDue().catch((e) => console.error("accounts due-date alerts", e));
      // Allocation guard (2 Nov 2026): 7pm-11pm, tomorrow's sheet changed after it went out, or an earlier day changed
      // after it went out - one phone alert each, to whoever sent it.
      eveningBoardCheck().catch((e) => console.error("board evening check", e instanceof Error ? e.message : "failed"));
      // The coordinator changed the live board (9 Dec 2026, Ilies: "just let me know when alex has made changes to the
      // board so theres no cross over"): the owner only - the first change to a board day straight away, then at most one
      // alert a day every 10 minutes ("made N more changes"). Read from BoardEdit; COORDINATOR_BOARD_ALERTS=off stops it.
      coordinatorBoardTick().catch((e) => console.error("coordinator board alerts", e instanceof Error ? e.message : "failed"));
      // Sign-in gaps (2 Nov 2026, fixes 2c / 3 / 5a): yesterday's open sign-ins at 7am, no way to sign in tomorrow at
      // 3pm, crew not signed in an hour after the start. Once each; kill switches in lib/signinAlerts.ts.
      signInAlertsTick().catch((e) => console.error("sign-in alerts", e instanceof Error ? e.message : "failed"));
      // Poster sign-ins still to confirm (10 Nov 2026): 3:30pm (a night shift: 30 min after its finish), once per job,
      // to the job's supervisor link. CONFIRM_REMINDER=off stops it.
      remindUnconfirmedPosters().catch((e) => console.error("confirm reminder", e instanceof Error ? e.message : "failed"));
      // Directors (10 Nov 2026): Monday 8am-noon Sydney, one phone alert per director with something waiting on them
      // ("N things waiting on you"), once a week. DIRECTOR_WAITING_REMINDER=off stops it.
      mondayWaitingTick().catch((e) => console.error("directors waiting reminder", e instanceof Error ? e.message : "failed"));
      // Large uploads (10 Nov 2026): at most every 30 min, an unfinished multipart upload to the media bucket older than
      // 24 h is ABORTED (the bucket has no lifecycle rules) - never a finished object, never a record (the MediaObject
      // row stays). OFF by default - it runs only with MEDIA_ABORT_STALE=on (awaiting Ilies's approval); never while the bucket isn't set up.
      abortStaleMultipart().catch((e) => console.error("media abort stale", e instanceof Error ? e.message : "failed"));
      // PS-043 (11 Nov 2026): once a Sydney day, the media bucket's usage (every version, unfinished uploads) against what
      // was recorded - one Admin push if it's more or a checked upload has an extra version. Read-only. MEDIA_USAGE_WATCH=off.
      watchBucketUsage().catch((e) => console.error("media usage watch", e instanceof Error ? e.message : "failed"));
      // Backup failure alert (30 Nov 2026): from 7am Sydney, once a day, the nightly backups' status files - missing,
      // not ok or over 26 h old pushes the owner only, once a day per backup. BACKUP_ALERTS=off stops it.
      backupWatchTick().catch((e) => console.error("backup watch", e instanceof Error ? e.message : "failed"));
      // New jobs to set up (1 Dec 2026): the laptop task drops the hand-over folder scan in the inbox; read it again only
      // when the file changed (a stat a minute). Read-only on the inbox. HANDOVER_SYNC=off stops it.
      handoverTick().catch((e) => console.error("handover sync", e instanceof Error ? e.message : "failed"));
      // Fleetlog (truck GPS), READ ONLY (9 Dec 2026): from 3am Sydney once a day (after the 1:30 backup, Xero at 2am and
      // the document index at 2:30am), yesterday's trips plus any of the 7 days before not read in full - GET only,
      // through lib/fleetlog/client.ts. Nothing without FLEETLOG_TOKEN; FLEETLOG=off stops it. The error's NAME only.
      nightlyFleetlogPull().catch((e) => console.error("fleetlog nightly", e instanceof Error ? e.name : "failed"));
    }, 60_000);
  }
}
