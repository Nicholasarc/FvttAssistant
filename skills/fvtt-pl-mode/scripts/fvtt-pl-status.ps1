#requires -Version 7
<#
  PL 模式只读状态：我是谁、我拥有哪些卡/token、当前战斗轮到谁、我的资源。
  用法: pwsh -File fvtt-pl-status.ps1 [-Actions] [-Full] [-Json]
    -Actions  额外调用 battle-context --no-gm，列出我的 token 可被 execute-turn 执行的动作（我方可一键执行的候选）
    -Full     附加更多 id/细节
    -Json     输出机器可读 JSON
  只读，不写世界；任何账号都能跑（能看到/操作哪些 Actor 与 token 由 Foundry 权限决定）。
#>
param([switch]$Actions, [switch]$Full, [switch]$Json)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')
$id = Get-PlIdentity
$s = Invoke-PlDebugEval 'status.js'

$actionsOut = @()
if ($Actions) {
  $bc = Get-PlBattleContext
  $mine = @($s.myTokens)
  foreach ($cb in @($bc.combatants)) {
    if (-not ($mine -contains [string]$cb.tokenId)) { continue }
    foreach ($a in @($cb.actions)) {
      $contract = $a.input
      $actionsOut += [pscustomobject]@{
        tokenId = $cb.tokenId; combatant = $cb.name
        actionId = $a.id; itemName = $a.itemName; name = $a.name; kind = $a.kind; summary = $a.summary
        target = $a.target; mode = $contract.mode; execution = $contract.execution; supported = $contract.supported
        optional = @($contract.optional); required = @($contract.required)
      }
    }
  }
}

if ($Json) {
  [pscustomobject]@{ identity = $id; status = $s; myActions = $actionsOut } | ConvertTo-Json -Depth 30
  exit 0
}

Write-Output ("PL USER {0} [{1}] gm={2} world=`"{3}`" system={4} {5}" -f $id.name, $id.userId, $(if ($id.isGM) { 'yes' } else { 'no' }), $s.world.title, $s.system.id, $s.system.version)
if ($s.battle) {
  $act = $s.battle.active
  $actTxt = if ($act) { "active=`"{0}`" [{1}] mine={2}" -f $act.name, $act.tokenId, $(if ($act.isMine) { 'yes' } else { 'no' }) } else { 'active=none' }
  Write-Output ("PL BATTLE {0} R{1} i{2} started={3} {4}" -f $s.battle.id, $s.battle.round, $s.battle.index, $s.battle.started, $actTxt)
  $mineNow = if ($act -and $act.isMine -and $s.battle.started) { 'yes' } else { 'no' }
  Write-Output ("PL TURN mine={0}" -f $mineNow)
} else {
  Write-Output 'PL BATTLE none'
  Write-Output 'PL TURN mine=no (no active combat)'
}

$myToks = @($s.tokens | Where-Object { $_.mine })
Write-Output ("PL MY TOKENS n={0}" -f $myToks.Count)
foreach ($t in $myToks) {
  $tmp = if ([int]$t.hp.temp -gt 0) { "+$($t.hp.temp)" } else { '' }
  $cond = (@($t.conditions) -join ',')
  $line = "  MYTOKEN {0} [{1}] actor={2} hp={3}/{4}{5} ac={6} pos=({7},{8}) init={9}" -f $t.name, $t.tokenId, $t.actorId, $t.hp.value, $t.hp.max, $tmp, $t.ac, $t.col, $t.row, $t.initiative
  if ($t.defeated) { $line += ' DEFEATED' }
  if ($cond) { $line += " [$cond]" }
  Write-Output $line
}

Write-Output ("PL MY ACTORS n={0}" -f @($s.myActors).Count)
foreach ($a in @($s.myActors)) {
  $tmp = if ([int]$a.hp.temp -gt 0) { "+$($a.hp.temp)" } else { '' }
  $sp = @()
  if ($a.spells) { foreach ($p in $a.spells.PSObject.Properties) { $sp += ("{0}={1}/{2}" -f $p.Name, $p.Value.value, $p.Value.max) } }
  $rs = @()
  if ($a.resources) { foreach ($p in $a.resources.PSObject.Properties) { $rs += ("{0}({1})={2}/{3}" -f $p.Name, $p.Value.label, $p.Value.value, $p.Value.max) } }
  $conc = if ($a.concentration) { [string]$a.concentration } else { '-' }
  $line = "  ACTOR [{0}] {1} type={2} hp={3}/{4}{5} ac={6} lvl={7} items={8}" -f $a.actorId, $a.name, $a.type, $a.hp.value, $a.hp.max, $tmp, $a.ac, $a.level, $a.items
  if ($sp.Count) { $line += " spells=[" + ($sp -join ' ') + "]" }
  if ($rs.Count) { $line += " res=[" + ($rs -join ' ') + "]" }
  $line += " conc=$conc"
  if ($a.linkedTokenId) { $line += " token=$($a.linkedTokenId)" }
  Write-Output $line
}

if ($Full) {
  Write-Output ("PL SCENE TOKENS n={0}" -f @($s.tokens).Count)
  foreach ($t in @($s.tokens)) {
    $tmp = if ([int]$t.hp.temp -gt 0) { "+$($t.hp.temp)" } else { '' }
    $cond = (@($t.conditions) -join ',')
    $mineMark = if ($t.mine) { '*' } else { ' ' }
    $line = "  TOKEN {0} {1} [{2}] actor={3} type={4} hp={5}/{6}{7} ac={8} pos=({9},{10}) init={11} inCombat={12}" -f $mineMark, $t.name, $t.tokenId, $t.actorId, $t.actorType, $t.hp.value, $t.hp.max, $tmp, $t.ac, $t.col, $t.row, $t.initiative, $t.inCombat
    if ($t.defeated) { $line += ' DEFEATED' }
    if ($cond) { $line += " [$cond]" }
    Write-Output $line
  }
}

if ($Actions) {
  if ($actionsOut.Count -eq 0) {
    Write-Output 'PL ACTIONS none（battle-context 未返回我的 token 的可用动作；可能没有战斗或我的 token 不在战斗里）'
  } else {
    Write-Output ("PL ACTIONS n={0}" -f $actionsOut.Count)
    foreach ($a in $actionsOut) {
      $opt = (@($a.optional) -join ',')
      Write-Output ("  ACTION id={0} token={1} kind={2} name=`"{3}`" summary=`"{4}`" target={5}/{6}/{7} mode={8} exec={9} optional=[{10}]" -f $a.actionId, $a.tokenId, $a.kind, $a.name, (Format-PlTrunc ([string]$a.summary) 120), $a.target.kind, $a.target.count, $a.target.range, $a.mode, $a.execution, $opt)
    }
  }
}
exit 0
