# evomedia.net Snippets — https://github.com/evomedia-net/evo.snippets
# Created by Kelly Michels · kelly@evomedia.net
# Licensed under the MIT License. See LICENSE.

<#
.SYNOPSIS
    Launcher for moderate_image.py -- refuses images that Amazon Rekognition
    flags as unsafe for a workplace app (nudity, swimwear, hate symbols...).

.DESCRIPTION
    Every argument is passed straight through. Exit 0 all allowed, 1 any
    refused, 2 error.

.EXAMPLE
    .\run.ps1 photo.jpg
    .\run.ps1 a.jpg b.png --min-confidence 60
    .\run.ps1 photo.jpg --block "Explicit,Hate Symbols"
    .\run.ps1 photo.jpg --json
    .\run.ps1 --list-categories
    .\run.ps1 -help
#>

# No param() block on purpose: it lets -help and -? reach $args as plain
# strings instead of being parsed as PowerShell parameter names.

$script = Join-Path $PSScriptRoot 'moderate_image.py'
if (-not (Test-Path $script)) {
    Write-Error "Script not found: $script"
    exit 2
}

$python = $null
foreach ($candidate in @('python', 'python3', 'py')) {
    $found = Get-Command $candidate -ErrorAction SilentlyContinue
    if ($found) { $python = $found.Source; break }
}
if (-not $python) {
    Write-Error 'Python 3.9+ was not found on PATH. Install it or add it to PATH.'
    exit 2
}

& $python $script @args
exit $LASTEXITCODE
