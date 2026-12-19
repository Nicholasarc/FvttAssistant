#requires -Version 7
<#
  FVTT 套组包根入口：只读体检（转发给 skills\fvtt-onboarding\scripts\fvtt-check.ps1）。
  例:
    pwsh -File check.ps1                                  # 从当前目录向上找 .fvtt-assistant.json
    pwsh -File check.ps1 -ConfigPath D:\ws\.fvtt-assistant.json
    pwsh -File check.ps1 -LocalOnly                       # 只查本机环境
#>
& (Join-Path $PSScriptRoot 'skills\fvtt-onboarding\scripts\fvtt-check.ps1') @args
exit $LASTEXITCODE
