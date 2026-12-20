// FVTT DM scene 浏览器端脚本：非战斗态场景快照、可玩格网范围、已有 Token、墙体感知与视图平移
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

function getDimensions(scene) {
  const isCanvasScene = canvas?.scene && canvas.scene.id === scene.id;
  const dim = (isCanvasScene ? canvas.dimensions : null) || scene.dimensions || {};
  const gs = Number(dim.size ?? scene.grid?.size ?? canvas?.grid?.size ?? 100) || 100;
  const distance = Number(dim.distance ?? scene.grid?.distance ?? canvas?.grid?.distance ?? 5) || 5;
  const units = String(scene.grid?.units ?? dim.units ?? 'ft');
  const rect = dim.sceneRect || {
    x: Number(dim.sceneX ?? 0) || 0,
    y: Number(dim.sceneY ?? 0) || 0,
    width: Number(dim.sceneWidth ?? scene.width ?? 0) || 0,
    height: Number(dim.sceneHeight ?? scene.height ?? 0) || 0
  };
  const canvasWidth = Number(dim.width ?? (rect.x + rect.width)) || rect.width;
  const canvasHeight = Number(dim.height ?? (rect.y + rect.height)) || rect.height;
  const minCol = Math.ceil(rect.x / gs);
  const maxCol = Math.max(minCol, Math.floor((rect.x + rect.width) / gs) - 1);
  const minRow = Math.ceil(rect.y / gs);
  const maxRow = Math.max(minRow, Math.floor((rect.y + rect.height) / gs) - 1);
  return {
    gridSize: gs,
    gridDistance: distance,
    gridUnits: units,
    canvasWidth,
    canvasHeight,
    sceneRect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
    playable: {
      minCol,
      maxCol,
      minRow,
      maxRow,
      cols: maxCol - minCol + 1,
      rows: maxRow - minRow + 1
    }
  };
}

function segmentIntersectsRect(x1, y1, x2, y2, rx, ry, rw, rh) {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  if (maxX < rx || minX > rx + rw || maxY < ry || minY > ry + rh) return false;
  // Check endpoint inside
  const inside = (px, py) => px >= rx && px <= rx + rw && py >= ry && py <= ry + rh;
  if (inside(x1, y1) || inside(x2, y2)) return true;
  // Liang-Barsky clipping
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

const op = String(arg.op || 'show');

if (op === 'list') {
  const activeId = game.scenes?.active?.id || null;
  const viewedId = canvas?.scene?.id || game.scenes?.viewed?.id || null;
  const scenes = toArr(game.scenes).map((s) => {
    const dim = getDimensions(s);
    return {
      id: s.id,
      name: s.name || '',
      active: s.id === activeId || Boolean(s.active || s.isActive),
      viewed: s.id === viewedId,
      gridSize: dim.gridSize,
      playable: dim.playable,
      tokenCount: toArr(s.tokens).length
    };
  });
  return { activeId, viewedId, scenes };
}

if (op === 'pan') {
  const scene = getScene(arg.sceneId);
  const dim = getDimensions(scene);
  const gs = dim.gridSize;
  const x = arg.x != null ? Number(arg.x) : (Number(arg.col) + 0.5) * gs;
  const y = arg.y != null ? Number(arg.y) : (Number(arg.row) + 0.5) * gs;
  const scale = arg.scale != null ? Number(arg.scale) : undefined;
  if (typeof canvas?.pan === 'function') {
    await canvas.pan(scale != null ? { x, y, scale } : { x, y });
  }
  return { sceneId: scene.id, x, y, scale: scale ?? canvas?.stage?.scale?.x ?? null };
}

// default: show
const scene = getScene(arg.sceneId);
const dim = getDimensions(scene);
const gs = dim.gridSize;

const tokens = toArr(scene.tokens).map((t) => {
  const actor = t.actor || (t.actorId ? game.actors?.get?.(t.actorId) : null);
  const hp = actor?.system?.attributes?.hp;
  const ac = actor?.system?.attributes?.ac;
  const w = Number(t.width ?? 1) || 1;
  const h = Number(t.height ?? 1) || 1;
  const col = Math.floor(Number(t.x ?? 0) / gs);
  const row = Math.floor(Number(t.y ?? 0) / gs);
  return {
    id: t.id || t._id,
    name: t.name || '',
    actorId: t.actorId || null,
    actorName: actor?.name || null,
    actorType: actor?.type || null,
    col,
    row,
    x: Number(t.x ?? 0),
    y: Number(t.y ?? 0),
    width: w,
    height: h,
    disposition: Number(t.disposition ?? 0),
    actorLink: Boolean(t.actorLink),
    hidden: Boolean(t.hidden),
    elevation: Number(t.elevation ?? 0),
    hp: hp ? { value: hp.value ?? null, max: hp.max ?? null } : null,
    ac: ac?.value ?? null
  };
});

const rawWalls = toArr(scene.walls);
const blockingWalls = rawWalls.filter((w) => Number(w.move ?? 20) > 0 && Array.isArray(w.c) && w.c.length >= 4);

let asciiMap = null;
if (arg.ascii) {
  const { minCol, maxCol, minRow, maxRow, cols, rows } = dim.playable;
  // Cap ascii grid to avoid giant output on huge maps (downsample step if > 60x40)
  const stepC = cols > 60 ? Math.ceil(cols / 60) : 1;
  const stepR = rows > 40 ? Math.ceil(rows / 40) : 1;
  const gridLines = [];
  for (let r = minRow; r <= maxRow; r += stepR) {
    let line = '';
    for (let c = minCol; c <= maxCol; c += stepC) {
      const cellX = c * gs;
      const cellY = r * gs;
      const cellW = gs * stepC;
      const cellH = gs * stepR;
      const tok = tokens.find(
        (t) =>
          t.col < c + stepC &&
          t.col + t.width > c &&
          t.row < r + stepR &&
          t.row + t.height > r
      );
      if (tok) {
        line += tok.disposition > 0 ? 'F' : tok.disposition < 0 ? 'H' : 'N';
      } else {
        const hasWall = blockingWalls.some((w) =>
          segmentIntersectsRect(w.c[0], w.c[1], w.c[2], w.c[3], cellX + 2, cellY + 2, cellW - 4, cellH - 4)
        );
        line += hasWall ? '#' : '.';
      }
    }
    gridLines.push(`${String(r).padStart(3, ' ')} | ${line}`);
  }
  asciiMap = {
    stepCol: stepC,
    stepRow: stepR,
    colRange: [minCol, maxCol],
    rowRange: [minRow, maxRow],
    legend: '.=open #=wall F=friendly H=hostile N=neutral',
    lines: gridLines
  };
}

const templates = toArr(scene.templates).length;
const combat = game.combat
  ? { id: game.combat.id, active: Boolean(game.combat.active), started: Boolean(game.combat.started), round: game.combat.round ?? 0 }
  : null;

return {
  scene: {
    id: scene.id,
    name: scene.name || '',
    active: Boolean(scene.active || scene.isActive || game.scenes?.active?.id === scene.id),
    viewed: Boolean(canvas?.scene?.id === scene.id),
    background: scene.background?.src || null
  },
  dimensions: dim,
  walls: {
    total: rawWalls.length,
    blocking: blockingWalls.length
  },
  templatesCount: templates,
  combat,
  tokens,
  asciiMap
};
