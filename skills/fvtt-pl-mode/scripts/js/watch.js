// PL 模式页面端监听：支持 Foundry 原生 Hooks.on('updateCombat'/'deleteCombat'/'createCombat') 事件驱动唤醒
// 严格防越权与防超游：强制非 GM 账号、彻底过滤 hidden=true 隐藏棋子、不读取敌方数值。
const battleId = arg?.battleId ? String(arg.battleId) : "";
let skipTurnKey = arg?.skipTurnKey ? String(arg.skipTurnKey) : "";
const skipOnDeckKey = arg?.skipOnDeckKey ? String(arg.skipOnDeckKey) : "";
const waitMs = Number(arg?.waitMs ?? 0);
const enableOnDeck = arg?.enableOnDeck !== false;
const notifyToast = arg?.notifyToast !== false;

function inspect() {
  if (game?.ready !== true) {
    return { ready: false };
  }
  const u = game.user;
  if (!u) throw new Error("PL_NO_GAME_USER");
  if (u.isGM === true) throw new Error("PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号；请切换玩家账号或改用 DM 身份。");

  const rawC = game.combat ?? null;
  const c = (rawC && (!rawC.scene?.id || !canvas?.scene?.id || rawC.scene.id === canvas.scene.id) && rawC.active !== false) ? rawC : null;
  const docs = (canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean)).filter(d => d && d.hidden !== true);
  const active = c?.combatant ?? null;
  const activeDoc = active?.tokenId ? docs.find(d => d.id === active.tokenId) ?? null : null;
  const activeActor = activeDoc?.actor ?? null;
  let mine = false;
  try { mine = !!(active && activeDoc && activeActor?.isOwner === true); } catch (e) { mine = false; }

  const curKey = (c && c.started === true && active?.tokenId) ? `${c.id}:${c.round}:${c.turn}:${active.tokenId}` : "";
  if (skipTurnKey && curKey && curKey !== skipTurnKey) {
    skipTurnKey = "";
  }

  // 检查「前一位正在行动，下一位就轮到我」（仅在 >=3 名参战者的多人团战中触发，避免 1v1 刚过回合就刷屏）
  let onDeck = false;
  let onDeckKey = "";
  let nextTokenId = null;
  let nextName = null;
  const turns = Array.isArray(c?.turns) ? c.turns : (Array.isArray(c?.combatants) ? c.combatants : (c?.combatants?.contents ?? []));
  const combatantCount = turns.length;
  if (c && c.started === true && !mine && combatantCount >= 3 && Number.isInteger(c.turn)) {
    for (let offset = 1; offset < combatantCount; offset++) {
      const idx = (c.turn + offset) % combatantCount;
      const cand = turns[idx];
      if (!cand || cand.defeated) continue;
      const candDoc = cand.tokenId ? docs.find(d => d.id === cand.tokenId) ?? null : null;
      if (!candDoc || !candDoc.actor) continue;
      if (candDoc.actor.isOwner === true) {
        onDeck = true;
        nextTokenId = candDoc.id;
        nextName = cand.name ?? candDoc.name ?? candDoc.actor.name ?? null;
        onDeckKey = `${c.id}:${c.round}:${c.turn}:${nextTokenId}`;
      }
      break; // 只看紧接着的下一位有效行动者
    }
  }

  return {
    ready: true,
    isGM: false, userId: u.id, userName: u.name,
    battleId: c?.id ?? null, started: c?.started === true,
    round: c?.round ?? null, index: c?.turn ?? null,
    tokenId: activeDoc ? active.tokenId : null,
    name: activeDoc ? (active.name ?? activeDoc.name ?? null) : null,
    mine, activeTokenOnScene: !!activeDoc,
    curKey, skipTurnKey,
    onDeck, onDeckKey, nextTokenId, nextName, combatantCount
  };
}

function classify(st) {
  if (st.ready === false) return "not_ready";
  if (battleId) {
    if (!st.battleId) return "ended";
    if (String(st.battleId) !== battleId) return "battle_changed";
    if (!st.started) return null;
  } else {
    if (!st.battleId || !st.started) return null;
  }
  if (st.mine === true && st.tokenId) {
    if (!skipTurnKey || st.curKey !== skipTurnKey) return "my_turn";
    return null;
  }
  if (enableOnDeck && st.onDeck === true && st.onDeckKey && st.onDeckKey !== skipOnDeckKey) {
    return "on_deck";
  }
  return null;
}

function maybeToastOnDeck(st) {
  if (!notifyToast) return;
  try {
    if (typeof ui !== "undefined" && ui?.notifications?.info) {
      const who = st.nextName || "你的角色";
      ui.notifications.info(`即将轮到 ${who} 行动，准备出手！`);
    }
  } catch (e) {}
}

const first = inspect();
const firstEv = classify(first);
if (firstEv) {
  if (firstEv === "on_deck") maybeToastOnDeck(first);
  return { ...first, event: firstEv, eventSource: "immediate" };
}

// 若在真实 Foundry 页面（存在 Hooks.on）且给了 waitMs > 0，则挂事件驱动 Promise，毫秒级唤醒、近零轮询开销
if (typeof Hooks !== "undefined" && typeof Hooks?.on === "function" && typeof Hooks?.off === "function" && Number.isFinite(waitMs) && waitMs > 0) {
  return await new Promise((resolve, reject) => {
    let settled = false;
    const registered = [];
    let timer = null;
    function cleanup() {
      if (timer) { clearTimeout(timer); timer = null; }
      for (const [evName, hookId] of registered) {
        try { Hooks.off(evName, hookId); } catch (e) {}
      }
      registered.length = 0;
    }
    function check(source) {
      if (settled) return;
      try {
        const st = inspect();
        const ev = classify(st);
        if (ev) {
          settled = true;
          cleanup();
          if (ev === "on_deck") maybeToastOnDeck(st);
          resolve({ ...st, event: ev, eventSource: source });
        }
      } catch (err) {
        settled = true;
        cleanup();
        reject(err);
      }
    }
    try {
      for (const name of ["updateCombat", "deleteCombat", "createCombat"]) {
        registered.push([name, Hooks.on(name, () => check("hook:" + name))]);
      }
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          const st = inspect();
          const ev = classify(st);
          if (ev === "on_deck") maybeToastOnDeck(st);
          resolve({ ...st, event: ev || "keepalive", eventSource: "timer" });
        } catch (err) {
          reject(err);
        }
      }, waitMs);
    } catch (err) {
      settled = true;
      cleanup();
      reject(err);
    }
  });
}

return { ...first, event: "poll", eventSource: "poll" };
