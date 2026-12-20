const op = String(arg.op || '');

if (op === 'resolve') {
  const t = D.tokenOf(arg.tokenId);
  const a = t.actor;
  const out = [];
  for (const it of a.items?.contents ?? []) {
    if (arg.itemId && it.id !== arg.itemId) continue;
    if (arg.itemName && !String(it.name).toLowerCase().includes(String(arg.itemName).toLowerCase())) continue;
    const liveActs = it.system?.activities;
    let obj = {};
    try {
      obj = liveActs?.toObject ? liveActs.toObject() : {};
    } catch { /* ignore */ }
    for (const ad of Object.values(obj)) {
      if (arg.activityId && ad._id !== arg.activityId) continue;
      if (arg.activityKind && ad.type !== arg.activityKind) continue;
      const liveAct = liveActs?.get ? liveActs.get(ad._id) : null;
      out.push({
        itemId: it.id,
        itemName: it.name,
        activityId: ad._id,
        activityName: ad.name || liveAct?.name || ad.type || '',
        type: ad.type,
        activation: ad.activation?.type || null
      });
    }
  }
  return { token: { id: t.id, name: t.name, actorType: a.type }, candidates: out };
}

if (op === 'recordOnly') {
  const c = D.combatOrThrow(arg.battleId);
  const l = await D.load(c);
  if (arg.kind !== 'manual') {
    D.spend(l, arg.tokenId, arg.kind, arg.amount, !!arg.force);
  }
  const e = l.combatants[arg.tokenId];
  D.ev(l, {
    kind: arg.kind,
    tokenId: arg.tokenId,
    name: e?.name,
    label: arg.label,
    detail: arg.detail,
    cost: arg.kind,
    costAmount: arg.amount
  });
  await D.save(c, l);
  return { ledger: l };
}

if (op === 'cond') {
  const a = D.tokenOf(arg.tokenId);
  const b = D.tokenOf(arg.targetId);
  const st = (t) => Array.from(t.actor?.statuses || []);
  const gs = canvas.grid.size;
  const cc = (d) => ({ x: d.x + (d.width * gs) / 2, y: d.y + (d.height * gs) / 2 });
  const dist = canvas.grid.measurePath([cc(a.document), cc(b.document)]).distance;
  return { attacker: st(a), target: st(b), dist, targetName: b.name };
}

if (op === 'precheck') {
  const c = D.combatOrThrow(arg.battleId);
  const l = await D.load(c);
  const b = D.budget(l, arg.tokenId, arg.kind);
  if (b.max <= 0) throw new Error('NO_BUDGET ' + arg.kind + ' max=' + b.max);
  const after = b.used + Number(arg.amount);
  if (after > b.max + 1e-6 && !arg.force) {
    throw new Error(`BUDGET_EXCEEDED ${arg.kind} ${b.used}+${arg.amount}>${b.max}`);
  }
  return { used: b.used, max: b.max };
}

if (op === 'commit') {
  const c = D.combatOrThrow(arg.battleId);
  const l = await D.load(c);
  let res = null;
  if (arg.kind !== 'manual') {
    res = D.spend(l, arg.tokenId, arg.kind === 'mythic' ? 'legendary' : arg.kind, arg.amount, !!arg.force);
  }
  const e = l.combatants[arg.tokenId];
  D.ev(l, {
    kind: arg.kind,
    tokenId: arg.tokenId,
    name: e?.name,
    label: arg.label,
    detail: arg.detail,
    cost: arg.kind,
    costAmount: arg.amount,
    after: res
  });
  const changedDef = await D.syncDefeated(c, {});
  if (changedDef.length) {
    D.ev(l, { kind: 'defeat-sync', label: '0HP 同步 defeated', detail: JSON.stringify(changedDef).slice(0, 800) });
  }
  await D.save(c, l);
  return { ledger: l, defeatSync: changedDef };
}

if (op === 'indeterminate') {
  const c = D.combatOrThrow(arg.battleId);
  const l = await D.load(c);
  D.ev(l, {
    kind: 'indeterminate',
    tokenId: arg.tokenId,
    name: l.combatants[arg.tokenId]?.name,
    label: arg.label,
    detail: arg.detail
  });
  await D.save(c, l);
  return { ledger: l };
}

throw new Error('UNKNOWN_ACTION_OP ' + op);
