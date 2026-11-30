# Backups v2: copy only new files (BU-001d)

Ilies's decisions:

- **30 Nov 2026, "approve the backup plan":** 90 days, the add-only mirror, the alerts, and the drill on request. The plan
  is `operations-agent-log/reports/Backups - copy only new files (BU-001d plan, 30 Nov 2026).md`.
- **30 Nov 2026, "yes, add the backup failure alert".**
- **30 Nov 2026, "approve BK-001 to BK-015, move backups to /srv/backups":** the security review's fixes. The backups
  move out of the app's folder, because `/srv/operations/backups` belongs to the `operations` app user, and a root
  script must never work in a folder the app user can change (BK-001).

| Piece | File | Where it runs |
|---|---|---|
| Nightly server backup | `scripts/server/operations-backup-v2.sh` | `/usr/local/bin/operations-backup-v2`, as root, `operations-backup-v2.timer` |
| Restore drill and compare (read only) | `scripts/server/backup-restore-drill.sh` | `/usr/local/bin/operations-backup-drill` |
| Installer (side by side + the move) | `scripts/server/install-backup-v2.sh` | run by the lead |
| Laptop pull + mirror | `scripts/backup-cloud.ps1` | "Operations DB Backup" task (unchanged schedule) |
| Failure alert | `src/lib/backupWatch.ts`, `src/lib/backupWatchTick.ts` | the app's minute tick |

## Where things live (since the install)

| Folder | Owner, mode | Holds |
|---|---|---|
| `/srv/backups` (`$D`) | root, 700 | every backup: `dev-*.db.gz`, the old script's folder tars, the lead's pre-deploy copies, `files/` (the snapshots) |
| `/srv/backup-status` | root, 755, files 644 | `old.json`, `v2.json` (the app reads them, never writes), `v2.enabled` / `*.retired` markers |
| `/srv/operations/backups` | operations (unchanged) | the copies made before the move. **Left exactly as it was.** Removing it needs Ilies's OK |

**Pre-deploy copies (the lead's deploy recipe)** now go to `/srv/backups`, written with sudo, for example:

    sudo sqlite3 -readonly /srv/operations/app/prisma/dev.db ".backup /srv/backups/pre-deploy-$(date +%Y%m%d-%H%M).db"
    sudo tar -czf /srv/backups/estimating-predeploy-$(date +%Y%m%d-%H%M).tar.gz -C /srv/estimating/app data

They keep the old rule: removed after 14 days.

## What v2 makes

In `/srv/backups` (`$D`):

- `dev-<stamp>.db.gz`: the database.
  - SQLite `.backup` with the source opened read-only, then an integrity check, then gzip.
  - Kept **90 days** (14 before). `DB=off` skips it.
  - It refuses if that night's file is already there, and on a failure it removes only what it made itself (BK-009).
- `files/<YYYY-MM-DD>/<area>/`: one snapshot a night of each area: tool-photos, invoice-files, receipt-files,
  compliance-files, purchase-files, sitedoc-files, and `estimating` (from `/srv/estimating/app/data`, without any
  folder called `uploads-tmp`).
  - The copy uses `rsync --link-dest`, so files that haven't changed are hard links to the night before and take no
    extra space.
  - Every snapshot folder is still a complete copy.
  - A second run on the same day makes `<date>_<HHMMSS>`. A snapshot is never replaced.
  - A source folder that is a symlink, or whose real path isn't the configured one, is refused (BK-001).
  - BK-019: the copy runs from inside the folder (`cd -P`), and only while that folder's physical path is still the
    configured one. A folder swapped between the check and the copy fails with "moved or became a link while copying".
- `files/<snapshot>/MANIFEST.tsv`: `path size sha256 mtime inode`, tab-separated, a `#` header line, sorted.
  - The path is relative to the snapshot folder, e.g. `tool-photos/1764400000000-ab12cd34ef56ab78.jpg`.
  - A file name with a tab or a line break can't go in the list. Such a file is still copied, and the log notes it.
- `files/LATEST`: the newest snapshot that has a manifest.
  - **An area that failed that night isn't in it** (BK-015). For that area, use the newest snapshot that has its folder:

        sudo sh -c 'ls -d /srv/backups/files/*/<area>' | tail -n 1

- `files/.canary-old` (dated 2000-01-01) and `files/.canary-empty` (0 bytes) are BK-002's canaries.
  - If one disappears, something is deleting inside `files/`, e.g. an old cleanup rule. The run fails with
    `old-script-deleting-inside-files` and puts the canary back.
- `files/.lock`: one lock for the whole run (BK-009). A second run at the same time does nothing and fails.
- **Retention:**
  - snapshot folders and `dev-*.db.gz` are kept 90 days;
  - never removed: the LATEST snapshot, the newest one, or the newest one holding each area (BK-008);
  - every other file in `$D` keeps the old rule: deleted after 14 days, and empty files too, but only once they're
    over an hour old (BK-004);
  - nothing under `files/` is ever touched by that rule;
  - files are only ever removed with `find ... -execdir rm` (BK-005).
- **Safety checks before anything is written** (BK-001):
  - `$D` and `$D/files` must be real folders, with no symlink anywhere in the path;
  - both must be root's and not group / world writable, and so must `/srv`;
  - otherwise the run fails (`backup-folder-unsafe` / `files-folder-unsafe`) and writes nothing there.

The log line (`journalctl -u operations-backup-v2`) looks like this:

    operations-backup-v2: snapshot=2026-12-01 areas=7/7 files=5321 added=41.2M total=8.3G free=54.9G db=off (20261201-0150)
    operations-backup-v2: ok

- `added` is the size of the files actually copied (new or changed).
- `total` is the backups folder, with hard links counted once.
- Free disk under 20 GB is a failure (`low-disk`). The unit fails, so `systemctl --failed` shows it.
- Under 5 GB at the start, no snapshot is taken.
- The owner's phone also gets an alert the next morning (see "The failure alert").

**The unit is sandboxed** (BK-006):

- `ProtectSystem=strict` with only `/srv/backups` and `/srv/backup-status` writable;
- `PrivateTmp`, `PrivateNetwork`, `PrivateDevices`, `NoNewPrivileges`, `ProtectHome`, `ProtectKernelTunables`,
  `ProtectControlGroups`;
- `TimeoutStartSec=4h`;
- `After=operations-backup.service` (BK-004).

`DB=off` is in a drop-in, `operations-backup-v2.service.d/side-by-side.conf`, which the installer writes only on the
first install and never again (BK-007). The switch-over deletes it.

**Test-only settings:** the folders can be moved from outside only with `OBV2_TEST=1`, which `--self-test` sets for
its own runs (BK-012). `operations-backup-v2 --print-config` shows what it would use.

The laptop, in `OneDrive\Operations-Backups`:

- `files-mirror\<area>\...`: every file the server ever had, **added to, never deleted or overwritten**.
  - If a path's content changes on the server (Estimating's `data/*.json` files do), the new version is saved next to
    the old one as `<name>.<first 8 characters of its sha256>`. The log says `KEPT BOTH`.
  - The newest version of a file is the one whose sha256 is in `files-mirror-manifest.tsv`: the plain name if that
    matches, otherwise `<name>.<sha8>`.
- `files-mirror-index.tsv`: the sha256 of each plain-named mirror file, so files aren't hashed every night.
- `files-mirror-manifest.tsv`: a copy of the last manifest that was mirrored.
- `mirror-done-<snapshot>.txt`: markers, kept 30 days.
- `cloud-dev-*.db.gz` (kept 30 days as before) and, until `-TarsOff`, the folder tars.

Each night the laptop works like this:

1. It reads `LATEST` and that snapshot's manifest from `/srv/backups/files`.
2. It works out which files it doesn't have.
3. It fetches just those, in one `ssh ... sudo tar --hard-dereference` call (BK-010).
4. It reads the tar itself (it never unpacks paths from it).
   - A link entry is never used.
   - Each file's size and sha256 must match the manifest before the file goes into the mirror.
5. Files that fail stay out and are fetched again on the next run.
6. Names Windows can't hold are skipped and logged. That includes the device names CON, PRN, AUX, NUL, COM0-9, LPT0-9,
   COM¹²³, LPT¹²³, CONIN$ and CONOUT$, with any extension (BK-011).

## The failure alert

**The status files.** At the end of every run, each backup writes a status file in `/srv/backup-status/`:

| Script | File |
|---|---|
| the old `operations-backup` (the installer adds this) | `old.json` |
| `operations-backup-v2` | `v2.json` |

    {"name":"v2","ok":false,"finishedAt":"2026-12-01T14:52:02Z","failed":["receipt-files"],"freeGb":54.2}

- The folder is 755 and the files are 644, owned by root. The app user can read them but not write them.
- Each file is written to a temp file, then renamed into place.
- They hold step names only: no paths, no details, no secrets.

**The check** (`src/lib/backupWatch.ts` for the rules, `src/lib/backupWatchTick.ts` from the app's minute tick):

- It runs once a Sydney day, from 7am.
- It alerts when a file is missing, unreadable, `ok:false`, has failed steps, or finished more than 26 hours ago.
- It pushes the **owner only**:

      Last night's backup didn't finish: <steps / not run>. The live app is fine - check the server.

  No paths.
- At most once per Sydney day per backup. The record of what was sent lives in the existing `PhotoCapNotice` table:
  `resourceId "*backup"`, `cap BACKUP_OLD / BACKUP_V2 / BACKUP_DIR`, the day. That's the same once-a-day store the
  media watch uses, so a restart doesn't send it twice.
- The journal also gets `backup watch: <name> <reason>`.

**Which backups are checked:**

| Backup | Checked when |
|---|---|
| `old` | always, unless `old.retired` exists |
| `v2` | once `v2.json` has appeared or the installer's `v2.enabled` marker exists, and not if `v2.retired` exists |

- With no status folder, a dev machine does nothing.
- In production (`NODE_ENV=production`), a missing folder is itself one alert a day.

**Settings:** `BACKUP_ALERTS=off` stops it. `BACKUP_STATUS_DIR` changes the folder (default `/srv/backup-status`).

## Install (side by side, and the move) - the lead

**Order:**

1. the server install (below);
2. then merge to `main`: the laptop's `backup-cloud.ps1` reads `/srv/backups`, so until the install it would find no
   backups;
3. then deploy the app (the alert). Otherwise its 7am check finds no status folder and sends one alert.

Do the install outside 1:20-1:55am. The installer refuses to run while either backup service is running (BK-003).

**1. Send the three scripts and get their sha256s.** In Windows PowerShell, from the Operations folder (the commit
with these files):

    ssh -i $env:USERPROFILE\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 "mkdir -p backup-v2"
    scp -i $env:USERPROFILE\.ssh\lobos_ops_lightsail scripts\server\operations-backup-v2.sh scripts\server\backup-restore-drill.sh scripts\server\install-backup-v2.sh ubuntu@52.64.25.179:backup-v2/
    (Get-FileHash scripts\server\operations-backup-v2.sh).Hash.ToLower(); (Get-FileHash scripts\server\backup-restore-drill.sh).Hash.ToLower()

`scp` copies the files byte for byte (LF, as in git). Never pipe them through PowerShell.

**2. Preview the old-script change** (optional, read only):

    ssh ... "sudo cp /usr/local/bin/operations-backup /tmp/ob && sudo OLD_SCRIPT=/tmp/ob sh /home/ubuntu/backup-v2/install-backup-v2.sh --patch-old-only"

**3. Install,** with the two sha256s from step 1 (BK-013: it refuses if they don't match):

    ssh ... "sudo sh /home/ubuntu/backup-v2/install-backup-v2.sh <sha256 of operations-backup-v2.sh> <sha256 of backup-restore-drill.sh>"

In order, stopping at the first problem, it:

1. checks the sha256s, `sh -n` and line endings;
2. refuses while a backup runs. On a first install it also refuses unless the old script is there and its timer is
   enabled (BK-007);
3. checks `/srv` (root's, not group / world writable) and makes `/srv/backups` (700) and `/srv/backup-status` (755);
4. **copies** `/srv/operations/backups` into `/srv/backups` with
   `rsync -aH --no-links --no-devices --no-specials --ignore-existing`:
   - nothing is moved, replaced or deleted, in either place;
   - it refuses first, copying nothing (BK-016, BK-018), if the old folder has:
     - a `files/` folder;
     - a file dated in the future (one would look "newest" for ever to the laptop's pull);
     - links or special files;
     - more data than the free space leaves room for, keeping 20 GB spare;
   - then it checks every file arrived with its size, and that nothing but files and folders landed in `/srv/backups`;
5. **makes four changes to the old script** (see below);
6. installs both scripts and checks their sha256 again;
7. runs `operations-backup-v2 --self-test` (a temp folder only, with the real rsync, sqlite3 and flock), which must
   end `self-test: PASS`;
8. writes `v2.enabled`;
9. writes the sandboxed unit, the drop-in (first install only) and the 1:50am timer, and enables the timer.

It doesn't start a run.

**The four changes to the old script.** Each is made only if it isn't there yet:

| Change | What |
|---|---|
| a | `D=/srv/operations/backups` becomes `D=/srv/backups` |
| b, c | its two cleanup lines (below) |
| d | a marked block (`# >>> backup status` ... `# <<< backup status`) just before its final `if [ -n "$FAILED" ]; then` line, which writes `old.json` |

- **BK-002:** `D` must be set by exactly one line with one of those two values, and by nothing else (`read`, `for`,
  `export`, ...).
- **BK-017:** the result must not name `/srv/operations/backups` anywhere (a `cd` to it, an extra copy line, even a
  comment) and must not `chown` / `chmod` `$D`.
  - If the live script has such a line, the installer stops and changes nothing.
  - Take it out by hand (keep a copy), then run the installer again.
- **Proof:** undoing the four changes must give the file exactly as it was. If anything else differs, or a line isn't
  found exactly once, the file is left untouched and the installer stops.
- **BK-003:** it's written as a new file next to it (`cp -p`, write, `cmp`, `/bin/sh -n` - its shebang's shell), then
  renamed over it. A run reading the old file keeps reading the old file.
- Lines the lead changed himself, such as the estimating tar's `--exclude=data/uploads-tmp`, are kept as they are.
- A copy from before any change is kept as `/usr/local/bin/operations-backup.bak-pre-v2`.

**Why the cleanup lines change.** The old script has `find "$D" -type f -mtime +14 -delete` and `... -size 0 -delete`.
Both are recursive.

- Side by side, they would delete every photo older than 14 days, and every empty file, **inside the snapshots**,
  every night at 1:30.
- They become `find "$D" -path "$D/files" -prune -o ... -execdir rm -f -- {} +`. Everything outside `files/` is
  cleaned exactly as before.
- v2 checks too: while the old lines are there, it refuses to make snapshots (`old-script-unpatched`). The canaries
  catch anything that deletes inside `files/` later.

**4. First run.** Either wait for 1:50am, or run it by hand now:

    ssh ... "sudo systemctl start operations-backup-v2; sudo journalctl -u operations-backup-v2 -n 5 --no-pager"

The first run is a full copy (about 470 MB) and takes a minute or two.

## Night 1 (and each morning of the side-by-side week)

Server:

    sudo systemctl status operations-backup-v2 --no-pager      # "status=0/SUCCESS"
    sudo journalctl -u operations-backup-v2 --since yesterday --no-pager   # the snapshot= ... ok line
    sudo cat /srv/backups/files/LATEST
    cat /srv/backup-status/old.json /srv/backup-status/v2.json # "ok":true, last night's time
    sudo ls /srv/backups | head                                # the old script now writes here too
    sudo du -sh /srv/backups/files/*                           # night 2 on: each new night is small
    sudo operations-backup-drill --compare                     # every live file is in the snapshot, same sha256
    sudo operations-backup-drill                               # one random file restored + the newest DB copy

Laptop (`OneDrive\Operations-Backups\backup-log.txt`):

- `OK mirror <snapshot>: N files, ... 0 failed`. The first night all of them are new; after that, only the night's new
  files.
- Then run:

      powershell -ExecutionPolicy Bypass -File C:\Users\ilies\Documents\operations\scripts\backup-cloud.ps1 -Drill

  It should end with `drill: PASS`.

Lines that need a look: `FAILED ...`, `KEPT BOTH ...` (expected for `estimating/*.json`, a surprise anywhere else),
`NOTE ... skipped`, `NOTE ... link entries`.

## Restore

**Never write to, edit or `touch` a file inside a snapshot.** It is the same file (a hard link) in every other
snapshot that shares it, so a change there changes them all.

- Copy out with `cp` or `rsync`. Never `mv`, `ln`, or open one in an editor.
- Restore into a temp folder first, check it, then put it in place with the owner the app expects
  (`operations:operations`).
- Ask Ilies before replacing live files.

**One file:**

    sudo grep -F 'tool-photos/123-abc.jpg' /srv/backups/files/2026-12-01/MANIFEST.tsv   # size + sha256
    sudo cp -p /srv/backups/files/2026-12-01/tool-photos/123-abc.jpg /tmp/restore/
    sudo sha256sum /tmp/restore/123-abc.jpg                                              # = the manifest

**One folder (an area, as it was that night):**

    sudo rsync -a /srv/backups/files/2026-12-01/receipt-files/ /tmp/restore/receipt-files/

If that night's snapshot has no folder for the area (it failed that night), take the newest snapshot that has one
(see LATEST above).

**A whole day:** each area of `files/<date>/` maps back like this:

| Snapshot area | Live folder |
|---|---|
| `<area>` | `/srv/operations/<area>` |
| `estimating` | `/srv/estimating/app/data` |

Put the database back from the matching `dev-<date>-*.db.gz`: `gunzip`, then the usual stop / copy / start, after a
backup of the current one.

**From the laptop mirror** (if the server is gone), for each `files-mirror\<area>\...`:

- take the plain name, unless `files-mirror-manifest.tsv` shows a different sha256 for that path;
- in that case take `<name>.<sha8>`.

## The restore drill

- `sudo operations-backup-drill`:
  - picks a random snapshot (one with a manifest) and a random file in it;
  - copies the file to a temp folder and checks its size and sha256 against the manifest;
  - checks it against the live file if that still exists (an Estimating file that changed is a note, not a failure);
  - checks that the snapshot's file count equals its manifest;
  - checks that the newest `dev-*.db.gz` unzips and passes `PRAGMA integrity_check`.

  It prints PASS / FAIL and removes its temp folder.
- `sudo operations-backup-drill 2026-12-01 tool-photos/x.jpg` checks a chosen snapshot and file.
- `sudo operations-backup-drill --compare [snapshot]` is the side-by-side check:
  - every live file older than the snapshot's manifest must be in the snapshot with the same sha256;
  - for Estimating it compares names only, because those files change;
  - every `uploads-tmp` folder, at any depth, is skipped, as v2 does (BK-015).
- On the laptop, `backup-cloud.ps1 -Drill` checks one random mirror file against the last manifest, plus the newest
  `cloud-dev-*.db.gz`.
- **Silent damage to a backed-up file:** the nightly manifest reuses the hash of an unchanged (hard-linked) file, so it
  wouldn't notice. The drill would, and so would a run with `REHASH=all`:

      sudo env REHASH=all DB=off /usr/local/bin/operations-backup-v2

  Run by hand like this, it isn't in the unit's sandbox. It is the same script, writing only in `/srv/backups` and
  `/srv/backup-status`.

## Switch-over (after 7 clean nights, the security review, and Ilies's go)

1. **First, the database step under the sandbox (BK-006).** This is a real run with `DB=on`, in the same sandbox as
   the unit. It makes one extra database copy and one extra snapshot:

       sudo systemd-run --wait --pipe --collect -E DB=on \
         -p ProtectSystem=strict -p "ReadWritePaths=/srv/backups /srv/backup-status" -p PrivateTmp=yes \
         -p PrivateNetwork=yes -p PrivateDevices=yes -p NoNewPrivileges=yes -p ProtectHome=yes \
         -p ProtectKernelTunables=yes -p ProtectControlGroups=yes /usr/local/bin/operations-backup-v2
       sudo operations-backup-drill

   It must end `operations-backup-v2: ok` with `db=dev-<stamp>.db.gz`, and the drill must PASS. Don't switch if not.

2. **Server, v2 takes the database:**

       sudo rm /etc/systemd/system/operations-backup-v2.service.d/side-by-side.conf
       sudo systemctl daemon-reload

   Optionally move the timer to 1:30am (`OnCalendar=*-*-* 01:30:00`). The installer never writes the drop-in again.

3. **Server, the old backup stops:**

       sudo systemctl disable --now operations-backup.timer
       sudo mv /usr/local/bin/operations-backup /usr/local/bin/operations-backup.bak
       echo "retired $(date -u +%F)" | sudo tee /srv/backup-status/old.retired >/dev/null
       sudo chmod 644 /srv/backup-status/old.retired

   Its tars age out of `/srv/backups` after 14 days by v2's 14-day rule. The `old.retired` marker stops the app
   checking `old.json`.

4. **Laptop, stop downloading the folder tars.** The database copy continues. Do it in either of two ways:
   - a one-line commit in `scripts/backup-cloud.ps1`: `$TarsOff = $true` straight after the `param(...)` block;
   - or add `-TarsOff` to the task's argument in `scripts/register-backup-task.ps1` and re-run that script
     (elevated).

   Without one of these, the laptop logs `no backup files found` once the server's last tars have aged out.

5. Update CLAUDE.md's Hosting section and the memory notes.

6. `/srv/operations/backups` (the pre-move copies) stays until Ilies says it can go.

## Rollback

**During the side-by-side week**, stop v2:

    sudo systemctl disable --now operations-backup-v2.timer
    sudo rm -r /etc/systemd/system/operations-backup-v2.service /etc/systemd/system/operations-backup-v2.timer /etc/systemd/system/operations-backup-v2.service.d
    sudo systemctl daemon-reload
    echo retired | sudo tee /srv/backup-status/v2.retired >/dev/null   # the app stops checking v2

- **The old script keeps its four changes.** It then backs up into `/srv/backups` (root, 700) and writes `old.json`.
  That is the safe place, so keep it.
- **To put the old script back exactly as it was:**

      sudo cp -a /usr/local/bin/operations-backup.bak-pre-v2 /usr/local/bin/operations-backup

  - It then writes to `/srv/operations/backups` again.
  - Its recursive cleanup would strip anything under `files/` there, but there's no `files/` in that folder.
  - Also create `old.retired`, or the app alerts every morning that `old.json` is stale.
- To turn the alert off without any of this, set `BACKUP_ALERTS=off` in the app's `.env` and restart.
- `/srv/backups` and `/srv/operations/backups` are backup data. Keep them; delete either only with Ilies's OK.
- On the laptop, run with `-MirrorOff`, or revert `scripts/backup-cloud.ps1`. `files-mirror\` stays (keep everything).
  If the old script went back to `/srv/operations/backups`, revert `$serverBackups` too.

**After the switch-over:**

1. Re-enable the old timer.
2. Move `operations-backup.bak` back.
3. Put the drop-in back (`[Service]` / `Environment=DB=off`), or disable v2.
4. Remove `old.retired`.
5. Drop `-TarsOff`.
