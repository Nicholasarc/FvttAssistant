#requires -Version 7
<#
  起一个专用调试 Chrome（独立 user-data-dir + 本地 CDP 端口），打开 FVTT 游戏页。
  硬规则：只起自己的独立进程/窗口，不复用、不关闭用户的日常浏览器。
  登录由用户自己在这个窗口里完成；本脚本不接收、不代填、不记录任何账号密码。
  用法:
    pwsh -File fvtt-launch-chrome.ps1 -ConfigPath D:\ws\.fvtt-assistant.json
    pwsh -File fvtt-launch-chrome.ps1 -ConfigPath ... -DryRun          # 只打印计划，不启动
    pwsh -File fvtt-launch-chrome.ps1 -ConfigPath ... -ChromePath "C:\...\chrome.exe" -UserDataDir D:\ws\.fvtt-assistant\chrome-profile
#>
param(
  [string]$ConfigPath = '',
  [string]$ChromePath = '',
  [string]$UserDataDir = '',
  [string]$TargetUrl = '',
  [int]$CdpPort = 0,
  [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

function Resolve-ConfigPath([string]$given) {
  if ($given) {
    if (Test-Path -LiteralPath $given) { return (Resolve-Path -LiteralPath $given).Path }
    return $null
  }
  if ($env:FVTT_ASSISTANT_CONFIG -and (Test-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG)) {
    return (Resolve-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG).Path
  }
  $dir = (Get-Location).Path
  while ($dir) {
    $p = Join-Path $dir '.fvtt-assistant.json'
    if (Test-Path -LiteralPath $p) { return (Resolve-Path -LiteralPath $p).Path }
    $parent = Split-Path -Parent $dir
    if (-not $parent -or $parent -eq $dir) { break }
    $dir = $parent
  }
  return $null
}
function Find-ChromeExe([string]$explicit) {
  if ($explicit) {
    if (Test-Path -LiteralPath $explicit) { return (Resolve-Path -LiteralPath $explicit).Path }
    throw "Chrome 不存在: $explicit"
  }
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
function Test-TcpPort([int]$port) {
  $client = $null
  try {
    $client = [System.Net.Sockets.TcpClient]::new()
    $task = $client.ConnectAsync('127.0.0.1', $port)
    if ($task.Wait(500) -and $client.Connected) { return $true }
    return $false
  } catch { return $false } finally { if ($client) { $client.Dispose() } }
}

$cfgPath = Resolve-ConfigPath $ConfigPath
$cfg = $null
if ($cfgPath) {
  try { $cfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable } catch { throw "配置文件不是合法 JSON: $cfgPath ($($_.Exception.Message))" }
} elseif ($ConfigPath) {
  throw "配置文件不存在: $ConfigPath"
}

$mode = if ($env:FVTT_MODE) { [string]$env:FVTT_MODE } elseif ($cfg -and $cfg.mode) { [string]$cfg.mode } else { 'gm' }

if (-not $TargetUrl) { $TargetUrl = if ($cfg -and $cfg.targetUrl) { [string]$cfg.targetUrl } else { '' } }
if (-not $CdpPort -or $CdpPort -le 0) { $CdpPort = if ($cfg -and $cfg.cdpPort) { [int]$cfg.cdpPort } else { 9333 } }
if (-not $TargetUrl) { throw '没有游戏网址：在 .fvtt-assistant.json 写 targetUrl（见 config.example.json），或传 -TargetUrl。' }
$u = $null
if (-not ([uri]::TryCreate($TargetUrl, [UriKind]::Absolute, [ref]$u) -and ($u.Scheme -eq 'http' -or $u.Scheme -eq 'https'))) {
  throw "targetUrl 不是合法的 http(s) 绝对地址: $TargetUrl"
}
if ($CdpPort -lt 1 -or $CdpPort -gt 65535) { throw "cdpPort 不合法: $CdpPort" }

$chrome = Find-ChromeExe $ChromePath
if (-not $chrome) {
  throw '找不到 Chrome。用 -ChromePath 指定 chrome.exe 的完整路径，或设置环境变量 FVTT_CHROME。'
}
if (-not $UserDataDir) {
  $profName = if ($mode -eq 'pl') { 'chrome-profile-pl' } else { 'chrome-profile' }
  $UserDataDir = Join-Path $env:USERPROFILE ('.fvtt-assistant\' + $profName)
}
$UserDataDir = [System.IO.Path]::GetFullPath($UserDataDir)

$argList = @(
  "--remote-debugging-port=$CdpPort",
  '--remote-debugging-address=127.0.0.1',
  ('--user-data-dir="' + $UserDataDir + '"'),
  '--no-first-run',
  '--no-default-browser-check',
  '--new-window',
  ('"' + $TargetUrl + '"')
)

if ($DryRun) {
  Write-Output 'PLAN（-DryRun：未启动任何进程）'
  Write-Output ("  chrome      = {0}" -f $chrome)
  Write-Output ("  user-data   = {0}" -f $UserDataDir)
  Write-Output ("  cdp port    = {0} (只监听 127.0.0.1)" -f $CdpPort)
  Write-Output ("  open url    = {0}" -f $TargetUrl)
  Write-Output ("  args        = {0}" -f ($argList -join ' '))
  exit 0
}

if (Test-TcpPort $CdpPort) {
  Write-Output ("[复用] 127.0.0.1:{0} 已有进程在监听，不重复拉起 Chrome。若它不是本套组的专用调试 Chrome，请换成别的 cdpPort 或先关闭那个进程。" -f $CdpPort)
  if ($mode -eq 'pl') {
    Write-Output '      确认该窗口已用你的玩家账号登录后，运行 fvtt-check.ps1 或 fvtt-pl status（或保留版 fvtt-pl-status.ps1）。'
  } else {
    Write-Output '      确认该窗口已用 GM 账号登录后，运行 fvtt-check.ps1 体检。'
  }
  exit 0
}

if (-not (Test-Path -LiteralPath $UserDataDir)) { New-Item -ItemType Directory -Force -Path $UserDataDir | Out-Null }
Start-Process -FilePath $chrome -ArgumentList $argList | Out-Null
Write-Output ("[已启动] 专用调试 Chrome（mode={0}，profile 目录: {1}）" -f $mode, $UserDataDir)
Write-Output ("          调试端口 127.0.0.1:{0}，已打开 {1}" -f $CdpPort, $TargetUrl)
if ($mode -eq 'pl') {
  Write-Output '          请在这个新窗口里用你的玩家账号登录并直接在此游玩（密码不要发给 agent，也不用再开日常浏览器重复登录同一账号）。进入游戏画面后即可挂起 PL 监听。'
} else {
  Write-Output '          请在这个新窗口里用 GM 账号自行登录（密码不要发给 agent）。进入游戏画面后运行 fvtt-check.ps1。'
}
Write-Output '          提示：如果窗口里已经是旧会话但 tabs 连不上，请把整个专用 Chrome 窗口关掉后重跑本脚本；不要动日常浏览器。'
