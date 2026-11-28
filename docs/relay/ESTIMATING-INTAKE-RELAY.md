# Estimating intake relay - setup runbook

Ilies decided this on 28 Nov 2026: "build the relay, option 1". It answers Estimating finding TREG-03.

The security review's fixes IR-001 to IR-008 are included. Ilies approved them on 28 Nov 2026: "approve IR-001 to IR-008".

## What it is, in plain words

The weekday e-mail check on your laptop finds tenders and quotes. For each one it sends a short record to Lobos Estimating (the format is in Estimating's `docs/TENDER-INTAKE.md`).

Estimating only listens on the server itself (127.0.0.1), so the laptop can't reach it directly. The relay is one small door in Operations:

`https://ops.lobostools.com.mx/api/relay/estimating-intake`

A record passes through four locks, in this order:

1. **Cloudflare Access.** A separate Access application covers only this one path. It lets in only a Cloudflare **service token** that only the laptop holds.
   - Everything else on `ops` stays behind "Operations office" and the "Lobos staff" one-time PIN, exactly as today.
   - The relay also checks that the request came through **this** Access application (its AUD tag, IR-002). A pass from "Operations office", which a staff browser carries, doesn't count.
2. **The laptop's own token.** The laptop sends it in the `x-lobos-laptop` header. The server keeps only its fingerprint (a sha256), never the token itself.
3. **Checks on the record.** It must be JSON, one record, at most 16 KB. There are at most 20 records a minute and 200 a Sydney day.
4. **Estimating's own key.** The relay adds the intake key (`x-lobos-intake`) and passes the record on unchanged to Estimating's `POST /api/tenders/intake`. Nothing else goes with it: no cookie, no name, no other header.

The relay can only do this one thing. It can't read anything from Operations or Estimating, and it's the only `/api` address outside the site links and the sign-in that works without an Operations login.

What comes back to the laptop is limited (IR-004):

- only Estimating's short answer: `result`, `tenderId`, `reviewId`, `error` and `code`;
- if Estimating fails (an error of 500 or above), just "Estimating didn't answer".

It's **off** until all of these are true:

- the server has the laptop token's fingerprint, the intake key and the relay app's AUD tag;
- `INTAKE_RELAY` is not set to `off`.

While it's off, it answers "Relay not switched on" and never contacts Estimating.

**Phone alert (IR-003).** The first time each day that a call comes with a wrong laptop token, or through the wrong Cloudflare app, your phone gets one alert. It says only "Intake relay refused a call with a wrong laptop token" or "... from the wrong Cloudflare app". There is no second alert that day, even if the server restarts.

### Who can see the secrets (IR-006)

None of the secrets goes in git, a log, a chat or a document. They are:

- the laptop token;
- the Cloudflare service token's ID and secret;
- the intake key.

On the server, the intake key is only in the two `.env` files (mode 600).

On the laptop, the tokens are saved with Windows DPAPI. Be clear about what that protects:

- **DPAPI protects them from other Windows logins and other computers.**
- **It doesn't protect them from programs running as you.** Anything you run could read them: a Claude session, the e-mail task, any script.

So "Claude never sees the tokens" is a rule we keep, not something the computer enforces. Two consequences:

- Never ask a Claude session to read, print or check those files.
- The e-mail task's tool allow-list must **not** include shell or file-reading tools. Only its fixed POST script reads the files.

## Before you start

- Estimating's tender registers (the `tender-registers` work, with `/api/tenders/intake`) must be deployed on the server. Until it is, records come back as an error from Estimating.
- The Operations release with the relay must be deployed.
- Do Step 3 outside site hours, because Operations restarts (down a few seconds).
- **Do the steps in order.** Step 3 needs the AUD tag from Step 2, so the Cloudflare application must exist first.

## Step 1 - Laptop: make the laptop token

On your laptop, in PowerShell, from the Operations folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\laptop\new-intake-token.ps1
```

- It saves the token, protected (see above), in `%LOCALAPPDATA%\LobosIntake\` (outside every repo and OneDrive).
- It prints **only the fingerprint**, 64 characters. Keep it for Step 3. The fingerprint isn't a secret.

## Step 2 - Cloudflare: the service token and the Access application

In Cloudflare Zero Trust (team `lobos-contracting`):

1. **Make the service token.**
   - Go to Access → Service credentials → Service Tokens → Create Service Token.
   - Name: `Laptop tender intake`. Duration: a year is sensible.
   - Cloudflare shows the **Client ID** and **Client Secret** once. Save them on the laptop straight away:

     ```powershell
     powershell -ExecutionPolicy Bypass -File scripts\laptop\new-intake-token.ps1 -CloudflareServiceToken
     ```

     Paste each one when asked. The typing is hidden and they are saved protected.
   - **Renewal (IR-007):**
     - in Zero Trust → Notifications, turn on **"Expiring Access Service Token"** for your e-mail;
     - put the expiry date in your calendar;
     - ask for an Accounts due-date item ("Renew the laptop intake service token").
2. **Make the Access application.**
   - Go to Access → Applications → Add an application → Self-hosted.
   - Name: `Estimating intake relay`.
   - Domain: `ops.lobostools.com.mx`, path `api/relay/estimating-intake`.
   - Session duration: the shortest offered.
3. **Add one policy.**
   - Name: `Laptop only`. Action: **Service Auth**.
   - Include: **Service Token** → `Laptop tender intake`.
   - Nothing else: no email rule, no "Everyone".
4. **Copy the AUD tag (IR-002).**
   - Open the new application → Overview (or Basic information) → **Application Audience (AUD) Tag**. It's a long string of letters and digits.
   - Copy it for Step 3. It isn't a secret.
5. **Check the order.**
   - Cloudflare uses the more specific path first. This application covers only that path, so it takes precedence over "Operations office" for that one address.
   - Every other `ops` address still goes to "Operations office".
   - **Never change "Lobos staff"**, and never add a route to the `photos` hostname for this.
6. **Check the tunnel (IR-007).**
   - In Networks → Tunnels → the Operations tunnel → Public hostname `ops.lobostools.com.mx`, see whether **"Protect with Access"** (Access → "Enforce Access JSON Web Token validation") is switched on.
   - If it is, and it lists only the "Operations office" AUD tag, **add the relay application's AUD tag there too**. Otherwise the tunnel refuses the laptop's calls.
   - If it's off, leave it as it is.

## Step 3 - Server: put the fingerprint, the AUD tag and a new intake key in place

**Run it from the laptop, never from the copy on the server (IR-001).** The app folder on the server belongs to the `operations` user, so a compromised app could change a script that runs as root. Send the laptop's copy, from git, over ssh instead.

In **Windows PowerShell**, from the Operations folder, replace `FINGERPRINT` (Step 1) and `AUDTAG` (Step 2):

```powershell
cmd /c "ssh -i %USERPROFILE%\.ssh\lobos_ops_lightsail ubuntu@52.64.25.179 sudo bash -s -- FINGERPRINT AUDTAG < scripts\server\set-intake-relay.sh"
```

Use `cmd /c ... <` exactly like this; it was tested on 28 Nov 2026. Windows PowerShell's own `<` doesn't work, and piping with `Get-Content ... |` adds a byte-order mark and a stray line end, which bash then tries to run. `cmd`'s `<` sends the file exactly as it is in git (LF line endings, kept by `.gitattributes`).

The script:

- refuses to ask questions when it arrives this way, so both values must be on the line;
- checks both values;
- keeps a root-only copy of each `.env` as it was, in `/root/env-history/` (never pruned);
- makes a new random intake key and writes it into both `/srv/operations/app/.env` (as `ESTIMATING_INTAKE_SECRET`) and `/srv/estimating/app/.env` (as `INTAKE_SECRET`);
- writes the fingerprint (`RELAY_LAPTOP_TOKEN_SHA256`) and the AUD tag (`RELAY_ACCESS_AUD`);
- checks every other line is still there before saving each file;
- keeps both files' owners and mode 600;
- restarts Estimating and then Operations;
- prints both services' status. It never prints the key.

## Step 4 - The laptop task

The scheduled e-mail check is set up separately, and only after the security review passes. It sends each record as a `POST` to the address above with these headers:

- `CF-Access-Client-Id` and `CF-Access-Client-Secret` (Step 2);
- `x-lobos-laptop` (Step 1);
- `Content-Type: application/json`.

Its tool allow-list has no shell or file-reading tools (see "Who can see the secrets"). Expect these answers:

| Answer | From | Meaning |
|---|---|---|
| 200 | Estimating | Its short reply: `result` = added / matched / submitted / noted / review / already-seen, plus `tenderId` or `reviewId` |
| 400 | Estimating | Estimating refused the record (its `error` / `code` come back) |
| 400 | Relay | Not one JSON record |
| 401 | Relay | Wrong or missing laptop token, no Access pass, or a pass from the wrong Cloudflare app |
| 403 | Cloudflare | Missing or wrong service token: Access blocked it (a Cloudflare page, not JSON) |
| 403 | Estimating | Estimating didn't accept the intake key (`code` = `intake-key`): run Step 3 again |
| 403 | Relay | Sent from a web page on another site |
| 413 | Relay | Record over 16 KB |
| 415 | Relay | Not sent as `application/json` |
| 429 | Relay | Over 20 a minute or 200 a day: slow down / tomorrow |
| 502 | Relay | Estimating didn't answer (down, timed out, or its own error) |
| 503 | Relay | Relay switched off or not set up |

## Step 5 - Check it works (IR-007)

Run this once after Step 3, and again after any rotation.

1. **A staff browser is blocked.** In your normal browser (signed in to ops), open `https://ops.lobostools.com.mx/api/relay/estimating-intake`. Cloudflare should block it (its own "Forbidden" / no-access page), not show Operations.
2. **Run the three probe calls** on the laptop:

   ```powershell
   powershell -ExecutionPolicy Bypass -File scripts\laptop\probe-intake-relay.ps1
   ```

   It prints only the status and the app's words:

   | Call | Expected answer |
   |---|---|
   | 1. No tokens | 403 (or a 302 to a Cloudflare sign-in page) - either way, never the app |
   | 2. Cloudflare token only | 401, `error=Not allowed` |
   | 3. Both tokens and one test record | 400, `code=mailbox-not-allowed` |

   Call 3's 400 is the good answer (IR-010). The test record uses a made-up mailbox, `relay-probe@lobos.test`. Estimating checks the intake key first, then refuses that mailbox before saving anything. So the 400 proves Cloudflare Access, the laptop token and the intake key all worked, and nothing lands in Estimating.
3. **Check the log.** On the server, read-only:

   ```bash
   ssh -i ~/.ssh/lobos_ops_lightsail ubuntu@52.64.25.179 "sudo -u operations sqlite3 -readonly /srv/operations/app/prisma/dev.db \"select at, outcome, status, reason from IntakeRelayCall order by at desc limit 5\""
   ```

   Expect a `FORWARDED 400` row (call 3) and a `REFUSED 401 BAD_TOKEN` row (call 2). Call 1 never reaches the server, because Cloudflare stopped it. Your phone also gets the day's one "wrong laptop token" alert from call 2. That's expected.

If any answer is different, switch the relay off (below) and ask the lead to look before the e-mail task is set up.

## Rotate, switch off, revoke

- **Rotate.** Run Step 1 again with `-Rotate`, then Step 3 with the new fingerprint (and the same AUD tag). That also makes a new intake key. Then run Step 5.
- **Rotate the Cloudflare token:**
  1. make a new service token;
  2. swap it into the "Laptop only" policy;
  3. save it with `-CloudflareServiceToken`;
  4. delete the old one;
  5. update the renewal date.
- **Switch off at once:**
  - in Cloudflare, delete or revoke the service token (nothing gets past Access), and/or
  - on the server, add `INTAKE_RELAY=off` to `/srv/operations/app/.env`, then run `sudo systemctl restart operations`.

  Either one is enough.
- **Laptop lost:** do both of the above, then rotate everything before the relay is used again.

## What is logged

Every forwarded or refused call is written to `IntakeRelayCall`, with:

- the time;
- the outcome (forwarded / refused / Estimating error);
- the status;
- a fixed reason code (for Estimating's own error, its short `code` too, never its message);
- the Cloudflare source IP.

It never records the record itself, the tokens or any header.

- **Refused rows** stop being written after 500 a day. The day's first wrong-token / wrong-app refusal is always written, because it is the once-a-day alert mark.
- **The server journal** gets at most 60 refusal lines a minute, then one summary line.
- **A laptop that gives up** (hangs up) while an earlier record is still being sent: its record is not sent at all. It's logged as `CLIENT_GONE` and doesn't count towards the caps, because nothing reached Estimating.
- **Nothing is deleted.**

## Accepted limitation

The relay checks that the Cloudflare Access header (`cf-access-jwt-assertion`) is present and that it names this relay application (its `aud`), but it **doesn't verify the signature**. Verifying it would mean a new outbound connection to Cloudflare's key address.

This is acceptable because:

- the app only listens on 127.0.0.1 behind the tunnel, so the header can only come through Cloudflare;
- the laptop's own token is still required.

It doesn't yet also check that the pass belongs to a service token rather than a person (no e-mail in it). Verify that on a real request first if it's ever added.
