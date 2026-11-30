#!/bin/sh
# install-backup-v2 - puts backup v2 on the server SIDE BY SIDE with the old backup (BU-001d, 30 Nov 2026).
# Runbook: docs/backups/BACKUPS-V2.md, "Install (side by side)". Run by the lead, as root, from the copy the laptop
# sent to /home/ubuntu/backup-v2/ (never from /srv/operations/app - IR-001):
#
#   sudo sh /home/ubuntu/backup-v2/install-backup-v2.sh
#
# It:
#   1. checks the two scripts next to it (sh -n) and prints their sha256 (compare with the laptop's);
#   2. keeps a copy of the old script (/usr/local/bin/operations-backup.bak-pre-v2, once) and changes ONLY its two
#      cleanup lines so they skip /srv/operations/backups/files/ - as they were, they'd delete old-dated and empty
#      files inside the snapshots every night. Everything else in the old script stays as it is. If the result isn't
#      exactly that, the copy is put back and nothing else happens;
#   3. installs /usr/local/bin/operations-backup-v2 and /usr/local/bin/operations-backup-drill (root, 755);
#   4. runs operations-backup-v2 --self-test (a temp folder only; touches nothing under /srv). Stops if it fails;
#   5. writes operations-backup-v2.service (DB=off: the old script still makes the database copy) and
#      operations-backup-v2.timer (1:50am, after the old 1:30am run), and enables the timer. It doesn't start a run.
# Running it again updates the scripts and the units; the old-script change is done once.
set -eu
umask 022
HERE=$(cd "$(dirname "$0")" && pwd)
OLD=/usr/local/bin/operations-backup
OLD_BAK=/usr/local/bin/operations-backup.bak-pre-v2
UNIT=/etc/systemd/system/operations-backup-v2.service
TIMER=/etc/systemd/system/operations-backup-v2.timer

if [ "$(id -u)" -ne 0 ]; then echo "Run it with sudo." >&2; exit 1; fi
for f in operations-backup-v2.sh backup-restore-drill.sh; do
  [ -f "$HERE/$f" ] || { echo "$HERE/$f is missing." >&2; exit 1; }
  sh -n "$HERE/$f" || { echo "$f has a syntax error." >&2; exit 1; }
  if grep -q "$(printf '\r')" "$HERE/$f"; then echo "$f has Windows line endings (CR) - send the git copy with scp." >&2; exit 1; fi
done
for c in rsync sqlite3 sha256sum flock; do command -v "$c" >/dev/null || { echo "$c is not installed." >&2; exit 1; }; done
echo "sha256 (compare with the laptop):"
sha256sum "$HERE/operations-backup-v2.sh" "$HERE/backup-restore-drill.sh"

# 2. The old script's two cleanup lines.
OLD_A='find "$D" -type f -mtime +14 -delete'
OLD_B='find "$D" -type f -size 0 -delete'
NEW_A='find "$D" -path "$D/files" -prune -o -type f -mtime +14 -exec rm -f -- {} +'
NEW_B='find "$D" -path "$D/files" -prune -o -type f -size 0 -exec rm -f -- {} +'
if [ ! -f "$OLD" ]; then
  echo "note: $OLD isn't there - nothing to change."
elif grep -Fxq "$NEW_A" "$OLD" && grep -Fxq "$NEW_B" "$OLD" && ! grep -Fq -e "$OLD_A" -e "$OLD_B" "$OLD"; then
  echo "ok: $OLD already skips the snapshots."
else
  if [ "$(grep -Fxc "$OLD_A" "$OLD")" != 1 ] || [ "$(grep -Fxc "$OLD_B" "$OLD")" != 1 ]; then
    echo "$OLD doesn't have the two cleanup lines exactly once each - not changed. Do it by hand (runbook)." >&2; exit 1
  fi
  [ -e "$OLD_BAK" ] || cp -a "$OLD" "$OLD_BAK"
  TMP=$(mktemp)
  awk -v oa="$OLD_A" -v ob="$OLD_B" -v na="$NEW_A" -v nb="$NEW_B" '$0 == oa { print na; next } $0 == ob { print nb; next } { print }' "$OLD" > "$TMP"
  CHANGED=$(diff "$OLD" "$TMP" | grep -c '^[<>]' || true)
  if [ "$CHANGED" != 4 ] || ! sh -n "$TMP" || ! grep -Fxq "$NEW_A" "$TMP" || ! grep -Fxq "$NEW_B" "$TMP"; then
    rm -f "$TMP"; echo "The change to $OLD didn't come out as expected - left as it was." >&2; exit 1
  fi
  cat "$TMP" > "$OLD"   # same file, owner and mode
  rm -f "$TMP"
  echo "ok: $OLD now skips /srv/operations/backups/files (copy of the old one: $OLD_BAK). The change:"
  diff "$OLD_BAK" "$OLD" || true
fi

# 3. The scripts.
install -m 755 -o root -g root "$HERE/operations-backup-v2.sh" /usr/local/bin/operations-backup-v2
install -m 755 -o root -g root "$HERE/backup-restore-drill.sh" /usr/local/bin/operations-backup-drill
echo "ok: installed /usr/local/bin/operations-backup-v2 and /usr/local/bin/operations-backup-drill"

# 4. Self-test (temp folder only).
if ! /usr/local/bin/operations-backup-v2 --self-test; then echo "Self-test failed - the timer was NOT set up." >&2; exit 1; fi

# 5. systemd: side by side, DB=off.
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
