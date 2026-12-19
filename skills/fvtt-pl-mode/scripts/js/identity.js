const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
return {
  ready: game.ready === true,
  userId: u.id,
  name: u.name,
  isGM: u.isGM === true,
  worldId: game.world?.id ?? null,
  worldTitle: game.world?.title ?? null,
  systemId: game.system?.id ?? null,
  systemVersion: game.system?.version ?? null
};
