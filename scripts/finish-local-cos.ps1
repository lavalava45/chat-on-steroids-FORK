param(
  [Parameter(Mandatory=$true)][string]$Package,
  [switch]$Promote,
  [string]$Root
)
$ErrorActionPreference = 'Stop'
$registration = Join-Path $PSScriptRoot 'register-local-cos.ps1'
$defaultRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$rootPath = if ($Root) { [IO.Path]::GetFullPath($Root) } else { $defaultRoot }
$liveRoot = $rootPath -ieq $defaultRoot
$previouslySelected = (Get-Content -LiteralPath (Join-Path $rootPath 'releases/selected.json') -Raw | ConvertFrom-Json).directory
if ($liveRoot) {
  # Never announce local release completion from a stale/unversioned root launcher.
  & (Join-Path $PSScriptRoot 'install-local-release-entrypoints.ps1') -Check | Out-Null
}
$arguments = @{ Root=$rootPath; Package=$Package }
if ($Promote) {
  & $registration @arguments -Promote | Out-Null
} else {
  & $registration @arguments -Stage | Out-Null
}
& $registration -Check -Root $rootPath | Out-Null
if ($Promote -and $liveRoot) {
  # A registration success is not a successful launch or live acceptance.
  # Both the normal and rollback paths must still resolve and pass their launch checks.
  $launcher = Join-Path $rootPath 'LAUNCH-COS.ps1'
  foreach ($flag in @($false, $true)) {
    $description = if ($flag) { & $launcher -Rollback -Describe } else { & $launcher -Describe }
    $status = $description | ConvertFrom-Json
    if (!$status.exeHashMatches -or !$status.asarHashMatches -or !$status.extensionHashesMatch) {
      throw 'Launcher hash verification failed; do not declare local release registration complete'
    }
  }
}
if ($liveRoot) {
  $companion = & (Join-Path $PSScriptRoot 'verify-local-companion.ps1') | ConvertFrom-Json
  if ($companion.status -ne 'MATCH') {
    Write-Warning "Live companion not accepted: $($companion.status); no Chrome reload attempted"
  }
}
if ($Promote) {
  "LOCAL RELEASE REGISTERED FOR NEXT START: $Package (not formally live-accepted)"
} elseif ($previouslySelected -ceq $Package) {
  "LOCAL PACKAGE ALREADY SELECTED: $Package (not restaged; live acceptance separate)"
} else {
  "LOCAL CANDIDATE VERIFIED: $Package (not selected; promotion required)"
}
