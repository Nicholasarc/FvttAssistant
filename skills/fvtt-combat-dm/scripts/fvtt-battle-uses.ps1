#requires -Version 7
<#
  只读：列出选定 token 的 itemId + activityId（use-action / 传奇动作 / 手动附带效果 用）。
  用法: fvtt-battle-uses.ps1 -Token <TAG/名字片段> [-Match <item 名正则>] [-All]
  - 默认只列有 activation 的 activity；-All 全列。
  输出一行一个：<itemName>/<activityName>  itemId=...  activityId=...  [type; activation]
#>
param([string]$Token = '', [string]$Match = '', [switch]$All)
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

$js = @'
return Array.from(canvas.tokens.placeables).filter(t => t.actor).map(t => ({
  tokenId: t.id, name: t.name,
  items: t.actor.items.contents.map(i => ({
    name: i.name, itemId: i.id,
    acts: Array.from(i.system?.activities?.values?.() || []).map(a => ({
      id: a.id, name: a.name, type: a.type,
      act: a.activation?.type || '', v: a.activation?.value ?? null
    }))
  }))
}));
'@
$raw = & arcanedesk-cli @common debug-eval --script $js 2>&1 | Out-String
$i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
if ($i -lt 0 -or $j -lt $i) { Write-Output 'ERR debug-eval non-JSON'; exit 1 }
$pj = $raw.Substring($i, $j - $i + 1) | ConvertFrom-Json
if (-not $pj.ok) { Write-Output "ERR debug-eval: $($pj.error.message)"; exit 1 }

foreach ($t in @($pj.data)) {
  $label = Get-Label $t.tokenId
  if ($Token -and ($label -notmatch [regex]::Escape($Token)) -and ($t.name -notmatch [regex]::Escape($Token)) -and ($t.tokenId -notmatch [regex]::Escape($Token))) { continue }
  $lines = @()
  foreach ($it in @($t.items)) {
    if ($Match -and ($it.name -notmatch $Match)) { continue }
    foreach ($a in @($it.acts)) {
      if (-not $All -and -not $a.act) { continue }
      $lines += ("  {0}/{1}  itemId={2}  activityId={3}  [{4}; {5}{6}]" -f $it.name, $a.name, $it.itemId, $a.id, $a.type, $a.act, $(if ($a.v -ne $null) { ' ' + $a.v } else { '' }))
    }
  }
  if ($lines.Count -gt 0) {
    Write-Output ("[{0}] {1} token={2}" -f $label, $t.name, $t.tokenId)
    $lines | ForEach-Object { Write-Output $_ }
  }
}

