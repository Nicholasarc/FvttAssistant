#!/usr/bin/env node
// Mock arcanedesk-cli for DM CLI offline selftest.
import fs from 'node:fs';

const statePath = process.env.DM_TEST_STATE_PATH;
const logPath = process.env.DM_TEST_CLI_LOG_PATH;
if (!statePath) {
  console.error('Missing DM_TEST_STATE_PATH');
  process.exit(1);
}

const args = process.argv.slice(2);
const st = JSON.parse(fs.readFileSync(statePath, 'utf8'));

function logCall(entry) {
  if (!logPath) return;
  fs.appendFileSync(logPath, JSON.stringify(entry) + '\n', 'utf8');
}

function readJsonArg(flag) {
  const idx = args.indexOf(flag);
  if (idx < 0 || !args[idx + 1]) return {};
  const val = args[idx + 1];
  const raw = val.startsWith('@') ? fs.readFileSync(val.slice(1), 'utf8') : val;
  return JSON.parse(raw);
}

const activeCombat = st.combats.find((c) => c.id === st.viewedCombatId) || st.combats.find((c) => c.active);

const cmd = args.find((a) =>
  ['turn-context', 'battle-context', 'token-actions', 'use-action', 'execute-turn', 'next-turn', 'bring-front'].includes(a)
);

logCall({ cmd, args, hasDebugEnv: !!process.env.ARCANE_FVTT_DEBUG_EVAL });

if (cmd === 'bring-front') {
  console.log(JSON.stringify({ ok: true, data: { brought: true } }));
  process.exit(0);
}

if (cmd === 'turn-context') {
  if (!activeCombat || !activeCombat.started) {
    console.log(JSON.stringify({ battleId: null, ended: true }));
    process.exit(0);
  }
  const cur = activeCombat.combatants[activeCombat.turn ?? 0];
  const curActor = cur ? st.actors[cur.actorId] : null;
  const combatants = activeCombat.combatants.map((cb) => {
    const ac = st.actors[cb.actorId];
    return {
      tokenId: cb.tokenId,
      name: cb.name,
      hp: ac?.hp ?? { value: 0, max: 0, temp: 0 },
      defeated: !!cb.defeated,
      conditions: ac?.statuses ?? []
    };
  });
  console.log(
    JSON.stringify({
      battleId: activeCombat.id,
      ended: false,
      turn: cur
        ? { round: activeCombat.round, index: activeCombat.turn, tokenId: cur.tokenId, name: cur.name, actorId: cur.actorId }
        : null,
      actor: curActor
        ? {
            hp: curActor.hp,
            concentration: null,
            resources: { spell1: curActor.spells?.spell1?.value ?? 0, spell3: curActor.spells?.spell3?.value ?? 0 },
            conditions: curActor.statuses ?? [],
            availableActionIds: ['a2_scimitar', 'a2_fireball']
          }
        : null,
      combatants
    })
  );
  process.exit(0);
}

if (cmd === 'battle-context') {
  if (!activeCombat) {
    console.log(JSON.stringify({ battleId: null, combatants: [] }));
    process.exit(0);
  }
  const combatants = activeCombat.combatants.map((cb) => ({
    tokenId: cb.tokenId,
    name: cb.name,
    actions: [
      { id: `a2_${cb.tokenId}_atk`, itemId: 'it_scimitar', itemName: 'Scimitar', name: 'Attack', kind: 'attack', summary: '+4 to hit' },
      { id: `a2_${cb.tokenId}_fb`, itemId: 'it_fireball', itemName: 'Fireball', name: 'Cast', kind: 'save', summary: 'DC 15 DEX' },
      { id: `a2_${cb.tokenId}_util`, itemId: 'it_dash', itemName: 'Dash', name: 'Utility', kind: 'utility', summary: 'Double speed' }
    ]
  }));
  console.log(JSON.stringify({ battleId: activeCombat.id, combatants }));
  process.exit(0);
}

if (cmd === 'token-actions') {
  const tokenId = args[args.indexOf('token-actions') + 1];
  const tk = st.tokens.find((t) => t.id === tokenId);
  const ac = tk ? st.actors[tk.actorId] : null;
  const actions = [];
  for (const it of ac?.items ?? []) {
    for (const a of it.activities ?? []) {
      actions.push({
        itemId: it.id,
        itemName: it.name,
        activityId: a._id,
        activityName: a.name,
        activation: a.activation?.type ?? 'action',
        inputContract: a.inputContract ?? { mode: 'selected-targets', execution: 'immediate' }
      });
    }
  }
  console.log(JSON.stringify({ ok: true, data: { tokenId, actions } }));
  process.exit(0);
}

if (cmd === 'use-action') {
  const payload = readJsonArg('--json');
  logCall({ cmd: 'use-action-payload', payload });
  if (st.mockNextUseActionStatus === 'indeterminate') {
    st.mockNextUseActionStatus = null;
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
    console.log(JSON.stringify({ ok: true, data: { status: 'indeterminate' } }));
    process.exit(0);
  }
  const diffs = [];
  for (const tid of payload.targetSpec?.tokenIds ?? []) {
    const tk = st.tokens.find((t) => t.id === tid);
    const ac = tk ? st.actors[tk.actorId] : null;
    if (ac) {
      const before = ac.hp.value;
      ac.hp.value = Math.max(0, before - 12);
      diffs.push({ name: tk.name, hpBefore: before, hpAfter: ac.hp.value, tempHpBefore: 0, tempHpAfter: 0 });
    }
  }
  fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
  console.log(
    JSON.stringify({
      ok: true,
      data: {
        status: 'completed',
        damageRolled: [{ formula: '1d6+2', total: 12 }],
        tokenDiffs: diffs
      }
    })
  );
  process.exit(0);
}

if (cmd === 'execute-turn') {
  const payload = readJsonArg('--json');
  logCall({ cmd: 'execute-turn-payload', payload });
  const cur = activeCombat?.combatants?.[activeCombat.turn ?? 0];
  for (const act of payload.actions ?? []) {
    for (const tid of act.targetTokenIds ?? []) {
      const tk = st.tokens.find((t) => t.id === tid);
      const ac = tk ? st.actors[tk.actorId] : null;
      if (ac) ac.hp.value = Math.max(0, ac.hp.value - 6);
    }
  }
  st.messages.push({
    id: 'atk-' + Date.now(),
    timestamp: Date.now() + 5,
    speaker: { token: cur?.tokenId ?? '' },
    flags: {
      'midi-qol': {
        messageType: 'attack',
        d20AttackRoll: 15,
        attackRoll: { total: 19 },
        isHit: true,
        isCritical: false
      }
    },
    rolls: [
      { formula: '1d20 + 4', total: 19 },
      { formula: '1d6 + 2', total: 6 }
    ]
  });
  fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
  console.log(JSON.stringify({ status: 'completed' }));
  process.exit(0);
}

if (cmd === 'next-turn') {
  if (activeCombat && activeCombat.combatants.length > 0) {
    activeCombat.turn = (activeCombat.turn + 1) % activeCombat.combatants.length;
    if (activeCombat.turn === 0) activeCombat.round += 1;
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2), 'utf8');
  }
  const cur = activeCombat?.combatants?.[activeCombat.turn ?? 0] ?? null;
  console.log(
    JSON.stringify({
      ok: true,
      data: {
        combat: {
          round: activeCombat?.round ?? 1,
          turn: activeCombat?.turn ?? 0,
          current: cur ? { tokenId: cur.tokenId, name: cur.name } : null
        }
      }
    })
  );
  process.exit(0);
}

console.log(JSON.stringify({ ok: false, error: { code: 'UNKNOWN_CMD', message: String(cmd) } }));
process.exit(1);
