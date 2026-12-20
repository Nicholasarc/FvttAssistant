function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}
const out = { mode: arg.mode, ledger: null };
let token = null;
let actor = null;
if (arg.tokenId) {
  token = D.tokenOf(arg.tokenId);
  actor = token.actor;
}
const hpSnap = () => {
  const hp = actor.system.attributes.hp || {};
  return { hp: Number(hp.value ?? 0), max: Number(hp.max ?? 0), temp: Number(hp.temp ?? 0) };
};

if (arg.mode === 'damage') {
  if (!actor) throw new Error('need --token');
  if (!arg.formula) throw new Error('need --formula');
  if (!arg.damageType) throw new Error('need --damage-type');
  const r = await new Roll(arg.formula).evaluate();
  const before = hpSnap();
  await actor.applyDamage([{ value: Math.floor(Number(r.total)), type: arg.damageType }]);
  out.roll = { formula: r.formula, total: Math.floor(Number(r.total)), type: arg.damageType };
  out.before = before;
  out.after = hpSnap();
  out.summary = `伤害 ${r.formula}=${Math.floor(Number(r.total))} ${arg.damageType}：${token.name} HP ${before.hp}→${out.after.hp}${before.temp || out.after.temp ? `（临时 ${before.temp}→${out.after.temp}）` : ''}`;
} else if (arg.mode === 'heal' || arg.mode === 'temp' || arg.mode === 'set-hp') {
  if (!actor) throw new Error('need --token');
  const before = hpSnap();
  const amount = Math.floor(Number(arg.amount || 0));
  if (arg.mode === 'heal') {
    await actor.update({ 'system.attributes.hp.value': Math.min(before.max, before.hp + amount) });
  } else if (arg.mode === 'temp') {
    await actor.update({ 'system.attributes.hp.temp': amount });
  } else {
    await actor.update({ 'system.attributes.hp.value': Math.max(0, Math.min(before.max, amount)) });
  }
  out.before = before;
  out.after = hpSnap();
  out.summary = `${arg.mode} ${amount}：${token.name} HP ${before.hp}→${out.after.hp} temp ${before.temp}→${out.after.temp}`;
} else if (arg.mode === 'consume') {
  if (!actor) throw new Error('need --token');
  if (arg.resource) {
    const key = String(arg.resource);
    const propPath = key.startsWith('system.') ? key : key.includes('.') ? key : `system.spells.${key}.value`;
    const cur = foundry.utils.getProperty(actor, propPath);
    if (cur === undefined) throw new Error('RESOURCE_NOT_FOUND ' + propPath);
    const after = Math.max(0, Number(cur) - Number(arg.amount || 1));
    await actor.update({ [propPath]: after });
    out.resource = { path: propPath, before: cur, after };
    out.summary = `资源 ${propPath}: ${cur}→${after}（${token.name}）`;
  } else if (arg.itemName) {
    const it =
      actor.items.find((i) => i.name === arg.itemName) ||
      actor.items.find((i) => String(i.name).toLowerCase().includes(String(arg.itemName).toLowerCase()));
    if (!it) throw new Error('ITEM_NOT_FOUND ' + arg.itemName);
    const uses = it.system?.uses;
    if (!uses) throw new Error('ITEM_HAS_NO_USES ' + it.name);
    const before = Number(uses.value ?? 0);
    const max = Number(uses.max ?? 0);
    const after = Math.max(0, before - Number(arg.amount || 1));
    await it.update({ 'system.uses.spent': Math.max(0, max - after) });
    out.resource = { item: it.name, itemId: it.id, before, after, max };
    out.summary = `消耗 ${it.name}: ${before}→${after}/${max}（${token.name}）`;
  } else {
    throw new Error('need --resource <spell1> or --item <item>');
  }
} else if (arg.mode === 'condition') {
  if (!actor) throw new Error('need --token');
  const apply = [];
  const all = CONFIG.statusEffects || [];
  const resolveCond = (want) => {
    const e = all.find((x) => x.id === want || x.name === want || x.label === want);
    if (!e) throw new Error('UNKNOWN_CONDITION ' + want);
    return e.id;
  };
  for (const want of arg.add || []) apply.push({ id: resolveCond(want), active: true });
  for (const want of arg.remove || []) apply.push({ id: resolveCond(want), active: false });
  for (const x of apply) await actor.toggleStatusEffect(x.id, { active: x.active });
  out.statuses = Array.from(actor.statuses || []);
  out.summary = `条件：${token.name} → [${out.statuses.join(',')}]`;
} else if (arg.mode === 'deathsave') {
  if (!actor) throw new Error('need --token');
  const before = { death: { ...(actor.system.attributes.death || {}) }, hp: hpSnap() };
  let result = null;
  if (typeof actor.rollDeathSave === 'function') {
    result = await actor.rollDeathSave({});
  } else {
    throw new Error('rollDeathSave unavailable');
  }
  const after = { death: { ...(actor.system.attributes.death || {}) }, hp: hpSnap() };
  out.before = before;
  out.after = after;
  out.resultType = typeof result;
  out.summary = `死亡豁免：${token.name} HP ${before.hp.hp}→${after.hp.hp} 成功 ${before.death.success}→${after.death.success} 失败 ${before.death.failure}→${after.death.failure}`;
} else if (arg.mode === 'chat') {
  if (!arg.text) throw new Error('need --text');
  const msg = await ChatMessage.create({
    speaker: { alias: token ? token.name : arg.label || '副DM' },
    content: `<p>${esc(arg.text)}</p>`
  });
  out.chatId = msg?.id ?? null;
  out.summary = 'chat ' + (out.chatId || '');
} else {
  throw new Error('UNKNOWN_MANUAL_MODE ' + arg.mode);
}

if (game.combat) {
  const c = game.combat;
  const l = await D.load(c);
  D.ev(l, {
    kind: 'manual-' + arg.mode,
    tokenId: arg.tokenId || null,
    name: token ? token.name : null,
    label: arg.label || String(out.summary || '').slice(0, 80),
    detail: ((arg.detail || '') + ' ' + (out.summary || '')).trim().slice(0, 1000)
  });
  await D.save(c, l);
  out.ledgerRound = l.round;
  out.ledgerTurn = l.turnIndex;
  out.ledger = l;
}
return out;
