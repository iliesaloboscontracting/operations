#!/bin/sh
# operations-backup-v2 - nightly server backup whose file copies share unchanged files (BU-001d, 30 Nov 2026,
# Ilies: "approve the backup plan"). Plan: operations-agent-log/reports/Backups - copy only new files (BU-001d plan,
# 30 Nov 2026).md. Runbook: docs/backups/BACKUPS-V2.md.
#
# Installed as /usr/local/bin/operations-backup-v2 and run as root by operations-backup-v2.service. POSIX sh (dash).
# It makes no network calls.
#
#  - Database: the same as the old script: SQLite .backup + integrity check + gzip -> $D/dev-<stamp>.db.gz, kept
#    90 days. DB=off skips it (the side-by-side week, while the old script still makes the night's copy).
#  - Files: each area is copied to $D/files/<YYYY-MM-DD>/<area>/ with rsync --link-dest=<the newest earlier snapshot of
#    that area>. Unchanged files become hard links (no extra space) and only new or changed files are copied. A
#    snapshot is built under $D/files/.partial-* and renamed into place only when it's done. A second run on the same
#    day makes <YYYY-MM-DD>_<HHMMSS>; an existing snapshot is never replaced.
#  - $D/files/<snapshot>/MANIFEST.tsv: one line per file (path, size, sha256, mtime, inode; tab-separated, LF, sorted).
#    A path is relative to the snapshot folder, e.g. tool-photos/123-abc.jpg. $D/files/LATEST names the newest
#    snapshot that has a manifest.
#  - Retention: snapshot folders under $D/files/ and $D/dev-*.db.gz older than 90 days. Every other file in $D keeps
#    the old rule (older than 14 days, or empty, is removed), but never anything under $D/files/.
#  - Each step runs on its own and a failure doesn't stop the rest. Exit 1 if anything failed, so systemd shows it.
#    Free disk under 20 GB is a failure ("low-disk"). Under a quarter of that at the start, no file snapshot is taken.
#  - At the end of every run: $BACKUP_STATUS_DIR/v2.json (default /srv/operations/backup-status; folder 755, file 644,
#    root's) = {"name":"v2","ok":..,"finishedAt":"<UTC ISO>","failed":[step names only],"freeGb":..}, written to a temp
#    file and renamed. The app reads it every morning and alerts the owner (src/lib/backupWatch.ts).
#
#   operations-backup-v2               the nightly run
#   DB=off operations-backup-v2        the same without the database copy
#   REHASH=all operations-backup-v2    hash every file again instead of reusing the hash of an unchanged (hard-linked)
#                                      file from the previous manifest
#   operations-backup-v2 --self-test   runs it all against a throwaway tree in a temp folder (real rsync and sqlite3),
#                                      then the restore drill; touches nothing under /srv
#
# The variables below can be set from outside for --self-test only; the systemd unit sets nothing but DB.
set -u
umask 077

OPS_ROOT=${OPS_ROOT:-/srv/operations}
D=${BACKUP_DIR:-$OPS_ROOT/backups}
DB_PATH=${DB_PATH:-$OPS_ROOT/app/prisma/dev.db}
ESTIMATING_DATA=${ESTIMATING_DATA:-/srv/estimating/app/data}
OLD_SCRIPT=${OLD_SCRIPT:-/usr/local/bin/operations-backup}
DB=${DB:-on}
KEEP_DAYS=${KEEP_DAYS:-90}
MIN_FREE_GB=${MIN_FREE_GB:-20}
F="$D/files"
STATUS_DIR=${BACKUP_STATUS_DIR:-/srv/operations/backup-status}
ME=operations-backup-v2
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
  trap 'rm -rf "$T"' EXIT INT TERM
  ST_FAILED=0
  ok() { echo "self-test: ok   $*"; }
  no() { echo "self-test: FAIL $*"; ST_FAILED=1; }
  check() { if eval "$2"; then ok "$1"; else no "$1"; fi; }
  inode() { find "$1" -maxdepth 0 -printf '%i'; }
  O="$T/srv/operations"; B="$O/backups"; E="$T/srv/estimating/app/data"; FS="$B/files"
  for a in tool-photos invoice-files receipt-files compliance-files purchase-files sitedoc-files; do mkdir -p "$O/$a"; done
  mkdir -p "$O/app/prisma" "$B" "$E/uploads-tmp" "$O/tool-photos/sub"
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
  SRC_FILES=8
  run() { # run <log> <date> [VAR=value ...]
    lg=$1; dt=$2; shift 2
    env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" BACKUP_STATUS_DIR="$T/status" OLD_SCRIPT="$T/no-old-script" MIN_FREE_GB=0 \
      BACKUP_TODAY="$dt" "$@" sh "$SELF" > "$T/$lg" 2>&1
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

  echo "self-test: working in $T"
  # 1. First night: a full copy.
  DBMODE=on; if [ $HAVE_SQLITE -eq 0 ]; then DBMODE=off; fi
  run r1.log 2026-01-01 DB=$DBMODE; rc=$?
  check "night 1 exits 0" '[ $rc -eq 0 ]'
  check "night 1 snapshot has every area" '[ -f "$FS/2026-01-01/tool-photos/a.jpg" ] && [ -f "$FS/2026-01-01/tool-photos/sub/b c.jpg" ] && [ -f "$FS/2026-01-01/estimating/tenders.json" ] && [ -f "$FS/2026-01-01/purchase-files/q1.pdf" ]'
  check "uploads-tmp is left out" '[ ! -e "$FS/2026-01-01/estimating/uploads-tmp" ]'
  check "an empty file is kept in the snapshot" '[ -f "$FS/2026-01-01/invoice-files/empty.pdf" ]'
  check "LATEST = 2026-01-01" '[ "$(cat "$FS/LATEST")" = 2026-01-01 ]'
  check "night 1 manifest matches the files" 'manifest_ok 2026-01-01 $SRC_FILES'
  check "no half snapshot left" '! ls -a "$FS" | grep -q "^\.partial-"'
  if [ $HAVE_SQLITE -eq 1 ]; then
    check "DB=on makes dev-*.db.gz" '[ "$(ls "$B" | grep -c "^dev-.*\.db\.gz$")" -eq 1 ]'
    check "the database copy unzips and passes integrity_check" 'gzip -dc "$B"/dev-*.db.gz > "$T/db.chk" && sqlite3 "$T/db.chk" "PRAGMA integrity_check;" | grep -qx ok'
  else
    echo "self-test: skip database checks (no sqlite3)"
  fi
  check "the log line has size and free disk" 'grep -q "added=.* total=.* free=" "$T/r1.log"'
  SJ="$T/status/v2.json"
  check "status file: ok, no failed steps" 'grep -Eq "^\{\"name\":\"v2\",\"ok\":true,\"finishedAt\":\"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}Z\",\"failed\":\[\],\"freeGb\":[0-9.]+\}$" "$SJ"'
  if [ "$(uname -s)" = Linux ]; then
    check "status folder 755 and file 644, owned by whoever ran it (root on the server)" '[ "$(stat -c %a "$T/status")" = 755 ] && [ "$(stat -c %a "$SJ")" = 644 ] && [ "$(stat -c %u "$SJ")" = "$(id -u)" ]'
  else
    echo "self-test: skip status file permissions (not Linux)"
  fi
  check "no temp status file left" '[ "$(ls -A "$T/status" | grep -c "^\.v2\.json\.")" -eq 0 ]'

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

  # 4. A missing source folder fails that area only.
  mv "$O/purchase-files" "$T/purchase-files.away"
  run r4.log 2026-01-03 DB=off; rc=$?
  check "a missing area exits 1 and says which" '[ $rc -eq 1 ] && grep -q "FAILED purchase-files" "$T/r4.log"'
  check "status file: ok false, failed = the step name only" 'grep -q "\"ok\":false" "$SJ" && grep -q "\"failed\":\[\"purchase-files\"\]" "$SJ" && ! grep -q "/" "$SJ"'
  check "the other areas are still snapshotted" '[ -f "$FS/2026-01-03/tool-photos/a.jpg" ] && [ ! -e "$FS/2026-01-03/purchase-files" ] && [ "$(cat "$FS/LATEST")" = 2026-01-03 ]'
  mv "$T/purchase-files.away" "$O/purchase-files"

  # 5. Retention, and the old 14-day rule kept away from files/.
  mkdir -p "$FS/2025-09-01/tool-photos"; printf 'old' > "$FS/2025-09-01/tool-photos/old.jpg"
  printf '#path\tsize\tsha256\tmtime\tinode\n' > "$FS/2025-09-01/MANIFEST.tsv"
  printf 'x' > "$B/dev-20250801-0130.db.gz"; touch -d '100 days ago' "$B/dev-20250801-0130.db.gz"
  printf 'x' > "$B/dev-20251110-0130.db.gz"; touch -d '20 days ago' "$B/dev-20251110-0130.db.gz"
  printf 'x' > "$B/pre-deploy-old.db"; touch -d '20 days ago' "$B/pre-deploy-old.db"
  printf 'x' > "$B/pre-deploy-new.db"
  : > "$B/empty-leftover.tar.gz"
  run r5.log 2026-01-04 DB=off; rc=$?
  check "night 5 exits 0" '[ $rc -eq 0 ]'
  check "a re-appeared area links to its last snapshot" '[ "$(inode "$FS/2026-01-02/purchase-files/q1.pdf")" = "$(inode "$FS/2026-01-04/purchase-files/q1.pdf")" ] || [ "$(inode "$FS/$RERUN/purchase-files/q1.pdf")" = "$(inode "$FS/2026-01-04/purchase-files/q1.pdf")" ]'
  check "a snapshot over 90 days old is removed" '[ ! -e "$FS/2025-09-01" ] && [ -d "$FS/2026-01-01" ]'
  check "a database copy over 90 days old is removed, a 20-day one kept" '[ ! -e "$B/dev-20250801-0130.db.gz" ] && [ -e "$B/dev-20251110-0130.db.gz" ]'
  check "other top-level files keep the 14-day rule" '[ ! -e "$B/pre-deploy-old.db" ] && [ -e "$B/pre-deploy-new.db" ] && [ ! -e "$B/empty-leftover.tar.gz" ]'
  check "old-dated and empty files inside snapshots survive" '[ -f "$FS/2026-01-01/tool-photos/a.jpg" ] && [ -f "$FS/2026-01-04/invoice-files/empty.pdf" ]'

  # 6. The unpatched old script would delete inside files/: refuse to snapshot.
  printf '%s\n' 'find "$D" -type f -mtime +14 -delete' > "$T/old-unpatched"
  env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" BACKUP_STATUS_DIR="$T/status" OLD_SCRIPT="$T/old-unpatched" MIN_FREE_GB=0 \
    BACKUP_TODAY=2026-01-05 DB=off sh "$SELF" > "$T/r6.log" 2>&1; rc=$?
  check "an unpatched old script blocks the snapshot" '[ $rc -eq 1 ] && grep -q "old-script" "$T/r6.log" && [ ! -e "$FS/2026-01-05" ]'
  check "status file: the step name, never the path in its message" 'grep -q "\"failed\":\[\"old-script-unpatched\"\]" "$SJ" && ! grep -q "/" "$SJ"'

  # 7. Low disk is a failure.
  env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" BACKUP_STATUS_DIR="$T/status" OLD_SCRIPT="$T/no-old-script" MIN_FREE_GB=999999999 \
    BACKUP_TODAY=2026-01-06 DB=off sh "$SELF" > "$T/r7.log" 2>&1; rc=$?
  check "free disk under the limit fails (low-disk)" '[ $rc -eq 1 ] && grep -q "low-disk" "$T/r7.log"'
  check "status file: both low-disk steps" 'grep -q "\"failed\":\[\"low-disk-no-snapshot\",\"low-disk\"\]" "$SJ"'

  # 8. The restore drill, if it's installed next to this script.
  DRILL=""
  for c in "$(dirname "$SELF")/backup-restore-drill.sh" "$(dirname "$SELF")/operations-backup-drill"; do
    if [ -f "$c" ]; then DRILL=$c; break; fi
  done
  if [ -n "$DRILL" ]; then
    env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" sh "$DRILL" > "$T/d1.log" 2>&1; rc=$?
    if [ $HAVE_SQLITE -eq 1 ]; then
      check "the drill passes on a good backup" '[ $rc -eq 0 ] && grep -q "PASS" "$T/d1.log"'
    else
      check "the drill passes the file part (no sqlite3 here)" 'grep -q "drill: ok   copy" "$T/d1.log"'
    fi
    env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" sh "$DRILL" --compare > "$T/d3.log" 2>&1; rc=$?
    check "drill --compare: the live folders match the LATEST snapshot" '[ $rc -eq 0 ] && grep -q "drill: PASS" "$T/d3.log"'
    printf 'late' > "$O/receipt-files/late.jpg"; touch -d '2025-01-01 10:00' "$O/receipt-files/late.jpg"
    env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" sh "$DRILL" --compare > "$T/d4.log" 2>&1; rc=$?
    check "drill --compare: an older live file missing from the snapshot fails" '[ $rc -eq 1 ] && grep -q "receipt-files: 1 of 2 live file(s) are not in the snapshot" "$T/d4.log"'
    rm -f "$O/receipt-files/late.jpg"
    printf 'tampered' >> "$FS/2026-01-04/tool-photos/a.jpg"
    env OPS_ROOT="$O" BACKUP_DIR="$B" ESTIMATING_DATA="$E" sh "$DRILL" 2026-01-04 tool-photos/a.jpg > "$T/d2.log" 2>&1; rc=$?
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
if [ $# -gt 0 ]; then echo "usage: $ME [--self-test]   (DB=off $ME skips the database copy)" >&2; exit 2; fi

# ------------------------------------------------------------------------------------------------------------- the nightly run
FAILED=""
STEPS=""
fail() { printf '%s: FAILED %s\n' "$ME" "$1" >&2; FAILED="$FAILED $1"; STEPS="$STEPS $(printf '%s' "${1%%[(]*}" | tr -cd 'a-z0-9-')"; }
# The status file for the app's morning check: step names only (never a path or a detail), temp file + rename.
write_status() {
  mkdir -p "$STATUS_DIR" && chmod 755 "$STATUS_DIR" || return 1
  if [ -n "$STEPS" ]; then okv=false; else okv=true; fi
  # shellcheck disable=SC2086
  fl=$(for s in $STEPS; do printf '%s\n' "$s"; done | awk 'NF && !seen[$0]++ { printf "%s\"%s\"", (n++ ? "," : ""), $0 }')
  fg=null
  if [ -n "${FREE:-}" ]; then fg=$(awk -v k="$FREE" 'BEGIN { printf "%.1f", k / 1048576 }'); fi
  st="$STATUS_DIR/.v2.json.$$"
  if printf '{"name":"v2","ok":%s,"finishedAt":"%s","failed":[%s],"freeGb":%s}\n' "$okv" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$fl" "$fg" > "$st" \
    && chmod 644 "$st" && mv -f "$st" "$STATUS_DIR/v2.json"; then return 0; fi
  rm -f "$st"; return 1
}
keep() { if [ -s "$1" ]; then return 0; fi; rm -f "$1"; return 1; }
human() { awk -v b="$1" 'BEGIN { split("B K M G T", u, " "); i = 1; while (b >= 1024 && i < 5) { b /= 1024; i++ }; if (i == 1) printf "%dB", b; else printf "%.1f%s", b, u[i] }'; }
free_kb() { df -Pk "$D" 2>/dev/null | awk 'NR == 2 { print $4 }'; }
list_snaps() { ls -1 "$F" 2>/dev/null | grep -E "$SNAP_RE" | LC_ALL=C sort; }

TODAY=${BACKUP_TODAY:-$(date +%Y-%m-%d)}
STAMP=$(date +%Y%m%d-%H%M)
case "$TODAY" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) echo "$ME: bad date $TODAY" >&2; exit 1 ;; esac
case "$KEEP_DAYS$MIN_FREE_GB" in *[!0-9]*) echo "$ME: KEEP_DAYS and MIN_FREE_GB must be whole numbers" >&2; exit 1 ;; esac
if [ ! -d "$D" ]; then echo "$ME: $D not found" >&2; exit 1; fi

# 1. The database (unchanged from the old script), unless DB=off.
if [ "$DB" = "off" ]; then
  DB_NOTE="db=off"
else
  if sqlite3 "$DB_PATH" ".backup $D/dev-$STAMP.db" \
     && sqlite3 "$D/dev-$STAMP.db" "PRAGMA integrity_check;" | grep -qx ok \
     && gzip "$D/dev-$STAMP.db" && keep "$D/dev-$STAMP.db.gz"; then DB_NOTE="db=dev-$STAMP.db.gz"; else rm -f "$D/dev-$STAMP.db" "$D/dev-$STAMP.db.gz"; fail database; DB_NOTE="db=FAILED"; fi
fi

# 2. File snapshots.
SNAP_NOTE="snapshot=none"
ADDED=0
NFILES=0
AREAS_OK=0
AREAS_ALL=7
SNAPSHOTS=yes
# The old script's cleanup is recursive: unpatched, it would delete old-dated and empty files INSIDE the snapshots
# every night. The runbook's install step changes those two lines; until then, no snapshots.
if [ -f "$OLD_SCRIPT" ] && grep -Fq -e 'find "$D" -type f -mtime +14 -delete' -e 'find "$D" -type f -size 0 -delete' "$OLD_SCRIPT"; then
  fail "old-script-unpatched($OLD_SCRIPT would delete inside $F - see docs/backups/BACKUPS-V2.md)"
  SNAPSHOTS=no
fi
FREE_START=$(free_kb)
if [ "$SNAPSHOTS" = yes ] && [ -n "$FREE_START" ] && [ "$FREE_START" -lt $((MIN_FREE_GB * 1048576 / 4)) ]; then
  fail "low-disk-no-snapshot(free $(human $((FREE_START * 1024))))"
  SNAPSHOTS=no
fi
if [ "$SNAPSHOTS" = yes ] && ! { mkdir -p "$F" && chmod 700 "$F"; }; then fail "files-folder"; SNAPSHOTS=no; fi
if [ "$SNAPSHOTS" = yes ] && command -v flock >/dev/null 2>&1; then
  exec 9>"$F/.lock"
  if ! flock -n 9; then fail "another-run-in-progress"; SNAPSHOTS=no; fi
fi

if [ "$SNAPSHOTS" = yes ]; then
  # Leftovers of a run that was cut off (only ever this script's own build folders).
  for p in "$F"/.partial-*; do if [ -e "$p" ]; then rm -rf -- "$p"; fi; done
  PART="$F/.partial-$TODAY-$$"
  W="$PART/.work"
  if ! mkdir -p "$W"; then fail "files-folder"; SNAPSHOTS=no; fi
fi

prev_of() { # newest snapshot that has a complete copy of area $1
  list_snaps | LC_ALL=C sort -r | while IFS= read -r s; do
    if [ -d "$F/$s/$1" ]; then printf '%s\n' "$F/$s/$1"; break; fi
  done
}

snap_area() { # snap_area <name> <source folder> [extra rsync options]
  name=$1; src=$2; shift 2
  if [ ! -d "$src" ]; then fail "$name(no source folder $src)"; return; fi
  prev=$(prev_of "$name")
  tmp="$PART/$name.tmp"
  log="$W/rsync-$name.log"
  rm -rf -- "$tmp"
  if [ -n "$prev" ]; then
    rsync -a --numeric-ids --stats "--link-dest=$prev" "$@" "$src/" "$tmp/" > "$log" 2>&1; rc=$?
    printf '%s\n' "$(dirname "$prev")" >> "$W/prevdirs"
  else
    rsync -a --numeric-ids --stats "$@" "$src/" "$tmp/" > "$log" 2>&1; rc=$?
  fi
  # 24 = a source file vanished while copying (e.g. a temporary file): the rest is a good copy.
  if [ $rc -ne 0 ] && [ $rc -ne 24 ]; then
    tail -n 5 "$log" >&2
    rm -rf -- "$tmp"
    fail "$name(rsync exit $rc)"
    return
  fi
  if ! mv "$tmp" "$PART/$name"; then rm -rf -- "$tmp"; fail "$name(rename)"; return; fi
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
    mv "$W/MANIFEST.tsv" "$PART/MANIFEST.tsv" || exit 1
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
    if [ -e "$F/$SNAP" ]; then SNAP="${TODAY}_$(date +%H%M%S)"; fi
    if [ -e "$F/$SNAP" ]; then
      rm -rf -- "$PART"; fail "snapshot-name($SNAP exists)"
    elif mv "$PART" "$F/$SNAP"; then
      SNAP_NOTE="snapshot=$SNAP"
      if [ "$MANIFEST_OK" = yes ]; then
        if ! { printf '%s\n' "$SNAP" > "$F/LATEST.tmp" && mv "$F/LATEST.tmp" "$F/LATEST"; }; then fail latest; fi
      else
        SNAP_NOTE="snapshot=$SNAP(no-manifest)"
      fi
    else
      rm -rf -- "$PART"; fail "snapshot-rename"
    fi
  fi
fi

# 3. Retention. Snapshots: by folder date, older than KEEP_DAYS, never the LATEST one or the newest one.
CUTOFF=$(date -d "$TODAY -$KEEP_DAYS days" +%Y%m%d 2>/dev/null)
if [ -z "$CUTOFF" ]; then
  fail "retention(date)"
elif [ -d "$F" ]; then
  LATEST_NAME=$(cat "$F/LATEST" 2>/dev/null || true)
  NEWEST=$(list_snaps | tail -n 1)
  for s in $(list_snaps); do
    sd=$(printf '%s' "$s" | cut -c1-10 | tr -d -)
    if [ "$sd" -lt "$CUTOFF" ] && [ "$s" != "$LATEST_NAME" ] && [ "$s" != "$NEWEST" ]; then
      rm -rf -- "${F:?}/$s" || fail "retention($s)"
    fi
  done
fi
# Database copies: KEEP_DAYS (they were 14 days in the old script).
find "$D" -maxdepth 1 -type f -name 'dev-*.db.gz' -mtime +"$KEEP_DAYS" -exec rm -f -- {} + || fail "retention(db)"
# Every other file in $D: the old rule exactly (older than 14 days; empty), except the files/ tree and the database copies.
find "$D" -path "$F" -prune -o -type f -mtime +14 ! -path "$D/dev-*.db.gz" -exec rm -f -- {} + || fail "retention(14-day)"
find "$D" -path "$F" -prune -o -type f -size 0 -exec rm -f -- {} + || fail "retention(empty)"

# 4. The log line, and the free-disk check.
FREE=$(free_kb)
TOTAL=$(du -sk "$D" 2>/dev/null | awk '{ print $1 }')
if [ -z "$FREE" ]; then
  fail "disk-check"
  FREE_NOTE="free=?"
else
  FREE_NOTE="free=$(human $((FREE * 1024)))"
  if [ "$FREE" -lt $((MIN_FREE_GB * 1048576)) ]; then fail "low-disk(free under ${MIN_FREE_GB}G)"; fi
fi
echo "$ME: $SNAP_NOTE areas=$AREAS_OK/$AREAS_ALL files=$NFILES added=$(human "$ADDED") total=$(human $((${TOTAL:-0} * 1024))) $FREE_NOTE $DB_NOTE ($STAMP)"
if ! write_status; then printf '%s: FAILED status-file\n' "$ME" >&2; FAILED="$FAILED status-file"; fi
if [ -n "$FAILED" ]; then echo "$ME: finished with failures:$FAILED" >&2; exit 1; fi
echo "$ME: ok"
