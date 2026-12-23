param([switch]$RequireMatch, [string]$FixtureRoot)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
function Prop($object, [string]$name) {
  if ($null -eq $object) { return $null }
  $p = $object.PSObject.Properties[$name]
  if ($null -ne $p) { return $p.Value }
  return $null
}
function Same-Path([string]$left, [string]$right) {
  return [IO.Path]::GetFullPath($left).TrimEnd('\') -ieq [IO.Path]::GetFullPath($right).TrimEnd('\')
}
function Tree-Matches([string]$expected, [string]$actual) {
  if (!(Test-Path -LiteralPath $expected -PathType Container) -or !(Test-Path -LiteralPath $actual -PathType Container)) { return $false }
  if ((Get-Item -LiteralPath $actual).Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
  if (@(Get-ChildItem -LiteralPath $actual -Recurse -Directory -Force | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) { return $false }
  $expectedFiles = @(Get-ChildItem -LiteralPath $expected -Recurse -File -Force)
  $actualFiles = @(Get-ChildItem -LiteralPath $actual -Recurse -File -Force | Where-Object { $_.FullName -ine (Join-Path $actual '.chat-on-steroids-source') })
  if ($expectedFiles.Count -eq 0 -or $expectedFiles.Count -ne $actualFiles.Count) { return $false }
  foreach ($file in $expectedFiles) {
    $relative = $file.FullName.Substring($expected.Length + 1)
    $other = Join-Path $actual $relative
    if (!(Test-Path -LiteralPath $other -PathType Leaf)) { return $false }
    if ((Get-Item -LiteralPath $other).Attributes -band [IO.FileAttributes]::ReparsePoint) { return $false }
    if ((Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $other).Hash) { return $false }
  }
  return $true
}
# Fixture mode reads only the isolated synthetic release tree, browser preferences and process list.
$root = if ($FixtureRoot) { [IO.Path]::GetFullPath($FixtureRoot) } else { [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..')) }
$chromeRoot = if ($FixtureRoot) { Join-Path $root 'chrome' } else { Join-Path $env:LOCALAPPDATA 'Google/Chrome/User Data' }
$profileRoot = if ($FixtureRoot) { Join-Path $root 'profile' } else { Join-Path $env:APPDATA 'chat-on-steroids' }
$selected = Get-Content -LiteralPath (Join-Path $root 'releases/selected.json') -Raw | ConvertFrom-Json
$selectedDir = Join-Path $root $selected.directory
$selectedExe = Join-Path $selectedDir 'Chat On Steroids.exe'
$providers = @()
foreach ($name in @('extension','extension-gemini')) {
  $expected = Join-Path $selectedDir "resources/$name"
  if ($name -eq 'extension-gemini' -and !(Test-Path -LiteralPath $expected -PathType Container)) { continue }
  $stamp = (Get-Content -LiteralPath (Join-Path $expected 'build-stamp.txt') -Raw).Trim()
  $mirror = Join-Path $profileRoot $name
  $providers += [pscustomobject]@{ name=$name; expected=$expected; stamp=$stamp; mirror=$mirror; mirrorBytesMatch=(Tree-Matches $expected $mirror) }
}
$runningPaths = if ($FixtureRoot) { @(Get-Content -LiteralPath (Join-Path $root 'running.json') -Raw | ConvertFrom-Json) } else {
  @(Get-Process -Name 'Chat On Steroids' -ErrorAction SilentlyContinue | Where-Object Path | Select-Object -ExpandProperty Path -Unique)
}
$runningPaths = @($runningPaths | Select-Object -Unique)
$runningStamps = @($runningPaths | ForEach-Object {
  $file = Join-Path (Split-Path -Parent $_) 'resources/extension/build-stamp.txt'
  if (Test-Path -LiteralPath $file) { (Get-Content -LiteralPath $file -Raw).Trim() } else { '(missing)' }
} | Select-Object -Unique)
$runningSelected = $runningPaths.Count -eq 1 -and (Same-Path $runningPaths[0] $selectedExe)
$profiles = @()
if (Test-Path -LiteralPath $chromeRoot) {
  foreach ($profile in @(Get-ChildItem -LiteralPath $chromeRoot -Directory | Where-Object { $_.Name -eq 'Default' -or $_.Name -match '^Profile [0-9]+$' })) {
    $securePreferences = Join-Path $profile.FullName 'Secure Preferences'
    if (!(Test-Path -LiteralPath $securePreferences)) { continue }
    $preferences = Get-Content -LiteralPath $securePreferences -Raw | ConvertFrom-Json
    $settings = Prop (Prop $preferences 'extensions') 'settings'
    if (!$settings) { continue }
    foreach ($extension in $settings.PSObject.Properties) {
      $entry = $extension.Value
      $registered = [string](Prop $entry 'path')
      if (!$registered -or ![IO.Path]::IsPathRooted($registered)) { continue }
      $registered = [IO.Path]::GetFullPath($registered).TrimEnd('\')
      $name = Split-Path -Leaf $registered
      $provider = @($providers | Where-Object { $_.name -eq $name }) | Select-Object -First 1
      if (!$provider) { continue }
      if (!(Same-Path $registered $provider.mirror) -and !$registered.StartsWith($root + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { continue }
      $reasons = @(Prop $entry 'disable_reasons' | Where-Object { $null -ne $_ })
      $enabled = ($reasons.Count -eq 0 -and (Prop $entry 'state') -ne 0)
      $stampFile = Join-Path $registered 'build-stamp.txt'
      $stamp = if (Test-Path -LiteralPath $stampFile) { (Get-Content -LiteralPath $stampFile -Raw).Trim() } else { '(missing)' }
      $profiles += [pscustomobject]@{ profile=$profile.Name; id=$extension.Name; provider=$name; enabled=$enabled; stamp=$stamp;
        version=[string](Prop (Prop $entry 'service_worker_registration_info') 'version'); selectedBytesMatch=($stamp -eq $provider.stamp -and (Tree-Matches $provider.expected $registered)) }
    }
  }
}
$status='UNKNOWN'
$enabledProfiles=@($profiles | Where-Object enabled)
$duplicates=@($enabledProfiles | Group-Object profile,provider | Where-Object Count -gt 1)
if ($runningPaths.Count -gt 1 -or $duplicates.Count -gt 0) { $status='MULTIPLE_VERSIONS' }
elseif ($runningPaths.Count -eq 1 -and !$runningSelected) { $status='MISMATCH_ACTIVE' }
elseif ($runningSelected) {
  $status='MATCH'
  foreach ($provider in $providers) {
    $registered=@($enabledProfiles | Where-Object provider -eq $provider.name)
    if ($registered.Count -eq 0) { if($status -eq 'MATCH'){ $status='UNKNOWN' }; continue }
    if (!$provider.mirrorBytesMatch -or @($registered | Where-Object { !$_.selectedBytesMatch }).Count -gt 0) { $status='MISMATCH_ACTIVE' }
  }
}
$result=[ordered]@{status=$status;selectedStamp=$providers[0].stamp;runningStamps=$runningStamps;runningSelected=$runningSelected;
  chromeProfiles=$profiles;mirrorStamp=if(Test-Path -LiteralPath (Join-Path $providers[0].mirror 'build-stamp.txt')){(Get-Content -LiteralPath (Join-Path $providers[0].mirror 'build-stamp.txt') -Raw).Trim()}else{'(missing)'};
  providers=@($providers | Select-Object name,stamp,mirrorBytesMatch);loadedState='NOT_PROVED_BY_DISK_OR_PREFERENCES'}
$result | ConvertTo-Json -Depth 5
if ($RequireMatch -and $status -ne 'MATCH') { throw 'Running selected COS and enabled companion files do not match' }
