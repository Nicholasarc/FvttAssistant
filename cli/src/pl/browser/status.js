function plResources(actor) {
  const out = { spells: {}, resources: {}, itemUses: [], concentration: null, hp: actor?.system?.attributes?.hp ?? null };
  for (const [k, s] of Object.entries(actor?.system?.spells ?? {})) {
    if (s && typeof s === "object" && Number(s.max ?? 0) > 0) out.spells[k] = { value: s.value ?? 0, max: s.max ?? 0 };
  }
  for (const [k, r] of Object.entries(actor?.system?.resources ?? {})) {
    if (r && typeof r === "object" && Number(r.max ?? 0) > 0) out.resources[k] = { label: r.label ?? k, value: r.value ?? 0, max: r.max ?? 0 };
  }
  for (const it of (actor?.items?.contents ?? Array.from(actor?.items ?? []))) {
    const u = it?.system?.uses;
    const max = Number(u?.max ?? 0);
    if (u && Number.isFinite(max) && max > 0) {
      const spent = Number(u.spent ?? 0);
      const val = u.value != null ? Number(u.value) : Math.max(0, max - (Number.isFinite(spent) ? spent : 0));
      out.itemUses.push({ id: it.id ?? null, name: it.name ?? it.id ?? "item", value: val, max, spent: Number.isFinite(spent) ? spent : 0 });
    }
  }
  for (const e of (actor?.effects?.contents ?? actor?.effects ?? [])) {
    const st = e?.statuses instanceof Set ? Array.from(e.statuses) : Array.from(e?.statuses ?? []);
    if (st.includes("concentrating")) { out.concentration = e.name ?? "concentrating"; break; }
  }
  return out;
}
function plActorSummary(a, linkedTokenId) {
  const r = plResources(a);
  return {
    actorId: a.id, uuid: a.uuid ?? null, name: a.name, img: a.img ?? null, type: a.type,
    level: a.system?.details?.level ?? null,
    hp: { value: r.hp?.value ?? null, max: r.hp?.max ?? null, temp: r.hp?.temp ?? 0 },
    ac: a.system?.attributes?.ac?.value ?? null,
    items: a.items?.size ?? (Array.isArray(a.items) ? a.items.length : null),
    spells: r.spells, resources: r.resources, itemUses: r.itemUses, concentration: r.concentration, linkedTokenId: linkedTokenId ?? null
  };
}
function plCanObserve(a) {
  return !!(a && (a.isOwner === true || Number(a.permission ?? 0) >= 2));
}
function plPublicBarPct(doc, a) {
  const mode = Number(doc?.displayBars ?? 0);
  if (mode !== 30 && mode !== 50) return null; // 仅 HOVER(30) / ALWAYS(50) 对所有玩家公开血条比例，绝不暴露精确 HP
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
const gs = Number(canvas?.grid?.size ?? 100);
const allDocs = canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean);
// 防超游：彻底过滤 GM 隐藏棋子（hidden === true）
const docs = allDocs.filter(d => d && d.hidden !== true);

const tokens = docs.filter(d => d.actor).map(d => {
  const a = d.actor;
  const mine = a.isOwner === true;
  const observable = plCanObserve(a);
  const hpRaw = observable ? (a.system?.attributes?.hp ?? {}) : null;
  const w = Number(d.width ?? 1), h = Number(d.height ?? 1);
  return {
    tokenId: d.id, name: d.name ?? a.name ?? null,
    actorId: observable ? (a.id ?? null) : null,
    actorUuid: observable ? (a.uuid ?? null) : null,
    actorType: observable ? (a.type ?? null) : null,
    mine, observable, linked: d.actorLink !== false,
    disposition: Number.isFinite(Number(d.disposition)) ? Number(d.disposition) : -2,
    hasPlayerOwner: a.hasPlayerOwner === true,
    isCharacter: a.type === "character",
    // 防超游：未获 OBSERVER/OWNER 权限的单位绝不泄露精确 HP 与 AC
    hp: observable ? { value: hpRaw.value ?? null, max: hpRaw.max ?? null, temp: hpRaw.temp ?? 0 } : null,
    barPct: observable ? null : plPublicBarPct(d, a),
    ac: observable ? (a.system?.attributes?.ac?.value ?? null) : null,
    conditions: Array.from(a.statuses ?? []),
    col: Math.floor((d.x ?? 0) / gs), row: Math.floor((d.y ?? 0) / gs),
    cx: (d.x ?? 0) + w * gs / 2, cy: (d.y ?? 0) + h * gs / 2,
    initiative: d.combatant?.initiative ?? null, defeated: !!d.combatant?.defeated, inCombat: !!d.combatant
  };
});

const seen = new Set();
const myActors = [];
for (const d of docs) {
  const a = d.actor;
  if (!a || a.isOwner !== true) continue;
  const key = a.uuid ?? a.id;
  if (seen.has(key)) continue;
  seen.add(key);
  myActors.push(plActorSummary(a, d.id));
}
for (const a of (game.actors?.contents ?? Array.from(game.actors ?? []))) {
  if (!a || a.isOwner !== true) continue;
  const key = a.uuid ?? a.id;
  if (seen.has(key)) continue;
  seen.add(key);
  myActors.push(plActorSummary(a, null));
}

const active = c?.combatant ?? null;
const activeDoc = active?.tokenId ? docs.find(d => d.id === active.tokenId) ?? null : null;
const activeActor = activeDoc?.actor ?? null;
let activeIsMine = false;
try { activeIsMine = activeActor?.isOwner === true; } catch (e) { activeIsMine = false; }

const distances = [];
const refToken = (activeIsMine ? tokens.find(t => t.tokenId === active?.tokenId) : null) ?? tokens.find(t => t.mine) ?? null;
if (refToken && typeof canvas?.grid?.measurePath === "function") {
  for (const other of tokens) {
    if (other.tokenId === refToken.tokenId || other.defeated || other.conditions.includes("dead")) continue;
    if (other.observable && other.hp?.value != null && other.hp.value <= 0) continue;
    try {
      const d = canvas.grid.measurePath([{ x: refToken.cx, y: refToken.cy }, { x: other.cx, y: other.cy }])?.distance;
      if (Number.isFinite(d)) distances.push({ from: refToken.tokenId, to: other.tokenId, name: other.name, feet: Math.round(d * 100) / 100 });
    } catch (e) {}
  }
  distances.sort((a, b) => a.feet - b.feet);
}

return {
  ready: game.ready === true,
  isGM: false,
  user: { id: u.id, name: u.name },
  world: { id: game.world?.id ?? null, title: game.world?.title ?? null },
  system: { id: game.system?.id ?? null, version: game.system?.version ?? null },
  battle: c ? {
    id: c.id, round: c.round ?? 0, index: c.turn ?? null, started: c.started === true,
    active: active ? {
      tokenId: activeDoc ? active.tokenId : null,
      name: activeDoc ? (active.name ?? activeDoc.name ?? null) : "未知单位",
      isMine: activeIsMine,
      actorId: activeIsMine ? (activeActor?.id ?? active.actorId ?? null) : null
    } : null
  } : null,
  myTokens: tokens.filter(t => t.mine).map(t => t.tokenId),
  myActors,
  distances,
  tokens: tokens.map(t => ({
    tokenId: t.tokenId, name: t.name, actorId: t.actorId, mine: t.mine, observable: t.observable,
    linked: t.linked, actorType: t.actorType, disposition: t.disposition, hasPlayerOwner: t.hasPlayerOwner, isCharacter: t.isCharacter,
    hp: t.hp, barPct: t.barPct, ac: t.ac,
    conditions: t.conditions, col: t.col, row: t.row, initiative: t.initiative, defeated: t.defeated, inCombat: t.inCombat
  }))
};
