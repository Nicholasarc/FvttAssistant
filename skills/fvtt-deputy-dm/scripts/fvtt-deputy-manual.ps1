#requires -Version 7
<#
  副 DM 手动结算模板（没有 CLI contract 的合法效果用它，全部记账本）
  用法:
    fvtt-deputy-manual.ps1 -Mode damage -TokenId <id> -Formula "2d8" -DamageType radiant [-Label "至圣斩伤害"]
    fvtt-deputy-manual.ps1 -Mode heal -TokenId <id> -Amount 25 [-Label "圣疗"]
    fvtt-deputy-manual.ps1 -Mode temp -TokenId <id> -Amount 10
    fvtt-deputy-manual.ps1 -Mode set-hp -TokenId <id> -Amount 0
    fvtt-deputy-manual.ps1 -Mode consume -TokenId <id> -Resource spell1 -Amount 1      # 法术位 system.spells.<key>
    fvtt-deputy-manual.ps1 -Mode consume -TokenId <id> -ItemName "圣疗" -Amount 1      # item.system.uses
    fvtt-deputy-manual.ps1 -Mode condition -TokenId <id> -Add poisoned,prone -Remove restrained
    fvtt-deputy-manual.ps1 -Mode deathsave -TokenId <id>                                # 原生 actor.rollDeathSave()
    fvtt-deputy-manual.ps1 -Mode chat -Text "..." [-TokenId <id>] [-Label "..."]
  每个模式结束都回读 HP/资源/状态并写入账本事件（kind=manual-<mode>）。
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('damage', 'heal', 'temp', 'set-hp', 'consume', 'condition', 'deathsave', 'chat')][string]$Mode,
  [string]$TokenId = '',
  [double]$Amount = 0,
  [string]$Formula = '',
  [string]$DamageType = '',
  [string]$Resource = '',
  [string]$ItemName = '',
  [string[]]$Add = @(),
  [string[]]$Remove = @(),
  [string]$Text = '',
  [string]$Label = '',
  [string]$Detail = ''
)
. (Join-Path $PSScriptRoot 'deputy-common.ps1')
$script:DeputyWithLib = $true
$Add = @($Add | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
$Remove = @($Remove | ForEach-Object { $_ -split ',' } | Where-Object { $_ })

$argObj = @{ mode = $Mode; tokenId = $TokenId; amount = $Amount; formula = $Formula; damageType = $DamageType; resource = $Resource; itemName = $ItemName; add = @($Add); remove = @($Remove); text = $Text; label = $Label; detail = $Detail }
$js = @'
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch])); }
const out = { mode: arg.mode };
let token = null, actor = null;
if (arg.tokenId) { token = D.tokenOf(arg.tokenId); actor = token.actor; }
const hpSnap = () => { const hp = actor.system.attributes.hp || {}; return { hp: Number(hp.value ?? 0), max: Number(hp.max ?? 0), temp: Number(hp.temp ?? 0) }; };

if (arg.mode === "damage") {
  if (!arg.formula) throw new Error("need -Formula");
  if (!arg.damageType) throw new Error("need -DamageType");
  const r = await new Roll(arg.formula).evaluate();
  const before = hpSnap();
  await actor.applyDamage([{ value: Math.floor(Number(r.total)), type: arg.damageType }]);
  out.roll = { formula: r.formula, total: Math.floor(Number(r.total)), type: arg.damageType };
  out.before = before; out.after = hpSnap();
  out.summary = `伤害 ${r.formula}=${Math.floor(Number(r.total))} ${arg.damageType}：${token.name} HP ${before.hp}→${out.after.hp}${before.temp || out.after.temp ? `（临时 ${before.temp}→${out.after.temp}）` : ""}`;
} else if (arg.mode === "heal" || arg.mode === "temp" || arg.mode === "set-hp") {
  const before = hpSnap();
  let amount = Math.floor(Number(arg.amount || 0));
  if (arg.mode === "heal") { await actor.update({ "system.attributes.hp.value": Math.min(before.max, before.hp + amount) }); }
  else if (arg.mode === "temp") { await actor.update({ "system.attributes.hp.temp": amount }); }
  else { await actor.update({ "system.attributes.hp.value": Math.max(0, Math.min(before.max, amount)) }); }
  out.before = before; out.after = hpSnap();
  out.summary = `${arg.mode} ${amount}：${token.name} HP ${before.hp}→${out.after.hp} temp ${before.temp}→${out.after.temp}`;
} else if (arg.mode === "consume") {
  if (arg.resource) {
    const m = String(arg.resource).match(/^([a-zA-Z0-9]+)\.value$/);
    const key = arg.resource;
    const path = key.startsWith("system.") ? key : (key.includes(".") ? key : `system.spells.${key}.value`);
    const cur = foundry.utils.getProperty(actor, path);
    if (cur === undefined) throw new Error("RESOURCE_NOT_FOUND " + path);
    const after = Math.max(0, Number(cur) - Number(arg.amount || 1));
    await actor.update({ [path]: after });
    out.resource = { path, before: cur, after };
    out.summary = `资源 ${path}: ${cur}→${after}（${token.name}）`;
  } else if (arg.itemName) {
    const it = actor.items.find(i => i.name === arg.itemName) || actor.items.find(i => String(i.name).toLowerCase().includes(String(arg.itemName).toLowerCase()));
    if (!it) throw new Error("ITEM_NOT_FOUND " + arg.itemName);
    const uses = it.system?.uses;
    if (!uses) throw new Error("ITEM_HAS_NO_USES " + it.name);
    const before = Number(uses.value ?? 0);
    const max = Number(uses.max ?? 0);
    const after = Math.max(0, before - Number(arg.amount || 1));
    await it.update({ "system.uses.spent": Math.max(0, max - after) });
    out.resource = { item: it.name, itemId: it.id, before, after, max };
    out.summary = `消耗 ${it.name}: ${before}→${after}/${max}（${token.name}）`;
  } else throw new Error("need -Resource <spell1> or -ItemName <item>");
} else if (arg.mode === "condition") {
  const apply = [];
  const all = CONFIG.statusEffects || [];
  for (const want of [...arg.add, ...arg.remove]) {
    const e = all.find(e => e.id === want || e.name === want || e.label === want);
    if (!e) throw new Error("UNKNOWN_CONDITION " + want);
    apply.push({ id: e.id, active: arg.add.includes(want) });
  }
  for (const x of apply) await actor.toggleStatusEffect(x.id, { active: x.active });
  out.statuses = Array.from(actor.statuses || []);
  out.summary = `条件：${token.name} → [${out.statuses.join(",")}]`;
} else if (arg.mode === "deathsave") {
  const before = { death: { ...actor.system.attributes.death }, hp: hpSnap() };
  let result = null;
  if (typeof actor.rollDeathSave === "function") { result = await actor.rollDeathSave({}); }
  else throw new Error("rollDeathSave unavailable");
  const after = { death: { ...actor.system.attributes.death }, hp: hpSnap() };
  out.before = before; out.after = after; out.resultType = typeof result;
  out.summary = `死亡豁免：${token.name} HP ${before.hp.hp}→${after.hp.hp} 成功 ${before.death.success}→${after.death.success} 失败 ${before.death.failure}→${after.death.failure}`;
} else if (arg.mode === "chat") {
  if (!arg.text) throw new Error("need -Text");
  const msg = await ChatMessage.create({ speaker: { alias: token ? token.name : (arg.label || "副DM") }, content: `<p>${esc(arg.text)}</p>` });
  out.chatId = msg?.id ?? null; out.summary = "chat " + (out.chatId || "");
}

// ledger event
if (game.combat) {
  const c = game.combat;
  const l = await D.load(c);
  D.ev(l, { kind: "manual-" + arg.mode, tokenId: arg.tokenId || null, name: token ? token.name : null, label: arg.label || out.summary.slice(0, 80), detail: ((arg.detail || "") + " " + (out.summary || "")).trim().slice(0, 1000) });
  await D.save(c, l);
  out.ledgerRound = l.round; out.ledgerTurn = l.turnIndex;
}
return out;
'@
$d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js) 120000
if ($d.summary) { Write-Output $d.summary } else { Write-Output ($d | ConvertTo-Json -Depth 5 -Compress) }
if ($d.chatId) { Write-Output ("chat=" + $d.chatId) }
