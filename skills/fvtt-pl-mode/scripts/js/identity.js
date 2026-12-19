const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
if (u.isGM === true) throw new Error("PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号；请切换玩家账号或改用 DM 身份。");
return {
  ready: game.ready === true,
  userId: u.id,
  name: u.name,
  isGM: false,
  worldId: game.world?.id ?? null,
  worldTitle: game.world?.title ?? null,
  systemId: game.system?.id ?? null,
  systemVersion: game.system?.version ?? null
};
