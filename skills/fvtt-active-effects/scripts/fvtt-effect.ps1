#requires -Version 7
<#
  FVTT ActiveEffect 工具箱（dnd5e + DAE + midi-qol）
  用法:
    fvtt-effect.ps1 -Action list  -TokenId <id>                 # 列出 token 的 actor 上的 effects
    fvtt-effect.ps1 -Action list  -TokenId <id> -ItemName "Shield"   # 列出某个 item 自带的 effects
    fvtt-effect.ps1 -Action show  -TokenId <id> -EffectId <id>（或 -EffectName "名字"）
    fvtt-effect.ps1 -Action create -TokenId <id> -EffectFile templates\advantage-attack.json [-DryRun]
    fvtt-effect.ps1 -Action delete -TokenId <id> -EffectId <id>（或 -EffectName "名字"）
  说明:
    - 默认挂在 token 的 actor 上（unlinked token 改的是该 token 的合成 actor，不动世界 Actor）。
    - -ItemName 时操作该 item 的 effects（可配合 transfer 等字段）。
    - create 会拿 data.changes[].key 去 DAE 的 allValidSpecKeys 里校验并打印 unknownKeys（不阻止；-Force 只是不再提示）。
    - changes 形如 [{"key":"flags.midi-qol.advantage.attack.all","mode":0,"value":"true"}]，mode 见 CONST.ACTIVE_EFFECT_MODES（CUSTOM=0, MULTIPLY=1, ADD=2, DOWNGRADE=3, UPGRADE=4, OVERRIDE=5）。
    - 修改世界数据前请取得用户当次确认；建议先在临时 token 上验证。
#>
param(
  [Parameter(Mandatory = $true)][ValidateSet('list', 'show', 'create', 'delete')][string]$Action,
  [Parameter(Mandatory = $true)][string]$TokenId,
  [string]$ItemName = '',
  [string]$EffectFile = '',
  [string]$EffectId = '',
  [string]$EffectName = '',
  [switch]$DryRun,
  [switch]$Force,
  [int]$TimeoutMs = 60000
)
. (Join-Path $PSScriptRoot '..\..\fvtt-deputy-dm\scripts\deputy-common.ps1')
$script:DeputyWithLib = $true

$effectData = $null
if ($Action -eq 'create') {
  if (-not $EffectFile) { Write-Output 'need -EffectFile <json>'; exit 2 }
  $effectData = Get-Content -Raw -LiteralPath (Resolve-Path -LiteralPath $EffectFile).Path | ConvertFrom-Json -AsHashtable
}
$argObj = @{ action = $Action; tokenId = $TokenId; itemName = $ItemName; effectId = $EffectId; effectName = $EffectName; effect = $effectData; dryRun = [bool]$DryRun }
$js = @'
const tok = D.tokenOf(arg.tokenId); const actor = tok.actor; if (!actor) throw new Error("NO_ACTOR " + arg.tokenId);
let parent = actor;
if (arg.itemName) {
  parent = actor.items.find(i => i.name === arg.itemName) || actor.items.find(i => String(i.name).toLowerCase().includes(String(arg.itemName).toLowerCase()));
  if (!parent) throw new Error("ITEM_NOT_FOUND " + arg.itemName);
}
const modeName = m => ({ 0: "CUSTOM", 1: "MULTIPLY", 2: "ADD", 3: "DOWNGRADE", 4: "UPGRADE", 5: "OVERRIDE" }[m] ?? String(m));
const sum = e => ({ id: e.id, name: e.name, disabled: !!e.disabled, changes: (e.changes || []).map(c => ({ key: c.key, mode: c.mode, value: String(c.value).slice(0, 100) })), duration: e.duration ? { rounds: e.duration.rounds, turns: e.duration.turns, seconds: e.duration.seconds } : null, specialDuration: e.flags?.dae?.specialDuration ?? null });
const parentLabel = parent === actor ? ("actor:" + actor.name) : ("item:" + parent.name);

if (arg.action === "list") {
  return { parent: parentLabel, effects: parent.effects.contents.map(sum) };
}
if (arg.action === "show") {
  const e = (arg.effectId && parent.effects.get(arg.effectId)) || (arg.effectName && parent.effects.find(x => x.name === arg.effectName)) || (arg.effectId && parent.effects.find(x => x.id === arg.effectId));
  if (!e) throw new Error("EFFECT_NOT_FOUND");
  return { parent: parentLabel, id: e.id, name: e.name, disabled: e.disabled, changes: e.changes, duration: e.duration, flags: e.flags, transfer: e.transfer, statuses: Array.from(e.statuses || []), origin: e.origin };
}
if (arg.action === "create") {
  const data = arg.effect; if (!data || !data.name || !Array.isArray(data.changes)) throw new Error("effect data needs name and changes[]");
  const valid = game.modules.get("dae")?.api?.allValidSpecKeys ?? null;
  const unknown = valid ? data.changes.map(c => c.key).filter(k => !valid.includes(k)) : [];
  const badMode = data.changes.filter(c => typeof c.mode !== "number" || c.mode < 0 || c.mode > 5).map(c => c.key);
  if (badMode.length) throw new Error("bad change mode for: " + badMode.join(", "));
  if (arg.dryRun) return { dryRun: true, parent: parentLabel, name: data.name, changes: data.changes, unknownKeys: unknown, daeLoaded: !!valid };
  const created = await parent.createEmbeddedDocuments("ActiveEffect", [data]);
  const e = created[0];
  return { created: sum(e), parent: parentLabel, unknownKeys: unknown, inApplied: (actor.appliedEffects || []).some(x => x.id === e.id) };
}
if (arg.action === "delete") {
  const e = (arg.effectId && (parent.effects.get(arg.effectId) || parent.effects.find(x => x.id === arg.effectId))) || (arg.effectName && parent.effects.find(x => x.name === arg.effectName));
  if (!e) throw new Error("EFFECT_NOT_FOUND");
  await parent.deleteEmbeddedDocuments("ActiveEffect", [e.id]);
  return { deleted: { id: e.id, name: e.name }, parent: parentLabel };
}
'@
$d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 20 -Compress) + ";`n" + $js) $TimeoutMs

switch ($Action) {
  'list' {
    Write-Output ("EFFECTS {0} ({1})" -f $d.parent, @($d.effects).Count)
    foreach ($e in @($d.effects)) {
      $dis = if ($e.disabled) { ' DISABLED' } else { '' }
      $sd = if ($e.specialDuration) { " special=" + (@($e.specialDuration) -join ',') } else { '' }
      Write-Output ("  {0} | {1}{2}{3}" -f $e.id, $e.name, $dis, $sd)
      foreach ($c in @($e.changes)) { Write-Output ("      {0} [{1}] = {2}" -f $c.key, $c.mode, $c.value) }
    }
  }
  'show' {
    Write-Output ("EFFECT {0} {1} (parent {2})" -f $d.id, $d.name, $d.parent)
    foreach ($c in @($d.changes)) { Write-Output ("  change {0} mode={1} value={2}" -f $c.key, $c.mode, $c.value) }
    Write-Output ("  flags: " + ($d.flags | ConvertTo-Json -Depth 8 -Compress))
    Write-Output ("  duration: " + ($d.duration | ConvertTo-Json -Depth 4 -Compress))
  }
  'create' {
    if ($d.dryRun) { Write-Output ("DRYRUN create {0} ({1}) changes={2} unknownKeys={3} daeLoaded={4}" -f $d.name, $d.parent, @($d.changes).Count, (@($d.unknownKeys) -join ','), $d.daeLoaded); exit 0 }
    Write-Output ("CREATED effect {0} '{1}' on {2} applied={3}" -f $d.created.id, $d.created.name, $d.parent, $d.inApplied)
    foreach ($c in @($d.created.changes)) { Write-Output ("  {0} [{1}] = {2}" -f $c.key, $c.mode, $c.value) }
    if (@($d.unknownKeys).Count -gt 0) { Write-Output ("  WARN unknownKeys (不在 DAE allValidSpecKeys): " + (@($d.unknownKeys) -join ', ')) }
  }
  'delete' {
    Write-Output ("DELETED effect {0} '{1}'" -f $d.deleted.id, $d.deleted.name)
  }
}
