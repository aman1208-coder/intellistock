$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\wsl-path.ps1')

$root = Split-Path -Parent $PSScriptRoot
$runtimeDir = Join-Path $root '.devtunnels'
$runtimeFile = Join-Path $runtimeDir 'wsl-demo-processes.json'
$helperWindows = Join-Path $PSScriptRoot 'wsl\run_backend_and_collector.sh'
$wsl = (Get-Command wsl.exe -ErrorAction Stop).Source
$helperLinux = ConvertTo-WslPath $helperWindows
if ([string]::IsNullOrWhiteSpace($helperLinux) -or -not $helperLinux.StartsWith('/mnt/')) {
    throw 'WSL helper path conversion failed; expected a non-empty WSL path under /mnt/.'
}

function Get-ListeningPids {
    param([int]$Port)
    $lines = @(netstat -ano -p tcp | Select-String -Pattern (":$Port\s+.*LISTENING\s+(\d+)\s*$"))
    $pids = foreach ($line in $lines) {
        [int]$line.Matches[0].Groups[1].Value
    }
    return @($pids | Sort-Object -Unique)
}

if (-not (Test-Path $runtimeFile)) {
    Write-Output 'No WSL demo process record found; no demo processes were stopped.'
    exit 0
}

$record = Get-Content $runtimeFile -Raw | ConvertFrom-Json
if ([string]::IsNullOrWhiteSpace([string]$record.Distro) -or
    [string]::IsNullOrWhiteSpace([string]$record.WslHome) -or
    -not ([string]$record.WslHome).StartsWith('/')) {
    throw 'The WSL runtime record has an empty or invalid distribution/home path.'
}

[void](Invoke-WslHelper -WslExecutable $wsl -Distro $record.Distro -AsRoot `
    -HelperPath $helperLinux -Arguments @('stop-collector', $record.WslHome) `
    -FailureMessage 'Could not stop the recorded WSL collector')
[void](Invoke-WslHelper -WslExecutable $wsl -Distro $record.Distro `
    -HelperPath $helperLinux -Arguments @('stop-backend', $record.WslHome) `
    -FailureMessage 'Could not stop the recorded WSL backend')

foreach ($entry in @($record.Processes)) {
    $process = Get-Process -Id $entry.Id -ErrorAction SilentlyContinue
    if (-not $process) {
        continue
    }
    if ($process.StartTime.ToUniversalTime().Ticks -ne [long]$entry.StartedAtTicks) {
        throw "Skipped PID $($entry.Id) because it is no longer the recorded Vite process."
    }
    Stop-Process -Id $entry.Id -Force
}

$statusResult = Invoke-WslHelper -WslExecutable $wsl -Distro $record.Distro `
    -HelperPath $helperLinux -Arguments @('status', $record.WslHome) `
    -FailureMessage 'Could not verify that WSL processes stopped'
if (($statusResult.Output -join ' ') -match 'RUNNING|PRESENT') {
    throw 'A WSL backend or collector process is still running.'
}

foreach ($port in @(8000, 5173, 5174)) {
    if (@(Get-ListeningPids -Port $port).Count -gt 0) {
        throw "Port $port remains occupied."
    }
}

Remove-Item -Path $runtimeFile
Write-Output 'Stopped the recorded WSL backend, eBPF collector, and Vite frontends.'
Write-Output 'Ports 8000, 5173, and 5174 are free.'
