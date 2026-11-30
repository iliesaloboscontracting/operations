# Nightly off-AWS copy of the live Operations data (21 Oct 2026, Ilies).
# Since 20 Oct production runs on the cloud server; it backs itself up at
# 1:30am (SQLite .backup + integrity check, plus a tool-photos tar) into
# /srv/backups (since 30 Nov 2026; /srv/operations/backups before). This downloads the newest of each into OneDrive so
# a current copy exists outside AWS, checks the database is complete and
# readable before keeping it, and keeps 30 days. Replaces backup-db.ps1, which
# copied the laptop's database - frozen since the move, so its "new" backups
# were stale copies.
#
# Run by the "Operations DB Backup" Windows Scheduled Task as SYSTEM (see
# scripts/register-backup-task.ps1), so it uses this PC's SSH key and
# known_hosts explicitly rather than SYSTEM's own profile.
#
# 24 Oct 2026: the laptop is in standby at 2am most nights, so the task mostly
# runs as a catch-up the moment it wakes - before Wi-Fi is back (23 Oct failed
# that way; Windows' task retry only covers a task that fails to START). So:
# the task now also tries every 2 hours, this script does nothing when today's
# copy is already here, and it waits for the server to be reachable (up to
# ~15 min) instead of giving up on the first timeout.
#
# 30 Nov 2026 (BU-001d, Ilies: "approve the backup plan"; runbook docs/backups/BACKUPS-V2.md): an ADD-ONLY mirror
# of the server's file snapshots in OneDrive Operations-Backups\files-mirror\<area>\... . It reads the server's
# files/LATEST and that snapshot's MANIFEST.tsv (path, size, sha256), fetches only the files the mirror doesn't have
# in ONE ssh call (a tar of just those files), checks each file's sha256 before it goes in, and never deletes or
# overwrites anything in the mirror: a path whose content changed on the server is kept as well, as
# "<name>.<first 8 of its sha256>". Runs alongside the tar downloads for the side-by-side week.
#   -TarsOff     stop downloading the folder tars (the database copy is still downloaded and kept 30 days)
#   -MirrorOff   no mirror
#   -Drill       read only, no ssh: checks one random mirror file against the last manifest and the newest local
#                database copy, prints PASS / FAIL
#   -BackupDir / -StagingDir / -Remote are for testing (-Remote: a scriptblock standing in for ssh).

param(
  [string]$BackupDir = "C:\Users\ilies\OneDrive\Operations-Backups",
  [switch]$TarsOff,
  [switch]$MirrorOff,
  [switch]$Drill,
  [string]$StagingDir = "",
  [scriptblock]$Remote = $null
)

$ErrorActionPreference = "Stop"
$backupDir = $BackupDir
$log = Join-Path $backupDir "backup-log.txt"
# As SYSTEM (the scheduled task) use the copy of the key that
# register-backup-task.ps1 puts where only SYSTEM and Administrators can read
# it - OpenSSH won't use a key owned by another user.
$isSystem = [Security.Principal.WindowsIdentity]::GetCurrent().IsSystem
$sshDir = if ($isSystem) { "C:\ProgramData\OperationsBackup" } else { "C:\Users\ilies\.ssh" }
$server = "ubuntu@52.64.25.179"
$sshOpts = @("-i", "$sshDir\lobos_ops_lightsail", "-o", "BatchMode=yes", "-o", "UserKnownHostsFile=$sshDir\known_hosts", "-o", "ConnectTimeout=30")
$keepDays = 30
$serverBackups = "/srv/backups"
$serverFiles = "$serverBackups/files"
$mirrorDir = Join-Path $backupDir "files-mirror"
$mirrorIndex = Join-Path $backupDir "files-mirror-index.tsv"
$mirrorManifestCopy = Join-Path $backupDir "files-mirror-manifest.tsv"
$mirrorAreas = @("tool-photos", "invoice-files", "receipt-files", "compliance-files", "purchase-files", "sitedoc-files", "estimating")
# Staging (downloaded tar, files before their checksum passes) stays OUT of OneDrive: SYSTEM's copy sits with the
# key, readable only by SYSTEM and Administrators.
if (-not $StagingDir) { $StagingDir = if ($isSystem) { "C:\ProgramData\OperationsBackup\mirror-staging" } else { Join-Path $env:TEMP "operations-mirror-staging" } }
$utf8 = New-Object Text.UTF8Encoding $false

function Write-Log($msg) { Add-Content -Path $log -Value ("{0} {1}" -f (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ"), $msg) }

# A downloaded .db.gz is kept only if it unzips to a whole SQLite database.
function Test-DbGz($path) {
  $in = [IO.File]::OpenRead($path)
  try {
    $gz = New-Object IO.Compression.GZipStream($in, [IO.Compression.CompressionMode]::Decompress)
    $buf = New-Object byte[] 65536
    $total = 0; $head = $null
    while (($n = $gz.Read($buf, 0, $buf.Length)) -gt 0) {
      if (-not $head) { $head = [Text.Encoding]::ASCII.GetString($buf, 0, [Math]::Min(15, $n)) }
      $total += $n
    }
    return ($head -eq "SQLite format 3") -and ($total -gt 100000)
  } catch { return $false } finally { $in.Dispose() }
}

# One command on the server. stdout goes byte for byte into $StdoutFile; $StdinFile (optional) is sent as its input.
# Start-Process hands ssh real file handles, so the bytes land unchanged (PowerShell's own > would re-encode them as
# text and corrupt an archive). Returns @{ Code; Err }; Code -1 = stopped after $TimeoutMinutes.
function Invoke-Remote([string]$Command, [string]$StdinFile, [string]$StdoutFile, [int]$TimeoutMinutes) {
  if ($Remote) { return (& $Remote $Command $StdinFile $StdoutFile $TimeoutMinutes) }
  $errFile = "$StdoutFile.err"
  Remove-Item $StdoutFile, $errFile -Force -ErrorAction SilentlyContinue
  $sshArgs = @($sshOpts | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) + @($server, "`"$Command`"")
  $sp = @{ FilePath = "ssh"; ArgumentList = $sshArgs; RedirectStandardOutput = $StdoutFile; RedirectStandardError = $errFile; NoNewWindow = $true; PassThru = $true }
  if ($StdinFile) { $sp.RedirectStandardInput = $StdinFile }
  $p = Start-Process @sp
  $null = $p.Handle # keep the process handle, or ExitCode comes back empty without -Wait
  # A stalled transfer (e.g. the laptop slept mid-download) must not hang the run forever.
  if (-not $p.WaitForExit($TimeoutMinutes * 60 * 1000)) {
    $p.Kill(); $p.WaitForExit()
    Remove-Item $errFile -Force -ErrorAction SilentlyContinue
    return @{ Code = -1; Err = "stalled - stopped after $TimeoutMinutes minutes" }
  }
  $err = if (Test-Path $errFile) { "" + (Get-Content $errFile -Raw) } else { "" }
  Remove-Item $errFile -Force -ErrorAction SilentlyContinue
  return @{ Code = $p.ExitCode; Err = $err.Trim() }
}

function Get-Sha256Hex([string]$path) { return (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant() }

function Read-Full([IO.Stream]$s, [byte[]]$buf, [int]$count) {
  $got = 0
  while ($got -lt $count) { $n = $s.Read($buf, $got, $count - $got); if ($n -le 0) { break }; $got += $n }
  return $got
}

function Get-TarNumber([byte[]]$h, [int]$off, [int]$len) {
  if ($h[$off] -band 0x80) { # base-256 (GNU, files over 8 GB)
    [long]$v = 0; for ($i = $off + 1; $i -lt $off + $len; $i++) { $v = ($v * 256) + $h[$i] }; return $v
  }
  $t = [Text.Encoding]::ASCII.GetString($h, $off, $len).Trim([char]0, [char]32)
  if ($t -eq "") { return [long]0 }
  if ($t -notmatch '\A[0-7]+\z') { throw "bad number in the tar header" }
  return [Convert]::ToInt64($t, 8)
}

function Get-TarString([byte[]]$h, [int]$off, [int]$len) {
  $end = $off; while ($end -lt $off + $len -and $h[$end] -ne 0) { $end++ }
  return $utf8.GetString($h, $off, $end - $off)
}

# Reads the tar the server sent WITHOUT unpacking it: each regular file is written to $StageDir\<n>.bin (a name we
# choose) while its sha256 is worked out. Names in the archive are only ever compared with the list we asked for;
# no path, link or permission from the archive touches the disk. Returns @{ <name> = @{ File; Size; Sha } }.
function Read-TarToStaging([string]$TarPath, [string]$StageDir) {
  $out = @{}
  $fs = [IO.File]::OpenRead($TarPath)
  try { try {
    $h = New-Object byte[] 512
    $buf = New-Object byte[] 65536
    $longName = $null; $paxPath = $null; $i = 0
    while ($true) {
      $n = Read-Full $fs $h 512
      if ($n -eq 0) { throw "the tar has no end marker - cut short" }
      if ($n -lt 512) { throw "the tar is cut short" }
      $zero = $true; foreach ($b in $h) { if ($b -ne 0) { $zero = $false; break } }
      if ($zero) { break } # the end-of-archive marker
      $sum = 0; for ($k = 0; $k -lt 512; $k++) { if ($k -ge 148 -and $k -lt 156) { $sum += 32 } else { $sum += $h[$k] } }
      if ($sum -ne (Get-TarNumber $h 148 8)) { throw "bad tar header checksum" }
      $size = Get-TarNumber $h 124 12
      $type = [char]$h[156]
      $name = Get-TarString $h 0 100
      if ([Text.Encoding]::ASCII.GetString($h, 257, 6) -eq "ustar$([char]0)") {
        $prefix = Get-TarString $h 345 155
        if ($prefix) { $name = "$prefix/$name" }
      }
      if ($longName) { $name = $longName; $longName = $null }
      if ($paxPath) { $name = $paxPath; $paxPath = $null }
      $pad = (512 - ($size % 512)) % 512
      if ($type -eq 'L' -or $type -eq 'x') {
        if ($size -gt 1048576) { throw "tar name record too big" }
        $data = New-Object byte[] $size
        if ((Read-Full $fs $data $size) -ne $size) { throw "the tar is cut short" }
        if ($type -eq 'L') { $longName = $utf8.GetString($data).TrimEnd([char]0) }
        else {
          $pos = 0
          while ($pos -lt $size) { # pax records: "<len> key=value\n"
            $sp = [Array]::IndexOf($data, [byte]32, $pos); if ($sp -lt 0) { break }
            $len = [int]([Text.Encoding]::ASCII.GetString($data, $pos, $sp - $pos)); if ($len -le 0) { break }
            $rec = $utf8.GetString($data, $sp + 1, $len - ($sp - $pos) - 2)
            if ($rec.StartsWith("path=")) { $paxPath = $rec.Substring(5) }
            $pos += $len
          }
        }
      } elseif ($type -eq '0' -or $type -eq [char]0 -or $type -eq '7') {
        $i++
        $file = Join-Path $StageDir ("{0}.bin" -f $i)
        $sha = [Security.Cryptography.SHA256]::Create()
        $w = [IO.File]::Open($file, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
        try {
          $left = $size
          while ($left -gt 0) {
            $want = [int][Math]::Min([long]$buf.Length, $left)
            $got = $fs.Read($buf, 0, $want)
            if ($got -le 0) { throw "the tar is cut short" }
            $w.Write($buf, 0, $got); $null = $sha.TransformBlock($buf, 0, $got, $null, 0)
            $left -= $got
          }
        } finally { $w.Dispose() }
        # only a file that arrived whole is listed (a cut-off one is never used)
        $null = $sha.TransformFinalBlock((New-Object byte[] 0), 0, 0)
        $hex = -join ($sha.Hash | ForEach-Object { $_.ToString("x2") })
        $out[$name] = @{ File = $file; Size = $size; Sha = $hex }
        $size = 0 # data already read
      }
      elseif ($type -eq '1' -or $type -eq '2') { $script:tarLinks++ } # a link entry: never used (BK-010)
      if ($size -gt 0) { $null = $fs.Seek($size, [IO.SeekOrigin]::Current) }
      if ($pad -gt 0) { $null = $fs.Seek($pad, [IO.SeekOrigin]::Current) }
    }
  } catch { $script:tarError = $_.Exception.Message } } finally { $fs.Dispose() }
  return $out
}

# A manifest path is used on this PC only if it's a plain relative path under a known area that Windows can hold.
function Test-SafeRelPath([string]$p) {
  if ($p.Length -eq 0 -or $p.Length -gt 200) { return $false }
  if ($p.Contains([string][char]0xFFFD)) { return $false } # not valid UTF-8
  if ($p -match '[\x00-\x1f\\:*?"<>|]') { return $false }
  $segs = $p.Split('/')
  if ($segs.Count -lt 2 -or $mirrorAreas -notcontains $segs[0]) { return $false }
  foreach ($s in $segs) {
    if ($s -eq "" -or $s -eq "." -or $s -eq "..") { return $false }
    if ($s.EndsWith(".") -or $s.EndsWith(" ")) { return $false }
    # Windows device names, with any extension, any case: CON PRN AUX NUL COM0-9 LPT0-9, COM/LPT with a superscript
    # 1-3, CONIN$ CONOUT$ (BK-011).
    if ($s -match '\A(CON|PRN|AUX|NUL|COM[0-9\u00B9\u00B2\u00B3]|LPT[0-9\u00B9\u00B2\u00B3]|CONIN\$|CONOUT\$)(\..*)?\z') { return $false }
  }
  return $true
}

function Read-Manifest([string]$path) {
  $rows = New-Object Collections.ArrayList
  foreach ($line in [IO.File]::ReadAllText($path, $utf8).Split("`n")) {
    if ($line -eq "" -or $line.StartsWith("#")) { continue }
    $f = $line.Split("`t")
    if ($f.Count -lt 3 -or $f[1] -notmatch '\A[0-9]+\z' -or $f[2] -cnotmatch '\A[0-9a-f]{64}\z') { throw "bad manifest line" }
    $null = $rows.Add(@{ Path = $f[0]; Size = [long]$f[1]; Sha = $f[2] })
  }
  return , $rows
}

# The index: path -> size + sha256 of the file at that exact path in the mirror (so a file is hashed once, not nightly).
function Read-MirrorIndex {
  $ix = @{}
  if (Test-Path -LiteralPath $mirrorIndex) {
    foreach ($line in [IO.File]::ReadAllText($mirrorIndex, $utf8).Split("`n")) {
      $f = $line.Split("`t")
      if ($f.Count -eq 3 -and $f[1] -match '\A[0-9]+\z' -and $f[2] -cmatch '\A[0-9a-f]{64}\z') { $ix[$f[0]] = @{ Size = [long]$f[1]; Sha = $f[2] } }
    }
  }
  return $ix
}

function Save-MirrorIndex($ix) {
  $sb = New-Object Text.StringBuilder
  foreach ($k in ($ix.Keys | Sort-Object)) { $null = $sb.Append($k).Append("`t").Append($ix[$k].Size).Append("`t").Append($ix[$k].Sha).Append("`n") }
  $tmp = "$mirrorIndex.tmp"
  [IO.File]::WriteAllText($tmp, $sb.ToString(), $utf8)
  Move-Item -LiteralPath $tmp -Destination $mirrorIndex -Force # the index is ours (outside the mirror): replacing it is fine
}

# Mirror one server snapshot. Returns $true when every file in its manifest is now in the mirror (or was skipped as a
# name this PC can't hold, which is logged).
function Sync-Mirror([string]$snap, [string]$work) {
  $manifest = Join-Path $work "MANIFEST.tsv"
  $r = Invoke-Remote "sudo cat $serverFiles/$snap/MANIFEST.tsv" $null $manifest 10
  if ($r.Code -ne 0) { throw "couldn't read the manifest of $snap (ssh exit $($r.Code)): $($r.Err)" }
  $rows = Read-Manifest $manifest
  if (-not (Test-Path -LiteralPath $mirrorDir)) { New-Item -ItemType Directory -Path $mirrorDir | Out-Null }
  $ix = Read-MirrorIndex
  $want = @{}; $order = New-Object Collections.ArrayList
  $unsafe = New-Object Collections.ArrayList
  $have = 0
  foreach ($row in $rows) {
    $p = $row.Path
    $local = Join-Path $mirrorDir ($p -replace '/', '\')
    if (-not (Test-SafeRelPath $p) -or ($local.Length + 9) -gt 255) { $null = $unsafe.Add($p); continue }
    $alt = "$local." + $row.Sha.Substring(0, 8)
    if (Test-Path -LiteralPath $local -PathType Leaf) {
      $len = (Get-Item -LiteralPath $local).Length
      $known = $ix[$p]
      if (-not $known -or $known.Size -ne $len) { $known = @{ Size = $len; Sha = (Get-Sha256Hex $local) }; $ix[$p] = $known }
      if ($known.Sha -eq $row.Sha) { $have++; continue }
      if ((Test-Path -LiteralPath $alt -PathType Leaf) -and (Get-Item -LiteralPath $alt).Length -eq $row.Size) { $have++; continue }
      $row.Target = $alt; $row.KeepBoth = $true
    } elseif (Test-Path -LiteralPath $local) {
      $null = $unsafe.Add($p); continue # a folder sits where the file should go
    } else {
      $row.Target = $local; $row.KeepBoth = $false
    }
    if (-not $want.ContainsKey($p)) { $want[$p] = $row; $null = $order.Add($p) }
  }
  if ($unsafe.Count -gt 0) { Write-Log ("NOTE mirror {0}: {1} file(s) skipped - a name this PC can't hold, e.g. {2}" -f $snap, $unsafe.Count, (($unsafe | Select-Object -First 3) -join " | ")) }
  $added = 0; $both = 0; $failedFiles = 0
  if ($order.Count -gt 0) {
    # The list goes as the command's input: LF, UTF-8 without a byte-order mark. --verbatim-files-from: a name is
    # only ever a name. -C first, so the names are inside that snapshot.
    $listFile = Join-Path $work "wanted.txt"
    [IO.File]::WriteAllText($listFile, (($order -join "`n") + "`n"), $utf8)
    $tarFile = Join-Path $work "fetch.tar"
    $r = Invoke-Remote "sudo tar -cf - --format=gnu --hard-dereference --no-recursion -C $serverFiles/$snap --verbatim-files-from --files-from=-" $listFile $tarFile 60
    if ($r.Code -eq -1 -or $r.Code -eq 255 -or -not (Test-Path -LiteralPath $tarFile)) { throw "fetching $($order.Count) file(s) from $snap failed (ssh exit $($r.Code)): $($r.Err)" }
    # tar exit 1/2 = some files couldn't be read: whatever did arrive still counts, the rest is retried next run.
    if ($r.Code -ne 0) { Write-Log ("NOTE mirror {0}: tar on the server exited {1}: {2}" -f $snap, $r.Code, ($r.Err -replace '\s+', ' ')) }
    $stage = Join-Path $work "files"
    New-Item -ItemType Directory -Path $stage | Out-Null
    $script:tarError = $null; $script:tarLinks = 0
    $got = Read-TarToStaging $tarFile $stage
    if ($script:tarError) { Write-Log ("NOTE mirror {0}: the download stopped early ({1}) - the files that arrived whole are used" -f $snap, $script:tarError) }
    if ($script:tarLinks -gt 0) { Write-Log ("NOTE mirror {0}: {1} link entr(ies) in the download were not used" -f $snap, $script:tarLinks) }
    $logged = 0
    foreach ($p in $order) {
      $row = $want[$p]
      $g = $got[$p]
      if (-not $g) { $failedFiles++; if (++$logged -le 20) { Write-Log ("FAILED mirror {0}: {1} wasn't in the download" -f $snap, $p) }; continue }
      if ($g.Size -ne $row.Size -or $g.Sha -ne $row.Sha) { $failedFiles++; if (++$logged -le 20) { Write-Log ("FAILED mirror {0}: {1} doesn't match the manifest (got {2} bytes, sha256 {3}; the manifest says {4} bytes, {5}) - not kept" -f $snap, $p, $g.Size, $g.Sha.Substring(0, 12), $row.Size, $row.Sha.Substring(0, 12)) }; continue }
      try {
        $dir = Split-Path -Parent $row.Target
        if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
        [IO.File]::Move($g.File, $row.Target) # fails if the target exists: nothing in the mirror is ever overwritten
        if ($row.KeepBoth) { $both++; Write-Log ("KEPT BOTH mirror {0}: {1} differs from the copy already in the mirror - kept both, the server's is {2}" -f $snap, $p, (Split-Path -Leaf $row.Target)) }
        else { $added++; $ix[$p] = @{ Size = $row.Size; Sha = $row.Sha } }
      } catch { $failedFiles++; Write-Log ("FAILED mirror {0}: {1} couldn't be saved: {2}" -f $snap, $p, $_.Exception.Message) }
    }
  }
  Save-MirrorIndex $ix
  Copy-Item -LiteralPath $manifest -Destination $mirrorManifestCopy -Force # the last manifest, for -Drill (ours, outside the mirror)
  if ($logged -gt 20) { Write-Log ("FAILED mirror {0}: ... and {1} more file(s) like that" -f $snap, ($logged - 20)) }
  $msg = "mirror {0}: {1} files, {2} already here, {3} new, {4} kept both, {5} skipped names, {6} failed" -f $snap, $rows.Count, $have, $added, $both, $unsafe.Count, $failedFiles
  if ($failedFiles -gt 0) { Write-Log "FAILED $msg"; return $false }
  Write-Log "OK $msg"
  return $true
}

# -Drill: read only, no ssh. One random mirror file vs the last manifest, and the newest local database copy.
if ($Drill) {
  $result = "PASS"
  try {
    $rows = Read-Manifest $mirrorManifestCopy
    $ix = Read-MirrorIndex
    $cands = @($rows | Where-Object { (Test-SafeRelPath $_.Path) })
    if ($cands.Count -eq 0) { throw "the last manifest lists no files" }
    $row = $cands | Get-Random
    $local = Join-Path $mirrorDir ($row.Path -replace '/', '\')
    $alt = "$local." + $row.Sha.Substring(0, 8)
    $src = if ((Test-Path -LiteralPath $alt -PathType Leaf)) { $alt } else { $local }
    if (-not (Test-Path -LiteralPath $src -PathType Leaf)) { throw "$($row.Path) isn't in the mirror" }
    $tmp = Join-Path ([IO.Path]::GetTempPath()) ("operations-drill-" + [Guid]::NewGuid().ToString("n"))
    New-Item -ItemType Directory -Path $tmp | Out-Null
    try {
      Copy-Item -LiteralPath $src -Destination (Join-Path $tmp "restored")
      $sha = Get-Sha256Hex (Join-Path $tmp "restored")
      if ($sha -eq $row.Sha) { Write-Output "drill: ok   $($row.Path) from the mirror matches its sha256" }
      else { Write-Output "drill: FAIL $($row.Path): sha256 $sha, the manifest says $($row.Sha)"; $result = "FAIL" }
    } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  } catch { Write-Output "drill: FAIL mirror: $($_.Exception.Message)"; $result = "FAIL" }
  $dbc = Get-ChildItem $backupDir -Filter "cloud-dev-*.db.gz" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  if (-not $dbc) { Write-Output "drill: FAIL no cloud-dev-*.db.gz in $backupDir"; $result = "FAIL" }
  elseif (Test-DbGz $dbc.FullName) { Write-Output "drill: ok   $($dbc.Name) unzips to a whole database" }
  else { Write-Output "drill: FAIL $($dbc.Name) isn't a complete database"; $result = "FAIL" }
  Write-Output "drill: $result"
  Write-Log ("DRILL {0}" -f $result)
  if ($result -eq "PASS") { exit 0 } else { exit 1 }
}

$failed = $false
$work = $null
try {
  # Already have ALL of today's copy (the server's 1:30am backup, named by its Sydney date): nothing to do. Keeps the
  # every-2-hours runs free. 28 Oct 2026: this used to look at the database file only, so a run cut off part-way
  # (the laptop went back to sleep after the database and photos) never fetched the rest that day. A run now leaves
  # a "cloud-done-<db name>.txt" marker only once every file is in. 30 Nov 2026: and the mirror leaves
  # "mirror-done-<snapshot>.txt" once that snapshot is fully mirrored.
  $copyDoneToday = [bool](Get-ChildItem $backupDir -Filter ("cloud-done-dev-{0}-*.txt" -f (Get-Date -Format "yyyyMMdd")) -ErrorAction SilentlyContinue)
  $mirrorDoneToday = $MirrorOff -or [bool](Get-ChildItem $backupDir -Filter ("mirror-done-{0}*.txt" -f (Get-Date -Format "yyyy-MM-dd")) -ErrorAction SilentlyContinue)
  if ($copyDoneToday -and $mirrorDoneToday) { exit 0 }

  # This run's temporary files, outside OneDrive; leftovers of a run that was cut off are cleared first.
  if (-not (Test-Path -LiteralPath $StagingDir)) { New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null }
  Get-ChildItem -LiteralPath $StagingDir -Directory -Filter "run-*" -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddHours(-2) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  $work = Join-Path $StagingDir ("run-" + (Get-Date -Format "yyyyMMddHHmmss") + "-" + $PID)
  New-Item -ItemType Directory -Path $work | Out-Null

  # Newest database and photos backups on the server (root-owned). SEC-010 (27 Oct 2026): each file is streamed with
  # "sudo cat" straight into the local .part file - never staged world-readable in /tmp. ssh's own
  # error text is kept for the log if it fails. A connection failure (ssh
  # exit 255 - often Wi-Fi still reconnecting after sleep) is retried every
  # minute, 15 tries.
  $listing = Join-Path $work "listing.txt"
  for ($try = 1; $try -le 15; $try++) {
    $tries = $try
    $r = Invoke-Remote "sudo ls -t $serverBackups" $null $listing 5
    $code = $r.Code
    if ($code -ne 255) { break }
    if ($try -lt 15) { Start-Sleep -Seconds 60 }
  }
  $list = @()
  if (Test-Path -LiteralPath $listing) { $list = @([IO.File]::ReadAllText($listing, $utf8).Split("`n") | ForEach-Object { $_.Trim() } | Where-Object { $_ }) }
  if ($code -ne 0 -or -not $list) {
    throw "couldn't list the server's backups after $tries tries (ssh exit $code as $([Security.Principal.WindowsIdentity]::GetCurrent().Name), key dir $sshDir): $($r.Err)"
  }

  if (-not $copyDoneToday) {
    try {
      $db = @($list | Where-Object { $_ -like "dev-*.db.gz" })[0]
      $photos = @($list | Where-Object { $_ -like "tool-photos-*.tar.gz" })[0]
      if (-not $db) { throw "no database backup found on the server" }
      if (-not $TarsOff -and -not $photos) { throw "no backup files found on the server" }
      $files = @($db)
      if (-not $TarsOff) {
        # Uploaded supplier invoices (invoices inbox, 24 Oct 2026) - on the server's
        # backup from that day on, so optional here.
        $invoices = @($list | Where-Object { $_ -like "invoice-files-*.tar.gz" })[0]
        # Lobos Estimating's data (moved to the server 25 Oct 2026) - optional too.
        $estimating = @($list | Where-Object { $_ -like "estimating-*.tar.gz" })[0]
        # Receipt and odometer photos (Receipts, 26 Oct 2026) - optional too.
        $receipts = @($list | Where-Object { $_ -like "receipt-files-*.tar.gz" })[0]
        # Ticket / licence and company document files (Accounts compliance, 27 Oct 2026) - optional too.
        $compliance = @($list | Where-Object { $_ -like "compliance-files-*.tar.gz" })[0]
        # Suppliers' quote files on purchase / hire requests (PURCHASE_FILE_DIR, 2 Nov 2026, PQ-006) - optional too, until
        # the server's nightly backup makes purchase-files-<date>.tar.gz.
        $purchases = @($list | Where-Object { $_ -like "purchase-files-*.tar.gz" })[0]
        # Site documents - plans, SWMS versions, topic-of-the-week PDFs (SITE_DOC_FILE_DIR, 25 Nov 2026) - optional too, until
        # the server's nightly backup makes sitedoc-files-<date>.tar.gz.
        $sitedocs = @($list | Where-Object { $_ -like "sitedoc-files-*.tar.gz" })[0]
        $files = @($db, $photos) + @($invoices, $estimating, $receipts, $compliance, $purchases, $sitedocs | Where-Object { $_ })
      }
      # The names come from the server's own listing; anything but a plain file name never reaches a remote command.
      foreach ($f in $files) { if ($f -notmatch '\A[A-Za-z0-9._-]+\z') { throw "unexpected backup file name on the server: $f" } }
      # Newest set already fully downloaded (e.g. before 1:30am, today's isn't made yet).
      $done = Join-Path $backupDir ("cloud-done-" + ($db -replace '\.db\.gz$', '.txt'))
      if (-not (Test-Path $done)) {
        foreach ($f in $files) {
          $dest = Join-Path $backupDir ("cloud-" + $f)
          $part = "$dest.part"
          # Already in from an earlier, cut-off run: keep it, fetch only what's missing. A half-written .part is dropped.
          if (Test-Path $dest) { continue }
          Remove-Item $part, "$part.err" -Force -ErrorAction SilentlyContinue
          # A stalled transfer (e.g. the laptop slept mid-download) must not hang the run forever: give up after 20 min.
          $r = Invoke-Remote "sudo cat $serverBackups/$f" $null $part 20
          if ($r.Code -eq -1) { Remove-Item $part -Force -ErrorAction SilentlyContinue; throw "download of $f stalled - stopped after 20 minutes" }
          if ($r.Code -ne 0) { Remove-Item $part -Force -ErrorAction SilentlyContinue; throw "download of $f failed (ssh exit $($r.Code)): $($r.Err)" }
          if ($f -eq $db -and -not (Test-DbGz $part)) { Remove-Item $part -Force; throw "$f is not a complete database - kept the previous backups" }
          # An empty file is a failed backup on the server (27 Oct 2026: the estimating step failed and left 0 bytes,
          # which used to be logged as OK). Never keep it; say so in the log.
          if ((Get-Item $part).Length -eq 0) { Remove-Item $part -Force; Write-Log ("FAILED {0} is empty on the server - not kept" -f $f); continue }
          Move-Item $part $dest -Force
          Write-Log ("OK {0} size={1}" -f $dest, (Get-Item $dest).Length)
        }
        Set-Content -Path $done -Value ("complete " + (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ"))
      }
    } catch {
      Write-Log ("FAILED cloud backup: {0}" -f $_.Exception.Message)
      $failed = $true
    }
  }

  # The add-only mirror of the server's file snapshots. Skipped (once a day, logged) while the server has none yet.
  if (-not $mirrorDoneToday) {
    try {
      $latestFile = Join-Path $work "LATEST"
      $r = Invoke-Remote "if sudo test -f $serverFiles/LATEST; then sudo cat $serverFiles/LATEST; else echo NO-SNAPSHOTS; fi" $null $latestFile 5
      if ($r.Code -ne 0) { throw "couldn't read the server's files/LATEST (ssh exit $($r.Code)): $($r.Err)" }
      $latest = ([IO.File]::ReadAllText($latestFile, $utf8)).Trim()
      if ($latest -eq "NO-SNAPSHOTS") {
        Set-Content -Path (Join-Path $backupDir ("mirror-done-{0}-none.txt" -f (Get-Date -Format "yyyy-MM-dd"))) -Value "the server had no file snapshots yet"
        Write-Log "SKIP mirror: the server has no file snapshots yet"
      } elseif ($latest -notmatch '\A[0-9]{4}-[0-9]{2}-[0-9]{2}(_[0-9]{6})?\z') {
        throw "unexpected files/LATEST on the server"
      } else {
        $mdone = Join-Path $backupDir ("mirror-done-{0}.txt" -f $latest)
        if (-not (Test-Path -LiteralPath $mdone)) {
          if (Sync-Mirror $latest $work) { Set-Content -Path $mdone -Value ("complete " + (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")) }
          else { $failed = $true }
        }
      }
    } catch {
      Write-Log ("FAILED mirror: {0}" -f $_.Exception.Message)
      $failed = $true
    }
  }

  # Keep 30 days of these cloud copies and of the markers (only this script's own files; never files-mirror\).
  Get-ChildItem $backupDir -Filter "cloud-*" -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$keepDays) } | Remove-Item -Force
  Get-ChildItem $backupDir -Filter "mirror-done-*.txt" -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$keepDays) } | Remove-Item -Force
  if ($failed) { exit 1 }
  exit 0
} catch {
  Write-Log ("FAILED cloud backup: {0}" -f $_.Exception.Message)
  exit 1
} finally {
  if ($work -and (Test-Path -LiteralPath $work)) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
}
