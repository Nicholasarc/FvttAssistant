#requires -Version 7
$ErrorActionPreference = 'Continue'
& node (Join-Path $PSScriptRoot 'fake-cli.js') @args
exit $LASTEXITCODE
