const gs = canvas.grid.size;
const scene = canvas.scene;
const doc = scene.tokens.get(arg.tokenId) || scene.tokens.find?.((t) => t.id === arg.tokenId);
if (!doc) throw new Error('TOKEN_NOT_FOUND ' + arg.tokenId);
const plac = canvas.tokens.get(arg.tokenId);
const actor = doc.actor || plac?.actor;
if (!actor) throw new Error('NO_ACTOR ' + arg.tokenId);
const centerOf = (d) => ({ x: d.x + (d.width * gs) / 2, y: d.y + (d.height * gs) / 2 });
const cur = { doc, center: centerOf(doc) };
const pts = arg.points.map((p) => ({ x: p[0] * gs, y: p[1] * gs }));
const centers = pts.map((p) => ({ x: p.x + (doc.width * gs) / 2, y: p.y + (doc.height * gs) / 2 }));
const distBetween = (a, b) => canvas.grid.measurePath([a, b]).distance;

const segs = [];
let prev = cur.center;
for (const c of centers) {
  segs.push({ from: prev, to: c, dist: distBetween(prev, c) });
  prev = c;
}
const rawDist = segs.reduce((s, x) => s + x.dist, 0);
const mult = Number(arg.terrainMultiplier) > 0 ? Number(arg.terrainMultiplier) : 1;
const cost = Math.round(rawDist * mult * 100) / 100;

let c = game.combat || null;
let ledger = null;
let entry = null;
let budgetBefore = null;
let maxFt = Number(arg.speedFt) || 0;
if (c) {
  try {
    ledger = await D.load(c);
    entry = ledger.combatants[arg.tokenId] || null;
  } catch {
    ledger = null;
  }
}
if (entry) maxFt = Number(arg.speedFt) || Number(entry.max.movementFt) || 30;
if (!maxFt) {
  maxFt = Number(actor.system?.attributes?.movement?.walk ?? actor.system?.attributes?.movement?.speed ?? 30) || 30;
}
if (entry) budgetBefore = { used: entry.state.movementUsedFt, max: maxFt };
const remaining = entry ? maxFt - entry.state.movementUsedFt : maxFt;
if (!arg.force && cost > remaining + 1e-6) {
  throw new Error(`BUDGET_EXCEEDED movement cost=${cost} remaining=${remaining} max=${maxFt} — 用 --force 放行或拆段`);
}
if (entry && arg.disengage) {
  const b = D.budget(ledger, arg.tokenId, 'bonus');
  if (b.used + 1 > b.max) {
    throw new Error(`BUDGET_EXCEEDED bonus for Disengage ${b.used}+1>${b.max}`);
  }
}

function hostile(other) {
  const od = Number((other.document ?? other).disposition ?? 0);
  const md = Number(doc.disposition ?? 0);
  return od !== 0 && md !== 0 && od !== md;
}
function hpOf(t) {
  const h = t.actor?.system?.attributes?.hp || {};
  return Number(h.value ?? 0);
}
function candidates(moverCenters, finalCenter) {
  const list = [];
  for (const t of canvas.tokens.placeables) {
    if (!t.actor || t.id === arg.tokenId) continue;
    if (!hostile(t)) continue;
    if (hpOf(t) <= 0) continue;
    const tc = centerOf(t.document);
    const before = distBetween(tc, cur.center);
    const atFinal = distBetween(tc, finalCenter);
    let triggered = false;
    if (before <= arg.threatFt + 0.01) {
      let pc = cur.center;
      for (const ctr of moverCenters) {
        const d0 = distBetween(tc, pc);
        const d1 = distBetween(tc, ctr);
        if (d0 <= arg.threatFt + 0.01 && d1 > arg.threatFt + 0.01) {
          triggered = true;
          break;
        }
        pc = ctr;
      }
    }
    if (triggered) {
      let reactionAvail = true;
      let usedInfo = null;
      if (ledger?.combatants?.[t.id]) {
        const st = ledger.combatants[t.id].state;
        usedInfo = { used: st.reactionUsed, max: ledger.combatants[t.id].max.reaction };
        reactionAvail = st.reactionUsed < ledger.combatants[t.id].max.reaction;
      }
      list.push({
        tokenId: t.id,
        name: t.name,
        distBefore: before,
        distAfter: atFinal,
        reactionAvailable: reactionAvail,
        reactionBudget: usedInfo
      });
    }
  }
  return list;
}

const oaPlanned = arg.disengage ? [] : candidates(centers, centers[centers.length - 1]);
const result = {
  tokenId: arg.tokenId,
  name: plac?.name || doc.name,
  from: { x: doc.x, y: doc.y, cx: cur.center.x, cy: cur.center.y },
  planned: centers,
  rawDist: Math.round(rawDist * 100) / 100,
  terrainMultiplier: mult,
  cost,
  maxFt,
  budgetBefore: budgetBefore ?? { used: 0, max: maxFt },
  remainingBefore: Math.round(remaining * 100) / 100,
  overrun: cost > remaining + 1e-6,
  oa: oaPlanned,
  disengage: !!arg.disengage,
  dryRun: !!arg.dryRun,
  ledger: null
};
if (arg.dryRun) return result;

if (entry && arg.disengage) {
  D.spend(ledger, arg.tokenId, 'bonus', 1, false);
  D.ev(ledger, {
    kind: 'disengage',
    tokenId: arg.tokenId,
    name: result.name,
    label: '撤离（Disengage）',
    cost: 'bonus',
    costAmount: 1
  });
  await D.save(c, ledger);
}

const dest = pts[pts.length - 1];
let err = null;
try {
  await scene.updateEmbeddedDocuments('Token', [{ _id: doc.id, x: dest.x, y: dest.y }]);
} catch (e) {
  err = String(e?.message || e);
}
let d2 = scene.tokens.get(doc.id) || scene.tokens.find?.((t) => t.id === doc.id);
for (let i = 0; i < 40; i++) {
  if (d2 && d2.x === dest.x && d2.y === dest.y) break;
  await new Promise((r) => setTimeout(r, 100));
  d2 = scene.tokens.get(doc.id) || scene.tokens.find?.((t) => t.id === doc.id);
}
const actualCenter = centerOf(d2);
let actualDist = 0;
let pv = cur.center;
for (let i = 0; i < centers.length - 1; i++) {
  actualDist += distBetween(pv, centers[i]);
  pv = centers[i];
}
actualDist += distBetween(centers.length > 1 ? centers[centers.length - 2] : cur.center, actualCenter);
const actualCost = Math.round(actualDist * mult * 100) / 100;
result.after = { x: d2.x, y: d2.y, cx: actualCenter.x, cy: actualCenter.y };
result.moved = !!d2 && Math.abs(d2.x - dest.x) < 0.6 && Math.abs(d2.y - dest.y) < 0.6;
result.err = err;
result.actualDist = Math.round(actualDist * 100) / 100;
result.actualCost = actualCost;
result.oaActual = arg.disengage ? [] : candidates(centers, actualCenter);

if (ledger && entry) {
  ledger = await D.load(c);
  entry = ledger.combatants[arg.tokenId];
  if (entry) {
    entry.state.movementUsedFt = Math.round((entry.state.movementUsedFt + actualCost) * 100) / 100;
    D.ev(ledger, {
      kind: 'move',
      tokenId: arg.tokenId,
      name: result.name,
      label:
        `移动 ${actualCost}ft` +
        (mult !== 1 ? ` (${mult}x 地形)` : '') +
        (arg.force && cost > remaining + 1e-6 ? ' [OVERRUN]' : ''),
      detail: `(${cur.center?.x ?? 0},${cur.center?.y ?? 0}) -> (${actualCenter.x},${actualCenter.y}) raw=${result.actualDist}ft`,
      cost: 'movement',
      costAmount: actualCost
    });
    await D.save(c, ledger);
    result.budgetAfter = { used: entry.state.movementUsedFt, max: maxFt };
    result.ledger = ledger;
  }
} else {
  result.budgetAfter = { used: actualCost, max: maxFt };
}
return result;
