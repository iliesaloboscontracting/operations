# Hand-over folder scan (1 Dec 2026, Ilies approved: "the calender should also be in sync with the projects folder" ->
# SharePoint "Hand over (Operations ready)", by a laptop daily task). Runbook: docs/handover/HANDOVER-SYNC.md.
#
# Lists the sub-folders of the synced SharePoint folder (one per won job) with their last-change time and their file
# NAMES only - never a file's contents - builds one JSON file (format handover-scan.v1) and copies it to the server's
# inbox over the existing ssh key, with `sudo install -o operations -g operations -m 600`, then renames it into place
# (so the app never reads a half-written file). The app reads it on its own (src/lib/handover/).
#
#  - READ-ONLY on OneDrive / SharePoint: nothing there is ever created, changed, moved or deleted.
#  - Fixed paths, no input from anyone: the source folder, the server, the key and the inbox are constants below.
#  - No secret is printed or written: the log has counts and ssh's exit code only.
#  - The JSON goes as UTF-8 without a byte-order mark, LF, at most 512 KB (file lists are cut down to fit).
#  - Run by the "Operations Hand-over Scan" scheduled task AS ILIES (only when he's logged on - OneDrive syncs in his
#    session), daily from 6am and every 2 hours after, like backup-cloud.ps1. Each run sends a fresh scan.
#
#   -DryRun     build the JSON and print where it is and its counts; no ssh
#   -Source / -Remote are for testing (-Remote: a scriptblock standing in for ssh: param($Command, $StdinFile))

param(
  [switch]$DryRun,
  [string]$Source = "C:\Users\ilies\OneDrive - Lobos Demolition\Shortcuts\Management - Hand over (Operations ready)",
  [scriptblock]$Remote = $null
)

$ErrorActionPreference = "Stop"
$server = "ubuntu@52.64.25.179"
$sshDir = Join-Path $env:USERPROFILE ".ssh"
$sshOpts = @("-i", "$sshDir\lobos_ops_lightsail", "-o", "BatchMode=yes", "-o", "UserKnownHostsFile=$sshDir\known_hosts", "-o", "ConnectTimeout=30")
$inbox = "/srv/operations/handover-inbox"
$workDir = Join-Path $env:LOCALAPPDATA "OperationsHandover" # outside OneDrive
$log = Join-Path $workDir "handover-scan-log.txt"
$maxBytes = 512 * 1024
$maxFolders = 500
$maxNamesPerFolder = 100
$maxWalkPerFolder = 5000 # stop counting a folder's files after this many
$utf8 = New-Object Text.UTF8Encoding $false

if (-not (Test-Path -LiteralPath $workDir)) { New-Item -ItemType Directory -Path $workDir | Out-Null }

function Write-Log($msg) {
  Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"), $msg) -Encoding UTF8
  # keep the log short: the last 500 lines
  $lines = @(Get-Content -LiteralPath $log -Encoding UTF8)
  if ($lines.Count -gt 600) { [IO.File]::WriteAllLines($log, [string[]]($lines | Select-Object -Last 500), $utf8) }
}

# A JSON string, written by hand so PowerShell 5.1's ConvertTo-Json quirks (single-item arrays, depth) can't change
# the shape. Every character that isn't plain printable ASCII is \u-escaped.
function ConvertTo-JsonString([string]$s) {
  $sb = New-Object Text.StringBuilder
  $null = $sb.Append('"')
  foreach ($ch in $s.ToCharArray()) {
    $c = [int]$ch
    if ($ch -eq '"') { $null = $sb.Append('\"') }
    elseif ($ch -eq '\') { $null = $sb.Append('\\') }
    elseif ($c -lt 0x20 -or $c -gt 0x7E) { $null = $sb.Append(('\u{0:x4}' -f $c)) }
    else { $null = $sb.Append($ch) }
  }
  $null = $sb.Append('"')
  return $sb.ToString()
}

function Build-Json($folders, [int]$namesCap) {
  $parts = New-Object Collections.ArrayList
  foreach ($f in $folders) {
    $names = @($f.Files | Select-Object -First $namesCap | ForEach-Object { ConvertTo-JsonString $_ })
    $null = $parts.Add(('{{"name":{0},"lastWriteTime":{1},"fileCount":{2},"files":[{3}]}}' -f (ConvertTo-JsonString $f.Name), (ConvertTo-JsonString $f.LastWrite), $f.Count, ($names -join ",")))
  }
  $now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
  return ('{{"format":"handover-scan.v1","generatedAt":"{0}","folders":[{1}]}}' -f $now, ($parts -join ",")) + "`n"
}

function Invoke-Remote([string]$Command, [string]$StdinFile) {
  if ($Remote) { return (& $Remote $Command $StdinFile) }
  $out = Join-Path $workDir "ssh-out.txt"
  $err = Join-Path $workDir "ssh-err.txt"
  Remove-Item $out, $err -Force -ErrorAction SilentlyContinue
  $sshArgs = @($sshOpts | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) + @($server, "`"$Command`"")
  $p = Start-Process -FilePath "ssh" -ArgumentList $sshArgs -RedirectStandardInput $StdinFile -RedirectStandardOutput $out -RedirectStandardError $err -NoNewWindow -PassThru
  $null = $p.Handle
  if (-not $p.WaitForExit(5 * 60 * 1000)) { $p.Kill(); $p.WaitForExit(); return @{ Code = -1 } }
  $code = $p.ExitCode
  Remove-Item $out, $err -Force -ErrorAction SilentlyContinue # ssh's own words are not kept (they never hold a secret, but the log stays counts-only)
  return @{ Code = $code }
}

try {
  if (-not (Test-Path -LiteralPath $Source -PathType Container)) { throw "the hand-over folder isn't on this PC (is OneDrive running and signed in?)" }

  # ---- the scan: sub-folders only (files sitting at the top level are not jobs) ----
  $folders = New-Object Collections.ArrayList
  foreach ($d in (Get-ChildItem -LiteralPath $Source -Directory -Force -ErrorAction Stop | Sort-Object Name | Select-Object -First $maxFolders)) {
    if ($d.Name.StartsWith(".")) { continue }
    $names = New-Object Collections.ArrayList
    $count = 0
    try {
      foreach ($f in (Get-ChildItem -LiteralPath $d.FullName -File -Recurse -Force -ErrorAction SilentlyContinue | Select-Object -First $maxWalkPerFolder)) {
        $count++
        $rel = $f.FullName.Substring($d.FullName.Length).TrimStart('\').Replace('\', '/')
        if ($rel.Length -le 200) { $null = $names.Add($rel) }
      }
    } catch { }
    $sorted = @($names | Sort-Object)
    $null = $folders.Add(@{ Name = $d.Name; LastWrite = $d.LastWriteTimeUtc.ToString("yyyy-MM-ddTHH:mm:ssZ"); Count = $count; Files = $sorted })
  }

  # ---- the file: cut the name lists down until it fits ----
  $json = $null
  foreach ($cap in @($maxNamesPerFolder, 40, 15, 5, 0)) {
    $json = Build-Json $folders $cap
    if ($utf8.GetByteCount($json) -le $maxBytes) { break }
    $json = $null
  }
  if (-not $json) { throw "the scan doesn't fit in 512 KB even without file names ($($folders.Count) folders)" }
  $file = Join-Path $workDir "handover-latest.json"
  [IO.File]::WriteAllText($file, $json, $utf8)
  $bytes = (Get-Item -LiteralPath $file).Length

  if ($DryRun) {
    Write-Output ("dry run: {0} folders, {1} bytes -> {2}" -f $folders.Count, $bytes, $file)
    exit 0
  }

  # ---- send: install into the inbox as operations (600), then rename into place ----
  $cmd = "sudo install -o operations -g operations -m 600 /dev/stdin $inbox/.incoming.json && sudo mv -f $inbox/.incoming.json $inbox/handover-latest.json"
  $code = $null
  for ($try = 1; $try -le 10; $try++) {
    $r = Invoke-Remote $cmd $file
    $code = $r.Code
    if ($code -ne 255 -and $code -ne -1) { break } # 255 = no connection (often Wi-Fi still coming back after sleep)
    if ($try -lt 10) { Start-Sleep -Seconds 60 }
  }
  if ($code -ne 0) { throw "sending the scan failed (ssh exit $code after $try tries)" }
  Write-Log ("OK sent {0} folders, {1} bytes" -f $folders.Count, $bytes)
  exit 0
} catch {
  Write-Log ("FAILED {0}" -f $_.Exception.Message)
  if ($DryRun) { Write-Output ("dry run FAILED: {0}" -f $_.Exception.Message) }
  exit 1
}
