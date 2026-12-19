const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");

const op = arg.op;
const getActor = id => game.actors?.get?.(id) ?? null;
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
  return { userId: u.id, userName: u.name, isGM: u.isGM === true, actors: owned };
}

const actor = getActor(arg.actorId);
if (!actor) throw new Error("PL_ACTOR_NOT_FOUND " + String(arg.actorId ?? ""));
if (actor.isOwner !== true) throw new Error("PL_NOT_OWNER " + String(arg.actorId ?? ""));

if (op === "show") {
  const paths = Array.isArray(arg.paths) ? arg.paths : [];
  let item = null;
  if (arg.itemId || arg.itemName) item = resolveItem(actor, arg.itemId, arg.itemName);
  const values = {};
  const target = item ?? actor;
  for (const p of paths) values[p] = foundry.utils.getProperty(target, p) ?? null;
  return {
    actorId: actor.id, uuid: actor.uuid ?? null, name: actor.name, type: actor.type, img: actor.img ?? null,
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
  if (arg.itemId || arg.itemName) {
    const item = resolveItem(actor, arg.itemId, arg.itemName);
    if (!item) throw new Error("PL_ITEM_NOT_FOUND " + String(arg.itemId ?? arg.itemName));
    const before = {};
    for (const p of Object.keys(patch)) before[p] = foundry.utils.getProperty(item, p) ?? null;
    await item.update(patch);
    const fresh = actor.items?.get?.(item.id) ?? item;
    const after = {};
    for (const p of Object.keys(patch)) after[p] = foundry.utils.getProperty(fresh, p) ?? null;
    return { ok: true, actorId: actor.id, itemId: item.id, itemName: item.name, before, after };
  }
  const before = {};
  for (const p of Object.keys(patch)) before[p] = foundry.utils.getProperty(actor, p) ?? null;
  await actor.update(patch);
  const fresh = getActor(actor.id) ?? actor;
  const after = {};
  for (const p of Object.keys(patch)) after[p] = foundry.utils.getProperty(fresh, p) ?? null;
  return { ok: true, actorId: actor.id, before, after };
}

throw new Error("PL_UNKNOWN_OP " + String(op ?? ""));
