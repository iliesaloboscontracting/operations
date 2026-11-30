#!/bin/sh
# backup-restore-drill - proves a backup can be restored (BU-001d, 30 Nov 2026). READ ONLY: it copies out of the
# backups into its own temp folder, checks, and deletes that temp folder. It never writes under /srv.
# Runbook: docs/backups/BACKUPS-V2.md ("The restore drill"). Installed as /usr/local/bin/operations-backup-drill.
#
#   sudo operations-backup-drill                         a random snapshot and a random file in it
#   sudo operations-backup-drill 2026-12-01              a random file in that snapshot
#   sudo operations-backup-drill 2026-12-01 tool-photos/123-abc.jpg
#   sudo operations-backup-drill --compare [2026-12-01]  the side-by-side week's morning check: every live file older
#                                                        than the snapshot is in it, with the same sha256 (Estimating's
#                                                        changing data/ files: count only); default the LATEST snapshot
#
# Checks:
#  1. the snapshot has as many files as its MANIFEST.tsv says;
#  2. the chosen file, copied to the temp folder, has the manifest's size and sha256;
#  3. the live file, if it still exists, is the same (Estimating's data/ files change by design, so there a difference
#     is a note, not a failure); a file inside a snapshot is NEVER opened for writing - it is the same file (hard
#     link) as in every other snapshot that shares it, so the drill only ever copies it out;
#  4. the newest $D/dev-*.db.gz unzips and passes PRAGMA integrity_check.
# Prints PASS or FAIL; exit 0 / 1.
set -u
umask 077
# BK-012: the folders can be moved only for the self-test (OBV2_TEST=1).
if [ "${OBV2_TEST:-}" = 1 ]; then
  OPS_ROOT=${OPS_ROOT:-/srv/operations}; D=${BACKUP_DIR:-/srv/backups}; ESTIMATING_DATA=${ESTIMATING_DATA:-/srv/estimating/app/data}
else
  OPS_ROOT=/srv/operations; D=/srv/backups; ESTIMATING_DATA=/srv/estimating/app/data
fi
F="$D/files"
TAB=$(printf '\t')
CR=$(printf '\r')
NL='
'
SNAP_RE='^[0-9]{4}-[0-9]{2}-[0-9]{2}(_[0-9]{6})?$'
RESULT=PASS
bad() { printf 'drill: FAIL %s\n' "$*"; RESULT=FAIL; }
ok() { printf 'drill: ok   %s\n' "$*"; }
note() { printf 'drill: note %s\n' "$*"; }

T=$(mktemp -d "${TMPDIR:-/tmp}/operations-drill.XXXXXX") || { echo "drill: FAIL can't make a temp folder"; exit 1; }
trap 'rm -rf "$T"' EXIT INT TERM

live_dir() { if [ "$1" = estimating ]; then printf '%s\n' "$ESTIMATING_DATA"; else printf '%s\n' "$OPS_ROOT/$1"; fi; }

# --compare: live folders vs a snapshot (read only).
if [ "${1:-}" = "--compare" ]; then
  SNAP=${2:-$(cat "$F/LATEST" 2>/dev/null || true)}
  if [ -z "$SNAP" ] || ! printf '%s\n' "$SNAP" | grep -Eq "$SNAP_RE" || [ ! -f "$F/$SNAP/MANIFEST.tsv" ]; then
    echo "drill: FAIL no complete snapshot (${SNAP:-none}) under $F"; exit 1
  fi
  S="$F/$SNAP"; M="$S/MANIFEST.tsv"
  ok "comparing the live folders with snapshot $SNAP (live files newer than its manifest are left out)"
  for AREA in tool-photos invoice-files receipt-files compliance-files purchase-files sitedoc-files estimating; do
    LIVE=$(live_dir "$AREA")
    if [ ! -d "$LIVE" ]; then note "$AREA: no live folder $LIVE"; continue; fi
    if [ "$AREA" = estimating ]; then
      ( cd "$LIVE" && find . -type d -name uploads-tmp -prune -o -type f ! -newer "$M" ! -path "*$TAB*" ! -path "*$CR*" ! -path "*$NL*" -printf '%P\n' ) | LC_ALL=C sort > "$T/live"
    else
      ( cd "$LIVE" && find . -type f ! -newer "$M" ! -path "*$TAB*" ! -path "*$CR*" ! -path "*$NL*" -printf '%P\n' ) | LC_ALL=C sort > "$T/live"
    fi
    awk -F '\t' -v a="$AREA/" 'substr($0, 1, 1) != "#" && index($1, a) == 1 { print substr($1, length(a) + 1) "\t" $3 }' "$M" | LC_ALL=C sort > "$T/snap.tsv"
    cut -f 1 "$T/snap.tsv" > "$T/snap"
    nlive=$(wc -l < "$T/live" | tr -d ' '); nsnap=$(wc -l < "$T/snap" | tr -d ' ')
    LC_ALL=C comm -23 "$T/live" "$T/snap" > "$T/missing"
    nmiss=$(wc -l < "$T/missing" | tr -d ' ')
    if [ "$nmiss" -gt 0 ]; then
      bad "$AREA: $nmiss of $nlive live file(s) are not in the snapshot, e.g. $(head -n 3 "$T/missing" | tr '\n' ' ')"
      continue
    fi
    if [ "$AREA" = estimating ]; then ok "$AREA: all $nlive live files are in the snapshot ($nsnap there; contents change by design, not compared)"; continue; fi
    : > "$T/live.sha"
    if [ -s "$T/live" ]; then
      ( cd "$LIVE" && tr '\n' '\0' < "$T/live" | xargs -0 -r sha256sum -z -- ) | tr '\0' '\n' > "$T/live.sha"
    fi
    diffs=$(awk -F '\t' -v snapf="$T/snap.tsv" '
      FILENAME == snapf { h[$1] = $2; next }
      { p = substr($0, 67); if (h[p] != substr($0, 1, 64)) { n++; if (n <= 3) ex = ex " " p } }
      END { print n + 0 "\t" ex }' "$T/snap.tsv" "$T/live.sha")
    ndiff=$(printf '%s\n' "$diffs" | cut -f 1)
    if [ "$ndiff" -eq 0 ]; then ok "$AREA: all $nlive live files are in the snapshot with the same sha256 ($nsnap there)"
    else bad "$AREA: $ndiff file(s) differ from the snapshot:$(printf '%s\n' "$diffs" | cut -f 2)"; fi
  done
  echo "drill: $RESULT"
  [ "$RESULT" = PASS ]
  exit $?
fi

# --- a snapshot
SNAP=${1:-}
if [ -z "$SNAP" ]; then
  ls -1 "$F" 2>/dev/null | grep -E "$SNAP_RE" | while IFS= read -r s; do
    if [ -f "$F/$s/MANIFEST.tsv" ]; then printf '%s\n' "$s"; fi
  done > "$T/snaps"
  SNAP=$(shuf -n 1 "$T/snaps")
fi
if [ -z "$SNAP" ] || ! printf '%s\n' "$SNAP" | grep -Eq "$SNAP_RE" || [ ! -f "$F/$SNAP/MANIFEST.tsv" ]; then
  bad "no complete snapshot found (${SNAP:-none}) under $F"
else
  S="$F/$SNAP"
  M="$S/MANIFEST.tsv"
  ok "snapshot $SNAP (newest is $(cat "$F/LATEST" 2>/dev/null || echo '?'))"

  # 1. file count = manifest lines (names with a tab or line break are never in the manifest: counted apart)
  rows=$(grep -vc '^#' "$M")
  files=$(find "$S" -mindepth 2 -type f ! -path "*$TAB*" ! -path "*$CR*" ! -path "*$NL*" -printf 'x' | wc -c | tr -d ' ')
  if [ "$rows" -eq "$files" ]; then ok "count $files files = $rows manifest lines"; else bad "count: $files files but $rows manifest lines"; fi

  # 2. one file, restored to the temp folder
  if [ -n "${2:-}" ]; then
    LINE=$(awk -F '\t' -v p="$2" '$1 == p { print; exit }' "$M")
  else
    LINE=$(grep -v '^#' "$M" | shuf -n 1)
  fi
  if [ -z "$LINE" ]; then
    bad "no such file in the manifest (${2:-the manifest is empty})"
  else
    P=$(printf '%s\n' "$LINE" | cut -f 1)
    SIZE=$(printf '%s\n' "$LINE" | cut -f 2)
    SHA=$(printf '%s\n' "$LINE" | cut -f 3)
    if cp -p -- "$S/$P" "$T/restored"; then
      got_size=$(wc -c < "$T/restored" | tr -d ' ')
      got_sha=$(sha256sum < "$T/restored" | cut -c1-64)
      if [ "$got_size" = "$SIZE" ] && [ "$got_sha" = "$SHA" ]; then ok "copy $P ($SIZE bytes) matches its sha256"
      else bad "copy $P: size $got_size / sha256 $got_sha, the manifest says $SIZE / $SHA"; fi
      # 3. against the live file
      AREA=${P%%/*}
      REST=${P#*/}
      if [ "$AREA" = estimating ]; then LIVE="$ESTIMATING_DATA/$REST"; else LIVE="$OPS_ROOT/$AREA/$REST"; fi
      if [ -f "$LIVE" ]; then
        live_sha=$(sha256sum < "$LIVE" | cut -c1-64)
        if [ "$live_sha" = "$SHA" ]; then ok "the live file is the same"
        elif [ "$AREA" = estimating ]; then note "the live Estimating file has changed since $SNAP (expected - its data files are updated)"
        else bad "the live file $LIVE differs from the backup (these files should never change)"; fi
      else
        note "the live file no longer exists ($LIVE) - the backup still has it"
      fi
    else
      bad "couldn't copy $S/$P"
    fi
  fi
fi

# 4. the newest database copy
DBGZ=$(ls -1t "$D"/dev-*.db.gz 2>/dev/null | head -n 1)
if [ -z "$DBGZ" ]; then
  bad "no dev-*.db.gz in $D"
elif ! gzip -dc "$DBGZ" > "$T/db" 2>/dev/null; then
  bad "$(basename "$DBGZ") doesn't unzip"
elif ! command -v sqlite3 >/dev/null 2>&1; then
  bad "sqlite3 isn't installed - can't check $(basename "$DBGZ")"
elif sqlite3 "$T/db" "PRAGMA integrity_check;" 2>/dev/null | grep -qx ok; then
  ok "database $(basename "$DBGZ") unzips and passes integrity_check"
else
  bad "database $(basename "$DBGZ") fails integrity_check"
fi

echo "drill: $RESULT"
[ "$RESULT" = PASS ]
