// PL 模式页面端监听：支持 Foundry 原生 Hooks.on('updateCombat'/'deleteCombat'/'createCombat') 事件驱动唤醒
// 严格防越权与防超游：强制非 GM 账号、彻底过滤 hidden=true 隐藏棋子、不读取敌方数值。
const battleId = arg?.battleId ? String(arg.battleId) : "";
let skipTurnKey = arg?.skipTurnKey ? String(arg.skipTurnKey) : "";
const skipOnDeckKey = arg?.skipOnDeckKey ? String(arg.skipOnDeckKey) : "";
const waitMs = Number(arg?.waitMs ?? 0);
const enableOnDeck = arg?.enableOnDeck !== false;
const notifyToast = arg?.notifyToast !== false;
const standby = arg?.standby === true;
const filterTokenIds = Array.isArray(arg?.filterTokenIds)
  ? arg.filterTokenIds.map(s => String(s).trim()).filter(Boolean)
  : [];
const filterActorIds = Array.isArray(arg?.filterActorIds)
  ? arg.filterActorIds.map(s => String(s).trim()).filter(Boolean)
  : [];
const hasFilter = filterTokenIds.length > 0 || filterActorIds.length > 0;
let lastRound = Number.isInteger(arg?.lastRound) ? Number(arg.lastRound) : null;
let lastTurn = Number.isInteger(arg?.lastTurn) ? Number(arg.lastTurn) : null;

function matchesFilter(doc) {
  if (!hasFilter) return true;
  if (!doc) return false;
  if (filterTokenIds.length > 0 && filterTokenIds.includes(String(doc.id ?? ""))) return true;
  if (filterActorIds.length > 0 && filterActorIds.includes(String(doc.actor?.id ?? ""))) return true;
  return false;
}
let sawRewind = false;
let rewindFromRound = null;
let rewindFromTurn = null;

function parseTurnKey(k) {
  if (!k || typeof k !== "string") return null;
  const parts = k.split(":");
  if (parts.length < 4) return null;
  const r = Number.parseInt(parts[1], 10);
  const t = Number.parseInt(parts[2], 10);
  if (!Number.isFinite(r) || !Number.isFinite(t)) return null;
  return { battleId: parts[0], round: r, turn: t, tokenId: parts.slice(3).join(":") };
}

function cmpPos(r1, t1, r2, t2) {
  if (r1 !== r2) return r1 < r2 ? -1 : 1;
  if (t1 !== t2) return t1 < t2 ? -1 : 1;
  return 0;
}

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
  let rawMine = false;
  try { rawMine = !!(active && activeDoc && activeActor?.isOwner === true); } catch (e) { rawMine = false; }
  const mine = rawMine && matchesFilter(activeDoc);

  const curKey = (c && c.started === true && active?.tokenId) ? `${c.id}:${c.round}:${c.turn}:${active.tokenId}` : "";
  const curRound = Number.isInteger(c?.round) ? Number(c.round) : null;
  const curTurn = Number.isInteger(c?.turn) ? Number(c.turn) : null;

  // 检测 DM 手动回退回合序（例如点多了或回头补前一个单位的行动）
  let rewound = false;
  if (c && c.started === true && curRound !== null && curTurn !== null) {
    if (lastRound !== null && lastTurn !== null && cmpPos(curRound, curTurn, lastRound, lastTurn) < 0) {
      rewound = true;
      sawRewind = true;
      rewindFromRound = lastRound;
      rewindFromTurn = lastTurn;
    }
    lastRound = curRound;
    lastTurn = curTurn;
  }

  // 仅当回合序严格向前越过 skipTurnKey 时才清除它；回退时不清除，防止 DM 回退后再前进造成重复触发
  if (skipTurnKey && curKey && curKey !== skipTurnKey) {
    const parsedSkip = parseTurnKey(skipTurnKey);
    if (parsedSkip && curRound !== null && curTurn !== null && String(c?.id ?? "") === parsedSkip.battleId) {
      if (cmpPos(curRound, curTurn, parsedSkip.round, parsedSkip.turn) > 0) {
        skipTurnKey = "";
      }
    } else if (!rewound) {
      skipTurnKey = "";
    }
  }

  // 检查「前一位正在行动，下一位就轮到我」（仅在 >=3 名参战者的多人团战中触发）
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
      if (candDoc.actor.isOwner === true && matchesFilter(candDoc)) {
        onDeck = true;
        nextTokenId = candDoc.id;
        nextName = cand.name ?? candDoc.name ?? candDoc.actor.name ?? null;
        onDeckKey = `${c.id}:${c.round}:${c.turn}:${nextTokenId}`;
      }
      break;
    }
  }

  return {
    ready: true,
    isGM: false, userId: u.id, userName: u.name,
    battleId: c?.id ?? null, started: c?.started === true,
    round: c?.round ?? null, index: c?.turn ?? null,
    tokenId: activeDoc ? active.tokenId : null,
    name: activeDoc ? (active.name ?? activeDoc.name ?? null) : null,
    mine, rawMine, activeTokenOnScene: !!activeDoc,
    curKey, skipTurnKey,
    rewound: rewound || sawRewind,
    prevRound: rewindFromRound,
    prevTurn: rewindFromTurn,
    onDeck, onDeckKey, nextTokenId, nextName, combatantCount
  };
}

function classify(st) {
  if (st.ready === false) return "not_ready";
  if (standby) {
    if (st.battleId && st.started === true) return "battle_started";
    return null;
  }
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

function playWindChime(ev) {
  try {
    const AC = typeof window !== "undefined" ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AC) return;
    const ctx = new AC();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    // 清亮风铃和弦：my_turn 上行三音风铃，on_deck 柔和双音风铃
    const notes = ev === "my_turn" ? [783.99, 1046.5, 1318.51, 1567.98] : [659.25, 987.77, 1318.51];
    const now = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const start = now + idx * 0.085;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.65);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.7);
    });
    setTimeout(() => { try { ctx.close(); } catch (e) {} }, 1500);
  } catch (e) {}
}

function showInPageCard(ev, tag, title, body) {
  if (typeof document === "undefined" || !document.body) return false;
  try {
    const accent = ev === "my_turn" ? "#10B981" : "#F59E0B";
    const old = document.getElementById("fvtt-pl-floating-toast");
    if (old) old.remove();

    const card = document.createElement("div");
    card.id = "fvtt-pl-floating-toast";
    card.style.cssText = [
      "position:fixed",
      "right:18px",
      "bottom:18px",
      "z-index:999999",
      "width:348px",
      "display:flex",
      "border-radius:12px",
      "overflow:hidden",
      "background:rgba(24,28,36,0.96)",
      "border:1px solid rgba(255,255,255,0.14)",
      "box-shadow:0 12px 32px rgba(0,0,0,0.48)",
      "font-family:'Microsoft YaHei UI','Segoe UI',sans-serif",
      "cursor:pointer",
      "opacity:0",
      "transform:translateY(10px)",
      "transition:opacity 0.2s ease,transform 0.2s ease"
    ].join(";");

    const bar = document.createElement("div");
    bar.style.cssText = `width:4px;flex:0 0 4px;background:${accent};`;

    const content = document.createElement("div");
    content.style.cssText = "flex:1;padding:12px 14px 13px 14px;";

    const head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;margin-bottom:4px;";

    const tagEl = document.createElement("div");
    tagEl.textContent = tag;
    tagEl.style.cssText = `font-size:11px;font-weight:600;color:${accent};`;

    const closeEl = document.createElement("span");
    closeEl.textContent = "✕";
    closeEl.style.cssText = "font-size:12px;color:#94A3B8;padding:0 4px;";

    const titleEl = document.createElement("div");
    titleEl.textContent = title;
    titleEl.style.cssText = "font-size:14px;font-weight:600;color:#F8FAFC;margin-bottom:4px;line-height:1.35;";

    const bodyEl = document.createElement("div");
    bodyEl.textContent = body;
    bodyEl.style.cssText = "font-size:12px;color:#94A3B8;line-height:1.5;";

    head.appendChild(tagEl);
    head.appendChild(closeEl);
    content.appendChild(head);
    content.appendChild(titleEl);
    content.appendChild(bodyEl);
    card.appendChild(bar);
    card.appendChild(content);

    const dismiss = () => {
      card.style.opacity = "0";
      card.style.transform = "translateY(10px)";
      setTimeout(() => { try { card.remove(); } catch (e) {} }, 220);
    };
    card.addEventListener("click", dismiss);
    document.body.appendChild(card);
    requestAnimationFrame(() => {
      card.style.opacity = "1";
      card.style.transform = "translateY(0)";
    });
    setTimeout(dismiss, 8000);
    return true;
  } catch (e) {
    return false;
  }
}

function maybeToast(st, ev) {
  if (!notifyToast) return;
  try {
    if (ev === "on_deck") {
      const who = st.nextName || "你的角色";
      const cur = st.name || "前一位";
      const shown = showInPageCard(
        ev,
        "FVTT 助手 · 预备提醒",
        `即将轮到 ${who} 行动`,
        `${cur} 正在操作，准备出手（点卡片可关闭）`
      );
      if (shown) {
        playWindChime(ev);
      } else if (typeof ui !== "undefined" && ui?.notifications?.info) {
        ui.notifications.info(`即将轮到 ${who} 行动，准备出手！`);
      }
    } else if (ev === "my_turn") {
      const who = st.name || "你的角色";
      const shown = showInPageCard(
        ev,
        "FVTT 助手 · 你的回合",
        `轮到 ${who} 行动了！`,
        `第 ${st.round ?? "?"} 轮已轮到你，助手正在生成建议（点卡片可关闭）`
      );
      if (shown) {
        playWindChime(ev);
      } else if (typeof ui !== "undefined" && ui?.notifications?.info) {
        ui.notifications.info(`轮到 ${who} 行动了！`);
      }
    }
  } catch (e) {}
}

const first = inspect();
const firstEv = classify(first);
if (firstEv) {
  if (firstEv === "on_deck" || firstEv === "my_turn") maybeToast(first, firstEv);
  return { ...first, event: firstEv, eventSource: "immediate" };
}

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
          if (ev === "on_deck" || ev === "my_turn") maybeToast(st, ev);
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
          if (ev === "on_deck" || ev === "my_turn") maybeToast(st, ev);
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
