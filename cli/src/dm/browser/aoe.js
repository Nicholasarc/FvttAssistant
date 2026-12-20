function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
const srcToken = D.tokenOf(arg.sourceTokenId);
const srcActor = srcToken.actor;
const item =
  srcActor.items.find((i) => i.name === arg.itemName) ||
  srcActor.items.find((i) => String(i.name).toLowerCase().includes(String(arg.itemName).toLowerCase()));
if (!item) throw new Error('ITEM_NOT_FOUND ' + arg.itemName);
const liveActs = Array.from(item.system.activities.values());
let act = null;
for (const a of liveActs) {
  if (arg.activityId && a.id !== arg.activityId) continue;
  if (a.type === 'save') {
    act = a;
    break;
  }
}
if (!act) throw new Error('NO_SAVE_ACTIVITY ' + arg.itemName);

const ability = (arg.saveAbility || D.arr(act.save?.ability)[0] || 'dex').toLowerCase();
const dc = arg.dc ? Number(arg.dc) : Number(act.save?.dc?.value ?? 0);
if (!(dc > 0)) throw new Error('DC_NOT_READABLE — 用 --dc 指定');

let formula = String(arg.damage || '').trim();
let dtype = String(arg.damageType || '').trim();
const parts = D.arr(act.damage?.parts);
if (!formula) {
  const fs = [];
  for (const p of parts) {
    const n = Number(p.number);
    const d = Number(p.denomination);
    if (!n || !d) continue;
    let f = `${n}d${d}`;
    const b = String(p.bonus ?? '').trim();
    if (b) {
      if (/^[+-]?\d+$/.test(b)) f += b.startsWith('-') ? b : '+' + b;
      else throw new Error('DAMAGE_BONUS_NOT_STATIC ' + b + ' — 用 --damage 指定');
    }
    fs.push(f);
    if (!dtype) {
      const ts = D.arr(p.types);
      if (ts.length) dtype = String(ts[0]);
    }
  }
  formula = fs.join(' + ');
}
if (!formula) throw new Error('DAMAGE_FORMULA_EMPTY — 用 --damage 指定');
if (!dtype) throw new Error('DAMAGE_TYPE_EMPTY — 用 --damage-type 指定（如 fire）');
const onSave = String(act.damage?.onSave ?? 'none').toLowerCase();
const halfApplies = arg.halfOnSave ? true : onSave === 'half';

if (game.combat && arg.cost && arg.cost !== 'none') {
  const l0 = await D.load(game.combat);
  const b = D.budget(l0, arg.sourceTokenId, arg.cost);
  if (b.max <= 0) throw new Error('NO_BUDGET ' + arg.cost);
  if (b.used + 1 > b.max + 1e-6) throw new Error(`BUDGET_EXCEEDED ${arg.cost} ${b.used}+1>${b.max}`);
}
const targets = [];
for (const tid of arg.targets) {
  const t = D.tokenOf(tid);
  targets.push({ token: t, actor: t.actor });
}
if (!targets.length) throw new Error('NO_TARGETS');

if (arg.dryRun) {
  return {
    dryRun: true,
    source: srcToken.name,
    item: item.name,
    activity: act.name,
    ability,
    dc,
    formula,
    dtype,
    halfOnSave: halfApplies,
    targets: targets.map((x) => x.token.name)
  };
}

const dmgRoll = await new Roll(formula).evaluate();
const total = Math.floor(Number(dmgRoll.total));
const results = [];
for (const { token, actor } of targets) {
  const ab = actor.system.abilities?.[ability];
  let mod = ab?.save?.value ?? ab?.save ?? 0;
  if (mod && typeof mod === 'object') mod = mod.value ?? mod.total ?? 0;
  mod = Number(mod) || 0;
  const sv = await new Roll('1d20 + @mod', { mod }).evaluate();
  const nat = sv.dice?.[0]?.results?.[0]?.result ?? null;
  const success = sv.total >= dc;
  const hp0 = actor.system.attributes.hp || {};
  const before = { hp: Number(hp0.value ?? 0), max: Number(hp0.max ?? 0), temp: Number(hp0.temp ?? 0) };
  let taken = success ? (halfApplies ? Math.floor(total / 2) : 0) : total;
  let skipped = false;
  if (before.hp <= 0) {
    taken = 0;
    skipped = true;
  }
  let applyError = null;
  if (taken > 0) {
    try {
      await actor.applyDamage([{ value: taken, type: dtype }]);
    } catch (e) {
      applyError = String(e?.message || e);
    }
  }
  const hp1 = actor.system.attributes.hp || {};
  const after = { hp: Number(hp1.value ?? 0), max: Number(hp1.max ?? 0), temp: Number(hp1.temp ?? 0) };
  results.push({
    tokenId: token.id,
    name: token.name,
    save: { ability, mod, nat, total: sv.total, dc, success },
    damage: { rolled: total, taken, type: dtype, skipped },
    hp: { before, after },
    applyError
  });
}

const rowsHtml = results
  .map(
    (r) =>
      `<li><b>${esc(r.name)}</b>：${r.save.ability.toUpperCase()} 豁免 d20=${r.save.nat}${r.save.mod >= 0 ? '+' : ''}${r.save.mod} → <b>${r.save.total}</b> vs DC ${dc} → <b>${r.save.success ? '成功' : '失败'}</b>；受 <b>${r.damage.taken}</b> ${esc(dtype)} 伤害${r.damage.skipped ? '（已 0 HP，跳过）' : ''}；HP ${r.hp.before.hp}→${r.hp.after.hp}${r.hp.before.temp || r.hp.after.temp ? `（临时 ${r.hp.before.temp}→${r.hp.after.temp}）` : ''}</li>`
  )
  .join('');
const html = `<div class="fvtt-deputy-aoe"><h3>${esc(srcToken.name)} · ${esc(item.name)}（范围豁免结算）</h3><p>DC ${dc} ${ability.toUpperCase()} 豁免 ｜ 伤害 ${esc(dmgRoll.formula)} = <b>${total}</b> ${esc(dtype)} ｜ 豁免成功${halfApplies ? '半伤' : '免伤'}</p><ul>${rowsHtml}</ul><p style="font-size:11px;opacity:.65">副 DM 手动结算 · fvtt-dm aoe（未走 midi 模板自动化）</p></div>`;
let chatId = null;
try {
  const msg = await ChatMessage.create({ speaker: { alias: `${srcToken.name} · ${item.name}` }, content: html });
  chatId = msg?.id ?? null;
} catch { /* ignore */ }

let ledgerNote = null;
let fullLedger = null;
let defeatSync = [];
if (game.combat) {
  const c = D.combatOrThrow(game.combat.id);
  const l = await D.load(c);
  if (arg.cost && arg.cost !== 'none') {
    try {
      D.spend(l, arg.sourceTokenId, arg.cost, 1, false);
    } catch (e) {
      ledgerNote = 'SPEND_FAILED_AFTER_DAMAGE: ' + String(e.message || e);
    }
  }
  const detail =
    `DC${dc} ${ability} | ${total} ${dtype} | ` +
    results.map((r) => `${r.name}:${r.save.total}${r.save.success ? '✓' : '✗'}(${r.hp.before.hp}→${r.hp.after.hp})`).join('; ');
  D.ev(l, {
    kind: 'aoe-save',
    tokenId: arg.sourceTokenId,
    name: srcToken.name,
    label: item.name + (arg.cost && arg.cost !== 'none' ? ' [' + arg.cost + ']' : ''),
    detail: detail.slice(0, 1200),
    cost: arg.cost && arg.cost !== 'none' ? arg.cost : null,
    costAmount: arg.cost && arg.cost !== 'none' ? 1 : 0
  });
  if (ledgerNote) {
    D.ev(l, { kind: 'error', tokenId: arg.sourceTokenId, name: srcToken.name, label: ledgerNote.slice(0, 1200), detail: '' });
  }
  defeatSync = await D.syncDefeated(c, {});
  if (defeatSync.length) {
    D.ev(l, { kind: 'defeat-sync', label: '0HP 同步 defeated', detail: JSON.stringify(defeatSync).slice(0, 800) });
  }
  await D.save(c, l);
  fullLedger = l;
}

return {
  source: srcToken.name,
  item: item.name,
  activity: act.name,
  ability,
  dc,
  damage: { formula: dmgRoll.formula, total, type: dtype, halfOnSave: halfApplies },
  results,
  chatId,
  ledgerNote,
  defeatSync,
  ledger: fullLedger
};
