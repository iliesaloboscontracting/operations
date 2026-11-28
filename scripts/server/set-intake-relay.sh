#!/usr/bin/env bash
# Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1") - the SERVER step.
# Runbook: docs/relay/ESTIMATING-INTAKE-RELAY.md. Ilies runs this on the server himself:
#
#   sudo bash set-intake-relay.sh <the 64-character fingerprint the laptop script printed>
#
# It:
#   1. checks the fingerprint (sha256 of the laptop's token - 64 hex; the token itself never comes here);
#   2. makes a new random intake key (openssl, 32 bytes) and writes it into BOTH
#        /srv/operations/app/.env  as ESTIMATING_INTAKE_SECRET
#        /srv/estimating/app/.env  as INTAKE_SECRET
#      and the fingerprint into /srv/operations/app/.env as RELAY_LAPTOP_TOKEN_SHA256,
#      keeping each file's owner and mode 600;
#   3. restarts estimating, then operations (Operations is down a few seconds - outside site hours).
# It prints nothing secret: the key is only ever in this script's memory and the two .env files.
# Rotate = run it again (with a new fingerprint from the laptop script). Nothing else in either .env is touched.
set -euo pipefail
set +x
umask 077

OPS_ENV=/srv/operations/app/.env
EST_ENV=/srv/estimating/app/.env

if [ "$(id -u)" -ne 0 ]; then echo "Run it with sudo." >&2; exit 1; fi
command -v openssl >/dev/null || { echo "openssl is missing." >&2; exit 1; }
[ -f "$OPS_ENV" ] || { echo "$OPS_ENV not found." >&2; exit 1; }
[ -d /srv/estimating/app ] || { echo "/srv/estimating/app not found." >&2; exit 1; }

FP="${1:-}"
if [ -z "$FP" ]; then read -r -p "Laptop token fingerprint (64 characters): " FP; fi
FP="$(printf '%s' "$FP" | tr -d '[:space:]' | tr 'A-F' 'a-f')"
if ! printf '%s' "$FP" | grep -Eq '^[0-9a-f]{64}$'; then echo "That isn't a 64-character fingerprint - nothing changed." >&2; exit 1; fi

KEY="$(openssl rand -hex 32)" # 64 hex characters
[ "${#KEY}" -eq 64 ] || { echo "Couldn't make a key - nothing changed." >&2; exit 1; }

# set_var <file> <NAME> <value>: replaces any NAME= line (or adds one), same owner, mode 600, via a temp file + mv.
set_var() {
  local file="$1" name="$2" value="$3" dir tmp
  dir="$(dirname "$file")"
  tmp="$(mktemp "$dir/.env.relay.XXXXXX")"
  if [ -f "$file" ]; then
    grep -v -E "^[[:space:]]*(export[[:space:]]+)?${name}=" "$file" > "$tmp" || true
    chown --reference="$file" "$tmp"
  else
    chown --reference="$dir" "$tmp"
  fi
  printf '%s=%s\n' "$name" "$value" >> "$tmp"
  chmod 600 "$tmp"
  mv -f "$tmp" "$file"
}

set_var "$EST_ENV" INTAKE_SECRET "$KEY"
set_var "$OPS_ENV" ESTIMATING_INTAKE_SECRET "$KEY"
set_var "$OPS_ENV" RELAY_LAPTOP_TOKEN_SHA256 "$FP"
unset KEY

if grep -Eq '^[[:space:]]*INTAKE_RELAY=["]?off' "$OPS_ENV"; then
  echo "Note: INTAKE_RELAY=off is set in $OPS_ENV - the relay stays OFF until that line is removed."
fi

systemctl restart estimating
systemctl restart operations
sleep 3
echo "estimating: $(systemctl is-active estimating)   operations: $(systemctl is-active operations)"
stat -c '%n  %U:%G  %a' "$OPS_ENV" "$EST_ENV"
echo "Done. The intake key was written to both .env files (not shown). Fingerprint set."
