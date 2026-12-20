// Fixed PL-only continuous assist snippet. Read-only, no world writes, textContent only.
if (!game?.ready || !canvas?.ready) {
  throw new Error('PL_LOADING');
}
if (game.user?.isGM !== false) {
  throw new Error('PL_REQUIRES_NON_GM');
}

const currentIdentity = () => [location.origin, game.world?.id, game.user?.id].join('|');
const identity = currentIdentity();
const ownedActors = () => Array.from(game.actors ?? []).filter((actor) => actor?.isOwner === true);

if (arg?.op === 'identity') {
  return {
    identity,
    actors: ownedActors().map((actor) => ({ id: actor.id, name: actor.name }))
  };
}

if (identity !== arg?.identity) {
  throw new Error('PL_IDENTITY_CHANGED');
}

function extractActorCapability(actor) {
  const classes = [];
  let classLevelSum = 0;
  const items = Array.from(actor?.items ?? []);
  for (const item of items) {
    if (item?.type === 'class') {
      const lvl = Number(item.system?.levels ?? 0);
      if (Number.isFinite(lvl) && lvl > 0) classLevelSum += lvl;
      classes.push({
        name: String(item.name ?? ''),
        level: Number.isFinite(lvl) ? lvl : 0,
        subclass: item.system?.subclass?.name ? String(item.system.subclass.name) : undefined
      });
    }
  }
  const rawLevel = Number(actor?.system?.details?.level);
  const level = Number.isFinite(rawLevel) && rawLevel > 0 ? rawLevel : classLevelSum || null;
  const hpMax = Number.isFinite(actor?.system?.attributes?.hp?.max) ? Number(actor.system.attributes.hp.max) : null;

  const spellsData = actor?.system?.spells ?? {};
  const pact = spellsData.pact;
  const pactMax = Number(pact?.max) > 0 ? Number(pact.max) : null;
  const pactLevel = pactMax !== null && Number.isFinite(pact?.level) ? Number(pact.level) : null;
  const slots = Object.entries(spellsData)
    .filter(([key, val]) => key !== 'pact' && Number(val?.max) > 0)
    .map(([key, val]) => [key, Number(val.max)]);

  const maxRegularSlotLevel = slots.reduce((acc, [key]) => {
    const m = /^spell([1-9])$/.exec(String(key));
    return m ? Math.max(acc, Number(m[1])) : acc;
  }, 0);
  const maxCastableLevel = Math.max(maxRegularSlotLevel, pactLevel ?? 0);

  const resources = [];
  const actionBuckets = { attack: [], action: [], bonus: [], reaction: [], special: [] };
  const preparedSpells = [];
  const concentration = [];

  function hasConcentrationProp(item) {
    const props = item?.system?.properties;
    if (props && typeof props.has === 'function') {
      if (props.has('concentration')) return true;
    } else if (Array.isArray(props) && props.includes('concentration')) {
      return true;
    } else if (props && typeof props === 'object' && props.concentration === true) {
      return true;
    }
    if (item?.system?.duration?.concentration === true) return true;
    return false;
  }

  // isSpellUsable 由 cli/src/core/browser/spell-rules.js 单源注入，兼容 dnd5e 4.x 与 5.x 数值准备枚举。

  function collectActivationTypes(item) {
    const types = new Set();
    const directType = item?.system?.activation?.type;
    if (typeof directType === 'string' && directType) types.add(directType);
    const activities = item?.system?.activities;
    if (activities && typeof activities === 'object') {
      const list = typeof activities.values === 'function' ? Array.from(activities.values()) : Object.values(activities);
      for (const act of list) {
        const t = act?.activation?.type;
        if (typeof t === 'string' && t) types.add(t);
      }
    }
    return types;
  }

  function collectRecoveryLabels(uses) {
    const out = [];
    if (Array.isArray(uses?.recovery)) {
      for (const rec of uses.recovery) {
        if (rec?.period) out.push(String(rec.period));
      }
    } else if (typeof uses?.per === 'string' && uses.per) {
      out.push(uses.per);
    }
    return Array.from(new Set(out));
  }

  for (const item of items) {
    if (!item || item.type === 'class' || item.type === 'subclass' || item.type === 'race' || item.type === 'background') {
      continue;
    }
    const name = String(item.name ?? '').trim();
    if (!name) continue;
    if (item.type === 'spell' && !isSpellUsable(item)) continue;

    const uses = item.system?.uses;
    const maxUses = Number(uses?.max);
    if (Number.isFinite(maxUses) && maxUses > 0) {
      resources.push({
        name,
        type: String(item.type ?? ''),
        max: maxUses,
        recovery: collectRecoveryLabels(uses)
      });
    }

    const actTypes = collectActivationTypes(item);
    const isConc = hasConcentrationProp(item);

    if (item.type === 'spell') {
      const spellLevel = Number(item.system?.level ?? 0);
      const lvl = Number.isFinite(spellLevel) && spellLevel >= 0 ? spellLevel : 0;
      const mode = item.system?.preparation?.mode ?? item.system?.method;
      if (lvl > 0 && mode !== 'innate' && mode !== 'atwill' && lvl > maxCastableLevel) {
        continue;
      }
      if (isConc && !concentration.includes(name)) {
        concentration.push(name);
      }
      const activation = ['action', 'bonus', 'reaction', 'special'].filter((t) => actTypes.has(t));
      if (!preparedSpells.some((s) => s.name === name && s.level === lvl)) {
        preparedSpells.push({ name, level: lvl, activation, concentration: isConc });
      }
      continue;
    }

    if (isConc && !concentration.includes(name)) {
      concentration.push(name);
    }

    if (item.type === 'weapon') {
      if (!actionBuckets.attack.includes(name)) {
        actionBuckets.attack.push(name);
      }
      for (const t of ['bonus', 'reaction', 'special']) {
        if (actTypes.has(t) && !actionBuckets[t].includes(name)) {
          actionBuckets[t].push(name);
        }
      }
      continue;
    }

    for (const t of ['action', 'bonus', 'reaction', 'special']) {
      if (actTypes.has(t) && !actionBuckets[t].includes(name)) {
        actionBuckets[t].push(name);
      }
    }
  }

  preparedSpells.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name, 'zh-CN'));

  return {
    id: actor.id,
    name: String(actor.name ?? ''),
    level,
    hpMax,
    classes,
    spells: { pactMax, pactLevel, slots },
    resources,
    actions: actionBuckets,
    preparedSpells,
    concentration
  };
}

if (arg?.op === 'profile') {
  const targetIds = Array.isArray(arg?.ids) ? arg.ids.map(String) : [];
  const roster = ownedActors();
  const profiles = [];
  for (const actorId of targetIds) {
    const actor = roster.find((a) => a.id === actorId);
    if (actor) profiles.push(extractActorCapability(actor));
  }
  return { identity, profiles };
}

const STATE_KEY = Symbol.for('fvtt.pl.assist.v1');
const MAX_QUEUE_LEN = 512;
const LEASE_MS = 20000;
const DEBOUNCE_MS = 60;
const PANEL_EXCLUDED_ITEM_TYPES = new Set(['consumable', 'loot', 'container', 'backpack', 'spell']);
const MAX_PANEL_RESOURCES = 6;
const CUNNING_RE = /秘法回流|magical cunning/i;

function formatSlotLabel(key) {
  const m = /^spell([1-9])$/.exec(String(key));
  return m ? `${m[1]}环` : String(key);
}

let state = globalThis[STATE_KEY];

if (arg?.op === 'stop') {
  if (state?.owner === arg.owner) {
    state.stop();
  }
  return {};
}

if (state && state.owner !== arg?.owner) {
  throw new Error('PL_ALREADY_RUNNING');
}

function makeEpochId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

if (!state) {
  const boundIds = Array.isArray(arg?.ids) ? arg.ids.map(String) : [];
  const hooks = [];
  const nextState = {
    owner: arg.owner,
    epoch: makeEpochId(),
    seq: 0,
    queue: [],
    dropped: 0,
    view: '',
    ended: false,
    away: false,
    lease: null
  };

  let panel = null;
  let lastTurnKey = null;
  let lastDeckKey = null;
  let lastSignature = '';
  let lastPos = { round: null, index: null };
  let battleId = null;
  let debounceTimer = null;

  function stop() {
    for (const [hookName, hookId] of hooks) {
      try {
        Hooks.off(hookName, hookId);
      } catch {
        // Ignore hook teardown errors during unload.
      }
    }
    hooks.length = 0;
    clearTimeout(debounceTimer);
    clearTimeout(nextState.lease);
    panel?.remove();
    panel = null;
    if (globalThis[STATE_KEY] === nextState) {
      delete globalThis[STATE_KEY];
    }
  }

  function emit(type, data = {}) {
    nextState.queue.push({
      seq: ++nextState.seq,
      at: Date.now(),
      battle: battleId,
      type,
      ...data
    });
    if (nextState.queue.length > MAX_QUEUE_LEN) {
      nextState.queue.shift();
      nextState.dropped += 1;
    }
  }

  function flushFinalSnapshot() {
    if (!battleId || !canvas?.ready) return;
    try {
      const tokenContents = canvas.scene?.tokens?.contents ?? [];
      const visibleOwnedDocs = tokenContents.filter(
        (doc) => doc && !doc.hidden && boundIds.includes(doc.actorId) && doc.actor?.isOwner === true
      );
      const rows = [];
      for (const actorId of boundIds) {
        const matches = visibleOwnedDocs.filter((doc) => doc.actorId === actorId);
        if (matches.length !== 1) continue;
        rows.push(readTokenSnapshot(matches[0]));
      }
      const signature = JSON.stringify([lastPos, rows]);
      if (signature !== lastSignature) {
        emit('state', { ...lastPos, rows });
        lastSignature = signature;
      }
    } catch {
      // Best-effort final snapshot; do not block end emission.
    }
  }

  function endBattle() {
    if (nextState.ended) return;
    clearTimeout(debounceTimer);
    debounceTimer = null;
    flushFinalSnapshot();
    nextState.ended = true;
    emit('end');
    panel?.remove();
    panel = null;
  }

  function readTokenSnapshot(doc) {
    const actor = doc.actor;
    const hp = actor?.system?.attributes?.hp;
    const pact = actor?.system?.spells?.pact;
    const slots = Object.entries(actor?.system?.spells ?? {})
      .filter(([key, val]) => key !== 'pact' && Number(val?.max) > 0)
      .map(([key, val]) => [key, Number.isFinite(val?.value) ? Number(val.value) : null, Number(val.max)]);

    const resources = [];
    const panelResources = [];
    for (const item of actor?.items ?? []) {
      const uses = item?.system?.uses;
      const max = Number(uses?.max);
      if (Number.isFinite(max) && max > 0) {
        const value = uses?.value ?? Math.max(0, max - (Number(uses?.spent) || 0));
        const itemName = String(item.name ?? '');
        resources.push([itemName, value, max]);
        const itemType = String(item?.type ?? '').toLowerCase();
        if (!PANEL_EXCLUDED_ITEM_TYPES.has(itemType) && panelResources.length < MAX_PANEL_RESOURCES) {
          panelResources.push([itemName, value, max]);
        }
      }
    }

    const activeEffects = Array.from(actor?.effects ?? []).filter(
      (effect) => effect && !effect.disabled && !effect.isSuppressed
    );
    const focusEffect = activeEffects.find((effect) => {
      try {
        return effect.statuses?.has?.('concentrating') === true;
      } catch {
        return false;
      }
    });

    return {
      id: doc.actorId,
      token: doc.id,
      name: actor?.name ?? doc.name ?? '',
      hp: Number.isFinite(hp?.value) ? Number(hp.value) : null,
      max: Number.isFinite(hp?.max) ? Number(hp.max) : null,
      temp: Number.isFinite(hp?.temp) ? Number(hp.temp) : 0,
      slots,
      pact: Number(pact?.max) > 0 ? (Number.isFinite(pact?.value) ? Number(pact.value) : null) : null,
      resources,
      panelResources,
      x: Number.isFinite(doc.x) ? doc.x : null,
      y: Number.isFinite(doc.y) ? doc.y : null,
      effects: activeEffects.map((effect) => String(effect.name ?? '')),
      focus: focusEffect?.name ?? null
    };
  }

  function paintPanel(lines) {
    const text = lines.join('\n');
    nextState.view = text;
    if (!arg?.panel) return;
    if (typeof document === 'undefined' || !document.body) return;
    if (!panel?.isConnected) {
      panel = document.createElement('details');
      panel.open = true;
      panel.style.cssText = [
        'position:fixed',
        'right:20px',
        'top:18%',
        'z-index:10000',
        'background:rgba(17,37,50,0.95)',
        'color:#fff',
        'padding:12px 14px',
        'border-left:4px solid #57dbc1',
        'border-radius:8px',
        'width:292px',
        'max-height:50vh',
        'overflow:auto',
        'font:13px/1.6 sans-serif',
        'white-space:pre-wrap',
        'box-shadow:0 8px 24px rgba(0,0,0,0.38)'
      ].join(';');
      const title = document.createElement('summary');
      title.textContent = '战斗辅助 · 玩家';
      title.style.cursor = 'pointer';
      const body = document.createElement('div');
      panel.append(title, body);
      document.body.append(panel);
    }
    if (panel.lastChild.textContent !== text) {
      panel.lastChild.textContent = text;
    }
  }

  function notify(type, row, pos) {
    const message = (type === 'turn' ? '轮到 ' : '下一位 ') + row.name;
    emit(type, { ...pos, id: row.id, name: row.name });
    try {
      ui?.notifications?.info?.(message);
    } catch {
      // Notification is best-effort.
    }
  }

  function findNextNonDefeatedTokenId(combat) {
    const turns = Array.isArray(combat?.turns) ? combat.turns : [];
    const count = turns.length;
    if (count < 2 || !Number.isInteger(combat?.turn)) return null;
    for (let offset = 1; offset < count; offset += 1) {
      const candidate = turns[(combat.turn + offset) % count];
      if (!candidate || candidate.defeated) continue;
      return candidate.tokenId ?? null;
    }
    return null;
  }

  function scan() {
    if (!game?.ready || game.user?.isGM !== false || identity !== currentIdentity()) {
      stop();
      throw new Error('PL_IDENTITY_CHANGED');
    }
    if (!canvas?.ready) return;

    const combat = game.combat;
    if (battleId && typeof game.combats?.get === 'function' && !game.combats.get(battleId) && !combat) {
      emit('gap', { reason: 'battle no longer available' });
      nextState.ended = true;
      panel?.remove();
      panel = null;
      return;
    }

    const sceneMismatch = Boolean(combat?.scene?.id && canvas.scene?.id && combat.scene.id !== canvas.scene.id);
    if (!combat?.started || combat.active === false || sceneMismatch) {
      if (battleId && !nextState.away) {
        emit('gap', { reason: 'scene or battle unavailable' });
      }
      nextState.away = true;
      paintPanel(['等待当前场景的战斗']);
      return;
    }

    nextState.away = false;
    if (battleId && combat.id !== battleId) {
      emit('gap', { reason: 'battle changed' });
      nextState.ended = true;
      panel?.remove();
      panel = null;
      return;
    }
    if (!battleId) {
      battleId = combat.id;
      emit('start', { round: combat.round, index: combat.turn });
    }

    const tokenContents = canvas.scene?.tokens?.contents ?? [];
    const visibleOwnedDocs = tokenContents.filter(
      (doc) => doc && !doc.hidden && boundIds.includes(doc.actorId) && doc.actor?.isOwner === true
    );

    const rows = [];
    const lines = [`第 ${combat.round} 轮`];
    for (const actorId of boundIds) {
      const matches = visibleOwnedDocs.filter((doc) => doc.actorId === actorId);
      if (matches.length !== 1) {
        const roleLabel = actorId === boundIds[0] ? '主角' : '伙伴';
        lines.push(`${roleLabel}${matches.length > 1 ? '存在多个棋子，暂停提示' : '暂不可见'}`);
        continue;
      }
      const row = readTokenSnapshot(matches[0]);
      rows.push(row);
      lines.push(`${row.name}  HP ${row.hp ?? '?'}/${row.max ?? '?'}${row.pact != null ? `  契约位 ${row.pact}` : ''}`);
      if (row.hp === 0) {
        lines.push('零生命，先核对倒地与救援');
      } else if (row.max && row.hp !== null && row.hp <= row.max / 4) {
        lines.push('低血量，优先评估掩护或撤离');
      }
      if (row.slots.length > 0) {
        lines.push('法术位 ' + row.slots.map(([k, v, m]) => `${formatSlotLabel(k)} ${v ?? '?'}/${m}`).join(' · '));
      }
      for (const [name, value, max] of row.panelResources ?? row.resources) {
        lines.push(`${name} ${value}/${max}`);
      }
      if (row.focus) {
        lines.push(`维持 ${row.focus}，受伤后核对专注`);
      }
      if (row.pact === 0) {
        const hasCunning = row.resources.some(([name, value]) => value > 0 && CUNNING_RE.test(name));
        lines.push(hasCunning ? '契约位耗尽，安全时评估秘法回流' : '契约位耗尽，查看戏法或其他资源');
      }
    }

    const pos = { round: combat.round, index: combat.turn };
    lastPos = pos;
    const signature = JSON.stringify([pos, rows]);
    if (signature !== lastSignature) {
      emit('state', { ...pos, rows });
      lastSignature = signature;
    }

    const findRowByToken = (tokenId) => (tokenId ? rows.find((row) => row.token === tokenId) : null);
    const activeRow = findRowByToken(combat.combatant?.tokenId);
    const nextTokenId = findNextNonDefeatedTokenId(combat);
    const nextRow = nextTokenId && nextTokenId !== combat.combatant?.tokenId ? findRowByToken(nextTokenId) : null;
    const turnBaseKey = [battleId, combat.round, combat.turn, combat.combatant?.id].join('/');

    if (activeRow) {
      lines.unshift(`当前行动 · ${activeRow.name}`);
      const key = `${turnBaseKey}/${activeRow.id}`;
      if (lastTurnKey !== key) {
        lastTurnKey = key;
        notify('turn', activeRow, pos);
      }
    } else {
      lastTurnKey = null;
    }

    if (nextRow) {
      lines.push(`下一位 · ${nextRow.name}`);
      if (activeRow) {
        lines.push(
          nextRow.max && nextRow.hp !== null && nextRow.hp <= nextRow.max / 4
            ? '联合计划：先保护下一位，再核对撤离路线'
            : '联合计划：当前行动后重新核对下一位的目标和距离'
        );
      }
      const key = `${turnBaseKey}/${nextRow.id}`;
      if (lastDeckKey !== key) {
        lastDeckKey = key;
        notify('deck', nextRow, pos);
      }
    } else {
      lastDeckKey = null;
    }

    paintPanel(lines);
  }

  function safeRefresh(rethrow) {
    try {
      scan();
    } catch (err) {
      stop();
      if (rethrow) throw err;
    }
  }

  nextState.stop = stop;
  nextState.scan = () => safeRefresh(true);
  globalThis[STATE_KEY] = state = nextState;

  try {
    const watchedHooks = [
      'updateCombat',
      'createCombat',
      'combatStart',
      'canvasReady',
      'updateActor',
      'updateItem',
      'updateToken',
      'createToken',
      'deleteToken',
      'createActiveEffect',
      'updateActiveEffect',
      'deleteActiveEffect'
    ];
    for (const hookName of watchedHooks) {
      hooks.push([
        hookName,
        Hooks.on(hookName, (doc) => {
          if (nextState.ended) return;
          if (hookName === 'updateCombat' && battleId && doc?.id === battleId && doc.started === false) {
            endBattle();
            return;
          }
          if (hookName === 'updateCombat') {
            safeRefresh(false);
          } else {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => safeRefresh(false), DEBOUNCE_MS);
          }
        })
      ]);
    }

    // Optional Midi-QOL signal: only locally initiated, non-blind rolls by bound owned tokens.
    hooks.push([
      'midi-qol.RollComplete',
      Hooks.on('midi-qol.RollComplete', (workflow) => {
        if (
          !battleId ||
          nextState.ended ||
          !canvas?.ready ||
          game.combat?.id !== battleId ||
          game.user?.isGM !== false ||
          identity !== currentIdentity()
        ) {
          return;
        }
        const wfUserId = workflow?.userId ?? workflow?.user?.id;
        if (wfUserId !== game.user.id) return;
        const rollMode = workflow?.rollOptions?.rollMode;
        if (
          workflow?.blind ||
          workflow?.rollOptions?.blind ||
          rollMode === 'blindroll' ||
          rollMode === 'gmroll' ||
          workflow?.item?.system?.secret
        ) {
          return;
        }
        const tokenDoc = (canvas.scene?.tokens?.contents ?? []).find(
          (doc) =>
            doc &&
            doc.id === workflow?.tokenId &&
            !doc.hidden &&
            doc.actor?.isOwner === true &&
            boundIds.includes(doc.actorId)
        );
        if (!tokenDoc || workflow?.actor?.id !== tokenDoc.actorId) return;
        emit('workflow', {
          id: tokenDoc.actorId,
          name: tokenDoc.actor.name,
          round: game.combat.round,
          item: workflow.item?.name ?? '行动',
          attack: Number.isFinite(workflow.attackRoll?.total) ? workflow.attackRoll.total : null,
          rolled: Number.isFinite(workflow.damageRoll?.total) ? workflow.damageRoll.total : null
        });
      })
    ]);

    hooks.push([
      'deleteCombat',
      Hooks.on('deleteCombat', (combat) => {
        if (battleId && combat?.id === battleId) {
          endBattle();
        }
      })
    ]);
  } catch (err) {
    stop();
    throw err;
  }
}

clearTimeout(state.lease);
state.lease = setTimeout(state.stop, LEASE_MS);

if (state.epoch === arg?.epoch && typeof arg?.ack === 'number') {
  state.queue = state.queue.filter((ev) => ev.seq > arg.ack);
}
if (!state.ended) {
  state.scan();
}

return {
  epoch: state.epoch,
  events: state.queue,
  dropped: state.dropped,
  view: state.view,
  ended: state.ended === true
};
