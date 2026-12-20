const c = D.combatOrThrow(arg.battleId);
const action = String(arg.action || 'show');

if (action === 'show') {
  const l = await D.load(c);
  return { ledger: l };
}

if (action === 'init') {
  const l = await D.load(c, { overrides: arg.overrides || undefined });
  if (!l.events.some((e) => e.kind === 'ledger-init')) {
    D.ev(l, { kind: 'ledger-init', label: '账本建立', detail: JSON.stringify(D.summary(l)) });
  }
  await D.save(c, l);
  return { ledger: l };
}

if (action === 'spend') {
  const l = await D.load(c);
  const res = D.spend(l, arg.tokenId, arg.kind, arg.amount, !!arg.force);
  const e = l.combatants[arg.tokenId];
  D.ev(l, {
    kind: arg.kind,
    tokenId: arg.tokenId,
    name: e.name,
    label: arg.label,
    detail: arg.detail,
    cost: arg.kind,
    costAmount: arg.amount,
    after: res
  });
  await D.save(c, l);
  return { ledger: l, after: res };
}

if (action === 'record') {
  const l = await D.load(c);
  const e = l.combatants[arg.tokenId] || { name: arg.tokenId };
  D.ev(l, {
    kind: arg.kind,
    tokenId: arg.tokenId,
    name: e.name,
    label: arg.label,
    detail: arg.detail
  });
  await D.save(c, l);
  return { ledger: l };
}

if (action === 'override') {
  const l = await D.load(c, { overrides: arg.overrides || undefined });
  D.ev(l, { kind: 'override', label: '预算覆盖', detail: JSON.stringify(arg.overrides) });
  await D.save(c, l);
  return { ledger: l };
}

if (action === 'sync') {
  const changed = await D.syncDefeated(c, {});
  const l = await D.load(c);
  if (changed.length) {
    D.ev(l, { kind: 'defeat-sync', label: '0HP 同步 defeated', detail: JSON.stringify(changed).slice(0, 800) });
  }
  await D.save(c, l);
  return { changed, ledger: l };
}

if (action === 'reconcile') {
  const l = await D.load(c);
  const changed = [];
  for (const cb of c.combatants?.contents ?? []) {
    const t = canvas.tokens.get(cb.tokenId);
    const a = t?.actor;
    if (!a) continue;
    const e = l.combatants[cb.tokenId];
    if (!e) continue;
    let actFlag = null;
    try {
      const af = a.flags?.['midi-qol']?.actions;
      if (af && typeof af.action === 'boolean') actFlag = af.action;
    } catch { /* ignore */ }
    let usedB = null;
    let usedR = null;
    try { usedB = typeof MidiQOL !== 'undefined' && MidiQOL?.hasUsedBonusAction ? !!MidiQOL.hasUsedBonusAction(a) : null; } catch { /* ignore */ }
    try { usedR = typeof MidiQOL !== 'undefined' && MidiQOL?.hasUsedReaction ? !!MidiQOL.hasUsedReaction(a) : null; } catch { /* ignore */ }
    const add = [];
    if (actFlag === true && e.state.actionUsed < 1) { e.state.actionUsed = 1; add.push('action'); }
    if (usedB === true && e.state.bonusUsed < 1) { e.state.bonusUsed = 1; add.push('bonus'); }
    if (usedR === true && e.state.reactionUsed < 1) { e.state.reactionUsed = 1; add.push('reaction'); }
    if (add.length) changed.push({ tokenId: cb.tokenId, name: e.name, fields: add });
  }
  if (changed.length) {
    D.ev(l, { kind: 'reconcile', label: '从 midi 标志回填动作经济', detail: JSON.stringify(changed).slice(0, 800) });
  }
  await D.save(c, l);
  return { changed, ledger: l };
}

if (action === 'journal') {
  const l = await D.load(c);
  const esc = (s) => String(s ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const rows = Object.values(l.combatants)
    .map(
      (e) =>
        `<tr><td>${esc(e.name)}</td><td>${e.state.actionUsed}/${e.max.action}</td><td>${e.state.bonusUsed}/${e.max.bonus}</td><td>${e.state.reactionUsed}/${e.max.reaction}</td><td>${e.state.movementUsedFt}/${e.max.movementFt}</td><td>${e.state.legendaryUsed}/${e.max.legendary}</td><td>${e.state.lrUsed}/${e.max.legendaryResistance}</td><td>${e.max.lair ? (e.state.lairRound === l.round ? e.state.lairUsed : 0) + '/' + e.max.lair : '-'}</td></tr>`
    )
    .join('');
  const evs = l.events
    .slice(-120)
    .map(
      (x) =>
        `<tr><td>${esc(x.at)}</td><td>R${x.round}i${x.turnIndex}</td><td>${esc(x.name ?? '')}</td><td>${esc(x.kind)}</td><td>${esc(x.label ?? '')}</td><td>${esc(x.detail ?? '')}</td></tr>`
    )
    .join('');
  const html = `<h2>副 DM 战斗账本</h2><p>battleId: <b>${esc(l.battleId)}</b> ｜ R${l.round} i${l.turnIndex} ｜ 更新 ${esc(l.updatedAt)}</p><table border="1"><thead><tr><th>角色</th><th>动作</th><th>附赠</th><th>反应</th><th>移动(ft)</th><th>传奇点</th><th>传奇抗性(总)</th><th>巢穴/轮</th></tr></thead><tbody>${rows}</tbody></table><h3>事件（最近 120 条）</h3><table border="1"><thead><tr><th>时间</th><th>回合</th><th>角色</th><th>类型</th><th>事项</th><th>详情</th></tr></thead><tbody>${evs}</tbody></table>`;
  let j = game.journal.find((jj) => jj.getFlag('world', 'deputyLedgerJournal') === c.id);
  if (!j) {
    j = await JournalEntry.create({
      name: '【副DM】战斗账本 ' + l.battleId,
      ownership: { default: 0 },
      pages: [{ name: '账本', type: 'text', text: { format: 1, content: html } }],
      flags: { world: { deputyLedgerJournal: c.id } }
    });
  } else {
    await j.pages[0].update({ 'text.content': html });
  }
  l.journalId = j.id;
  await D.save(c, l);
  return { ledger: l, journalId: j.id };
}

throw new Error('UNKNOWN_LEDGER_ACTION ' + action);
