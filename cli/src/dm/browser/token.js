// FVTT DM token 浏览器端脚本：防呆批量部署（getTokenDocument 保证 actorId）、移动、删除、重叠/越界/墙体校验
const toArr = (c) => (!c ? [] : Array.isArray(c) ? c : Array.isArray(c.contents) ? c.contents : Array.from(c));

function getScene(sceneId) {
  if (sceneId) {
    const s = game.scenes?.get?.(sceneId) || toArr(game.scenes).find((x) => x.id === sceneId);
    if (!s) throw new Error(`SCENE_NOT_FOUND 未找到场景: ${sceneId}`);
    return s;
  }
  const s = canvas?.scene || game.scenes?.active || game.scenes?.viewed || toArr(game.scenes).find((x) => x.active);
  if (!s) throw new Error('SCENE_NOT_FOUND 当前没有激活或查看中的场景');
  return s;
}

function getBounds(scene) {
  const isCanvasScene = canvas?.scene && canvas.scene.id === scene.id;
  const dim = (isCanvasScene ? canvas.dimensions : null) || scene.dimensions || {};
  const gs = Number(dim.size ?? scene.grid?.size ?? canvas?.grid?.size ?? 100) || 100;
  const rect = dim.sceneRect || {
    x: Number(dim.sceneX ?? 0) || 0,
    y: Number(dim.sceneY ?? 0) || 0,
    width: Number(dim.sceneWidth ?? scene.width ?? 0) || 0,
    height: Number(dim.sceneHeight ?? scene.height ?? 0) || 0
  };
  return {
    gs,
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    minCol: Math.ceil(rect.x / gs),
    maxCol: Math.floor((rect.x + rect.width) / gs) - 1,
    minRow: Math.ceil(rect.y / gs),
    maxRow: Math.floor((rect.y + rect.height) / gs) - 1
  };
}

function resolveActor(query) {
  const all = toArr(game.actors);
  const q = String(query || '').trim();
  if (!q) throw new Error('TOKEN_BAD_ACTOR 缺少 actorId 或 actor 名称');
  const byId = game.actors.get?.(q) || all.find((a) => a.id === q);
  if (byId) return byId;
  const exact = all.filter((a) => String(a.name || '') === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new Error(`ACTOR_AMBIGUOUS 同名 Actor 有多个: ${exact.map((a) => `${a.name}(${a.id})`).join(', ')}；请改传 actorId`);
  }
  const lower = q.toLowerCase();
  const exactCi = all.filter((a) => String(a.name || '').toLowerCase() === lower);
  if (exactCi.length === 1) return exactCi[0];
  throw new Error(`ACTOR_NOT_FOUND 未找到 Actor: ${q}`);
}

function rectsOverlap(a, b) {
  return a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y;
}

function isOutOfBounds(r, rect) {
  if (!rect || rect.width <= 0 || rect.height <= 0) return false;
  return r.x < rect.x - 1e-6 || r.y < rect.y - 1e-6 || r.right > rect.x + rect.width + 1e-6 || r.bottom > rect.y + rect.height + 1e-6;
}

function segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  if (maxX < rx || minX > rx + rw || maxY < ry || minY > ry + rh) return false;
  const inside = (px, py) => px >= rx && px <= rx + rw && py >= ry && py <= ry + rh;
  if (inside(x1, y1) || inside(x2, y2)) return true;
  const dx = x2 - x1;
  const dy = y2 - y1;
  let t0 = 0;
  let t1 = 1;
  const p = [-dx, dx, -dy, dy];
  const q = [x1 - rx, rx + rw - x1, y1 - ry, ry + rh - y1];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return false;
    } else {
      const t = q[i] / p[i];
      if (p[i] < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

function checkWallCrossings(scene, items) {
  const blocking = toArr(scene.walls).filter((w) => Number(w.move ?? 20) > 0 && Array.isArray(w.c) && w.c.length >= 4);
  if (blocking.length === 0) return [];
  const warnings = [];
  for (const it of items) {
    const pad = 4;
    const rw = Math.max(1, it.right - it.x - pad * 2);
    const rh = Math.max(1, it.bottom - it.y - pad * 2);
    if (blocking.some((w) => segmentIntersectsRect(w.c[0], w.c[1], w.c[2], w.c[3], it.x + pad, it.y + pad, rw, rh))) {
      warnings.push(`${it.name}@(${it.col},${it.row})`);
    }
  }
  return warnings;
}

function summarizeTokenDoc(t, gs) {
  const actor = t.actor || (t.actorId ? game.actors?.get?.(t.actorId) : null);
  const hp = actor?.system?.attributes?.hp;
  const ac = actor?.system?.attributes?.ac;
  const w = Number(t.width ?? 1) || 1;
  const h = Number(t.height ?? 1) || 1;
  const x = Number(t.x ?? 0);
  const y = Number(t.y ?? 0);
  return {
    id: t.id || t._id,
    name: t.name || '',
    actorId: t.actorId || null,
    actorName: actor?.name || null,
    actorType: actor?.type || null,
    x,
    y,
    col: Math.floor(x / gs),
    row: Math.floor(y / gs),
    width: w,
    height: h,
    right: x + w * gs,
    bottom: y + h * gs,
    disposition: Number(t.disposition ?? 0),
    actorLink: Boolean(t.actorLink),
    hidden: Boolean(t.hidden),
    elevation: Number(t.elevation ?? 0),
    hp: hp ? `${hp.value ?? '?'}/${hp.max ?? '?'}` : null,
    ac: ac?.value ?? null
  };
}

function countActivities(item) {
  const acts = item?.system?.activities;
  if (!acts) return 0;
  if (typeof acts.size === 'number') return acts.size;
  if (Array.isArray(acts)) return acts.length;
  if (typeof acts.toObject === 'function') return Object.keys(acts.toObject()).length;
  if (typeof acts === 'object') return Object.keys(acts).length;
  return 0;
}

function validateSceneTokens(scene, bounds, journalId) {
  const gs = bounds.gs;
  const tokens = toArr(scene.tokens).map((t) => summarizeTokenDoc(t, gs));
  const overlaps = [];
  for (let i = 0; i < tokens.length; i++) {
    for (let j = i + 1; j < tokens.length; j++) {
      if (rectsOverlap(tokens[i], tokens[j])) {
        overlaps.push([tokens[i].name, tokens[j].name]);
      }
    }
  }
  const outOfBounds = tokens.filter((t) => isOutOfBounds(t, bounds.rect)).map((t) => t.name);
  const unbound = tokens.filter((t) => !t.actorId || !game.actors?.get?.(t.actorId)).map((t) => `${t.name}(${t.id})`);
  const wallWarnings = checkWallCrossings(scene, tokens);

  const actorIds = [...new Set(tokens.map((t) => t.actorId).filter(Boolean))];
  const actors = actorIds.map((id) => {
    const a = game.actors?.get?.(id);
    if (!a) return { id, missing: true };
    const items = toArr(a.items);
    const activities = items.reduce((n, it) => n + countActivities(it), 0);
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      cr: a.system?.details?.cr ?? null,
      hpValue: a.system?.attributes?.hp?.value ?? null,
      hpMax: a.system?.attributes?.hp?.max ?? null,
      ac: a.system?.attributes?.ac?.value ?? null,
      items: items.length,
      activities
    };
  });

  let journal = null;
  if (journalId) {
    const j = game.journal?.get?.(journalId);
    if (j) {
      journal = {
        id: j.id,
        name: j.name,
        pages: toArr(j.pages).map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          chars: String(p.text?.content || '').length
        })),
        ownership: j.ownership || {}
      };
    } else {
      journal = { id: journalId, missing: true };
    }
  }

  return {
    scene: {
      id: scene.id,
      name: scene.name || '',
      gridSize: gs,
      playable: { minCol: bounds.minCol, maxCol: bounds.maxCol, minRow: bounds.minRow, maxRow: bounds.maxRow }
    },
    tokenCount: tokens.length,
    tokens,
    overlaps,
    outOfBounds,
    unbound,
    wallWarnings,
    actors,
    journal,
    combat: game.combat ? { id: game.combat.id, active: Boolean(game.combat.active), started: Boolean(game.combat.started), round: game.combat.round ?? 0 } : null,
    ok: overlaps.length === 0 && outOfBounds.length === 0 && unbound.length === 0
  };
}

const op = String(arg.op || 'list');
const scene = getScene(arg.sceneId);
const bounds = getBounds(scene);
const gs = bounds.gs;

if (op === 'list') {
  const tokens = toArr(scene.tokens).map((t) => summarizeTokenDoc(t, gs));
  return {
    scene: { id: scene.id, name: scene.name || '', gridSize: gs },
    count: tokens.length,
    tokens
  };
}

if (op === 'validate') {
  return validateSceneTokens(scene, bounds, arg.journalId || null);
}

if (op === 'remove') {
  const ids = Array.isArray(arg.ids) ? arg.ids.map(String).filter(Boolean) : [];
  if (ids.length === 0) throw new Error('TOKEN_BAD_ARGS 需要至少一个 token id');
  const existing = new Map(toArr(scene.tokens).map((t) => [t.id || t._id, t]));
  const missing = ids.filter((id) => !existing.has(id));
  const found = ids.filter((id) => existing.has(id)).map((id) => ({ id, name: existing.get(id).name || '' }));
  if (missing.length > 0 && !arg.ignoreMissing) {
    throw new Error(`TOKEN_NOT_FOUND 未找到 Token: ${missing.join(', ')}`);
  }
  if (arg.dryRun) {
    return { dryRun: true, sceneId: scene.id, toRemove: found, missing };
  }
  if (found.length > 0) {
    await scene.deleteEmbeddedDocuments('Token', found.map((f) => f.id));
  }
  return {
    dryRun: false,
    sceneId: scene.id,
    removed: found,
    missing,
    remainingCount: toArr(scene.tokens).length
  };
}

if (op === 'update') {
  const id = String(arg.id || '').trim();
  if (!id) throw new Error('TOKEN_BAD_ARGS 需要 token id');
  const doc = scene.tokens?.get?.(id) || toArr(scene.tokens).find((t) => (t.id || t._id) === id);
  if (!doc) throw new Error(`TOKEN_NOT_FOUND 未找到 Token: ${id}`);

  const w = arg.width != null ? Number(arg.width) : (Number(doc.width ?? 1) || 1);
  const h = arg.height != null ? Number(arg.height) : (Number(doc.height ?? 1) || 1);
  const x = arg.x != null ? Number(arg.x) : (arg.col != null ? Number(arg.col) * gs : Number(doc.x ?? 0));
  const y = arg.y != null ? Number(arg.y) : (arg.row != null ? Number(arg.row) * gs : Number(doc.y ?? 0));
  const candidate = {
    id,
    name: arg.name != null ? String(arg.name) : (doc.name || ''),
    x,
    y,
    col: Math.floor(x / gs),
    row: Math.floor(y / gs),
    width: w,
    height: h,
    right: x + w * gs,
    bottom: y + h * gs
  };

  if (!arg.allowOob && isOutOfBounds(candidate, bounds.rect)) {
    throw new Error(
      `TOKEN_OUT_OF_BOUNDS ${candidate.name}@(${candidate.col},${candidate.row}) ${w}x${h} 超出可玩区域 cols=${bounds.minCol}..${bounds.maxCol} rows=${bounds.minRow}..${bounds.maxRow}`
    );
  }
  const others = toArr(scene.tokens)
    .filter((t) => (t.id || t._id) !== id)
    .map((t) => summarizeTokenDoc(t, gs));
  const overlaps = others.filter((o) => rectsOverlap(candidate, o)).map((o) => `${o.name}@(${o.col},${o.row})`);
  if (!arg.allowOverlap && overlaps.length > 0) {
    throw new Error(`TOKEN_OVERLAP ${candidate.name}@(${candidate.col},${candidate.row}) 与已有 Token 重叠: ${overlaps.join(', ')}`);
  }
  const wallWarnings = checkWallCrossings(scene, [candidate]);

  const patch = { _id: id };
  if (arg.col != null || arg.x != null) patch.x = x;
  if (arg.row != null || arg.y != null) patch.y = y;
  if (arg.name != null) patch.name = String(arg.name);
  if (arg.width != null) patch.width = w;
  if (arg.height != null) patch.height = h;
  if (arg.disposition != null) patch.disposition = Number(arg.disposition);
  if (arg.hidden != null) patch.hidden = Boolean(arg.hidden);
  if (arg.elevation != null) patch.elevation = Number(arg.elevation);

  if (arg.dryRun) {
    return { dryRun: true, sceneId: scene.id, before: summarizeTokenDoc(doc, gs), patch, wallWarnings };
  }

  await scene.updateEmbeddedDocuments('Token', [patch]);
  const updated = scene.tokens?.get?.(id) || toArr(scene.tokens).find((t) => (t.id || t._id) === id);
  return {
    dryRun: false,
    sceneId: scene.id,
    token: updated ? summarizeTokenDoc(updated, gs) : candidate,
    wallWarnings
  };
}

if (op === 'spawn') {
  const specs = Array.isArray(arg.tokens) ? arg.tokens : [];
  if (specs.length === 0) throw new Error('TOKEN_BAD_ARGS 需要至少一个待部署 Token 规格');

  const existing = toArr(scene.tokens).map((t) => summarizeTokenDoc(t, gs));
  const planned = [];
  const docsToCreate = [];

  for (let idx = 0; idx < specs.length; idx++) {
    const s = specs[idx] || {};
    const actorRef = s.actorId || s.actor;
    const actor = resolveActor(actorRef);
    const proto = actor.prototypeToken || {};

    const w = s.width != null ? Number(s.width) : (Number(proto.width ?? 1) || 1);
    const h = s.height != null ? Number(s.height) : (Number(proto.height ?? 1) || 1);
    if (s.col == null && s.x == null) throw new Error(`TOKEN_BAD_COORDS 第 ${idx + 1} 项(${actor.name}) 缺少 col 或 x`);
    if (s.row == null && s.y == null) throw new Error(`TOKEN_BAD_COORDS 第 ${idx + 1} 项(${actor.name}) 缺少 row 或 y`);

    const x = s.x != null ? Number(s.x) : Number(s.col) * gs;
    const y = s.y != null ? Number(s.y) : Number(s.row) * gs;
    const col = Math.floor(x / gs);
    const row = Math.floor(y / gs);
    const name = s.name != null && String(s.name).trim() ? String(s.name).trim() : (proto.name || actor.name);
    const disposition = s.disposition != null
      ? Number(s.disposition)
      : (proto.disposition != null ? Number(proto.disposition) : (actor.type === 'character' ? 1 : -1));
    const actorLink = s.actorLink != null ? Boolean(s.actorLink) : Boolean(proto.actorLink ?? (actor.type === 'character'));
    const hidden = s.hidden != null ? Boolean(s.hidden) : Boolean(proto.hidden ?? false);
    const elevation = s.elevation != null ? Number(s.elevation) : 0;

    const overrides = {
      actorId: actor.id,
      name,
      x,
      y,
      width: w,
      height: h,
      disposition,
      actorLink,
      hidden,
      elevation
    };

    let tokenDocObj;
    if (typeof actor.getTokenDocument === 'function') {
      const td = await actor.getTokenDocument(overrides);
      tokenDocObj = typeof td?.toObject === 'function' ? td.toObject() : { ...td };
    } else {
      const base = typeof proto.toObject === 'function' ? proto.toObject() : { ...proto };
      tokenDocObj = { ...base, ...overrides };
    }
    // 强制保底 actorId，彻底杜绝空壳 Token
    tokenDocObj.actorId = actor.id;
    tokenDocObj.x = x;
    tokenDocObj.y = y;
    tokenDocObj.width = w;
    tokenDocObj.height = h;
    tokenDocObj.name = name;
    tokenDocObj.disposition = disposition;
    tokenDocObj.actorLink = actorLink;
    tokenDocObj.hidden = hidden;
    tokenDocObj.elevation = elevation;

    const rectItem = {
      index: idx,
      actorId: actor.id,
      actorName: actor.name,
      actorType: actor.type,
      name,
      col,
      row,
      x,
      y,
      width: w,
      height: h,
      right: x + w * gs,
      bottom: y + h * gs,
      disposition,
      actorLink,
      hidden,
      elevation
    };
    planned.push(rectItem);
    docsToCreate.push(tokenDocObj);
  }

  // 预检越界
  const oob = planned.filter((p) => isOutOfBounds(p, bounds.rect)).map((p) => `${p.name}@(${p.col},${p.row})[${p.width}x${p.height}]`);
  if (!arg.allowOob && oob.length > 0) {
    throw new Error(
      `TOKEN_OUT_OF_BOUNDS 以下 Token 超出可玩区域 cols=${bounds.minCol}..${bounds.maxCol} rows=${bounds.minRow}..${bounds.maxRow}: ${oob.join(', ')}`
    );
  }

  // 预检重叠（新 vs 旧，以及 新 vs 新）
  const overlaps = [];
  for (const p of planned) {
    for (const ex of existing) {
      if (rectsOverlap(p, ex)) {
        overlaps.push(`${p.name}@(${p.col},${p.row}) <-> [已有]${ex.name}@(${ex.col},${ex.row})`);
      }
    }
  }
  for (let i = 0; i < planned.length; i++) {
    for (let j = i + 1; j < planned.length; j++) {
      if (rectsOverlap(planned[i], planned[j])) {
        overlaps.push(`${planned[i].name}@(${planned[i].col},${planned[i].row}) <-> ${planned[j].name}@(${planned[j].col},${planned[j].row})`);
      }
    }
  }
  if (!arg.allowOverlap && overlaps.length > 0) {
    throw new Error(`TOKEN_OVERLAP 检测到位置重叠: ${overlaps.join(' ; ')}`);
  }

  const wallWarnings = checkWallCrossings(scene, planned);

  if (arg.dryRun) {
    return {
      dryRun: true,
      scene: { id: scene.id, name: scene.name || '', gridSize: gs, playable: { minCol: bounds.minCol, maxCol: bounds.maxCol, minRow: bounds.minRow, maxRow: bounds.maxRow } },
      plannedCount: planned.length,
      planned,
      wallWarnings
    };
  }

  const createdDocs = await scene.createEmbeddedDocuments('Token', docsToCreate);
  const createdIds = toArr(createdDocs).map((d) => d.id || d._id).filter(Boolean);

  // 回读验收 + 修复 placeable 滞后
  const verified = [];
  const broken = [];
  for (const id of createdIds) {
    const doc = scene.tokens?.get?.(id) || toArr(scene.tokens).find((t) => (t.id || t._id) === id);
    if (!doc) {
      broken.push(`missing:${id}`);
      continue;
    }
    const plac = canvas?.tokens?.get?.(id);
    if (plac?.position?.set && doc.x != null && doc.y != null && (plac.x !== doc.x || plac.y !== doc.y)) {
      try {
        plac.position.set(doc.x, doc.y);
      } catch { /* ignore */ }
    }
    const summary = summarizeTokenDoc(doc, gs);
    if (!summary.actorId || !game.actors?.get?.(summary.actorId)) {
      broken.push(`unbound:${summary.name}(${summary.id})`);
    }
    verified.push(summary);
  }

  const postValidation = validateSceneTokens(scene, bounds, null);

  return {
    dryRun: false,
    scene: { id: scene.id, name: scene.name || '', gridSize: gs },
    createdCount: verified.length,
    createdIds,
    created: verified,
    broken,
    wallWarnings,
    postValidation: {
      ok: postValidation.ok && broken.length === 0,
      totalTokens: postValidation.tokenCount,
      overlaps: postValidation.overlaps,
      outOfBounds: postValidation.outOfBounds,
      unbound: postValidation.unbound,
      combat: postValidation.combat
    }
  };
}

throw new Error(`TOKEN_BAD_OP 未知操作: ${op}`);
