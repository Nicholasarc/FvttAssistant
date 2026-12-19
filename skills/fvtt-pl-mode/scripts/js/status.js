function plResources(actor) {
  const out = { spells: {}, resources: {}, concentration: null, hp: actor?.system?.attributes?.hp ?? null };
  for (const [k, s] of Object.entries(actor?.system?.spells ?? {})) {
    if (s && typeof s === "object" && Number(s.max ?? 0) > 0) out.spells[k] = { value: s.value ?? 0, max: s.max ?? 0 };
  }
  for (const [k, r] of Object.entries(actor?.system?.resources ?? {})) {
    if (r && typeof r === "object" && Number(r.max ?? 0) > 0) out.resources[k] = { label: r.label ?? k, value: r.value ?? 0, max: r.max ?? 0 };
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
    spells: r.spells, resources: r.resources, concentration: r.concentration, linkedTokenId: linkedTokenId ?? null
  };
}
const u = game.user;
const c = game.combat ?? null;
const gs = Number(canvas?.grid?.size ?? 100);
const docs = canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean);
const tokens = docs.filter(d => d.actor).map(d => {
  const a = d.actor; const hp = a.system?.attributes?.hp ?? {};
  return {
    tokenId: d.id, name: d.name ?? a.name ?? null, actorId: a.id ?? null, actorUuid: a.uuid ?? null,
    actorType: a.type ?? null, mine: a.isOwner === true,
    hp: { value: hp.value ?? null, max: hp.max ?? null, temp: hp.temp ?? 0 },
    ac: a.system?.attributes?.ac?.value ?? null,
    conditions: Array.from(a.statuses ?? []),
    col: Math.floor((d.x ?? 0) / gs), row: Math.floor((d.y ?? 0) / gs),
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
const activeDoc = active?.tokenId ? docs.find(d => d.id === active.tokenId) ?? canvas?.scene?.tokens?.get?.(active.tokenId) ?? null : null;
const activeActor = activeDoc?.actor ?? null;
let activeIsMine = false;
try { activeIsMine = activeActor?.isOwner === true; } catch (e) { activeIsMine = false; }
return {
  ready: game.ready === true,
  isGM: u?.isGM === true,
  user: u ? { id: u.id, name: u.name } : null,
  world: { id: game.world?.id ?? null, title: game.world?.title ?? null },
  system: { id: game.system?.id ?? null, version: game.system?.version ?? null },
  battle: c ? {
    id: c.id, round: c.round ?? 0, index: c.turn ?? null, started: c.started === true,
    active: active ? { tokenId: active.tokenId, name: active.name ?? activeDoc?.name ?? null, isMine: activeIsMine, actorId: activeActor?.id ?? active.actorId ?? null } : null
  } : null,
  myTokens: tokens.filter(t => t.mine).map(t => t.tokenId),
  myActors,
  tokens: tokens.map(t => ({ tokenId: t.tokenId, name: t.name, actorId: t.actorId, mine: t.mine, actorType: t.actorType, hp: t.hp, ac: t.ac, conditions: t.conditions, col: t.col, row: t.row, initiative: t.initiative, defeated: t.defeated, inCombat: t.inCombat }))
};
