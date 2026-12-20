/*
 * fvtt-dm 页面端公共库（由 snippets.ts 内联注入：lib + 操作代码 + const arg = ...）
 * 不是独立脚本：顶层 const D 定义后由后续代码 return。
 * 账本主持久化保存在 GM 本地 <ledgerDir>\<battleId>\ledger.json（通过 arg.__localLedgers 传入，返回后由 Node 落盘），
 * 仅在 GM 浏览器内存 globalThis.__fvttDeputyLedgers 缓存，严禁写入全员广播的 Combat.flags.world.deputyLedger 以防向玩家泄密。
 */
const D = (() => {
  const FLAG = "world";
  const KEY = "deputyLedger";
  const MEM_KEY = "__fvttDeputyLedgers";
  const cloneObj = v => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const getMemStore = () => {
    if (!globalThis[MEM_KEY] || typeof globalThis[MEM_KEY] !== "object") globalThis[MEM_KEY] = {};
    return globalThis[MEM_KEY];
  };
  const now = () => new Date().toISOString();
  const arr = v => (v == null ? [] : (v instanceof Set ? Array.from(v) : Array.isArray(v) ? v : Array.from(v)));
  const r1 = n => Math.round(n * 100) / 100;

  function combatOrThrow(battleId) {
    const c = game.combat;
    if (!c) throw new Error("NO_ACTIVE_COMBAT");
    if (battleId && c.id !== battleId) throw new Error("BATTLE_MISMATCH active=" + c.id + " expected=" + battleId);
    return c;
  }
  function tokenOf(id) {
    const t = canvas.tokens.get(id) ?? canvas.scene?.tokens?.get(id);
    if (!t) throw new Error("TOKEN_NOT_FOUND " + id);
    return t;
  }

  function deriveMax(cb) {
    const actor = cb.tokenId ? tokenOf(cb.tokenId)?.actor : null;
    const mv = actor?.system?.attributes?.movement || {};
    let legendary = 0, lair = 0, lr = 0;
    for (const it of actor?.items?.contents ?? []) {
      const desc = (it.system?.description?.value || "").replace(/<[^>]+>/g, " ");
      const m = desc.match(/Legendary Action Uses:\s*(\d+)/i) || desc.match(/can take (\d+) legendary actions/i);
      if (m) legendary = Math.max(legendary, Number(m[1]));
      let acts = {};
      try { acts = it.system?.activities?.toObject ? it.system.activities.toObject() : {}; } catch (e) {}
      if (Object.values(acts).some(a => a.activation?.type === "lair")) lair = Math.max(lair, 1);
      if (/legendary resistance/i.test(it.name)) {
        const lab = String(it.system?.uses?.label || "") + " " + String(it.name || "");
        const mm = lab.match(/(\d+)\s*\/\s*(day|short rest|long rest)/i);
        const mx = Number(it.system?.uses?.max);
        if (Number.isFinite(mx) && mx > 0) lr = Math.max(lr, mx);
        else if (mm) lr = Math.max(lr, Number(mm[1]));
      }
    }
    if (!legendary) {
      let hasLeg = false;
      for (const it of actor?.items?.contents ?? []) {
        try {
          if (Object.values(it.system.activities.toObject()).some(a => a.activation?.type === "legendary")) hasLeg = true;
        } catch (e) {}
      }
      if (hasLeg) legendary = 3; // 有传奇动作条目却读不到次数：按常见默认 3，可在 overrides 里覆盖
    }
    return {
      action: 1, bonus: 1, reaction: 1,
      movementFt: Number(mv.walk ?? mv.speed ?? 0) || 30,
      legendary, lair, legendaryResistance: lr
    };
  }

  function newLedger(combat) {
    return {
      schema: "deputy.ledger.v1", battleId: combat.id,
      sceneId: combat.scene?.id ?? canvas.scene?.id ?? null,
      createdAt: now(), updatedAt: now(),
      round: combat.round ?? 1, turnIndex: combat.turn ?? 0,
      combatants: {}, events: [], notes: []
    };
  }

  function ensureEntries(l, combat) {
    for (const cb of (combat.combatants?.contents ?? combat.combatants ?? [])) {
      if (!l.combatants[cb.tokenId]) {
        l.combatants[cb.tokenId] = {
          name: cb.name || cb.tokenId, tokenId: cb.tokenId, actorId: cb.actorId ?? null,
          max: deriveMax(cb),
          state: { actionUsed: 0, bonusUsed: 0, reactionUsed: 0, movementUsedFt: 0, legendaryUsed: 0, lrUsed: 0, lairRound: null, lairUsed: 0, turnKey: null }
        };
      }
    }
  }

  function autoRefresh(l, combat) {
    l.round = combat.round ?? 1;
    l.turnIndex = combat.turn ?? 0;
    const cur = combat.combatant;
    if (cur) {
      const e = l.combatants[cur.tokenId];
      if (e) {
        const key = `${l.round}:${l.turnIndex}`;
        if (e.state.turnKey !== key) {
          e.state.turnKey = key;
          e.state.actionUsed = 0; e.state.bonusUsed = 0; e.state.reactionUsed = 0;
          e.state.movementUsedFt = 0; e.state.legendaryUsed = 0;
        }
      }
    }
    return l;
  }

  async function save(combat, l) {
    l.updatedAt = now();
    l.round = combat.round ?? l.round;
    l.turnIndex = combat.turn ?? l.turnIndex;
    getMemStore()[combat.id] = cloneObj(l);
    return l;
  }

  async function load(combat, opts = {}) {
    const hasLocalMap = typeof arg !== "undefined" && arg && typeof arg === "object" && arg.__localLedgers && typeof arg.__localLedgers === "object";
    let l = hasLocalMap
      ? (cloneObj(arg.__localLedgers[combat.id]) || cloneObj(combat.getFlag?.(FLAG, KEY)))
      : (cloneObj(getMemStore()[combat.id]) || cloneObj(combat.getFlag?.(FLAG, KEY)));
    if (!l) l = newLedger(combat);
    ensureEntries(l, combat);
    if (opts.overrides) {
      for (const id of Object.keys(opts.overrides)) {
        if (l.combatants[id]) Object.assign(l.combatants[id].max, opts.overrides[id]);
      }
    }
    if (!opts.noSave) autoRefresh(l, combat);
    if (!opts.noSave) await save(combat, l);
    return l;
  }

  function ev(l, e) {
    const x = { id: foundry.utils.randomID(8), at: now(), round: l.round, turnIndex: l.turnIndex, ...e };
    l.events.push(x);
    if (l.events.length > 3000) l.events.splice(0, l.events.length - 3000);
    return x;
  }

  // kind: action | bonus | reaction | legendary | lair | legendaryResistance | movement
  function budget(l, tokenId, kind) {
    const e = l.combatants[tokenId];
    if (!e) throw new Error("NOT_IN_LEDGER " + tokenId);
    const st = e.state, mx = e.max;
    if (kind === "action") return { used: st.actionUsed, max: mx.action };
    if (kind === "bonus") return { used: st.bonusUsed, max: mx.bonus };
    if (kind === "reaction") return { used: st.reactionUsed, max: mx.reaction };
    if (kind === "legendary") return { used: st.legendaryUsed, max: mx.legendary };
    if (kind === "legendaryResistance") return { used: st.lrUsed, max: mx.legendaryResistance };
    if (kind === "lair") return { used: st.lairRound === l.round ? st.lairUsed : 0, max: mx.lair };
    if (kind === "movement") return { used: st.movementUsedFt, max: mx.movementFt };
    throw new Error("UNKNOWN_BUDGET_KIND " + kind);
  }

  function spend(l, tokenId, kind, amount = 1, force = false) {
    const e = l.combatants[tokenId];
    if (!e) throw new Error("NOT_IN_LEDGER " + tokenId);
    const st = e.state, mx = e.max;
    const amountN = Number(amount);
    if (kind === "movement") {
      if (!force && st.movementUsedFt + amountN > mx.movementFt + 1e-6) throw new Error(`BUDGET_EXCEEDED movement ${st.movementUsedFt}+${amountN}>${mx.movementFt}`);
      st.movementUsedFt = r1(st.movementUsedFt + amountN);
      return { used: st.movementUsedFt, max: mx.movementFt };
    }
    const map = {
      action: ["actionUsed", mx.action], bonus: ["bonusUsed", mx.bonus], reaction: ["reactionUsed", mx.reaction],
      legendary: ["legendaryUsed", mx.legendary], legendaryResistance: ["lrUsed", mx.legendaryResistance]
    };
    if (kind === "lair") {
      if (st.lairRound !== l.round) { st.lairRound = l.round; st.lairUsed = 0; }
      if (!force && st.lairUsed + amountN > (Number(mx.lair) || 0)) throw new Error(`BUDGET_EXCEEDED lair ${st.lairUsed}+${amountN}>${mx.lair}`);
      st.lairUsed += amountN;
      return { used: st.lairUsed, max: mx.lair };
    }
    const pair = map[kind];
    if (!pair) throw new Error("UNKNOWN_BUDGET_KIND " + kind);
    const [field, max] = pair;
    if (!force && st[field] + amountN > (Number(max) || 0)) throw new Error(`BUDGET_EXCEEDED ${kind} ${st[field]}+${amountN}>${max}`);
    st[field] += amountN;
    return { used: st[field], max };
  }

  function summary(l) {
    return Object.values(l.combatants).map(e => ({
      tokenId: e.tokenId, name: e.name,
      action: "actionUsed" in e.state ? `${e.state.actionUsed}/${e.max.action}` : null,
      bonus: `${e.state.bonusUsed}/${e.max.bonus}`, reaction: `${e.state.reactionUsed}/${e.max.reaction}`,
      movement: `${e.state.movementUsedFt}/${e.max.movementFt}ft`,
      legendary: `${e.state.legendaryUsed}/${e.max.legendary}`, lr: `${e.state.lrUsed}/${e.max.legendaryResistance}`,
      lair: e.max.lair ? `${e.state.lairRound === l.round ? e.state.lairUsed : 0}/${e.max.lair}` : "-"
    }));
  }

  // 同步 NPC defeated 标记：NPC 且 HP<=0 → defeated=true（玩家角色不动）
  async function syncDefeated(combat, opts = {}) {
    const changed = [];
    for (const cb of (combat.combatants?.contents ?? [])) {
      if (!cb.tokenId) continue;
      if (opts.only && !opts.only.includes(cb.tokenId)) continue;
      const token = canvas.tokens.get(cb.tokenId) ?? canvas.scene?.tokens?.get(cb.tokenId);
      const actor = token?.actor; if (!actor) continue;
      if (actor.type !== "npc" && !opts.includeCharacters) continue;
      const hp = Number(actor.system?.attributes?.hp?.value ?? 1);
      const want = hp <= 0;
      if (!!cb.defeated !== want) {
        const update = { defeated: want };
        if (want) update.initiative = cb.initiative; // 不改先攻，只改 defeated
        await cb.update?.({ defeated: want }) ?? combat.updateEmbeddedDocuments("Combatant", [{ _id: cb.id, defeated: want }]);
        changed.push({ tokenId: cb.tokenId, name: cb.name, hp, defeated: want });
      }
    }
    return changed;
  }

  return { FLAG, now, arr, r1, combatOrThrow, tokenOf, deriveMax, ensureEntries, autoRefresh, save, load, ev, budget, spend, summary, syncDefeated };
})();

