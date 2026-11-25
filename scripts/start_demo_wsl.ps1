$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'lib\wsl-path.ps1')

$root = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$runtimeDir = Join-Path $root '.devtunnels'
$runtimeFile = Join-Path $runtimeDir 'wsl-demo-processes.json'
$windowsRuntimeFile = Join-Path $runtimeDir 'demo-processes.json'
$helperWindows = Join-Path $PSScriptRoot 'wsl\run_backend_and_collector.sh'
$wsl = (Get-Command wsl.exe -ErrorAction Stop).Source
$repoLinux = ConvertTo-WslPath $root
$helperLinux = ConvertTo-WslPath $helperWindows
if ([string]::IsNullOrWhiteSpace($repoLinux) -or -not $repoLinux.StartsWith('/mnt/')) {
    throw 'Repository path conversion failed; expected a non-empty WSL path under /mnt/.'
}
if ([string]::IsNullOrWhiteSpace($helperLinux) -or -not $helperLinux.StartsWith('/mnt/')) {
    throw 'WSL helper path conversion failed; expected a non-empty WSL path under /mnt/.'
}

if (Test-Path $runtimeFile) {
    throw 'A WSL demo process record already exists. Run scripts\stop_demo_wsl.ps1 first.'
}

try {
    $rootCheck = Invoke-WslCommand -WslExecutable $wsl -Distro 'Ubuntu' -AsRoot `
        -BashCommand 'exec id -u' -FailureMessage 'Ubuntu WSL root access failed'
}
catch {
    throw 'Ubuntu WSL root access failed. No services were started.'
}
$rootUser = ($rootCheck.Output -join "`n").Trim()
if ($rootUser -ne '0') {
    throw 'Ubuntu WSL root check returned an unexpected result. No services were started.'
}

$preflightResult = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
    -HelperPath $helperLinux -Arguments @('preflight', $repoLinux) `
    -AllowedExitCodes @(0, 20) -FailureMessage 'WSL preflight failed'
$preflight = $preflightResult.Output
$preflightExit = $preflightResult.ExitCode
if ($preflightExit -eq 20) {
    $missingLine = $preflight | Where-Object { $_ -like 'MISSING_APT_PACKAGES=*' } | Select-Object -Last 1
    if (-not $missingLine) {
        throw 'WSL preflight found missing packages but did not provide a package list.'
    }
    $packages = @($missingLine.Substring('MISSING_APT_PACKAGES='.Length).Split(' ', [StringSplitOptions]::RemoveEmptyEntries))
    Write-Output "WSL packages required: $($packages -join ', ')"
    $confirmation = Read-Host 'Install exactly these packages in Ubuntu WSL now? Type YES to continue'
    if ($confirmation -cne 'YES') {
        throw 'WSL package installation was not approved. No package was installed.'
    }
    [void](Invoke-WslCommand -WslExecutable $wsl -Distro 'Ubuntu' -AsRoot `
        -BashCommand 'exec apt-get update >/dev/null 2>&1' `
        -FailureMessage 'Ubuntu apt metadata update failed; output was suppressed to protect configured credentials')
    $packageArguments = ($packages | ForEach-Object { ConvertTo-BashLiteral $_ }) -join ' '
    [void](Invoke-WslCommand -WslExecutable $wsl -Distro 'Ubuntu' -AsRoot `
        -BashCommand "exec apt-get install -y -- $packageArguments >/dev/null 2>&1" `
        -FailureMessage 'Ubuntu package installation failed; output was suppressed to protect configured credentials')
    $preflightResult = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
        -HelperPath $helperLinux -Arguments @('preflight', $repoLinux) `
        -FailureMessage 'WSL preflight failed after package installation'
    $preflight = $preflightResult.Output
    $preflightExit = $preflightResult.ExitCode
}
if ($preflightExit -ne 0) {
    throw "WSL preflight failed. $($preflight -join ' ')"
}

$viteCli = Join-Path $frontend 'node_modules\vite\bin\vite.js'
if (-not (Test-Path $viteCli)) {
    throw 'Frontend dependencies are missing; run npm install in frontend first.'
}
$npm = (Get-Command npm.cmd -ErrorAction Stop).Source

function Get-ListeningPids {
    param([int]$Port)
    $lines = @(netstat -ano -p tcp | Select-String -Pattern (":$Port\s+.*LISTENING\s+(\d+)\s*$"))
    $pids = foreach ($line in $lines) {
        [int]$line.Matches[0].Groups[1].Value
    }
    return @($pids | Sort-Object -Unique)
}

$occupiedFrontendPorts = @()
foreach ($port in @(5173, 5174)) {
    if (@(Get-ListeningPids -Port $port).Count -gt 0) {
        $occupiedFrontendPorts += $port
    }
}
if ($occupiedFrontendPorts.Count -gt 0) {
    throw "Vite port(s) $($occupiedFrontendPorts -join ', ') are occupied. Run stop_demo.ps1 for the Windows demo before starting the WSL demo."
}

if (Test-Path $windowsRuntimeFile) {
    throw 'The Windows demo process record exists. Run .\stop_demo.ps1 first; this script will not stop Windows demo processes.'
}

$backendOwners = @(Get-ListeningPids -Port 8000)
if ($backendOwners.Count -gt 0) {
    Write-Warning 'Port 8000 remains occupied by a process not verified as the backend recorded by start_demo.ps1. It will not be stopped.'
    throw 'Cannot start the WSL backend while port 8000 is occupied.'
}

New-Item -ItemType Directory -Path $runtimeDir -Force | Out-Null
$started = [System.Collections.Generic.List[object]]::new()
$record = [ordered]@{
    Distro = 'Ubuntu'
    WslHome = ''
    WslBackendPid = 0
    WslCollectorPid = 0
    Processes = @()
}
$record | ConvertTo-Json -Depth 4 | Set-Content -Path $runtimeFile -Encoding utf8

function Add-StartedProcessRecord {
    param([string]$Name, [int]$Id)
    $process = Get-Process -Id $Id -ErrorAction Stop
    $started.Add([pscustomobject]@{
        Name = $Name
        Id = $Id
        StartedAtTicks = $process.StartTime.ToUniversalTime().Ticks
    })
    $record.Processes = @($started)
    $record | ConvertTo-Json -Depth 4 | Set-Content -Path $runtimeFile -Encoding utf8
}

function Start-ViteFrontend {
    param([string]$Name, [string]$NpmScript, [int]$Port)

    $stdout = Join-Path $runtimeDir "wsl-$Name.out.log"
    $stderr = Join-Path $runtimeDir "wsl-$Name.err.log"
    $arguments = @('/d', '/s', '/c', "`"`"$npm`" run $NpmScript`"")
    $shell = Start-Process -FilePath $env:ComSpec -ArgumentList $arguments -WorkingDirectory $frontend -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    Start-Sleep -Milliseconds 400
    if ($shell.HasExited) {
        throw "npm run $NpmScript exited during startup. Check its local log in .devtunnels."
    }
    Add-StartedProcessRecord -Name "$Name-npm" -Id $shell.Id

    $deadline = (Get-Date).AddSeconds(30)
    $listenerPids = @()
    while ((Get-Date) -lt $deadline) {
        $listenerPids = @(Get-ListeningPids -Port $Port)
        if ($listenerPids.Count -gt 0) {
            break
        }
        if ($shell.HasExited) {
            throw "npm run $NpmScript exited before port $Port opened."
        }
        Start-Sleep -Milliseconds 500
    }
    if ($listenerPids.Count -ne 1) {
        throw "Expected one listener for $NpmScript on port $Port; found $($listenerPids.Count)."
    }
    Add-StartedProcessRecord -Name "$Name-vite" -Id $listenerPids[0]
}

try {
    $homeResult = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
        -HelperPath $helperLinux -Arguments @('home') `
        -FailureMessage 'Could not read the normal WSL user home'
    $record.WslHome = ($homeResult.Output -join "`n").Trim()
    if ([string]::IsNullOrWhiteSpace($record.WslHome) -or -not $record.WslHome.StartsWith('/')) {
        throw 'WSL returned an empty or invalid home path.'
    }

    $backendResult = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
        -HelperPath $helperLinux -Arguments @('start-backend', $repoLinux) `
        -FailureMessage 'WSL backend startup failed'
    $backendPidLine = $backendResult.Output | Where-Object { $_ -like 'BACKEND_PID=*' } | Select-Object -Last 1
    if (-not $backendPidLine) {
        throw 'WSL backend did not return its process ID.'
    }
    $record.WslBackendPid = [int]$backendPidLine.Substring('BACKEND_PID='.Length)
    $record | ConvertTo-Json -Depth 4 | Set-Content -Path $runtimeFile -Encoding utf8

    $collectorResult = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' -AsRoot `
        -HelperPath $helperLinux -Arguments @('start-collector', $repoLinux, $record.WslHome) `
        -FailureMessage 'WSL eBPF collector startup failed'
    $collectorPidLine = $collectorResult.Output | Where-Object { $_ -like 'COLLECTOR_PID=*' } | Select-Object -Last 1
    if (-not $collectorPidLine) {
        throw 'The WSL collector did not return its process ID.'
    }
    $record.WslCollectorPid = [int]$collectorPidLine.Substring('COLLECTOR_PID='.Length)
    $record | ConvertTo-Json -Depth 4 | Set-Content -Path $runtimeFile -Encoding utf8

    Start-ViteFrontend -Name 'admin' -NpmScript 'dev:admin' -Port 5173
    Start-ViteFrontend -Name 'member' -NpmScript 'dev:member' -Port 5174

    $deadline = (Get-Date).AddSeconds(60)
    $healthReady = $false
    while ((Get-Date) -lt $deadline) {
        try {
            $health = Invoke-RestMethod -Uri 'http://127.0.0.1:8000/health' -TimeoutSec 2
            if ($health.status -eq 'ok') {
                $healthReady = $true
                break
            }
        }
        catch {
            Start-Sleep -Seconds 2
        }
    }
    if (-not $healthReady) {
        throw 'The WSL backend did not become reachable through Windows localhost forwarding.'
    }
    $statusResult = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
        -HelperPath $helperLinux -Arguments @('status', $record.WslHome) `
        -FailureMessage 'Could not verify WSL demo processes'
    $wslStatus = $statusResult.Output -join ' '
    if ($wslStatus -notmatch 'backend_RUNNING' -or $wslStatus -notmatch 'collector_RUNNING' -or $wslStatus -match 'UNTRACKED_') {
        throw 'The WSL backend or eBPF collector exited during startup. Check the ignored WSL demo logs.'
    }

    Write-Output 'http://localhost:5173'
    Write-Output 'http://localhost:5174'
    Write-Output 'http://localhost:8000/health'
    Write-Output (Join-Path $backend 'demo_credentials.local.txt')
}
catch {
    foreach ($entry in $started) {
        $process = Get-Process -Id $entry.Id -ErrorAction SilentlyContinue
        if ($process -and $process.StartTime.ToUniversalTime().Ticks -eq [long]$entry.StartedAtTicks) {
            Stop-Process -Id $entry.Id -Force
        }
    }
    $cleanupClean = $false
    try {
        [void](Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' -AsRoot `
            -HelperPath $helperLinux -Arguments @('stop-collector', $record.WslHome) `
            -FailureMessage 'Could not stop WSL collector during startup cleanup')
        [void](Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
            -HelperPath $helperLinux -Arguments @('stop-backend', $record.WslHome) `
            -FailureMessage 'Could not stop WSL backend during startup cleanup')
        $cleanupStatus = Invoke-WslHelper -WslExecutable $wsl -Distro 'Ubuntu' `
            -HelperPath $helperLinux -Arguments @('status', $record.WslHome) `
            -FailureMessage 'Could not verify WSL startup cleanup'
        $cleanupClean = ($cleanupStatus.Output -join ' ') -notmatch 'RUNNING|PRESENT'
    }
    catch {
        Write-Warning 'WSL cleanup did not complete. The runtime record is retained so the stop script can retry.'
    }
    if ($cleanupClean -and (Test-Path $runtimeFile)) {
        Remove-Item -Path $runtimeFile
    }
    elseif (Test-Path $runtimeFile) {
        Write-Warning 'Cleanup was incomplete. The WSL process record was retained so the stop script can safely retry.'
    }
    throw
}
