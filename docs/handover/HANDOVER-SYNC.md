# Hand-over folder sync ("New jobs to set up") - runbook

Ilies approved this on 1 Dec 2026: "the calender should also be in sync with the projects folder". The folder is
SharePoint's **Hand over (Operations ready)** and the connection is a **laptop daily task**.

## What it is, in plain words

When a job is won, the office makes a folder for it in SharePoint "Hand over (Operations ready)" (for example
`prestons 09.10` or `15.11 - WW Calwell - ACT`) with the quote and pre-start documents. The calendar now shows a
**"New jobs to set up (N)"** card listing those folders that nobody has dealt with yet, so a won job can't be missed.

1. The laptop already has the folder synced by OneDrive at
   `C:\Users\ilies\OneDrive - Lobos Demolition\Shortcuts\Management - Hand over (Operations ready)\`.
2. A scheduled task on the laptop runs `scripts/laptop/handover-scan.ps1`. It lists the sub-folders, when each last
   changed, and the **names** of the files in them. It never opens or uploads a file. It never writes to OneDrive.
3. It copies that list (one small JSON file, at most 512 KB) to the server over the **existing** ssh key, into
   `/srv/operations/handover-inbox/handover-latest.json` (owner `operations`, mode 600).
4. The app reads that file when it changes (a check a minute, and whenever the card is opened). Each folder becomes one
   row on the card. Nothing is created in Operations by itself.
5. On the card a Manager or Admin picks one of:
   - **Set up project** - opens the normal "Add project" form with the folder's name and the quote number (when the
     file names show exactly one) filled in. Nothing is made until they press Create. The folder is then marked
     set up, linked to the new project.
   - **Already set up** - link it to an existing project (the card suggests one when a project has the same quote or
     job number, or a matching place name).
   - **Not a job** - with a reason.
   The coordinator sees the card read-only. Every decision is kept (who, when, why) and can be undone ("Put back on
   the list"). A folder that is removed from SharePoint is never deleted here - it shows "no longer in the folder".

No new secret, no new public address, no new outbound connection. Folder and file names are treated as untrusted text:
checked strictly (characters, lengths, counts), any amount taken out, shown as plain words only.

Kill switch: `HANDOVER_SYNC=off` in the server's `.env` (the card disappears, the inbox isn't read, decisions answer 503).

## One-time setup (the lead, at deploy)

### 1. The inbox folder on the server

```bash
ssh -i ~/.ssh/lobos_ops_lightsail ubuntu@52.64.25.179
sudo install -d -o operations -g operations -m 700 /srv/operations/handover-inbox
stat -c '%U %G %a' /srv/operations/handover-inbox   # expect: operations operations 700
```

The app reads `HANDOVER_INBOX_DIR` if set; the default is `/srv/operations/handover-inbox`, so nothing goes in `.env`.
The inbox holds only the latest scan (names, no file contents). It doesn't need to be in the backup: the next scan
rebuilds it, and the decisions live in the database.

### 2. Try the scan on the laptop first (no ssh)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\ilies\Documents\operations\scripts\laptop\handover-scan.ps1" -DryRun
```

It prints `dry run: <N> folders, <bytes> bytes -> ...\AppData\Local\OperationsHandover\handover-latest.json`.

### 3. One real run by hand

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\ilies\Documents\operations\scripts\laptop\handover-scan.ps1"
Get-Content "$env:LOCALAPPDATA\OperationsHandover\handover-scan-log.txt" -Tail 3
```

Expect `OK sent <N> folders, <bytes> bytes`. Then on the server:

```bash
sudo ls -l /srv/operations/handover-inbox/    # handover-latest.json, operations operations, -rw-------
```

Open the calendar: the card shows the folders and "Last sync from the laptop".

### 4. The scheduled task (the lead creates it after Ilies's OK - CLAUDE.md "Persistence")

Name **Operations Hand-over Scan**. It runs **as Ilies, only when he is logged on** - OneDrive syncs the folder in his
session, and the script uses his own `~\.ssh\lobos_ops_lightsail` and `known_hosts` (unlike the backup task, it does
not run as SYSTEM, so no key copy is needed). Daily at 6:00am, then every 2 hours through the day; a run missed while the
laptop was asleep or off starts when it's available. Each run sends a fresh scan - repeats are harmless.

Paste into a normal (not elevated) PowerShell:

```powershell
$taskName = "Operations Hand-over Scan"
$script = "C:\Users\ilies\Documents\operations\scripts\laptop\handover-scan.ps1"
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Daily -At 6:00AM
$trigger.Repetition = (New-ScheduledTaskTrigger -Once -At 6:00AM -RepetitionInterval (New-TimeSpan -Hours 2) -RepetitionDuration (New-TimeSpan -Hours 16)).Repetition
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -DontStopOnIdleEnd -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 15) -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "Sends the names of the SharePoint Hand over (Operations ready) folders to Operations (docs/handover/HANDOVER-SYNC.md)"
```

Check: `Get-ScheduledTaskInfo "Operations Hand-over Scan"` (LastTaskResult 0 after a run). To stop it:
`Disable-ScheduledTask "Operations Hand-over Scan"`.

## How it behaves

- The script: fixed paths only (source folder, server, key, inbox - no input). Sub-folders only (files at the top
  level are ignored), at most 500 folders, file names up to 100 per folder (a folder's total is still counted, up to
  5,000), names over 200 characters left out. UTF-8 without a byte-order mark, LF, every non-ASCII character escaped.
  If the file would be over 512 KB the name lists are cut down until it fits. The copy goes in with
  `sudo install -o operations -g operations -m 600 /dev/stdin .../.incoming.json`, then `mv` into place, so the app
  never sees half a file. No connection (ssh exit 255, often Wi-Fi after sleep) is retried a minute apart, 10 tries.
  The log (`%LOCALAPPDATA%\OperationsHandover\handover-scan-log.txt`, last 500 lines) has counts and ssh's exit code
  only.
- The app (`src/lib/handover/`): reads the file only when its size or time changed; a link or folder in its place, a
  file over 512 KB, a wrong shape (`format` must be `handover-scan.v1`), a time in the future or a scan older than the
  last one taken is refused as a whole (a "Last sync" row with the reason code, never the file's text). A single bad
  folder (bad characters, a path, a duplicate) is left out and counted. Quote numbers are read from the names only
  (`26_408`). Each scan is one `HandoverScan` row; decisions are `HandoverFolderEvent` rows (append-only).
- "Last sync from the laptop" turns amber after 3 days - check the task (laptop off, OneDrive signed out, ssh key).

## Who sees what

| Login | Card | Decide |
|---|---|---|
| Admin (incl. the owner), Manager (incl. the Building Agent) | yes | yes |
| Coordinator (Alex) | yes, read-only | no |
| Viewer, Timesheets, Accounts, Director, Yard | no (403) | no |

Release check `120-handover-folders`.
