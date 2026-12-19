// PL 模式施法/物品确认框唤起脚本（仅弹出 Foundry 原生使用确认框，绝不代放模板、绝不代掷骰子、绝不跳过确认）
if (game?.ready !== true) throw new Error("FOUNDRY_NOT_READY Foundry 页面尚未就绪。");
const u = game.user;
if (!u) throw new Error("PL_NO_GAME_USER");
if (u.isGM === true) throw new Error("PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号。");

const actorRef = arg?.actor ? String(arg.actor) : "";
const tokenRef = arg?.token ? String(arg.token) : "";
const itemRef = arg?.item ? String(arg.item) : "";
const activityRef = arg?.activity ? String(arg.activity) : "";
if (!itemRef) throw new Error("PL_ITEM_REQUIRED 请用 --item 指定法术或物品 id/名称。");

const allDocs = (canvas?.scene?.tokens?.contents ?? Array.from(canvas?.tokens?.placeables ?? []).map(t => t.document).filter(Boolean)).filter(d => d && d.hidden !== true);

let actor = null;
let tokenDoc = null;

if (tokenRef) {
  tokenDoc = allDocs.find(d => d.id === tokenRef) ?? null;
  if (!tokenDoc?.actor) throw new Error(`PL_TOKEN_NOT_FOUND ${tokenRef}`);
  actor = tokenDoc.actor;
} else if (actorRef) {
  if (actorRef.startsWith("Scene.") && typeof fromUuidSync === "function") {
    try { actor = fromUuidSync(actorRef) ?? null; } catch (e) { actor = null; }
  }
  if (!actor) {
    actor = game.actors?.get?.(actorRef)
      ?? (game.actors?.contents ?? Array.from(game.actors ?? [])).find(a => a && (a.id === actorRef || a.name === actorRef))
      ?? null;
  }
  if (!actor) {
    const tMatch = allDocs.find(d => d.actor && (d.actor.id === actorRef || d.actor.name === actorRef));
    if (tMatch) { tokenDoc = tMatch; actor = tMatch.actor; }
  }
  if (!actor) throw new Error(`PL_ACTOR_NOT_FOUND ${actorRef}`);
} else {
  // 默认选取当前回合属于自己的 token，或场景中自己拥有的第一个 token/actor
  const active = game.combat?.combatant ?? null;
  if (active?.tokenId) {
    const ad = allDocs.find(d => d.id === active.tokenId) ?? null;
    if (ad?.actor?.isOwner === true) { tokenDoc = ad; actor = ad.actor; }
  }
  if (!actor) {
    const mineDoc = allDocs.find(d => d.actor?.isOwner === true) ?? null;
    if (mineDoc) { tokenDoc = mineDoc; actor = mineDoc.actor; }
  }
  if (!actor) {
    actor = (game.actors?.contents ?? Array.from(game.actors ?? [])).find(a => a && a.isOwner === true) ?? null;
  }
  if (!actor) throw new Error("PL_ACTOR_NOT_FOUND 未找到您拥有的角色卡。");
}

if (actor.isOwner !== true) {
  throw new Error(`PL_NOT_OWNER ${actor.name ?? actor.id}`);
}

const items = actor.items?.contents ?? Array.from(actor.items ?? []);
const q = itemRef.toLowerCase();
let item = items.find(it => it && it.id === itemRef)
  ?? items.find(it => it && String(it.name ?? "").toLowerCase() === q)
  ?? null;
if (!item) {
  const partial = items.filter(it => it && String(it.name ?? "").toLowerCase().includes(q));
  if (partial.length === 1) item = partial[0];
  else if (partial.length > 1) {
    throw new Error(`PL_ITEM_AMBIGUOUS 匹配到多个物品: ${partial.map(x => `${x.name}[${x.id}]`).join(", ")}`);
  }
}
if (!item) throw new Error(`PL_ITEM_NOT_FOUND ${itemRef}`);

// 查找可选 activity（dnd5e 4.x/5.x）
let activity = null;
const acts = item.system?.activities?.contents ?? (item.system?.activities ? Array.from(item.system.activities.values?.() ?? []) : []);
if (activityRef && acts.length > 0) {
  const aq = activityRef.toLowerCase();
  activity = acts.find(a => a && a.id === activityRef)
    ?? acts.find(a => a && String(a.name ?? "").toLowerCase() === aq)
    ?? null;
  if (!activity) throw new Error(`PL_ACTIVITY_NOT_FOUND ${activityRef}`);
}

// 若该物品的使用确认框已经打开，直接置顶不重复堆叠
let existingDialog = null;
try {
  for (const app of (globalThis.foundry?.applications?.instances?.values?.() ?? [])) {
    if (app?.title === item.name && app?.rendered) {
      existingDialog = app;
      break;
    }
  }
} catch (e) {}

// 强制打开交互式施法/使用确认框：不传 skipDialog / fastForward / configure:false，不代放模板，不代掷骰子
let method = "";
let alreadyOpen = false;
let launchErr = null;
let p = null;

try {
  if (existingDialog) {
    alreadyOpen = true;
    method = "bringToFront";
    try { existingDialog.bringToFront?.(); } catch (e) {}
    try { globalThis.window?.focus?.(); } catch (e) {}
  } else if (activity && typeof activity.use === "function") {
    method = "activity.use";
    p = activity.use(
      { consume: undefined, event: undefined },
      { configure: true },
      { create: true }
    );
  } else if (typeof item.use === "function") {
    method = "item.use";
    p = item.use(
      { configureDialog: true },
      { configure: true }
    );
  } else if (typeof item.sheet?.render === "function") {
    method = "item.sheet.render";
    item.sheet.render(true);
  } else {
    throw new Error("PL_CAST_PROMPT_UNSUPPORTED 该物品不支持弹出使用确认框。");
  }
} catch (err) {
  launchErr = err?.message ?? String(err);
}

if (launchErr) throw new Error(`PL_CAST_PROMPT_FAILED ${launchErr}`);

// 仅做极短同步错误探测，不等待玩家关闭弹窗或完成施法结算
if (p && typeof p.then === "function") {
  let earlyErr = null;
  p.catch((e) => { earlyErr = e?.message ?? String(e); });
  await new Promise(r => setTimeout(r, 350));
  if (earlyErr) throw new Error(`PL_CAST_PROMPT_FAILED ${earlyErr}`);
}

try {
  for (const app of (globalThis.foundry?.applications?.instances?.values?.() ?? [])) {
    if (app?.title === item.name && app?.rendered) {
      app.bringToFront?.();
    }
  }
  globalThis.window?.focus?.();
} catch (e) {}

return {
  opened: true,
  alreadyOpen,
  actorId: actor.id ?? null,
  actorName: actor.name ?? null,
  tokenId: tokenDoc?.id ?? null,
  itemId: item.id ?? null,
  itemName: item.name ?? null,
  itemType: item.type ?? null,
  activityName: activity?.name ?? null,
  method
};
