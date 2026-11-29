# Estimating intake relay - the post-setup probe (IR-007, Ilies approved 28 Nov 2026). Runbook: Step 5 of
# docs/relay/ESTIMATING-INTAKE-RELAY.md. Ilies runs it on his laptop, as himself (Windows PowerShell 5.1):
#
#   powershell -ExecutionPolicy Bypass -File scripts\laptop\probe-intake-relay.ps1
#
# Three POSTs to https://ops.lobostools.com.mx/api/relay/estimating-intake, printing only the status and, for the app's
# own answers, its "error" / "result" words - never a token or a header:
#   1. no tokens at all                     -> 403 (or a 302 to its sign-in page) from Cloudflare - never the app
#   2. the Cloudflare service token only    -> 401 from the app ("Not allowed": no laptop token)
#   3. both tokens + one test record        -> 400 from Estimating, code "mailbox-not-allowed" (IR-010, Ilies approved
#                                              28 Nov 2026): Estimating checks the intake key first, then refuses the
#                                              made-up mailbox relay-probe@lobos.test before saving anything - so this
#                                              proves Access, the laptop token and the intake key all passed, and
#                                              nothing lands in Estimating.
# Reads the tokens from the DPAPI files new-intake-token.ps1 saved in %LOCALAPPDATA%\LobosIntake\.
$ErrorActionPreference = 'Stop'
$url = 'https://ops.lobostools.com.mx/api/relay/estimating-intake'
$dir = Join-Path $env:LOCALAPPDATA 'LobosIntake'

function Read-Protected([string]$Name) {
  $p = Join-Path $dir $Name
  if (-not (Test-Path $p)) { Write-Error "$Name not found in $dir - run new-intake-token.ps1 first." }
  $s = Get-Content $p | ConvertTo-SecureString
  return [System.Net.NetworkCredential]::new('', $s).Password
}

function Send-Probe([string]$Label, [hashtable]$Headers, [string]$Body) {
  $status = 0; $text = ''
  try {
    $r = Invoke-WebRequest -Uri $url -Method Post -Headers $Headers -ContentType 'application/json' -Body $Body -UseBasicParsing -MaximumRedirection 0
    $status = [int]$r.StatusCode; $text = $r.Content
  } catch {
    $resp = $_.Exception.Response
    if ($null -eq $resp) { Write-Output "$Label -> no answer ($($_.Exception.Message))"; return }
    $status = [int]$resp.StatusCode
    try { $text = (New-Object System.IO.StreamReader($resp.GetResponseStream())).ReadToEnd() } catch { $text = '' }
  }
  $words = ''
  try { $j = $text | ConvertFrom-Json; $words = (@('result', 'error', 'code') | Where-Object { $j.$_ } | ForEach-Object { "$_=$($j.$_)" }) -join ' ' } catch { $words = '(not the app - Cloudflare page)' }
  Write-Output "$Label -> $status $words"
}

$record = (@{
  messageId = "<relay-probe-$(Get-Date -Format yyyyMMddHHmmss)@lobos.test>"; mailbox = 'relay-probe@lobos.test'; folder = 'inbox';
  receivedAt = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); from = 'Relay probe'; subject = 'Relay probe - refused by design, nothing saved';
  kind = 'unclear'; why = 'setup probe'
} | ConvertTo-Json -Compress)

$cfId = Read-Protected 'cf-client-id.dpapi'
$cfSecret = Read-Protected 'cf-client-secret.dpapi'
$laptop = Read-Protected 'laptop-token.dpapi'

Send-Probe '1. no tokens               (expect 403 or 302 - Cloudflare, never the app)' @{} $record
Send-Probe '2. Cloudflare token only   (expect 401 error=Not allowed)' @{ 'CF-Access-Client-Id' = $cfId; 'CF-Access-Client-Secret' = $cfSecret } $record
Send-Probe '3. both + test record      (expect 400 code=mailbox-not-allowed)' @{ 'CF-Access-Client-Id' = $cfId; 'CF-Access-Client-Secret' = $cfSecret; 'x-lobos-laptop' = $laptop } $record
Remove-Variable cfId, cfSecret, laptop
