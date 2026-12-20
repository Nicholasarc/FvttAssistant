// DM 侧事件驱动战斗监听器：Hooks.on('updateCombat'/'deleteCombat'/'createCombat'/'createChatMessage')
const waitMs = Math.max(200, Math.min(Number(arg.waitMs) || 45000, 120000));
const battleId = arg.battleId ? String(arg.battleId) : '';
const myTokenIds = Array.isArray(arg.myTokenIds) ? arg.myTokenIds.map((x) => String(x)).filter(Boolean) : [];
const mySet = new Set(myTokenIds);
const watchTriggers = arg.watchTriggers !== false;
const anyTurn = !!arg.anyTurn;
const standby = !!arg.standby;
const skipTurnKey = arg.skipTurnKey ? String(arg.skipTurnKey) : '';
let lastTs = Number(arg.lastTs || 0);
let prevRound = typeof arg.lastRound === 'number' && Number.isFinite(arg.lastRound) ? arg.lastRound : null;
let prevTurn = typeof arg.lastTurn === 'number' && Number.isFinite(arg.lastTurn) ? arg.lastTurn : null;

if (typeof game === 'undefined' || !game?.ready) {
  return { ready: false, event: 'not_ready', lastTs: Date.now() };
}
if (!game.user?.isGM) {
  throw new Error('DM_REQUIRES_GM 当前账号不是 GM（' + (game.user?.name || 'unknown') + '）；DM 监听必须使用 GM 账号');
}

function cmpPos(r1, t1, r2, t2) {
  if (r1 !== r2) return r1 - r2;
  return t1 - t2;
}

function parseSkipKey(key) {
  const parts = String(key || '').split(':');
  if (parts.length < 4) return null;
  const r = Number(parts[1]);
  const t = Number(parts[2]);
  if (!Number.isFinite(r) || !Number.isFinite(t)) return null;
  return { battle: parts[0], round: r, turn: t, tokenId: parts.slice(3).join(':') };
}

function extractHitsFromMessage(m) {
  if (!m || !myTokenIds.length) return null;
  const f = m.flags?.['midi-qol'];
  if (!f) return null;
  const mt = f.messageType;
  if (!mt) return null;
  const tgt = [];
  const push = (v) => {
    if (Array.isArray(v)) {
      for (const x of v) tgt.push(typeof x === 'string' ? x : (x?.uuid ?? x?.tokenId ?? ''));
    }
  };
  push(f.targets);
  push(f.hitTargetUuids);
  push(f.saveUuids);
  push(f.failedSaveUuids);
  push(f.superSaverUuids);
  push(f.semiSuperSaverUuids);
  push(f.criticalSaveUuids);
  push(f.fumbleSaveUuids);
  const mine = Array.from(new Set(tgt.filter((u) => myTokenIds.some((id) => u === id || u.endsWith('.' + id)))));
  if (!mine.length) return null;
  return {
    id: m.id,
    ts: m.timestamp || Date.now(),
    type: mt,
    speaker: m.speaker?.alias ?? null,
    targets: mine,
    isHit: f.isHit ?? null,
    itemCardId: f.itemCardId ?? null
  };
}

function scanRecentHits() {
  if (!watchTriggers || !myTokenIds.length) return [];
  const out = [];
  const msgs = game.messages?.contents ?? [];
  for (const m of msgs.slice(-40)) {
    const ts = m.timestamp || 0;
    if (ts <= lastTs) continue;
    const hit = extractHitsFromMessage(m);
    if (hit) out.push(hit);
  }
  return out;
}

function evaluateState(source, extraHit) {
  const now = Date.now();
  const c = game.combat;
  const activeId = c?.id ?? null;
  const started = !!(c && c.started);

  if (standby) {
    if (c && started) {
      return {
        ready: true,
        event: 'battle_started',
        eventSource: source,
        battleId: activeId,
        round: c.round ?? null,
        index: c.turn ?? null,
        tokenId: c.combatant?.tokenId ?? null,
        name: c.combatant?.name ?? null,
        lastTs: now
      };
    }
    return null;
  }

  if (battleId && activeId !== battleId) {
    return {
      ready: true,
      event: activeId ? 'battle_changed' : 'ended',
      eventSource: source,
      battleId: activeId,
      ended: !activeId || !started,
      lastTs: now
    };
  }
  if (!c || !started) {
    return {
      ready: true,
      event: 'ended',
      eventSource: source,
      battleId: activeId,
      ended: true,
      lastTs: now
    };
  }

  const curRound = c.round ?? 0;
  const curTurn = c.turn ?? 0;
  const curTok = c.combatant?.tokenId ?? null;
  const curName = c.combatant?.name ?? null;
  const turnKey = `${c.id}:${curRound}:${curTurn}:${curTok ?? ''}`;

  let rewound = false;
  let rewoundFrom = null;
  if (prevRound !== null && prevTurn !== null && cmpPos(curRound, curTurn, prevRound, prevTurn) < 0) {
    rewound = true;
    rewoundFrom = { round: prevRound, turn: prevTurn };
  }

  const skipParsed = parseSkipKey(skipTurnKey);
  let effectiveSkip = skipTurnKey;
  if (skipParsed && skipParsed.battle === c.id && cmpPos(curRound, curTurn, skipParsed.round, skipParsed.turn) > 0) {
    effectiveSkip = '';
  }

  prevRound = curRound;
  prevTurn = curTurn;

  const isMyTurn = curTok && (anyTurn || (mySet.size > 0 && mySet.has(curTok)));
  if (isMyTurn && turnKey !== effectiveSkip) {
    return {
      ready: true,
      event: 'my_turn',
      eventSource: source,
      battleId: c.id,
      round: curRound,
      index: curTurn,
      tokenId: curTok,
      name: curName,
      turnKey,
      skipTurnKey: effectiveSkip,
      rewound,
      prevRound: rewoundFrom ? rewoundFrom.round : null,
      prevTurn: rewoundFrom ? rewoundFrom.turn : null,
      lastTs: now
    };
  }

  const hits = extraHit ? [extraHit] : scanRecentHits();
  if (hits.length > 0) {
    const maxTs = hits.reduce((acc, h) => Math.max(acc, Number(h.ts || 0)), lastTs);
    return {
      ready: true,
      event: 'trigger',
      eventSource: source,
      battleId: c.id,
      round: curRound,
      index: curTurn,
      tokenId: curTok,
      name: curName,
      hits,
      skipTurnKey: effectiveSkip,
      lastTs: Math.max(now, maxTs)
    };
  }

  return null;
}

const immediate = evaluateState('initial', null);
if (immediate) return immediate;

return await new Promise((resolve) => {
  let done = false;
  const hookIds = [];

  function cleanup() {
    for (const [name, id] of hookIds) {
      try { Hooks.off(name, id); } catch { /* ignore */ }
    }
    hookIds.length = 0;
  }

  function finish(payload) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    cleanup();
    resolve(payload);
  }

  const timer = setTimeout(() => {
    const c = game.combat;
    finish({
      ready: true,
      event: 'heartbeat',
      eventSource: 'timer',
      battleId: c?.id ?? null,
      round: c?.round ?? null,
      index: c?.turn ?? null,
      tokenId: c?.combatant?.tokenId ?? null,
      skipTurnKey,
      lastRound: prevRound,
      lastTurn: prevTurn,
      lastTs: Date.now()
    });
  }, waitMs);

  const onCombatEvent = (src) => () => {
    const res = evaluateState(src, null);
    if (res) finish(res);
  };

  if (typeof Hooks !== 'undefined' && typeof Hooks.on === 'function') {
    hookIds.push(['updateCombat', Hooks.on('updateCombat', onCombatEvent('updateCombat'))]);
    hookIds.push(['deleteCombat', Hooks.on('deleteCombat', onCombatEvent('deleteCombat'))]);
    hookIds.push(['createCombat', Hooks.on('createCombat', onCombatEvent('createCombat'))]);
    if (!standby && watchTriggers && myTokenIds.length > 0) {
      const onChatMsg = (src) => (msg) => {
        const hit = extractHitsFromMessage(msg);
        if (!hit) return;
        const res = evaluateState(src, hit);
        if (res) finish(res);
      };
      hookIds.push(['createChatMessage', Hooks.on('createChatMessage', onChatMsg('createChatMessage'))]);
      hookIds.push(['updateChatMessage', Hooks.on('updateChatMessage', onChatMsg('updateChatMessage'))]);
    }
  }
});
