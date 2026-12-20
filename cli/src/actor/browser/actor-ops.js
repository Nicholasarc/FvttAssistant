const op = String(arg?.op || '');
if (game?.ready !== true) throw new Error('FOUNDRY_NOT_READY');
if (game?.user?.isGM !== true) throw new Error('DM_REQUIRES_GM 需要 GM 账号');

function findActor(ref) {
  const s = String(ref || '').trim();
  if (!s) throw new Error('ACTOR_REF_REQUIRED');
  let a = game.actors.get(s);
  if (a) return a;
  const byName = game.actors.filter((x) => x.name === s);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) {
    throw new Error('ACTOR_AMBIGUOUS 重名 Actor，请传 ID: ' + byName.map((x) => x.id).join(', '));
  }
  const low = s.toLowerCase();
  const ci = game.actors.filter((x) => String(x.name || '').toLowerCase() === low);
  if (ci.length === 1) return ci[0];
  throw new Error('ACTOR_NOT_FOUND ' + s);
}

function findItem(actor, ref) {
  const s = String(ref || '').trim();
  if (!s) throw new Error('ITEM_REF_REQUIRED');
  let it = actor.items.get(s);
  if (it) return it;
  const exact = actor.items.filter((x) => x.name === s);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new Error('ITEM_AMBIGUOUS 重名 Item，请传 ID: ' + exact.map((x) => x.id).join(', '));
  }
  const low = s.toLowerCase();
  const ci = actor.items.filter((x) => String(x.name || '').toLowerCase() === low);
  if (ci.length === 1) return ci[0];
  throw new Error('ITEM_NOT_FOUND ' + s);
}

function countActivities(acts) {
  if (!acts) return 0;
  if (typeof acts.size === 'number') return acts.size;
  if (typeof acts.toObject === 'function') return Object.keys(acts.toObject()).length;
  if (typeof acts[Symbol.iterator] === 'function') return [...acts].length;
  if (typeof acts === 'object') return Object.keys(acts).length;
  return 0;
}

function listActivities(acts) {
  if (!acts) return [];
  if (typeof acts[Symbol.iterator] === 'function') {
    return [...acts].map((a) => ({ id: a.id ?? a._id ?? '', type: a.type ?? '', name: a.name ?? '' }));
  }
  const obj = typeof acts.toObject === 'function' ? acts.toObject() : acts;
  if (obj && typeof obj === 'object') {
    return Object.entries(obj).map(([k, a]) => ({ id: a?.id ?? a?._id ?? k, type: a?.type ?? '', name: a?.name ?? '' }));
  }
  return [];
}

function readPath(obj, dotPath) {
  const parts = String(dotPath).split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return cur;
}

async function uploadPngData(targetDir, filename, base64Data) {
  const FP = globalThis.foundry?.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
  if (!FP || typeof FP.upload !== 'function') {
    throw new Error('FILEPICKER_UNAVAILABLE 当前 Foundry 环境不支持 FilePicker.upload');
  }
  // 逐级确保目录存在（已存在时忽略错误）
  const segs = String(targetDir).split('/').filter(Boolean);
  let acc = '';
  for (const seg of segs) {
    acc = acc ? acc + '/' + seg : seg;
    try {
      if (typeof FP.createDirectory === 'function') {
        await FP.createDirectory('data', acc, {});
      }
    } catch { /* ignore existing dir */ }
  }
  const binStr = atob(base64Data);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  const file = new File([bytes], filename, { type: 'image/png' });
  const resp = await FP.upload('data', targetDir, file, {}, { notify: false });
  return resp?.path || (targetDir.replace(/\/+$/, '') + '/' + filename);
}

if (op === 'world-meta') {
  return {
    worldId: game.world?.id ?? null,
    worldTitle: game.world?.title ?? null,
    origin: globalThis.location?.origin ?? null
  };
}

if (op === 'set') {
  const actor = findActor(arg.actor);
  const patch = arg.patch && typeof arg.patch === 'object' ? arg.patch : {};
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new Error('EMPTY_PATCH');
  const item = arg.item ? findItem(actor, arg.item) : null;
  const target = item ?? actor;
  const before = {};
  for (const k of keys) before[k] = readPath(target, k);
  if (arg.apply !== true) {
    return {
      dryRun: true,
      actorId: actor.id,
      actorName: actor.name,
      itemId: item?.id ?? null,
      itemName: item?.name ?? null,
      before,
      planned: patch
    };
  }
  await target.update(patch);
  const freshActor = game.actors.get(actor.id);
  const freshTarget = item ? freshActor?.items.get(item.id) : freshActor;
  const after = {};
  for (const k of keys) after[k] = readPath(freshTarget, k);
  return {
    dryRun: false,
    actorId: actor.id,
    actorName: freshActor?.name ?? actor.name,
    itemId: item?.id ?? null,
    itemName: freshTarget?.name ?? item?.name ?? null,
    before,
    after
  };
}

if (op === 'item-list') {
  const actor = findActor(arg.actor);
  const typeFilter = arg.type ? String(arg.type).toLowerCase() : '';
  const search = arg.search ? String(arg.search).toLowerCase() : '';
  const rows = [];
  for (const it of actor.items?.contents ?? []) {
    if (typeFilter && String(it.type).toLowerCase() !== typeFilter) continue;
    if (search && !String(it.name || '').toLowerCase().includes(search) && it.id !== arg.search) continue;
    const acts = listActivities(it.system?.activities);
    rows.push({
      id: it.id,
      name: it.name,
      type: it.type,
      level: it.system?.level ?? null,
      equipped: it.system?.equipped ?? null,
      quantity: it.system?.quantity ?? null,
      activities: acts
    });
  }
  return { actorId: actor.id, actorName: actor.name, count: rows.length, items: rows };
}

if (op === 'item-show') {
  const actor = findActor(arg.actor);
  const item = findItem(actor, arg.item);
  return {
    actorId: actor.id,
    actorName: actor.name,
    itemId: item.id,
    itemName: item.name,
    itemType: item.type,
    data: item.toObject()
  };
}

if (op === 'item-copy') {
  const actor = findActor(arg.actor);
  let data = null;
  if (arg.packId) {
    const pack = game.packs.get(arg.packId);
    if (!pack) throw new Error('PACK_NOT_FOUND ' + arg.packId);
    let docId = arg.entryId || null;
    if (!docId && arg.entryName) {
      const idx = await pack.getIndex();
      const found = idx.contents.find(
        (e) => e.name === arg.entryName && (!arg.entryType || e.type === arg.entryType)
      );
      if (!found) throw new Error('PACK_ENTRY_NOT_FOUND ' + arg.entryName);
      docId = found._id;
    }
    if (!docId) throw new Error('PACK_ENTRY_REQUIRED 需要 entryId 或 entryName');
    const src = await pack.getDocument(docId);
    if (!src) throw new Error('PACK_DOC_NOT_FOUND ' + docId);
    data = src.toObject();
  } else if (arg.fromItem) {
    const srcItem = findItem(actor, arg.fromItem);
    data = srcItem.toObject();
  } else {
    throw new Error('ITEM_COPY_SOURCE_REQUIRED 需要 --pack/--entry 或 --from-item');
  }
  delete data._id;
  if (arg.newName) data.name = String(arg.newName);
  if (arg.dryRun === true) {
    return {
      dryRun: true,
      actorId: actor.id,
      actorName: actor.name,
      planned: { name: data.name, type: data.type, activities: data.system?.activities ? Object.keys(data.system.activities).length : 0 }
    };
  }
  const [created] = await actor.createEmbeddedDocuments('Item', [data]);
  const verify = game.actors.get(actor.id)?.items.get(created.id);
  return {
    dryRun: false,
    actorId: actor.id,
    actorName: actor.name,
    created: {
      id: created.id,
      name: verify?.name ?? created.name,
      type: verify?.type ?? created.type,
      activities: countActivities(verify?.system?.activities)
    }
  };
}

if (op === 'item-create') {
  const actor = findActor(arg.actor);
  const data = arg.itemData && typeof arg.itemData === 'object' ? { ...arg.itemData } : null;
  if (!data || !data.name || !data.type) {
    throw new Error('ITEM_DATA_INVALID item JSON 必须包含 name 和 type');
  }
  delete data._id;
  if (arg.dryRun === true) {
    return { dryRun: true, actorId: actor.id, actorName: actor.name, planned: { name: data.name, type: data.type } };
  }
  const [created] = await actor.createEmbeddedDocuments('Item', [data]);
  const verify = game.actors.get(actor.id)?.items.get(created.id);
  return {
    dryRun: false,
    actorId: actor.id,
    actorName: actor.name,
    created: {
      id: created.id,
      name: verify?.name ?? created.name,
      type: verify?.type ?? created.type,
      activities: countActivities(verify?.system?.activities)
    }
  };
}

if (op === 'item-delete') {
  const actor = findActor(arg.actor);
  const item = findItem(actor, arg.item);
  const backup = item.toObject();
  if (arg.dryRun === true) {
    return { dryRun: true, actorId: actor.id, actorName: actor.name, plannedDelete: { id: item.id, name: item.name, type: item.type }, backup };
  }
  await actor.deleteEmbeddedDocuments('Item', [item.id]);
  const stillThere = Boolean(game.actors.get(actor.id)?.items.get(item.id));
  return {
    dryRun: false,
    actorId: actor.id,
    actorName: actor.name,
    deleted: { id: item.id, name: item.name, type: item.type },
    verifiedGone: !stillThere,
    backup
  };
}

if (op === 'create-actor') {
  const name = String(arg.name || '').trim();
  if (!name) throw new Error('ACTOR_NAME_REQUIRED');
  const reqId = String(arg.requestId || '').trim();

  // 幂等检查：相同 requestId 已创建过则直接返回
  if (reqId) {
    const existingByReq = game.actors.find((a) => a.flags?.world?.fvttAssistantRequestId === reqId);
    if (existingByReq) {
      return {
        status: 'already_exists_request_id',
        actor: {
          id: existingByReq.id,
          name: existingByReq.name,
          type: existingByReq.type,
          img: existingByReq.img,
          tokenImg: existingByReq.prototypeToken?.texture?.src ?? null
        }
      };
    }
  }
  if (!arg.allowDuplicate) {
    const dup = game.actors.find((a) => a.name === name);
    if (dup) {
      throw new Error(`ACTOR_NAME_EXISTS 同名 Actor 已存在: ${dup.name} (${dup.id})；如需强制创建请加 --allow-duplicate`);
    }
  }

  let uploadedImgPath = null;
  if (arg.image && arg.image.base64 && arg.image.filename) {
    const dir = String(arg.image.targetDir || 'fvtt-assistant/assets');
    uploadedImgPath = await uploadPngData(dir, String(arg.image.filename), String(arg.image.base64));
  }

  let docData;
  if (arg.source?.kind === 'compendium') {
    const pack = game.packs.get(arg.source.packId);
    if (!pack) throw new Error('PACK_NOT_FOUND ' + arg.source.packId);
    const srcDoc = await pack.getDocument(arg.source.entryId);
    if (!srcDoc) throw new Error('PACK_ENTRY_NOT_FOUND ' + arg.source.entryId);
    docData = srcDoc.toObject();
    delete docData._id;
    docData.name = name;
  } else {
    docData = {
      name,
      type: arg.source?.actorType === 'character' ? 'character' : 'npc'
    };
  }

  if (arg.folderId) docData.folder = arg.folderId;
  if (reqId) {
    docData.flags = { ...(docData.flags || {}), world: { ...((docData.flags && docData.flags.world) || {}), fvttAssistantRequestId: reqId } };
  }
  docData.prototypeToken = { ...(docData.prototypeToken || {}) };
  if (arg.prototypeName) docData.prototypeToken.name = String(arg.prototypeName);
  if (uploadedImgPath) {
    docData.img = uploadedImgPath;
    docData.prototypeToken.texture = { ...(docData.prototypeToken.texture || {}), src: uploadedImgPath };
    docData.prototypeToken.ring = {
      ...(docData.prototypeToken.ring || {}),
      subject: { ...((docData.prototypeToken.ring && docData.prototypeToken.ring.subject) || {}), texture: uploadedImgPath }
    };
  }

  const created = await Actor.create(docData);
  const fresh = game.actors.get(created.id);
  return {
    status: 'completed',
    uploadedImgPath,
    actor: {
      id: created.id,
      name: fresh?.name ?? created.name,
      type: fresh?.type ?? created.type,
      img: fresh?.img ?? created.img,
      tokenImg: fresh?.prototypeToken?.texture?.src ?? null,
      items: fresh?.items?.size ?? 0
    }
  };
}

if (op === 'set-token') {
  const actor = findActor(arg.actor);
  const targetDir = String(arg.targetDir || 'fvtt-assistant/assets');
  const tokUploaded = await uploadPngData(targetDir, String(arg.token.filename), String(arg.token.base64));
  let porUploaded = null;
  if (arg.portrait && arg.portrait.base64 && arg.portrait.filename) {
    porUploaded = await uploadPngData(targetDir, String(arg.portrait.filename), String(arg.portrait.base64));
  }
  const imgPath = porUploaded || tokUploaded;
  const updates = {
    img: imgPath,
    'prototypeToken.texture.src': tokUploaded,
    'prototypeToken.ring.subject.texture': tokUploaded
  };
  await actor.update(updates);
  const fresh = game.actors.get(actor.id);
  const gotImg = String(fresh?.img ?? '');
  const gotTok = String(fresh?.prototypeToken?.texture?.src ?? '');
  return {
    ok: gotImg === imgPath && gotTok === tokUploaded,
    actorId: actor.id,
    actorName: fresh?.name ?? actor.name,
    uploaded: { token: tokUploaded, portrait: porUploaded },
    img: gotImg,
    prototypeTokenSrc: gotTok
  };
}

throw new Error('ACTOR_OPS_UNKNOWN_OP ' + op);
