param(
  [switch]$Check,
  [switch]$Stage,
  [switch]$Promote,
  [switch]$Recover,
  [string]$Package,
  [string]$Root,
  [ValidateSet('', 'after-refs', 'after-first-manifest', 'after-manifests', 'crash-after-refs')]
  [string]$InjectFailure = ''
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$rootPath = if ($Root) { [IO.Path]::GetFullPath($Root) } else { [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..')) }
$repo = Join-Path $rootPath 'source/COS-FORK'
$releases = Join-Path $rootPath 'releases'
$migration = Join-Path $rootPath 'migration'
$pending = Join-Path $releases 'registration-pending.json'

function Read-Json([string]$path) {
  if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing release file: $path" }
  Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
}
function Validate-ManifestStatus([object]$m, [string]$name) {
  if (!$m.PSObject.Properties['status']) { throw "Missing $name registration status" }
  if ($name -eq 'candidate' -and $m.status -eq 'staged-for-acceptance') { return }
  if ($m.status -in @('running-selected-local-acceptance','previous-running-rollback-local-acceptance',
      'selected-local-acceptance-not-formal-live','selected-local-acceptance-not-live',
      'previous-selected-rollback')) { return }
  throw "Invalid $name registration status"
}
function Write-Atomic([string]$path, [object]$value) {
  $temp = "$path.tmp.$([guid]::NewGuid().ToString('N'))"
  try {
    [IO.File]::WriteAllText($temp, ($value | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
    if (Test-Path -LiteralPath $path) {
      $backup = Join-Path $migration ('release-replace-' + [guid]::NewGuid().ToString('N') + '.json')
      [IO.File]::Replace($temp, $path, $backup)
      Remove-Item -LiteralPath $backup -Force -ErrorAction SilentlyContinue
    } else {
      [IO.File]::Move($temp, $path)
    }
  } finally { if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force } }
}
function Git-Ref([string]$name) {
  $sha = & git -C $repo rev-parse --verify "refs/heads/build/$name" 2>$null
  if ($LASTEXITCODE -ne 0 -or $sha -notmatch '^[a-f0-9]{40}$') { throw "Missing Git build/$name ref" }
  return [string]$sha
}
function Git-Transaction([string]$currentOld, [string]$currentNew, [string]$rollbackOld, [string]$rollbackNew) {
  foreach ($sha in @($currentOld, $currentNew, $rollbackOld, $rollbackNew)) {
    if ($sha -notmatch '^[a-f0-9]{40}$') { throw 'Invalid Git transaction SHA' }
  }
  $commands = @(
    'start',
    "update refs/heads/build/current $currentNew $currentOld",
    "update refs/heads/build/rollback $rollbackNew $rollbackOld",
    'prepare',
    'commit'
  )
  # PowerShell piping to git --stdin writes CRLF, which Git's protocol rejects on Windows.
  # Write literal LF through a redirected process stdin instead of using cmd.exe or a file.
  $startInfo = [Diagnostics.ProcessStartInfo]::new()
  $startInfo.FileName = 'git.exe'
  $startInfo.Arguments = '-C "' + $repo.Replace('"', '\"') + '" update-ref --stdin'
  $startInfo.UseShellExecute = $false
  $startInfo.RedirectStandardInput = $true
  $startInfo.RedirectStandardOutput = $true
  $startInfo.RedirectStandardError = $true
  $process = [Diagnostics.Process]::new()
  $process.StartInfo = $startInfo
  try {
    if (!$process.Start()) { throw 'Failed to start Git build-ref transaction' }
    $process.StandardInput.Write(([string]::Join([char]10, $commands) + [char]10))
    $process.StandardInput.Close()
    $output = $process.StandardOutput.ReadToEnd()
    $errorOutput = $process.StandardError.ReadToEnd()
    $process.WaitForExit()
    if ($process.ExitCode -ne 0) { throw "Git build-ref transaction refused: $errorOutput" }
  } finally { $process.Dispose() }
}
function Package-Info([string]$relative, [bool]$full = $false) {
  if ($relative -cnotmatch '^releases/(testing|current|rollback)/[a-zA-Z0-9._-]+$') { throw 'Invalid package directory' }
  $dir = Join-Path $rootPath $relative
  if ((Get-Item -LiteralPath $dir).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked package directory refused' }
  $receipt = Read-Json (Join-Path $dir 'BUILD-RECEIPT.json')
  $source = if ($receipt.PSObject.Properties['source']) { $receipt.source } else { $receipt.sourceCommit }
  $runtime = if ($receipt.PSObject.Properties['runtimeCommit']) { $receipt.runtimeCommit } else { $source }
  $upstream = if ($receipt.PSObject.Properties['upstream']) { $receipt.upstream } else { $receipt.upstreamCommit }
  foreach ($sha in @($source, $runtime, $upstream)) {
    if ($sha -notmatch '^[a-f0-9]{40}$') { throw 'Invalid receipt commit' }
  }
  & git -C $repo cat-file -e "$source^{commit}" 2>$null
  if ($LASTEXITCODE -ne 0) { throw 'Source commit absent from Git' }
  $entries = if ($receipt.PSObject.Properties['files']) { @($receipt.files) }
    else { @($receipt.proof.sha256.PSObject.Properties | ForEach-Object { [pscustomobject]@{ rel=$_.Name; hash=$_.Value } }) }
  if ($entries.Count -lt 300) { throw 'Incomplete package receipt' }
  $required = @('Chat On Steroids.exe', 'resources/app.asar', 'resources/extension/manifest.json',
    'resources/extension/build-stamp.txt', 'resources/extension/content.js', 'resources/extension/overlay.css')
  $hashes = @{}
  foreach ($entry in $entries) {
    $rel = ([string]$entry.rel).TrimStart([char[]]@('/', '\')).Replace('\', '/')
    if (!$rel -or $rel -match '(^|/)\.\.(/|$)|:|^/' -or $hashes.ContainsKey($rel)) { throw 'Unsafe or duplicate receipt entry' }
    if ([string]$entry.hash -notmatch '^[a-fA-F0-9]{64}$') { throw 'Invalid receipt checksum' }
    $hashes[$rel] = ([string]$entry.hash).ToUpperInvariant()
    if ($full -or $required -ccontains $rel) {
      $file = Join-Path $dir $rel
      if ((Get-Item -LiteralPath $file).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked package file refused' }
      if ((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $hashes[$rel]) { throw "Package checksum mismatch: $rel" }
    }
  }
  foreach ($rel in $required) { if (!$hashes.ContainsKey($rel)) { throw "Receipt missing $rel" } }
  $stamp = (Get-Content -LiteralPath (Join-Path $dir 'resources/extension/build-stamp.txt') -Raw).Trim()
  $manifest = Read-Json (Join-Path $dir 'resources/extension/manifest.json')
  if ($stamp -notmatch '^[a-f0-9]{12}$' -or $manifest.version -ne $receipt.version) { throw 'Package extension/version mismatch' }
  [pscustomobject]@{
    version = $receipt.version; architecture = 'win32-x64'; directory = $relative
    sourceCommit = $source; runtimeCommit = $runtime; upstreamCommit = $upstream
    extensionStamp = $stamp; receipt = "$relative/BUILD-RECEIPT.json"
    sha256 = @{
      exe = $hashes['Chat On Steroids.exe']; asar = $hashes['resources/app.asar']
      extensionContent = $hashes['resources/extension/content.js']
      extensionOverlay = $hashes['resources/extension/overlay.css']
    }
  }
}
function Manifest([string]$name) { Read-Json (Join-Path $releases "$name.json") }
function Assert-Manifest([object]$manifest, [bool]$full = $false) {
  $package = Package-Info $manifest.directory $full
  foreach ($key in @('version','architecture','directory','sourceCommit','runtimeCommit','upstreamCommit','extensionStamp','receipt')) {
    if ($manifest.$key -cne $package.$key) { throw "Manifest $($manifest.directory) mismatched $key" }
  }
  foreach ($key in @('exe','asar','extensionContent','extensionOverlay')) {
    if ($manifest.sha256.$key -cne $package.sha256.$key) { throw "Manifest checksum mismatched $key" }
  }
}
function Assert-State([switch]$AllowPending) {
  if (!$AllowPending -and (Test-Path -LiteralPath $pending)) {
    throw 'Incomplete release registration; run -Recover before launch'
  }
  $selected = Manifest 'selected'; $candidate = Manifest 'candidate'; $rollback = Manifest 'rollback'
  Validate-ManifestStatus $selected 'selected'
  Validate-ManifestStatus $candidate 'candidate'
  Validate-ManifestStatus $rollback 'rollback'
  if ($selected.status -eq 'staged-for-acceptance' -or $rollback.status -eq 'staged-for-acceptance') {
    throw 'Staged build cannot be selected or rollback'
  }
  Assert-Manifest $selected; Assert-Manifest $candidate; Assert-Manifest $rollback
  if ((Git-Ref 'current') -cne $selected.sourceCommit) { throw 'build/current disagrees with selected' }
  if ((Git-Ref 'rollback') -cne $rollback.sourceCommit) { throw 'build/rollback disagrees with rollback' }
  if ($selected.directory -eq $rollback.directory) { throw 'Rollback cannot be selected package' }
  if ($candidate.directory -eq $selected.directory) {
    foreach ($key in @('version','sourceCommit','runtimeCommit','extensionStamp','status')) {
      if ($selected.$key -cne $candidate.$key) { throw "Selected/candidate inconsistent $key" }
    }
    foreach ($key in @('exe','asar','extensionContent','extensionOverlay')) {
      if ($selected.sha256.$key -cne $candidate.sha256.$key) { throw "Selected/candidate hash mismatch: $key" }
    }
  } elseif ($candidate.status -ne 'staged-for-acceptance') {
    throw 'Different candidate must be staged, not selected'
  }
  "Release registration PASS (selected=$($selected.version), candidate=$($candidate.version), rollback=$($rollback.version))"
}
function Restore-Pending {
  if (!(Test-Path -LiteralPath $pending)) { throw 'No pending registration to recover' }
  $entry = Read-Json $pending
  $backupRoot = ([IO.Path]::GetFullPath($migration).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar)
  $entryBackup = [IO.Path]::GetFullPath([string]$entry.backup)
  if (!$entryBackup.StartsWith($backupRoot, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Recovery backup is outside the release migration directory'
  }
  foreach ($sha in @($entry.oldRefs.current, $entry.oldRefs.rollback,
      $entry.newRefs.current, $entry.newRefs.rollback)) {
    if ($sha -notmatch '^[a-f0-9]{40}$') { throw 'Invalid recovery Git identity' }
  }
  foreach ($name in @('current','rollback')) {
    $found = Git-Ref $name
    if ($found -cne $entry.oldRefs.$name -and $found -cne $entry.newRefs.$name) {
      throw "Cannot recover: build/$name was modified by another owner"
    }
  }
  Git-Transaction (Git-Ref 'current') $entry.oldRefs.current (Git-Ref 'rollback') $entry.oldRefs.rollback
  foreach ($name in @('selected','candidate','rollback')) {
    $backup = Join-Path $entryBackup "$name.json"
    Write-Atomic (Join-Path $releases "$name.json") (Read-Json $backup)
  }
  Assert-State -AllowPending | Out-Null
  Remove-Item -LiteralPath $pending -Force
  'Previous consistent release state restored'
}

$modes = @(@($Check, $Stage, $Promote, $Recover) | Where-Object { $_ })
if ($modes.Count -ne 1) { throw 'Specify exactly one of -Check, -Stage, -Promote, -Recover' }
if ($InjectFailure -and !$Root) { throw 'Failure injection requires isolated -Root' }
if ($Check) { Assert-State; exit 0 }

$lockFile = Join-Path $releases 'registration.lock'
$lock = [IO.File]::Open($lockFile, [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
try {
  if ($Recover) { Restore-Pending; exit 0 }
  Assert-State | Out-Null
  if (!$Package) { throw 'Package path required' }
  $verified = Package-Info $Package $true
  if ($Stage) {
    if ((Manifest 'selected').directory -ceq $Package) {
      "PACKAGE ALREADY SELECTED: $Package (not restaged)"
      exit 0
    }
    $verified | Add-Member -NotePropertyName status -NotePropertyValue 'staged-for-acceptance'
    Write-Atomic (Join-Path $releases 'candidate.json') $verified
    Assert-State | Out-Null
    "CANDIDATE STAGED (not selected): $Package"
    exit 0
  }
  $candidate = Manifest 'candidate'
  if ($candidate.directory -cne $Package) { throw 'Promote requires the exact staged candidate' }
  $selected = Manifest 'selected'; $rollback = Manifest 'rollback'
  $nextRollback = if ($selected.directory -cne $Package) { $selected } else { $rollback }
  if ($selected.directory -cne $Package) {
    $nextRollback.status = 'previous-selected-rollback'
  }
  $verified | Add-Member -NotePropertyName status -NotePropertyValue 'selected-local-acceptance-not-live'
  $oldCurrent = Git-Ref 'current'; $oldRollback = Git-Ref 'rollback'
  $backup = Join-Path $migration ('registration-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $backup -ErrorAction Stop | Out-Null
  foreach ($name in @('selected','candidate','rollback')) {
    Copy-Item -LiteralPath (Join-Path $releases "$name.json") -Destination (Join-Path $backup "$name.json")
  }
  Write-Atomic $pending ([ordered]@{
    backup = $backup
    oldRefs = @{ current = $oldCurrent; rollback = $oldRollback }
    newRefs = @{ current = $verified.sourceCommit; rollback = $nextRollback.sourceCommit }
  })
  try {
    Git-Transaction $oldCurrent $verified.sourceCommit $oldRollback $nextRollback.sourceCommit
    if ($InjectFailure -eq 'crash-after-refs') { [Environment]::Exit(87) }
    if ($InjectFailure -eq 'after-refs') { throw 'Injected failure after refs' }
    Write-Atomic (Join-Path $releases 'rollback.json') $nextRollback
    if ($InjectFailure -eq 'after-first-manifest') { throw 'Injected failure after one manifest' }
    Write-Atomic (Join-Path $releases 'candidate.json') $verified
    Write-Atomic (Join-Path $releases 'selected.json') $verified
    if ($InjectFailure -eq 'after-manifests') { throw 'Injected failure after manifests' }
    # Clear only after all files and refs have been committed; other processes fail closed until here.
    Assert-State -AllowPending | Out-Null
    Remove-Item -LiteralPath $pending -Force
    "REGISTERED FOR NEXT LAUNCH (not live-accepted): $Package"
  } catch {
    $cause = $_
    try { Restore-Pending | Out-Null }
    catch { throw "Registration and recovery failed: $cause; pending journal retained: $pending; recovery: $_" }
    throw $cause
  }
} finally { $lock.Dispose() }
