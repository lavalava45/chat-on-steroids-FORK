# Reproducible integration regression: isolated Git repository and tiny synthetic packages.
# Never modifies the live COS release pointers, profile, extension, or running process.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$sourceRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$registration = Join-Path $PSScriptRoot 'register-local-cos.ps1'
$finalizer = Join-Path $PSScriptRoot 'finish-local-cos.ps1'
$entryInstaller = Join-Path $PSScriptRoot 'install-local-release-entrypoints.ps1'
$fixture = Join-Path $sourceRoot ('migration/local-release-regression-' + [guid]::NewGuid().ToString('N'))
$launcher = Join-Path $fixture 'LAUNCH-COS.ps1'
$repo = Join-Path $fixture 'source/COS-FORK'
$releaseDir = Join-Path $fixture 'releases'
$checks = [System.Collections.Generic.List[string]]::new()

function Assert([bool]$value, [string]$message) {
  if (!$value) { throw "FAIL: $message" }
  $checks.Add($message)
}
function Expect-Failure([scriptblock]$action, [string]$message) {
  $failed = $false
  try { & $action | Out-Null } catch { $failed = $true }
  Assert $failed $message
}
function Read-Manifest([string]$name) {
  Get-Content (Join-Path $releaseDir "$name.json") -Raw | ConvertFrom-Json
}
function Save-Json([string]$file, [object]$obj) {
  [IO.File]::WriteAllText($file, ($obj | ConvertTo-Json -Depth 12), [Text.UTF8Encoding]::new($false))
}
function Get-Branch([string]$name) {
  $result = & git -C $repo rev-parse "refs/heads/build/$name"
  if ($LASTEXITCODE -ne 0) { throw "Cannot read $name" }
  [string]$result
}
function Check-State {
  & $registration -Check -Root $fixture | Out-Null
  if (!$?) { throw 'Registration check returned failure' }
}
function Launcher-Exit {
  & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $launcher -Describe *> $null
  return $LASTEXITCODE
}
function Make-Package([string]$version, [string]$sha, [string]$stamp) {
  $relative = "releases/testing/cos-$version"
  $base = Join-Path $fixture $relative
  New-Item -ItemType Directory -Path (Join-Path $base 'resources/extension') -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $base 'fixtures') -Force | Out-Null
  foreach ($entry in @(
    @('Chat On Steroids.exe', "binary-$version"),
    @('resources/app.asar', "asar-$version"),
    @('resources/extension/content.js', "content-$version"),
    @('resources/extension/overlay.css', "overlay-$version"),
    @('resources/extension/build-stamp.txt', $stamp),
    @('resources/extension/manifest.json', ('{"manifest_version":3,"version":"' + $version + '"}'))
  )) {
    [IO.File]::WriteAllText((Join-Path $base $entry[0]), $entry[1])
  }
  1..294 | ForEach-Object {
    [IO.File]::WriteAllText((Join-Path $base ('fixtures/data-' + $_.ToString('000') + '.txt')), "fixture-$version-$_")
  }
  $files = @(
    Get-ChildItem -LiteralPath $base -File -Recurse | ForEach-Object {
      $relativeFile = $_.FullName.Substring($base.Length+1).Replace('\','/')
      [ordered]@{ rel = $relativeFile; hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
    }
  )
  Assert ($files.Count -eq 300) "300 receipt entries for $version"
  Save-Json (Join-Path $base 'BUILD-RECEIPT.json') ([ordered]@{
    version = $version; source = $sha; upstream = $sha; files = $files
  })
  $hashes = @{}
  foreach ($pair in @(
    @('exe', 'Chat On Steroids.exe'),
    @('asar','resources/app.asar'),
    @('extensionContent','resources/extension/content.js'),
    @('extensionOverlay','resources/extension/overlay.css')
  )) {
    $hashes[$pair[0]] = (Get-FileHash (Join-Path $base $pair[1])).Hash
  }
  [pscustomobject]@{
    version=$version; architecture='win32-x64'; directory=$relative
    sourceCommit=$sha; runtimeCommit=$sha; upstreamCommit=$sha
    extensionStamp=$stamp; receipt="$relative/BUILD-RECEIPT.json"
    branch='build/current'; status='selected-local-acceptance-not-live'; sha256=$hashes
  }
}
try {
  New-Item -ItemType Directory -Path $repo -Force | Out-Null
  New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
  New-Item -ItemType Directory -Path (Join-Path $fixture 'migration') -Force | Out-Null
  & git -C $repo init -q
  if ($LASTEXITCODE -ne 0) { throw 'Fixture Git init failed' }
  New-Item -ItemType Directory -Path (Join-Path $repo 'scripts') -Force | Out-Null
  Copy-Item -LiteralPath (Join-Path $sourceRoot 'LAUNCH-COS.ps1') -Destination $launcher
  Copy-Item -LiteralPath (Join-Path $sourceRoot 'REGISTER-COS.ps1') -Destination (Join-Path $fixture 'REGISTER-COS.ps1')
  Copy-Item -LiteralPath $registration -Destination (Join-Path $repo 'scripts/register-local-cos.ps1')
  Expect-Failure { & $entryInstaller -Check -Root $fixture } 'missing launcher entrypoint refused'
  & $entryInstaller -Install -Root $fixture | Out-Null
  & $entryInstaller -Check -Root $fixture | Out-Null
  $checks.Add('entrypoint templates installed from versioned source')
  [IO.File]::AppendAllText($launcher, "`n# stale-test")
  Expect-Failure { & $entryInstaller -Check -Root $fixture } 'drifted launcher entrypoint detected'
  & $entryInstaller -Install -Root $fixture | Out-Null
  & $entryInstaller -Check -Root $fixture | Out-Null
  $checks.Add('installer repairs drifted launcher entrypoint')
  $sha = @{}
  foreach ($version in @('2.1.59','2.1.60','2.1.61')) {
    & git -C $repo -c 'user.name=Release Test' -c 'user.email=release-test@example.invalid' commit -q --allow-empty -m "fixture $version"
    if ($LASTEXITCODE -ne 0) { throw 'Fixture Git commit failed' }
    $sha[$version] = (& git -C $repo rev-parse HEAD).Trim()
  }
  $m59 = Make-Package '2.1.59' $sha['2.1.59'] 'aaaaaaaaaaaa'
  $m60 = Make-Package '2.1.60' $sha['2.1.60'] 'bbbbbbbbbbbb'
  $m61 = Make-Package '2.1.61' $sha['2.1.61'] 'cccccccccccc'
  $m59.branch = 'build/rollback'
  Save-Json (Join-Path $releaseDir 'selected.json') $m60
  Save-Json (Join-Path $releaseDir 'candidate.json') $m60
  Save-Json (Join-Path $releaseDir 'rollback.json') $m59
  & git -C $repo update-ref refs/heads/build/current $sha['2.1.60']
  & git -C $repo update-ref refs/heads/build/rollback $sha['2.1.59']
  Check-State
  $checks.Add('initial consistent state')
  Assert ((Launcher-Exit) -eq 0) 'actual Windows PowerShell launcher accepts consistent fixture'
  $releaseLock = [IO.File]::Open((Join-Path $releaseDir 'registration.lock'),
    [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  try {
    Assert ((Launcher-Exit) -ne 0) 'launcher refuses concurrent registration lock'
  } finally { $releaseLock.Dispose() }
  Assert ((Launcher-Exit) -eq 0) 'launcher works after registration lock released'

  $content = Join-Path $fixture 'releases/testing/cos-2.1.61/resources/extension/content.js'
  $original = [IO.File]::ReadAllBytes($content)
  try {
    [IO.File]::AppendAllText($content, 'corruption')
    Expect-Failure { & $registration -Stage -Package $m61.directory -Root $fixture } 'corrupted package rejected'
    Assert ((Read-Manifest selected).directory -eq $m60.directory) 'corruption did not change selected'
  } finally { [IO.File]::WriteAllBytes($content, $original) }
  Check-State

  & $finalizer -Root $fixture -Package $m61.directory | Out-Null
  Check-State
  Assert ((Launcher-Exit) -eq 0) 'staged candidate does not block selected launch'
  Assert ((Read-Manifest selected).directory -eq $m60.directory) 'stage did not promote selected'
  Assert ((Read-Manifest candidate).directory -eq $m61.directory) 'candidate staged independently'
  Expect-Failure { & $registration -Promote -Package $m59.directory -Root $fixture } 'promotion requires exact staged candidate'
  & $finalizer -Root $fixture -Package $m61.directory -Promote | Out-Null
  Check-State
  Assert ((Read-Manifest selected).directory -eq $m61.directory) 'promoted selected package'
  Assert ((Read-Manifest rollback).directory -eq $m60.directory) 'rollback retained previous selected'
  Assert ((Get-Branch current) -eq $sha['2.1.61']) 'build/current updated'
  Assert ((Get-Branch rollback) -eq $sha['2.1.60']) 'build/rollback updated'

  & $finalizer -Root $fixture -Package $m61.directory -Promote | Out-Null
  Check-State
  Assert ((Read-Manifest rollback).directory -eq $m60.directory) 'repeat promotion is idempotent'

  & $registration -Stage -Package $m60.directory -Root $fixture | Out-Null
  Check-State
  foreach ($fail in @('after-refs','after-first-manifest','after-manifests')) {
    Expect-Failure { & $registration -Promote -Package $m60.directory -Root $fixture -InjectFailure $fail } "injected failure $fail rejected"
    Check-State
    Assert ((Read-Manifest selected).directory -eq $m61.directory) "selected restored after $fail"
    Assert ((Read-Manifest candidate).directory -eq $m60.directory) "staged candidate retained after $fail"
    Assert ((Get-Branch current) -eq $sha['2.1.61']) "refs restored after $fail"
  }

  # Abrupt process exit is stronger than an ordinary catchable exception.
  & powershell.exe -NoProfile -NonInteractive -File $registration -Promote -Package $m60.directory -Root $fixture -InjectFailure crash-after-refs
  $crashExit = $LASTEXITCODE
  if ($crashExit -ne 87) { Write-Host "Crash test process exited with $crashExit (expected 87)" }
  Assert ($crashExit -eq 87) 'abrupt crash simulated at ref boundary'
  Assert (Test-Path (Join-Path $releaseDir 'registration-pending.json')) 'crash journal retained'
  Expect-Failure { & $registration -Check -Root $fixture } 'launcher gate rejects interrupted registration'
  Assert ((Launcher-Exit) -ne 0) 'actual launcher blocks pending journal'
  & git -C $repo update-ref refs/heads/build/current $sha['2.1.59']
  Expect-Failure { & $registration -Recover -Root $fixture } 'recovery rejects third-party Git ref change'
  Assert (Test-Path (Join-Path $releaseDir 'registration-pending.json')) 'journal retained on unsafe recovery'
  & git -C $repo update-ref refs/heads/build/current $sha['2.1.60']
  & $registration -Recover -Root $fixture | Out-Null
  Check-State
  Assert ((Read-Manifest selected).directory -eq $m61.directory) 'explicit crash recovery restored selected'
  Assert ((Get-Branch current) -eq $sha['2.1.61']) 'explicit crash recovery restored refs'

  & git -C $repo update-ref refs/heads/build/current $sha['2.1.59']
  Expect-Failure { & $registration -Check -Root $fixture } 'ref mismatch rejected'
  Assert ((Launcher-Exit) -ne 0) 'actual launcher refuses mismatched Git ref'
  & git -C $repo update-ref refs/heads/build/current $sha['2.1.61']
  $candidate = Read-Manifest candidate
  $candidate.status = 'falsely-selected'
  Save-Json (Join-Path $releaseDir 'candidate.json') $candidate
  Expect-Failure { & $registration -Check -Root $fixture } 'candidate status mismatch rejected'
  $candidate.status = 'staged-for-acceptance'
  Save-Json (Join-Path $releaseDir 'candidate.json') $candidate
  Check-State
  $checks.Add('final consistent state after negative cases')
  "PASS: $($checks.Count) assertions (isolated release registration)"
} finally {
  # This exact fixture was created by this test invocation, never a pre-existing workspace.
  if (Test-Path -LiteralPath $fixture) { Remove-Item -LiteralPath $fixture -Recurse -Force }
}
