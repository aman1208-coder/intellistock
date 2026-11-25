function ConvertTo-WslPath([string]$p) {
    if ([string]::IsNullOrWhiteSpace($p)) {
        throw 'Cannot convert an empty Windows path to a WSL path.'
    }

    $full = [System.IO.Path]::GetFullPath($p)
    if ($full -notmatch '^[A-Za-z]:\\') {
        throw 'Expected a drive-qualified Windows path when converting to WSL.'
    }

    $drive = $full.Substring(0, 1).ToLowerInvariant()
    $converted = "/mnt/$drive" + ($full.Substring(2) -replace '\\', '/')
    if ([string]::IsNullOrWhiteSpace($converted) -or -not $converted.StartsWith('/mnt/')) {
        throw 'Windows path conversion did not produce a valid /mnt/ WSL path.'
    }

    return $converted
}

function ConvertTo-BashLiteral([string]$Value) {
    if ($null -eq $Value) {
        throw 'Cannot pass a null value as a WSL command argument.'
    }

    $singleQuote = [string][char]39
    $doubleQuote = [string][char]34
    $replacement = $singleQuote + $doubleQuote + $singleQuote + $doubleQuote + $singleQuote
    return $singleQuote + $Value.Replace($singleQuote, $replacement) + $singleQuote
}

function Invoke-WslCommand {
    param(
        [Parameter(Mandatory)][string]$WslExecutable,
        [Parameter(Mandatory)][string]$Distro,
        [Parameter(Mandatory)][string]$BashCommand,
        [string]$FailureMessage = 'WSL command failed',
        [int[]]$AllowedExitCodes = @(0),
        [switch]$AsRoot
    )

    $wslArguments = @('-d', $Distro)
    if ($AsRoot) {
        $wslArguments += @('-u', 'root')
    }
    $wslArguments += @('--', 'bash', '-lc', $BashCommand)
    $output = @(& $WslExecutable @wslArguments)
    $exitCode = $LASTEXITCODE
    if ($AllowedExitCodes -notcontains $exitCode) {
        throw "$FailureMessage (exit code $exitCode)."
    }

    return [pscustomobject]@{
        ExitCode = $exitCode
        Output = $output
    }
}

function Invoke-WslHelper {
    param(
        [Parameter(Mandatory)][string]$WslExecutable,
        [Parameter(Mandatory)][string]$Distro,
        [Parameter(Mandatory)][string]$HelperPath,
        [Parameter(Mandatory)][string[]]$Arguments,
        [string]$FailureMessage = 'WSL helper command failed',
        [int[]]$AllowedExitCodes = @(0),
        [switch]$AsRoot
    )

    $quotedArguments = @((ConvertTo-BashLiteral $HelperPath))
    foreach ($argument in $Arguments) {
        $quotedArguments += ConvertTo-BashLiteral $argument
    }
    $helperPath = $quotedArguments[0]
    $helperArguments = @($quotedArguments | Select-Object -Skip 1)
    $command = 'set -o pipefail; tr -d $''\r'' < ' + $helperPath +
        ' | bash -s -- ' + ($helperArguments -join ' ') +
        ' || { status=$?; printf ''%s\n'' ''WSL helper failed after CR removal; check its first line and Bash syntax.'' >&2; exit "$status"; }'
    return Invoke-WslCommand -WslExecutable $WslExecutable -Distro $Distro `
        -BashCommand $command -FailureMessage $FailureMessage `
        -AllowedExitCodes $AllowedExitCodes -AsRoot:$AsRoot
}
