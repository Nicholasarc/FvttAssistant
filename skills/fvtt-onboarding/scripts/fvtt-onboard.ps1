#requires -Version 7
<#
  FVTT 套组 · 新用户一键引导：
    检查环境 → 安装技能 → 写 .fvtt-assistant.json → 起专用调试 Chrome → 等用户自己登录 → 只读体检。
  用法:
    pwsh -File onboard.ps1                                   # 交互式
    pwsh -File onboard.ps1 -TargetUrl "https://host/game"    # 免问网址
    pwsh -File onboard.ps1 -TargetUrl "https://host/game" -Workspace D:\my-world -NoWait
    pwsh -File onboard.ps1 -NoLaunch -NoWait                 # 只装技能 + 写配置
  安全：不接收/不记录账号密码；登录由用户在弹出的专用调试 Chrome 窗口里自己完成；
        不修改用户日常浏览器，不自动安装系统级软件。
  PL（玩家）模式：-Mode pl 写入 mode=pl；该模式绝不启动任何浏览器、不新建窗口/profile，
        只连接玩家本人已登录的浏览器会话（非 GM 账号）。详见包根 PL-MODE.md。
#>
param(
  [string]$TargetUrl = '',
  [int]$CdpPort = 0,
  [string]$Workspace = '',
  [string]$SkillsDir = '',
  [string]$ChromePath = '',
  [ValidateSet('gm', 'pl')][string]$Mode = '',
  [switch]$NoLaunch,
  [switch]$NoWait,
  [switch]$SkipInstall,
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

function Say([string]$Text) { Write-Output $Text }
function Find-ChromeExe([string]$explicit) {
  if ($explicit) { if (Test-Path -LiteralPath $explicit) { return (Resolve-Path -LiteralPath $explicit).Path } else { return $null } }
  if ($env:FVTT_CHROME -and (Test-Path -LiteralPath $env:FVTT_CHROME)) { return (Resolve-Path -LiteralPath $env:FVTT_CHROME).Path }
  $cands = @()
  if ($env:ProgramFiles) { $cands += (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe') }
  if (${env:ProgramFiles(x86)}) { $cands += (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe') }
  if ($env:LOCALAPPDATA) { $cands += (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe') }
  foreach ($c in $cands) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
  $g = Get-Command chrome.exe -ErrorAction SilentlyContinue
  if ($g) { return $g.Source }
  return $null
}
function Test-HttpUrl([string]$s) {
  if (-not $s) { return $false }
  $u = $null
  return ([uri]::TryCreate($s, [UriKind]::Absolute, [ref]$u) -and ($u.Scheme -eq 'http' -or $u.Scheme -eq 'https'))
}
function Get-DirFingerprint([string]$dir) {
  $base = (Resolve-Path -LiteralPath $dir).Path.TrimEnd('\')
  $items = Get-ChildItem -LiteralPath $base -Recurse -File | ForEach-Object { $_.FullName.Substring($base.Length + 1) + '|' + (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash } | Sort-Object
  return ($items -join "`n")
}

$here = $PSScriptRoot
# $here = <skills>\fvtt-onboarding\scripts → 上两级是技能根目录（可能是包内 skills\，也可能是已安装的 <工作区>\.agents\skills）
$bundleSkills = (Resolve-Path -LiteralPath (Split-Path -Parent (Split-Path -Parent $here))).Path
if (-not (Test-Path -LiteralPath (Join-Path $bundleSkills 'fvtt-onboarding\SKILL.md'))) { throw "找不到自带技能目录: $bundleSkills" }
if (-not $Workspace) { $Workspace = (Get-Location).Path }
$Workspace = [System.IO.Path]::GetFullPath($Workspace)
if (-not (Test-Path -LiteralPath $Workspace)) { New-Item -ItemType Directory -Force -Path $Workspace | Out-Null }
$SkillsDest = if ($SkillsDir) { [System.IO.Path]::GetFullPath($SkillsDir) } else { Join-Path $Workspace '.agents\skills' }
$cfgPath = Join-Path $Workspace '.fvtt-assistant.json'

Say ''
Say '== FVTT 技能套组 · 新用户引导 =='
Say ("工作区:   {0}" -f $Workspace)
Say ("技能目录: {0}" -f $SkillsDest)
Say ("配置文件: {0}" -f $cfgPath)
Say ''

# ---------- 0. 身份（每次启动都问；默认 DM） ----------
if (-not $Mode) {
  if ([Console]::IsInputRedirected) {
    # 非交互（自动化）：沿用现有配置里的 mode，否则默认 DM
    $prevMode = 'gm'
    if (Test-Path -LiteralPath $cfgPath) {
      try { $tmpCfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable; if ($tmpCfg.mode) { $prevMode = [string]$tmpCfg.mode } } catch { }
    }
    $Mode = if ($prevMode -eq 'pl') { 'pl' } else { 'gm' }
  } else {
    $ans = (Read-Host '您的身份？ DM（直接回车，默认） / PL 玩家（输入 PL）').Trim()
    $Mode = if ($ans -match '^(?i)(p|pl|player|玩家)$') { 'pl' } else { 'gm' }
  }
}
Say ("本次身份: {0}" -f $(if ($Mode -eq 'pl') { 'PL（玩家）' } else { 'DM（默认）' }))

# ---------- 1. 环境 ----------
Say '[1/5] 检查本机环境（只读，不自动安装）'
Say ("  [ OK ] PowerShell {0}" -f $PSVersionTable.PSVersion.ToString())
$nodeVer = ''
try { $nodeVer = (& node --version 2>&1 | Out-String).Trim() } catch { $nodeVer = '' }
if ($nodeVer -match '^v(\d+)\.') {
  if ([int]$Matches[1] -eq 24) { Say "  [ OK ] Node.js $nodeVer" }
  else { Say "  [WARN] Node.js $nodeVer（上游要求 24.x，其它版本未验证）" }
} else { Say '  [WARN] 未找到 node（arcanedesk-cli 需要通过 Node.js 24.x 安装）' }

$cliOk = $false; $cliVer = ''
try {
  $cliVer = (& arcanedesk-cli --version 2>&1 | Out-String).Trim()
  if ($LASTEXITCODE -eq 0 -and $cliVer -match '^\d+\.\d+') { $cliOk = $true }
} catch { $cliVer = '' }
if ($cliOk) { Say "  [ OK ] arcanedesk-cli $cliVer" }
else {
  Say '  [FAIL] 没有可用的 arcanedesk-cli。请先安装: npm install -g @arcanedesk-cli/cli@latest（Node.js 24.x），装好后重跑本脚本。'
  Say '         本脚本不会替你安装系统级软件。'
}

$upstream = @('arcanedesk-cli', 'arcane-cli-shared', 'arcane-cli-troubleshooting')
$missUp = @($upstream | Where-Object { -not (Test-Path -LiteralPath (Join-Path $SkillsDest $_)) })
if ($missUp.Count -eq 0) { Say '  [ OK ] 上游技能（arcanedesk-cli / arcane-cli-shared / arcane-cli-troubleshooting）已装' }
else {
  Say ("  [WARN] 上游技能未装: {0}（不影响脚本运行；需要按 arcanedesk-cli/setup.md 安装：npx skills add tanis90/arcanedesk --skill arcanedesk-cli --agent <你的agent> --copy -y，再用 arcanedesk-cli skill pull --out <目录>）" -f ($missUp -join ', '))
}

$chrome = $null
if (-not $NoLaunch -and $Mode -ne 'pl') {
  $chrome = Find-ChromeExe $ChromePath
  if ($chrome) { Say "  [ OK ] Chrome: $chrome" }
  else { Say '  [WARN] 没找到 Chrome：用 -ChromePath 指定 chrome.exe，或设环境变量 FVTT_CHROME。' }
}
if ($Mode -eq 'pl') { Say '  [PL] 身份=PL：不查找/不启动浏览器；稍后直接连接用户本人已登录的浏览器会话（权限由 Foundry 账号决定）。' }
Say ''

# ---------- 2. 安装技能 ----------
if ($SkipInstall) {
  Say '[2/5] 跳过技能安装（-SkipInstall）'
} else {
  Say '[2/5] 安装技能'
  New-Item -ItemType Directory -Force -Path $SkillsDest | Out-Null
  $backupRoot = Join-Path $Workspace ('.fvtt-assistant\backup\skills-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  foreach ($s in Get-ChildItem -LiteralPath $bundleSkills -Directory -Filter 'fvtt-*') {
    $dst = Join-Path $SkillsDest $s.Name
    if ($s.FullName.TrimEnd('\') -ieq $dst.TrimEnd('\')) { Say ("  [ = ] {0}（已在该位置，跳过）" -f $s.Name); continue }
    if (Test-Path -LiteralPath $dst) {
      $same = $false
      try { $same = ((Get-DirFingerprint $s.FullName) -eq (Get-DirFingerprint $dst)) } catch { $same = $false }
      if ($same) { Say ("  [ = ] {0}（内容一致，跳过）" -f $s.Name); continue }
      New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null
      Move-Item -LiteralPath $dst -Destination (Join-Path $backupRoot $s.Name)
      Say ("  [ ~ ] {0}（旧目录已备份）" -f $s.Name)
    }
    Copy-Item -LiteralPath $s.FullName -Destination $dst -Recurse -Force
    Say ("  [ + ] {0}" -f $s.Name)
  }
  if (Test-Path -LiteralPath $backupRoot) { Say ("  备份目录: {0}" -f $backupRoot) }
}
Say ''

# ---------- 3. 配置 ----------
Say '[3/5] 写入连接配置（只有 .fvtt-assistant.json，不含账号密码）'
$existing = $null
if ((Test-Path -LiteralPath $cfgPath) -and -not $Force) {
  try { $existing = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable }
  catch { throw "现有配置不是合法 JSON: $cfgPath （修好它，或加 -Force 重写）" }
}
$out = [ordered]@{}
if ($existing) { foreach ($k in $existing.Keys) { $out[$k] = $existing[$k] } }

$urlIn = $TargetUrl
if (-not $urlIn -and $out.targetUrl -and -not $Force) {
  $urlIn = [string]$out.targetUrl
  Say ("  沿用现有 targetUrl: {0}" -f $urlIn)
}
while (-not (Test-HttpUrl $urlIn)) {
  if ($urlIn) { Say ("  地址不合法（需要 http(s) 开头的完整地址）: {0}" -f $urlIn) }
  if ([Console]::IsInputRedirected) { throw '缺少 -TargetUrl：非交互模式请传 -TargetUrl "https://<host>:<port>/game"' }
  $urlIn = (Read-Host 'FVTT 游戏网址（进入游戏后地址栏的完整 URL，形如 https://host:port/game）').Trim()
}
$out.targetUrl = $urlIn.Trim()

$port = if ($CdpPort -gt 0) { $CdpPort } elseif ($out.cdpPort) { [int]$out.cdpPort } else { 9333 }
if ($port -lt 1 -or $port -gt 65535) { throw "cdpPort 不合法: $port" }
$out.cdpPort = $port

$pageProfile = ''
if ($env:FVTT_PROFILE) { $pageProfile = [string]$env:FVTT_PROFILE }
elseif ($out.profile) { $pageProfile = [string]$out.profile }
else { $pageProfile = 'foundry' }
$out.profile = $pageProfile

if (-not $out.stateDir) { $out.stateDir = '.fvtt-assistant/state' }
if (-not $out.ledgerDir) { $out.ledgerDir = '.fvtt-assistant/battles' }
$effMode = if ($Mode) { $Mode } elseif ($out.mode) { [string]$out.mode } else { 'gm' }
if ($effMode -notin @('gm', 'pl')) { throw ("mode 只能是 gm 或 pl: {0}" -f $effMode) }
$out.mode = $effMode

Set-Content -LiteralPath $cfgPath -Value ($out | ConvertTo-Json -Depth 10) -Encoding UTF8
Say ("  [ OK ] 已写入: {0}" -f $cfgPath)
Say ("         targetUrl={0}  cdpPort={1}  profile={2}  mode={3}" -f $out.targetUrl, $out.cdpPort, $out.profile, $out.mode)
if ($out.targetUrl -notmatch '/game(/?$|\?)') { Say '  [提示] 该地址不带 /game，请确认它就是进入游戏页的地址（通常以 /game 结尾）。' }
Say ''

# ---------- 4. 启动专用调试 Chrome ----------
if ($out.mode -eq 'pl') {
  Say '[4/5] PL 身份：不启动、不新建任何浏览器窗口或 profile。'
  Say '      脚本只会连接配置的 cdpPort/targetUrl；请直接使用用户本人已登录的浏览器会话（权限由 Foundry 账号决定）。'
} elseif ($NoLaunch) {
  Say '[4/5] 跳过启动调试 Chrome（-NoLaunch）'
} elseif (-not $chrome) {
  Say '[4/5] 跳过启动调试 Chrome：没有找到 Chrome（-ChromePath / FVTT_CHROME）'
} else {
  Say '[4/5] 启动专用调试 Chrome（独立 user-data-dir + 本地调试端口，不影响你的日常浏览器）'
  try {
    & (Join-Path $here 'fvtt-launch-chrome.ps1') -ConfigPath $cfgPath -ChromePath $chrome
  } catch {
    Say ("  [WARN] 启动调试 Chrome 失败: {0}" -f $_.Exception.Message)
  }
}
Say ''

# ---------- 5. 登录 + 体检 ----------
$checkScript = Join-Path $here 'fvtt-check.ps1'
$installedCheck = Join-Path $SkillsDest 'fvtt-onboarding\scripts\fvtt-check.ps1'
$shownCheck = if (Test-Path -LiteralPath $installedCheck) { $installedCheck } else { $checkScript }
if ($out.mode -eq 'pl') {
  $plStatus = Join-Path $SkillsDest 'fvtt-pl-mode\scripts\fvtt-pl-status.ps1'
  if (-not (Test-Path -LiteralPath $plStatus)) { $plStatus = Join-Path $bundleSkills 'fvtt-pl-mode\scripts\fvtt-pl-status.ps1' }
  if ($NoWait) {
    Say '[5/5] -NoWait：不等登录、不体检'
    Say ''
    Say '下一步：请玩家本人在已登录的浏览器会话里用玩家（非 GM）账号进入游戏后，运行：'
    Say ("  pwsh -File `"{0}`" -ConfigPath `"{1}`"" -f $shownCheck, $cfgPath)
    Say ("  pwsh -File `"{0}`"" -f $plStatus)
    exit 0
  }
  Say '[5/5] PL 身份体检（不会启动浏览器、不会切换账号）'
  Say '  请确认：用户本人已在浏览器窗口登录并进入游戏（通常为玩家/非 GM 账号；不要另开窗口）。'
  if (-not [Console]::IsInputRedirected) { [void](Read-Host '  确认后按回车开始体检') }
  Say ''
  & $checkScript -ConfigPath $cfgPath
  exit $LASTEXITCODE
}
if ($NoWait) {
  Say '[5/5] -NoWait：不等登录、不体检'
  Say ''
  Say '下一步：用户在弹出的调试 Chrome 窗口里用 GM 账号自行登录（进入游戏画面）后，运行：'
  Say ("  pwsh -File `"{0}`" -ConfigPath `"{1}`"" -f $shownCheck, $cfgPath)
  exit 0
}
Say '[5/5] 等待用户登录并体检'
Say '  请在弹出的调试 Chrome 窗口里用 GM 账号自行登录（密码你自己输，不要发给 agent）。'
if ([Console]::IsInputRedirected) {
  Say '  （标准输入不是交互终端，不等待回车，直接开始体检；如果还没登录，稍后重跑 fvtt-check.ps1 即可）'
} else {
  [void](Read-Host '  进入游戏画面后按回车开始体检')
}
Say ''
& $checkScript -ConfigPath $cfgPath
exit $LASTEXITCODE
