#requires -Version 7
<#
  只读战况快照（紧凑摘要版）。一次 debug-eval + 一次 turn-context。
  用法: pwsh -File .\fvtt-battle-state.ps1 [-TagsFile ...] [-ListActions] [-Full]
  输出（约 0.5–1 KB）：
    BATTLE <id> R<round> i<index> started=<bool> turn=<name>(<tokenId>)
    <TAG> hp=<v>/<max>[+<temp>] ac=<v> (<col>,<row>) init=<n> [cond,...]
    DIST A-B=<ft> A-C=<ft> B-C=<ft>
    ACTOR <TAG> hp=<v> conc=<yes|-> res=[spell1=3,...] cond=[...] nActions=<n>
  - 默认不打印 token id（用 TAG）、px、defeated、availableActionIds 明细 → 省上下文。
  - -Full：每行附加 name/px/defeated/id；-ListActions：附加当前行动者 availableActionIds 全量。
#>
param([string]$TagsFile = '', [switch]$ListActions, [switch]$Full)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$common = $script:DeputyCommonCli

$tags = @{}
$tagsPath = if ($TagsFile) { $TagsFile } else { Join-Path $script:DeputyTmp 'battle-tags.json' }
if (Test-Path -LiteralPath $tagsPath) {
  foreach ($p in (Get-Content -Raw -LiteralPath $tagsPath | ConvertFrom-Json).PSObject.Properties) { $tags[$p.Name] = [string]$p.Value }
}
function Get-Label([string]$id) { if ($tags.ContainsKey($id)) { return $tags[$id] } return $id }

function Convert-CliJson([string]$raw) {
  $i = $raw.IndexOf('{'); $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { throw "CLI returned non-JSON: $($raw.Substring(0, [Math]::Min(300, $raw.Length)))" }
  return ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json)
}

$js = @'
const c = game.combat;
const gs = canvas.grid.size;
const cIds = c ? new Set((c.combatants?.contents ?? []).filter(cb => cb.tokenId).map(cb => cb.tokenId)) : null;
const toks = Array.from(canvas.tokens.placeables).filter(t => t.actor && (!cIds || !cIds.size || cIds.has(t.id))).map(t => {
  const hp = t.actor.system.attributes.hp || {};
  const ac = t.actor.system.attributes.ac || {};
  const doc = t.document;
  const dx = doc.x, dy = doc.y;
  return { id: t.id, name: t.name, x: dx, y: dy, cx: dx + doc.width * gs / 2, cy: dy + doc.height * gs / 2,
    col: Math.floor(dx / gs), row: Math.floor(dy / gs),
    hp: hp.value, max: hp.max, temp: hp.temp || 0, ac: ac.value ?? null,
    conditions: Array.from(t.actor.statuses || []),
    defeated: t.document.combatant?.defeated ?? null,
    initiative: t.document.combatant?.initiative ?? null };
});
const dist = {};
for (const a of toks) { dist[a.id] = {}; for (const b of toks) { if (a.id !== b.id) dist[a.id][b.id] = canvas.grid.measurePath([{ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }]).distance; } }
return { battleId: c?.id ?? null, round: c?.round ?? null, index: c?.turn ?? null, started: !!c?.started,
  active: c?.combatant ? { tokenId: c.combatant.tokenId, name: c.combatant.name } : null, tokens: toks, dist: dist };
'@
$raw = & arcanedesk-cli @common debug-eval --script $js 2>&1 | Out-String
$parsed = Convert-CliJson $raw
if (-not $parsed.ok) { Write-Output "ERR debug-eval: $($parsed.error.message)"; exit 1 }
$d = $parsed.data
if (-not $d.battleId) { Write-Output 'NO_ACTIVE_COMBAT'; exit 0 }
$actName = if ($d.active) { $d.active.name } else { 'null' }
$actId = if ($d.active) { $d.active.tokenId } else { '' }
Write-Output ("BATTLE {0} R{1} i{2} started={3} turn={4}({5})" -f $d.battleId, $d.round, $d.index, $d.started, $actName, $actId)

$toks = @($d.tokens)
foreach ($t in $toks) {
  $cond = @($t.conditions) -join ','
  $tempPart = if ([int]$t.temp -gt 0) { "+$($t.temp)" } else { '' }
  $line = "{0} hp={1}/{2}{3} ac={4} ({5},{6}) init={7}" -f (Get-Label $t.id), $t.hp, $t.max, $tempPart, $t.ac, $t.col, $t.row, $t.initiative
  if ($cond) { $line += " [$cond]" }
  if ($t.defeated) { $line += ' DEFEATED' }
  if ($Full) { $line += " name=$($t.name) px=($($t.x)),($($t.y)) id=$($t.id)" }
  Write-Output $line
}

$pairTexts = @()
for ($aIdx = 0; $aIdx -lt $toks.Count; $aIdx++) {
  for ($bIdx = $aIdx + 1; $bIdx -lt $toks.Count; $bIdx++) {
    $ta = $toks[$aIdx]; $tb = $toks[$bIdx]
    $dv = $null
    $p1 = $d.dist.PSObject.Properties[$ta.id]
    if ($p1) { $p2 = $p1.Value.PSObject.Properties[$tb.id]; if ($p2) { $dv = $p2.Value } }
    $pairTexts += ("{0}-{1}={2}" -f (Get-Label $ta.id), (Get-Label $tb.id), $dv)
  }
}
Write-Output ("DIST " + ($pairTexts -join ' '))

$tcRaw = & arcanedesk-cli @common turn-context 2>&1 | Out-String
try {
  $tc = Convert-CliJson $tcRaw
  $st = if ($tc.PSObject.Properties.Name -contains 'ok') { $tc.data } else { $tc }
  if ($st.actor) {
    $res = @()
    if ($st.actor.resources) { foreach ($pp in $st.actor.resources.PSObject.Properties) { if ([double]$pp.Value -ne 0) { $res += ("{0}={1}" -f $pp.Name, $pp.Value) } } }
    $conc = if ($st.actor.concentration) { 'yes' } else { '-' }
    $cond2 = @($st.actor.conditions) -join ','
    Write-Output ("ACTOR {0} hp={1} conc={2} res=[{3}] cond=[{4}] nActions={5}" -f (Get-Label $st.turn.tokenId), $st.actor.hp.value, $conc, ($res -join ','), $cond2, @($st.actor.availableActionIds).Count)
    if ($ListActions) { Write-Output ("ACTIONS " + (@($st.actor.availableActionIds) -join ',')) }
  } else { Write-Output 'NO_ACTIVE_COMBAT' }
} catch { }

