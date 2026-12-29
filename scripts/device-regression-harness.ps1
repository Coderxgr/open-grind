<#
.SYNOPSIS
  Reusable, privacy-safe physical Android device regression harness for Open Grind (Section 08).
  - Auto-discovers connected ADB device (no hardcoded IP addresses).
  - Never bypasses App Lock, biometric auth, FLAG_SECURE, or AddonGate.
  - Never reads private account data, messages, signed URLs, or credentials.
#>
param(
    [string]$AdbPath = "C:\Program Files\platform-tools\adb.exe",
    [int]$ColdSamples = 10,
    [int]$WarmSamples = 10,
    [string]$OutputJson = "docs\closure-2026-12-29\harness-result.json"
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $AdbPath)) {
    throw "ADB not found at $AdbPath"
}

& $AdbPath start-server | Out-Null
$devices = & $AdbPath devices | Where-Object { $_ -match "\tdevice$" }
if (-not $devices -or $devices.Count -eq 0) {
    throw "No authorized Android device connected. Connect via USB or Wireless ADB first."
}
$serial = ($devices[0] -split "\t")[0].Trim()

function Shell([string]$cmd) {
    return (& $AdbPath -s $serial shell $cmd)
}

$model = (Shell "getprop ro.product.model").Trim()
$androidVer = (Shell "getprop ro.build.version.release").Trim()
$apiLevel = (Shell "getprop ro.build.version.sdk").Trim()
$abi = (Shell "getprop ro.product.cpu.abi").Trim()
$pkgDump = (Shell "dumpsys package org.opengrind") -join "`n"
$versionName = if ($pkgDump -match "versionName=([^\s]+)") { $Matches[1] } else { "unknown" }
$versionCode = if ($pkgDump -match "versionCode=(\d+)") { [int]$Matches[1] } else { 0 }
$signer = if ($pkgDump -match "signatures:\[([a-f0-9]+)\]") { $Matches[1] } else { "unknown" }
$notifLine = (Shell "dumpsys notification --noredact | grep 'AppSettings: org.opengrind ' | head -n 1") -join ""
$downloadsExists = ((Shell "test -d /sdcard/Download/OpenGrind/Albums && echo YES || echo NO") -join "").Trim()
$downloadFiles = @(Shell "ls -1 /sdcard/Download/OpenGrind/Albums 2>/dev/null" | Where-Object { $_ -and $_ -notmatch "No such file" })

$coldTimes = @()
for ($i = 1; $i -le $ColdSamples; $i++) {
    Shell "am force-stop org.opengrind" | Out-Null
    Start-Sleep -Milliseconds 700
    $out = (Shell "am start -W -n org.opengrind/.AppActivity") -join "`n"
    if ($out -match "TotalTime:\s*(\d+)") {
        $coldTimes += [int]$Matches[1]
    }
}

$warmTimes = @()
for ($i = 1; $i -le $WarmSamples; $i++) {
    Shell "input keyevent KEYCODE_HOME" | Out-Null
    Start-Sleep -Milliseconds 600
    $out = (Shell "am start -W -n org.opengrind/.AppActivity") -join "`n"
    if ($out -match "TotalTime:\s*(\d+)" -and [int]$Matches[1] -gt 0) {
        $warmTimes += [int]$Matches[1]
    }
}

$memDump = (Shell "dumpsys meminfo org.opengrind") -join "`n"
$pssKb = if ($memDump -match "TOTAL PSS:\s*(\d+)") { [int]$Matches[1] } else { 0 }
$rssKb = if ($memDump -match "TOTAL RSS:\s*(\d+)") { [int]$Matches[1] } else { 0 }
$crashLines = @(Shell "logcat -d -b crash" | Where-Object { $_ -match "\S" }).Count
$dlErrors = @(Shell "logcat -d" | Select-String -Pattern "\[downloads\] sanitized transfer failure" | ForEach-Object { $_.Line })

$coldSorted = $coldTimes | Sort-Object
$warmSorted = $warmTimes | Sort-Object

$result = [ordered]@{
    timestamp = (Get-Date).ToString("o")
    serial = $serial
    device = [ordered]@{ model = $model; android = $androidVer; api = $apiLevel; abi = $abi }
    package = [ordered]@{ id = "org.opengrind"; versionName = $versionName; versionCode = $versionCode; signer = $signer }
    notifications = $notifLine.Trim()
    defaultAlbumsDirExists = ($downloadsExists -eq "YES")
    exportedFileCount = $downloadFiles.Count
    coldLaunchMs = [ordered]@{
        samples = $coldTimes
        min = if ($coldSorted.Count -gt 0) { $coldSorted[0] } else { 0 }
        median = if ($coldSorted.Count -gt 0) { $coldSorted[[int][math]::Floor($coldSorted.Count / 2)] } else { 0 }
        p90 = if ($coldSorted.Count -gt 0) { $coldSorted[[int][math]::Min($coldSorted.Count - 1, [math]::Floor($coldSorted.Count * 0.9))] } else { 0 }
        max = if ($coldSorted.Count -gt 0) { $coldSorted[-1] } else { 0 }
    }
    warmLaunchMs = [ordered]@{
        samples = $warmTimes
        min = if ($warmSorted.Count -gt 0) { $warmSorted[0] } else { 0 }
        median = if ($warmSorted.Count -gt 0) { $warmSorted[[int][math]::Floor($warmSorted.Count / 2)] } else { 0 }
        max = if ($warmSorted.Count -gt 0) { $warmSorted[-1] } else { 0 }
    }
    memory = [ordered]@{ totalPssKb = $pssKb; totalRssKb = $rssKb }
    crashLines = $crashLines
    sanitizedDownloadDiagnostics = $dlErrors
}

$outDir = Split-Path $OutputJson -Parent
if ($outDir -and -not (Test-Path $outDir)) { New-Item -ItemType Directory -Force -Path $outDir | Out-Null }
$result | ConvertTo-Json -Depth 6 | Set-Content -Path $OutputJson -Encoding UTF8
Write-Output "HARNESS_SAVED=$OutputJson"
$result | ConvertTo-Json -Depth 4
