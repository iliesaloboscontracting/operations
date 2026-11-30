#!/bin/sh
# install-backup-v2 - puts backup v2 on the server SIDE BY SIDE with the old backup, and moves the backups to
# /srv/backups (BU-001d, 30 Nov 2026; Ilies 30 Nov 2026: "approve BK-001 to BK-015, move backups to /srv/backups").
# Runbook: docs/backups/BACKUPS-V2.md, "Install (side by side)". Run by the lead, as root, from the copy the laptop
# sent to /home/ubuntu/backup-v2/ (never from /srv/operations/app - IR-001), with the two sha256s the laptop printed:
#
#   sudo sh /home/ubuntu/backup-v2/install-backup-v2.sh <sha256 of operations-backup-v2.sh> <sha256 of backup-restore-drill.sh>
#
# In order - it stops at the first thing that isn't right, before changing anything after it:
#   1. the two scripts next to it: their sha256 must equal the two arguments (BK-013); sh -n; no CR line endings;
#      rsync, sqlite3, sha256sum, flock and systemctl present;
#   2. refuses while operations-backup.service or operations-backup-v2.service is running (BK-003); on a FIRST
#      install, refuses unless the old script is there and operations-backup.timer is enabled (BK-007: v2 starts
#      with DB=off, so the old script must still be making the database copy);
#   3. /srv must be root's and not group / world writable; makes /srv/backups (root, 700) and /srv/backup-status
#      (root, 755 - the app reads its status files there, never writes);
#   4. COPIES everything in /srv/operations/backups into /srv/backups (rsync -aH --ignore-existing --no-links
#      --no-devices --no-specials: nothing in either place is moved, replaced or deleted). Refuses first (BK-016,
#      BK-018) a files/ folder there, a file dated in the future, links / special files, or less free space than its
#      size + 20 GB; then checks every file arrived with its size and nothing but files and folders landed.
#      /srv/operations/backups is left exactly as it was - removing it later needs Ilies's OK;
#   5. keeps a copy of the old script (/usr/local/bin/operations-backup.bak-pre-v2, once) and makes FOUR changes to it,
#      nothing else (BK-017: the result must not name /srv/operations/backups anywhere, or chown / chmod $D):
#        a. its `D=/srv/operations/backups` line becomes `D=/srv/backups` (it must be the only line that sets D -
#           BK-002);
#        b. c. its two cleanup lines skip $D/files/ and use -execdir rm (as they were they'd delete old-dated and
#           empty files inside the snapshots every night);
#        d. just before its final `if [ -n "$FAILED" ]; then` line, a marked block that writes
#           /srv/backup-status/old.json (step names only) for the app's morning check.
#      Each change is made only if it isn't there yet. The result is checked by undoing the four changes and comparing
#      with the file as it was - anything else differing, or a line not found exactly once, and the file is left as it
#      was. It's written as a new file next to it (cp -p, write, cmp, `<its shebang shell> -n`), then renamed over it
#      (BK-003). Lines the lead changed himself (e.g. the estimating tar's --exclude) are kept as they are;
#   6. installs /usr/local/bin/operations-backup-v2 and /usr/local/bin/operations-backup-drill (root, 755) and checks
#      their sha256 again;
#   7. runs operations-backup-v2 --self-test (a temp folder only; touches nothing under /srv). Stops if it fails;
#   8. writes the v2.enabled marker (the app checks v2.json from now on);
#   9. writes operations-backup-v2.service (sandboxed - BK-006; After=operations-backup.service - BK-004) and its
#      1:50am timer, and enables the timer. DB=off lives in a drop-in (service.d/side-by-side.conf) written ONLY on
#      the first install and never again (BK-007) - the switch-over deletes it. It doesn't start a run.
# Running it again (same arguments rules) updates the scripts and the unit; the copy and the old-script changes are
# done once (the copy picks up anything new in the old folder).
#
# Testing only (no root needed, never touches /srv or /usr):
#   OLD_SCRIPT=<copy> sh install-backup-v2.sh --patch-old-only
#   MIGRATE_FROM=<folder> MIGRATE_TO=<folder> [MIGRATE_RESERVE_GB=<n>] sh install-backup-v2.sh --migrate-only
set -eu
umask 022
HERE=$(cd "$(dirname "$0")" && pwd)
MODE=install
case "${1:-}" in --patch-old-only | --migrate-only) MODE=$1 ;; esac
OLD=/usr/local/bin/operations-backup
OLD_BACKUPS=/srv/operations/backups
NEW_BACKUPS=/srv/backups
STATUS_DIR=/srv/backup-status
UNIT=/etc/systemd/system/operations-backup-v2.service
TIMER=/etc/systemd/system/operations-backup-v2.timer
DROPIN_DIR=/etc/systemd/system/operations-backup-v2.service.d
DROPIN="$DROPIN_DIR/side-by-side.conf"
if [ "$MODE" = --patch-old-only ]; then OLD=${OLD_SCRIPT:?set OLD_SCRIPT to a copy}; fi
if [ "$MODE" = --migrate-only ]; then OLD_BACKUPS=${MIGRATE_FROM:?}; NEW_BACKUPS=${MIGRATE_TO:?}; else MIGRATE_RESERVE_GB=20; fi
OLD_BAK="$OLD.bak-pre-v2"
die() { echo "install-backup-v2: $*" >&2; exit 1; }

# ---------------------------------------------------------------------------------------------- the old script (step 5)
OLD_D='D=/srv/operations/backups'
NEW_D='D=/srv/backups'
OLD_A='find "$D" -type f -mtime +14 -delete'
OLD_B='find "$D" -type f -size 0 -delete'
NEW_A='find "$D" -path "$D/files" -prune -o -type f -mtime +14 -execdir rm -f -- {} +'
NEW_B='find "$D" -path "$D/files" -prune -o -type f -size 0 -execdir rm -f -- {} +'
ANCHOR='if [ -n "$FAILED" ]; then'
BEGIN_MARK='# >>> backup status (install-backup-v2.sh, BU-001d alert, 30 Nov 2026) - step names only, read by the app each morning'
END_MARK='# <<< backup status'

patch_old() {
  W=$(mktemp -d)
  # The block, exactly. It never changes the old script's result: if the status can't be written it says so, and the
  # app alerts anyway (the file goes stale).
  cat > "$W/block" <<'EOF'
# >>> backup status (install-backup-v2.sh, BU-001d alert, 30 Nov 2026) - step names only, read by the app each morning
BS_DIR=/srv/backup-status
if [ -n "$FAILED" ]; then BS_OK=false; else BS_OK=true; fi
BS_FL=$(for s in $FAILED; do printf '%s\n' "$s"; done | tr -cd 'a-z0-9\n-' | awk 'NF && !seen[$0]++ { printf "%s\"%s\"", (n++ ? "," : ""), $0 }')
BS_FG=$(df -Pk "$D" 2>/dev/null | awk 'NR == 2 { printf "%.1f", $4 / 1048576 }')
if [ -d "$BS_DIR" ] && [ ! -L "$BS_DIR" ] \
   && printf '{"name":"old","ok":%s,"finishedAt":"%s","failed":[%s],"freeGb":%s}\n' "$BS_OK" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$BS_FL" "${BS_FG:-null}" > "$BS_DIR/.old.json.$$" \
   && chmod 644 "$BS_DIR/.old.json.$$" && mv -fT "$BS_DIR/.old.json.$$" "$BS_DIR/old.json"; then :; else rm -f "$BS_DIR/.old.json.$$"; echo "operations-backup: couldn't write the backup status" >&2; fi
# <<< backup status
EOF
  # Undo the four changes (used to prove nothing else changed).
  undo() { awk -v od="$OLD_D" -v nd="$NEW_D" -v oa="$OLD_A" -v ob="$OLD_B" -v na="$NEW_A" -v nb="$NEW_B" -v bm="$BEGIN_MARK" -v em="$END_MARK" '
    $0 == bm { skip = 1; next } skip && $0 == em { skip = 0; next } skip { next }
    $0 == nd { print od; next } $0 == na { print oa; next } $0 == nb { print ob; next } { print }' "$1"; }
  cnt() { grep -Fxc -- "$1" "$2" || true; }
  pre() { awk -v a="$1" 'index($0, a) == 1 { n++ } END { print n + 0 }' "$2"; }
  bad() { echo "$OLD: $* - not changed. Do it by hand (runbook)." >&2; rm -rf "$W"; return 1; }
  cp "$OLD" "$W/cur"
  # BK-002: exactly one line sets D, and it's one of the two expected ones; nothing else (read / for / export /
  # local / readonly / unset) touches D.
  dset=$(grep -Ec '(^|[^A-Za-z0-9_$])D=' "$W/cur" || true)
  dother=$(grep -Ec '(^|[[:space:];&|])(read|for|export|readonly|local|unset|typeset|declare)([[:space:]][^#]*)?[[:space:]]D([[:space:];=]|$)' "$W/cur" || true)
  if [ "$dset" != 1 ] || [ "$dother" != 0 ]; then bad "D must be set by exactly one line (found $dset) and by nothing else (found $dother)"; return 1; fi
  if [ "$(cnt "$OLD_D" "$W/cur")" = 1 ]; then
    awk -v o="$OLD_D" -v n="$NEW_D" '$0 == o { print n; next } { print }' "$W/cur" > "$W/next" && mv "$W/next" "$W/cur"
  elif [ "$(cnt "$NEW_D" "$W/cur")" != 1 ]; then bad "its D= line is neither '$OLD_D' nor '$NEW_D'"; return 1
  fi
  # b. / c.: each cleanup line, once - either still old (change it) or already new.
  for pair in A B; do
    if [ $pair = A ]; then o=$OLD_A; n=$NEW_A; else o=$OLD_B; n=$NEW_B; fi
    co=$(cnt "$o" "$W/cur"); cn=$(cnt "$n" "$W/cur")
    if [ "$co" = 1 ] && [ "$cn" = 0 ]; then
      awk -v o="$o" -v n="$n" '$0 == o { print n; next } { print }' "$W/cur" > "$W/next" && mv "$W/next" "$W/cur"
    elif [ "$co" = 0 ] && [ "$cn" = 1 ]; then :
    else bad "the cleanup line '$o' isn't there exactly once"; return 1
    fi
  done
  # d.: the status block, once, just before the final `if [ -n "$FAILED" ]; then` line.
  cb=$(cnt "$BEGIN_MARK" "$W/cur")
  if [ "$cb" = 0 ]; then
    if [ "$(pre "$ANCHOR" "$W/cur")" != 1 ]; then bad "the line starting '$ANCHOR' isn't there exactly once"; return 1; fi
    awk -v a="$ANCHOR" -v bf="$W/block" 'index($0, a) == 1 { while ((getline l < bf) > 0) print l } { print }' "$W/cur" > "$W/next" && mv "$W/next" "$W/cur"
  elif [ "$cb" != 1 ]; then bad "the status block is there more than once"; return 1
  fi
  # The checks: undoing the four changes gives the file as it was; the block is exactly ours and sits right before the
  # final line; the old lines are gone; D is set once, to /srv/backups.
  undo "$OLD" > "$W/u-old"; undo "$W/cur" > "$W/u-new"
  awk -v bm="$BEGIN_MARK" -v em="$END_MARK" '$0 == bm { on = 1 } on { print } on && $0 == em { exit }' "$W/cur" > "$W/got-block"
  after=$(awk -v em="$END_MARK" 'p { print; exit } $0 == em { p = 1 }' "$W/cur")
  if ! cmp -s "$W/u-old" "$W/u-new" || ! cmp -s "$W/block" "$W/got-block" || [ "$(cnt "$BEGIN_MARK" "$W/cur")" != 1 ] \
     || [ "${after#"$ANCHOR"}" = "$after" ] || [ "$(cnt "$NEW_A" "$W/cur")" != 1 ] || [ "$(cnt "$NEW_B" "$W/cur")" != 1 ] \
     || [ "$(cnt "$OLD_A" "$W/cur")" != 0 ] || [ "$(cnt "$OLD_B" "$W/cur")" != 0 ] \
     || [ "$(cnt "$NEW_D" "$W/cur")" != 1 ] || [ "$(grep -Ec '(^|[^A-Za-z0-9_$])D=' "$W/cur" || true)" != 1 ]; then
    bad "the change didn't come out exactly as expected"; return 1
  fi
  # BK-017: the result must not still name the old folder anywhere (a cd to it, a second copy line, ...), and must not
  # chown / chmod $D - /srv/backups stays root's, 700.
  if grep -Fq '/srv/operations/backups' "$W/cur"; then bad "it still names /srv/operations/backups somewhere: $(grep -Fn '/srv/operations/backups' "$W/cur" | head -n 3 | tr '\n' ' ')"; return 1; fi
  if grep -Eq '(^|[^A-Za-z0-9_])(chown|chmod)([[:space:]][^#]*)?[$][{]?D([^A-Za-z0-9_]|$)' "$W/cur"; then bad "it changes the owner or mode of \$D: $(grep -En '(chown|chmod)' "$W/cur" | head -n 3 | tr '\n' ' ')"; return 1; fi
  # BK-003: its own shell checks it (the shebang must be a plain absolute path, e.g. #!/bin/sh).
  shebang=$(head -n 1 "$W/cur")
  shell=${shebang#\#!}
  case "$shebang" in "#!/"*) ;; *) bad "its first line isn't a #!/... shebang"; return 1 ;; esac
  case "$shell" in *[!A-Za-z0-9/._-]*) bad "its shebang '$shebang' isn't a plain shell path"; return 1 ;; esac
  [ -x "$shell" ] || { bad "its shell $shell isn't there"; return 1; }
  if ! "$shell" -n "$W/cur"; then bad "$shell -n fails on the changed script"; return 1; fi
  if cmp -s "$OLD" "$W/cur"; then
    echo "ok: $OLD already has all four changes."
  else
    [ -e "$OLD_BAK" ] || cp -p "$OLD" "$OLD_BAK"
    # BK-003: a new file with the same owner and mode, written, compared, checked, then renamed over the old one - a
    # run that is reading the old file keeps reading the old file.
    rm -f "$OLD.new"
    cp -p "$OLD" "$OLD.new"
    cat "$W/cur" > "$OLD.new"
    if ! cmp -s "$OLD.new" "$W/cur" || ! "$shell" -n "$OLD.new"; then rm -f "$OLD.new"; bad "writing the new copy failed"; return 1; fi
    mv -f "$OLD.new" "$OLD"
    echo "ok: $OLD changed (copy of it before any change: $OLD_BAK). The change:"
    diff "$OLD_BAK" "$OLD" || true
  fi
  rm -rf "$W"
}

# ---------------------------------------------------------------------------------------------- the copy (step 4)
migrate() {
  from=$1; to=$2
  if [ ! -e "$from" ]; then echo "note: $from isn't there - nothing to copy."; return 0; fi
  [ -d "$from" ] && [ ! -L "$from" ] || die "$from isn't a plain folder - not copied."
  [ -d "$to" ] && [ ! -L "$to" ] || die "$to isn't a plain folder."
  # BK-016: the old folder belongs to the app user, so nothing in it is trusted: no files/ tree (v2 never wrote there),
  # no file dated in the future (it would sort as "newest" for ever, e.g. a dev-*.db.gz the laptop would keep pulling),
  # no links or special files - checked before, refused by rsync during, and checked again in $to after.
  if [ -e "$from/files" ] || [ -L "$from/files" ]; then die "$from/files exists - not copied, nothing changed (v2 never wrote there: ask before going on)."; fi
  future=$(find "$from" -newermt "$(date -d '+1 hour' '+%F %T')" -print | head -n 5)
  [ -z "$future" ] || die "$from holds files dated in the future - not copied, nothing changed: $future"
  odd=$(find "$from" ! -type f ! -type d -print | head -n 5)
  [ -z "$odd" ] || die "$from holds links or special files - not copied, nothing changed: $odd"
  # BK-018: room for all of it plus 20 GB to spare (the app stops if the disk fills).
  need_kb=$(du -sk "$from" | awk '{ print $1 }')
  free_kb=$(df -Pk "$to" | awk 'NR == 2 { print $4 }')
  reserve_kb=$((${MIGRATE_RESERVE_GB:-20} * 1048576))
  [ -n "$need_kb" ] && [ -n "$free_kb" ] && [ "$free_kb" -ge $((need_kb + reserve_kb)) ] \
    || die "not enough room: $from needs ${need_kb:-?} KB and ${MIGRATE_RESERVE_GB:-20} GB must stay free, but $to has ${free_kb:-?} KB free - not copied, nothing changed."
  # Only adds: a file already in $to is never replaced; nothing is removed from either folder; never a link, device or
  # special file.
  rsync -aH --no-links --no-devices --no-specials --ignore-existing "$from/" "$to/" || die "copying $from to $to failed - the old script wasn't changed."
  left=$(find "$to" -mindepth 1 ! -type f ! -type d -print | head -n 5)
  [ -z "$left" ] || die "$to holds links or special files after the copy - the old script wasn't changed: $left"
  W2=$(mktemp -d)
  ( cd "$from" && find . -type f -printf '%P\t%s\n' ) | LC_ALL=C sort > "$W2/from"
  ( cd "$to" && find . -type f -printf '%P\t%s\n' ) | LC_ALL=C sort > "$W2/to"
  missing=$(LC_ALL=C comm -23 "$W2/from" "$W2/to" | wc -l | tr -d ' ')
  n=$(wc -l < "$W2/from" | tr -d ' ')
  bytes=$(awk -F '\t' '{ s += $2 } END { printf "%d", s }' "$W2/from")
  if [ "$missing" != 0 ]; then
    echo "These are in $from but not in $to with the same size:" >&2; LC_ALL=C comm -23 "$W2/from" "$W2/to" | head -n 10 >&2
    rm -rf "$W2"; die "the copy isn't complete - the old script wasn't changed."
  fi
  rm -rf "$W2"
  echo "ok: all $n files ($bytes bytes) of $from are in $to with the same size. $from was left as it was."
}

if [ "$MODE" = --patch-old-only ]; then [ -f "$OLD" ] || die "$OLD not found."; patch_old; exit $?; fi
if [ "$MODE" = --migrate-only ]; then migrate "$OLD_BACKUPS" "$NEW_BACKUPS"; exit $?; fi

# ---------------------------------------------------------------------------------------------- 1. checks
[ $# -eq 2 ] || die "usage: sudo sh install-backup-v2.sh <sha256 of operations-backup-v2.sh> <sha256 of backup-restore-drill.sh>"
[ "$(id -u)" -eq 0 ] || die "run it with sudo."
for c in rsync sqlite3 sha256sum flock systemctl realpath; do command -v "$c" >/dev/null || die "$c is not installed."; done
WANT_V2=$1; WANT_DRILL=$2
for f in operations-backup-v2.sh backup-restore-drill.sh; do
  [ -f "$HERE/$f" ] || die "$HERE/$f is missing."
  sh -n "$HERE/$f" || die "$f has a syntax error."
  if grep -q "$(printf '\r')" "$HERE/$f"; then die "$f has Windows line endings (CR) - send the git copy with scp."; fi
done
GOT_V2=$(sha256sum < "$HERE/operations-backup-v2.sh" | cut -c1-64)
GOT_DRILL=$(sha256sum < "$HERE/backup-restore-drill.sh" | cut -c1-64)
[ "$GOT_V2" = "$WANT_V2" ] || die "operations-backup-v2.sh is $GOT_V2, not the $WANT_V2 you gave - nothing changed."
[ "$GOT_DRILL" = "$WANT_DRILL" ] || die "backup-restore-drill.sh is $GOT_DRILL, not the $WANT_DRILL you gave - nothing changed."
echo "ok: both scripts match the sha256s given."

# ---------------------------------------------------------------------------------------------- 2. not while a backup runs
for u in operations-backup.service operations-backup-v2.service; do
  if systemctl is-active --quiet "$u"; then die "$u is running - try again when it has finished."; fi
done
FIRST_INSTALL=no
if [ ! -e "$UNIT" ]; then
  FIRST_INSTALL=yes
  [ -f "$OLD" ] || die "first install: $OLD isn't there, so nothing would make the database copy while v2 runs with DB=off."
  [ "$(systemctl is-enabled operations-backup.timer 2>/dev/null || true)" = enabled ] \
    || die "first install: operations-backup.timer isn't enabled, so nothing would make the database copy while v2 runs with DB=off."
fi

# ---------------------------------------------------------------------------------------------- 3. the folders
[ "$(stat -c %u /srv)" = 0 ] && [ -z "$(find /srv -maxdepth 0 -perm /022 -print)" ] && [ ! -L /srv ] \
  || die "/srv must be root's and not group / world writable."
for d in "$NEW_BACKUPS" "$STATUS_DIR"; do
  if [ -L "$d" ] || { [ -e "$d" ] && [ ! -d "$d" ]; }; then die "$d exists but isn't a plain folder."; fi
done
install -d -m 700 -o root -g root "$NEW_BACKUPS"; chown root:root "$NEW_BACKUPS"; chmod 700 "$NEW_BACKUPS"
install -d -m 755 -o root -g root "$STATUS_DIR"; chown root:root "$STATUS_DIR"; chmod 755 "$STATUS_DIR"
echo "ok: $NEW_BACKUPS (root, 700) and $STATUS_DIR (root, 755)"

# ---------------------------------------------------------------------------------------------- 4. copy the old backups
migrate "$OLD_BACKUPS" "$NEW_BACKUPS"

# ---------------------------------------------------------------------------------------------- 5. the old script
if [ -f "$OLD" ]; then patch_old || exit 1; else echo "note: $OLD isn't there - nothing to change."; fi

# ---------------------------------------------------------------------------------------------- 6. the scripts
install -m 755 -o root -g root "$HERE/operations-backup-v2.sh" /usr/local/bin/operations-backup-v2
install -m 755 -o root -g root "$HERE/backup-restore-drill.sh" /usr/local/bin/operations-backup-drill
[ "$(sha256sum < /usr/local/bin/operations-backup-v2 | cut -c1-64)" = "$WANT_V2" ] || die "installed operations-backup-v2 doesn't match."
[ "$(sha256sum < /usr/local/bin/operations-backup-drill | cut -c1-64)" = "$WANT_DRILL" ] || die "installed operations-backup-drill doesn't match."
echo "ok: installed /usr/local/bin/operations-backup-v2 and /usr/local/bin/operations-backup-drill"

# ---------------------------------------------------------------------------------------------- 7. self-test
if ! /usr/local/bin/operations-backup-v2 --self-test; then die "self-test failed - the timer was NOT set up."; fi

# ---------------------------------------------------------------------------------------------- 8. the app checks v2 from now on
printf 'v2 installed %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATUS_DIR/v2.enabled"
chmod 644 "$STATUS_DIR/v2.enabled"

# ---------------------------------------------------------------------------------------------- 9. systemd
cat > "$UNIT" <<'EOF'
[Unit]
Description=Operations backup v2 - file snapshots that share unchanged files (BU-001d; runbook docs/backups/BACKUPS-V2.md)
# BK-004: never at the same time as the old backup.
After=operations-backup.service

[Service]
Type=oneshot
ExecStart=/usr/local/bin/operations-backup-v2
# DB=off for the side-by-side week is in operations-backup-v2.service.d/side-by-side.conf (the switch-over deletes it).
TimeoutStartSec=4h
Nice=10
IOSchedulingClass=best-effort
IOSchedulingPriority=7
# BK-006: it reads the live folders and writes only its own two.
ProtectSystem=strict
ReadWritePaths=/srv/backups /srv/backup-status
PrivateTmp=yes
PrivateNetwork=yes
PrivateDevices=yes
NoNewPrivileges=yes
ProtectHome=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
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
if [ "$FIRST_INSTALL" = yes ]; then
  install -d -m 755 "$DROPIN_DIR"
  printf '[Service]\n# Side by side (BU-001d): the old operations-backup still makes the database copy. The switch-over deletes this file.\nEnvironment=DB=off\n' > "$DROPIN"
  echo "ok: $DROPIN (DB=off) - written once, now; never again"
else
  if [ -f "$DROPIN" ]; then echo "note: $DROPIN kept as it is (DB=off)"; else echo "note: no $DROPIN - v2 makes the database copy (switched over)"; fi
fi
systemctl daemon-reload
systemctl enable --now operations-backup-v2.timer
systemctl list-timers 'operations-backup*' --no-pager
echo "Done. First run: tonight 1:50am, or now by hand: sudo systemctl start operations-backup-v2 (runbook, Night 1)."
