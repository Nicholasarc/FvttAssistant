if (game?.ready !== true) throw new Error("FOUNDRY_NOT_READY Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。");
const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
if (u.isGM === true) throw new Error("PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号；请切换玩家账号或改用 DM 身份。");

// 严格写白名单（仅允许非数值的叙事/传记/外貌/物品描述文本字段；严禁改 HP/AC/法术位/资源/金币/等级/属性/伤害/效果）
const ALLOWED_ACTOR_WRITE_FIELDS = new Set([
  "system.details.biography.value",
  "system.details.biography.public",
  "system.details.appearance",
  "system.details.trait",
  "system.details.ideal",
  "system.details.bond",
  "system.details.flaw",
  "system.details.alignment",
  "system.details.gender",
  "system.details.eyes",
  "system.details.height",
  "system.details.faith",
  "system.details.hair",
  "system.details.skin",
  "system.details.age",
  "system.details.weight"
]);
const ALLOWED_ITEM_WRITE_FIELDS = new Set([
  "system.description.value"
]);

const op = arg.op;
const getActor = (id, tokenId) => {
  if (tokenId) {
    const tok = canvas?.scene?.tokens?.get?.(tokenId) ?? null;
    if (!tok || tok.hidden === true) return null;
    return tok.actor ?? null;
  }
  return game.actors?.get?.(id) ?? null;
};
const resolveItem = (actor, itemId, itemName) => {
  if (itemId) { const byId = actor.items?.get?.(itemId) ?? null; if (byId) return byId; }
  const name = itemName || itemId;
  if (!name) return null;
  const all = actor.items?.contents ?? [];
  const exact = all.filter(i => i.name === name || i.id === name);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) throw new Error("PL_ITEM_AMBIGUOUS " + itemName);
  throw new Error("PL_ITEM_NOT_FOUND " + itemName);
};

if (op === "list") {
  const all = game.actors?.contents ?? Array.from(game.actors ?? []);
  const owned = all.filter(a => a.isOwner === true).map(a => ({
    actorId: a.id, name: a.name, type: a.type,
    hp: { value: a.system?.attributes?.hp?.value ?? null, max: a.system?.attributes?.hp?.max ?? null, temp: a.system?.attributes?.hp?.temp ?? 0 },
    ac: a.system?.attributes?.ac?.value ?? null,
    level: a.system?.details?.level ?? null,
    items: a.items?.size ?? null
  }));
  const docs = (canvas?.scene?.tokens?.contents ?? []).filter(d => d && d.hidden !== true);
  const syntheticTokens = docs
    .filter(d => d.actor && d.actor.isOwner === true && d.actorLink === false)
    .map(d => {
      const a = d.actor;
      return {
        tokenId: d.id, actorId: a.id ?? null, name: d.name ?? a.name, type: a.type,
        hp: { value: a.system?.attributes?.hp?.value ?? null, max: a.system?.attributes?.hp?.max ?? null, temp: a.system?.attributes?.hp?.temp ?? 0 },
        ac: a.system?.attributes?.ac?.value ?? null,
        level: a.system?.details?.level ?? null,
        items: a.items?.size ?? null
      };
    });
  return { userId: u.id, userName: u.name, isGM: false, actors: owned, syntheticTokens };
}

const actor = getActor(arg.actorId, arg.tokenId);
if (!actor) throw new Error("PL_ACTOR_NOT_FOUND " + String(arg.tokenId ?? arg.actorId ?? ""));
if (actor.isOwner !== true) throw new Error("PL_NOT_OWNER " + String(arg.tokenId ?? arg.actorId ?? ""));

if (op === "show") {
  const paths = Array.isArray(arg.paths) ? arg.paths : [];
  let item = null;
  if (arg.itemId || arg.itemName) item = resolveItem(actor, arg.itemId, arg.itemName);
  const values = {};
  const target = item ?? actor;
  for (const p of paths) values[p] = foundry.utils.getProperty(target, p) ?? null;
  return {
    userId: u.id, userName: u.name, isGM: false,
    actorId: actor.id, tokenId: arg.tokenId ?? null, uuid: actor.uuid ?? null, name: actor.name, type: actor.type, img: actor.img ?? null,
    isOwner: actor.isOwner === true, hp: actor.system?.attributes?.hp ?? null,
    ac: actor.system?.attributes?.ac?.value ?? null, level: actor.system?.details?.level ?? null,
    items: (actor.items?.contents ?? []).map(i => ({ id: i.id, name: i.name, type: i.type })),
    item: item ? { id: item.id, name: item.name, type: item.type } : null,
    values
  };
}

if (op === "set") {
  const patch = arg.patch;
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("PL_BAD_PATCH");
  const isItem = !!(arg.itemId || arg.itemName);
  const allowSet = isItem ? ALLOWED_ITEM_WRITE_FIELDS : ALLOWED_ACTOR_WRITE_FIELDS;
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new Error("PL_EMPTY_PATCH");
  for (const k of keys) {
    if (!allowSet.has(k)) {
      throw new Error("PL_FIELD_NOT_ALLOWED 字段不在 PL 白名单内（严禁通过 PL 助手修改数值/资源/状态/装备）: " + k);
    }
    if (typeof patch[k] !== "string") {
      throw new Error("PL_BAD_VALUE 白名单文本字段只接受字符串: " + k);
    }
    if (patch[k].length > 20000) {
      throw new Error("PL_BAD_VALUE 字段内容过长(>20000): " + k);
    }
  }
  if (isItem) {
    const item = resolveItem(actor, arg.itemId, arg.itemName);
    if (!item) throw new Error("PL_ITEM_NOT_FOUND " + String(arg.itemId ?? arg.itemName));
    const before = {};
    for (const p of keys) before[p] = foundry.utils.getProperty(item, p) ?? null;
    await item.update(patch);
    const fresh = actor.items?.get?.(item.id) ?? item;
    const after = {};
    for (const p of keys) after[p] = foundry.utils.getProperty(fresh, p) ?? null;
    return { ok: true, userId: u.id, userName: u.name, isGM: false, actorId: actor.id, tokenId: arg.tokenId ?? null, itemId: item.id, itemName: item.name, before, after };
  }
  const before = {};
  for (const p of keys) before[p] = foundry.utils.getProperty(actor, p) ?? null;
  await actor.update(patch);
  const fresh = getActor(actor.id, arg.tokenId) ?? actor;
  const after = {};
  for (const p of keys) after[p] = foundry.utils.getProperty(fresh, p) ?? null;
  return { ok: true, userId: u.id, userName: u.name, isGM: false, actorId: actor.id, tokenId: arg.tokenId ?? null, before, after };
}

throw new Error("PL_UNKNOWN_OP " + String(op ?? ""));
