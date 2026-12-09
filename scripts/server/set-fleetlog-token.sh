#!/usr/bin/env bash
# Fleetlog (truck GPS), READ ONLY (9 Dec 2026, Ilies - CLAUDE.md "the constitution", rule 4) - the SERVER step that
# puts Ilies's Fleetlog personal token into the app's .env as FLEETLOG_TOKEN. Runbook: docs/fleetlog/FLEETLOG.md.
#
# Never run from the app folder on the server (/srv/operations/app belongs to the `operations` user - IR-001). From the
# Operations folder on the laptop, in Windows PowerShell:
#
#   1. put the git-tracked copy where only root can change it (cmd's `<` sends the file byte for byte):
#      cmd /c "ssh -i %USERPROFILE%\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 sudo install -o root -g root -m 700 /dev/stdin /root/set-fleetlog-token.sh < scripts\server\set-fleetlog-token.sh"
#   2. copy the token in Fleetlog (Account Settings -> Personal tokens), then send it from the clipboard:
#      Get-Clipboard | ssh -i $env:USERPROFILE\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 sudo bash /root/set-fleetlog-token.sh
#   3. straight after (FL-004), empty the clipboard:  Set-Clipboard -Value $null
#      and if Windows clipboard history is on, press Win+V and delete the token's entry there too (or keep clipboard
#      history and clipboard sync across devices switched off: Settings -> System -> Clipboard).
#
# The token belongs to an Admin Fleetlog login (accepted risk); if Fleetlog offers a read-only login, a token from that
# login removes the risk - use it instead.
#
# The token comes in on stdin only (never an argument - arguments show in `ps` and shell history). It:
#   1. tidies it (a byte-order mark, CR / LF and spaces PowerShell adds are dropped) and checks it looks like a token;
#   2. keeps a root-only copy of the .env as it was (/root/env-history/, never pruned);
#   3. writes FLEETLOG_TOKEN into /srv/operations/app/.env (same owner, mode 600, every other line checked still there);
#   4. restarts operations (down a few seconds - outside site hours).
# It prints "set" and a fingerprint (the first 8 characters of the token's sha256) - never the token. Claude never sees,
# types, prints, logs or stores the token. Rotate = run step 2 again with the new token. Off = FLEETLOG=off in the .env.
set -euo pipefail
set +x
umask 077

OPS_ENV=/srv/operations/app/.env
HISTORY=/root/env-history
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ "$(id -u)" -ne 0 ]; then echo "Run it with sudo." >&2; exit 1; fi
[ -f "$OPS_ENV" ] || { echo "$OPS_ENV not found." >&2; exit 1; }
command -v sha256sum >/dev/null || { echo "sha256sum is missing." >&2; exit 1; }
if [ -t 0 ]; then echo "Send the token on stdin (Get-Clipboard | ssh ... sudo bash /root/set-fleetlog-token.sh) - nothing changed." >&2; exit 1; fi

# At most 8 KB from stdin; drop a UTF-8 / UTF-16 byte-order mark, NULs, CR, LF, tabs and spaces.
TOKEN="$(head -c 8192 | LC_ALL=C sed -e '1s/^\xEF\xBB\xBF//' -e '1s/^\xFF\xFE//' | LC_ALL=C tr -d '\000\r\n\t ')"
if ! printf '%s' "$TOKEN" | LC_ALL=C grep -Eq '^[A-Za-z0-9._~+/=-]{20,4096}$'; then
  unset TOKEN
  echo "That doesn't look like a Fleetlog token (20-4096 letters, digits and . _ ~ + / = -) - nothing changed." >&2
  exit 1
fi

# ---- file handling (the same as scripts/server/set-intake-relay.sh) ----
TMPS=()
cleanup() { if [ "${#TMPS[@]}" -gt 0 ]; then rm -f "${TMPS[@]}"; fi; }
trap cleanup EXIT

fail() { echo "$1 - stopped." >&2; exit 1; }

# count_lines <file>: lines in the file (a last line without a newline counts too).
count_lines() {
  local n rc=0
  n="$(grep -c '' "$1")" || rc=$?
  [ "$rc" -le 1 ] || fail "Couldn't read $1"
  printf '%s' "$n"
}

# names_in <file>: the variable names set in the file, one per line.
names_in() {
  local rc=0 out
  out="$(grep -oE '^[[:space:]]*(export[[:space:]]+)?[A-Za-z_][A-Za-z0-9_]*=' "$1")" || rc=$?
  [ "$rc" -le 1 ] || fail "Couldn't read $1"
  [ -n "$out" ] || return 0
  printf '%s\n' "$out" | sed -E 's/^[[:space:]]*(export[[:space:]]+)?//; s/=$//' | sort -u
}

# history_dir: /root/env-history, root-only (dir 700). It is also where a new .env is put together (FL-003), so the
# app's own user can never see or swap the file before it is moved into place.
history_dir() {
  mkdir -p "$HISTORY"
  chown root:root "$HISTORY"
  chmod 700 "$HISTORY"
}

# check_target <file> (FL-003): refuse a symlinked .env, and a .env on another filesystem than $HISTORY (the final mv
# must be a rename, never a copy).
check_target() {
  local file="$1" dir
  dir="$(dirname "$file")"
  [ ! -L "$file" ] || fail "$file is a symlink - not changed"
  history_dir
  [ "$(stat -c %d "$HISTORY")" = "$(stat -c %d "$dir")" ] || fail "$HISTORY and $dir are on different filesystems - not changed"
}

# keep_copy <file> <label>: a root-only copy as it was, in /root/env-history (dir 700, files 600, never pruned -
# Ilies keeps everything). A symlinked .env is refused, never followed.
keep_copy() {
  local file="$1" label="$2"
  [ -e "$file" ] || [ -L "$file" ] || return 0
  check_target "$file"
  cp -p "$file" "$HISTORY/$label-$STAMP"
  chown root:root "$HISTORY/$label-$STAMP"
  chmod 600 "$HISTORY/$label-$STAMP"
}

# set_var <file> <NAME> <value>: replaces any NAME= line (or adds one).
# FL-012: the .env is read exactly ONCE - copied, without following a link (cp --no-dereference
# --preserve=mode,ownership), into a root-only snapshot in $HISTORY, which must then be a plain file (not a link, not
# anything else). Every read - the line count, the NAME= lines, the other names - and the owner come from that snapshot,
# never from the live path again, so a file swapped in half way can't change what is checked or who owns the result.
# FL-003: the new file is put together in the root-only $HISTORY (same filesystem), checked - exactly
# (old lines - removed + 1) lines, every other name still there - given the snapshot's owner and mode 600 there, and only
# then renamed into place with mv -fT (a directory at the .env path is refused, never moved into). No .env yet: the new
# one takes the folder's owner.
set_var() {
  local file="$1" name="$2" value="$3" dir tmp snap rc before removed after want n missing ref
  local pattern="^[[:space:]]*(export[[:space:]]+)?${name}="
  dir="$(dirname "$file")"
  check_target "$file"
  [ ! -d "$file" ] || fail "$file is a directory - not changed"
  tmp="$(mktemp -p "$HISTORY" .env.new.XXXXXX)"
  TMPS+=("$tmp")
  chmod 600 "$tmp"
  snap=""
  if [ -e "$file" ] || [ -L "$file" ]; then
    # Not a plain file (a pipe, a device ...): refused before cp could open it.
    [ -f "$file" ] && [ ! -L "$file" ] || fail "$file isn't a plain file - not changed"
    snap="$(mktemp -p "$HISTORY" .env.snap.XXXXXX)"
    TMPS+=("$snap")
    rm -f "$snap" # cp makes it new (root-only folder - nobody else can put anything at that name)
    cp --no-dereference --preserve=mode,ownership -- "$file" "$snap" || fail "Couldn't read $file"
    [ ! -L "$snap" ] && [ -f "$snap" ] || fail "$file isn't a plain file - not changed"
    ref="$snap"
    before="$(count_lines "$snap")"
    rc=0; removed="$(grep -c -E "$pattern" "$snap")" || rc=$?
    [ "$rc" -le 1 ] || fail "Couldn't read $file"
    rc=0; grep -v -E "$pattern" "$snap" > "$tmp" || rc=$?
    [ "$rc" -le 1 ] || fail "Couldn't read $file"
    # a last line with no newline would run into ours
    if [ -s "$tmp" ] && [ -n "$(tail -c 1 "$tmp")" ]; then printf '\n' >> "$tmp"; fi
  else
    ref="$dir"
    before=0; removed=0
  fi
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  after="$(count_lines "$tmp")"
  want=$((before - removed + 1))
  [ "$after" -eq "$want" ] || fail "$file: expected $want lines, got $after - not changed"
  if [ -n "$snap" ]; then
    missing=""
    while IFS= read -r n; do
      if [ -z "$n" ] || [ "$n" = "$name" ]; then continue; fi
      grep -Eq "^[[:space:]]*(export[[:space:]]+)?${n}=" "$tmp" || missing="$missing $n"
    done < <(names_in "$snap")
    [ -z "$missing" ] || fail "$file: these would be lost:$missing - not changed"
  fi
  chown --no-dereference --reference="$ref" "$tmp"
  chmod 600 "$tmp"
  [ ! -L "$file" ] || fail "$file became a symlink - not changed"
  mv -fT "$tmp" "$file"
}

# ---- end of file handling ----

FP="$(printf '%s' "$TOKEN" | sha256sum | cut -c1-8)"
keep_copy "$OPS_ENV" operations-env
set_var "$OPS_ENV" FLEETLOG_TOKEN "$TOKEN"
unset TOKEN

if grep -Eq '^[[:space:]]*FLEETLOG=["]?off' "$OPS_ENV"; then
  echo "Note: FLEETLOG=off is set in $OPS_ENV - Fleetlog stays OFF until that line is removed."
fi

systemctl restart operations
sleep 3
echo "operations: $(systemctl is-active operations || true)"
stat -c '%n  %U:%G  %a' "$OPS_ENV"
echo "set - Fleetlog token fingerprint $FP (sha256, first 8). Copy of the old .env: $HISTORY/operations-env-$STAMP"
exit 0
