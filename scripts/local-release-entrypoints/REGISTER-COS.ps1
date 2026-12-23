param(
  [switch]$Check,
  [switch]$Stage,
  [switch]$Promote,
  [switch]$Recover,
  [string]$Package,
  [string]$RootOverride,
  [string]$InjectFailure,
  [string]$RollbackPackage
)
$ErrorActionPreference = 'Stop'
if ($RollbackPackage) { throw 'Explicit RollbackPackage is retired: promotion preserves the previously selected build automatically' }
$script = Join-Path $PSScriptRoot 'source/COS-FORK/scripts/register-local-cos.ps1'
$arguments = @{ Check=$Check; Stage=$Stage; Promote=$Promote; Recover=$Recover; Package=$Package }
if ($RootOverride) { $arguments.Root = $RootOverride }
if ($InjectFailure) { $arguments.InjectFailure = $InjectFailure }
& $script @arguments
