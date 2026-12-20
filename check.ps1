#requires -Version 7
<#
  FVTT Assistant 包根入口：原生 CDP 只读体检（转发至统一 Node CLI: cli\bin\fvtt.ts check）。
  示例:
    pwsh -File check.ps1
    pwsh -File check.ps1 -ConfigPath D:\ws\.fvtt-assistant.json
    pwsh -File check.ps1 -LocalOnly
#>
param(
  [string]$ConfigPath = '',
  [switch]$LocalOnly,
  [switch]$Json,
  [int]$TimeoutSec = 15
)
$cliArgs = @('check')
if ($ConfigPath) { $cliArgs += @('--config', $ConfigPath) }
if ($LocalOnly) { $cliArgs += '--local-only' }
if ($Json) { $cliArgs += '--json' }
if ($TimeoutSec -gt 0) { $cliArgs += @('--timeout', [string]($TimeoutSec * 1000)) }
& node (Join-Path $PSScriptRoot 'cli\bin\fvtt.ts') @cliArgs
exit $LASTEXITCODE
