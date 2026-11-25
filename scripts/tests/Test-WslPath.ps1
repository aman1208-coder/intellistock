$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot '..\lib\wsl-path.ps1')

function Assert-WslPath {
    param([string]$InputPath, [string]$Expected)

    $actual = ConvertTo-WslPath $InputPath
    if ($actual -cne $Expected) {
        throw "ConvertTo-WslPath mismatch. Expected '$Expected', received '$actual'."
    }
    Write-Output "PASS $InputPath -> $actual"
}

Assert-WslPath `
    'C:\Users\itsmj\OneDrive\Documents\intellistock' `
    '/mnt/c/Users/itsmj/OneDrive/Documents/intellistock'
Assert-WslPath `
    'C:\Users\itsmj\Documents\Intelli Stock Demo' `
    '/mnt/c/Users/itsmj/Documents/Intelli Stock Demo'
Assert-WslPath `
    'c:\Users\itsmj\OneDrive\Documents\intellistock' `
    '/mnt/c/Users/itsmj/OneDrive/Documents/intellistock'
Assert-WslPath `
    'C:\Users\itsmj\OneDrive\Documents\intellistock\' `
    '/mnt/c/Users/itsmj/OneDrive/Documents/intellistock/'
