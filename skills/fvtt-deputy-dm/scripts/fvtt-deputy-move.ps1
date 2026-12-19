#requires -Version 7
<#
  副 DM 移动器：格坐标路径 → 测距 → 速度预算(账本) → 落位 → 回读 → 借机攻击机会列表。
  用法:
    fvtt-deputy-move.ps1 -TokenId <id> -ToCol 14 -ToRow 15 [-TerrainMultiplier 2] [-Disengage] [-DryRun]
    fvtt-deputy-move.ps1 -TokenId <id> -Path '[[12,10],[12,11],[13,12]]'   # 路径点=格的左上角索引(0-based)，最后一点是终点
  - ToCol/ToRow 是该 token 左上角所在格的 0-based 索引（同 fvtt-battle-state.ps1 的 (col,row)）。
  - 距离用 canvas.grid.measurePath 中心到中心逐段测量，再乘 TerrainMultiplier（困难地形=2）。
  - 预算：账本 max.movementFt（可用 -SpeedFt 临时覆盖）；超预算默认拒绝；-Force 才放行（记 overrun）。
  - -Disengage：扣账本 bonus 1 次，且不列借机攻击。
  - 借机攻击：列出“移动前在威胁范围内、移动后离开”的敌对 token（默认 5ft；-ThreatFt 可调 10/15 等），不自动执行。
  - 账本无该 token 时（非战斗）用 actor.system.attributes.movement.walk，不记账。
#>
param(
  [Parameter(Mandatory = $true)][string]$TokenId,
  [int]$ToCol = -9999,
  [int]$ToRow = -9999,
  [string]$Path = '',
  [double]$TerrainMultiplier = 1,
  [double]$SpeedFt = 0,
  [double]$ThreatFt = 5,
  [switch]$Disengage,
  [switch]$Force,
  [switch]$DryRun
)
. (Join-Path $PSScriptRoot 'deputy-common.ps1')
$script:DeputyWithLib = $true

$points = @()
if ($Path) {
  $raw = Get-Content -Raw -LiteralPath $Path -ErrorAction SilentlyContinue
  if (-not $raw) { $raw = $Path }
  $pts = $raw | ConvertFrom-Json
  foreach ($p in @($pts)) { $points += , @([int]$p[0], [int]$p[1]) }
} elseif ($ToCol -ne -9999 -and $ToRow -ne -9999) { $points += , @($ToCol, $ToRow) }
if ($points.Count -eq 0) { Write-Output 'need -ToCol/-ToRow or -Path'; exit 2 }

$argObj = @{ tokenId = $TokenId; points = $points; terrainMultiplier = $TerrainMultiplier; speedFt = $SpeedFt; threatFt = $ThreatFt; disengage = [bool]$Disengage; force = [bool]$Force; dryRun = [bool]$DryRun }
$js = @'
const gs = canvas.grid.size;
const scene = canvas.scene;
const doc = scene.tokens.get(arg.tokenId) || scene.tokens.find(t => t.id === arg.tokenId);
if (!doc) throw new Error("TOKEN_NOT_FOUND " + arg.tokenId);
const plac = canvas.tokens.get(arg.tokenId);
const actor = doc.actor || plac?.actor;
if (!actor) throw new Error("NO_ACTOR " + arg.tokenId);
const centerOf = d => ({ x: d.x + d.width * gs / 2, y: d.y + d.height * gs / 2 });
const cur = { doc, center: centerOf(doc) };
const pts = arg.points.map(p => ({ x: p[0] * gs, y: p[1] * gs }));
const centers = pts.map(p => ({ x: p.x + doc.width * gs / 2, y: p.y + doc.height * gs / 2 }));
const distBetween = (a, b) => canvas.grid.measurePath([a, b]).distance;

// segments + distance
const segs = [];
let prev = cur.center;
for (const c of centers) { segs.push({ from: prev, to: c, dist: distBetween(prev, c) }); prev = c; }
const rawDist = segs.reduce((s, x) => s + x.dist, 0);
const mult = Number(arg.terrainMultiplier) > 0 ? Number(arg.terrainMultiplier) : 1;
const cost = Math.round(rawDist * mult * 100) / 100;

// ledger budget
let c = game.combat || null;
let ledger = null, entry = null, budgetBefore = null, maxFt = Number(arg.speedFt) || 0;
if (c) { try { ledger = await D.load(c); entry = ledger.combatants[arg.tokenId] || null; } catch (e) { ledger = null; } }
if (entry) maxFt = Number(arg.speedFt) || Number(entry.max.movementFt) || 30;
if (!maxFt) maxFt = Number(actor.system?.attributes?.movement?.walk ?? actor.system?.attributes?.movement?.speed ?? 30) || 30;
if (entry) budgetBefore = { used: entry.state.movementUsedFt, max: maxFt };
const remaining = (entry ? maxFt - entry.state.movementUsedFt : maxFt);
if (!arg.force && cost > remaining + 1e-6) throw new Error(`BUDGET_EXCEEDED movement cost=${cost} remaining=${remaining} max=${maxFt} — 用 -Force 放行或拆段`);
if (entry && arg.disengage) {
  const b = D.budget(ledger, arg.tokenId, "bonus");
  if (b.used + 1 > b.max) throw new Error(`BUDGET_EXCEEDED bonus for Disengage ${b.used}+1>${b.max}`);
}

// opportunity attack candidates (before applying; planned centers)
function hostile(other, mover) {
  const od = Number(other.document.disposition ?? 0), md = Number(mover.document.disposition ?? 0);
  return od !== 0 && md !== 0 && od !== md;
}
function hpOf(t) { const h = t.actor?.system?.attributes?.hp || {}; return Number(h.value ?? 0); }
function candidates(moverCenters, finalCenter) {
  const list = [];
  for (const t of canvas.tokens.placeables) {
    if (!t.actor || t.id === arg.tokenId) continue;
    if (!hostile(t, plac)) continue;
    if (hpOf(t) <= 0) continue;
    const tc = centerOf(t.document);
    const before = distBetween(tc, cur.center);
    const atFinal = distBetween(tc, finalCenter);
    let triggered = false;
    if (before <= arg.threatFt + 0.01) {
      // 每段检查是否离开威胁范围
      let pc = cur.center, inside = true;
      for (const ctr of moverCenters) { const d0 = distBetween(tc, pc), d1 = distBetween(tc, ctr); if (d0 <= arg.threatFt + 0.01 && d1 > arg.threatFt + 0.01) { triggered = true; break; } pc = ctr; }
    }
    if (triggered) {
      let reactionAvail = true, usedInfo = null;
      if (ledger?.combatants?.[t.id]) {
        const st = ledger.combatants[t.id].state; usedInfo = { used: st.reactionUsed, max: ledger.combatants[t.id].max.reaction };
        reactionAvail = st.reactionUsed < ledger.combatants[t.id].max.reaction;
      }
      list.push({ tokenId: t.id, name: t.name, distBefore: before, distAfter: atFinal, reactionAvailable: reactionAvail, reactionBudget: usedInfo });
    }
  }
  return list;
}
const oaPlanned = arg.disengage ? [] : candidates(centers, centers[centers.length - 1]);

const result = { tokenId: arg.tokenId, name: plac?.name || doc.name, from: { x: doc.x, y: doc.y, cx: cur.center.x, cy: cur.center.y }, planned: centers, rawDist: Math.round(rawDist * 100) / 100, terrainMultiplier: mult, cost, maxFt, budgetBefore, remainingBefore: Math.round(remaining * 100) / 100, overrun: cost > remaining + 1e-6, oa: oaPlanned, disengage: !!arg.disengage, dryRun: !!arg.dryRun };
if (arg.dryRun) return result;

if (entry && arg.disengage) { D.spend(ledger, arg.tokenId, "bonus", 1, false); D.ev(ledger, { kind: "disengage", tokenId: arg.tokenId, name: result.name, label: "撤离（Disengage）", cost: "bonus", costAmount: 1 }); await D.save(c, ledger); }

// apply move
const dest = pts[pts.length - 1];
let err = null;
try { await scene.updateEmbeddedDocuments("Token", [{ _id: doc.id, x: dest.x, y: dest.y }]); } catch (e) { err = String(e?.message || e); }
let d2 = scene.tokens.get(doc.id) || scene.tokens.find(t => t.id === doc.id);
for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); d2 = scene.tokens.get(doc.id) || scene.tokens.find(t => t.id === doc.id); if (d2 && d2.x === dest.x && d2.y === dest.y) break; }
const actualCenter = centerOf(d2);
// actual distance = path segments using actual final center (waypoints fixed)
let actualDist = 0; let pv = cur.center; for (let i = 0; i < centers.length - 1; i++) { actualDist += distBetween(pv, centers[i]); pv = centers[i]; }
actualDist += distBetween(centers.length > 1 ? centers[centers.length - 2] : cur.center, actualCenter);
const actualCost = Math.round(actualDist * mult * 100) / 100;
result.after = { x: d2.x, y: d2.y, cx: actualCenter.x, cy: actualCenter.y };
result.moved = !!d2 && Math.abs(d2.x - dest.x) < 0.6 && Math.abs(d2.y - dest.y) < 0.6;
result.err = err; result.actualDist = Math.round(actualDist * 100) / 100; result.actualCost = actualCost;
result.oaActual = arg.disengage ? [] : candidates(centers, actualCenter);

// ledger update
if (ledger && entry) {
  ledger = await D.load(c);
  entry = ledger.combatants[arg.tokenId];
  if (entry) {
    entry.state.movementUsedFt = Math.round((entry.state.movementUsedFt + actualCost) * 100) / 100;
    D.ev(ledger, { kind: "move", tokenId: arg.tokenId, name: result.name, label: `移动 ${actualCost}ft` + (mult !== 1 ? ` (${mult}x 地形)` : "") + (arg.force && cost > remaining + 1e-6 ? " [OVERRUN]" : ""), detail: `(${cur.center?.x ?? 0},${cur.center?.y ?? 0}) -> (${actualCenter.x},${actualCenter.y}) raw=${result.actualDist}ft`, cost: "movement", costAmount: actualCost });
    await D.save(c, ledger);
    result.budgetAfter = { used: entry.state.movementUsedFt, max: maxFt };
  }
} else {
  result.budgetAfter = { used: actualCost, max: maxFt };
}
return result;
'@
$d = Invoke-DeputyJs ("arg = " + ($argObj | ConvertTo-Json -Depth 10 -Compress) + ";`n" + $js) 120000
if ($d.dryRun) {
  Write-Output ("DRYRUN MOVE {0} ({1}): raw={2}ft x{3} = {4}ft | budget {5}/{6} | overrun={7} | from px=({8},{9})" -f $d.name, $d.tokenId, $d.rawDist, $d.terrainMultiplier, $d.cost, $d.budgetBefore.used, $d.budgetBefore.max, $d.overrun, $d.from.x, $d.from.y)
  foreach ($t in @($d.oa)) { Write-Output ("  OA-CANDIDATE {0} ({1}) dist {2}->{3}ft reactionAvailable={4}" -f $t.name, $t.tokenId, $t.distBefore, $t.distAfter, $t.reactionAvailable) }
} else {
  Write-Output ("MOVE {0} ({1}): raw={2}ft x{3} = {4}ft | to px=({5},{6}) | moved={7} | budget {8}/{9}" -f $d.name, $d.tokenId, $d.actualDist, $d.terrainMultiplier, $d.actualCost, $d.after.x, $d.after.y, $d.moved, $d.budgetAfter.used, $d.budgetAfter.max)
  if ($d.err) { Write-Output ("  WARN update error: " + $d.err) }
  if ($d.overrun) { Write-Output "  OVERRUN: 超出速度预算（已 -Force 放行，账本记为透支）" }
  if ($d.disengage) { Write-Output "  DISENGAGE: 已扣附赠动作 1（不列借机）" }
  foreach ($t in @($d.oaActual)) { Write-Output ("  OA-CANDIDATE {0} ({1}) dist {2}->{3}ft reactionAvailable={4}" -f $t.name, $t.tokenId, [Math]::Round($t.distBefore,2), [Math]::Round($t.distAfter,2), $t.reactionAvailable) }
}
