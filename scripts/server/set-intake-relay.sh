#!/usr/bin/env bash
# Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1") - the SERVER step.
# Runbook: docs/relay/ESTIMATING-INTAKE-RELAY.md, Step 3.
#
# IR-001 (Ilies approved 28 Nov 2026): NEVER run this from the app folder on the server (/srv/operations/app belongs to
# the `operations` user, so a compromised app could change a script that root then runs). Run the git-tracked copy
# from the laptop, sent over ssh's input, from the Operations folder in Windows PowerShell:
#
#   cmd /c "ssh -i %USERPROFILE%\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 sudo bash -s -- FINGERPRINT AUDTAG < scripts\server\set-intake-relay.sh"
#
# (IR-009: cmd's `<` sends the file byte for byte. Never `Get-Content ... | ssh`: Windows PowerShell 5.1 adds a
# byte-order mark and a stray CR+LF, which bash then tries to run.)
#
# Arguments (both required; nothing is asked interactively when the script comes over stdin):
#   <fingerprint>  the 64-character sha256 the laptop script printed (the token itself never comes here)
#   <aud>          the relay Access application's AUD tag from Cloudflare (IR-002; not a secret)
#
# It:
#   1. checks both;
#   2. keeps a root-only copy of each .env as it was (IR-005: /root/env-history/, never pruned);
#   3. makes a new random intake key (openssl, 32 bytes) and writes it into BOTH
#        /srv/operations/app/.env  as ESTIMATING_INTAKE_SECRET
#        /srv/estimating/app/.env  as INTAKE_SECRET
#      and the fingerprint / AUD into /srv/operations/app/.env as RELAY_LAPTOP_TOKEN_SHA256 / RELAY_ACCESS_AUD,
#      keeping each file's owner and mode 600, and checking that every other line is still there;
#   4. restarts estimating, then operations (Operations is down a few seconds - outside site hours).
# It prints nothing secret: the key is only ever in this script's memory and the two .env files.
# Rotate = run it again (with a new fingerprint from the laptop script). Nothing else in either .env is touched.
set -euo pipefail
set +x
umask 077

OPS_ENV=/srv/operations/app/.env
EST_ENV=/srv/estimating/app/.env
HISTORY=/root/env-history
STAMP="$(date +%Y%m%d-%H%M%S)"

if [ "$(id -u)" -ne 0 ]; then echo "Run it with sudo." >&2; exit 1; fi
command -v openssl >/dev/null || { echo "openssl is missing." >&2; exit 1; }
[ -f "$OPS_ENV" ] || { echo "$OPS_ENV not found." >&2; exit 1; }
[ -d "$(dirname "$EST_ENV")" ] || { echo "$(dirname "$EST_ENV") not found." >&2; exit 1; }

FP="${1:-}"
AUD="${2:-}"
if [ -z "$FP" ] || [ -z "$AUD" ]; then
  # IR-001: with the script coming over stdin, a prompt would read the script itself - refuse instead.
  if [ ! -t 0 ]; then echo "Give both: bash -s -- <fingerprint> <aud> - nothing changed." >&2; exit 1; fi
  [ -n "$FP" ] || read -r -p "Laptop token fingerprint (64 characters): " FP
  [ -n "$AUD" ] || read -r -p "Relay Access app AUD tag: " AUD
fi
FP="$(printf '%s' "$FP" | tr -d '[:space:]' | tr 'A-F' 'a-f')"
AUD="$(printf '%s' "$AUD" | tr -d '[:space:]')"
if ! printf '%s' "$FP" | grep -Eq '^[0-9a-f]{64}$'; then echo "That isn't a 64-character fingerprint - nothing changed." >&2; exit 1; fi
if ! printf '%s' "$AUD" | grep -Eq '^[A-Za-z0-9_-]{16,128}$'; then echo "That isn't an AUD tag (letters, digits, - and _, 16-128) - nothing changed." >&2; exit 1; fi

# ---- file handling (tested locally on throwaway files by sourcing the lines between these two markers) ----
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

KEY="$(openssl rand -hex 32)" # 64 hex characters
[ "${#KEY}" -eq 64 ] || fail "Couldn't make a key - nothing changed"

keep_copy "$EST_ENV" estimating-env
keep_copy "$OPS_ENV" operations-env

set_var "$EST_ENV" INTAKE_SECRET "$KEY"
set_var "$OPS_ENV" ESTIMATING_INTAKE_SECRET "$KEY"
set_var "$OPS_ENV" RELAY_LAPTOP_TOKEN_SHA256 "$FP"
set_var "$OPS_ENV" RELAY_ACCESS_AUD "$AUD"
unset KEY

if grep -Eq '^[[:space:]]*INTAKE_RELAY=["]?off' "$OPS_ENV"; then
  echo "Note: INTAKE_RELAY=off is set in $OPS_ENV - the relay stays OFF until that line is removed."
fi

systemctl restart estimating
systemctl restart operations
sleep 3
echo "estimating: $(systemctl is-active estimating || true)   operations: $(systemctl is-active operations || true)"
stat -c '%n  %U:%G  %a' "$OPS_ENV" "$EST_ENV"
echo "Done. The intake key was written to both .env files (not shown). Fingerprint and AUD set. Copies of the old files: $HISTORY/*-$STAMP"
# Stop here: when the script arrives over ssh's input, anything after this line (e.g. a line ending PowerShell adds)
# is never read.
exit 0
