# Fleetlog (truck GPS) - READ ONLY

Approved by Ilies on 9 Dec 2026 ("Fleet Log will allow us to confirm truck time, so the drivers timesheets"). The
rules are in CLAUDE.md, "Fleetlog (truck GPS), READ ONLY - the constitution". They are absolute: GET only, one host
(`api.fleetlog.com.au`), allow-listed paths, never a change in Fleetlog, the token only in the server's `.env`.

## What it does

- Every night from **3am Sydney** (after the 1:30 backup, Xero at 2am and the document index at 2:30am) the server
  reads yesterday's and the day before's trips from Fleetlog again (late uploads), plus any older day of the last 7
  not yet final (a day is final once read 24 h after it ended, with no unreadable rows). A Manager or Admin
  can press **Refresh now** (Sign-ins page -> Fleetlog panel) at most every 15 minutes - that reads today so far.
- Fleetlog vehicles are matched to our trucks by rego (exactly one truck with that rego). The office can set a vehicle
  to a truck, or "not one of our trucks", on the panel.
- Each truck-QR sign-in gets a mark beside it on **Sign-ins**, **Timesheets** and accounts' **Timesheets** view:
  - **Confirmed by Fleetlog** - the truck's first trip started and its last trip ended within 15 minutes of the
    sign-in and sign-out;
  - **Check: Fleetlog truck on 6:40 am - off 3:10 pm** - one end is out by more than 15 minutes;
  - **No Fleetlog trips** - the day was read and the truck didn't move;
  - **Fleetlog data unclear** - Fleetlog sent rows for that day that couldn't be read (counted on the panel), so "no
    trips" can't be said;
  - **Fleetlog: truck on 6:40 am (no sign-out yet)** - still signed in.
  On a day with unreadable rows, a Check or a still-signed-in mark ends " (Fleetlog data unclear)" - the missing part
  could be in the rows that couldn't be read (FL-011). Confirmed by Fleetlog stays as it is.
  Two drivers on one truck in a day share its trips by time. No mark = the truck isn't linked or the day hasn't been
  read yet.
- **Information only.** It never changes a sign-in, timesheet, JobActual, hours, cost or an approved week. Corrections
  stay the office's, with a reason, as today.
- Who sees it: Managers and Admins (panel, Refresh, the marks); accounts (the marks on their timesheets view only).
  Never the coordinator, the yard, viewers, the TIMESHEETS login, directors' pages, a site link, the Operations
  Assistant or any AI tool - the Operations AI (Building Agent) login is refused too. The one exception (Ilies, 9 Dec
  2026, option 2): the lead building agent (Claude) may look at the Fleetlog panel in Ilies's own signed-in pane when he
  asks, to check the setup or sort out a vehicle - nothing it sees is stored, logged or copied anywhere.
- Kept: trip start / end time, start / end address, km, drive and idle time. No coordinates, no Fleetlog driver.
  Nothing is deleted.

## Setting it up (Ilies)

1. In Fleetlog (old.fleetlog.com.au) -> **Account Settings** -> **Personal tokens**, make a token. Copy it. (Don't paste
   it anywhere else - not in chat, a file or an email.)
2. On the laptop, in Windows PowerShell, from the Operations folder - first put the helper where only root can change it
   (cmd's `<` sends the file byte for byte, like the intake relay):

   ```
   cmd /c "ssh -i %USERPROFILE%\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 sudo install -o root -g root -m 700 /dev/stdin /root/set-fleetlog-token.sh < scripts\server\set-fleetlog-token.sh"
   ```

3. Then send the token from the clipboard (it goes in on the script's input - never as an argument):

   ```
   Get-Clipboard | ssh -i $env:USERPROFILE\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 sudo bash /root/set-fleetlog-token.sh
   ```

   It keeps a copy of the old `.env` in `/root/env-history/`, writes `FLEETLOG_TOKEN` (mode 600, owner `operations`),
   restarts Operations (a few seconds - do it outside site hours) and prints `set` with a fingerprint (the first 8
   characters of the token's sha256). It never prints the token.
4. **Straight after, clear the clipboard** (FL-004) - the token is still on it:

   ```
   Set-Clipboard -Value $null
   ```

   If Windows clipboard history is on, press **Win+V** and delete the token's entry there too (the "..." on the entry ->
   Delete). Better still, keep clipboard history and "Sync across your devices" switched off (Settings -> System ->
   Clipboard), so the token is never kept or sent anywhere.
5. Open Sign-ins -> Fleetlog panel -> **Refresh now**. Check the vehicle list: every truck should be linked "by rego";
   set any that aren't.

Rotate the token: make a new one in Fleetlog, repeat steps 3 and 4, then delete the old one in Fleetlog.

**A read-only Fleetlog login removes the main risk.** The token belongs to an Admin Fleetlog login (accepted risk, 9 Dec
2026): if it ever leaked, it could change Fleetlog data. If Fleetlog offers a read-only login (or a read-only token),
make the token from that login instead - nothing else here changes.

## Switching it off

- Kill switch: add `FLEETLOG=off` to `/srv/operations/app/.env` and restart `operations` - no Fleetlog call at all; the
  marks already worked out stay readable.
- Or remove the `FLEETLOG_TOKEN` line (and delete the token in Fleetlog).

## What it never does

- Never sends anything but GET; never any path but `vehicles`, `vehicles/positions`, `vehicles/{id}`,
  `vehicles/{id}/position`, `trips`, `trips/{id}`, `trips/{id}/coordinates`, `usage` (it only uses `vehicles` and
  `trips`); never another host; never follows a redirect. Refused in code before any network call
  (`src/lib/fleetlog/client.ts`), proved by `npm test` and release check `125-fleetlog`.
- Never changes a vehicle, odometer, driver, trip, place, user or webhook in Fleetlog; never makes webhooks (the server
  pulls) or token calls.
- Never shows the token, a Fleetlog error body or headers anywhere - only an error TYPE (e.g. `UNAUTHORIZED`,
  `RATE_LIMITED`).

## Limits

Fleetlog allows 5000 requests a month. The app stops itself at **3000 a month** and 80 a run (both in
`src/lib/fleetlog/rules.ts`); the count is kept per run (`FleetlogRun.requests`) and shown on the panel. On a 429 it
waits 5 seconds and tries again (twice at most). A normal night is about 2-3 requests.

Note: Fleetlog's docs list usage as `applications/usage`, which isn't on the constitution's path list, so the app counts
its own requests and never calls it. Using it would need Ilies's approval first (rule 6).

## Before Fleetlog times are used for pay

Drivers' workplace-surveillance notice (NSW) must cover using tracking to confirm hours (constitution, accepted risk).
