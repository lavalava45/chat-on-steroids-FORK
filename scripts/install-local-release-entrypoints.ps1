param([switch]$Check, [switch]$Install, [string]$Root)
$ErrorActionPreference = 'Stop'
if ([bool]$Check -eq [bool]$Install) { throw 'Specify exactly one of -Check or -Install' }
$rootPath = if ($Root) { [IO.Path]::GetFullPath($Root) } else { [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..')) }
$templateDir = Join-Path $PSScriptRoot 'local-release-entrypoints'
$names = @('REGISTER-COS.ps1', 'FINISH-COS-RELEASE.ps1', 'LAUNCH-COS.ps1')

function Assert-Installed {
  foreach ($name in $names) {
    $src = Join-Path $templateDir $name
    $dest = Join-Path $rootPath $name
    if (!(Test-Path -LiteralPath $dest -PathType Leaf)) { throw "Missing local release entrypoint: $name" }
    if ((Get-FileHash -LiteralPath $src).Hash -ne (Get-FileHash -LiteralPath $dest).Hash) {
      throw "Stale local release entrypoint: $name"
    }
  }
  'Local release entrypoints PASS'
}

if ($Check) { Assert-Installed; exit 0 }

# Root entrypoints are not in Git's source tree. Keep source-controlled templates
# and install a consistent set, with previous bytes saved for manual recovery.
$migration = Join-Path $rootPath 'migration'
$backupDir = Join-Path $migration ('entrypoint-backup-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backupDir -ErrorAction Stop | Out-Null
$updated = [System.Collections.Generic.List[string]]::new()
try {
  foreach ($name in $names) {
    $src = Join-Path $templateDir $name
    $dest = Join-Path $rootPath $name
    if (!(Test-Path -LiteralPath $src -PathType Leaf)) { throw "Missing entrypoint template: $name" }
    if (Test-Path -LiteralPath $dest -PathType Leaf) {
      Copy-Item -LiteralPath $dest -Destination (Join-Path $backupDir $name) -ErrorAction Stop
    }
    $temp = "$dest.entrypoint-new.$([guid]::NewGuid().ToString('N'))"
    try {
      Copy-Item -LiteralPath $src -Destination $temp -ErrorAction Stop
      if (Test-Path -LiteralPath $dest -PathType Leaf) {
        [IO.File]::Replace($temp, $dest, (Join-Path $backupDir "$name.replace-backup"))
      } else { [IO.File]::Move($temp, $dest) }
      $updated.Add($name)
    } finally { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
  }
  Assert-Installed | Out-Null
  'Local release entrypoints installed and verified'
} catch {
  $errorMessage = $_
  foreach ($name in $updated) {
    $old = Join-Path $backupDir $name
    $dest = Join-Path $rootPath $name
    if (Test-Path -LiteralPath $old -PathType Leaf) { Copy-Item -LiteralPath $old -Destination $dest -Force }
    else { Remove-Item -LiteralPath $dest -Force -ErrorAction SilentlyContinue }
  }
  throw $errorMessage
}
