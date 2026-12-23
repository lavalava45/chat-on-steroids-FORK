$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$root=Join-Path ([IO.Path]::GetTempPath()) ('cos-companion-fixture-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
try {
  $package=Join-Path $root 'releases/testing/fixture'
  $profile=Join-Path $root 'profile'
  $browser=Join-Path $root 'chrome/Profile 1'
  New-Item -ItemType Directory -Path $browser,$profile -Force|Out-Null
  foreach($name in @('extension','extension-gemini')) {
    $expected=Join-Path $package "resources/$name"
    $mirror=Join-Path $profile $name
    New-Item -ItemType Directory -Path $expected,$mirror -Force|Out-Null
    $stamp=if($name -eq 'extension'){'111111111111'}else{'222222222222'}
    Set-Content (Join-Path $expected 'build-stamp.txt') $stamp
    Set-Content (Join-Path $expected 'content.js') "fixture-$name"
    Copy-Item (Join-Path $expected '*') $mirror
    Set-Content (Join-Path $mirror '.chat-on-steroids-source') 'materializer marker'
  }
  Set-Content (Join-Path $root 'releases/selected.json') (@{directory='releases/testing/fixture'}|ConvertTo-Json)
  $exe=Join-Path $package 'Chat On Steroids.exe'
  Set-Content $exe 'not a real executable'
  ConvertTo-Json -InputObject @($exe)|Set-Content (Join-Path $root 'running.json')
  $prefs=@{extensions=@{settings=@{
    stock=@{path=(Join-Path $profile 'extension')}; gemini=@{path=(Join-Path $profile 'extension-gemini')}; unrelated=@{state=1};
    disabled=@{path=(Join-Path $root 'old/extension');disable_reasons=@(1)}
  }}}
  $prefFile=Join-Path $browser 'Secure Preferences'
  function Write-Prefs { $prefs|ConvertTo-Json -Depth 8|Set-Content $prefFile }
  function Check([string]$expected){
    Write-Prefs
    $r=& (Join-Path $PSScriptRoot 'verify-local-companion.ps1') -FixtureRoot $root | ConvertFrom-Json
    if($r.status -ne $expected){throw "Expected $expected, got $($r.status)"}
    if($r.loadedState -ne 'NOT_PROVED_BY_DISK_OR_PREFERENCES'){throw 'False live-load proof'}
  }
  Check 'MATCH'
  Remove-Item -LiteralPath (Join-Path $profile 'extension-gemini/content.js')
  Check 'MISMATCH_ACTIVE'
  Copy-Item (Join-Path $package 'resources/extension-gemini/content.js') (Join-Path $profile 'extension-gemini')
  $prefs.extensions.settings.gemini.disable_reasons=@(1)
  Check 'UNKNOWN'
  $prefs.extensions.settings.gemini.Remove('disable_reasons')
  $prefs.extensions.settings.duplicate=@{path=(Join-Path $profile 'extension-gemini')}
  Check 'MULTIPLE_VERSIONS'
  $prefs.extensions.settings.Remove('duplicate')
  Check 'MATCH'
  Set-Content (Join-Path $root 'running.json') (@('C:\non-selected\Chat On Steroids.exe')|ConvertTo-Json -AsArray)
  Check 'MISMATCH_ACTIVE'
  'COMPANION VERIFIER FIXTURES PASS'
} finally {
  if($root.StartsWith([IO.Path]::GetTempPath(),[StringComparison]::OrdinalIgnoreCase) -and (Split-Path -Leaf $root) -like 'cos-companion-fixture-*') { Remove-Item -LiteralPath $root -Recurse -Force }
}
