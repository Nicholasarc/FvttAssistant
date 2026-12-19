#requires -Version 7
<#
  FVTT 战斗回合批处理 v2（Arcanedesk CLI + debug-eval 移动）
  用法:
    pwsh -File .\fvtt-combat-runner.ps1 -PlanFile .\plan-r2.json
    pwsh -File .\fvtt-combat-runner.ps1 -PlanFile .\plan-r2.json -DryRun   # 只校验计划并打印当前回合，不写

  计划 JSON（每只怪一份独立的 ops 顺序表，想怎么打就怎么排）:
  {
    "battleId": "<battleId>",
    "steps": [
      { "tag": "A", "tokenId": "...", "advance": true,
        "ops": [
          { "move": [2250, 2100] },                                  // 可选，可多次
          { "actionId": "a2_...", "targetTokenIds": ["..."] },       // 单 action（可带 "input": {...}）
          { "actions": [ { "actionId": "a2_...", "targetTokenIds": ["..."] } ] },  // 一次 execute-turn 的 actions[]
          { "move": [2250, 1800] }                                   // 攻击后再撤走=打了就跑
        ] }
    ]
  }
  - move 是 token 左上角像素坐标（格 150px）。
  - 每个 action op 用 execute-turn advance:false 执行；该怪 ops 全部结束后若 advance:true 再调 next-turn。
  - 任何前提不符（战斗不符/不是该 token 回合/移动未同步/execute-turn 未 completed）立即 STOP 并退出 2。
  - 每一步的骰值 (d20/总值/命中/暴击/伤害骰)、HP 变化、下一回合都会打印在 stdout。
#>
param(
  [Parameter(Mandatory = $true)][string]$PlanFile,
  [switch]$DryRun,
  [string]$TagsFile = ''
)
$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [Text.Encoding]::UTF8
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$common = $script:DeputyCommonCli

function Invoke-CliText([string[]]$cliArgs) {
  return (& arcanedesk-cli @common @cliArgs 2>&1 | Out-String)
}
function Convert-CliJson([string]$raw) {
  $i = $raw.IndexOf('{')
  $j = $raw.LastIndexOf('}')
  if ($i -lt 0 -or $j -lt $i) { throw "CLI returned non-JSON: $($raw.Substring(0, [Math]::Min(300, $raw.Length)))" }
  return ($raw.Substring($i, $j - $i + 1) | ConvertFrom-Json)
}
function Get-CliData($obj) {
  # 有些命令返回 {ok,data}，有些（turn-context/battle-context）直接返回数据
  if ($obj.PSObject.Properties.Name -contains 'ok') {
    if (-not $obj.ok) { throw "CLI error: $($obj.error.code) $($obj.error.message)" }
    return $obj.data
  }
  return $obj
}

# 标签表（tokenId -> 短名），只影响输出可读性
$tags = @{}
$tagsPath = if ($TagsFile) { $TagsFile } else { Join-Path $script:DeputyTmp 'battle-tags.json' }
if (Test-Path -LiteralPath $tagsPath) {
  foreach ($p in (Get-Content -Raw -LiteralPath $tagsPath | ConvertFrom-Json).PSObject.Properties) { $tags[$p.Name] = [string]$p.Value }
}
function Get-Label([string]$id) { if ($tags.ContainsKey($id)) { return $tags[$id] } return $id }

# ---- 副 DM 账本集成（fvtt-deputy-dm skill）：每个成功动作可按 op.cost 扣账本；移动与 disengage 自动记 ----
$script:DeputyWithLib = $true
function Add-DeputyLedgerSpend([string]$TokenId, [string]$Kind, [double]$Amount, [string]$Label, [string]$Detail) {
  if (-not (Get-Command Invoke-DeputyJs -ErrorAction SilentlyContinue)) { return $false }
  try {
    $argObj = @{ tokenId = $TokenId; kind = $Kind; amount = $Amount; label = $Label; detail = $Detail }
    $js = @'
const c = D.combatOrThrow("");
const l = await D.load(c);
const e = l.combatants[arg.tokenId];
if (!e) return { skipped: true };
const res = D.spend(l, arg.tokenId, arg.kind, arg.amount, false);
D.ev(l, { kind: arg.kind, tokenId: arg.tokenId, name: e.name, label: arg.label, detail: arg.detail, cost: arg.kind, costAmount: arg.amount, after: res });
await D.save(c, l);
return { ok: true, used: res.used, max: res.max };
'@
    $r = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 6 -Compress) + ";`n" + $js)
    if ($r.skipped) { Write-Output ("LEDGER SKIP[{0}]: not in ledger" -f (Get-Label $TokenId)); return $false }
    return $true
  } catch {
    Write-Output ("LEDGER WARN[{0}]: {1}" -f (Get-Label $TokenId), $_.Exception.Message)
    return $false
  }
}

$moveJs = @'
const id = "__ID__";
const to = { x: __X__, y: __Y__ };
const scene = canvas.scene;
const doc0 = scene.tokens.get(id);
if (!doc0) return { ok: false, moved: false, err: "token not found" };
const gs = canvas.grid.size;
const centerOf = d => ({ x: d.x + d.width * gs / 2, y: d.y + d.height * gs / 2 });
const from = { x: doc0.x, y: doc0.y };
const fromCenter = centerOf(doc0);
let err = null;
try { await scene.updateEmbeddedDocuments("Token", [{ _id: id, x: to.x, y: to.y }]); } catch (e) { err = String(e?.message || e); }
let d = scene.tokens.get(id);
for (let i = 0; i < 40; i++) {
  await new Promise(r => setTimeout(r, 100));
  d = scene.tokens.get(id);
  if (d && d.x === to.x && d.y === to.y) break;
}
const moved = !!(d && d.x === to.x && d.y === to.y);
const c = centerOf(d);
const refId = "__TARGET__";
const rt = refId ? scene.tokens.get(refId) : null;
const dMove = canvas.grid.measurePath([fromCenter, c]).distance;
const dRef = rt ? canvas.grid.measurePath([c, centerOf(rt)]).distance : null;
return { ok: moved, moved: moved, from: from, to: { x: d.x, y: d.y }, dist: dMove, distToRef: dRef, err: err };
'@

$disengageJs = @'
const id = "__ID__";
const t = canvas.tokens.get(id);
if (!t || !t.actor) return { ok: false, error: "token not found" };
const actor = t.actor;
const round = game.combat?.round ?? null;
const turn = game.combat?.turn ?? null;
await actor.setFlag("world", "deputyDisengage", { round: round, turn: turn });
await ChatMessage.create({
  speaker: { alias: t.name || "Combatant" },
  content: "<p><strong>灵巧脱逃</strong>：附赠动作撤离（Disengage）。本回合移动不引发借机攻击。</p>",
  flags: { world: { deputyDisengage: true, tokenId: id } }
});
return { ok: true, flag: "disengaged" };
'@

$postJsTemplate = @'
const floor = __FLOOR__;
const c = game.combat;
const msgs = game.messages.contents.filter(m => m.timestamp >= floor && m.flags?.["midi-qol"]?.messageType === "attack").map(m => {
  const f = m.flags["midi-qol"];
  return {
    id: m.id,
    d20: f.d20AttackRoll,
    total: f.attackRoll?.total ?? null,
    isHit: f.isHit,
    isCritical: f.isCritical,
    rolls: (m.rolls || []).map(x => ({ formula: x.formula, total: x.total, results: x.terms?.filter(t => t.results).flatMap(t => t.results.map(y => y.result)) }))
  };
});
const hps = {};
for (const t of canvas.scene.tokens.contents) {
  if (!t.actor) continue;
  const hp = t.actor.system.attributes.hp || {};
  hps[t.id] = { name: t.name, hp: hp.value, max: hp.max, temp: hp.temp || 0 };
}
return {
  round: c?.round ?? null,
  turnIndex: c?.turn ?? null,
  turnTokenId: c?.combatant?.tokenId ?? null,
  turnName: c?.combatant?.name ?? null,
  started: !!c?.started,
  msgs: msgs,
  hps: hps
};
'@

$resolved = (Resolve-Path -LiteralPath $PlanFile).Path
$plan = Get-Content -Raw -LiteralPath $resolved | ConvertFrom-Json
$battleId = [string]$plan.battleId
$steps = @($plan.steps)
if (-not $steps -or $steps.Count -eq 0) { Write-Output 'PLAN_EMPTY'; exit 2 }

$state = Get-CliData (Convert-CliJson (Invoke-CliText @('turn-context')))
if ($state.battleId -ne $battleId -or $state.ended) {
  Write-Output ("STOP: battle mismatch or ended. active={0} ended={1} expected={2}" -f $state.battleId, $state.ended, $battleId)
  exit 2
}

if ($DryRun) {
  Write-Output ("DRYRUN battle={0} round={1} index={2} active={3} ({4})" -f $state.battleId, $state.turn.round, $state.turn.index, $state.turn.name, $state.turn.tokenId)
  foreach ($s in $steps) {
    $opsText = @()
    foreach ($o in @($s.ops)) {
      if ($o.move) { $opsText += "move->[$($o.move[0]),$($o.move[1])]" }
      elseif ($o.bonus) { $opsText += "bonus:$($o.bonus)" }
      elseif ($o.actions) { foreach ($a in @($o.actions)) { $opsText += ("actions:{0}->[{1}]" -f $a.actionId, (@($a.targetTokenIds) -join ',')) } }
      elseif ($o.actionId) { $opsText += ("{0}->[{1}]" -f $o.actionId, (@($o.targetTokenIds) -join ',')) }
      else { $opsText += 'UNKNOWN-OP' }
    }
    Write-Output ("  {0} token={1} advance={2} :: {3}" -f $s.tag, $s.tokenId, $s.advance, ($opsText -join ' ; '))
  }
  exit 0
}

foreach ($step in $steps) {
  $tag = [string]$step.tag
  $tid = [string]$step.tokenId

  $state = Get-CliData (Convert-CliJson (Invoke-CliText @('turn-context')))
  if ($state.ended) { Write-Output "STOP[$tag]: combat ended"; exit 2 }
  $turn = $state.turn
  if ($turn.tokenId -ne $tid) {
    Write-Output ("STOP[{0}]: active turn is {1} ({2}) round={3} index={4}; expected token {5}" -f $tag, $turn.name, $turn.tokenId, $turn.round, $turn.index, $tid)
    exit 2
  }
  $actorHp = [int]$state.actor.hp.value
  if ($actorHp -le 0) {
    # HP 0 的怪不能行动：自动跳过它的回合继续下一步（用于整块怪物回合批处理）
    $nt = Get-CliData (Convert-CliJson (Invoke-CliText @('next-turn')))
    $c = $nt.combat
    $cur = if ($c.current) { "{0}({1})" -f $c.current.name, $c.current.tokenId } else { 'null' }
    Write-Output ("SKIP[{0}]: actor hp={1} 倒地跳过 -> round={2} index={3} current={4}" -f $tag, $actorHp, $c.round, $c.turn, $cur)
    continue
  }
  $ops = @($step.ops)
  if ($ops.Count -eq 0) { Write-Output "STOP[$tag]: no ops"; exit 2 }

  $hpNow = @{}
  foreach ($cb in @($state.combatants)) { $hpNow[[string]$cb.tokenId] = [int]$cb.hp.value }
  $movementUsed = 0
  $opIndex = 0

  foreach ($op in $ops) {
    $opIndex++
    if ($op.move) {
      $mx = [int]$op.move[0]; $my = [int]$op.move[1]
      $refId = [string](@($step.ops | ForEach-Object { $_.targetTokenIds } | Where-Object { $_ } | Select-Object -First 1))
      $js = $moveJs.Replace('__ID__', $tid).Replace('__X__', [string]$mx).Replace('__Y__', [string]$my).Replace('__TARGET__', $refId)
      $mv = Convert-CliJson (Invoke-CliText @('debug-eval', '--script', $js))
      if (-not $mv.ok) { Write-Output "STOP[$tag]: move debug-eval failed: $($mv.error.message)"; exit 2 }
      $md = $mv.data
      if (-not $md.moved) { Write-Output ("STOP[{0}]: move not synced: {1}" -f $tag, ($md | ConvertTo-Json -Compress -Depth 5)); exit 2 }
      $movementUsed += [double]$md.dist
      Write-Output ("MOVE[{0}#{1}]: {2}ft -> ({3},{4}) | toRef={5}ft | cumulativeMove={6}ft" -f $tag, $opIndex, $md.dist, $md.to.x, $md.to.y, $md.distToRef, $movementUsed)
      Add-DeputyLedgerSpend -TokenId $tid -Kind movement -Amount ([double]$md.dist) -Label ("移动 {0}ft" -f $md.dist) -Detail ("({0},{1}) -> ({2},{3})" -f $md.from.x, $md.from.y, $md.to.x, $md.to.y) | Out-Null
      continue
    }

    if ($op.bonus) {
      if ($op.bonus -eq 'disengage') {
        $js = $disengageJs.Replace('__ID__', $tid)
        $dj = Convert-CliJson (Invoke-CliText @('debug-eval', '--script', $js))
        if (-not $dj.ok) { Write-Output "STOP[$tag]: bonus disengage failed: $($dj.error.message)"; exit 2 }
        Write-Output ("BONUS[{0}#{1}]: disengage (Nimble Escape) — 本回合移动不引发借机攻击" -f $tag, $opIndex)
        Add-DeputyLedgerSpend -TokenId $tid -Kind bonus -Amount 1 -Label 'Disengage (Nimble Escape)' -Detail 'bonus op' | Out-Null
      } else {
        Write-Output ("WARN[{0}#{1}]: unknown bonus op $($op.bonus)" -f $tag, $opIndex)
      }
      continue
    }

    if ($op.actionId -or $op.actions) {
      $actionsArr = @()
      if ($op.actions) {
        foreach ($a in @($op.actions)) {
          $h = @{ actionId = [string]$a.actionId; targetTokenIds = @($a.targetTokenIds | ForEach-Object { [string]$_ }) }
          if ($a.input) { $h.input = $a.input }
          $actionsArr += $h
        }
      } else {
        $h = @{ actionId = [string]$op.actionId; targetTokenIds = @($op.targetTokenIds | ForEach-Object { [string]$_ }) }
        if ($op.input) { $h.input = $op.input }
        $actionsArr += $h
      }
      $turnObj = @{ actions = $actionsArr; advance = $false }
      $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("fvtt-turn-" + [guid]::NewGuid().ToString('N') + ".json")
      Set-Content -LiteralPath $tmp -Value ($turnObj | ConvertTo-Json -Depth 10 -Compress) -Encoding utf8
      $t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      try { $execRaw = Invoke-CliText @('execute-turn', '--json', "@$tmp", '--yes') }
      finally { Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue }
      $exec = Convert-CliJson $execRaw
      if ($exec.status -ne 'completed') {
        Write-Output ("STOP[{0}#{1}]: execute-turn status={2} raw={3}" -f $tag, $opIndex, $exec.status, $execRaw.Substring(0, [Math]::Min(500, $execRaw.Length)))
        exit 2
      }
      $floor = $t0 - 1200
      $postJs = $postJsTemplate.Replace('__FLOOR__', [string]$floor)
      $post = Convert-CliJson (Invoke-CliText @('debug-eval', '--script', $postJs))
      if (-not $post.ok) { Write-Output "STOP[$tag]: post debug-eval failed: $($post.error.message)"; exit 2 }
      $pd = $post.data
      $m = @($pd.msgs) | Select-Object -Last 1
      $hps = @{}
      foreach ($p in $pd.hps.PSObject.Properties) { $hps[$p.Name] = $p.Value }

      $dmgRolls = @()
      if ($m) { $dmgRolls = @($m.rolls | Select-Object -Skip 1 | ForEach-Object { "$($_.formula)=$($_.total)" }) }
      $hpNotes = @()
      $targetIds = @()
      foreach ($a in $actionsArr) { foreach ($tt in $a.targetTokenIds) { $targetIds += $tt } }
      $targetIds = $targetIds | Select-Object -Unique
      foreach ($tt in $targetIds) {
        $bh = if ($hpNow.ContainsKey($tt)) { $hpNow[$tt] } else { $null }
        $ah = if ($hps.ContainsKey($tt)) { $hps[$tt].hp } else { $null }
        $hpNotes += ("{0} HP {1}->{2}" -f (Get-Label $tt), $bh, $ah)
        if ($hps.ContainsKey($tt)) { $hpNow[$tt] = [int]$hps[$tt].hp }
      }
      # 同步所有 HP（可能触发其他效果）
      foreach ($k in @($hps.Keys)) { $hpNow[$k] = [int]$hps[$k].hp }
      if ($m) {
        Write-Output ("ACT[{0}#{1}]: d20={2} total={3} hit={4} crit={5} | dmg[{6}] | {7} | next={8}({9}) r{10} idx{11}" -f $tag, $opIndex, $m.d20, $m.total, $m.isHit, $m.isCritical, ($dmgRolls -join ','), ($hpNotes -join '; '), $pd.turnName, $pd.turnTokenId, $pd.round, $pd.turnIndex)
      } else {
        Write-Output ("ACT[{0}#{1}]: NO-ATTACK-MESSAGE | {2} | next={3}({4}) r{5} idx{6}" -f $tag, $opIndex, ($hpNotes -join '; '), $pd.turnName, $pd.turnTokenId, $pd.round, $pd.turnIndex)
      }
      # 账本：动作/附赠/其他花费由计划 op 显式声明（多段攻击只在第一次 attack op 标 cost，避免重复扣）
      if ($op.cost) {
        $cAmt = if ($null -ne $op.costAmount) { [double]$op.costAmount } else { 1 }
        $cLabel = if ($op.costLabel) { [string]$op.costLabel } else { [string]$op.cost }
        Add-DeputyLedgerSpend -TokenId $tid -Kind ([string]$op.cost) -Amount $cAmt -Label $cLabel -Detail ("actionId=" + $op.actionId) | Out-Null
      }
      continue
    }

    Write-Output ("WARN[{0}#{1}]: unknown op skipped" -f $tag, $opIndex)
  }

  if ($step.advance -ne $false) {
    $nt = Get-CliData (Convert-CliJson (Invoke-CliText @('next-turn')))
    $c = $nt.combat
    $cur = if ($c.current) { "{0}({1})" -f $c.current.name, $c.current.tokenId } else { 'null' }
    Write-Output ("ADVANCE[{0}]: round={1} index={2} current={3}" -f $tag, $c.round, $c.turn, $cur)
  }
}

Write-Output '--- final ---'
$fin = Get-CliData (Convert-CliJson (Invoke-CliText @('turn-context')))
Write-Output ("round={0} index={1} turn={2} ({3}) ended={4}" -f $fin.turn.round, $fin.turn.index, $fin.turn.name, $fin.turn.tokenId, $fin.ended)
foreach ($cb in @($fin.combatants)) { Write-Output ("  {0} {1} hp={2} temp={3} defeated={4} cond=[{5}]" -f $cb.name, $cb.tokenId, $cb.hp.value, $cb.hp.temp, $cb.defeated, (@($cb.conditions) -join ',')) }


