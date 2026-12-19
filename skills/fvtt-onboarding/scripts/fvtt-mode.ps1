#requires -Version 7
<#
  记录本次会话声明的身份：DM（默认）或 PL（玩家）。
  用法: pwsh -File fvtt-mode.ps1 -Mode dm|pl [-ConfigPath <工作区>\.fvtt-assistant.json]
    dm -> 配置写 "mode":"gm"；pl -> "mode":"pl"；其它字段保持不变。
  说明: 每次会话启动时由 agent 先问用户身份（默认 DM），得到回答后调用本脚本记录。
        mode 只是身份/默认流程标记——真正的可写范围由 Foundry 账号权限决定，不是安全沙箱。
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('dm', 'pl')][string]$Mode,
  [string]$ConfigPath = ''
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8

function Resolve-CfgPath([string]$given) {
  if ($given) {
    if (Test-Path -LiteralPath $given) { return (Resolve-Path -LiteralPath $given).Path }
    throw "配置文件不存在: $given"
  }
  if ($env:FVTT_ASSISTANT_CONFIG -and (Test-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG)) { return (Resolve-Path -LiteralPath $env:FVTT_ASSISTANT_CONFIG).Path }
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

$cfgPath = Resolve-CfgPath $ConfigPath
if (-not $cfgPath) { throw '未找到 .fvtt-assistant.json：先运行 onboard.ps1 完成接入并写入配置，再设身份。' }
$cfg = $null
try { $cfg = Get-Content -Raw -LiteralPath $cfgPath | ConvertFrom-Json -AsHashtable }
catch { throw "配置文件不是合法 JSON: $cfgPath ($($_.Exception.Message))" }
if ($cfg -isnot [System.Collections.IDictionary]) { throw "配置文件顶层必须是 JSON 对象: $cfgPath" }
$wanted = if ($Mode -eq 'pl') { 'pl' } else { 'gm' }
$cfg['mode'] = $wanted
Set-Content -LiteralPath $cfgPath -Value ($cfg | ConvertTo-Json -Depth 30) -Encoding utf8
$label = if ($wanted -eq 'pl') { 'PL（玩家）' } else { 'DM（默认）' }
Write-Output ("FVTT IDENTITY {0} mode={1} config={2}" -f $label, $wanted, $cfgPath)
exit 0
