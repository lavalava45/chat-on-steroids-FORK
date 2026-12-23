param([Parameter(Mandatory=$true)][string]$Package,[switch]$Promote)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'source/COS-FORK/scripts/finish-local-cos.ps1') -Package $Package -Promote:$Promote
