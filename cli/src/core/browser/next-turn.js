// Native DM turn advancement via game.combat.nextTurn()
C.assertReady();
C.assertMode(false);

const c = C.getActiveCombat();
if (!c) throw new Error('NO_ACTIVE_COMBAT 当前没有进行中的战斗。');
if (typeof c.nextTurn !== 'function') {
  throw new Error('COMBAT_NEXT_TURN_UNSUPPORTED 当前 Combat 对象不支持 nextTurn()。');
}

await c.nextTurn();

const turns = Array.isArray(c.turns) ? c.turns : C.toList(c.combatants);
const curIdx = Number.isInteger(c.turn) ? c.turn : 0;
const curCb = c.combatant ?? turns[curIdx] ?? null;
const nextCb = turns.length > 0 ? turns[(curIdx + 1) % turns.length] ?? null : null;

return {
  combat: {
    round: c.round ?? null,
    turn: c.turn ?? null,
    current: curCb ? { tokenId: curCb.tokenId ?? null, name: curCb.name ?? null } : null,
    next: nextCb ? { tokenId: nextCb.tokenId ?? null, name: nextCb.name ?? null } : null
  }
};
