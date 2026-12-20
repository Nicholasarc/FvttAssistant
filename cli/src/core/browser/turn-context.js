// Native combat turn-context (DM full view / PL strict source-isolated view)
const plMode = arg?.plMode === true;
C.assertReady();
C.assertMode(plMode);

const c = C.getActiveCombat();
if (!c || c.started !== true) {
  return { battleId: null, ended: true };
}

const active = c.combatant ?? null;
const rawActiveDoc = active?.tokenId ? C.getTokenDoc(active.tokenId) : null;
const activeDoc = plMode && rawActiveDoc?.hidden === true ? null : rawActiveDoc;
const activeActor = activeDoc ? C.getTokenActor(activeDoc) : null;

if (plMode) {
  // PL 防超游源头物理隔离：仅当当前回合棋子归本人所有时才读取动作列表，绝不序列化敌方或未拥有棋子明细
  const isMine = !!(activeDoc && activeActor?.isOwner === true);
  const availableActionIds = isMine ? C.extractActorActions(activeActor).availableActionIds : [];
  return {
    battleId: c.id ?? null,
    ended: false,
    turn: activeDoc
      ? {
          round: c.round ?? null,
          index: c.turn ?? null,
          tokenId: activeDoc.id,
          name: active?.name ?? activeDoc.name ?? undefined,
          actorId: isMine ? (activeActor?.id ?? undefined) : undefined
        }
      : {
          round: c.round ?? null,
          index: c.turn ?? null
        },
    actor: {
      availableActionIds
    }
  };
}

// DM mode: full turn context
const activeActions = activeActor ? C.extractActorActions(activeActor) : { actions: [], availableActionIds: [] };
const activeHp = activeActor?.system?.attributes?.hp;
const activeStatuses = activeActor?.statuses instanceof Set
  ? Array.from(activeActor.statuses)
  : Array.from(activeActor?.statuses ?? []);

const combatants = [];
for (const cb of C.toList(c.combatants)) {
  if (!cb?.tokenId) continue;
  const doc = C.getTokenDoc(cb.tokenId);
  const a = doc ? C.getTokenActor(doc) : (cb.actor ?? null);
  const hp = a?.system?.attributes?.hp;
  const conds = a?.statuses instanceof Set ? Array.from(a.statuses) : Array.from(a?.statuses ?? []);
  combatants.push({
    tokenId: String(cb.tokenId),
    name: String(cb.name ?? doc?.name ?? a?.name ?? ''),
    hp: hp ? { value: hp.value ?? 0, max: hp.max ?? 0, temp: hp.temp ?? 0 } : undefined,
    defeated: !!cb.defeated,
    conditions: conds
  });
}

return {
  battleId: c.id ?? null,
  ended: false,
  turn: active
    ? {
        round: c.round ?? null,
        index: c.turn ?? null,
        tokenId: active.tokenId ?? undefined,
        name: active.name ?? activeDoc?.name ?? undefined,
        actorId: activeActor?.id ?? active.actorId ?? undefined
      }
    : undefined,
  actor: activeActor
    ? {
        hp: activeHp ? { value: activeHp.value ?? 0, max: activeHp.max ?? 0, temp: activeHp.temp ?? 0 } : undefined,
        concentration: C.extractConcentration(activeActor),
        resources: C.extractActorResources(activeActor),
        itemUses: C.extractActorItemUses(activeActor),
        conditions: activeStatuses,
        availableActionIds: activeActions.availableActionIds
      }
    : undefined,
  combatants
};
