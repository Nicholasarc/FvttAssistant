#requires -Version 7
<#
  副 DM 单动作执行器：走 use-action（可轮外），成功后扣账本预算并落盘事件。
  适用: 反应动作（reaction）、传奇动作（legendary）、神话动作（mythic→扣传奇点）、巢穴动作（lair）、以及普通动作。
  用法:
    fvtt-deputy-action.ps1 -TokenId <id> -ItemName "Furious Bite" -Targets <tokenId> -Cost legendary -CostAmount 2 -Label "Furious Bite"
    fvtt-deputy-action.ps1 -TokenId <id> -ItemName "Hellish Rebuke" -Targets <id> -Cost reaction
    fvtt-deputy-action.ps1 -TokenId <id> -Cost legendaryResistance -Label "传奇抗性：改为成功豁免" -RecordOnly
  规则:
    - placed-template / wait-for-human 的 activity 会被拒绝（CLI 会卡在等模板）；用 fvtt-deputy-aoe.ps1。
    - Cost: none|action|bonus|reaction|legendary|lair|legendaryResistance
    - 执行状态非 completed 时不扣账（但 indeterminate 会记一条事件，禁止自动重放）。
#>
param(
  [string]$BattleId = '',
  [Parameter(Mandatory = $true)][string]$TokenId,
  [string]$ItemName = '',
  [string]$ItemId = '',
  [string]$ActivityId = '',
  [string]$ActivityKind = '',
  [string[]]$Targets = @(),
  [string]$InputJson = '',
  [string]$SpellLevel = '',
  [ValidateSet('', 'normal', 'advantage', 'disadvantage')][string]$AttackRollMode = '',
  [switch]$NoAutoAttackMode,
  [ValidateSet('none', 'action', 'bonus', 'reaction', 'legendary', 'lair', 'legendaryResistance')][string]$Cost = 'none',
  [double]$CostAmount = 1,
  [switch]$Force,
  [switch]$RecordOnly,
  [string]$Label = '',
  [string]$Detail = '',
  [switch]$DryRun,
  [int]$TimeoutMs = 120000
)
. (Join-Path $PSScriptRoot 'deputy-common.ps1')
$script:DeputyWithLib = $true
$Targets = @($Targets | ForEach-Object { $_ -split ',' } | Where-Object { $_ })

# 1) 解析 item / activity
$resolveArg = @{ tokenId = $TokenId; itemName = $ItemName; itemId = $ItemId; activityId = $ActivityId; activityKind = $ActivityKind } | ConvertTo-Json -Compress
$resolveJs = @'
const t = D.tokenOf(arg.tokenId);
const a = t.actor;
const out = [];
for (const it of a.items.contents) {
  if (arg.itemId && it.id !== arg.itemId) continue;
  if (arg.itemName && !String(it.name).toLowerCase().includes(String(arg.itemName).toLowerCase())) continue;
  let obj = {};
  try { obj = it.system?.activities?.toObject ? it.system.activities.toObject() : {}; } catch (e) {}
  for (const ad of Object.values(obj)) {
    if (arg.activityId && ad._id !== arg.activityId) continue;
    if (arg.activityKind && ad.type !== arg.activityKind) continue;
    out.push({ itemId: it.id, itemName: it.name, activityId: ad._id, activityName: ad.name, type: ad.type, activation: ad.activation?.type || null });
  }
}
return { token: { id: t.id, name: t.name, actorType: a.type }, candidates: out };
'@
$res = Invoke-DeputyJs ("arg = $resolveArg;`n" + $resolveJs)

if ($RecordOnly -or ($Cost -eq 'legendaryResistance')) {
  # 纯记账（不执行自动化）
  if (-not $Label) { $Label = if ($ItemName) { $ItemName } else { 'manual' } }
  $ledgerKind = if ($Cost -eq 'none') { 'manual' } else { $Cost }
  $argObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = $ledgerKind; amount = $CostAmount; label = $Label; detail = $Detail; force = [bool]$Force }
  $js = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
let res = null;
if (arg.kind !== "manual") res = D.spend(l, arg.tokenId, arg.kind, arg.amount, arg.force);
const e = l.combatants[arg.tokenId];
D.ev(l, { kind: arg.kind, tokenId: arg.tokenId, name: e?.name, label: arg.label, detail: arg.detail, cost: arg.kind, costAmount: arg.amount });
await D.save(c, l);
return { ledger: l };
'@
  $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
  Save-DeputyLedgerMirror $d.ledger | Out-Null
  Write-Output ("RECORDED [{0}] {1}" -f $ledgerKind, $Label)
  Write-Output (Format-DeputyLedger $d.ledger)
  exit 0
}

$cands = @($res.candidates)
if ($cands.Count -eq 0) { Write-Output ("NO_ACTION_FOUND token={0} itemName='{1}' activityId='{2}' kind='{3}'" -f $TokenId, $ItemName, $ActivityId, $ActivityKind); exit 1 }
if ($cands.Count -gt 1) {
  Write-Output ("MULTIPLE_ACTIONS token={0} — 加 -ActivityId 或 -ActivityKind 精确选择:" -f $res.token.name)
  $cands | ForEach-Object { Write-Output ("  {0}/{1} [{2}] itemId={3} activityId={4} activation={5}" -f $_.itemName, $_.activityName, $_.type, $_.itemId, $_.activityId, $_.activation) }
  exit 2
}
$cand = $cands[0]
$labelText = if ($Label) { $Label } else { $cand.itemName }

# 取 token-actions 拿 inputContract（避免踩 placed-template 的坑）
$taRaw = Invoke-DeputyCliText @('token-actions', $TokenId)
$ta = ConvertFrom-DeputyCli $taRaw
$taAct = @($ta.data.actions) | Where-Object { $_.activityId -eq $cand.activityId -and $_.itemId -eq $cand.itemId } | Select-Object -First 1
if (-not $taAct) { Write-Output "WARN: token-actions 未找到该 activity，跳过 contract 检查" ; $mode = '' ; $exec = '' } else { $mode = [string]$taAct.inputContract.mode; $exec = [string]$taAct.inputContract.execution }
if ($mode -eq 'placed-template' -or $exec -eq 'wait-for-human') {
  Write-Output ("REFUSED placed-template/wait-for-human: {0}/{1} → 用 fvtt-deputy-aoe.ps1 手动 AoE 结算（CLI 会卡在等模板，已实测）" -f $cand.itemName, $cand.activityName)
  exit 3
}
if ($mode -eq 'unsupported') {
  Write-Output ("REFUSED unsupported contract: {0}/{1} → 手动结算后用 -RecordOnly -Cost <kind> 记账" -f $cand.itemName, $cand.activityName)
  exit 3
}
$effAct = if ($taAct) { [string]$taAct.activation } else { $cand.activation }
Write-Output ("ACTION {0} | {1}/{2} | type={3} activation={4} mode={5} exec={6}" -f $res.token.name, $cand.itemName, $cand.activityName, $cand.type, $effAct, $mode, $exec)

# 0) 状态 → 攻击掷骰模式（实测：midi-qol 13.0.63 不会因 poisoned 等 status 自动给劣势；显式传 attackRollMode 才生效）
$hasExplicitMode = $false
if ($InputJson) { try { $probe = Get-Content -Raw -LiteralPath $InputJson | ConvertFrom-Json -AsHashtable; if ($probe.ContainsKey('attackRollMode')) { $hasExplicitMode = $true } } catch {} }
if ($cand.type -eq 'attack' -and -not $NoAutoAttackMode -and -not $AttackRollMode -and -not $hasExplicitMode -and $Targets.Count -gt 0) {
  $condArg = @{ tokenId = $TokenId; targetId = $Targets[0] } | ConvertTo-Json -Compress
  $condJs = @'
const a = D.tokenOf(arg.tokenId), b = D.tokenOf(arg.targetId);
const st = t => Array.from(t.actor.statuses || []);
const gs = canvas.grid.size; const cc = d => ({ x: d.x + d.width * gs / 2, y: d.y + d.height * gs / 2 });
const dist = canvas.grid.measurePath([cc(a.document), cc(b.document)]).distance;
return { attacker: st(a), target: st(b), dist, targetName: b.name };
'@
  $cond = Invoke-DeputyJs ("arg = $condArg;`n" + $condJs)
  $adv = @(); $dis = @(); $warn = ''
  foreach ($s in @($cond.attacker)) { switch ($s) {
      'poisoned' { $dis += 'attacker poisoned' } 'blinded' { $dis += 'attacker blinded' } 'restrained' { $dis += 'attacker restrained' } 'prone' { $dis += 'attacker prone' }
      'paralyzed' { $warn += 'attacker paralyzed: cannot act! ' } 'stunned' { $warn += 'attacker stunned: cannot act! ' } 'unconscious' { $warn += 'attacker unconscious: cannot act! ' } 'incapacitated' { $warn += 'attacker incapacitated: cannot act! ' } } }
  foreach ($s in @($cond.target)) { switch ($s) {
      'blinded' { $adv += 'target blinded' } 'paralyzed' { $adv += 'target paralyzed' } 'petrified' { $adv += 'target petrified' } 'restrained' { $adv += 'target restrained' } 'stunned' { $adv += 'target stunned' } 'unconscious' { $adv += 'target unconscious' }
      'prone' { if ([double]$cond.dist -le 5.01) { $adv += 'target prone (within 5ft)' } else { $dis += 'target prone (>5ft)' } } } }
  $autoNote = ''
  if ($adv.Count -and $dis.Count) { $autoNote = "normal (cancel) adv[$($adv -join ', ')] dis[$($dis -join ', ')]" }
  elseif ($adv.Count) { $autoNote = "advantage: $($adv -join ', ')"; $AttackRollMode = 'advantage' }
  elseif ($dis.Count) { $autoNote = "disadvantage: $($dis -join ', ')"; $AttackRollMode = 'disadvantage' }
  if ($warn) { Write-Output ("  WARN " + $warn) }
  if ($autoNote) { Write-Output ("AUTO-ATTACK-MODE " + $autoNote) }
  }
if ($AttackRollMode -and $AttackRollMode -ne 'normal') { Write-Output ("ATTACK-ROLL-MODE {0}" -f $AttackRollMode) }

if ($DryRun) { Write-Output 'DRYRUN — 未执行、未扣账'; exit 0 }

# 2) 预算预检（不扣）
if ($Cost -ne 'none') {
  $preArg = @{ battleId = $BattleId; tokenId = $TokenId; kind = $Cost; amount = $CostAmount } | ConvertTo-Json -Compress
  $preJs = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
const b = D.budget(l, arg.tokenId, arg.kind);
if (b.max <= 0) throw new Error("NO_BUDGET " + arg.kind + " max=" + b.max);
const after = b.used + arg.amount;
if (after > b.max + 1e-6 && !arg.force) throw new Error(`BUDGET_EXCEEDED ${arg.kind} ${b.used}+${arg.amount}>${b.max}`);
return { used: b.used, max: b.max };
'@
  $preArgObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = $Cost; amount = $CostAmount; force = [bool]$Force }
  try { $b = Invoke-DeputyJs ("arg = " + ($preArgObj | ConvertTo-Json -Compress) + ";`n" + $preJs) } catch { Write-Output ("BUDGET_PRECHECK_FAILED: " + $_.Exception.Message); exit 4 }
  Write-Output ("BUDGET {0} {1}/{2} (+{3})" -f $Cost, $b.used, $b.max, $CostAmount)
}

# 3) 组装 use-action args
$argsObj = @{ sourceTokenId = $TokenId; itemId = $cand.itemId; activityId = $cand.activityId }
if ($Targets.Count -gt 0) { $argsObj.targetSpec = @{ mode = 'tokens'; tokenIds = @($Targets) } }
if ($SpellLevel) { $argsObj.spellLevel = [int]$SpellLevel }
if ($AttackRollMode -and $AttackRollMode -ne 'normal') { $argsObj.attackRollMode = $AttackRollMode }
if ($InputJson) {
  $extra = Get-Content -Raw -LiteralPath $InputJson | ConvertFrom-Json -AsHashtable
  foreach ($k in $extra.Keys) { $argsObj[$k] = $extra[$k] }
}
$argsFile = Join-Path $script:DeputyTmp ('deputy-action-' + [guid]::NewGuid().ToString('N') + '.json')
Set-Content -LiteralPath $argsFile -Value ($argsObj | ConvertTo-Json -Depth 20 -Compress) -Encoding UTF8
try { $raw = Invoke-DeputyCliText @('use-action', '--json', "@$argsFile", '--timeout', "$TimeoutMs") }
finally { Remove-Item -LiteralPath $argsFile -ErrorAction SilentlyContinue }
Set-Content -LiteralPath (Join-Path $script:DeputyTmp 'last-deputy-action.json') -Value $raw -Encoding UTF8
$r = ConvertFrom-DeputyCli $raw
if (-not $r.ok) {
  Write-Output ("FAIL {0}: {1}" -f $r.error.code, $r.error.message)
  exit 1
}
$d = $r.data
$status = [string]$d.status
$dmg = @(); foreach ($x in @($d.damageRolled)) { if ($x) { $dmg += ("{0}={1}" -f $x.formula, $x.total) } }
$parts = @(); foreach ($x in @($d.tokenDiffs)) { if ($x) { $s = "{0} hp {1}->{2}" -f $x.name, $x.hpBefore, $x.hpAfter; if ([int]$x.tempHpBefore -ne 0 -or [int]$x.tempHpAfter -ne 0) { $s += " temp {0}->{1}" -f $x.tempHpBefore, $x.tempHpAfter }; if (@($x.statusesAdded).Count -gt 0) { $s += " +[" + (@($x.statusesAdded) -join ',') + "]" }; if (@($x.statusesRemoved).Count -gt 0) { $s += " -[" + (@($x.statusesRemoved) -join ',') + "]" }; $parts += $s } }
$line = "USE {0} -> {1}" -f $cand.itemName, $status
if ($dmg.Count -gt 0) { $line += " | dmg: " + ($dmg -join ', ') }
if ($parts.Count -gt 0) { $line += " | " + ($parts -join '; ') }
Write-Output $line

# 4) 落账本
if ($status -eq 'completed') {
  $kind = if ($Cost -eq 'none') { 'manual' } else { $Cost }
  $detailStr = ($Detail + ' ' + (($parts -join '; ') + ' ' + ($dmg -join ', '))).Trim()
  if ($detailStr.Length -gt 1000) { $detailStr = $detailStr.Substring(0, 1000) }
  $argObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = $kind; amount = $CostAmount; label = $labelText; detail = $detailStr; force = [bool]$Force }
  $js = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
let res = null;
if (arg.kind !== "manual") res = D.spend(l, arg.tokenId, arg.kind === "mythic" ? "legendary" : arg.kind, arg.amount, arg.force);
const e = l.combatants[arg.tokenId];
D.ev(l, { kind: arg.kind, tokenId: arg.tokenId, name: e?.name, label: arg.label, detail: arg.detail, cost: arg.kind, costAmount: arg.amount, after: res });
const changedDef = await D.syncDefeated(c, {});
if (changedDef.length) D.ev(l, { kind: "defeat-sync", label: "0HP 同步 defeated", detail: JSON.stringify(changedDef).slice(0, 800) });
await D.save(c, l);
return { ledger: l, defeatSync: changedDef };
'@
  $d2 = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
  Save-DeputyLedgerMirror $d2.ledger | Out-Null
  if ($d2.defeatSync -and @($d2.defeatSync).Count -gt 0) { Write-Output ("DEFEAT-SYNC " + (@($d2.defeatSync) | ForEach-Object { "$($_.name) hp=$($_.hp) defeated=$($_.defeated)" }) -join '; ') }
  Write-Output (Format-DeputyLedger $d2.ledger)
  exit 0
} elseif ($status -eq 'indeterminate' -or $status -eq 'partial') {
  $argObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = 'indeterminate'; label = $labelText; detail = 'use-action returned ' + $status + ' — DO NOT REPLAY; reconcile from state' }
  $js = 'const c = D.combatOrThrow(arg.battleId); const l = await D.load(c); D.ev(l,{kind:"indeterminate",tokenId:arg.tokenId,name:l.combatants[arg.tokenId]?.name,label:arg.label,detail:arg.detail}); await D.save(c,l); return {ledger:l};'
  $d2 = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Compress) + ";`n" + $js)
  Save-DeputyLedgerMirror $d2.ledger | Out-Null
  Write-Output ("INDETERMINATE — 状态不确定，禁止重放；先回读对账（收据 .tmp\last-deputy-action.json）")
  exit 5
} else {
  Write-Output ("NON_COMPLETED status={0} — 未扣账" -f $status)
  exit 1
}
