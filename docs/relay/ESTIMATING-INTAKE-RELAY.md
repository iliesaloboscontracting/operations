# Estimating intake relay - setup runbook

Ilies decided this on 28 Nov 2026: "build the relay, option 1". It answers Estimating finding TREG-03.

## What it is, in plain words

The weekday e-mail check on your laptop finds tenders and quotes. For each one it sends a short record to Lobos Estimating (the format is in Estimating's `docs/TENDER-INTAKE.md`).

Estimating only listens on the server itself (127.0.0.1), so the laptop can't reach it directly. The relay is one small door in Operations:

`https://ops.lobostools.com.mx/api/relay/estimating-intake`

A record passes through four locks, in this order:

1. **Cloudflare Access.** A separate Access application covers only this one path. It lets in only a Cloudflare **service token** that only the laptop holds. Everything else on `ops` stays behind "Operations office" and the "Lobos staff" one-time PIN, exactly as today.
2. **The laptop's own token.** The laptop sends it in the `x-lobos-laptop` header. The server keeps only its fingerprint (a sha256), never the token itself.
3. **Checks on the record.** It must be JSON, one record, at most 16 KB. There are at most 20 records a minute and 200 a Sydney day.
4. **Estimating's own key.** The relay adds the intake key (`x-lobos-intake`) and passes the record on unchanged to Estimating's `POST /api/tenders/intake`. Nothing else goes with it: no cookie, no name, no other header.

The relay can only do this one thing. It can't read anything from Operations or Estimating, and it's the only `/api` address outside the site links and the sign-in that works without an Operations login.

It's **off** until all of these are true:

- the server has both the laptop token's fingerprint and the intake key;
- `INTAKE_RELAY` is not set to `off`.

While it's off, it answers "Relay not switched on" and never contacts Estimating.

**Who sees the secrets:** only you, on your own screens. Claude never sees the laptop token, the Cloudflare service token's secret or the intake key. None of them goes in git, a log, a chat or a document.

## Before you start

- Estimating's tender registers (the `tender-registers` work, with `/api/tenders/intake`) must be deployed on the server. Until it is, records come back as an error from Estimating.
- The Operations release with the relay must be deployed. The server helper below comes with it.
- Do the server step outside site hours, because Operations restarts (down a few seconds).

## Step 1 - Laptop: make the laptop token

On your laptop, in PowerShell, from the Operations folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\laptop\new-intake-token.ps1
```

- It saves the token, protected for your Windows login only, in `%LOCALAPPDATA%\LobosIntake\` (outside every repo and OneDrive).
- It prints **only the fingerprint**, 64 characters. Copy it for Step 3. The fingerprint isn't a secret.

## Step 2 - Cloudflare: the service token and the Access application

In Cloudflare Zero Trust (team `lobos-contracting`):

1. **Make the service token.**
   - Go to Access → Service credentials → Service Tokens → Create Service Token.
   - Name: `Laptop tender intake`. Duration: your choice. A year is sensible; note the date to renew.
   - Cloudflare shows the **Client ID** and **Client Secret** once. Save them on the laptop straight away:

     ```powershell
     powershell -ExecutionPolicy Bypass -File scripts\laptop\new-intake-token.ps1 -CloudflareServiceToken
     ```

     Paste each one when asked. The typing is hidden and they are saved protected.
2. **Make the Access application.**
   - Go to Access → Applications → Add an application → Self-hosted.
   - Name: `Estimating intake relay`.
   - Domain: `ops.lobostools.com.mx`, path `api/relay/estimating-intake`.
   - Session duration: the shortest offered.
3. **Add one policy.**
   - Name: `Laptop only`. Action: **Service Auth**.
   - Include: **Service Token** → `Laptop tender intake`.
   - Nothing else: no email rule, no "Everyone".
4. **Check the order.**
   - Cloudflare uses the more specific path first. This application covers only that path, so it takes precedence over "Operations office" for that one address.
   - Every other `ops` address still goes to "Operations office".
   - **Never change "Lobos staff"**, and never add a route to the `photos` hostname for this.

## Step 3 - Server: put the fingerprint and a new intake key in place

Connect to the server as usual (`ubuntu@52.64.25.179`), then:

```bash
sudo bash /srv/operations/app/scripts/server/set-intake-relay.sh <the 64-character fingerprint from Step 1>
```

The script:

- makes a new random intake key;
- writes it into both `/srv/operations/app/.env` (as `ESTIMATING_INTAKE_SECRET`) and `/srv/estimating/app/.env` (as `INTAKE_SECRET`);
- writes the fingerprint as `RELAY_LAPTOP_TOKEN_SHA256`;
- keeps both files' owners and mode 600;
- restarts Estimating and then Operations;
- prints both services' status. It never prints the key.

## Step 4 - The laptop task

The scheduled e-mail check is set up separately, and only after the security review passes. It sends each record as a `POST` to the address above with these headers:

- `CF-Access-Client-Id` and `CF-Access-Client-Secret` (the service token from Step 2);
- `x-lobos-laptop` (the token from Step 1);
- `Content-Type: application/json`.

It reads all three secrets from the protected files in `%LOCALAPPDATA%\LobosIntake\`. Expect these answers:

| Answer | Meaning |
|---|---|
| 200 | Estimating's own reply |
| 401 | No Access / wrong token |
| 413 | Record too large |
| 429 | Slow down |
| 502 | Estimating didn't answer |
| 503 | Relay switched off |

## Rotate, switch off, revoke

- **Rotate.** Run Step 1 again with `-Rotate`, then Step 3 with the new fingerprint. That also makes a new intake key. To rotate the Cloudflare token, make a new service token, swap it into the policy, save it with `-CloudflareServiceToken`, then delete the old one.
- **Switch off at once:**
  - in Cloudflare, delete or revoke the service token (nothing gets past Access), and/or
  - on the server, add `INTAKE_RELAY=off` to `/srv/operations/app/.env`, then run `sudo systemctl restart operations`.

  Either one is enough.
- **Laptop lost:** do both of the above. The DPAPI files can't be read by another Windows login, but treat the tokens as gone.

## What is logged

Every forwarded or refused call is written to `IntakeRelayCall`, with:

- the time;
- the outcome (forwarded / refused / Estimating error);
- the status;
- a fixed reason code;
- the Cloudflare source IP.

It never records the record itself, the tokens or any header. Refused calls stop being written after 500 a day; the server journal still counts them. Nothing is deleted.

## Accepted limitation

The relay checks that the Cloudflare Access header (`cf-access-jwt-assertion`) is present, but **doesn't verify its signature**. Verifying it would mean a new outbound connection to Cloudflare's key address.

This is acceptable because the app only listens on 127.0.0.1 behind the tunnel, so the header can only come through Cloudflare, and the laptop's own token is still required.

Two notes:

- Office staff signed in through "Operations office" also carry that header. They still can't get through without the laptop token.
- The relay can also be called from the server itself (127.0.0.1), but only with the laptop token.
