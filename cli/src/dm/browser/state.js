const c = game.combat;
if (!c?.active) return { battleId: null };
if (c.scene?.id && canvas.scene?.id && c.scene.id !== canvas.scene.id) {
  throw new Error('WRONG_SCENE');
}
const gs = canvas.grid.size;
const cIds = new Set((c.combatants?.contents ?? []).filter((cb) => cb.tokenId).map((cb) => cb.tokenId));
const toks = Array.from(canvas.tokens.placeables)
  .filter((t) => t.actor && cIds.has(t.id))
  .map((t) => {
    const hp = t.actor.system.attributes.hp || {};
    const ac = t.actor.system.attributes.ac || {};
    const doc = t.document;
    const dx = doc.x;
    const dy = doc.y;
    return {
      id: t.id,
      name: t.name,
      x: dx,
      y: dy,
      cx: dx + (doc.width * gs) / 2,
      cy: dy + (doc.height * gs) / 2,
      col: Math.floor(dx / gs),
      row: Math.floor(dy / gs),
      hp: hp.value,
      max: hp.max,
      temp: hp.temp || 0,
      ac: ac.value ?? null,
      conditions: Array.from(t.actor.statuses || []),
      defeated: t.document.combatant?.defeated ?? null,
      initiative: t.document.combatant?.initiative ?? null
    };
  });
const dist = [];
const full = !!arg.allDistances;
const actor = c.combatant?.tokenId;
function measure(a, b) {
  dist.push([a.id, b.id, canvas.grid.measurePath([{ x: a.cx, y: a.cy }, { x: b.cx, y: b.cy }]).distance]);
}
if (full) {
  for (let i = 0; i < toks.length; i++) {
    for (let j = i + 1; j < toks.length; j++) measure(toks[i], toks[j]);
  }
} else {
  const a = toks.find((t) => t.id === actor);
  if (a) {
    for (const b of toks) {
      if (b !== a && !b.defeated && b.hp > 0) measure(a, b);
    }
  }
}
return {
  battleId: c?.id ?? null,
  round: c?.round ?? null,
  index: c?.turn ?? null,
  started: !!c?.started,
  active: c?.combatant ? { tokenId: c.combatant.tokenId, name: c.combatant.name } : null,
  tokens: toks,
  dist
};
