#requires -Version 7
<#
  副 DM 模板法术执行器：让 midi-qol 工作流自己完成 placed-template 活动（Fireball 等 AoE）。
  流程：activity.use({create:{measuredTemplate:false}, midiOptions.workflowOptions...}, {configure:false}) → 等 workflow 挂起在 AwaitTemplate →
  AbilityTemplate.fromActivity 生成模板文档 → scene.createEmbeddedDocuments("MeasuredTemplate") →
  workflow.processPlacedTemplates → 等它自己掷豁免/伤害/扣血/完成 → 记账。
  用法:
    fvtt-deputy-template.ps1 -TokenId <施法者> -ItemName "Fireball" [-AtTokenId <目标token> | -X 225 -Y 225 | -ToCol 1 -ToRow 1] [-Direction 0] [-Cost action] [-DryRun]
  说明:
    - 模板原点默认取施法者中心；-ToCol/-ToRow 是 0-based 格，取该格中心；-X/-Y 是像素坐标。
    - 走 midi 的 autoTarget（本世界 wallsBlock）：模板覆盖到谁由 midi 算。
    - 实测 2026-12-19：Fireball 对 10ft 内 2 个哥布林完整结算（豁免/伤害/扣血），30ft 外目标被排除。
    - 注意：新创建的临时 unlinked token 可能出现 placeable.x=0（center 正确）→ midi 的 isTokenInside 读 placeable.x 会误选；
      正式使用请用场景已有 token（placeable.x 正确）。测试临时 token 时先把 placeable.position 同步到 document。
    - 页面在后台时 setTimeout 被 Chrome 节流（100ms→1s），所以轮询放在 PowerShell 侧：每次 debug-eval 只做一小步、马上返回。
    - 不调用 MidiQOL.completeActivityUse：它内部有 90 秒 maxWait，超时会 updateUserTargets(旧值) 清空目标 → 之后 "No targets to save"、不扣血。直接调 activity.use 绕开该超时。
#>
param(
  [string]$BattleId = '',
  [Parameter(Mandatory = $true)][string]$TokenId,
  [string]$ItemName = '',
  [string]$ItemId = '',
  [string]$ActivityId = '',
  [string]$ActivityKind = '',
  [int]$ToCol = -9999,
  [int]$ToRow = -9999,
  [double]$X = -9999,
  [double]$Y = -9999,
  [string]$AtTokenId = '',
  [double]$Direction = 0,
  [ValidateSet('none', 'action', 'bonus', 'reaction', 'legendary', 'lair', 'legendaryResistance')][string]$Cost = 'none',
  [double]$CostAmount = 1,
  [switch]$Force,
  [string]$Label = '',
  [string]$Detail = '',
  [switch]$DryRun,
  [int]$TimeoutMs = 90000
)
. (Join-Path $PSScriptRoot 'deputy-common.ps1')

# 1) 解析 item / activity
$resolveArg = @{ tokenId = $TokenId; itemName = $ItemName; itemId = $ItemId; activityId = $ActivityId; activityKind = $ActivityKind } | ConvertTo-Json -Compress
$resolveJs = @'
const t = canvas.scene.tokens.get(arg.tokenId);
if (!t) throw new Error("TOKEN_NOT_FOUND " + arg.tokenId);
const a = canvas.tokens.get(arg.tokenId)?.actor ?? t.actor;
const out = [];
for (const it of a.items.contents) {
  if (arg.itemId && it.id !== arg.itemId) continue;
  if (arg.itemName && !String(it.name).toLowerCase().includes(String(arg.itemName).toLowerCase())) continue;
  for (const act of it.system.activities) {
    if (arg.activityId && act.id !== arg.activityId) continue;
    if (arg.activityKind && act.type !== arg.activityKind) continue;
    out.push({ itemId: it.id, itemName: it.name, activityId: act.id, activityName: act.name, type: act.type, tpl: act.target?.template?.type ?? null, size: act.target?.template?.size ?? null, count: act.target?.template?.count ?? null });
  }
}
return { token: { id: t.id, name: t.name, actorType: a.type }, candidates: out };
'@
$res = Invoke-DeputyJs ("arg = $resolveArg;`n" + $resolveJs)
$cands = @($res.candidates)
if ($cands.Count -eq 0) { Write-Output ("NO_ACTION_FOUND token={0} itemName='{1}' activityId='{2}' kind='{3}'" -f $TokenId, $ItemName, $ActivityId, $ActivityKind); exit 1 }
if ($cands.Count -gt 1) {
  Write-Output ("MULTIPLE_ACTIONS token={0} — 加 -ActivityId 或 -ActivityKind 精确选择:" -f $res.token.name)
  $cands | ForEach-Object { Write-Output ("  {0}/{1} [{2}] itemId={3} activityId={4} template={5} {6}ft x{7}" -f $_.itemName, $_.activityName, $_.type, $_.itemId, $_.activityId, $_.tpl, $_.size, $_.count) }
  exit 2
}
$cand = $cands[0]
$labelText = if ($Label) { $Label } else { $cand.itemName }

# 2) inputContract 只做提示（模板类正是本脚本要跑的那类）
$mode = ''; $exec = ''
try {
  $ta = ConvertFrom-DeputyCli (Invoke-DeputyCliText @('token-actions', $TokenId))
  $taAct = @($ta.data.actions) | Where-Object { $_.activityId -eq $cand.activityId -and $_.itemId -eq $cand.itemId } | Select-Object -First 1
  if ($taAct) { $mode = [string]$taAct.inputContract.mode; $exec = [string]$taAct.inputContract.execution }
} catch {}
Write-Output ("TEMPLATE-ACTION {0} | {1}/{2} | type={3} template={4} {5}ft x{6} contract={7}/{8}" -f $res.token.name, $cand.itemName, $cand.activityName, $cand.type, $cand.tpl, $cand.size, $cand.count, $mode, $exec)
if (-not $cand.tpl) {
  Write-Output ("NOT_A_TEMPLATE_ACTIVITY: {0}/{1} 没有 template — 这类活动用 fvtt-deputy-action.ps1（即时）" -f $cand.itemName, $cand.activityName)
  exit 3
}

# 3) 模板位置（用于打印/DryRun 估算）
$posArg = @{ tokenId = $TokenId; atTokenId = $AtTokenId; x = $X; y = $Y; toCol = $ToCol; toRow = $ToRow } | ConvertTo-Json -Compress
$posJs = @'
const gs = canvas.grid.size; const sc = canvas.scene;
let ox, oy, how;
if (arg.atTokenId) { const t = sc.tokens.get(arg.atTokenId); if (!t) throw new Error("AT_TOKEN_NOT_FOUND " + arg.atTokenId); ox = t.x + t.width * gs / 2; oy = t.y + t.height * gs / 2; how = "AtTokenId"; }
else if (arg.x !== -9999 && arg.y !== -9999) { ox = arg.x; oy = arg.y; how = "X/Y"; }
else if (arg.toCol !== -9999 && arg.toRow !== -9999) { ox = (arg.toCol + 0.5) * gs; oy = (arg.toRow + 0.5) * gs; how = "ToCol/ToRow"; }
else { const t = sc.tokens.get(arg.tokenId); ox = t.x + t.width * gs / 2; oy = t.y + t.height * gs / 2; how = "caster center"; }
return { x: ox, y: oy, how };
'@
$pos = Invoke-DeputyJs ("arg = $posArg;`n" + $posJs)
Write-Output ("TEMPLATE-AT x={0} y={1} ({2}) direction={3}" -f [Math]::Round($pos.x, 1), [Math]::Round($pos.y, 1), $pos.how, $Direction)

if ($DryRun) { Write-Output 'DRYRUN — 未执行、未掷骰、未扣账'; exit 0 }

# 4) 预算预检（不扣）
if ($Cost -ne 'none') {
  $preArgObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = $Cost; amount = $CostAmount; force = [bool]$Force }
  $preJs = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
const b = D.budget(l, arg.tokenId, arg.kind);
if (b.max <= 0) throw new Error("NO_BUDGET " + arg.kind + " max=" + b.max);
const after = b.used + arg.amount;
if (after > b.max + 1e-6 && !arg.force) throw new Error(`BUDGET_EXCEEDED ${arg.kind} ${b.used}+${arg.amount}>${b.max}`);
return { used: b.used, max: b.max };
'@
  $script:DeputyWithLib = $true
  try { $b = Invoke-DeputyJs ("arg = " + ($preArgObj | ConvertTo-Json -Compress) + ";`n" + $preJs) } catch { Write-Output ("BUDGET_PRECHECK_FAILED: " + $_.Exception.Message); exit 4 }
  $script:DeputyWithLib = $false
  Write-Output ("BUDGET {0} {1}/{2} (+{3})" -f $Cost, $b.used, $b.max, $CostAmount)
}

# 4.5) 把调试页提到前台：后台页 Chrome 会节流 setTimeout（10ms→300ms+），midi 工作流会慢到 90 秒都走不完。
#      实测前台整条 Fireball 链 5.4 秒；后台时同样的链 1–2 分钟且会撞 MidiQOL 的 90 秒 maxWait。
try { Invoke-DeputyCliText @('bring-front') | Out-Null } catch {}

# 5) 阶段 A：快照 + 发起工作流（立即返回，不等）
$startArg = @{ tokenId = $TokenId; itemId = $cand.itemId; activityId = $cand.activityId } | ConvertTo-Json -Compress
$startJs = @'
const scene = canvas.scene;
const gs = canvas.grid.size;
const tokenDoc = scene.tokens.get(arg.tokenId);
if (!tokenDoc) throw new Error("TOKEN_NOT_FOUND " + arg.tokenId);
const actor = canvas.tokens.get(arg.tokenId)?.actor ?? tokenDoc.actor;
const item = actor.items.get(arg.itemId);
if (!item) throw new Error("ITEM_NOT_FOUND " + arg.itemId);
const act = item.system.activities.get(arg.activityId) ?? item.system.activities.contents.find(a => a.id === arg.activityId);
if (!act) throw new Error("ACTIVITY_NOT_FOUND " + arg.activityId);
const hpBefore = {};
for (const t of scene.tokens) { const a = t.actor; if (a) hpBefore[t.id] = { name: t.name, hp: Number(a.system?.attributes?.hp?.value ?? NaN) }; }
const slotBefore = actor.system?.spells ? Object.fromEntries(Object.entries(actor.system.spells).filter(([k]) => /^spell\d/.test(k)).map(([k, v]) => [k, v.value])) : null;
globalThis.__deputyTplInit = { at: Date.now(), beforeIds: game.messages.contents.map(m => m.id), hpBefore, slotBefore, cardId: null };
const wfo = { targetConfirmation: "never", autoRollAttack: true, autoRollDamage: "always", fastForwardAttack: true, fastForwardDamage: true, forceCompletion: true };
// 直接调 activity.use：不用 MidiQOL.completeActivityUse —— 后者有 90 秒 maxWait，超时会 updateUserTargets(旧值) 把目标清空 → WaitForSaves 读到空 targets（"No targets to save"）。
const p = act.use({ create: { measuredTemplate: false }, midiOptions: { workflowOptions: wfo } }, { configure: false }, {});
globalThis.__deputyTplP = p;
p.then(v => { globalThis.__deputyTplPOutcome = "resolved:" + (v ? "obj" : "undefined"); }).catch(e => { globalThis.__deputyTplPOutcome = "rejected:" + String(e?.message ?? e).slice(0, 200); });
return { started: true };
'@
try { Invoke-DeputyJs ("arg = $startArg;`n" + $startJs) | Out-Null } catch { Write-Output ("START_FAILED: " + $_.Exception.Message); exit 1 }

# 6) 轮询（PowerShell 侧 sleep，不受页面后台节流影响）
$probeJs = @'
const init = globalThis.__deputyTplInit || {};
if (!init.cardId) { const c = game.messages.contents.find(m => !(init.beforeIds || []).includes(m.id)); if (c) init.cardId = c.id; }
let wf = null;
if (init.cardId) { wf = MidiQOL.Workflow.getWorkflow("ChatMessage." + init.cardId); if (!wf) { for (const w of MidiQOL.Workflow.workflows.values()) { const x = w?.deref ? w.deref() : w; if (x && String(x.id).includes(init.cardId)) wf = x; } } }
const state = wf ? wf.nameForState(wf.currentAction) : null;
if (wf) globalThis.__deputyTplWf = wf;
return { cardId: init.cardId || null, hasWf: !!wf, state, suspended: !!wf?.suspended, pOutcome: globalThis.__deputyTplPOutcome || "pending" };
'@
$deadline = (Get-Date).AddMilliseconds($TimeoutMs)
$probe = $null
while ((Get-Date) -lt $deadline) {
  $probe = Invoke-DeputyJs $probeJs 30000
  if ($probe.state -eq 'AwaitTemplate' -and $probe.suspended) { break }
  if ($probe.state -in @('Completed', 'Abort')) { break }
  Start-Sleep -Milliseconds 700
}
Write-Output ("WORKFLOW card={0} state={1} suspended={2}" -f $probe.cardId, $probe.state, $probe.suspended)
if ($probe.state -ne 'AwaitTemplate') {
  Write-Output ("UNEXPECTED_STATE {0} — 未放模板、未扣账；先读状态再决定（不要重放）" -f $probe.state)
  exit 5
}

# 7) 阶段 B：代码放模板并交给 workflow（立即返回）
$placeArg = @{ atTokenId = $AtTokenId; x = $X; y = $Y; toCol = $ToCol; toRow = $ToRow; direction = $Direction } | ConvertTo-Json -Compress
$placeJs = @'
const scene = canvas.scene; const gs = canvas.grid.size;
const wf = globalThis.__deputyTplWf;
if (!wf) throw new Error("NO_WORKFLOW");
const init = globalThis.__deputyTplInit || {};
let card = init.cardId ? game.messages.get(init.cardId) : null;
let ox, oy;
const act = wf.activity;
if (arg.atTokenId) { const t = scene.tokens.get(arg.atTokenId); if (!t) throw new Error("AT_TOKEN_NOT_FOUND " + arg.atTokenId); ox = t.x + t.width * gs / 2; oy = t.y + t.height * gs / 2; }
else if (arg.x !== -9999 && arg.y !== -9999) { ox = arg.x; oy = arg.y; }
else if (arg.toCol !== -9999 && arg.toRow !== -9999) { ox = (arg.toCol + 0.5) * gs; oy = (arg.toRow + 0.5) * gs; }
else { const t = scene.tokens.get(wf.token?.document?.id ?? wf.token?.id ?? ""); if (!t) throw new Error("SOURCE_TOKEN_NOT_FOUND"); ox = t.x + t.width * gs / 2; oy = t.y + t.height * gs / 2; }
const previews = game.dnd5e.canvas.AbilityTemplate.fromActivity(act, { x: ox, y: oy, direction: arg.direction });
if (!previews || !previews.length) throw new Error("NO_TEMPLATE_PREVIEW");
const tdocs = await scene.createEmbeddedDocuments("MeasuredTemplate", previews.map(pv => pv.document.toObject()));
const ok = await wf.processPlacedTemplates(tdocs, act);
return { placed: true, processed: ok, origin: { x: ox, y: oy }, templateIds: tdocs.map(d => d.id), targets: [...(wf.targets || [])].map(t => t.name) };
'@
try { $place = Invoke-DeputyJs ("arg = $placeArg;`n" + $placeJs) 30000 } catch { Write-Output ("PLACE_FAILED: " + $_.Exception.Message + " — 先回读世界状态（可能有模板/workflow 挂起），不要重放"); exit 5 }
Write-Output ("PLACED templates={0} targets=[{1}]" -f (@($place.templateIds).Count), ((@($place.targets)) -join ', '))

# 8) 轮询完成
$deadline = (Get-Date).AddMilliseconds($TimeoutMs)
while ((Get-Date) -lt $deadline) {
  $probe = Invoke-DeputyJs $probeJs 30000
  if ($probe.state -in @('Completed', 'Abort')) { break }
  Start-Sleep -Milliseconds 700
}
Write-Output ("WORKFLOW-FINAL state={0} suspended={1}" -f $probe.state, $probe.suspended)

# 9) 阶段 C：收集结果
$collectJs = @'
const init = globalThis.__deputyTplInit || {};
const wf = globalThis.__deputyTplWf;
const scene = canvas.scene;
const hpAfter = {};
for (const t of scene.tokens) { const a = t.actor; if (a) hpAfter[t.id] = { name: t.name, hp: Number(a.system?.attributes?.hp?.value ?? NaN) }; }
const hpChanges = [];
for (const id of Object.keys(init.hpBefore || {})) { if (hpAfter[id] && init.hpBefore[id].hp !== hpAfter[id].hp) hpChanges.push({ tokenId: id, name: hpAfter[id].name, before: init.hpBefore[id].hp, after: hpAfter[id].hp }); }
const tokenDoc = scene.tokens.get(arg.tokenId); const actor = tokenDoc?.actor;
const slotAfter = actor?.system?.spells ? Object.fromEntries(Object.entries(actor.system.spells).filter(([k]) => /^spell\d/.test(k)).map(([k, v]) => [k, v.value])) : null;
const nm = game.messages.contents.filter(m => !(init.beforeIds || []).includes(m.id));
return {
  state: wf ? wf.nameForState(wf.currentAction) : null, completed: wf?.currentAction === wf?.WorkflowState_Completed, aborted: wf?.currentAction === wf?.WorkflowState_Abort,
  targets: [...(wf?.targets || [])].map(t => t.name), failedSaves: [...(wf?.failedSaves || [])].map(t => t.name), hpChanges,
  slotBefore: init.slotBefore, slotAfter, pOutcome: globalThis.__deputyTplPOutcome || "pending",
  newMessages: nm.map(m => ({ id: m.id, type: m.flags?.["midi-qol"]?.messageType ?? null, text: String(m.content ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 200) })),
  templatesLeft: scene.templates.size, cardId: init.cardId || null
};
'@
$r = Invoke-DeputyJs ("arg = " + $startArg + ";`n" + $collectJs) 30000
Write-Output ("WORKFLOW state={0} completed={1} p={2}" -f $r.state, $r.completed, $r.pOutcome)
foreach ($c in @($r.hpChanges)) { Write-Output ("  HP {0} {1}->{2}" -f $c.name, $c.before, $c.after) }
if ($r.targets -and @($r.targets).Count -gt 0) { Write-Output ("  TARGETS " + (@($r.targets) -join ', ')) }
if ($r.failedSaves -and @($r.failedSaves).Count -gt 0) { Write-Output ("  FAILED-SAVES " + (@($r.failedSaves) -join ', ')) }
if ($r.slotBefore -and $r.slotAfter) { $d = @(); foreach ($k in $r.slotAfter.PSObject.Properties.Name) { if ($r.slotBefore.$k -ne $r.slotAfter.$k) { $d += "$k $($r.slotBefore.$k)->$($r.slotAfter.$k)" } }; if ($d.Count -gt 0) { Write-Output ("  SLOTS " + ($d -join ', ')) } }
if (-not $r.completed) {
  if ($r.aborted) { Write-Output "ABORTED — 未完成结算"; exit 1 }
  Write-Output ("INCOMPLETE — 工作流仍停在 {0}；模板已放。禁止重放；先读状态与 workflow，再决定手动处理。" -f $r.state)
  exit 5
}

# 10) 记账本（同 fvtt-deputy-action.ps1）
$kind = if ($Cost -eq 'none') { 'manual' } else { $Cost }
$detailStr = ($Detail + ' ' + (($r.hpChanges | ForEach-Object { "$($_.name) hp $($_.before)->$($_.after)" }) -join '; ')).Trim()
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
$script:DeputyWithLib = $true
$d2 = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
$script:DeputyWithLib = $false
Save-DeputyLedgerMirror $d2.ledger | Out-Null
if ($d2.defeatSync -and @($d2.defeatSync).Count -gt 0) { Write-Output ("DEFEAT-SYNC " + (@($d2.defeatSync) | ForEach-Object { "$($_.name) hp=$($_.hp) defeated=$($_.defeated)" }) -join '; ') }
Write-Output (Format-DeputyLedger $d2.ledger)
exit 0
