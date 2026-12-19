#requires -Version 7
<#
  FVTT 套组包根入口：新用户一键引导（环境检查 → 装技能 → 写配置 → 起专用调试 Chrome → 等登录 → 只读体检）。
  参数原样转发给 skills\fvtt-onboarding\scripts\fvtt-onboard.ps1，例如:
    pwsh -File onboard.ps1
    pwsh -File onboard.ps1 -TargetUrl "https://host/game" -Workspace D:\my-world -NoWait
#>
& (Join-Path $PSScriptRoot 'skills\fvtt-onboarding\scripts\fvtt-onboard.ps1') @args
exit $LASTEXITCODE
