#requires -Version 7
<#
  副 DM 战斗账本（Combat flag + 本地镜像 + GM Journal 可读版）
  用法:
    fvtt-ledger.ps1 [-Action show] [-BattleId <id>]
    fvtt-ledger.ps1 -Action init [-OverridesFile <json>]   # 建账本；OverridesFile: {"<tokenId>":{"legendary":3,"legendaryResistance":5}}
    fvtt-ledger.ps1 -Action spend -TokenId <id> -Kind action|bonus|reaction|legendary|lair|legendaryResistance|movement -Amount 1 -Label "..." -Detail "..."
    fvtt-ledger.ps1 -Action record -TokenId <id> -Kind <任意> -Label "..." -Detail "..."   # 只记事件不扣预算
    fvtt-ledger.ps1 -Action override -OverridesFile <json>
    fvtt-ledger.ps1 -Action sync        # NPC HP<=0 → combatant.defeated=true
    fvtt-ledger.ps1 -Action journal     # 写/更新 Foundry 内 GM Journal 可读账本
  账本落盘: Combat.flags.world.deputyLedger + <ledgerDir>\<battleId>\ledger.json（ledgerDir 来自 .fvtt-assistant.json）
#>
param(
  [ValidateSet('show', 'init', 'spend', 'record', 'override', 'sync', 'journal', 'reconcile')][string]$Action = 'show',
  [string]$BattleId = '',
  [string]$TokenId = '',
  [ValidateSet('action', 'bonus', 'reaction', 'legendary', 'lair', 'legendaryResistance', 'movement', 'manual', 'other')][string]$Kind = 'manual',
  [double]$Amount = 1,
  [string]$Label = '',
  [string]$Detail = '',
  [switch]$Force,
  [string]$OverridesFile = ''
)
. (Join-Path $PSScriptRoot 'deputy-common.ps1')
$script:DeputyWithLib = $true

$overrides = $null
if ($OverridesFile) { $overrides = Get-Content -Raw -LiteralPath $OverridesFile | ConvertFrom-Json -AsHashtable }

switch ($Action) {
  'show' {
    $js = 'const c = D.combatOrThrow(arg.battleId); const l = await D.load(c); return { ledger: l };'
    $arg = @{ battleId = $BattleId } | ConvertTo-Json -Compress
    $d = Invoke-DeputyJs ("arg = $arg;`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'init' {
    $argObj = @{ battleId = $BattleId; overrides = $overrides }
    $js = 'const c = D.combatOrThrow(arg.battleId); const l = await D.load(c, { overrides: arg.overrides || undefined }); if (!l.events.some(e => e.kind === "ledger-init")) D.ev(l, {kind:"ledger-init", label:"账本建立", detail: JSON.stringify(D.summary(l))}); await D.save(c, l); return { ledger: l };'
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 20 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'spend' {
    if (-not $TokenId -or -not $Label) { Write-Output 'need -TokenId and -Label'; exit 2 }
    $argObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = $Kind; amount = $Amount; label = $Label; detail = $Detail; force = [bool]$Force }
    $js = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
const res = D.spend(l, arg.tokenId, arg.kind, arg.amount, arg.force);
const e = l.combatants[arg.tokenId];
D.ev(l, { kind: arg.kind, tokenId: arg.tokenId, name: e.name, label: arg.label, detail: arg.detail, cost: arg.kind, costAmount: arg.amount, after: res });
await D.save(c, l);
return { ledger: l };
'@
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output ("SPENT {0} x{1}" -f $Kind, $Amount)
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'record' {
    if (-not $TokenId -or -not $Label) { Write-Output 'need -TokenId and -Label'; exit 2 }
    $argObj = @{ battleId = $BattleId; tokenId = $TokenId; kind = $Kind; label = $Label; detail = $Detail }
    $js = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
const e = l.combatants[arg.tokenId] || { name: arg.tokenId };
D.ev(l, { kind: arg.kind, tokenId: arg.tokenId, name: e.name, label: arg.label, detail: arg.detail });
await D.save(c, l);
return { ledger: l };
'@
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'override' {
    if (-not $overrides) { Write-Output 'need -OverridesFile'; exit 2 }
    $argObj = @{ battleId = $BattleId; overrides = $overrides }
    $js = 'const c = D.combatOrThrow(arg.battleId); const l = await D.load(c, { overrides: arg.overrides || undefined }); D.ev(l,{kind:"override",label:"预算覆盖",detail:JSON.stringify(arg.overrides)}); await D.save(c,l); return { ledger: l };'
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 20 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'sync' {
    $argObj = @{ battleId = $BattleId }
    $js = @'
const c = D.combatOrThrow(arg.battleId);
const changed = await D.syncDefeated(c, {});
const l = await D.load(c);
if (changed.length) D.ev(l, { kind: "defeat-sync", label: "0HP 同步 defeated", detail: JSON.stringify(changed).slice(0, 800) });
await D.save(c, l);
return { changed: changed, ledger: l };
'@
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output ("SYNC changed=" + (@($d.changed) | ConvertTo-Json -Compress -Depth 5))
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'reconcile' {
    # 回填：DM/玩家在界面上通过 midi-qol 用掉的动作，会写进 actor.flags["midi-qol"].actions 与 hasUsedBonusAction/hasUsedReaction；
    # 账本只做"补高不补低"（midi 说已用 → 记为已用；midi 说没用但账本已记 → 保留，因为账本可能记的是不支持自动化的手动消耗）。
    $argObj = @{ battleId = $BattleId }
    $js = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
const changed = [];
for (const cb of (c.combatants?.contents ?? [])) {
  const t = canvas.tokens.get(cb.tokenId); const a = t?.actor; if (!a) continue;
  const e = l.combatants[cb.tokenId]; if (!e) continue;
  let actFlag = null;
  try { const af = a.flags?.["midi-qol"]?.actions; if (af && typeof af.action === "boolean") actFlag = af.action; } catch (err) {}
  let usedB = null, usedR = null;
  try { usedB = MidiQOL?.hasUsedBonusAction ? !!MidiQOL.hasUsedBonusAction(a) : null; } catch (err) {}
  try { usedR = MidiQOL?.hasUsedReaction ? !!MidiQOL.hasUsedReaction(a) : null; } catch (err) {}
  const add = [];
  if (actFlag === true && e.state.actionUsed < 1) { e.state.actionUsed = 1; add.push("action"); }
  if (usedB === true && e.state.bonusUsed < 1) { e.state.bonusUsed = 1; add.push("bonus"); }
  if (usedR === true && e.state.reactionUsed < 1) { e.state.reactionUsed = 1; add.push("reaction"); }
  if (add.length) changed.push({ tokenId: cb.tokenId, name: e.name, fields: add });
}
if (changed.length) D.ev(l, { kind: "reconcile", label: "从 midi 标志回填动作经济", detail: JSON.stringify(changed).slice(0, 800) });
await D.save(c, l);
return { changed: changed, ledger: l };
'@
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output ("RECONCILE changed=" + (@($d.changed) | ConvertTo-Json -Compress -Depth 5))
    Write-Output (Format-DeputyLedger $d.ledger)
  }
  'journal' {
    $argObj = @{ battleId = $BattleId }
    $js = @'
const c = D.combatOrThrow(arg.battleId);
const l = await D.load(c);
const esc = s => String(s ?? "").replace(/[&<>]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[ch]));
const rows = Object.values(l.combatants).map(e => `<tr><td>${esc(e.name)}</td><td>${e.state.actionUsed}/${e.max.action}</td><td>${e.state.bonusUsed}/${e.max.bonus}</td><td>${e.state.reactionUsed}/${e.max.reaction}</td><td>${e.state.movementUsedFt}/${e.max.movementFt}</td><td>${e.state.legendaryUsed}/${e.max.legendary}</td><td>${e.state.lrUsed}/${e.max.legendaryResistance}</td><td>${e.max.lair ? (e.state.lairRound === l.round ? e.state.lairUsed : 0) + "/" + e.max.lair : "-"}</td></tr>`).join("");
const evs = l.events.slice(-120).map(x => `<tr><td>${esc(x.at)}</td><td>R${x.round}i${x.turnIndex}</td><td>${esc(x.name ?? "")}</td><td>${esc(x.kind)}</td><td>${esc(x.label ?? "")}</td><td>${esc(x.detail ?? "")}</td></tr>`).join("");
const html = `<h2>副 DM 战斗账本</h2><p>battleId: <b>${esc(l.battleId)}</b> ｜ R${l.round} i${l.turnIndex} ｜ 更新 ${esc(l.updatedAt)}</p><table border="1"><thead><tr><th>角色</th><th>动作</th><th>附赠</th><th>反应</th><th>移动(ft)</th><th>传奇点</th><th>传奇抗性(总)</th><th>巢穴/轮</th></tr></thead><tbody>${rows}</tbody></table><h3>事件（最近 120 条）</h3><table border="1"><thead><tr><th>时间</th><th>回合</th><th>角色</th><th>类型</th><th>事项</th><th>详情</th></tr></thead><tbody>${evs}</tbody></table>`;
let j = game.journal.find(jj => jj.getFlag("world", "deputyLedgerJournal") === c.id);
if (!j) {
  j = await JournalEntry.create({ name: "【副DM】战斗账本 " + l.battleId, pages: [{ name: "账本", type: "text", text: { format: 1, content: html } }], flags: { world: { deputyLedgerJournal: c.id } } });
} else {
  await j.pages[0].update({ "text.content": html });
}
l.journalId = j.id;
await D.save(c, l);
return { ledger: l, journalId: j.id };
'@
    $d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js)
    Save-DeputyLedgerMirror $d.ledger | Out-Null
    Write-Output ("JOURNAL {0}" -f $d.journalId)
  }
}


