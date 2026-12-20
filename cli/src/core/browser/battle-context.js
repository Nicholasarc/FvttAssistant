// Native battle-context (DM all combatants / PL source-isolated owned tokens only)
const plMode = arg?.plMode === true;
C.assertReady();
C.assertMode(plMode);

const c = C.getActiveCombat();
if (!c) {
  return { battleId: null, combatants: [] };
}

const allowedList = Array.isArray(arg?.allowedTokenIds) ? arg.allowedTokenIds.map(String).filter(Boolean) : [];
const allowedSet = new Set(allowedList);

const combatants = [];
const seenTokens = new Set();

for (const cb of C.toList(c.combatants)) {
  const tid = String(cb?.tokenId ?? '');
  if (!tid || seenTokens.has(tid)) continue;
  const doc = C.getTokenDoc(tid);
  if (plMode) {
    // PL 防超游源头物理隔离：隐藏棋子、非本人所有棋子、非白名单棋子在页面端直接跳过
    if (!doc || doc.hidden === true) continue;
    if (allowedSet.size > 0 && !allowedSet.has(tid)) continue;
  }
  const actor = doc ? C.getTokenActor(doc) : (cb?.actor ?? null);
  if (plMode && actor?.isOwner !== true) continue;
  seenTokens.add(tid);
  const { actions } = C.extractActorActions(actor);
  combatants.push({
    tokenId: tid,
    name: String(cb?.name ?? doc?.name ?? actor?.name ?? ''),
    actions
  });
}

return {
  battleId: c.id ?? null,
  combatants
};
