#requires -Version 7
# FVTT Assistant 公共 PowerShell 函数（dot-source 使用）
# 配置：项目根 .fvtt-assistant.json（见 config.example.json）；可用环境变量覆盖：
#   FVTT_ASSISTANT_CONFIG（配置文件路径）、FVTT_TARGET_URL、FVTT_CDP_PORT、FVTT_PROFILE、FVTT_MODE
# 身份与隔离门禁：mode 缺省 = gm（DM）。当 mode=pl 时硬拒绝一切 GM/副 DM 脚本，严禁玩家模式越权调用！
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

function Find-FvttConfigPath() {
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

$script:FvttConfigPath = Find-FvttConfigPath
$fvttCfg = @{}
if ($script:FvttConfigPath) { $fvttCfg = Get-Content -Raw -LiteralPath $script:FvttConfigPath | ConvertFrom-Json -AsHashtable }
if ($env:FVTT_TARGET_URL) { $fvttCfg.targetUrl = $env:FVTT_TARGET_URL }
if ($env:FVTT_CDP_PORT) { $fvttCfg.cdpPort = $env:FVTT_CDP_PORT }
if ($env:FVTT_PROFILE) { $fvttCfg.profile = $env:FVTT_PROFILE }
$effMode = if ($env:FVTT_MODE) { [string]$env:FVTT_MODE } elseif ($fvttCfg.mode) { [string]$fvttCfg.mode } else { 'gm' }
if ($effMode -eq 'pl') {
  throw 'PL_MODE_BLOCKED 当前处于 PL（玩家）模式（mode=pl），严禁调用 GM/副 DM 脚本！请改用 fvtt-pl-mode，或先切回 DM 身份（fvtt-mode.ps1 -Mode dm）。'
}
if (-not $fvttCfg.targetUrl) {
  throw 'FVTT 连接未配置：在项目根放 .fvtt-assistant.json（字段见 config.example.json），或设置 FVTT_TARGET_URL / FVTT_CDP_PORT 环境变量。'
}
$targetUri = [uri]([string]$fvttCfg.targetUrl)
$script:FvttConfig = $fvttCfg
$script:DeputyWorkspace = if ($script:FvttConfigPath) { Split-Path -Parent $script:FvttConfigPath } else { (Get-Location).Path }

function Resolve-FvttPath([string]$p, [string]$defaultRel) {
  $v = if ($p) { $p } else { $defaultRel }
  if ([System.IO.Path]::IsPathRooted($v)) { return $v }
  return (Join-Path $script:DeputyWorkspace $v)
}
$script:DeputyTmp = Resolve-FvttPath $fvttCfg.stateDir '.fvtt-assistant/state'
if (-not (Test-Path -LiteralPath $script:DeputyTmp)) { New-Item -ItemType Directory -Force -Path $script:DeputyTmp | Out-Null }
$script:DeputyLedgerDir = Resolve-FvttPath $fvttCfg.ledgerDir '.fvtt-assistant/battles'
$script:DeputyCdpPort = if ($fvttCfg.cdpPort) { [string]$fvttCfg.cdpPort } else { '9333' }
$script:DeputyProfile = if ($fvttCfg.profile) { [string]$fvttCfg.profile } else { 'foundry' }
$script:DeputyCommonCli = @('--port', $script:DeputyCdpPort, '--profile', $script:DeputyProfile, '--target-url', [string]$fvttCfg.targetUrl)
$script:DeputyLib = Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'deputy-lib.js')
$env:ARCANE_FVTT_DEBUG_EVAL = '1'
$env:ARCANE_FVTT_ORIGIN = if ($fvttCfg.origin) { [string]$fvttCfg.origin } else { $targetUri.GetLeftPart([UriPartial]::Authority) }
if (-not $env:NO_COLOR) { $env:NO_COLOR = '1' }

function ConvertFrom-DeputyCli([string]$raw) {
  if (-not $raw) { throw 'empty CLI output' }
  $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { throw "CLI returned non-JSON: $($raw.Substring(0, [Math]::Min(300, $raw.Length)))" }
  return ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json -Depth 40)
}
function Invoke-DeputyCliText([string[]]$cliArgs) {
  $raw = & arcanedesk-cli @script:DeputyCommonCli @cliArgs 2>&1 | Out-String
  return $raw
}
function Invoke-DeputyJs([string]$jsBody, [int]$timeoutMs = 60000) {
  # jsBody 是不含公共库的 async 函数体；若设置 $DeputyWithLib 则自动前置公共库
  $full = if ($script:DeputyWithLib) { $script:DeputyLib + "`n" + $jsBody } else { $jsBody }
  $tmp = Join-Path $script:DeputyTmp ('deputy-' + [guid]::NewGuid().ToString('N') + '.js')
  Set-Content -LiteralPath $tmp -Value $full -Encoding UTF8
  try {
    $raw = Invoke-DeputyCliText @('debug-eval', '--script', "@$tmp", '--timeout', "$timeoutMs")
  } finally { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue }
  $j = ConvertFrom-DeputyCli $raw
  if (-not $j.ok) { throw ("debug-eval failed: {0}: {1} | {2}" -f $j.error.code, $j.error.message, ($j.error | ConvertTo-Json -Compress -Depth 6)) }
  return $j.data
}
function Get-DeputyTags() {
  $tags = @{}
  $p = Join-Path $script:DeputyTmp 'battle-tags.json'
  if (Test-Path -LiteralPath $p) {
    foreach ($x in (Get-Content -Raw -LiteralPath $p | ConvertFrom-Json).PSObject.Properties) { $tags[$x.Name] = [string]$x.Value }
  }
  return $tags
}
function Format-DeputyLedger($l) {
  if (-not $l) { return 'LEDGER (none)' }
  $lines = @("LEDGER $($l.battleId) R$($l.round) i$($l.turnIndex) updated=$($l.updatedAt) events=$(@($l.events).Count)")
  $entries = @()
  if ($null -ne $l.combatants) {
    if ($l.combatants -is [System.Collections.IDictionary]) { $entries = @($l.combatants.Values) }
    else { foreach ($p in $l.combatants.PSObject.Properties) { $entries += $p.Value } }
  }
  foreach ($e in $entries) {
    if ($null -eq $e) { continue }
    $s = $e.state
    $lair = if ([int]$e.max.lair -gt 0) { "$([int]$s.lairUsed)/$($e.max.lair)" } else { '-' }
    $lines += ("  {0} [{1}] act={2}/{3} bon={4}/{5} rea={6}/{7} move={8}/{9}ft leg={10}/{11} lr={12}/{13} lair={14}" -f $e.name, $e.tokenId, $s.actionUsed, $e.max.action, $s.bonusUsed, $e.max.bonus, $s.reactionUsed, $e.max.reaction, $s.movementUsedFt, $e.max.movementFt, $s.legendaryUsed, $e.max.legendary, $s.lrUsed, $e.max.legendaryResistance, $lair)
  }
  $evs = @($l.events)
  $tail = if ($evs.Count -gt 6) { $evs | Select-Object -Last 6 } else { $evs }
  foreach ($ev in @($tail)) {
    if ($null -eq $ev) { continue }
    $lines += ("  EV R{0}i{1} [{2}] {3} {4} {5} cost={6} {7}" -f $ev.round, $ev.turnIndex, $ev.kind, $ev.tokenId, $ev.label, $(if ($ev.cost) { $ev.cost } else { '' }), $(if ($ev.cost) { $ev.costAmount } else { '' }), $(if ($ev.detail) { $ev.detail } else { '' }))
  }
  return ($lines -join "`n")
}
function Save-DeputyLedgerMirror($l) {
  if (-not $l) { return }
  $dir = Join-Path $script:DeputyLedgerDir $l.battleId
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $p = Join-Path $dir 'ledger.json'
  $l | ConvertTo-Json -Depth 30 | Set-Content -LiteralPath $p -Encoding UTF8
  return $p
}
