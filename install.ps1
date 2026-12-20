<#
  安装入口：把本包的 skills/fvtt-* 同步到目标 skills 目录，并配置 CLI 与全局 PATH 垫片。
  用法:
    pwsh -File install.ps1 -SkillsDir D:\your-workspace\.agents\skills
    pwsh -File install.ps1 -SkillsDir D:\DND\5E\.agents\skills -LinkCli -CleanObsolete -SkipConfig   # 作者本机开发模式
  参数:
    -LinkCli         全局垫片直接指向本仓库 cli\bin\fvtt*.ts，不在目标工作区复制 fvtt-cli 副本
    -CleanObsolete   清理目标 SkillsDir 中已不在本包 skills/ 里的旧 fvtt-* 目录
    -SkipConfig      不生成 .fvtt-assistant.json 模板
    -SkipCli         不安装 CLI 与垫片
    -SkipGlobalShim  不写 %APPDATA%\npm\fvtt*.cmd
#>
param(
  [string]$SkillsDir = (Join-Path (Get-Location) '.agents\skills'),
  [switch]$LinkCli,
  [switch]$CleanObsolete,
  [switch]$SkipConfig,
  [switch]$SkipCli,
  [switch]$SkipGlobalShim
)
$ErrorActionPreference = 'Stop'
$src = Join-Path $PSScriptRoot 'skills'
if (-not (Test-Path -LiteralPath $src)) { throw "skills dir not found: $src" }
New-Item -ItemType Directory -Force -Path $SkillsDir | Out-Null
$skills = @(Get-ChildItem -LiteralPath $src -Directory -Filter 'fvtt-*')
$validNames = @($skills.Name)
$installed = 0
foreach ($s in $skills) {
  $dst = Join-Path $SkillsDir $s.Name
  if (Test-Path -LiteralPath $dst) {
    $existing = Get-Item -LiteralPath $dst -Force
    if ($existing.LinkType) { Remove-Item -LiteralPath $dst -Force }
    else { Remove-Item -LiteralPath $dst -Recurse -Force }
  }
  Copy-Item -LiteralPath $s.FullName -Destination $dst -Recurse -Force
  $installed++
  Write-Host ("installed: " + $s.Name)
}
if ($CleanObsolete) {
  foreach ($old in @(Get-ChildItem -LiteralPath $SkillsDir -Directory -Filter 'fvtt-*')) {
    if ($validNames -notcontains $old.Name) {
      Remove-Item -LiteralPath $old.FullName -Recurse -Force
      Write-Host ("removed obsolete: " + $old.Name)
    }
  }
}
Write-Host ("installed total: {0} skill(s) -> {1}" -f $installed, $SkillsDir)

$cliSrc = Join-Path $PSScriptRoot 'cli'
if (-not $SkipCli -and (Test-Path -LiteralPath $cliSrc)) {
  $cliRoot = $cliSrc
  if (-not $LinkCli) {
    $cliDst = [System.IO.Path]::GetFullPath((Join-Path $SkillsDir '..\fvtt-cli'))
    if (Test-Path -LiteralPath $cliDst) {
      $existingCli = Get-Item -LiteralPath $cliDst -Force
      if ($existingCli.LinkType) { Remove-Item -LiteralPath $cliDst -Force }
      else { Remove-Item -LiteralPath $cliDst -Recurse -Force }
    }
    Copy-Item -LiteralPath $cliSrc -Destination $cliDst -Recurse -Force
    $metaObj = @{ skillsDir = [System.IO.Path]::GetFullPath($SkillsDir) } | ConvertTo-Json -Compress
    Set-Content -LiteralPath (Join-Path $cliDst '.install-meta.json') -Value $metaObj -Encoding utf8
    $cliRoot = $cliDst
    Write-Host ("installed cli -> {0}" -f $cliDst)
  } else {
    Write-Host ("linked cli (dev mode) -> {0}" -f $cliSrc)
  }
  if (-not $SkipGlobalShim -and $env:APPDATA) {
    $npmBin = Join-Path $env:APPDATA 'npm'
    if (Test-Path -LiteralPath $npmBin) {
      try {
        $fvttEntry = Join-Path $cliRoot 'bin\fvtt.ts'
        $fvttDmEntry = Join-Path $cliRoot 'bin\fvtt-dm.ts'
        $fvttPlEntry = Join-Path $cliRoot 'bin\fvtt-pl.ts'
        Set-Content -LiteralPath (Join-Path $npmBin 'fvtt.cmd') -Value "@echo off`r`nnode `"$fvttEntry`" %*`r`n" -Encoding ascii
        Set-Content -LiteralPath (Join-Path $npmBin 'fvtt-dm.cmd') -Value "@echo off`r`nnode `"$fvttDmEntry`" %*`r`n" -Encoding ascii
        Set-Content -LiteralPath (Join-Path $npmBin 'fvtt-pl.cmd') -Value "@echo off`r`nnode `"$fvttPlEntry`" %*`r`n" -Encoding ascii
        Write-Host ("installed global shims -> {0}\fvtt.cmd, fvtt-dm.cmd, fvtt-pl.cmd (target: {1})" -f $npmBin, $cliRoot)
      } catch {
        Write-Host ("[WARN] 无法写入全局 PATH 垫片 ({0})；可直接用 node `"{1}\bin\fvtt.ts`" 调用。" -f $_.Exception.Message, $cliRoot)
      }
    }
  }
}

if (-not $SkipConfig) {
  $cfg = Join-Path (Get-Location) '.fvtt-assistant.json'
  if (Test-Path -LiteralPath $cfg) { Write-Host "exists, not overwritten: $cfg" }
  else { Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'config.example.json') -Destination $cfg; Write-Host ("config template written: " + $cfg + "  (edit targetUrl/cdpPort!)") }
}
Write-Host 'next: edit .fvtt-assistant.json, then run: fvtt onboard  (或 fvtt launch -> 登录 -> fvtt check)'
