# Backups v2: copy only new files (BU-001d)

Ilies approved the plan on 30 Nov 2026 ("approve the backup plan"): 90 days, the add-only mirror, the alerts, and the
drill on request. The plan is `operations-agent-log/reports/Backups - copy only new files (BU-001d plan, 30 Nov 2026).md`.

| Piece | File | Where it runs |
|---|---|---|
| Nightly server backup | `scripts/server/operations-backup-v2.sh` | `/usr/local/bin/operations-backup-v2`, as root, `operations-backup-v2.timer` |
| Restore drill and compare (read only) | `scripts/server/backup-restore-drill.sh` | `/usr/local/bin/operations-backup-drill` |
| Installer (side by side) | `scripts/server/install-backup-v2.sh` | run once by the lead |
| Laptop pull + mirror | `scripts/backup-cloud.ps1` | "Operations DB Backup" task (unchanged schedule) |

## What it makes

On the server, in `/srv/operations/backups` (`$D`):

- `dev-<stamp>.db.gz`: the database, exactly as the old script makes it. Kept **90 days** (14 before). `DB=off` skips it.
- `files/<YYYY-MM-DD>/<area>/`: one snapshot a night of each area: tool-photos, invoice-files, receipt-files,
  compliance-files, purchase-files, sitedoc-files, and `estimating` (from `/srv/estimating/app/data`, without
  `uploads-tmp/`).
  - The copy uses `rsync --link-dest`, so files that haven't changed are hard links to the night before and take no
    extra space.
  - Every snapshot folder is still a complete copy.
  - A second run on the same day makes `<date>_<HHMMSS>`. A snapshot is never replaced.
- `files/<snapshot>/MANIFEST.tsv`: `path size sha256 mtime inode`, tab-separated, a `#` header line, sorted.
  - The path is relative to the snapshot folder, e.g. `tool-photos/1764400000000-ab12cd34ef56ab78.jpg`.
  - A file name with a tab or a line break can't go in the list. Such a file is still copied, and the log notes it.
- `files/LATEST`: the newest snapshot that has a manifest.
- Retention:
  - snapshot folders and `dev-*.db.gz` are kept 90 days, and the newest snapshot is never removed;
  - every other file in `$D` keeps the old rule (deleted after 14 days, or when empty), but never anything under
    `files/`.

The log line (`journalctl -u operations-backup-v2`) looks like this:

    operations-backup-v2: snapshot=2026-12-01 areas=7/7 files=5321 added=41.2M total=8.3G free=54.9G db=off (20261201-0150)
    operations-backup-v2: ok

- `added` is the size of the files actually copied (new or changed).
- `total` is the backups folder, with hard links counted once.
- Free disk under 20 GB is a failure (`low-disk`). The unit fails, so `systemctl --failed` shows it.
- Under 5 GB at the start, no snapshot is taken.
- The owner's phone also gets an alert the next morning (see "The failure alert" below).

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

1. It reads `LATEST` and that snapshot's manifest.
2. It works out which files it doesn't have.
3. It fetches just those, in one `ssh ... sudo tar` call.
4. It reads the tar itself (it never unpacks paths from it) and checks each file's size and sha256 against the
   manifest before the file goes into the mirror.
5. Files that fail stay out and are fetched again on the next run.

## The failure alert

Ilies asked for it on 30 Nov 2026: "yes, add the backup failure alert".

**The status files.** At the end of every run, each backup writes a status file in `/srv/operations/backup-status/`:

| Script | File |
|---|---|
| the old `operations-backup` (the installer adds this, see below) | `old.json` |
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

**Settings:** `BACKUP_ALERTS=off` stops it. `BACKUP_STATUS_DIR` changes the folder (default `/srv/operations/backup-status`).

**Order at deploy:** run the installer (below) **before**, or the same day as, deploying the app with this change.
Otherwise the next 7am check finds no folder and sends one alert.

## Install (side by side) - the lead

Do this outside 1:20-1:45am (the old backup rewrites itself in that window otherwise).

**1. Send the three scripts.** In Windows PowerShell, from the Operations folder (the commit with these files):

    ssh -i $env:USERPROFILE\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 "mkdir -p backup-v2"
    scp -i $env:USERPROFILE\.ssh\lobos_ops_lightsail scripts\server\operations-backup-v2.sh scripts\server\backup-restore-drill.sh scripts\server\install-backup-v2.sh ubuntu@52.64.25.179:backup-v2/
    Get-FileHash scripts\server\operations-backup-v2.sh, scripts\server\backup-restore-drill.sh

`scp` copies the files byte for byte (LF, as in git). Never pipe them through PowerShell.

**2. Install.**

    ssh -i $env:USERPROFILE\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 "sudo sh /home/ubuntu/backup-v2/install-backup-v2.sh"

It prints both sha256s (compare them with step 1). Then it:

- **makes three changes to the old script** (see below);
- installs both scripts;
- runs `operations-backup-v2 --self-test` (a temp folder only), which must end `self-test: PASS`;
- makes `/srv/operations/backup-status` (755) and its `v2.enabled` marker;
- sets up the timer (1:50am, `DB=off`).

The timer isn't started by hand.

**The three changes:** the two cleanup lines (next paragraph), plus a marked block (`# >>> backup status` ...
`# <<< backup status`) just before the script's final `if [ -n "$FAILED" ]; then` line. The block writes `old.json`.

- Each change is made only once.
- The result is checked by undoing the three changes and comparing with the file as it was. If anything else differs,
  or a line isn't found exactly once, the file is left untouched and the installer stops.
- Lines the lead changed himself, such as the estimating tar's `--exclude=data/uploads-tmp`, are kept as they are.
- To preview on a copy:

      sudo cp /usr/local/bin/operations-backup /tmp/ob
      OLD_SCRIPT=/tmp/ob sh install-backup-v2.sh --patch-old-only

**Why the old script changes.** The old script has `find "$D" -type f -mtime +14 -delete` and `... -size 0 -delete`.
Both are recursive.

- Side by side, they would delete every photo older than 14 days, and every empty file, **inside the snapshots**,
  every night at 1:30.
- The installer changes those two lines to `find "$D" -path "$D/files" -prune -o ... -exec rm -f -- {} +`.
  Everything outside `files/` is cleaned exactly as before.
- A copy of the old script is kept as `/usr/local/bin/operations-backup.bak-pre-v2`.
- v2 checks for this itself: while the old lines are still there, it refuses to make snapshots and fails with
  `old-script-unpatched`.

**3. Laptop.** The task runs `C:\Users\ilies\Documents\operations\scripts\backup-cloud.ps1`, so the new version is
used once it's merged to `main`. No change to the task.

**4. First run.** Either wait for 1:50am, or run it by hand now:

    ssh ... "sudo systemctl start operations-backup-v2; sudo journalctl -u operations-backup-v2 -n 5 --no-pager"

The first run is a full copy (about 470 MB) and takes a minute or two.

## Night 1 (and each morning of the side-by-side week)

Server:

    sudo systemctl status operations-backup-v2 --no-pager      # "status=0/SUCCESS"
    sudo journalctl -u operations-backup-v2 --since yesterday --no-pager   # the snapshot= ... ok line
    sudo cat /srv/operations/backups/files/LATEST
    cat /srv/operations/backup-status/old.json /srv/operations/backup-status/v2.json   # "ok":true, last night's time
    sudo du -sh /srv/operations/backups/files/*                # night 2 on: each new night is small
    sudo operations-backup-drill --compare                     # every live file is in the snapshot, same sha256
    sudo operations-backup-drill                               # one random file restored + the newest DB copy

Laptop (`OneDrive\Operations-Backups\backup-log.txt`):

- `OK mirror <snapshot>: N files, ... 0 failed`. The first night all of them are new; after that, only the night's new
  files.
- Then run:

      powershell -ExecutionPolicy Bypass -File C:\Users\ilies\Documents\operations\scripts\backup-cloud.ps1 -Drill

  It should end with `drill: PASS`.

Lines that need a look: `FAILED ...`, `KEPT BOTH ...` (expected for `estimating/*.json`, a surprise anywhere else),
`NOTE ... skipped`.

## Restore

The snapshots are plain folders: copy out, never move. Restore into a temp folder first, check it, then put it in
place with the owner the app expects (`operations:operations`). Ask Ilies before replacing live files.

**One file:**

    sudo grep -F 'tool-photos/123-abc.jpg' /srv/operations/backups/files/2026-12-01/MANIFEST.tsv   # size + sha256
    sudo cp -p /srv/operations/backups/files/2026-12-01/tool-photos/123-abc.jpg /tmp/restore/
    sudo sha256sum /tmp/restore/123-abc.jpg                                                         # = the manifest

**One folder (an area, as it was that night):**

    sudo rsync -a /srv/operations/backups/files/2026-12-01/receipt-files/ /tmp/restore/receipt-files/

**A whole day:** each area of `files/<date>/` maps back like this:

| Snapshot area | Live folder |
|---|---|
| `<area>` | `/srv/operations/<area>` |
| `estimating` | `/srv/estimating/app/data` |

Put the database back from the matching `dev-<date>-*.db.gz` (`gunzip`, then the usual stop / copy / start, after a
backup of the current one).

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
- `sudo operations-backup-drill --compare [snapshot]` is the side-by-side check. Every live file older than the
  snapshot's manifest must be in the snapshot with the same sha256. For Estimating it compares names only, because
  those files change.
- On the laptop, `backup-cloud.ps1 -Drill` checks one random mirror file against the last manifest, plus the newest
  `cloud-dev-*.db.gz`.
- **Silent damage to a backed-up file:** the nightly manifest reuses the hash of an unchanged (hard-linked) file, so it
  wouldn't notice. The drill would, and so would a run with `REHASH=all`:

      sudo env DB=off REHASH=all /usr/local/bin/operations-backup-v2

## Switch-over (after 7 clean nights, the security review, and Ilies's go)

1. **Server, v2 takes the database.**

       sudo sed -i '/^Environment=DB=off$/d' /etc/systemd/system/operations-backup-v2.service

   Optionally move the timer to 1:30am (`OnCalendar=*-*-* 01:30:00`). Then:

       sudo systemctl daemon-reload

2. **Server, the old backup stops.**

       sudo systemctl disable --now operations-backup.timer
       sudo mv /usr/local/bin/operations-backup /usr/local/bin/operations-backup.bak

   Its tars age out of `$D` after 14 days by v2's 14-day rule. Then stop the app checking it:

       echo "retired $(date -u +%F)" | sudo tee /srv/operations/backup-status/old.retired >/dev/null
       sudo chmod 644 /srv/operations/backup-status/old.retired

3. **Laptop, stop downloading the folder tars.** The database copy continues. Do it in either of two ways:
   - a one-line commit in `scripts/backup-cloud.ps1`: `$TarsOff = $true` straight after the `param(...)` block;
   - or add `-TarsOff` to the task's argument in `scripts/register-backup-task.ps1` and re-run that script
     (elevated).

   Without one of these, the laptop logs `no backup files found` once the server's last tars have aged out.

4. Update CLAUDE.md's Hosting section and the memory notes.

## Rollback

During the side-by-side week, the old backup is untouched apart from its three changes, so rollback is:

    sudo systemctl disable --now operations-backup-v2.timer
    sudo rm /etc/systemd/system/operations-backup-v2.service /etc/systemd/system/operations-backup-v2.timer
    sudo systemctl daemon-reload
    echo retired | sudo tee /srv/operations/backup-status/v2.retired >/dev/null   # the app stops checking v2

- Leave the old script's changes: the two cleanup lines behave the same as before for everything outside `files/`, and
  the status block only writes `old.json`.
- To undo them anyway: `sudo cp -a /usr/local/bin/operations-backup.bak-pre-v2 /usr/local/bin/operations-backup`.
  - Do that only after `files/` is gone, or the old cleanup will strip the snapshots.
  - Then also create `old.retired` (as in the switch-over), or the app alerts every morning that `old.json` is stale.
- To turn the alert off without any of this, set `BACKUP_ALERTS=off` in the app's `.env` and restart.
- `/srv/operations/backups/files/` is backup data. Keep it, or delete it only with Ilies's OK.
- On the laptop, run with `-MirrorOff`, or revert `scripts/backup-cloud.ps1`. `files-mirror\` stays (keep everything).

After the switch-over:

1. Re-enable the old timer.
2. Move `operations-backup.bak` back.
3. Put `Environment=DB=off` back, or disable v2.
4. Drop `-TarsOff`.
