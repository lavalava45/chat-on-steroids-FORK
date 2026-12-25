param([switch]$Background, [switch]$Describe, [switch]$Rollback)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$selectionFile = Join-Path $root $(if ($Rollback) { 'releases\rollback.json' } else { 'releases\selected.json' })
$backupMarker = Join-Path $root 'migration\profile-backup-needed-2.1.53.flag'
$log = Join-Path $root 'migration\COS-START.log'
$registrationLock = $null
try {
  # Hold the same exclusive lock as release promotion across the consistency
  # check and actual launch decision, closing the check-to-use race.
  $registrationLock = [IO.File]::Open((Join-Path $root 'releases\registration.lock'),
    [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  & (Join-Path $root 'REGISTER-COS.ps1') -Check | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Release registration consistency check failed.' }
  $selected = Get-Content -LiteralPath $selectionFile -Raw | ConvertFrom-Json
  # Retained packages, explicitly allowlisted while their paths are kept stable.
  # Do not accept arbitrary _cos-build paths or bypass the offline backup gate.
  $retainedPackages = @(
    '_cos-build-2.1.58-20261204-plugin-refresh-rearm/release/win-unpacked',
    '_cos-build-2.1.58-20261204-large-plugin-refresh/release/win-unpacked',
    '_cos-build-2.1.58-20261205-refresh-confirmation/release/win-unpacked'
  )
  $isActivePackage = $retainedPackages -ccontains $selected.directory
  if ($selected.sourceCommit -notmatch '^[a-f0-9]{40}$' -or
      (!$isActivePackage -and $selected.directory -notmatch '^releases/(testing|current|rollback)/[^/\\]+$')) {
    throw 'Invalid selected release manifest; nothing was started.'
  }
  $releaseRoot = [IO.Path]::GetFullPath((Join-Path $root 'releases')).TrimEnd('\') + '\'
  $current = [IO.Path]::GetFullPath((Join-Path $root $selected.directory))
  if (!$isActivePackage -and !$current.StartsWith($releaseRoot, [StringComparison]::OrdinalIgnoreCase)) { throw 'Selected release escapes releases directory.' }
  $exe = Join-Path $current 'Chat On Steroids.exe'
  $asar = Join-Path $current 'resources\app.asar'
  if (!(Test-Path -LiteralPath $exe -PathType Leaf) -or !(Test-Path -LiteralPath $asar -PathType Leaf)) { throw 'Selected release is incomplete.' }
  # Optional extension integrity: app.asar and EXE are unchanged for extension-only fixes.
  # Old selected.json manifests without these two hashes remain supported for rollback.
  $extensionHashesMatch = $true
  foreach ($entry in @(@('extensionContent', 'resources\extension\content.js'), @('extensionOverlay', 'resources\extension\overlay.css'))) {
    $expected = $selected.sha256.PSObject.Properties[$entry[0]]
    if ($null -ne $expected) {
      $path = Join-Path $current $entry[1]
      if ($expected.Value -notmatch '^[a-fA-F0-9]{64}$' -or
          !(Test-Path -LiteralPath $path -PathType Leaf) -or
          (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $expected.Value) {
        $extensionHashesMatch = $false
      }
    }
  }
  if ($Describe) {
    [pscustomobject]@{
      version = $selected.version; sourceCommit = $selected.sourceCommit; executable = $exe
      status = $selected.status; backupRequired = (Test-Path -LiteralPath $backupMarker)
      running = @(Get-CimInstance Win32_Process -Filter "Name='Chat On Steroids.exe'" | Select-Object -ExpandProperty ExecutablePath -Unique)
      exeHashMatches = ((Get-FileHash -LiteralPath $exe).Hash -eq $selected.sha256.exe)
      asarHashMatches = ((Get-FileHash -LiteralPath $asar).Hash -eq $selected.sha256.asar)
      extensionHashesMatch = $extensionHashesMatch
    } | ConvertTo-Json -Depth 3
    exit 0
  }
  if (@(Get-CimInstance Win32_Process -Filter "Name='Chat On Steroids.exe'").Count -gt 0) {
    if (-not $Background) { 'COS уже запущен. Для смены сборки сначала закройте его через Quit в трее.' }
    exit 0
  }
  if (Test-Path -LiteralPath $backupMarker) {
    & (Join-Path $root 'ENSURE-PROFILE-BACKUP-2.1.53.ps1')
    if (Test-Path -LiteralPath $backupMarker) { throw 'Offline user profile backup not completed. COS was not started.' }
  }
  if (-not $extensionHashesMatch) { throw 'Selected extension does not match its recorded hashes.' }
  if ((Get-FileHash -LiteralPath $exe).Hash -ne $selected.sha256.exe -or (Get-FileHash -LiteralPath $asar).Hash -ne $selected.sha256.asar) {
    throw 'Selected package does not match its recorded hashes.'
  }
  # Offline-only, idempotent upgrade of the old project-specific Godot MCP entry.
  # Above guard guarantees COS is not running, and the profile backup gate remains intact.
  $godotMigration = 'E:\Downloads\devspace-test\godot-mcp-bridge\configure-cos.js'
  if (Test-Path -LiteralPath $godotMigration) {
    & 'C:\Program Files\nodejs\node.exe' $godotMigration | Out-File -LiteralPath $log -Append -Encoding utf8
    if ($LASTEXITCODE -ne 0) {
      Add-Content -LiteralPath $log -Value "$(Get-Date -Format o) Godot MCP migration pending: exit $LASTEXITCODE" -Encoding UTF8
      if (-not $Background) { Write-Warning "Дополнительная настройка Godot не завершена. Подробности в $log; запуск COS продолжается." }
    }
  }
  if (-not $Background) {
    Write-Host "COS $($selected.version) | коммит $($selected.sourceCommit.Substring(0,9))"
    Write-Host "Пакет: $($selected.directory)"
    Write-Host "Регистрация сборки, EXE, app.asar и записанные хеши основного расширения: проверены."
    foreach ($entry in @(@('ChatGPT Companion','extension'), @('Gemini Addon','extension-gemini'))) {
      $stampFile = Join-Path $current "resources\$($entry[1])\build-stamp.txt"
      if (Test-Path -LiteralPath $stampFile -PathType Leaf) {
        $stamp = (Get-Content -LiteralPath $stampFile -Raw).Trim()
        Write-Host "$($entry[0]): пакет $stamp (подключение браузера ещё не проверено)"
      }
    }
    if ($Rollback) { Write-Host 'Режим отката на предыдущую сборку.' }
  }
  if ($Background) {
    Start-Process -FilePath $exe -WorkingDirectory $current -ArgumentList @('--background')
  } else {
    Start-Process -FilePath $exe -WorkingDirectory $current
    Write-Host "Запуск запрошен. Дождитесь окна COS; проверка соединения с браузером выполняется отдельно."
    Write-Host "Диагностический журнал: $log"
  }
} catch {
  $line = "$(Get-Date -Format o) Launch blocked: $($_.Exception.Message)"
  Add-Content -LiteralPath $log -Value $line -Encoding UTF8
  Write-Error ("Запуск остановлен: " + $_.Exception.Message)
  exit 1
} finally {
  if ($null -ne $registrationLock) { $registrationLock.Dispose() }
}
