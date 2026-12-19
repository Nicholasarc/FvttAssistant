#requires -Version 7
<#
  只读：battle-context → 每只参战者的 actionId 速查（紧凑）。
  用法: fvtt-battle-actions.ps1 [-Token <TAG/名字片段/tokenId片段>] [-Match <itemName 正则>] [-All]
  - 默认只列 attack / save；-All 才列全部 kind。
  - 强烈建议加 -Token / -Match 过滤，别把整张表的 70+ 条都打出来（上下文预算）。
  - 注意：这里给的是 execute-turn 用的 actionId；use-action 还需要 itemId + activityId，
    这两个字段不在这里（battle-context 的 action 没有 activityId）。需要时用
    fvtt-battle-uses.ps1 小查询。
#>
param([switch]$All, [string]$Token = '', [string]$Match = '')
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$common = $script:DeputyCommonCli

$tags = @{}
$tagsPath = Join-Path $script:DeputyTmp 'battle-tags.json'
if (Test-Path -LiteralPath $tagsPath) {
  foreach ($p in (Get-Content -Raw -LiteralPath $tagsPath | ConvertFrom-Json).PSObject.Properties) { $tags[$p.Name] = [string]$p.Value }
}
function Get-Label([string]$id) { if ($tags.ContainsKey($id)) { return $tags[$id] } return $id }

# battle-context 的输出可能很大 —— 写到临时文件再解析，不把原始 JSON 打印到对话。
$tmp = Join-Path $script:DeputyTmp 'battle-context-last.json'
$raw = & arcanedesk-cli @common battle-context --stdout 2>$null | Out-String
$i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
if ($i -lt 0 -or $j -lt $i) { Write-Output 'ERR battle-context returned non-JSON'; exit 1 }
$bc = $raw.Substring($i, $j - $i + 1) | ConvertFrom-Json
Write-Output ("BATTLE {0}" -f $bc.battleId)
if (-not $bc.combatants -or @($bc.combatants).Count -eq 0) { Write-Output 'NO_ACTIVE_COMBAT'; exit 0 }
$shown = 0
foreach ($c in @($bc.combatants)) {
  $label = Get-Label $c.tokenId
  if ($Token -and ($label -notmatch [regex]::Escape($Token)) -and ($c.name -notmatch [regex]::Escape($Token)) -and ($c.tokenId -notmatch [regex]::Escape($Token))) { continue }
  $lines = @()
  foreach ($a in @($c.actions)) {
    if (-not $All -and $a.kind -notin @('attack', 'save')) { continue }
    if ($Match -and ("$($a.itemName) $($a.name)" -notmatch $Match)) { continue }
    $lines += ("  {0} {1}/{2} [{3}] {4}" -f $a.id, $a.itemName, $a.name, $a.kind, $a.summary)
  }
  if ($lines.Count -gt 0) {
    Write-Output ("[{0}] {1} ({2})" -f $label, $c.name, $c.tokenId)
    $lines | ForEach-Object { Write-Output $_ }
    $shown += $lines.Count
  }
}
Write-Output ("({0} actions shown)" -f $shown)

