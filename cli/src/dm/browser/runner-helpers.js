const op = String(arg.op || '');

if (op === 'move') {
  const id = String(arg.tokenId);
  const to = { x: Number(arg.x), y: Number(arg.y) };
  const scene = canvas.scene;
  const doc0 = scene.tokens.get(id);
  if (!doc0) return { ok: false, moved: false, err: 'token not found' };
  const gs = canvas.grid.size;
  const centerOf = (d) => ({ x: d.x + (d.width * gs) / 2, y: d.y + (d.height * gs) / 2 });
  const from = { x: doc0.x, y: doc0.y };
  const fromCenter = centerOf(doc0);
  let err = null;
  try {
    await scene.updateEmbeddedDocuments('Token', [{ _id: id, x: to.x, y: to.y }]);
  } catch (e) {
    err = String(e?.message || e);
  }
  let d = scene.tokens.get(id);
  for (let i = 0; i < 40; i++) {
    if (d && d.x === to.x && d.y === to.y) break;
    await new Promise((r) => setTimeout(r, 100));
    d = scene.tokens.get(id);
  }
  const moved = !!(d && d.x === to.x && d.y === to.y);
  const c = centerOf(d);
  const refId = arg.refId ? String(arg.refId) : '';
  const rt = refId ? scene.tokens.get(refId) : null;
  const dMove = canvas.grid.measurePath([fromCenter, c]).distance;
  const dRef = rt ? canvas.grid.measurePath([c, centerOf(rt)]).distance : null;
  return { ok: moved, moved, from, to: { x: d.x, y: d.y }, dist: dMove, distToRef: dRef, err };
}

if (op === 'disengage') {
  const id = String(arg.tokenId);
  const t = canvas.tokens.get(id) ?? canvas.scene?.tokens?.get(id);
  if (!t || !t.actor) return { ok: false, error: 'token not found' };
  const actor = t.actor;
  const round = game.combat?.round ?? null;
  const turn = game.combat?.turn ?? null;
  await actor.setFlag('world', 'deputyDisengage', { round, turn });
  const isHidden = Boolean(t.hidden ?? t.document?.hidden);
  const escHtml = (s) => String(s ?? '').replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const label = escHtml(arg.label ? String(arg.label) : '撤离（Disengage）');
  const msgData = {
    speaker: { alias: t.name || 'Combatant' },
    content: `<p><strong>${label}</strong>：本回合移动不引发借机攻击。</p>`,
    flags: { world: { deputyDisengage: true, tokenId: id, hidden: isHidden } }
  };
  if (isHidden) {
    const gmRecipients =
      typeof ChatMessage?.getWhisperRecipients === 'function'
        ? ChatMessage.getWhisperRecipients('GM').map((u) => (typeof u === 'string' ? u : u?.id)).filter(Boolean)
        : (game.users?.contents ?? game.users ?? []).filter((u) => u?.isGM).map((u) => u.id).filter(Boolean);
    msgData.whisper = gmRecipients.length ? gmRecipients : [game.user?.id].filter(Boolean);
  }
  await ChatMessage.create(msgData);
  return { ok: true, flag: 'disengaged', hidden: isHidden, whispered: Boolean(msgData.whisper) };
}

if (op === 'post') {
  const floor = Number(arg.floor || 0);
  const source = String(arg.source || '');
  const c = game.combat;
  const msgs = (game.messages?.contents ?? [])
    .filter((m) => m.timestamp >= floor && m.speaker?.token === source && m.flags?.['midi-qol']?.messageType === 'attack')
    .map((m) => {
      const f = m.flags['midi-qol'];
      return {
        id: m.id,
        d20: f.d20AttackRoll,
        total: f.attackRoll?.total ?? null,
        isHit: f.isHit,
        isCritical: f.isCritical,
        rolls: (m.rolls || []).map((x) => ({
          formula: x.formula,
          total: x.total,
          results: x.terms?.filter((t) => t.results).flatMap((t) => t.results.map((y) => y.result))
        }))
      };
    });
  const hps = {};
  for (const t of (c?.combatants?.contents ?? []).map((x) => x.token).filter(Boolean)) {
    if (!t.actor) continue;
    const hp = t.actor.system.attributes.hp || {};
    hps[t.id] = { name: t.name, hp: hp.value, max: hp.max, temp: hp.temp || 0 };
  }
  const defeatSync = c && typeof D !== 'undefined' && typeof D.syncDefeated === 'function'
    ? await D.syncDefeated(c, {})
    : [];
  return {
    round: c?.round ?? null,
    turnIndex: c?.turn ?? null,
    turnTokenId: c?.combatant?.tokenId ?? null,
    turnName: c?.combatant?.name ?? null,
    started: !!c?.started,
    msgs,
    hps,
    defeatSync
  };
}

if (op === 'ledgerSpend') {
  const c = D.combatOrThrow(arg.battle);
  const l = await D.load(c, { noSave: true });
  D.autoRefresh(l, c);
  const e = l.combatants[arg.tokenId];
  if (!e) return { skipped: true };
  const res = D.spend(l, arg.tokenId, arg.kind, arg.amount, true);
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
  return { ok: true, used: res.used, max: res.max, ledger: l };
}

throw new Error('UNKNOWN_RUNNER_OP ' + op);
