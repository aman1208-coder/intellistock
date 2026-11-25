$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$runtimeDir = Join-Path $root '.devtunnels'
$runtimeFile = Join-Path $runtimeDir 'wsl-demo-processes.json'
$helperWindows = Join-Path $PSScriptRoot 'wsl\run_backend_and_collector.sh'
$wsl = (Get-Command wsl.exe -ErrorAction Stop).Source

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
$helperLinux = (& $wsl -d $record.Distro -- wslpath -a $helperWindows).Trim()
if ($LASTEXITCODE -ne 0 -or -not $helperLinux) {
    throw 'Could not resolve the WSL stop helper.'
}

$errors = [System.Collections.Generic.List[string]]::new()
$collectorStop = & $wsl -d $record.Distro -u root -- bash $helperLinux stop-collector $record.WslHome
if ($LASTEXITCODE -ne 0) {
    $errors.Add('Could not stop the recorded WSL collector.')
}
$backendStop = & $wsl -d $record.Distro -- bash $helperLinux stop-backend $record.WslHome
if ($LASTEXITCODE -ne 0) {
    $errors.Add('Could not stop the recorded WSL backend.')
}

foreach ($entry in @($record.Processes)) {
    $process = Get-Process -Id $entry.Id -ErrorAction SilentlyContinue
    if (-not $process) {
        continue
    }
    if ($process.StartTime.ToUniversalTime().Ticks -ne [long]$entry.StartedAtTicks) {
        $errors.Add("Skipped PID $($entry.Id) because it is no longer the recorded Vite process.")
        continue
    }
    Stop-Process -Id $entry.Id -Force
}

$wslStatus = & $wsl -d $record.Distro -- bash $helperLinux status $record.WslHome
if ($LASTEXITCODE -ne 0 -or ($wslStatus -join ' ') -match 'RUNNING') {
    $errors.Add('A recorded WSL backend or collector process is still running.')
}

foreach ($port in @(8000, 5173, 5174)) {
    if (@(Get-ListeningPids -Port $port).Count -gt 0) {
        $errors.Add("Port $port remains occupied.")
    }
}

if ($errors.Count -gt 0) {
    throw ($errors -join ' ')
}

Remove-Item -Path $runtimeFile
Write-Output 'Stopped the recorded WSL backend, eBPF collector, and Vite frontends.'
Write-Output 'Ports 8000, 5173, and 5174 are free.'
