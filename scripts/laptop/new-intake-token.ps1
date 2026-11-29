# Estimating intake relay (28 Nov 2026, Ilies: "build the relay, option 1") - the LAPTOP step.
# Runbook: docs/relay/ESTIMATING-INTAKE-RELAY.md. Ilies runs this on his own laptop, as himself (Windows PowerShell 5.1):
#
#   powershell -ExecutionPolicy Bypass -File scripts\laptop\new-intake-token.ps1
#       makes the laptop's relay token (32 random bytes, base64url), saves it protected with Windows DPAPI for the
#       current user only in %LOCALAPPDATA%\LobosIntake\laptop-token.dpapi (outside every repo and OneDrive), and
#       prints ONLY its fingerprint (sha256, 64 characters) for the server script. The token itself is never shown.
#       Refuses if a token is already saved - add -Rotate to replace it (then run the server script again).
#
#   powershell -ExecutionPolicy Bypass -File scripts\laptop\new-intake-token.ps1 -CloudflareServiceToken
#       asks (hidden typing) for the Cloudflare service token's Client ID and Client Secret and saves them the same
#       way (cf-client-id.dpapi, cf-client-secret.dpapi). Paste them from the Cloudflare page; they are not shown.
#
# The scheduled e-mail check reads the three files back as the same Windows user:
#   $s = Get-Content "$env:LOCALAPPDATA\LobosIntake\laptop-token.dpapi" | ConvertTo-SecureString
#   $plain = [System.Net.NetworkCredential]::new('', $s).Password
# and sends x-lobos-laptop, CF-Access-Client-Id and CF-Access-Client-Secret with each POST.
# Nothing here goes in git, a log, a chat or a file other than these DPAPI files.
# IR-006: DPAPI protects the files from OTHER Windows logins and other computers - NOT from programs running as Ilies
# (a Claude session, the e-mail task, anything he runs could read them). "Claude never sees the token" is a rule, not
# something DPAPI enforces: the e-mail task's tool allow-list must not include shell or file-reading tools; only its
# fixed POST script reads these files.
[CmdletBinding()]
param(
  [switch]$Rotate,
  [switch]$CloudflareServiceToken
)
$ErrorActionPreference = 'Stop'

$dir = Join-Path $env:LOCALAPPDATA 'LobosIntake'
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }

function Save-Protected([string]$Path, [System.Security.SecureString]$Secure) {
  # DPAPI, current user: only this Windows login on this computer can read it back.
  $Secure | ConvertFrom-SecureString | Set-Content -Path $Path -Encoding ASCII
}

if ($CloudflareServiceToken) {
  $id = Read-Host -AsSecureString 'Cloudflare service token Client ID'
  $sec = Read-Host -AsSecureString 'Cloudflare service token Client Secret'
  if ($id.Length -lt 8 -or $sec.Length -lt 16) { Write-Error 'That looks too short - nothing saved.' }
  Save-Protected (Join-Path $dir 'cf-client-id.dpapi') $id
  Save-Protected (Join-Path $dir 'cf-client-secret.dpapi') $sec
  Write-Output "Saved the Cloudflare service token (protected, not shown) in $dir."
  return
}

$tokenFile = Join-Path $dir 'laptop-token.dpapi'
if ((Test-Path $tokenFile) -and -not $Rotate) {
  Write-Error "A laptop token is already saved in $dir. Run again with -Rotate to replace it (then run the server script with the new fingerprint)."
}

$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$token = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
[Array]::Clear($bytes, 0, $bytes.Length)

$sha = [System.Security.Cryptography.SHA256]::Create()
try { $hash = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($token)) } finally { $sha.Dispose() }
$fingerprint = -join ($hash | ForEach-Object { $_.ToString('x2') })

Save-Protected $tokenFile (ConvertTo-SecureString -String $token -AsPlainText -Force)
Remove-Variable token

Write-Output "Laptop token saved (protected, not shown) in $tokenFile"
Write-Output "Fingerprint for the server script:"
Write-Output $fingerprint
