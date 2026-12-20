// Native DM token-actions inspection
C.assertReady();
C.assertMode(false);

const tokenId = String(arg?.tokenId ?? '');
if (!tokenId) throw new Error('TOKEN_ID_REQUIRED 缺少 tokenId');

const doc = C.getTokenDoc(tokenId);
if (!doc) throw new Error('TOKEN_NOT_FOUND ' + tokenId);
const actor = C.getTokenActor(doc);
if (!actor) throw new Error('ACTOR_NOT_FOUND ' + tokenId);

const { actions } = C.extractActorActions(actor);
return {
  tokenId,
  actions: actions.map((a) => ({
    actionId: a.id,
    itemId: a.itemId,
    itemName: a.itemName,
    activityId: a.activityId,
    activityName: a.activityName,
    kind: a.kind,
    activation: a.activation ?? '',
    summary: a.summary,
    target: a.target,
    spellLevel: a.spellLevel,
    slotAvailable: a.slotAvailable,
    inputContract: a.input
  }))
};
