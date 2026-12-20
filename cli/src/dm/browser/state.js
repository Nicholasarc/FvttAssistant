const c = game.combat;
if (!c?.active) return { battleId: null };
if (c.scene?.id && canvas.scene?.id && c.scene.id !== canvas.scene.id) {
  throw new Error('WRONG_SCENE');
}
const gs = canvas.grid.size;
const brief = !!arg.brief;
const cIds = new Set((c.combatants?.contents ?? []).filter((cb) => cb.tokenId).map((cb) => cb.tokenId));

function listEffects(actor) {
  const src = Array.isArray(actor?.appliedEffects)
    ? actor.appliedEffects
    : Array.from(actor?.effects?.contents ?? actor?.effects ?? []);
  const out = [];
  for (const e of src) {
    if (!e || e.disabled) continue;
    const sts = e.statuses instanceof Set ? Array.from(e.statuses) : Array.from(e.statuses ?? []);
    const nm = String(e.name ?? '').trim();
    if (!nm) continue;
    if (sts.length === 1 && nm.toLowerCase() === String(sts[0]).toLowerCase()) continue;
    if (!out.includes(nm)) out.push(nm);
  }
  return out;
}

const turnOrder = new Map();
const turnSrc = Array.isArray(c.turns) && c.turns.length > 0 ? c.turns : (c.combatants?.contents ?? []);
for (let i = 0; i < turnSrc.length; i++) {
  const tid = turnSrc[i]?.tokenId;
  if (tid && !turnOrder.has(tid)) turnOrder.set(tid, i);
}

const toks = Array.from(canvas.tokens.placeables)
  .filter((t) => t.actor && cIds.has(t.id))
  .map((t) => {
    const hp = t.actor.system.attributes.hp || {};
    const ac = t.actor.system.attributes.ac || {};
    const doc = t.document;
    const dx = doc.x;
    const dy = doc.y;
    const row = {
      id: t.id,
      name: t.name,
      actorType: t.actor.type ?? null,
      disposition: doc.disposition ?? 0,
      x: dx,
      y: dy,
      cx: dx + (doc.width * gs) / 2,
      cy: dy + (doc.height * gs) / 2,
      col: Math.floor(dx / gs),
      row: Math.floor(dy / gs),
      hp: hp.value,
      max: hp.max,
      temp: hp.temp || 0,
      ac: ac.value ?? null,
      conditions: Array.from(t.actor.statuses || []),
      defeated: t.document.combatant?.defeated ?? null,
      initiative: t.document.combatant?.initiative ?? null,
      turnOrder: turnOrder.has(t.id) ? turnOrder.get(t.id) : 9999
    };
    if (brief) {
      row.effects = listEffects(t.actor);
    }
    return row;
  });
if (brief) {
  toks.sort((a, b) => {
    if (a.turnOrder !== b.turnOrder) return a.turnOrder - b.turnOrder;
    return Number(b.initiative ?? -999) - Number(a.initiative ?? -999);
  });
}
const dist = [];
const full = !!arg.allDistances;
const actorId = c.combatant?.tokenId;
function measure(a, b) {
  dist.push([a.id, b.id, canvas.grid.measurePath([{ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }]).distance]);
}
if (full) {
  for (let i = 0; i < toks.length; i++) {
    for (let j = i + 1; j < toks.length; j++) measure(toks[i], toks[j]);
  }
} else {
  const a = toks.find((t) => t.id === actorId);
  if (a) {
    for (const b of toks) {
      if (b !== a && !b.defeated && b.hp > 0) measure(a, b);
    }
  }
}

let activeDetail = null;
let recentRolls = null;
if (brief) {
  const activePl = actorId ? canvas.tokens.get(actorId) : null;
  const activeActor = activePl?.actor ?? c.combatant?.actor ?? null;
  if (activeActor) {
    const slots = {};
    for (const [k, v] of Object.entries(activeActor.system?.spells ?? {})) {
      if (!v || typeof v !== 'object') continue;
      if (!/^spell\d+$/.test(k) && k !== 'pact') continue;
      const mx = Number(v.max ?? 0);
      const val = Number(v.value ?? 0);
      if (mx > 0 || val > 0) slots[k] = { value: val, max: mx };
    }
    const resources = {};
    for (const [k, r] of Object.entries(activeActor.system?.resources ?? {})) {
      if (r && typeof r === 'object' && (Number(r.max ?? 0) > 0 || Number(r.value ?? 0) > 0)) {
        resources[k] = { value: Number(r.value ?? 0), max: Number(r.max ?? 0), label: r.label || k };
      }
    }
    const itemUses = {};
    for (const it of (activeActor.items?.contents ?? activeActor.items ?? [])) {
      const u = it?.system?.uses;
      if (!u || typeof u !== 'object') continue;
      const mx = Number(u.max ?? 0);
      if (!Number.isFinite(mx) || mx <= 0) continue;
      const spent = Number(u.spent ?? 0);
      const val = u.value != null && Number.isFinite(Number(u.value))
        ? Number(u.value)
        : Math.max(0, mx - (Number.isFinite(spent) ? spent : 0));
      if (it.name) itemUses[String(it.name)] = { value: val, max: mx };
    }
    let concentration = null;
    for (const e of (activeActor.effects?.contents ?? activeActor.effects ?? [])) {
      const st = e?.statuses instanceof Set ? Array.from(e.statuses) : Array.from(e?.statuses ?? []);
      if (st.includes('concentrating')) { concentration = e.name || 'concentrating'; break; }
    }
    if (!concentration && Array.from(activeActor.statuses || []).includes('concentrating')) {
      concentration = 'concentrating';
    }
    const hasLocalLedgers = arg && typeof arg.__localLedgers === 'object' && arg.__localLedgers !== null;
    const ledger = hasLocalLedgers
      ? (arg.__localLedgers[c.id] ?? c.getFlag?.('world', 'deputyLedger'))
      : (globalThis.__fvttDeputyLedgers?.[c.id] ?? c.getFlag?.('world', 'deputyLedger'));
    const le = ledger?.combatants?.[actorId];
    const sameTurn = le && le.state?.turnKey === `${c.round ?? 1}:${c.turn ?? 0}`;
    const economy = le && le.max && le.state
      ? {
          action: `${sameTurn ? le.state.actionUsed : 0}/${le.max.action}`,
          bonus: `${sameTurn ? le.state.bonusUsed : 0}/${le.max.bonus}`,
          reaction: `${sameTurn ? le.state.reactionUsed : 0}/${le.max.reaction}`,
          move: `${sameTurn ? le.state.movementUsedFt : 0}/${le.max.movementFt}ft`
        }
      : null;
    activeDetail = {
      tokenId: actorId,
      name: c.combatant?.name ?? activeActor.name ?? '',
      concentration,
      slots,
      resources,
      itemUses,
      economy
    };
  }

  const allMsgs = game.messages?.contents ?? [];
  const picked = [];
  for (let i = allMsgs.length - 1; i >= 0 && picked.length < 3; i--) {
    const m = allMsgs[i];
    const f = m?.flags?.['midi-qol'];
    if (!f) continue;
    const isRollMsg = f.messageType === 'attack' || f.d20AttackRoll != null || f.attackRoll != null || (Array.isArray(m.rolls) && m.rolls.length > 0);
    if (!isRollMsg) continue;
    const rolls = Array.isArray(m.rolls) ? m.rolls : [];
    const dmgSlice = f.messageType === 'attack' && rolls.length > 1 ? rolls.slice(1) : (f.messageType === 'attack' ? [] : rolls);
    const dmg = dmgSlice.filter((r) => r && r.total != null).map((r) => `${r.formula ?? ''}=${r.total}`);
    const d20 = f.d20AttackRoll ?? null;
    const total = f.attackRoll?.total ?? null;
    const isHit = typeof f.isHit === 'boolean' ? f.isHit : null;
    const isCritical = typeof f.isCritical === 'boolean' ? f.isCritical : null;
    if (d20 == null && total == null && isHit == null && dmg.length === 0) continue;
    picked.push({
      id: m.id,
      speaker: m.speaker?.alias ?? m.speaker?.token ?? '',
      type: f.messageType ?? 'roll',
      d20,
      total,
      isHit,
      isCritical,
      dmg
    });
  }
  recentRolls = picked.reverse();
}

return {
  battleId: c?.id ?? null,
  round: c?.round ?? null,
  index: c?.turn ?? null,
  started: !!c?.started,
  active: c?.combatant ? { tokenId: c.combatant.tokenId, name: c.combatant.name } : null,
  tokens: toks,
  dist,
  ...(brief ? { activeDetail, recentRolls } : {})
};
