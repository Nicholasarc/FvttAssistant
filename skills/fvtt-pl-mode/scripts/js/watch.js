const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
const c = game.combat ?? null;
const docs = canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean);
const active = c?.combatant ?? null;
const activeDoc = active?.tokenId ? docs.find(d => d.id === active.tokenId) ?? canvas?.scene?.tokens?.get?.(active.tokenId) ?? null : null;
const activeActor = activeDoc?.actor ?? null;
let mine = false;
try { mine = !!(active && activeDoc && activeActor?.isOwner === true); } catch (e) { mine = false; }
return {
  isGM: u.isGM === true, userId: u.id, userName: u.name,
  battleId: c?.id ?? null, started: c?.started === true,
  round: c?.round ?? null, index: c?.turn ?? null,
  tokenId: active?.tokenId ?? null, name: active?.name ?? activeDoc?.name ?? null,
  mine, activeTokenOnScene: !!activeDoc
};
