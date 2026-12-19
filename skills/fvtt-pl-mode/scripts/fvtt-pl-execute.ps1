#requires -Version 7
<#
  PL 模式：执行某个推荐选项（「一键执行」的后半段）。
  只有玩家明确同意后才允许带 -Confirm；不带 -Confirm 时只校验并打印计划（exit 3），不写世界。
  用法:
    pwsh -File fvtt-pl-execute.ps1 -RecId r-xxxxxxxxxx -Option A            # 只预检（NEEDS_CONFIRM, exit 3）
    pwsh -File fvtt-pl-execute.ps1 -RecId r-xxxxxxxxxx -Option A -DryRun    # 同上，exit 0
    pwsh -File fvtt-pl-execute.ps1 -RecId r-xxxxxxxxxx -Option A -Confirm   # 玩家已确认 → 执行
  安全: 只走 execute-turn --no-gm 且 advance=false（绝不替玩家过回合）；只执行当前行动者（我拥有的 token）的
        execution=immediate 动作；不写世界 flag/账本；一次推荐只能执行一次；不确定的状态禁止重放。
  退出码: 0 完成/DRYRUN；3 需要确认；4 推荐已过期/被本回合变化作废/已被用过/选项不可执行；
          5 执行不确定（indeterminate/partial）→ 禁止重放，先重读状态；1 被拒绝或失败（未开始/已拒绝）。
#>
param(
  [Parameter(Mandatory = $true)][string]$RecId,
  [Parameter(Mandatory = $true)][string]$Option,
  [switch]$Confirm,
  [switch]$DryRun,
  [int]$TimeoutMs = 120000
)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'fvtt-pl-common.ps1')

if ($RecId -notmatch '^r-[A-Za-z0-9]{4,32}$') { throw 'PL_BAD_RECID 推荐 id 格式非法。' }
$recDir = Join-Path $script:FvttPlStateDir 'recommendations'
$recPath = Join-Path $recDir ($RecId + '.json')
if (-not (Test-Path -LiteralPath $recPath)) { throw ("PL_REC_NOT_FOUND {0}" -f $RecId) }
$rec = Get-Content -Raw -LiteralPath $recPath | ConvertFrom-Json -AsHashtable -Depth 40
function Save-Rec { Write-PlJsonFile $recPath $rec }
function Test-Expired { [datetime]::Parse([string]$rec.expiresAt, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::RoundtripKind) -lt (Get-Date) }

$live = Invoke-PlDebugEval 'live.js'
if ($live.ready -eq $false) { throw 'FOUNDRY_NOT_READY Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。' }
$identity = [pscustomobject]@{ userId = $live.userId; name = $live.userName; isGM = ($live.isGM -eq $true) }

if ([string]$rec.userId -ne [string]$identity.userId) { throw ("PL_REC_OTHER_USER 这份推荐属于另一个账号，拒绝执行。") }
switch ([string]$rec.status) {
  'executed' { Write-Output ("PL_EXEC CONSUMED rec={0} 已经执行过（{1}）；不会重复执行。" -f $RecId, $rec.status); exit 4 }
  'executing' { Write-Output ("PL_EXEC INDETERMINATE rec={0} 上次执行停在 executing；禁止重放，先 fvtt-pl-status.ps1 重读状态并核对。" -f $RecId); exit 5 }
  'indeterminate' { Write-Output ("PL_EXEC INDETERMINATE rec={0} 上次执行结果不确定；禁止重放，先重读状态。" -f $RecId); exit 5 }
  'stale' { Write-Output ("PL_EXEC STALE rec={0} 推荐已因回合变化作废；请重新推荐。" -f $RecId); exit 4 }
  'expired' { Write-Output ("PL_EXEC EXPIRED rec={0} 推荐已过期；请重新推荐。" -f $RecId); exit 4 }
  'failed' { Write-Output ("PL_EXEC FAILED rec={0} 上次执行被拒绝/失败（未生效）；请重新推荐。" -f $RecId); exit 4 }
  'issued' { }
  default { throw ("PL_REC_BAD_STATUS {0}" -f $rec.status) }
}
if (-not $rec.battleId -or -not $rec.tokenId) { throw 'PL_REC_INVALID' }
if (Test-Expired) { $rec.status = 'expired'; Save-Rec; Write-Output ("PL_EXEC EXPIRED rec={0} 推荐已过期；请重新推荐。" -f $RecId); exit 4 }

$opt = @($rec.options | Where-Object { [string]$_.id -ceq $Option }) | Select-Object -First 1
if (-not $opt) { throw ("PL_OPTION_NOT_FOUND 选项 '{0}' 不存在；可用: {1}" -f $Option, ((@($rec.options | ForEach-Object { $_.id })) -join ',')) }
if (-not ($opt.executable -eq $true)) {
  $man = if ($opt.manual) { [string]$opt.manual } else { '' }
  Write-Output ("PL_EXEC MANUAL option={0} 该选项标记为不可一键执行（需玩家手动操作）。{1}" -f $Option, $man)
  exit 4
}
$ops = @($opt.ops)
if ($ops.Count -lt 1) { throw 'PL_REC_INVALID 选项没有 ops。' }

$staleReason = ''
if ([string]$live.userId -ne [string]$identity.userId) { $staleReason = 'user-changed' }
elseif (-not $live.battleId) { $staleReason = 'combat-ended' }
elseif ([string]$live.battleId -ne [string]$rec.battleId) { $staleReason = 'battle-changed' }
elseif (-not ($live.activeIsMine -eq $true)) { $staleReason = 'not-my-turn' }
elseif ([int]$live.round -ne [int]$rec.round -or [int]$live.turnIndex -ne [int]$rec.turnIndex -or [string]$live.activeTokenId -ne [string]$rec.tokenId) { $staleReason = ('turn-changed active={0} R{1}i{2} expected={3} R{4}i{5}' -f $live.activeTokenId, $live.round, $live.turnIndex, $rec.tokenId, $rec.round, $rec.turnIndex) }
if ($staleReason) {
  $rec.status = 'stale'; $rec.staleReason = $staleReason; Save-Rec
  Write-Output ("PL_EXEC STALE rec={0} 推荐已作废（{1}）。请重读 fvtt-pl-status.ps1 并重新推荐。" -f $RecId, $staleReason)
  exit 4
}

$turn = Get-PlTurnContext
if ($turn.ended -or [string]$turn.turn.tokenId -ne [string]$rec.tokenId -or [int]$turn.turn.round -ne [int]$rec.round -or [int]$turn.turn.index -ne [int]$rec.turnIndex) {
  $rec.status = 'stale'; $rec.staleReason = 'turn-context changed'; Save-Rec
  Write-Output ("PL_EXEC STALE rec={0} 实时回合与推荐不一致，请重新推荐。" -f $RecId)
  exit 4
}
$avail = @($turn.actor.availableActionIds | ForEach-Object { [string]$_ })
$sceneIds = @($live.sceneTokens | ForEach-Object { [string]$_.tokenId })
$names = @{}
foreach ($t in @($live.sceneTokens)) { $names[[string]$t.tokenId] = [string]$t.name }
$bc = Get-PlBattleActionsCached -BattleId ([string]$rec.battleId) -MyTokenIds @([string]$rec.tokenId)
$myCombatant = @($bc.combatants | Where-Object { [string]$_.tokenId -eq [string]$rec.tokenId }) | Select-Object -First 1
$actionInfo = @{}
if ($myCombatant) { foreach ($a in @($myCombatant.actions)) { $actionInfo[[string]$a.id] = $a } }
if ($bc.fromCache) {
  $missAction = $false
  foreach ($op in $ops) { if (-not $actionInfo.ContainsKey([string]$op.actionId)) { $missAction = $true; break } }
  if ($missAction) {
    $bc = Get-PlBattleActionsCached -BattleId ([string]$rec.battleId) -MyTokenIds @([string]$rec.tokenId) -Refresh
    $myCombatant = @($bc.combatants | Where-Object { [string]$_.tokenId -eq [string]$rec.tokenId }) | Select-Object -First 1
    $actionInfo = @{}
    if ($myCombatant) { foreach ($a in @($myCombatant.actions)) { $actionInfo[[string]$a.id] = $a } }
  }
}
$planLines = @()
$idx = 0
foreach ($op in $ops) {
  $idx++
  $aid = [string]$op.actionId
  if ($avail -notcontains $aid) { Write-Output ("PL_EXEC STALE rec={0} op#{1} 的 actionId 已不可用: {2}（请重新推荐）" -f $RecId, $idx, $aid); $rec.status = 'stale'; $rec.staleReason = "action unavailable $aid"; Save-Rec; exit 4 }
  $ai = $actionInfo[$aid]
  if (-not $ai -or -not ($ai.input.supported -eq $true) -or [string]$ai.input.execution -ne 'immediate') { Write-Output ("PL_EXEC STALE rec={0} op#{1} 不再是可一键执行的 immediate 动作: {2}" -f $RecId, $idx, $aid); $rec.status = 'stale'; $rec.staleReason = "action not immediate $aid"; Save-Rec; exit 4 }
  foreach ($t in @($op.targetTokenIds)) { if (-not $t -or ($sceneIds -notcontains [string]$t)) { Write-Output ("PL_EXEC STALE rec={0} op#{1} 的目标 token 已不在场景: {2}" -f $RecId, $idx, $t); $rec.status = 'stale'; $rec.staleReason = "target gone $t"; Save-Rec; exit 4 } }
  $tgt = @(@($op.targetTokenIds) | ForEach-Object { $n = $names[[string]$_]; if ($n) { "$n [$_]" } else { [string]$_ } })
  $inp = if ($op.input) { ConvertTo-Json -InputObject $op.input -Depth 10 -Compress } else { '{}' }
  $planLines += ("  OP {0}: action={1} `"{2}`" targets=[{3}] input={4}" -f $idx, $aid, [string]$ai.name, ($tgt -join ', '), $inp)
}

Write-Output ("PL_EXEC PLAN rec={0} option={1} label=`"{2}`" battle={3} R{4} i{5} token={6} name=`"{7}`" ops={8}" -f $RecId, $opt.id, $opt.label, $rec.battleId, $rec.round, $rec.turnIndex, $rec.tokenId, $rec.activeName, $ops.Count)
$planLines | ForEach-Object { Write-Output $_ }
if ($live.activeHp -and $null -ne $live.activeHp.value -and [int]$live.activeHp.value -le 0) {
  Write-Output ("PL_WARN_ZERO_HP 当前角色 HP={0}，请先核对死亡豁免或倒地状态。" -f $live.activeHp.value)
}
if (@($live.openDialogs).Count -gt 0) {
  Write-Output ("PL_WARN_DIALOGS 页面存在待处理弹窗: {0}（建议先处理弹窗，否则 execute-turn 可能超时）" -f ((@($live.openDialogs)) -join ', '))
}
if ($DryRun) { Write-Output 'PL_EXEC DRYRUN 仅预检，未写入世界。'; exit 0 }
if (-not $Confirm) { Write-Output 'PL_EXEC NEEDS_CONFIRM 尚未执行任何动作。把方案给玩家看；玩家明确同意后加 -Confirm 重跑。'; exit 3 }

# ---- 从这里开始写世界 ----
$rec.status = 'executing'; $rec.startedAt = (Get-Date).ToString('o'); Save-Rec
$before = [ordered]@{ battleId = $live.battleId; round = $live.round; turnIndex = $live.turnIndex; activeTokenId = $live.activeTokenId; activeHp = $live.activeHp; resources = $live.resources; targetsHp = @($live.sceneTokens | ForEach-Object { [ordered]@{ tokenId = $_.tokenId; name = $_.name; observable = $_.observable; hp = $_.hp; barPct = $_.barPct; defeated = $_.defeated } }) }
$results = @()
$failed = $false; $uncertain = $false; $failMsg = ''
$completedOps = 0
$i = 0
foreach ($op in $ops) {
  $i++
  $spec = [ordered]@{ actionId = [string]$op.actionId; targetTokenIds = @($op.targetTokenIds | ForEach-Object { [string]$_ }) }
  if ($op.input) { $spec.input = $op.input }
  $turnObj = [ordered]@{ actions = @($spec); advance = $false }
  $resp = $null; $err = $null
  try { $resp = Invoke-PlExecuteTurn $turnObj $TimeoutMs } catch { $err = $_.Exception.Message }
  if ($err) {
    $uncertain = $true; $failMsg = "op#$i CLI/transport error: $err"
    $results += [ordered]@{ op = $i; actionId = $spec.actionId; status = 'transport-error'; message = $err }
    break
  }
  $status = if ($resp -and $resp.status) { [string]$resp.status } else { 'unknown' }
  $results += [ordered]@{ op = $i; actionId = $spec.actionId; status = $status; response = $resp }
  if ($status -eq 'completed') { $completedOps++; continue }
  $msg = ''
  if ($resp) {
    if ($resp.message) { $msg = [string]$resp.message }
    elseif ($resp.code) { $msg = [string]$resp.code }
  }
  if ($status -in @('partial', 'indeterminate', 'unknown') -or $completedOps -gt 0) {
    $uncertain = $true
    $partNote = if ($completedOps -gt 0 -and $status -notin @('partial', 'indeterminate', 'unknown')) { " (前 $completedOps 个 op 已生效，属部分执行，勿重放整份推荐)" } else { '' }
    $failMsg = ("op#{0} status={1} {2}{3}" -f $i, $status, $msg, $partNote)
  } else {
    $failed = $true
    $failMsg = ("op#{0} status={1} {2}" -f $i, $status, $msg)
  }
  break
}

$post = $null
try { $post = Invoke-PlDebugEval 'live.js' } catch { $post = $null }
$at = (Get-Date).ToString('o')
if ($uncertain) {
  $rec.status = 'indeterminate'; $rec.finishedAt = $at; $rec.message = $failMsg; Save-Rec
} elseif ($failed) {
  $rec.status = 'failed'; $rec.finishedAt = $at; $rec.message = $failMsg; Save-Rec
} else {
  $rec.status = 'executed'; $rec.finishedAt = $at; $rec.message = ''; Save-Rec
}
$receipt = [ordered]@{
  kind = 'pl-exec'; recId = $RecId; option = $opt.id; label = $opt.label
  userId = $identity.userId; userName = $identity.name; at = $at
  recStatus = $rec.status; failMsg = $failMsg
  before = $before; results = @($results); after = $post
}
$receiptPath = Join-Path (Join-Path $script:FvttPlStateDir 'receipts') ($RecId + '.json')
Write-PlJsonFile $receiptPath $receipt
$rec.receiptPath = $receiptPath; Save-Rec

if (-not $uncertain -and -not $failed) {
  Write-Output ("PL_EXEC DONE rec={0} option={1} ops={2}" -f $RecId, $opt.id, $ops.Count)
} elseif ($uncertain) {
  Write-Output ("PL_EXEC STOP-INDETERMINATE rec={0} {1} —— 已停止并记录；禁止重放，先 fvtt-pl-status.ps1 重读状态并核对。" -f $RecId, $failMsg)
} else {
  Write-Output ("PL_EXEC REJECTED rec={0} {1} —— 被拒绝（未生效/未完成）；请重读状态后重新推荐。" -f $RecId, $failMsg)
}
if ($post) {
  $act = if ($post.activeTokenId) { "`"{0}`" [{1}] mine={2}" -f $post.activeName, $post.activeTokenId, $(if ($post.activeIsMine) { 'yes' } else { 'no' }) } else { 'none' }
  Write-Output ("PL AFTER battle={0} R{1} i{2} active={3}" -f $post.battleId, $post.round, $post.turnIndex, $act)
  foreach ($t in @($post.sceneTokens)) {
    $bt = @($before.targetsHp | Where-Object { $_.tokenId -eq $t.tokenId }) | Select-Object -First 1
    if ($t.observable -and $t.hp) {
      $prev = if ($bt -and $bt.hp) { $bt.hp.value } else { '?' }
      $tmp = if ([int]$t.hp.temp -gt 0) { "+$($t.hp.temp)" } else { '' }
      Write-Output ("  HP {0} [{1}]: {2}->{3}/{4}{5}{6}" -f $t.name, $t.tokenId, $prev, $t.hp.value, $t.hp.max, $tmp, $(if ($t.defeated) { ' DEFEATED' } else { '' }))
    } elseif ($null -ne $t.barPct) {
      $prevBar = if ($bt -and $null -ne $bt.barPct) { "~$($bt.barPct)%" } else { '?' }
      Write-Output ("  BAR {0} [{1}]: {2}->~{3}%{4}" -f $t.name, $t.tokenId, $prevBar, $t.barPct, $(if ($t.defeated) { ' DEFEATED' } else { '' }))
    } else {
      Write-Output ("  TARGET {0} [{1}]: hp=hidden{2}" -f $t.name, $t.tokenId, $(if ($t.defeated) { ' DEFEATED' } else { '' }))
    }
  }
  if ($post.activeHp) {
    $sp = @(); if ($post.resources.spells) { foreach ($p in $post.resources.spells.PSObject.Properties) { $sp += ("{0}={1}/{2}" -f $p.Name, $p.Value.value, $p.Value.max) } }
    $rs = @(); if ($post.resources.resources) { foreach ($p in $post.resources.resources.PSObject.Properties) { $rs += ("{0}({1})={2}/{3}" -f $p.Name, $p.Value.label, $p.Value.value, $p.Value.max) } }
    $iu = @(); foreach ($u in @($post.resources.itemUses)) { if ($u -and $u.max) { $iu += ("{0}={1}/{2}" -f $u.name, $u.value, $u.max) } }
    $conc = if ($post.resources.concentration) { [string]$post.resources.concentration } else { '-' }
    $iuPart = if ($iu.Count) { " uses=[" + ($iu -join ', ') + "]" } else { '' }
    Write-Output ("PL ME hp={0}/{1} temp={2} spells=[{3}] res=[{4}]{5} conc={6}" -f $post.activeHp.value, $post.activeHp.max, $post.activeHp.temp, ($sp -join ' '), ($rs -join ' '), $iuPart, $conc)
  }
}
Write-Output ("RECEIPT {0}" -f $receiptPath)
if ($uncertain) { exit 5 }
if ($failed) { exit 1 }
exit 0
