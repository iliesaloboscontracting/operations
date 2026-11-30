#!/bin/sh
# operations-backup-v2 - nightly server backup whose file copies share unchanged files (BU-001d, 30 Nov 2026,
# Ilies: "approve the backup plan"; security fixes BK-001..BK-015 and the move to /srv/backups, Ilies 30 Nov 2026:
# "approve BK-001 to BK-015, move backups to /srv/backups"). Plan: operations-agent-log/reports/Backups - copy only new
# files (BU-001d plan, 30 Nov 2026).md. Runbook: docs/backups/BACKUPS-V2.md.
#
# Installed as /usr/local/bin/operations-backup-v2 and run as root by operations-backup-v2.service (sandboxed: only
# /srv/backups and /srv/backup-status are writable, no network). POSIX sh (dash). It makes no network calls.
#
#  - Safety first (BK-001): /srv/backups ($D) and $D/files must be real folders (no symlink anywhere in the path),
#    owned by root, not group / world writable - else nothing is written there. One lock ($D/files/.lock) covers the
#    whole run (BK-009).
#  - Database: SQLite .backup (read-only open) + integrity check + gzip -> $D/dev-<stamp>.db.gz, kept 90 days. It
#    refuses if that night's file already exists and removes only what this run made. DB=off skips it (the
#    side-by-side week, while the old script still makes the night's copy).
#  - Files: each area is copied to $D/files/<YYYY-MM-DD>/<area>/ with rsync --link-dest=<the newest earlier snapshot of
#    that area>. Unchanged files become hard links (no extra space) and only new or changed files are copied. A
#    snapshot is built under $D/files/.partial-* and renamed into place only when it's done. A second run on the same
#    day makes <YYYY-MM-DD>_<HHMMSS>; an existing snapshot is never replaced. A source folder that is a symlink, or
#    whose real path differs from the configured one, is refused (BK-001).
#  - $D/files/<snapshot>/MANIFEST.tsv: one line per file (path, size, sha256, mtime, inode; tab-separated, LF, sorted).
#    A path is relative to the snapshot folder, e.g. tool-photos/123-abc.jpg. $D/files/LATEST names the newest
#    snapshot that has a manifest (an area that failed that night isn't in it - see the runbook).
#  - Canaries (BK-002): $D/files/.canary-old (dated 2000-01-01) and .canary-empty (0 bytes). If one disappears, something
#    is deleting inside files/ (e.g. an old cleanup rule): fail "old-script-deleting-inside-files", then put it back.
#  - Retention: snapshot folders under $D/files/ and $D/dev-*.db.gz older than 90 days - never the LATEST one, the
#    newest one, or the newest one holding each area (BK-008). Every other file in $D keeps the old rule (older than 14
#    days is removed; empty ones too, once over an hour old - BK-004), never anything under $D/files/. Files are only
#    ever removed with find -execdir rm (BK-005).
#  - Each step runs on its own and a failure doesn't stop the rest. Exit 1 if anything failed, so systemd shows it.
#    Free disk under 20 GB is a failure ("low-disk"). Under a quarter of that at the start, no file snapshot is taken.
#  - At the end of every run: /srv/backup-status/v2.json (folder 755, file 644, root's) =
#    {"name":"v2","ok":..,"finishedAt":"<UTC ISO>","failed":[step names only],"freeGb":..}, written to a temp file and
#    renamed. The app reads it every morning and alerts the owner (src/lib/backupWatch.ts).
#
#   operations-backup-v2                  the nightly run
#   DB=off operations-backup-v2           the same without the database copy
#   REHASH=all operations-backup-v2       hash every file again instead of reusing the hash of an unchanged
#                                         (hard-linked) file from the previous manifest
#   operations-backup-v2 --self-test      runs it all against a throwaway tree in a temp folder (real rsync and
#                                         sqlite3), then the restore drill; touches nothing under /srv
#   operations-backup-v2 --print-config   prints the folders it would use, and stops
set -u
umask 077
ME=operations-backup-v2
DB=${DB:-on}
# BK-012: the folders can be moved only for the self-test (OBV2_TEST=1, which --self-test sets for its own runs).
if [ "${OBV2_TEST:-}" = 1 ]; then
  OPS_ROOT=${OPS_ROOT:-/srv/operations}
  D=${BACKUP_DIR:-/srv/backups}
  DB_PATH=${DB_PATH:-$OPS_ROOT/app/prisma/dev.db}
  ESTIMATING_DATA=${ESTIMATING_DATA:-/srv/estimating/app/data}
  OLD_SCRIPT=${OLD_SCRIPT:-/usr/local/bin/operations-backup}
  STATUS_DIR=${BACKUP_STATUS_DIR:-/srv/backup-status}
  KEEP_DAYS=${KEEP_DAYS:-90}
  MIN_FREE_GB=${MIN_FREE_GB:-20}
  TODAY=${BACKUP_TODAY:-$(date +%Y-%m-%d)}
  STAMP=${BACKUP_STAMP:-$(date +%Y%m%d-%H%M)}
  OWNER_UID=$(id -u)
else
  OPS_ROOT=/srv/operations
  D=/srv/backups
  DB_PATH=/srv/operations/app/prisma/dev.db
  ESTIMATING_DATA=/srv/estimating/app/data
  OLD_SCRIPT=/usr/local/bin/operations-backup
  STATUS_DIR=/srv/backup-status
  KEEP_DAYS=90
  MIN_FREE_GB=20
  TODAY=$(date +%Y-%m-%d)
  STAMP=$(date +%Y%m%d-%H%M)
  OWNER_UID=0
fi
F="$D/files"
AREAS="tool-photos invoice-files receipt-files compliance-files purchase-files sitedoc-files estimating"
TAB=$(printf '\t')
CR=$(printf '\r')
NL='
'
# Snapshot folder names: 2026-12-01 or 2026-12-01_031500.
SNAP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}(_[0-9]{6})?$'

# ---------------------------------------------------------------------------------------------------------------- self-test
self_test() {
  SELF=$1
  case "$SELF" in /*) ;; *) SELF="$(pwd)/$SELF" ;; esac
  T=$(mktemp -d "${TMPDIR:-/tmp}/obv2-selftest.XXXXXX") || { echo "self-test: can't make a temp folder" >&2; return 1; }
  T=$(realpath -e "$T")
  trap 'rm -rf "$T"' EXIT INT TERM
  ST_FAILED=0
  ok() { echo "self-test: ok   $*"; }
  no() { echo "self-test: FAIL $*"; ST_FAILED=1; }
  check() { if eval "$2"; then ok "$1"; else no "$1"; fi; }
  inode() { find "$1" -maxdepth 0 -printf '%i'; }
  LINUX=0; if [ "$(uname -s)" = Linux ]; then LINUX=1; fi
  O="$T/srv/operations"; B="$T/srv/backups"; E="$T/srv/estimating/app/data"; FS="$B/files"; SD="$T/srv/backup-status"
  for a in tool-photos invoice-files receipt-files compliance-files purchase-files sitedoc-files; do mkdir -p "$O/$a"; done
  mkdir -p "$O/app/prisma" "$B" "$E/uploads-tmp" "$E/tenders/uploads-tmp" "$O/tool-photos/sub"
  chmod 700 "$B"
  HAVE_SQLITE=0
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "$O/app/prisma/dev.db" "CREATE TABLE t(x); INSERT INTO t VALUES (1);" && HAVE_SQLITE=1
  fi
  printf 'photo-a' > "$O/tool-photos/a.jpg"; touch -d '2025-01-01 10:00' "$O/tool-photos/a.jpg"
  printf 'photo-b' > "$O/tool-photos/sub/b c.jpg"
  : > "$O/invoice-files/empty.pdf"
  printf 'receipt' > "$O/receipt-files/r1.jpg"
  printf 'ticket' > "$O/compliance-files/c1.pdf"
  printf 'quote' > "$O/purchase-files/q1.pdf"
  printf 'swms' > "$O/sitedoc-files/s1.pdf"
  printf '{"status":"won"}' > "$E/tenders.json"; touch -d '2025-06-01 10:00' "$E/tenders.json"
  printf 'piece' > "$E/uploads-tmp/piece.part"
  printf 'piece' > "$E/tenders/uploads-tmp/nested.part"
  SRC_FILES=8
  # Every run of the script under test: OBV2_TEST=1 and every folder inside $T (never /srv).
  tenv() { env OBV2_TEST=1 OPS_ROOT="$O" BACKUP_DIR="$B" DB_PATH="$O/app/prisma/dev.db" ESTIMATING_DATA="$E" \
    BACKUP_STATUS_DIR="$SD" OLD_SCRIPT="$T/no-old-script" MIN_FREE_GB=0 "$@"; }
  run() { # run <log> <date> [VAR=value ...]
    lg=$1; dt=$2; shift 2
    tenv BACKUP_TODAY="$dt" "$@" sh "$SELF" > "$T/$lg" 2>&1
  }
  manifest_ok() { # every manifest line matches its file; the file count matches
    m="$FS/$1/MANIFEST.tsv"; [ -f "$m" ] || return 1
    rows=$(grep -vc '^#' "$m"); [ "$rows" -eq "$2" ] || return 1
    grep -v '^#' "$m" | { okm=0; while IFS="$TAB" read -r p s h mt ino; do
        [ -f "$FS/$1/$p" ] || okm=1
        [ "$(wc -c < "$FS/$1/$p" | tr -d ' ')" = "$s" ] || okm=1
        [ "$(sha256sum < "$FS/$1/$p" | cut -c1-64)" = "$h" ] || okm=1
      done; exit $okm; }
  }
  SJ="$SD/v2.json"
  steps_are() { grep -q "\"failed\":\[$1\]" "$SJ"; }

  echo "self-test: working in $T"
  # 0. BK-012: without OBV2_TEST the folders can't be moved from outside.
  env BACKUP_DIR="$B" OPS_ROOT="$O" BACKUP_STATUS_DIR="$SD" sh "$SELF" --print-config > "$T/c0.log" 2>&1
  check "BK-012: outside the self-test the folders are fixed (/srv/backups, /srv/backup-status)" 'grep -qx "D=/srv/backups" "$T/c0.log" && grep -qx "STATUS_DIR=/srv/backup-status" "$T/c0.log" && grep -qx "OPS_ROOT=/srv/operations" "$T/c0.log"'
  tenv sh "$SELF" --print-config > "$T/c1.log" 2>&1
  check "BK-012: with OBV2_TEST=1 the self-test's folders are used" 'grep -qx "D=$B" "$T/c1.log"'

  # 1. First night: a full copy.
  DBMODE=on; if [ $HAVE_SQLITE -eq 0 ]; then DBMODE=off; fi
  run r1.log 2026-01-01 DB=$DBMODE; rc=$?
  check "night 1 exits 0" '[ $rc -eq 0 ]'
  check "night 1 snapshot has every area" '[ -f "$FS/2026-01-01/tool-photos/a.jpg" ] && [ -f "$FS/2026-01-01/tool-photos/sub/b c.jpg" ] && [ -f "$FS/2026-01-01/estimating/tenders.json" ] && [ -f "$FS/2026-01-01/purchase-files/q1.pdf" ]'
  check "uploads-tmp is left out, also a nested one" '[ ! -e "$FS/2026-01-01/estimating/uploads-tmp" ] && [ ! -e "$FS/2026-01-01/estimating/tenders/uploads-tmp" ]'
  check "an empty file is kept in the snapshot" '[ -f "$FS/2026-01-01/invoice-files/empty.pdf" ]'
  check "LATEST = 2026-01-01" '[ "$(cat "$FS/LATEST")" = 2026-01-01 ]'
  check "night 1 manifest matches the files (canaries not in it)" 'manifest_ok 2026-01-01 $SRC_FILES && ! grep -q canary "$FS/2026-01-01/MANIFEST.tsv"'
  check "no half snapshot left" '! ls -a "$FS" | grep -q "^\.partial-"'
  check "BK-002: the canaries are in files/" '[ -f "$FS/.canary-old" ] && [ -f "$FS/.canary-empty" ] && [ ! -s "$FS/.canary-empty" ] && [ "$(date -r "$FS/.canary-old" +%Y)" = 2000 ]'
  if [ $HAVE_SQLITE -eq 1 ]; then
    check "DB=on makes dev-*.db.gz" '[ "$(ls "$B" | grep -c "^dev-.*\.db\.gz$")" -eq 1 ]'
    check "the database copy unzips and passes integrity_check" 'gzip -dc "$B"/dev-*.db.gz > "$T/db.chk" && sqlite3 "$T/db.chk" "PRAGMA integrity_check;" | grep -qx ok'
  else
    echo "self-test: skip database checks (no sqlite3)"
  fi
  check "the log line has size and free disk" 'grep -q "added=.* total=.* free=" "$T/r1.log"'
  check "status file: ok, no failed steps" 'grep -Eq "^\{\"name\":\"v2\",\"ok\":true,\"finishedAt\":\"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z\",\"failed\":\[\],\"freeGb\":[0-9.]+\}$" "$SJ"'
  if [ $LINUX -eq 1 ]; then
    check "status folder 755 and file 644, owned by whoever ran it (root on the server)" '[ "$(stat -c %a "$SD")" = 755 ] && [ "$(stat -c %a "$SJ")" = 644 ] && [ "$(stat -c %u "$SJ")" = "$(id -u)" ]'
    check "files/ is 700" '[ "$(stat -c %a "$FS")" = 700 ]'
  else
    echo "self-test: skip permission checks (not Linux)"
  fi
  check "no temp status file left" '[ "$(ls -A "$SD" | grep -c "^\.v2\.json\.")" -eq 0 ]'

  # 2. Second night: one new photo, one changed Estimating file (same size), DB=off.
  printf 'photo-new' > "$O/tool-photos/new.jpg"
  printf '{"status":"lst"}' > "$E/tenders.json"
  run r2.log 2026-01-02 DB=off; rc=$?
  check "night 2 exits 0" '[ $rc -eq 0 ]'
  check "DB=off makes no database copy" '[ "$(ls "$B" | grep -c "^dev-.*\.db\.gz$")" -eq $HAVE_SQLITE ]'
  check "an unchanged file is a hard link to night 1" '[ "$(inode "$FS/2026-01-01/tool-photos/a.jpg")" = "$(inode "$FS/2026-01-02/tool-photos/a.jpg")" ]'
  check "a new file is copied" '[ -f "$FS/2026-01-02/tool-photos/new.jpg" ]'
  check "a changed file is a new copy, night 1 untouched" '[ "$(cat "$FS/2026-01-02/estimating/tenders.json")" = "{\"status\":\"lst\"}" ] && [ "$(cat "$FS/2026-01-01/estimating/tenders.json")" = "{\"status\":\"won\"}" ]'
  check "night 2 manifest matches the files (reused + new hashes)" 'manifest_ok 2026-01-02 $((SRC_FILES + 1))'
  check "night 2 reports only the new bytes" 'grep -q "added=25B" "$T/r2.log"'

  # 3. A second run the same day: a new folder, the first kept.
  sleep 1
  run r3.log 2026-01-02 DB=off; rc=$?
  RERUN=$(ls "$FS" | grep -E '^2026-01-02_[0-9]{6}$' | head -n 1)
  check "same-day rerun exits 0 and makes 2026-01-02_HHMMSS" '[ $rc -eq 0 ] && [ -n "$RERUN" ]'
  check "the first 2026-01-02 is kept" 'manifest_ok 2026-01-02 $((SRC_FILES + 1))'
  check "LATEST = the rerun" '[ "$(cat "$FS/LATEST")" = "$RERUN" ]'

  # 4. A missing source folder fails that area only; a symlinked one is refused (BK-001).
  mv "$O/purchase-files" "$T/purchase-files.away"
  run r4.log 2026-01-03 DB=off; rc=$?
  check "a missing area exits 1 and says which" '[ $rc -eq 1 ] && grep -q "FAILED purchase-files" "$T/r4.log"'
  check "status file: ok false, failed = the step name only" 'grep -q "\"ok\":false" "$SJ" && steps_are "\"purchase-files\"" && ! grep -q "/" "$SJ"'
  check "the other areas are still snapshotted" '[ -f "$FS/2026-01-03/tool-photos/a.jpg" ] && [ ! -e "$FS/2026-01-03/purchase-files" ] && [ "$(cat "$FS/LATEST")" = 2026-01-03 ]'
  mv "$T/purchase-files.away" "$O/purchase-files"
  if ln -s "$O/receipt-files" "$T/receipts-link" 2>/dev/null && [ -L "$T/receipts-link" ]; then
    mv "$O/sitedoc-files" "$T/sitedoc-files.real"; ln -s "$T/sitedoc-files.real" "$O/sitedoc-files"
    run r4b.log 2026-01-03 DB=off; rc=$?
    check "BK-001: a symlinked source folder is refused, the rest still copied" '[ $rc -eq 1 ] && grep -q "FAILED sitedoc-files(source" "$T/r4b.log" && steps_are "\"sitedoc-files\"" && [ -d "$FS/$(cat "$FS/LATEST")/tool-photos" ] && [ ! -e "$FS/$(cat "$FS/LATEST")/sitedoc-files" ]'
    rm -f "$O/sitedoc-files"; mv "$T/sitedoc-files.real" "$O/sitedoc-files"; rm -f "$T/receipts-link"
  else
    echo "self-test: skip symlinked-source case (no symlinks here)"
  fi

  # 5. Retention, and the old 14-day rule kept away from files/.
  mkdir -p "$FS/2025-09-01/tool-photos"; printf 'old' > "$FS/2025-09-01/tool-photos/old.jpg"
  printf '#path\tsize\tsha256\tmtime\tinode\n' > "$FS/2025-09-01/MANIFEST.tsv"
  printf 'x' > "$B/dev-20250801-0130.db.gz"; touch -d '100 days ago' "$B/dev-20250801-0130.db.gz"
  printf 'x' > "$B/dev-20251110-0130.db.gz"; touch -d '20 days ago' "$B/dev-20251110-0130.db.gz"
  printf 'x' > "$B/pre-deploy-old.db"; touch -d '20 days ago' "$B/pre-deploy-old.db"
  printf 'x' > "$B/pre-deploy-new.db"
  : > "$B/empty-leftover.tar.gz"; touch -d '2 hours ago' "$B/empty-leftover.tar.gz"
  : > "$B/empty-being-written.tar.gz"
  run r5.log 2026-01-04 DB=off; rc=$?
  check "night 5 exits 0" '[ $rc -eq 0 ]'
  check "a re-appeared area links to its last snapshot" '[ "$(inode "$FS/2026-01-02/purchase-files/q1.pdf")" = "$(inode "$FS/2026-01-04/purchase-files/q1.pdf")" ] || [ "$(inode "$FS/$RERUN/purchase-files/q1.pdf")" = "$(inode "$FS/2026-01-04/purchase-files/q1.pdf")" ]'
  check "a snapshot over 90 days old is removed" '[ ! -e "$FS/2025-09-01" ] && [ -d "$FS/2026-01-01" ]'
  check "a database copy over 90 days old is removed, a 20-day one kept" '[ ! -e "$B/dev-20250801-0130.db.gz" ] && [ -e "$B/dev-20251110-0130.db.gz" ]'
  check "other top-level files keep the 14-day rule" '[ ! -e "$B/pre-deploy-old.db" ] && [ -e "$B/pre-deploy-new.db" ]'
  check "BK-004: an empty top-level file goes only once over an hour old" '[ ! -e "$B/empty-leftover.tar.gz" ] && [ -e "$B/empty-being-written.tar.gz" ]'
  check "old-dated and empty files inside snapshots survive" '[ -f "$FS/2026-01-01/tool-photos/a.jpg" ] && [ -f "$FS/2026-01-04/invoice-files/empty.pdf" ] && [ -f "$FS/.canary-old" ] && [ -f "$FS/.canary-empty" ]'

  # 6. The unpatched old script would delete inside files/: refuse to snapshot.
  printf '%s\n' 'find "$D" -type f -mtime +14 -delete' > "$T/old-unpatched"
  run r6.log 2026-01-05 DB=off OLD_SCRIPT="$T/old-unpatched"; rc=$?
  check "an unpatched old script blocks the snapshot" '[ $rc -eq 1 ] && grep -q "old-script" "$T/r6.log" && [ ! -e "$FS/2026-01-05" ]'
  check "status file: the step name, never the path in its message" 'steps_are "\"old-script-unpatched\"" && ! grep -q "/" "$SJ"'

  # 7. Low disk is a failure.
  run r7.log 2026-01-06 DB=off MIN_FREE_GB=999999999; rc=$?
  check "free disk under the limit fails (low-disk)" '[ $rc -eq 1 ] && grep -q "low-disk" "$T/r7.log"'
  check "status file: both low-disk steps" 'steps_are "\"low-disk-no-snapshot\",\"low-disk\""'

  # 8. BK-002: a canary deleted (something cleaning inside files/) fails, and it's put back.
  rm -f "$FS/.canary-old"
  run r8.log 2026-01-07 DB=off; rc=$?
  check "BK-002: a missing canary fails old-script-deleting-inside-files" '[ $rc -eq 1 ] && steps_are "\"old-script-deleting-inside-files\""'
  check "BK-002: the canary is put back" '[ -f "$FS/.canary-old" ] && [ "$(date -r "$FS/.canary-old" +%Y)" = 2000 ]'
  run r8b.log 2026-01-07 DB=off; rc=$?
  check "BK-002: the next run is clean again" '[ $rc -eq 0 ]'

  # 9. BK-009: the database step.
  if [ $HAVE_SQLITE -eq 1 ]; then
    printf 'keep me' > "$B/dev-20260108-0130.db.gz"
    run r9.log 2026-01-08 DB=on BACKUP_STAMP=20260108-0130; rc=$?
    check "BK-009: an existing dev-<stamp> file is refused and left as it was" '[ $rc -eq 1 ] && steps_are "\"database\"" && [ "$(cat "$B/dev-20260108-0130.db.gz")" = "keep me" ] && [ ! -e "$B/dev-20260108-0130.db" ]'
    run r9b.log 2026-01-08 DB=on BACKUP_STAMP=20260108-0131 DB_PATH="$O/app/prisma/missing.db"; rc=$?
    check "BK-009: a missing database fails and leaves nothing behind" '[ $rc -eq 1 ] && steps_are "\"database\"" && [ ! -e "$B/dev-20260108-0131.db" ] && [ ! -e "$B/dev-20260108-0131.db.gz" ] && [ ! -e "$O/app/prisma/missing.db" ]'
    rm -f "$B/dev-20260108-0130.db.gz"   # the planted file (not a real copy) - so the drill below checks a real one
  fi
  if [ $LINUX -eq 1 ] && command -v flock >/dev/null 2>&1; then
    flock "$FS/.lock" sleep 6 & lp=$!
    sleep 1
    run r9c.log 2026-01-09 DB=off; rc=$?
    wait $lp
    check "BK-009: a second run while one holds the lock does nothing and fails" '[ $rc -eq 1 ] && steps_are "\"another-run-in-progress\"" && [ ! -e "$FS/2026-01-09" ]'
  else
    echo "self-test: skip the lock case (needs Linux flock)"
  fi

  # 10. BK-001: an unsafe backup folder - nothing is written into it.
  mkdir -p "$T/elsewhere"; chmod 700 "$T/elsewhere"
  if ln -s "$T/elsewhere" "$T/srv/backups-link" 2>/dev/null && [ -L "$T/srv/backups-link" ]; then
    run r10.log 2026-01-10 DB=off BACKUP_DIR="$T/srv/backups-link"; rc=$?
    check "BK-001: a symlinked backup folder is refused, nothing written" '[ $rc -eq 1 ] && steps_are "\"backup-folder-unsafe\"" && [ -z "$(ls -A "$T/elsewhere")" ]'
  else
    echo "self-test: skip symlinked-folder case (no symlinks here)"
  fi
  if [ $LINUX -eq 1 ]; then
    mkdir -p "$T/srv/open"; chmod 777 "$T/srv/open"
    run r10b.log 2026-01-10 DB=off BACKUP_DIR="$T/srv/open"; rc=$?
    check "BK-001: a world-writable backup folder is refused, nothing written" '[ $rc -eq 1 ] && steps_are "\"backup-folder-unsafe\"" && [ -z "$(ls -A "$T/srv/open")" ]'
    chmod 777 "$FS"
    run r10c.log 2026-01-10 DB=off; rc=$?
    check "BK-001: a group / world-writable files/ is refused" '[ $rc -eq 1 ] && steps_are "\"files-folder-unsafe\"" && [ ! -e "$FS/2026-01-10" ]'
    chmod 700 "$FS"
  fi

  # 11. BK-008: retention keeps the newest snapshot holding each area, even an old one.
  for s in $(ls "$FS" | grep -E "$SNAP_RE"); do rm -rf "${FS:?}/$s/purchase-files"; done
  mkdir -p "$FS/2025-08-01/purchase-files" "$FS/2025-08-02/tool-photos"
  printf 'q' > "$FS/2025-08-01/purchase-files/q-old.pdf"; printf 't' > "$FS/2025-08-02/tool-photos/t.jpg"
  mv "$O/purchase-files" "$T/purchase-files.away"
  run r11.log 2026-01-11 DB=off; rc=$?
  check "BK-008: the only snapshot holding an area is kept past 90 days; an old one without it is removed" '[ -f "$FS/2025-08-01/purchase-files/q-old.pdf" ] && [ ! -e "$FS/2025-08-02" ]'
  mv "$T/purchase-files.away" "$O/purchase-files"

  # 11b. BK-019: the copy itself refuses a source that isn't (any longer) the real folder - with the earlier check
  # skipped, as if the folder changed between that check and the copy.
  mv "$O/compliance-files" "$T/compliance-files.away"
  run r11b.log 2026-01-11 DB=off OBV2_SKIP_PRECHECK=1; rc=$?
  check "BK-019: a source gone by copy time is refused by the copy step itself" '[ $rc -eq 1 ] && grep -q "FAILED compliance-files(source .* moved or became a link while copying)" "$T/r11b.log" && [ ! -e "$FS/$(cat "$FS/LATEST")/compliance-files" ]'
  mv "$T/compliance-files.away" "$O/compliance-files"
  mkdir -p "$T/real-compliance"; cp -p "$O/compliance-files"/* "$T/real-compliance/"
  if ln -s "$T/real-compliance" "$T/link-test" 2>/dev/null && [ -L "$T/link-test" ]; then
    rm -f "$T/link-test"; mv "$O/compliance-files" "$T/compliance-files.away"; ln -s "$T/real-compliance" "$O/compliance-files"
    run r11c.log 2026-01-11 DB=off OBV2_SKIP_PRECHECK=1; rc=$?
    check "BK-019: a source that became a symlink is refused by the copy step itself" '[ $rc -eq 1 ] && grep -q "FAILED compliance-files(source .* moved or became a link while copying)" "$T/r11c.log"'
    rm -f "$O/compliance-files"; mv "$T/compliance-files.away" "$O/compliance-files"
  else
    echo "self-test: skip the BK-019 symlink case (no symlinks here)"
  fi

  # 12. The restore drill, if it's installed next to this script.
  DRILL=""
  for c in "$(dirname "$SELF")/backup-restore-drill.sh" "$(dirname "$SELF")/operations-backup-drill"; do
    if [ -f "$c" ]; then DRILL=$c; break; fi
  done
  if [ -n "$DRILL" ]; then
    denv() { env OBV2_TEST=1 OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" "$@"; }
    run r12.log 2026-01-12 DB=off   # a fresh LATEST with every area for the drill
    denv sh "$DRILL" "$(cat "$FS/LATEST")" > "$T/d1.log" 2>&1; rc=$?
    if [ $HAVE_SQLITE -eq 1 ]; then
      check "the drill passes on a good backup" '[ $rc -eq 0 ] && grep -q "PASS" "$T/d1.log"'
    else
      check "the drill passes the file part (no sqlite3 here)" 'grep -q "drill: ok   copy" "$T/d1.log"'
    fi
    denv sh "$DRILL" --compare > "$T/d3.log" 2>&1; rc=$?
    check "drill --compare: the live folders match the LATEST snapshot (nested uploads-tmp skipped)" '[ $rc -eq 0 ] && grep -q "drill: PASS" "$T/d3.log"'
    printf 'late' > "$O/receipt-files/late.jpg"; touch -d '2025-01-01 10:00' "$O/receipt-files/late.jpg"
    denv sh "$DRILL" --compare > "$T/d4.log" 2>&1; rc=$?
    check "drill --compare: an older live file missing from the snapshot fails" '[ $rc -eq 1 ] && grep -q "receipt-files: 1 of 2 live file(s) are not in the snapshot" "$T/d4.log"'
    rm -f "$O/receipt-files/late.jpg"
    LS=$(cat "$FS/LATEST")
    printf 'tampered' >> "$FS/$LS/tool-photos/a.jpg"
    denv sh "$DRILL" "$LS" tool-photos/a.jpg > "$T/d2.log" 2>&1; rc=$?
    check "the drill fails on a changed backup file" '[ $rc -eq 1 ] && grep -q "FAIL" "$T/d2.log"'
  else
    echo "self-test: skip the drill (backup-restore-drill.sh / operations-backup-drill not found next to this script)"
  fi

  if [ $ST_FAILED -ne 0 ]; then
    echo "self-test: FAILED - the run logs are below"
    for l in "$T"/*.log; do echo "--- $l"; cat "$l"; done
    return 1
  fi
  echo "self-test: PASS"
  return 0
}

if [ "${1:-}" = "--self-test" ]; then self_test "$0"; exit $?; fi
if [ "${1:-}" = "--print-config" ]; then
  printf 'D=%s\nSTATUS_DIR=%s\nOPS_ROOT=%s\nDB_PATH=%s\nESTIMATING_DATA=%s\nOLD_SCRIPT=%s\n' "$D" "$STATUS_DIR" "$OPS_ROOT" "$DB_PATH" "$ESTIMATING_DATA" "$OLD_SCRIPT"
  exit 0
fi
if [ $# -gt 0 ]; then echo "usage: $ME [--self-test | --print-config]   (DB=off $ME skips the database copy)" >&2; exit 2; fi

# ------------------------------------------------------------------------------------------------------------- the nightly run
FAILED=""
STEPS=""
FREE=""
fail() { printf '%s: FAILED %s\n' "$ME" "$1" >&2; FAILED="$FAILED $1"; STEPS="$STEPS $(printf '%s' "${1%%[(]*}" | tr -cd 'a-z0-9-')"; }
keep() { if [ -s "$1" ]; then return 0; fi; rm -f "$1"; return 1; }
human() { awk -v b="$1" 'BEGIN { split("B K M G T", u, " "); i = 1; while (b >= 1024 && i < 5) { b /= 1024; i++ }; if (i == 1) printf "%dB", b; else printf "%.1f%s", b, u[i] }'; }
free_kb() { df -Pk "$D" 2>/dev/null | awk 'NR == 2 { print $4 }'; }
list_snaps() { ls -1 "$F" 2>/dev/null | grep -E "$SNAP_RE" | LC_ALL=C sort; }
# BK-001: a real folder (no symlink anywhere in its path), owned by root (the self-test: its own user), no group /
# world write.
safe_dir() {
  [ -d "$1" ] && [ ! -L "$1" ] || return 1
  [ "$(realpath -e -- "$1" 2>/dev/null)" = "$1" ] || return 1
  [ "$(stat -c %u -- "$1" 2>/dev/null)" = "$OWNER_UID" ] || return 1
  [ -z "$(find "$1" -maxdepth 0 -perm /022 -print 2>/dev/null)" ] || return 1
}
# The status file for the app's morning check: step names only (never a path or a detail), temp file + rename.
write_status() {
  if [ -e "$STATUS_DIR" ] || [ -L "$STATUS_DIR" ]; then
    [ -d "$STATUS_DIR" ] && [ ! -L "$STATUS_DIR" ] && [ "$(stat -c %u -- "$STATUS_DIR")" = "$OWNER_UID" ] || return 1
  else
    mkdir "$STATUS_DIR" || return 1
  fi
  chmod 755 "$STATUS_DIR" || return 1
  if [ -n "$STEPS" ]; then okv=false; else okv=true; fi
  # shellcheck disable=SC2086
  fl=$(for s in $STEPS; do printf '%s\n' "$s"; done | awk 'NF && !seen[$0]++ { printf "%s\"%s\"", (n++ ? "," : ""), $0 }')
  fg=null
  if [ -n "$FREE" ]; then fg=$(awk -v k="$FREE" 'BEGIN { printf "%.1f", k / 1048576 }'); fi
  st="$STATUS_DIR/.v2.json.$$"
  if printf '{"name":"v2","ok":%s,"finishedAt":"%s","failed":[%s],"freeGb":%s}\n' "$okv" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$fl" "$fg" > "$st" \
    && chmod 644 "$st" && mv -fT "$st" "$STATUS_DIR/v2.json"; then return 0; fi
  rm -f "$st"; return 1
}
finish() { # the log line, the status file, the exit code
  [ -n "$FREE" ] || FREE=$(free_kb)
  TOTAL=$(du -sk "$D" 2>/dev/null | awk '{ print $1 }')
  if [ -n "$FREE" ]; then FREE_NOTE="free=$(human $((FREE * 1024)))"; else FREE_NOTE="free=?"; fi
  echo "$ME: $SNAP_NOTE areas=$AREAS_OK/$AREAS_ALL files=$NFILES added=$(human "$ADDED") total=$(human $((${TOTAL:-0} * 1024))) $FREE_NOTE $DB_NOTE ($STAMP)"
  if ! write_status; then printf '%s: FAILED status-file\n' "$ME" >&2; FAILED="$FAILED status-file"; fi
  if [ -n "$FAILED" ]; then echo "$ME: finished with failures:$FAILED" >&2; exit 1; fi
  echo "$ME: ok"
  exit 0
}

SNAP_NOTE="snapshot=none"
DB_NOTE="db=$DB"
ADDED=0
NFILES=0
AREAS_OK=0
AREAS_ALL=7
case "$TODAY" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) fail "bad-date"; finish ;; esac
case "$STAMP" in [0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-[0-9][0-9][0-9][0-9]) ;; *) fail "bad-date"; finish ;; esac
case "$KEEP_DAYS$MIN_FREE_GB" in *[!0-9]*) fail "bad-settings"; finish ;; esac

# 0. BK-001: the backup folder and files/ must be safe before anything is written there; BK-009: one lock for it all.
if ! safe_dir "$D" || ! safe_dir "$(dirname "$D")"; then
  fail "backup-folder-unsafe($D must be a real folder, not a symlink, owned by root, not group / world writable)"
  finish
fi
if [ ! -e "$F" ] && [ ! -L "$F" ]; then mkdir "$F" && chmod 700 "$F" || { fail "files-folder"; finish; }; fi
if ! safe_dir "$F"; then fail "files-folder-unsafe($F)"; finish; fi
if ! command -v flock >/dev/null 2>&1; then fail "no-flock"; finish; fi
exec 9>"$F/.lock"
if ! flock -n 9; then fail "another-run-in-progress"; finish; fi

# BK-002: the canaries. Missing (once there are snapshots) = something deletes inside files/. Always put back.
if list_snaps | grep -q . && { [ ! -f "$F/.canary-old" ] || [ ! -f "$F/.canary-empty" ]; }; then
  fail "old-script-deleting-inside-files(a canary in $F disappeared)"
fi
if [ ! -f "$F/.canary-old" ]; then printf 'canary - an old-dated file that must never be deleted (BK-002)\n' > "$F/.canary-old"; fi
touch -d '2000-01-01 00:00' "$F/.canary-old" 2>/dev/null
if [ ! -f "$F/.canary-empty" ]; then : > "$F/.canary-empty"; fi

# 1. The database, unless DB=off (BK-009: read-only open, never over an existing file, clean up only our own files).
if [ "$DB" = "off" ]; then
  DB_NOTE="db=off"
else
  DBF="$D/dev-$STAMP.db"
  if [ ! -f "$DB_PATH" ]; then
    fail "database(no database file)"; DB_NOTE="db=FAILED"
  elif [ -e "$DBF" ] || [ -e "$DBF.gz" ] || [ -L "$DBF" ] || [ -L "$DBF.gz" ]; then
    fail "database(dev-$STAMP already there - left as it was)"; DB_NOTE="db=FAILED"
  else
    # Neither file was there (checked just above, under the lock), so on a failure whatever is there now is this run's
    # own - a half-written copy included - and only that is removed.
    if sqlite3 -readonly -cmd ".timeout 10000" "$DB_PATH" ".backup $DBF" \
       && sqlite3 "$DBF" "PRAGMA integrity_check;" | grep -qx ok \
       && gzip "$DBF" && keep "$DBF.gz"; then
      DB_NOTE="db=dev-$STAMP.db.gz"
    else
      rm -f -- "$DBF" "$DBF.gz"
      fail database; DB_NOTE="db=FAILED"
    fi
  fi
fi

# 2. File snapshots.
SNAPSHOTS=yes
# The old script's cleanup is recursive: unpatched, it would delete old-dated and empty files INSIDE the snapshots
# every night. The installer changes those two lines; until then, no snapshots.
if [ -f "$OLD_SCRIPT" ] && grep -Fq -e 'find "$D" -type f -mtime +14 -delete' -e 'find "$D" -type f -size 0 -delete' "$OLD_SCRIPT"; then
  fail "old-script-unpatched($OLD_SCRIPT would delete inside $F - see docs/backups/BACKUPS-V2.md)"
  SNAPSHOTS=no
fi
FREE_START=$(free_kb)
if [ "$SNAPSHOTS" = yes ] && [ -n "$FREE_START" ] && [ "$FREE_START" -lt $((MIN_FREE_GB * 1048576 / 4)) ]; then
  fail "low-disk-no-snapshot(free $(human $((FREE_START * 1024))))"
  SNAPSHOTS=no
fi
if [ "$SNAPSHOTS" = yes ]; then
  # Leftovers of a run that was cut off (only ever this script's own build folders; we hold the lock).
  for p in "$F"/.partial-*; do if [ -e "$p" ] || [ -L "$p" ]; then rm -rf -- "$p"; fi; done
  PART="$F/.partial-$TODAY-$$"
  W="$PART/.work"
  if ! mkdir -p "$W"; then fail "files-folder"; SNAPSHOTS=no; fi
fi

prev_of() { # newest snapshot that has a complete copy of area $1
  list_snaps | LC_ALL=C sort -r | while IFS= read -r s; do
    if [ -d "$F/$s/$1" ] && [ ! -L "$F/$s/$1" ]; then printf '%s\n' "$F/$s/$1"; break; fi
  done
}

snap_area() { # snap_area <name> <source folder> [extra rsync options]
  name=$1; src=$2; shift 2
  # (OBV2_SKIP_PRECHECK=1, self-test only, skips these two checks so the BK-019 one below is tested on its own.)
  if [ "${OBV2_TEST:-}" != 1 ] || [ "${OBV2_SKIP_PRECHECK:-}" != 1 ]; then
    if [ -L "$src" ] || { [ -e "$src" ] && [ "$(realpath -e -- "$src" 2>/dev/null)" != "$src" ]; }; then
      fail "$name(source $src is a symlink or not its real path)"; return
    fi
    if [ ! -d "$src" ]; then fail "$name(no source folder $src)"; return; fi
  fi
  prev=$(prev_of "$name")
  tmp="$PART/$name.tmp"
  log="$W/rsync-$name.log"
  rm -rf -- "$tmp"
  # BK-019: no gap between the check above and the copy - rsync runs from INSIDE the folder (cd -P), and only if that
  # folder's physical path is still the configured one; it copies "./". 97 = the folder moved or became a link.
  if [ -n "$prev" ]; then
    ( cd -P -- "$src" 2>/dev/null || exit 97; [ "$(pwd -P)" = "$src" ] || exit 97
      exec rsync -a --numeric-ids --stats "--link-dest=$prev" "$@" ./ "$tmp/" ) > "$log" 2>&1; rc=$?
    printf '%s\n' "$(dirname "$prev")" >> "$W/prevdirs"
  else
    ( cd -P -- "$src" 2>/dev/null || exit 97; [ "$(pwd -P)" = "$src" ] || exit 97
      exec rsync -a --numeric-ids --stats "$@" ./ "$tmp/" ) > "$log" 2>&1; rc=$?
  fi
  if [ $rc -eq 97 ]; then rm -rf -- "$tmp"; fail "$name(source $src moved or became a link while copying)"; return; fi
  # 24 = a source file vanished while copying (e.g. a temporary file): the rest is a good copy.
  if [ $rc -ne 0 ] && [ $rc -ne 24 ]; then
    tail -n 5 "$log" >&2
    rm -rf -- "$tmp"
    fail "$name(rsync exit $rc)"
    return
  fi
  if ! mv -T "$tmp" "$PART/$name"; then rm -rf -- "$tmp"; fail "$name(rename)"; return; fi
  b=$(sed -n 's/^Total transferred file size: \([0-9,]*\) bytes.*/\1/p' "$log" | tr -d ,)
  ADDED=$((ADDED + ${b:-0}))
  AREAS_OK=$((AREAS_OK + 1))
  AREAS_DONE="$AREAS_DONE $name"
}

build_manifest() { # MANIFEST.tsv for the areas in $PART, reusing the hash of a hard-linked (unchanged) file
  ( cd "$PART" || exit 1
    : > "$W/cur.tsv"; : > "$W/ref.tsv"; : > "$W/known.tsv"; : > "$W/need.tsv"; : > "$W/hashed.txt"; : > "$W/new.tsv"
    # A name with a tab, CR or newline can't go in a tab-separated list: counted and reported, never hidden.
    # shellcheck disable=SC2086
    find $AREAS_DONE -type f ! -path "*$TAB*" ! -path "*$CR*" ! -path "*$NL*" -printf '%p\t%s\t%T@\t%i\n' > "$W/cur.tsv" || exit 1
    # shellcheck disable=SC2086
    odd=$(find $AREAS_DONE -type f \( -path "*$TAB*" -o -path "*$CR*" -o -path "*$NL*" \) -printf 'x' | wc -c | tr -d ' ')
    # REHASH=all: hash every file again (e.g. once a month by hand) instead of trusting earlier manifests.
    if [ -s "$W/prevdirs" ] && [ "${REHASH:-}" != all ]; then
      LC_ALL=C sort -u "$W/prevdirs" | while IFS= read -r pd; do
        if [ -f "$pd/MANIFEST.tsv" ]; then cat "$pd/MANIFEST.tsv"; fi
      done > "$W/ref.tsv"
    fi
    # Same path + size + mtime + inode as in an earlier manifest = the same (hard-linked) file: reuse its hash.
    awk -F '\t' -v OFS='\t' -v ref="$W/ref.tsv" -v known="$W/known.tsv" -v need="$W/need.tsv" '
      FILENAME == ref { if (substr($0, 1, 1) != "#" && NF == 5 && $3 ~ /^[0-9a-f]+$/ && length($3) == 64) h[$1 SUBSEP $2 SUBSEP $4 SUBSEP $5] = $3; next }
      { k = $1 SUBSEP $2 SUBSEP $3 SUBSEP $4; if (k in h) print $1, $2, h[k], $3, $4 > known; else print > need }
    ' "$W/ref.tsv" "$W/cur.tsv" || exit 1
    if [ -s "$W/need.tsv" ]; then
      cut -f 1 "$W/need.tsv" | tr '\n' '\0' | xargs -0 -r sha256sum -z -- > "$W/hashed.z" || exit 1
      tr '\0' '\n' < "$W/hashed.z" > "$W/hashed.txt"
    fi
    awk -F '\t' -v OFS='\t' -v hashed="$W/hashed.txt" '
      FILENAME == hashed { hx = substr($0, 1, 64); if (hx ~ /^[0-9a-f]+$/) h[substr($0, 67)] = hx; next }
      { if ($1 in h) print $1, $2, h[$1], $3, $4; else { print "no hash for " $1 > "/dev/stderr"; bad = 1 } }
      END { exit bad }
    ' "$W/hashed.txt" "$W/need.tsv" > "$W/new.tsv" || exit 1
    { printf '#path\tsize\tsha256\tmtime\tinode\n'; cat "$W/known.tsv" "$W/new.tsv" | LC_ALL=C sort; } > "$W/MANIFEST.tsv" || exit 1
    rows=$(grep -vc '^#' "$W/MANIFEST.tsv")
    want=$(wc -l < "$W/cur.tsv" | tr -d ' ')
    if [ "$rows" -ne "$want" ]; then echo "manifest has $rows lines for $want files" >&2; exit 1; fi
    mv -T "$W/MANIFEST.tsv" "$PART/MANIFEST.tsv" || exit 1
    echo "$rows $odd" > "$W/counts"
  )
}

if [ "$SNAPSHOTS" = yes ]; then
  AREAS_DONE=""
  snap_area tool-photos "$OPS_ROOT/tool-photos"
  snap_area invoice-files "$OPS_ROOT/invoice-files"
  snap_area receipt-files "$OPS_ROOT/receipt-files"
  snap_area compliance-files "$OPS_ROOT/compliance-files"
  snap_area purchase-files "$OPS_ROOT/purchase-files"
  snap_area sitedoc-files "$OPS_ROOT/sitedoc-files"
  snap_area estimating "$ESTIMATING_DATA" --exclude=uploads-tmp/
  if [ $AREAS_OK -eq 0 ]; then
    rm -rf -- "$PART"
  else
    MANIFEST_OK=no
    if build_manifest; then
      MANIFEST_OK=yes
      read -r NFILES ODD < "$W/counts"
      if [ "$ODD" -gt 0 ]; then echo "$ME: note: $ODD file(s) with a tab or line break in the name are in the snapshot but not in MANIFEST.tsv" >&2; fi
    else
      fail manifest
    fi
    rm -rf -- "$W"
    SNAP="$TODAY"
    if [ -e "$F/$SNAP" ] || [ -L "$F/$SNAP" ]; then SNAP="${TODAY}_$(date +%H%M%S)"; fi
    if [ -e "$F/$SNAP" ] || [ -L "$F/$SNAP" ]; then
      rm -rf -- "$PART"; fail "snapshot-name($SNAP exists)"
    elif mv -T "$PART" "$F/$SNAP"; then
      SNAP_NOTE="snapshot=$SNAP"
      if [ "$MANIFEST_OK" = yes ]; then
        if ! { printf '%s\n' "$SNAP" > "$F/LATEST.tmp" && mv -fT "$F/LATEST.tmp" "$F/LATEST"; }; then fail latest; fi
      else
        SNAP_NOTE="snapshot=$SNAP(no-manifest)"
      fi
    else
      rm -rf -- "$PART"; fail "snapshot-rename"
    fi
  fi
fi

# 3. Retention. Snapshots: by folder date, older than KEEP_DAYS, never the LATEST one, the newest one, or the newest
# one holding each area (BK-008: an area that keeps failing still has its last copy).
CUTOFF=$(date -d "$TODAY -$KEEP_DAYS days" +%Y%m%d 2>/dev/null)
if [ -z "$CUTOFF" ]; then
  fail "retention(date)"
else
  KEEP=" $(cat "$F/LATEST" 2>/dev/null || true) $(list_snaps | tail -n 1) "
  for a in $AREAS; do KEEP="$KEEP$(prev_of "$a" | sed 's|.*/\([^/]*\)/[^/]*$|\1|') "; done
  for s in $(list_snaps); do
    sd=$(printf '%s' "$s" | cut -c1-10 | tr -d -)
    case "$KEEP" in *" $s "*) continue ;; esac
    if [ "$sd" -lt "$CUTOFF" ]; then rm -rf -- "${F:?}/$s" || fail "retention($s)"; fi
  done
fi
# Database copies: KEEP_DAYS (they were 14 days in the old script). BK-005: only ever -execdir rm.
find "$D" -maxdepth 1 -type f -name 'dev-*.db.gz' -mtime +"$KEEP_DAYS" -execdir rm -f -- {} + || fail "retention(db)"
# Every other file in $D: the old rule (older than 14 days; empty ones once over an hour old - BK-004: never one the old
# script is still writing), except the files/ tree and the database copies.
find "$D" -path "$F" -prune -o -type f -mtime +14 ! -path "$D/dev-*.db.gz" -execdir rm -f -- {} + || fail "retention(14-day)"
find "$D" -path "$F" -prune -o -type f -size 0 -mmin +60 -execdir rm -f -- {} + || fail "retention(empty)"

# 4. The free-disk check, the log line, the status file.
FREE=$(free_kb)
if [ -z "$FREE" ]; then
  fail "disk-check"
elif [ "$FREE" -lt $((MIN_FREE_GB * 1048576)) ]; then
  fail "low-disk(free under ${MIN_FREE_GB}G)"
fi
finish
