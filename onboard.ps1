#requires -Version 7
<#
  FVTT Assistant 包根入口：新用户一键引导（转发至统一 Node CLI: cli\bin\fvtt.ts onboard）。
  示例:
    pwsh -File onboard.ps1
    pwsh -File onboard.ps1 -TargetUrl "https://host/game" -Workspace D:\my-world -NoWait
#>
param(
  [string]$TargetUrl = '',
  [int]$CdpPort = 0,
  [string]$Workspace = '',
  [string]$SkillsDir = '',
  [string]$ChromePath = '',
  [ValidateSet('', 'gm', 'dm', 'pl')][string]$Mode = '',
  [switch]$NoLaunch,
  [switch]$NoWait,
  [switch]$SkipInstall,
  [switch]$Force
)
$cliArgs = @('onboard')
if ($TargetUrl) { $cliArgs += @('--target-url', $TargetUrl) }
if ($CdpPort -gt 0) { $cliArgs += @('--port', [string]$CdpPort) }
if ($Workspace) { $cliArgs += @('--workspace', $Workspace) }
if ($SkillsDir) { $cliArgs += @('--skills-dir', $SkillsDir) }
if ($ChromePath) { $cliArgs += @('--chrome', $ChromePath) }
if ($Mode) { $cliArgs += @('--mode', $Mode) }
if ($NoLaunch) { $cliArgs += '--no-launch' }
if ($NoWait) { $cliArgs += '--no-wait' }
if ($SkipInstall) { $cliArgs += '--skip-install' }
if ($Force) { $cliArgs += '--force' }
& node (Join-Path $PSScriptRoot 'cli\bin\fvtt.ts') @cliArgs
exit $LASTEXITCODE
