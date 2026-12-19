#requires -Version 7
# FVTT Assistant · PL（玩家）模式公共函数（dot-source 使用）
# 只读配置 + 调 arcanedesk-cli。不启动/不登录任何浏览器；连接用户本人已登录的会话。
# 配置：项目根 .fvtt-assistant.json（targetUrl/cdpPort/profile/stateDir）。
# 说明：PL 脚本不按 mode 互相封禁，也不拒绝 GM 账号——可读/可写范围由 Foundry 账号权限决定（isOwner 等）。
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

function Find-PlConfigPath() {
  if ($env:FVTT_ASSISTANT_CONFIG -and (Test-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG)) {
    return (Resolve-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG).Path
  }
  foreach ($start in @((Get-Location).Path, $PSScriptRoot)) {
    if (-not $start) { continue }
    $dir = $start
    while ($dir) {
      $p = Join-Path $dir '.fvtt-assistant.json'
      if (Test-Path -LiteralPath $p) { return (Resolve-Path -LiteralPath $p).Path }
      $parent = Split-Path -Parent $dir
      if (-not $parent -or $parent -eq $dir) { break }
      $dir = $parent
    }
  }
  return $null
}

$script:FvttPlConfigPath = Find-PlConfigPath
$fvttPlCfg = @{}
if ($script:FvttPlConfigPath) { $fvttPlCfg = Get-Content -Raw -LiteralPath $script:FvttPlConfigPath | ConvertFrom-Json -AsHashtable }
if ($env:FVTT_TARGET_URL) { $fvttPlCfg.targetUrl = $env:FVTT_TARGET_URL }
if ($env:FVTT_CDP_PORT) { $fvttPlCfg.cdpPort = $env:FVTT_CDP_PORT }
if ($env:FVTT_PROFILE) { $fvttPlCfg.profile = $env:FVTT_PROFILE }
if (-not $fvttPlCfg.targetUrl) {
  throw 'FVTT 连接未配置：在项目根放 .fvtt-assistant.json（字段见 config.example.json），或设置 FVTT_TARGET_URL / FVTT_CDP_PORT 环境变量。'
}
$targetUri = [uri]([string]$fvttPlCfg.targetUrl)
$script:FvttPlConfig = $fvttPlCfg
$script:FvttPlWorkspace = if ($script:FvttPlConfigPath) { Split-Path -Parent $script:FvttPlConfigPath } else { (Get-Location).Path }
$stateBase = if ($fvttPlCfg.stateDir) { [string]$fvttPlCfg.stateDir } else { '.fvtt-assistant/state' }
if (-not [System.IO.Path]::IsPathRooted($stateBase)) { $stateBase = Join-Path $script:FvttPlWorkspace $stateBase }
$script:FvttPlStateDir = Join-Path $stateBase 'pl'
foreach ($sub in @('', 'recommendations', 'receipts')) {
  $d = if ($sub) { Join-Path $script:FvttPlStateDir $sub } else { $script:FvttPlStateDir }
  if (-not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Force -Path $d | Out-Null }
}
$script:FvttPlJsDir = Join-Path $PSScriptRoot 'js'
$script:FvttPlPort = if ($fvttPlCfg.cdpPort) { [string]$fvttPlCfg.cdpPort } else { '9333' }
$script:FvttPlProfile = if ($fvttPlCfg.profile) { [string]$fvttPlCfg.profile } else { 'foundry' }
$script:FvttPlCliBase = @('--port', $script:FvttPlPort, '--profile', $script:FvttPlProfile, '--target-url', [string]$fvttPlCfg.targetUrl)
$script:FvttPlCliExe = if ($env:FVTT_CLI_EXE) { [string]$env:FVTT_CLI_EXE } else { 'arcanedesk-cli' }
$env:ARCANE_FVTT_DEBUG_EVAL = '1'
$env:ARCANE_FVTT_ORIGIN = if ($fvttPlCfg.origin) { [string]$fvttPlCfg.origin } else { $targetUri.GetLeftPart([UriPartial]::Authority) }
if (-not $env:NO_COLOR) { $env:NO_COLOR = '1' }

function ConvertFrom-PlCliJson([string]$raw) {
  if (-not $raw) { throw 'PL_CLI_EMPTY 命令行无输出' }
  $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { throw ("PL_CLI_NON_JSON " + $raw.Substring(0, [Math]::Min(300, $raw.Length))) }
  return ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json -Depth 40)
}
function Get-PlCliData($parsed) {
  if ($null -eq $parsed) { return $null }
  $names = $parsed.PSObject.Properties.Name
  if ($names -contains 'ok') {
    if (-not $parsed.ok) {
      $code = if ($parsed.error) { $parsed.error.code } else { 'PL_CLI_ERROR' }
      $msg = if ($parsed.error) { $parsed.error.message } else { '' }
      throw ("PL_CLI_ERROR {0}: {1}" -f $code, $msg)
    }
    if ($names -contains 'data') { return $parsed.data }
  }
  return $parsed
}
function Invoke-PlCliRaw([string[]]$cliArgs) {
  $raw = & $script:FvttPlCliExe @script:FvttPlCliBase @cliArgs 2>&1 | Out-String
  return $raw
}
function Invoke-PlDebugEval([string]$JsFile, $ArgObj = $null, [int]$TimeoutMs = 30000) {
  $src = if (Test-Path -LiteralPath $JsFile) { $JsFile } else { Join-Path $script:FvttPlJsDir $JsFile }
  if (-not (Test-Path -LiteralPath $src)) { throw ("PL_JS_NOT_FOUND " + $JsFile) }
  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('fvtt-pl-' + [guid]::NewGuid().ToString('N') + '.js')
  Copy-Item -LiteralPath $src -Destination $tmp
  $cliArgs = @('debug-eval', '--script', "@$tmp", '--timeout', "$TimeoutMs")
  if ($null -ne $ArgObj) {
    $argJson = ConvertTo-Json -InputObject $ArgObj -Depth 30 -Compress
    $cliArgs += @('--arg', $argJson)
  }
  try { $raw = Invoke-PlCliRaw $cliArgs } finally { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue }
  $parsed = ConvertFrom-PlCliJson $raw
  if (-not $parsed.ok) {
    $code = if ($parsed.error) { $parsed.error.code } else { 'PL_EVAL_ERROR' }
    $msg = if ($parsed.error) { $parsed.error.message } else { '' }
    throw ("PL_EVAL_ERROR {0}: {1}" -f $code, $msg)
  }
  return $parsed.data
}
function Get-PlTurnContext([int]$TimeoutMs = 30000) {
  $raw = Invoke-PlCliRaw @('turn-context', '--no-gm', '--timeout', "$TimeoutMs")
  return Get-PlCliData (ConvertFrom-PlCliJson $raw)
}
function Get-PlBattleContext([int]$TimeoutMs = 30000) {
  $raw = Invoke-PlCliRaw @('battle-context', '--no-gm', '--stdout', '--timeout', "$TimeoutMs")
  return Get-PlCliData (ConvertFrom-PlCliJson $raw)
}
function Invoke-PlExecuteTurn($TurnObj, [int]$TimeoutMs = 120000) {
  $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ('fvtt-pl-turn-' + [guid]::NewGuid().ToString('N') + '.json')
  $json = ConvertTo-Json -InputObject $TurnObj -Depth 20 -Compress
  Set-Content -LiteralPath $tmp -Value $json -Encoding utf8
  try {
    $raw = Invoke-PlCliRaw @('execute-turn', '--json', "@$tmp", '--no-gm', '--yes', '--timeout', "$TimeoutMs")
  } finally { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue }
  $parsed = ConvertFrom-PlCliJson $raw
  return Get-PlCliData $parsed
}
function Get-PlIdentity {
  # 只确认页面已就绪并返回当前 Foundry 用户（含 isGM）。不因 GM 身份拒绝：权限由 Foundry 账号决定。
  $id = Invoke-PlDebugEval 'identity.js'
  if (-not $id.ready) { throw 'FOUNDRY_NOT_READY Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。' }
  return $id
}
function Format-PlTrunc([string]$s, [int]$n = 160) {
  if ($null -eq $s) { return '' }
  $one = ($s -replace '\s+', ' ').Trim()
  if ($one.Length -gt $n) { return $one.Substring(0, $n) + '…' }
  return $one
}
function Write-PlJsonFile([string]$Path, $Object) {
  $json = ConvertTo-Json -InputObject $Object -Depth 30
  Set-Content -LiteralPath $Path -Value $json -Encoding utf8
}
