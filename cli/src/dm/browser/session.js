// Browser-side combat session & guard operations.
// Loaded by fvtt-session.ps1, fvtt-combat-runner.ps1, and offline tests.
async function session(q) {
  const scene = canvas?.scene;
  if (!game?.ready || !game?.user?.isGM || !scene || game?.system?.id !== 'dnd5e') {
    throw Error('NOT_READY_GM_5E');
  }
  const world = game.world.id;
  const sceneId = scene.id;
  const all = game.combats.contents;
  const active = all.filter(x => x.active && x.scene?.id === sceneId);
  const c = q.battle ? game.combats.get(q.battle) : active[0];
  if (q.battle && (!c || c.scene?.id !== sceneId)) throw Error('BATTLE_MISMATCH');

  const key = Symbol.for('fvtt.assistant.session.watch');
  const watcher = globalThis[key];
  const ids = q.ids?.length ? q.ids : c ? c.combatants.contents.map(x => x.tokenId) : [];
  const roster = ids.map(id => scene.tokens.get(id));
  if (new Set(ids).size !== ids.length || roster.some(t => !t?.actor)) throw Error('INVALID_ROSTER');

  const hp = t => t.actor.system.attributes.hp;

  function row(t) {
    const a = t.actor, h = hp(t), uses = {}, slots = {};
    for (const i of a.items.contents) {
      if (i.system.uses?.spent) uses[i.id] = i.system.uses.spent;
    }
    for (const [k, v] of Object.entries(a.system.spells ?? {})) {
      if (v?.max) slots[k] = v.value;
    }
    return {
      id: t.id, actor: t.actorId, name: t.name, linked: !!t.actorLink, side: t.disposition,
      x: t.x, y: t.y, elevation: t.elevation ?? 0,
      hp: h.value, max: h.max, temp: h.temp ?? 0,
      ac: a.system.attributes.ac?.value ?? null,
      states: [...(a.statuses ?? [])].sort(),
      slots, uses,
      death: a.type === 'character' ? [a.system.attributes.death?.success ?? 0, a.system.attributes.death?.failure ?? 0] : null
    };
  }

  const status = () => ({
    world, sceneId, scene: scene.name, battle: c?.id ?? null, round: c?.round ?? null, turn: c?.turn ?? null,
    current: c?.combatant?.tokenId ?? null, viewed: game.combat?.id ?? null, watching: watcher?.id ?? null,
    encounters: all.filter(x => x.scene?.id === sceneId).map(x => [x.id, !!x.active, x.round, x.combatants.size]),
    roster: roster.map(row)
  });

  function audit(t) {
    const warnings = [];
    const a = t.actor;
    if (t.actorLink) warnings.push('LINKED');
    if (hp(t).value <= 0) warnings.push(a.type === 'character' ? 'CHECK_DEATH' : 'ZERO_HP');
    for (const i of a.items.contents) {
      if (/pack tactics|集群战术|集群战法|集群作战/i.test(i.name)) warnings.push('CHECK_ADVANTAGE ' + i.name);
      const base = i.system.damage?.base;
      const formula = p => !!(p?.number || p?.custom?.formula || p?.bonus || p?.formula);
      for (const act of i.system.activities?.contents ?? []) {
        if (!['attack', 'save'].includes(act.type)) continue;
        const parts = [...(act.damage?.parts ?? [])];
        if (act.damage?.includeBase !== false && base) parts.push(base);
        if (!parts.some(formula) && (act.type === 'attack' || /\[\[\/damage|\d+d\d+[^<>]{0,35}(?:damage|伤害)/i.test(i.system.description?.value ?? ''))) {
          warnings.push('CHECK_DAMAGE ' + i.name);
        }
        if (parts.some(p => formula(p) && !Array.from(p.types ?? []).length)) {
          warnings.push('CHECK_TYPE ' + i.name);
        }
      }
    }
    return [...new Set(warnings)];
  }

  function findBlockingDialogs() {
    const instances = foundry?.applications?.instances ? [...foundry.applications.instances.values()] : [];
    const titleRe = /Attack Roll|Damage Roll|Saving Throw|Reaction|Midi-QOL|攻击掷骰|伤害掷骰|豁免检定|反应/i;
    return instances.filter(w => {
      if (!w?.rendered) return false;
      const title = String(w.title ?? '');
      if (titleRe.test(title)) return true;
      if (w.element?.matches?.('dialog[open]')) return true;
      if (w.element?.innerText?.includes?.('can use a reaction')) return true;
      return false;
    }).map(w => String(w.title || w.id || 'dialog'));
  }

  if (q.mode === 'Audit') {
    const selected = roster.length ? roster : scene.tokens.contents.filter(t => t.actor);
    const dialogs = findBlockingDialogs();
    return {
      ...status(),
      dialogs,
      ready: active.length === 1 && c?.active === true && game.combat?.id === c.id,
      checks: selected.map(t => [t.id, t.name, audit(t)])
    };
  }

  if (q.mode === 'Snapshot') return status();

  if (q.mode === 'Options') {
    const me = scene.tokens.get(c?.combatant?.tokenId);
    if (!me?.actor || !c.active || game.combat?.id !== c.id) throw Error('CHECK_TRACKER');
    const g = canvas.grid.size;
    const center = t => ({ x: t.x + t.width * g / 2, y: t.y + t.height * g / 2 });
    const distance = (a, b) => canvas.grid.measurePath([center(a), center(b)]).distance;
    const alive = t => hp(t).value > 0 && !['unconscious', 'incapacitated', 'stunned', 'paralyzed', 'petrified', 'dead'].some(k => t.actor.statuses.has(k));
    const allies = roster.filter(t => t !== me && t.disposition === me.disposition);
    const pack = me.actor.items.contents.some(i => /pack tactics|集群战术|集群战法|集群作战/i.test(i.name));
    const enemies = roster.filter(t => t.disposition * me.disposition < 0 && hp(t).value > 0);
    const choices = enemies.map(t => ({
      id: t.id, name: t.name, feet: distance(me, t),
      packCandidate: pack && allies.some(a => alive(a) && distance(a, t) <= 5)
    })).sort((a, b) => a.feet - b.feet);
    return {
      battle: c.id, actor: row(me), choices,
      down: allies.filter(t => hp(t).value <= 0).map(t => t.id),
      review: audit(me),
      note: '中心距离只供初筛。另核体型、视线、射程、状态和规则。'
    };
  }

  if (q.mode === 'Guard') {
    if (!c?.active || game.combat?.id !== c.id || c.round !== q.round || c.turn !== q.turn || c.combatant?.tokenId !== q.token) {
      throw Error('TURN_CHANGED');
    }
    const t = scene.tokens.get(q.token);
    if (!t?.actor) throw Error('INVALID_ROSTER');

    if (!q.ignoreDialogs) {
      const panels = findBlockingDialogs();
      if (panels.length) throw Error('RESOLVE_DIALOG ' + panels.join(', '));
    }

    if (hp(t).value <= 0 && t.actor.type !== 'npc') throw Error('CHECK_DEATH_SAVE');
    if (q.targets?.some(id => !ids.includes(id))) throw Error('TARGET_NOT_IN_BATTLE');
    if (q.phase === 'skip') {
      if (hp(t).value > 0) throw Error('HP_CHANGED');
      const pending = roster.filter(x => ![...(x.actor.statuses ?? [])].includes('dead') && hp(x).value > 0);
      if (!pending.some(x => x.disposition > 0) || !pending.some(x => x.disposition < 0)) {
        throw Error('CHECK_VICTORY_OR_DISPOSITIONS');
      }
    }
    if (q.phase === 'op' && !(hp(t).value > 0)) throw Error('DOWNED');

    const hasLocalLedgers = q && typeof q.__localLedgers === 'object' && q.__localLedgers !== null;
    const saved = (hasLocalLedgers
      ? (q.__localLedgers[c.id] ?? c.getFlag?.('world', 'deputyLedger'))
      : (globalThis.__fvttDeputyLedgers?.[c.id] ?? c.getFlag?.('world', 'deputyLedger')))?.combatants?.[t.id];
    const same = saved?.state?.turnKey === c.round + ':' + c.turn;

    if (q.cost && !q.forceCost) {
      const field = { action: 'actionUsed', bonus: 'bonusUsed', reaction: 'reactionUsed' }[q.cost];
      const amount = Number(q.amount ?? 1);
      if (!field || !Number.isFinite(amount) || amount <= 0) throw Error('CHECK_COST');
      const usedCount = same ? Number(saved?.state?.[field] ?? 0) : 0;
      const maxCount = Number(saved?.max?.[q.cost] ?? 1);
      if (usedCount + amount > maxCount) throw Error('BUDGET_EXCEEDED');
    }

    if (q.move) {
      const [x, y] = q.move, g = canvas.grid.size, rect = scene.dimensions.sceneRect;
      const right = x + t.width * g, bottom = y + t.height * g;
      if (x < rect.x || y < rect.y || right > rect.x + rect.width || bottom > rect.y + rect.height) {
        throw Error('CHECK_GRID_OR_BOUNDS');
      }
      if (!q.allowNonSquare && scene.grid.type !== 1) throw Error('CHECK_GRID_OR_BOUNDS');
      const myElev = Number(t.elevation ?? 0);
      if (!q.forceMove && scene.tokens.contents.some(o =>
        o.id !== t.id &&
        Number(o.elevation ?? 0) === myElev &&
        x < o.x + o.width * g && right > o.x && y < o.y + o.height * g && bottom > o.y
      )) {
        throw Error('OCCUPIED');
      }
      const from = t.object?.center ?? { x: t.x + t.width * g / 2, y: t.y + t.height * g / 2 };
      const to = { x: x + t.width * g / 2, y: y + t.height * g / 2 };
      if (!q.forceMove && t.object?.checkCollision?.(to, { origin: from, type: 'move', mode: 'any' })) {
        throw Error('BLOCKED');
      }
      if (!q.forceMove) {
        const dist = canvas.grid.measurePath([from, to]).distance;
        const mv = t.actor.system.attributes.movement ?? {};
        const actorMaxSpeed = Math.max(
          Number(mv.walk ?? 0) || 0,
          Number(mv.fly ?? 0) || 0,
          Number(mv.swim ?? 0) || 0,
          Number(mv.climb ?? 0) || 0,
          Number(mv.burrow ?? 0) || 0
        );
        const maxMove = Math.max(Number(saved?.max?.movementFt ?? 0) || 0, actorMaxSpeed);
        const ledgerUsed = same ? (Number(saved?.state?.movementUsedFt ?? 0) || 0) : 0;
        if (!Number.isFinite(dist) || dist + Math.max(Number(q.used ?? 0) || 0, ledgerUsed) > maxMove + 1e-6) {
          throw Error('MOVEMENT_LIMIT');
        }
      }
    }
    return { ok: true, kind: t.actor.type };
  }

  if (!q.world || q.world !== world || !q.scene || q.scene !== sceneId) throw Error('WORLD_SCENE_CHANGED');

  if (q.mode === 'Reset') {
    if (!q.apply || !ids.length || !q.ids?.length || watcher || all.some(x => x.active || x.scene?.id === sceneId) ||
      roster.some(t => t.actorLink || !t.baseActor || t.actor.type !== 'character' || !t.delta?.restore)) {
      throw Error('RESET_REQUIRES_UNLINKED_PC_OUT_OF_COMBAT');
    }
    for (const t of roster) await t.delta.restore();
    return status();
  }

  if (q.mode === 'Start') {
    if (!q.apply || all.some(x => x.active || x.scene?.id === sceneId) || watcher || ids.length < 2 ||
      roster.some(t => !(hp(t).value > 0) || (q.requireUnlinked && t.actorLink))) {
      throw Error('CHECK_EXISTING_OR_ROSTER');
    }
    const battle = await Combat.create({
      scene: sceneId, active: true,
      combatants: roster.map(t => ({ sceneId, tokenId: t.id, actorId: t.actorId }))
    });
    await ui.combat.initialize({ combat: battle });
    if (game.combat?.id !== battle.id || battle.combatants.size !== ids.length) throw Error('CHECK_CREATED ' + battle.id);
    await battle.rollInitiative(battle.combatants.map(x => x.id), { configure: false, initiativeOptions: { configure: false } });
    if (!battle.turns.every(x => Number.isFinite(x.initiative))) throw Error('PENDING_INITIATIVE ' + battle.id);
    await battle.startCombat();
    return {
      battle: battle.id, round: battle.round, count: battle.combatants.size,
      linkedTokens: roster.filter(t => t.actorLink).map(t => t.id)
    };
  }

  if (!c || !q.battle || q.ids?.length) throw Error('EXPLICIT_BATTLE_REQUIRED');

  if (q.mode === 'Finish') {
    if (!q.apply || watcher?.id === c.id || q.round !== c.round || q.turn !== c.turn ||
      q.members !== [...ids].sort().join(',')) {
      throw Error('SNAPSHOT_CHANGED_OR_WATCHING');
    }
    await c.delete();
    if (game.combats.get(c.id)) throw Error('CHECK_TRACKER');
    return { removed: c.id, remaining: game.combats.size };
  }

  if (q.mode === 'Watch') {
    if (watcher || !c.active || game.combat?.id !== c.id || !ids.length) {
      throw Error('CHECK_TRACKER_OR_EXISTING_WATCH');
    }
    const w = { id: c.id, world, sceneId, seq: 0, events: [], hooks: [], lost: 0, run: foundry.utils.randomID(), dirty: false };
    const tracked = new Set(ids);
    const trackedLinkedActors = new Set(roster.filter(t => t.actorLink && t.actorId).map(t => t.actorId));
    const prev = new Map(roster.map(t => [t.id, row(t)]));

    function emit(type, details) {
      if (w.events.length >= 1500) { w.events.shift(); w.lost++; }
      w.events.push({ seq: ++w.seq, at: Date.now(), round: c.round, turn: c.turn, type, ...details });
    }

    function sample() {
      if (canvas.scene?.id !== sceneId || game.world.id !== world || !game.combats.get(c.id)) { w.dirty = true; return; }
      if (c.combatants.size !== tracked.size || c.combatants.contents.some(x => !tracked.has(x.tokenId))) w.dirty = true;
      for (const id of ids) {
        const t = scene.tokens.get(id);
        if (!t?.actor) { w.dirty = true; continue; }
        const before = prev.get(id), after = row(t), delta = {};
        for (const k of Object.keys(after)) {
          if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) delta[k] = [before[k], after[k]];
        }
        if (Object.keys(delta).length) { emit('change', { token: id, delta }); prev.set(id, after); }
      }
    }

    function on(name, fn) {
      w.hooks.push([name, Hooks.on(name, (...args) => { try { fn(...args); } catch { w.dirty = true; } })]);
    }
    w.sample = sample;
    w.stop = () => { for (const [k, id] of w.hooks) Hooks.off(k, id); delete globalThis[key]; };
    globalThis[key] = w;
    try {
      on('updateCombat', doc => { if (doc.id === c.id) { sample(); emit('turn', { token: c.combatant?.tokenId }); } });
      on('updateToken', t => { if (tracked.has(t.id) && t.parent?.id === sceneId) sample(); });
      on('updateActor', a => {
        if (tracked.has(a?.token?.id) || (a?.isToken !== true && trackedLinkedActors.has(a?.id))) sample();
      });
      on('midi-qol.RollComplete', wf => {
        const id = wf.token?.id ?? wf.tokenId;
        if (!tracked.has(id) || canvas.scene?.id !== sceneId || game.combat?.id !== w.id) return;
        const known = set => Array.from(set ?? [], t => t.id).filter(x => tracked.has(x));
        emit('workflow', {
          token: id, item: wf.item?.name, workflow: wf.id,
          targets: known(wf.targets), hits: known(wf.hitTargets),
          attack: wf.attackTotal, rolled: wf.damageTotal,
          critical: wf.isCritical, aborted: wf.aborted
        });
        sample();
      });
    } catch (e) { w.stop(); throw e; }
    return { ...status(), run: w.run };
  }

  if (!watcher || watcher.id !== c.id || watcher.world !== world || watcher.sceneId !== sceneId) {
    throw Error('NO_MATCHING_WATCH');
  }
  watcher.sample();
  if (q.mode === 'Stop') {
    if (q.run !== watcher.run || q.cursor !== watcher.seq) throw Error('COLLECT_FIRST');
    watcher.stop();
    return { stopped: c.id };
  }
  if (q.mode !== 'Collect') throw Error('UNKNOWN_MODE');
  const cursor = q.run === watcher.run ? q.cursor : 0;
  const pageSize = Math.max(1, Math.min(200, Number(q.pageSize ?? 60)));
  return {
    battle: c.id, world, sceneId, run: watcher.run,
    latest: watcher.seq, lost: watcher.lost, dirty: watcher.dirty,
    events: watcher.events.filter(e => e.seq > cursor).slice(0, pageSize)
  };
}
