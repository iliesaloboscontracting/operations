#!/bin/sh
# install-backup-v2 - puts backup v2 on the server SIDE BY SIDE with the old backup (BU-001d, 30 Nov 2026).
# Runbook: docs/backups/BACKUPS-V2.md, "Install (side by side)". Run by the lead, as root, from the copy the laptop
# sent to /home/ubuntu/backup-v2/ (never from /srv/operations/app - IR-001):
#
#   sudo sh /home/ubuntu/backup-v2/install-backup-v2.sh
#
# It:
#   1. checks the two scripts next to it (sh -n) and prints their sha256 (compare with the laptop's);
#   2. keeps a copy of the old script (/usr/local/bin/operations-backup.bak-pre-v2, once) and makes THREE changes to it,
#      nothing else:
#        a. b. its two cleanup lines skip /srv/operations/backups/files/ (as they were, they'd delete old-dated and
#              empty files inside the snapshots every night);
#        c.    just before its final `if [ -n "$FAILED" ]; then` line, a marked block that writes
#              /srv/operations/backup-status/old.json (step names only) for the app's morning check (30 Nov 2026,
#              Ilies: "yes, add the backup failure alert").
#      Each change is made only if it isn't there yet. The result is checked by undoing the three changes and comparing
#      with the file as it was - anything else differing (or a line not found exactly once) and the file is left as it
#      was. Lines the lead changed himself (e.g. the estimating tar's --exclude, 30 Nov) are kept as they are;
#   3. installs /usr/local/bin/operations-backup-v2 and /usr/local/bin/operations-backup-drill (root, 755);
#   4. runs operations-backup-v2 --self-test (a temp folder only; touches nothing under /srv). Stops if it fails;
#   5. makes /srv/operations/backup-status (root, 755) and its v2.enabled marker (so the app checks v2 from now on);
#   6. writes operations-backup-v2.service (DB=off: the old script still makes the database copy) and
#      operations-backup-v2.timer (1:50am, after the old 1:30am run), and enables the timer. It doesn't start a run.
# Running it again updates the scripts and the units; the old-script changes are done once.
#
#   OLD_SCRIPT=<copy> sh install-backup-v2.sh --patch-old-only   step 2 alone, on a copy (testing; no root needed)
set -eu
umask 022
HERE=$(cd "$(dirname "$0")" && pwd)
MODE=${1:-install}
case "$MODE" in install | --patch-old-only) ;; *) echo "usage: sudo sh install-backup-v2.sh   (or OLD_SCRIPT=<copy> sh install-backup-v2.sh --patch-old-only)" >&2; exit 2 ;; esac
OLD=/usr/local/bin/operations-backup
if [ "$MODE" = --patch-old-only ]; then OLD=${OLD_SCRIPT:?set OLD_SCRIPT to a copy}; fi
OLD_BAK="$OLD.bak-pre-v2"
STATUS_DIR=/srv/operations/backup-status
UNIT=/etc/systemd/system/operations-backup-v2.service
TIMER=/etc/systemd/system/operations-backup-v2.timer

# ---------------------------------------------------------------------------------------------- 2. the old script
OLD_A='find "$D" -type f -mtime +14 -delete'
OLD_B='find "$D" -type f -size 0 -delete'
NEW_A='find "$D" -path "$D/files" -prune -o -type f -mtime +14 -exec rm -f -- {} +'
NEW_B='find "$D" -path "$D/files" -prune -o -type f -size 0 -exec rm -f -- {} +'
ANCHOR='if [ -n "$FAILED" ]; then'
BEGIN_MARK='# >>> backup status (install-backup-v2.sh, BU-001d alert, 30 Nov 2026) - step names only, read by the app each morning'
END_MARK='# <<< backup status'

patch_old() {
  W=$(mktemp -d)
  # The block, exactly. It never changes the old script's result: if the status can't be written it says so, and the
  # app alerts anyway (the file goes stale).
  cat > "$W/block" <<'EOF'
# >>> backup status (install-backup-v2.sh, BU-001d alert, 30 Nov 2026) - step names only, read by the app each morning
BS_DIR=/srv/operations/backup-status
if [ -n "$FAILED" ]; then BS_OK=false; else BS_OK=true; fi
BS_FL=$(for s in $FAILED; do printf '%s\n' "$s"; done | tr -cd 'a-z0-9\n-' | awk 'NF && !seen[$0]++ { printf "%s\"%s\"", (n++ ? "," : ""), $0 }')
BS_FG=$(df -Pk "$D" 2>/dev/null | awk 'NR == 2 { printf "%.1f", $4 / 1048576 }')
if mkdir -p "$BS_DIR" && chmod 755 "$BS_DIR" \
   && printf '{"name":"old","ok":%s,"finishedAt":"%s","failed":[%s],"freeGb":%s}\n' "$BS_OK" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$BS_FL" "${BS_FG:-null}" > "$BS_DIR/.old.json.$$" \
   && chmod 644 "$BS_DIR/.old.json.$$" && mv -f "$BS_DIR/.old.json.$$" "$BS_DIR/old.json"; then :; else rm -f "$BS_DIR/.old.json.$$"; echo "operations-backup: couldn't write the backup status" >&2; fi
# <<< backup status
EOF
  # Undo the three changes (used to prove nothing else changed).
  undo() { awk -v oa="$OLD_A" -v ob="$OLD_B" -v na="$NEW_A" -v nb="$NEW_B" -v bm="$BEGIN_MARK" -v em="$END_MARK" '
    $0 == bm { skip = 1; next } skip && $0 == em { skip = 0; next } skip { next }
    $0 == na { print oa; next } $0 == nb { print ob; next } { print }' "$1"; }
  cnt() { grep -Fxc -- "$1" "$2" || true; }
  pre() { awk -v a="$1" 'index($0, a) == 1 { n++ } END { print n + 0 }' "$2"; }
  cp "$OLD" "$W/cur"
  # a. / b.: each cleanup line, once - either still old (change it) or already new.
  for pair in A B; do
    if [ $pair = A ]; then o=$OLD_A; n=$NEW_A; else o=$OLD_B; n=$NEW_B; fi
    co=$(cnt "$o" "$W/cur"); cn=$(cnt "$n" "$W/cur")
    if [ "$co" = 1 ] && [ "$cn" = 0 ]; then
      awk -v o="$o" -v n="$n" '$0 == o { print n; next } { print }' "$W/cur" > "$W/next" && mv "$W/next" "$W/cur"
    elif [ "$co" = 0 ] && [ "$cn" = 1 ]; then :
    else echo "$OLD: the cleanup line '$o' isn't there exactly once - not changed. Do it by hand (runbook)." >&2; rm -rf "$W"; return 1
    fi
  done
  # c.: the status block, once, just before the final `if [ -n "$FAILED" ]; then` line.
  cb=$(cnt "$BEGIN_MARK" "$W/cur")
  if [ "$cb" = 0 ]; then
    if [ "$(pre "$ANCHOR" "$W/cur")" != 1 ]; then echo "$OLD: the line starting '$ANCHOR' isn't there exactly once - not changed." >&2; rm -rf "$W"; return 1; fi
    awk -v a="$ANCHOR" -v bf="$W/block" 'index($0, a) == 1 { while ((getline l < bf) > 0) print l } { print }' "$W/cur" > "$W/next" && mv "$W/next" "$W/cur"
  elif [ "$cb" != 1 ]; then echo "$OLD: the status block is there more than once - not changed." >&2; rm -rf "$W"; return 1
  fi
  # The checks: undoing the three changes gives the file as it was; the block is exactly ours and sits right before
  # the final line; the old lines are gone; it still parses.
  undo "$OLD" > "$W/u-old"; undo "$W/cur" > "$W/u-new"
  awk -v bm="$BEGIN_MARK" -v em="$END_MARK" '$0 == bm { on = 1 } on { print } on && $0 == em { exit }' "$W/cur" > "$W/got-block"
  after=$(awk -v em="$END_MARK" 'p { print; exit } $0 == em { p = 1 }' "$W/cur")
  if ! cmp -s "$W/u-old" "$W/u-new" || ! cmp -s "$W/block" "$W/got-block" || [ "$(cnt "$BEGIN_MARK" "$W/cur")" != 1 ] \
     || [ "${after#"$ANCHOR"}" = "$after" ] || [ "$(cnt "$NEW_A" "$W/cur")" != 1 ] || [ "$(cnt "$NEW_B" "$W/cur")" != 1 ] \
     || [ "$(cnt "$OLD_A" "$W/cur")" != 0 ] || [ "$(cnt "$OLD_B" "$W/cur")" != 0 ] || ! sh -n "$W/cur"; then
    echo "The change to $OLD didn't come out exactly as expected - left as it was." >&2; rm -rf "$W"; return 1
  fi
  if cmp -s "$OLD" "$W/cur"; then
    echo "ok: $OLD already has all three changes."
  else
    [ -e "$OLD_BAK" ] || cp -p "$OLD" "$OLD_BAK"
    cat "$W/cur" > "$OLD"   # same file, owner and mode
    echo "ok: $OLD changed (copy of it before any change: $OLD_BAK). The change:"
    diff "$OLD_BAK" "$OLD" || true
  fi
  rm -rf "$W"
}

if [ "$MODE" = --patch-old-only ]; then
  [ -f "$OLD" ] || { echo "$OLD not found." >&2; exit 1; }
  patch_old; exit $?
fi

# ---------------------------------------------------------------------------------------------- 1. checks
if [ "$(id -u)" -ne 0 ]; then echo "Run it with sudo." >&2; exit 1; fi
for f in operations-backup-v2.sh backup-restore-drill.sh; do
  [ -f "$HERE/$f" ] || { echo "$HERE/$f is missing." >&2; exit 1; }
  sh -n "$HERE/$f" || { echo "$f has a syntax error." >&2; exit 1; }
  if grep -q "$(printf '\r')" "$HERE/$f"; then echo "$f has Windows line endings (CR) - send the git copy with scp." >&2; exit 1; fi
done
for c in rsync sqlite3 sha256sum flock; do command -v "$c" >/dev/null || { echo "$c is not installed." >&2; exit 1; }; done
echo "sha256 (compare with the laptop):"
sha256sum "$HERE/operations-backup-v2.sh" "$HERE/backup-restore-drill.sh"

# ---------------------------------------------------------------------------------------------- 2.
if [ -f "$OLD" ]; then patch_old; else echo "note: $OLD isn't there - nothing to change."; fi

# ---------------------------------------------------------------------------------------------- 3. the scripts
install -m 755 -o root -g root "$HERE/operations-backup-v2.sh" /usr/local/bin/operations-backup-v2
install -m 755 -o root -g root "$HERE/backup-restore-drill.sh" /usr/local/bin/operations-backup-drill
echo "ok: installed /usr/local/bin/operations-backup-v2 and /usr/local/bin/operations-backup-drill"

# ---------------------------------------------------------------------------------------------- 4. self-test
if ! /usr/local/bin/operations-backup-v2 --self-test; then echo "Self-test failed - the timer was NOT set up." >&2; exit 1; fi

# ---------------------------------------------------------------------------------------------- 5. status folder
install -d -m 755 -o root -g root "$STATUS_DIR"
chmod 755 "$STATUS_DIR"
printf 'v2 installed %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATUS_DIR/v2.enabled"
chmod 644 "$STATUS_DIR/v2.enabled"
echo "ok: $STATUS_DIR (755) with v2.enabled - the app checks old.json and v2.json every morning from now on"

# ---------------------------------------------------------------------------------------------- 6. systemd
cat > "$UNIT" <<'EOF'
[Unit]
Description=Operations backup v2 - file snapshots that share unchanged files (BU-001d; runbook docs/backups/BACKUPS-V2.md)

[Service]
Type=oneshot
# Side by side: the old operations-backup still makes the database copy. Remove this line at the switch-over.
Environment=DB=off
ExecStart=/usr/local/bin/operations-backup-v2
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
EOF
cat > "$TIMER" <<'EOF'
[Unit]
Description=Operations backup v2 nightly (1:50am, after the old 1:30am backup)

[Timer]
OnCalendar=*-*-* 01:50:00
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now operations-backup-v2.timer
systemctl list-timers 'operations-backup*' --no-pager
echo "Done. First run: tonight 1:50am, or now by hand: sudo systemctl start operations-backup-v2 (runbook, Night 1)."
