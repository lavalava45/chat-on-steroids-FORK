param([switch]$RequireMatch)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$selected = Get-Content -LiteralPath (Join-Path $root 'releases/selected.json') -Raw | ConvertFrom-Json
$selectedExt = Join-Path (Join-Path $root $selected.directory) 'resources/extension'
$selectedStamp = (Get-Content -LiteralPath (Join-Path $selectedExt 'build-stamp.txt') -Raw).Trim()

$runningPaths = @(Get-CimInstance Win32_Process -Filter "Name='Chat On Steroids.exe'" |
  Where-Object { $_.ExecutablePath } | Select-Object -ExpandProperty ExecutablePath -Unique)
$runningStamps = @()
foreach ($exe in $runningPaths) {
  $stampFile = Join-Path (Split-Path -Parent $exe) 'resources/extension/build-stamp.txt'
  if (Test-Path -LiteralPath $stampFile) {
    $runningStamps += (Get-Content -LiteralPath $stampFile -Raw).Trim()
  } else { $runningStamps += '(missing)' }
}

$profiles = @()
$chromeRoot = Join-Path $env:LOCALAPPDATA 'Google/Chrome/User Data'
if (Test-Path -LiteralPath $chromeRoot) {
  foreach ($profile in @(Get-ChildItem -LiteralPath $chromeRoot -Directory |
      Where-Object { $_.Name -eq 'Default' -or $_.Name -match '^Profile [0-9]+$' })) {
    $securePreferences = Join-Path $profile.FullName 'Secure Preferences'
    if (!(Test-Path -LiteralPath $securePreferences)) { continue }
    $preferences = Get-Content -LiteralPath $securePreferences -Raw | ConvertFrom-Json
    if (!$preferences.extensions -or !$preferences.extensions.settings) { continue }
    foreach ($extension in $preferences.extensions.settings.PSObject.Properties) {
      $entry = $extension.Value
      $path = [string]$entry.path
      if (!$path.StartsWith($root + [IO.Path]::DirectorySeparatorChar,
          [StringComparison]::OrdinalIgnoreCase)) { continue }
      $stampFile = Join-Path $path 'build-stamp.txt'
      if (!(Test-Path -LiteralPath $stampFile)) { continue }
      $stamp = (Get-Content -LiteralPath $stampFile -Raw).Trim()
      $filesAgree = $true
      foreach ($file in @(Get-ChildItem -LiteralPath $path -Recurse -File)) {
        $relative = $file.FullName.Substring($path.Length + 1)
        $expected = Join-Path $selectedExt $relative
        if (!(Test-Path -LiteralPath $expected) -or
            (Get-FileHash -LiteralPath $file.FullName).Hash -ne (Get-FileHash -LiteralPath $expected).Hash) {
          $filesAgree = $false
          break
        }
      }
      $profiles += [pscustomobject]@{
        profile = $profile.Name
        stamp = $stamp
        version = [string]$entry.service_worker_registration_info.version
        selectedBytesMatch = $filesAgree -and ($stamp -eq $selectedStamp)
      }
    }
  }
}
$mirror = Join-Path $env:APPDATA 'chat-on-steroids/extension/build-stamp.txt'
$mirrorStamp = if (Test-Path -LiteralPath $mirror) { (Get-Content -LiteralPath $mirror -Raw).Trim() } else { '(missing)' }
$runningUnique = @($runningStamps | Select-Object -Unique)
$chromeUnique = @($profiles | ForEach-Object { $_.stamp } | Select-Object -Unique)
$status = 'UNKNOWN'
if ($runningUnique.Count -gt 1 -or $chromeUnique.Count -gt 1) { $status = 'MULTIPLE_VERSIONS' }
elseif ($runningUnique.Count -eq 1 -and $chromeUnique.Count -eq 1) {
  if ($runningUnique[0] -eq $chromeUnique[0] -and $mirrorStamp -eq $runningUnique[0]) {
    $status = 'MATCH'
  } else { $status = 'MISMATCH_ACTIVE' }
}
$result = [ordered]@{
  status = $status
  selectedStamp = $selectedStamp
  runningStamps = $runningUnique
  chromeProfiles = $profiles
  mirrorStamp = $mirrorStamp
}
$result | ConvertTo-Json -Depth 5
if ($RequireMatch -and $status -ne 'MATCH') { throw 'Running COS and Chrome companion do not match' }
