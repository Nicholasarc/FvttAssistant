if (game?.ready !== true) throw new Error("FOUNDRY_NOT_READY Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。");
const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
if (u.isGM === true) throw new Error("PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号；请切换玩家账号或改用 DM 身份。");

// PL 自卡写保护由 cli/src/pl/guards.ts 单源编译期注入（严禁修改权限归属、系统元数据与原型污染路径）
if (typeof FORBIDDEN_PL_WRITE_PATH_RE === "undefined") {
  throw new Error("PL_WRITE_GUARD_NOT_INITIALIZED");
}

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
  const low = String(name).toLowerCase();
  const ci = all.filter(i => String(i.name || "").toLowerCase() === low);
  if (ci.length === 1) return ci[0];
  throw new Error("PL_ITEM_NOT_FOUND " + itemName);
};
const countActivities = (acts) => {
  if (!acts) return 0;
  if (typeof acts.size === "number") return acts.size;
  if (typeof acts.toObject === "function") return Object.keys(acts.toObject()).length;
  if (typeof acts[Symbol.iterator] === "function") return [...acts].length;
  if (typeof acts === "object") return Object.keys(acts).length;
  return 0;
};
const listActivities = (acts) => {
  if (!acts) return [];
  if (typeof acts[Symbol.iterator] === "function") {
    return [...acts].map(a => ({ id: a.id ?? a._id ?? "", type: a.type ?? "", name: a.name ?? "" }));
  }
  const obj = typeof acts.toObject === "function" ? acts.toObject() : acts;
  if (obj && typeof obj === "object") {
    return Object.entries(obj).map(([k, a]) => ({ id: a?.id ?? a?._id ?? k, type: a?.type ?? "", name: a?.name ?? "" }));
  }
  return [];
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

if (op === "item-packs") {
  const packs = [];
  for (const p of game.packs?.contents ?? Array.from(game.packs ?? [])) {
    if (!p) continue;
    const docType = p.metadata?.type ?? p.documentName ?? "";
    if (docType !== "Item") continue;
    if (p.visible === false) continue;
    packs.push({
      id: p.collection ?? p.metadata?.id ?? "",
      label: p.metadata?.label ?? p.title ?? "",
      packageName: p.metadata?.packageName ?? "",
      count: p.index?.size ?? null
    });
  }
  return { userId: u.id, userName: u.name, isGM: false, packs };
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
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new Error("PL_EMPTY_PATCH");
  const maxText = typeof PL_MAX_WRITE_TEXT_LENGTH === "number" ? PL_MAX_WRITE_TEXT_LENGTH : 20000;
  const maxJson = typeof PL_MAX_WRITE_JSON_LENGTH === "number" ? PL_MAX_WRITE_JSON_LENGTH : 100000;
  for (const k of keys) {
    if (!k || FORBIDDEN_PL_WRITE_PATH_RE.test(k)) {
      throw new Error("PL_FIELD_NOT_ALLOWED 受保护的系统/权限路径严禁在 PL 模式修改: " + k);
    }
    const v = patch[k];
    if (typeof v === "string" && v.length > maxText) {
      throw new Error("PL_BAD_VALUE 字段内容过长(>" + maxText + "): " + k);
    }
    if (v && typeof v === "object" && JSON.stringify(v).length > maxJson) {
      throw new Error("PL_BAD_VALUE 字段 JSON 过大(>" + maxJson + "): " + k);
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

if (op === "item-list") {
  const typeFilter = arg.type ? String(arg.type).toLowerCase() : "";
  const search = arg.search ? String(arg.search).toLowerCase() : "";
  const rows = [];
  for (const it of actor.items?.contents ?? []) {
    if (typeFilter && String(it.type).toLowerCase() !== typeFilter) continue;
    if (search && !String(it.name || "").toLowerCase().includes(search) && it.id !== arg.search) continue;
    rows.push({
      id: it.id,
      name: it.name,
      type: it.type,
      level: it.system?.level ?? null,
      prepared: it.system?.prepared ?? it.system?.preparation?.prepared ?? null,
      equipped: it.system?.equipped ?? null,
      quantity: it.system?.quantity ?? null,
      activities: listActivities(it.system?.activities)
    });
  }
  return { userId: u.id, userName: u.name, isGM: false, actorId: actor.id, actorName: actor.name, count: rows.length, items: rows };
}

if (op === "item-show") {
  const item = resolveItem(actor, arg.itemId, arg.itemName);
  if (!item) throw new Error("PL_ITEM_NOT_FOUND " + String(arg.itemId ?? arg.itemName));
  return {
    userId: u.id, userName: u.name, isGM: false,
    actorId: actor.id, actorName: actor.name,
    itemId: item.id, itemName: item.name, itemType: item.type,
    data: item.toObject()
  };
}

if (op === "item-copy") {
  let data = null;
  if (arg.packId) {
    const pack = game.packs?.get?.(arg.packId);
    if (!pack) throw new Error("PACK_NOT_FOUND " + arg.packId);
    const docType = pack.metadata?.type ?? pack.documentName ?? "";
    if (docType !== "Item") throw new Error("PL_PACK_FORBIDDEN PL 模式仅允许从 Item 类型合集复制物品/法术: " + arg.packId);
    if (pack.visible === false) throw new Error("PL_PACK_HIDDEN 无权访问隐藏合集: " + arg.packId);
    let docId = arg.entryId || null;
    if (!docId && arg.entryName) {
      const idx = await pack.getIndex();
      const contents = idx?.contents ?? Array.from(idx ?? []);
      const want = String(arg.entryName).trim();
      const low = want.toLowerCase();
      let found = contents.find(e => e.name === want && (!arg.entryType || e.type === arg.entryType));
      if (!found) found = contents.find(e => String(e.name || "").toLowerCase() === low && (!arg.entryType || e.type === arg.entryType));
      if (!found) throw new Error("PACK_ENTRY_NOT_FOUND " + arg.entryName);
      docId = found._id;
    }
    if (!docId) throw new Error("PACK_ENTRY_REQUIRED 需要 entryId 或 entryName");
    const src = await pack.getDocument(docId);
    if (!src) throw new Error("PACK_DOC_NOT_FOUND " + docId);
    data = src.toObject();
  } else if (arg.fromItem) {
    const srcItem = resolveItem(actor, arg.fromItem, arg.fromItem);
    if (!srcItem) throw new Error("PL_ITEM_NOT_FOUND " + arg.fromItem);
    data = srcItem.toObject();
  } else {
    throw new Error("ITEM_COPY_SOURCE_REQUIRED 需要 --pack/--entry 或 --from-item");
  }
  delete data._id;
  if (arg.newName) data.name = String(arg.newName);
  if (arg.patch && typeof arg.patch === "object" && !Array.isArray(arg.patch)) {
    for (const [k, v] of Object.entries(arg.patch)) {
      if (!k || FORBIDDEN_PL_WRITE_PATH_RE.test(k)) {
        throw new Error("PL_FIELD_NOT_ALLOWED 受保护的系统/权限路径严禁在 PL 模式修改: " + k);
      }
      foundry.utils.setProperty(data, k, v);
    }
  }
  if (arg.dryRun === true) {
    return {
      dryRun: true,
      userId: u.id, userName: u.name, isGM: false,
      actorId: actor.id, actorName: actor.name,
      planned: { name: data.name, type: data.type, level: data.system?.level ?? null, activities: countActivities(data.system?.activities) }
    };
  }
  const [created] = await actor.createEmbeddedDocuments("Item", [data]);
  const freshActor = getActor(actor.id, arg.tokenId) ?? actor;
  const verify = freshActor.items?.get?.(created.id);
  return {
    dryRun: false,
    userId: u.id, userName: u.name, isGM: false,
    actorId: actor.id, actorName: actor.name,
    created: {
      id: created.id,
      name: verify?.name ?? created.name,
      type: verify?.type ?? created.type,
      level: verify?.system?.level ?? null,
      activities: countActivities(verify?.system?.activities)
    }
  };
}

if (op === "item-create") {
  const data = arg.itemData && typeof arg.itemData === "object" ? JSON.parse(JSON.stringify(arg.itemData)) : null;
  if (!data || !data.name || !data.type) {
    throw new Error("ITEM_DATA_INVALID item JSON 必须包含 name 和 type");
  }
  delete data._id;
  delete data.ownership;
  if (arg.dryRun === true) {
    return { dryRun: true, userId: u.id, userName: u.name, isGM: false, actorId: actor.id, actorName: actor.name, planned: { name: data.name, type: data.type } };
  }
  const [created] = await actor.createEmbeddedDocuments("Item", [data]);
  const freshActor = getActor(actor.id, arg.tokenId) ?? actor;
  const verify = freshActor.items?.get?.(created.id);
  return {
    dryRun: false,
    userId: u.id, userName: u.name, isGM: false,
    actorId: actor.id, actorName: actor.name,
    created: {
      id: created.id,
      name: verify?.name ?? created.name,
      type: verify?.type ?? created.type,
      activities: countActivities(verify?.system?.activities)
    }
  };
}

if (op === "item-delete") {
  const item = resolveItem(actor, arg.itemId, arg.itemName);
  if (!item) throw new Error("PL_ITEM_NOT_FOUND " + String(arg.itemId ?? arg.itemName));
  const backup = item.toObject();
  if (arg.dryRun === true) {
    return {
      dryRun: true,
      userId: u.id, userName: u.name, isGM: false,
      actorId: actor.id, actorName: actor.name,
      plannedDelete: { id: item.id, name: item.name, type: item.type },
      backup
    };
  }
  await actor.deleteEmbeddedDocuments("Item", [item.id]);
  const freshActor = getActor(actor.id, arg.tokenId) ?? actor;
  const stillThere = Boolean(freshActor.items?.get?.(item.id));
  return {
    dryRun: false,
    userId: u.id, userName: u.name, isGM: false,
    actorId: actor.id, actorName: actor.name,
    deleted: { id: item.id, name: item.name, type: item.type },
    verifiedGone: !stillThere,
    backup
  };
}

throw new Error("PL_UNKNOWN_OP " + String(op ?? ""));
