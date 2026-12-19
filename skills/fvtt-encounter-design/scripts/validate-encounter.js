// Foundry debug-eval script body. Read back the active scene's tokens, check overlaps/bounds,
// and summarize the actors & journal. arg: { journalId?: string, sceneId?: string }
const scene = (arg && arg.sceneId) ? game.scenes.get(arg.sceneId) : (game.scenes.active || canvas.scene);
if (!scene) throw new Error("scene not found");
const size = scene.grid?.size ?? canvas.grid?.size ?? 150;
const tokens = scene.tokens.map(t => {
  const a = game.actors.get(t.actorId);
  return {
    id: t.id, name: t.name, actorId: t.actorId, actorName: a?.name,
    x: t.x, y: t.y, w: t.width, h: t.height,
    right: t.x + t.width * size, bottom: t.y + t.height * size,
    hidden: t.hidden, disposition: t.disposition, actorLink: t.actorLink, elevation: t.elevation,
    hp: a ? a.system.attributes.hp.value + "/" + a.system.attributes.hp.max : null,
    ac: a ? a.system.attributes.ac.value : null
  };
});
const overlaps = [];
for (let i = 0; i < tokens.length; i++) for (let j = i + 1; j < tokens.length; j++) {
  const a = tokens[i], b = tokens[j];
  if (a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y) overlaps.push([a.name, b.name]);
}
const outOfBounds = tokens.filter(t => t.x < 0 || t.y < 0 || t.right > scene.width || t.bottom > scene.height).map(t => t.name);
const ids = [...new Set(tokens.map(t => t.actorId).filter(Boolean))];
const actors = ids.map(id => {
  const a = game.actors.get(id);
  if (!a) return { id, missing: true };
  return {
    id: a.id, name: a.name, type: a.type, folder: a.folder?.name, cr: a.system.details.cr,
    hpMax: a.system.attributes.hp.max, hpValue: a.system.attributes.hp.value, ac: a.system.attributes.ac.value,
    size: a.system.traits.size, creatureType: a.system.traits.type, items: a.items.size,
    activities: a.items.reduce((n, i) => n + (i.system.activities ? Object.values(i.system.activities.toObject()).length : 0), 0),
    tokenImg: a.prototypeToken.texture.src, source: a.flags?.plutonium?.source
  };
});
const journal = arg && arg.journalId && game.journal.get(arg.journalId)
  ? (j => ({ id: j.id, name: j.name, pages: j.pages.map(p => ({ id: p.id, name: p.name, type: p.type, chars: (p.text?.content || "").length })), ownership: j.ownership }))(game.journal.get(arg.journalId))
  : null;
return {
  scene: { id: scene.id, name: scene.name, active: scene.isActive, size, columns: scene.grid?.columns, rows: scene.grid?.rows },
  tokenCount: tokens.length, tokens, overlaps, outOfBounds, actors, journal,
  combat: game.combat ? { id: game.combat.id, active: game.combat.started, round: game.combat.round } : null
};
