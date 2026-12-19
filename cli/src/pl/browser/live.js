function plCanObserve(a) {
  return !!(a && (a.isOwner === true || Number(a.permission ?? 0) >= 2));
}
function plPublicBarPct(doc, a) {
  const mode = Number(doc?.displayBars ?? 0);
  if (mode !== 30 && mode !== 50) return null;
  const hp = a?.system?.attributes?.hp;
  const max = Number(hp?.max ?? 0);
  if (!Number.isFinite(max) || max <= 0) return null;
  const val = Number(hp?.value ?? 0);
  if (!Number.isFinite(val)) return null;
  return Math.max(0, Math.min(100, Math.round((val / max) * 100)));
}

const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
if (u.isGM === true) throw new Error("PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号；请切换玩家账号或改用 DM 身份。");

const rawC = game.combat ?? null;
const c = (rawC && (!rawC.scene?.id || !canvas?.scene?.id || rawC.scene.id === canvas.scene.id) && rawC.active !== false) ? rawC : null;
const allDocs = canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean);
// 防超游：彻底过滤 GM 隐藏棋子（hidden === true）
const docs = allDocs.filter(d => d && d.hidden !== true);

const active = c?.combatant ?? null;
const activeDoc = active?.tokenId ? docs.find(d => d.id === active.tokenId) ?? null : null;
const activeActor = activeDoc?.actor ?? null;
let activeIsMine = false;
try { activeIsMine = !!(activeDoc && activeActor?.isOwner === true); } catch (e) { activeIsMine = false; }

const resources = { spells: {}, resources: {}, itemUses: [], concentration: null, hp: null };
if (activeIsMine && activeActor) {
  resources.hp = activeActor.system?.attributes?.hp ?? null;
  for (const [k, s] of Object.entries(activeActor.system?.spells ?? {})) {
    if (s && typeof s === "object" && Number(s.max ?? 0) > 0) resources.spells[k] = { value: s.value ?? 0, max: s.max ?? 0 };
  }
  for (const [k, r] of Object.entries(activeActor.system?.resources ?? {})) {
    if (r && typeof r === "object" && Number(r.max ?? 0) > 0) resources.resources[k] = { label: r.label ?? k, value: r.value ?? 0, max: r.max ?? 0 };
  }
  for (const it of (activeActor.items?.contents ?? Array.from(activeActor.items ?? []))) {
    const uses = it?.system?.uses;
    const max = Number(uses?.max ?? 0);
    if (uses && Number.isFinite(max) && max > 0) {
      const spent = Number(uses.spent ?? 0);
      const val = uses.value != null ? Number(uses.value) : Math.max(0, max - (Number.isFinite(spent) ? spent : 0));
      resources.itemUses.push({ id: it.id ?? null, name: it.name ?? it.id ?? "item", value: val, max, spent: Number.isFinite(spent) ? spent : 0 });
    }
  }
  for (const e of (activeActor.effects?.contents ?? activeActor.effects ?? [])) {
    const st = e?.statuses instanceof Set ? Array.from(e.statuses) : Array.from(e?.statuses ?? []);
    if (st.includes("concentrating")) { resources.concentration = e.name ?? "concentrating"; break; }
  }
}

const openDialogs = [];
try {
  const titleRe = /Attack Roll|Damage Roll|Saving Throw|Reaction|Midi-QOL|攻击掷骰|伤害掷骰|豁免检定|反应/i;
  for (const w of (foundry?.applications?.instances?.values?.() ?? [])) {
    if (!w?.rendered) continue;
    const title = String(w.title ?? "");
    if (titleRe.test(title) || w.element?.matches?.("dialog[open]") || w.element?.innerText?.includes?.("can use a reaction")) {
      openDialogs.push(title || String(w.id ?? "dialog"));
    }
  }
} catch (e) {}

const visibleIds = new Set(docs.map(d => d.id));
return {
  ready: game.ready === true,
  userId: u.id, userName: u.name, isGM: false,
  battleId: c?.id ?? null, started: c?.started === true, round: c?.round ?? null, turnIndex: c?.turn ?? null,
  activeTokenId: activeDoc ? active.tokenId : null,
  activeName: activeDoc ? (active.name ?? activeDoc.name ?? null) : null,
  activeActorId: activeIsMine ? (activeActor?.id ?? null) : null,
  activeActorName: activeIsMine ? (activeActor?.name ?? null) : null,
  activeActorType: activeIsMine ? (activeActor?.type ?? null) : null,
  activeIsMine,
  activeHp: (activeIsMine && activeActor) ? { value: activeActor.system?.attributes?.hp?.value ?? null, max: activeActor.system?.attributes?.hp?.max ?? null, temp: activeActor.system?.attributes?.hp?.temp ?? 0 } : null,
  resources,
  openDialogs,
  sceneTokens: docs.map(d => {
    const a = d.actor;
    const observable = plCanObserve(a);
    const hpRaw = observable ? (a?.system?.attributes?.hp ?? {}) : null;
    return {
      tokenId: d.id, name: d.name ?? a?.name ?? null,
      isMine: a?.isOwner === true, observable,
      hp: observable ? { value: hpRaw.value ?? null, max: hpRaw.max ?? null, temp: hpRaw.temp ?? 0 } : null,
      barPct: observable ? null : plPublicBarPct(d, a),
      defeated: !!d.combatant?.defeated
    };
  }),
  combatantTokenIds: Array.from(c?.combatants ?? []).map(cb => cb.tokenId ?? null).filter(id => id && visibleIds.has(id))
};
