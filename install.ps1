#requires -Version 7
<#
  手动安装入口：把本包的 skills/fvtt-* 复制到目标 skills 目录，并在当前目录生成 .fvtt-assistant.json 模板（若不存在）。
  新用户建议先用一键引导 onboard.ps1（检查环境 + 装技能 + 写配置 + 起专用 Chrome + 体检验证）。
  用法:
    pwsh -File install.ps1 -SkillsDir D:\your-workspace\.agents\skills
  不覆盖已有 .fvtt-assistant.json；skills 目录中的同名目录会被**整体替换**（先删旧目录再复制新的一份，避免嵌套/残留文件；先备份你自己的修改）。
  ⚠ 本脚本做的是复制安装：目标目录是“安装副本”，不是源。开发/修改请在本仓库的 skills\ 里改，再运行本脚本同步到运行环境。
#>
param(
  [string]$SkillsDir = (Join-Path (Get-Location) '.agents\skills'),
  [switch]$SkipConfig
)
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'skills'
if (-not (Test-Path -LiteralPath $src)) { throw "skills dir not found: $src" }
New-Item -ItemType Directory -Force -Path $SkillsDir | Out-Null
$skills = Get-ChildItem -LiteralPath $src -Directory
$installed = 0
foreach ($s in $skills) {
  $dst = Join-Path $SkillsDir $s.Name
  if (Test-Path -LiteralPath $dst) {
    $existing = Get-Item -LiteralPath $dst -Force
    if ($existing.LinkType) { Remove-Item -LiteralPath $dst -Force }   # 链接只删链接本身，不动目标
    else { Remove-Item -LiteralPath $dst -Recurse -Force }
  }
  Copy-Item -LiteralPath $s.FullName -Destination $dst -Recurse -Force
  $installed++
  Write-Host ("installed: " + $s.Name)
}
Write-Host ("installed total: {0} skill(s) -> {1}" -f $installed, $SkillsDir)
if (-not $SkipConfig) {
  $cfg = Join-Path (Get-Location) '.fvtt-assistant.json'
  if (Test-Path -LiteralPath $cfg) { Write-Host "exists, not overwritten: $cfg" }
  else { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'config.example.json') -Destination $cfg; Write-Host ("config template written: " + $cfg + "  (edit targetUrl/cdpPort!)") }
}
Write-Host 'next: edit .fvtt-assistant.json, then run: pwsh -File <包根>\onboard.ps1   (或手动: 起专用调试 Chrome -> 登录 -> pwsh -File <skills>\fvtt-onboarding\scripts\fvtt-check.ps1 -ConfigPath <工作区>\.fvtt-assistant.json)'
