const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
const c = game.combat ?? null;
const docs = canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean);
const active = c?.combatant ?? null;
const activeDoc = active?.tokenId ? docs.find(d => d.id === active.tokenId) ?? canvas?.scene?.tokens?.get?.(active.tokenId) ?? null : null;
const activeActor = activeDoc?.actor ?? null;
let activeIsMine = false;
try { activeIsMine = !!(activeDoc && activeActor?.isOwner === true); } catch (e) { activeIsMine = false; }
const resources = { spells: {}, resources: {}, concentration: null, hp: activeActor?.system?.attributes?.hp ?? null };
if (activeActor) {
  for (const [k, s] of Object.entries(activeActor.system?.spells ?? {})) {
    if (s && typeof s === "object" && Number(s.max ?? 0) > 0) resources.spells[k] = { value: s.value ?? 0, max: s.max ?? 0 };
  }
  for (const [k, r] of Object.entries(activeActor.system?.resources ?? {})) {
    if (r && typeof r === "object" && Number(r.max ?? 0) > 0) resources.resources[k] = { label: r.label ?? k, value: r.value ?? 0, max: r.max ?? 0 };
  }
  for (const e of (activeActor.effects?.contents ?? activeActor.effects ?? [])) {
    const st = e?.statuses instanceof Set ? Array.from(e.statuses) : Array.from(e?.statuses ?? []);
    if (st.includes("concentrating")) { resources.concentration = e.name ?? "concentrating"; break; }
  }
}
return {
  userId: u.id, userName: u.name, isGM: u.isGM === true,
  battleId: c?.id ?? null, started: c?.started === true, round: c?.round ?? null, turnIndex: c?.turn ?? null,
  activeTokenId: active?.tokenId ?? null, activeName: active?.name ?? activeDoc?.name ?? null,
  activeActorId: activeActor?.id ?? null, activeActorName: activeActor?.name ?? null,
  activeIsMine,
  activeHp: activeActor ? { value: activeActor.system?.attributes?.hp?.value ?? null, max: activeActor.system?.attributes?.hp?.max ?? null, temp: activeActor.system?.attributes?.hp?.temp ?? 0 } : null,
  resources,
  sceneTokens: docs.map(d => {
    const a = d.actor;
    const hp = a?.system?.attributes?.hp ?? {};
    return { tokenId: d.id, name: d.name ?? a?.name ?? null, isMine: a?.isOwner === true, hp: { value: hp.value ?? null, max: hp.max ?? null, temp: hp.temp ?? 0 }, defeated: !!d.combatant?.defeated };
  }),
  combatantTokenIds: Array.from(c?.combatants ?? []).map(cb => cb.tokenId ?? null).filter(Boolean)
};
