import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CdpSession } from '../../cli/src/core/cdp.ts';
import {
  buildProfileData,
  computeProfileFingerprint,
  formatAssistSummary,
  formatProfileSummary,
  parseJsonlEvents,
  runAssistCommand,
  runBindCommand,
  runReportCommand,
  selectBoundActorIds
} from '../../cli/src/pl/assist.ts';
import { runPlSnippet } from '../../cli/src/pl/snippets.ts';

// --- Mock Foundry VTT environment ---
const actors = ['A', 'B', 'C'].map((id) => ({
  id,
  name: id,
  isOwner: true,
  items: [] as Array<Record<string, unknown>>,
  effects: [] as Array<Record<string, unknown>>,
  system: {
    attributes: { hp: { value: 10, max: 20, temp: 0 } },
    spells: {} as Record<string, unknown>
  }
}));
const docs = actors.map((actor) => ({
  actorId: actor.id,
  actor,
  id: `t${actor.id}`,
  hidden: false,
  x: 0,
  y: 0
}));
const battle = {
  id: 'fight',
  round: 3,
  started: true,
  active: true,
  turn: 0,
  scene: { id: 'scene' },
  turns: [
    { id: 0, tokenId: 'tC', defeated: false },
    { id: 1, tokenId: 'tA', defeated: false },
    { id: 2, tokenId: 'tB', defeated: false }
  ],
  get combatant() {
    return this.turns[this.turn];
  }
};

const hooks = new Map<string, (...args: unknown[]) => unknown>();
const notices: string[] = [];

function createMockEl() {
  return {
    style: {} as Record<string, string>,
    isConnected: true,
    open: false,
    textContent: '',
    lastChild: null as null | { textContent: string },
    append(...els: Array<{ textContent: string }>) {
      this.lastChild = els.at(-1) ?? null;
    },
    remove() {
      this.isConnected = false;
    }
  };
}

Object.assign(globalThis, {
  canvas: { ready: true, scene: { id: 'scene', tokens: { contents: docs } } },
  game: {
    world: { id: 'example' },
    user: { id: 'p', isGM: false },
    ready: true,
    actors,
    combat: battle
  },
  location: { origin: 'https://example.invalid' },
  document: { createElement: createMockEl, body: createMockEl() },
  Hooks: {
    on(name: string, fn: (...args: unknown[]) => unknown) {
      hooks.set(name, fn);
      return name;
    },
    off(name: string) {
      hooks.delete(name);
    }
  },
  ui: {
    notifications: {
      info(msg: string) {
        notices.push(msg);
      }
    }
  }
});

const AsyncFn = Object.getPrototypeOf(async () => {}).constructor as new (
  argName: string,
  body: string
) => (arg: Record<string, unknown>) => Promise<unknown>;

const mockSession = {
  async evaluateAuditedAsync<T>(body: string, arg: Record<string, unknown>): Promise<T> {
    return (await new AsyncFn('arg', body)(arg)) as T;
  }
} as unknown as CdpSession;

const callSnippet = <T = Record<string, unknown>>(arg: Record<string, unknown>) =>
  runPlSnippet<T>(mockSession, 'assist', arg);

// 1. Binding selection & error checks
assert.throws(() => selectBoundActorIds(actors, ['A', 'A']), /重复/);
assert.throws(() => selectBoundActorIds([...actors, actors[0]], ['A']), /重复/);
assert.throws(() => selectBoundActorIds(actors, ['MISSING']), /不存在/);
assert.deepEqual(selectBoundActorIds(actors, ['A', 'B']), ['A', 'B']);

// 2. Identity & non-GM guards
const { identity } = await callSnippet<{ identity: string }>({ op: 'identity' });
const baseArg = { identity, ids: ['A', 'B'], panel: true, owner: 'test-owner' };
await assert.rejects(() => callSnippet({ ...baseArg, identity: 'other' }), /PL_IDENTITY_CHANGED/);
(globalThis as { game: { user: { isGM: boolean } } }).game.user.isGM = true;
await assert.rejects(() => callSnippet(baseArg), /PL_REQUIRES_NON_GM/);
(globalThis as { game: { user: { isGM: boolean } } }).game.user.isGM = false;

// 3. Browser snippet lifecycle, ack, consecutive turns, defeated skip, Midi-QOL filtering, overflow, cleanup
let state = await callSnippet<{
  epoch: string;
  events: Array<{ seq: number; type: string }>;
  dropped: number;
  view: string;
  ended: boolean;
}>(baseArg);

try {
  assert.deepEqual(notices, ['下一位 A']);
  await assert.rejects(() => callSnippet({ ...baseArg, owner: 'other-owner' }), /PL_ALREADY_RUNNING/);
  assert.equal((await callSnippet<typeof state>(baseArg)).events.length, state.events.length);
  assert.equal(
    (await callSnippet<typeof state>({ ...baseArg, epoch: state.epoch, ack: state.events.at(-1)!.seq })).events.length,
    0
  );

  // Move to A's turn, B low HP, A pact empty with Magical Cunning, slot label formatted cleanly
  battle.turn = 1;
  hooks.get('updateCombat')?.(battle);
  actors[1].system.attributes.hp.value = 3;
  actors[0].system.spells = {
    pact: { value: 0, max: 2 },
    spell1: { value: 2, max: 4 },
    customSlot: { value: 1, max: 1 }
  };
  actors[0].items = [
    { name: 'Magical Cunning', type: 'feat', system: { uses: { max: 1, spent: 0 } } },
    { name: 'Rage', type: 'feat', system: { uses: { max: 3, spent: 1 } } },
    { name: 'Healing Potion', type: 'consumable', system: { uses: { max: 2, spent: 0 } } }
  ];
  state = await callSnippet<typeof state>(baseArg);
  assert.match(state.view, /先保护下一位/);
  assert.match(state.view, /秘法回流/);
  assert.match(state.view, /Rage 2\/3/);
  assert.doesNotMatch(state.view, /Healing Potion/);
  assert.match(state.view, /1环 2\/4/);
  assert.match(state.view, /customSlot 1\/1/);

  // Midi-QOL RollComplete: accept userId AND user.id, reject other user / blind roll
  const wfBase = { tokenId: 'tA', actor: actors[0], attackRoll: { total: 16 }, damageRoll: { total: 11 } };
  hooks.get('midi-qol.RollComplete')?.({ ...wfBase, userId: 'p' });
  hooks.get('midi-qol.RollComplete')?.({ ...wfBase, user: { id: 'p' }, damageRoll: { total: 7 } });
  hooks.get('midi-qol.RollComplete')?.({ ...wfBase, userId: 'other' });
  hooks.get('midi-qol.RollComplete')?.({ ...wfBase, userId: 'p', rollOptions: { blind: true } });

  battle.turn = 2;
  hooks.get('updateCombat')?.(battle);
  state = await callSnippet<typeof state>(baseArg);
  assert.deepEqual(notices, ['下一位 A', '轮到 A', '下一位 B', '轮到 B']);
  assert.equal(state.events.filter((e) => e.type === 'workflow').length, 2);
  assert.match(formatAssistSummary(state.events), /伤害骰合计 11/);
  assert.match(formatAssistSummary(state.events), /伤害骰合计 7/);

  // Verify defeated enemy between A and B is skipped for on_deck!
  battle.turns = [
    { id: 0, tokenId: 'tA', defeated: false },
    { id: 1, tokenId: 'tC', defeated: true },
    { id: 2, tokenId: 'tB', defeated: false }
  ];
  battle.turn = 0;
  hooks.get('updateCombat')?.(battle);
  state = await callSnippet<typeof state>(baseArg);
  assert.match(state.view, /下一位 · B/);
  assert.match(state.view, /先保护下一位/);

  // Visibility, token rebinding, duplicate token, ownership loss
  docs[1].hidden = true;
  assert.doesNotMatch((await callSnippet<typeof state>(baseArg)).view, /低血量/);
  docs[1].hidden = false;
  docs[1].id = 'tB-new';
  battle.turns[2].tokenId = 'tB-new';
  assert.match((await callSnippet<typeof state>(baseArg)).view, /低血量/);
  docs.push(docs[1]);
  assert.match((await callSnippet<typeof state>(baseArg)).view, /多个棋子/);
  docs.pop();
  actors[0].isOwner = false;
  assert.doesNotMatch((await callSnippet<typeof state>(baseArg)).view, /秘法回流/);
  actors[0].isOwner = true;

  // Buffer overflow cap (512)
  for (let i = 0; i < 520; i += 1) {
    docs[0].x = i;
    hooks.get('updateCombat')?.(battle);
  }
  state = await callSnippet<typeof state>(baseArg);
  assert.equal(state.events.length, 512);
  assert.ok(state.dropped > 0);

  // Ignore unrelated deleteCombat
  hooks.get('deleteCombat')?.({ id: 'other' });
  assert.equal((await callSnippet<typeof state>(baseArg)).ended, false);

  // Regression: final HP change right before deleteCombat (within 60ms debounce) must be flushed before end!
  actors[1].system.attributes.hp.value = 10;
  state = await callSnippet<typeof state>(baseArg);
  const ackBeforeEnd = state.events.at(-1)!.seq;
  actors[1].system.attributes.hp.value = 1;
  hooks.get('updateActor')?.(actors[1]);
  // Immediately end battle before 60ms debounce timer fires
  hooks.get('deleteCombat')?.(battle);
  const finalState = await callSnippet<typeof state>({ ...baseArg, epoch: state.epoch, ack: ackBeforeEnd });
  assert.equal(finalState.ended, true);
  assert.match(formatAssistSummary(finalState.events), /B\s+HP 1 → 1/);
  assert.ok(
    finalState.events.findIndex((e) => e.type === 'state') < finalState.events.findIndex((e) => e.type === 'end'),
    'final state snapshot must be emitted before end event'
  );

  // Cleanup & epoch rotation (also verify non-HTTPS fallback when crypto.randomUUID is unavailable)
  await callSnippet({ ...baseArg, op: 'stop' });
  assert.equal(hooks.size, 0);
  const origCrypto = globalThis.crypto;
  const origCryptoDesc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: { getRandomValues: (arr: Uint8Array) => origCrypto.getRandomValues(arr) }
    });
    const restarted = await callSnippet<typeof state>(baseArg);
    assert.ok(typeof restarted.epoch === 'string' && restarted.epoch.length >= 16);
    assert.notEqual(restarted.epoch, state.epoch);
  } finally {
    if (origCryptoDesc) Object.defineProperty(globalThis, 'crypto', origCryptoDesc);
  }
  console.log('PASS browser assist snippet (scope, GM guard, ack, defeated skip, midi, visibility, overflow, cleanup, epoch)');
} finally {
  await callSnippet({ ...baseArg, op: 'stop' });
}

// 4. Corrupted JSONL tolerance
const parsedCorrupt = parseJsonlEvents('{"type":"start","round":1,"index":0}\n{truncated\n{"type":"end"}\n');
assert.equal(parsedCorrupt.length, 3);
assert.match(formatAssistSummary(parsedCorrupt), /缺口 corrupt_line × 1/);
assert.match(formatAssistSummary(parsedCorrupt), /已观察到结束/);
console.log('PASS corrupt JSONL recovery');

// 5. CLI end-to-end with temp workspace, strict bind validation, disconnect retry, report rebuild, mode guard
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fvtt-pl-assist-'));
const configPath = path.join(tmpDir, 'config.json');
const origEval = CdpSession.prototype.evaluateAuditedAsync;
let pollCount = 0;

CdpSession.prototype.evaluateAuditedAsync = async function (body: string, arg: Record<string, unknown>) {
  if (!arg.op) {
    pollCount += 1;
    if (pollCount === 1) throw new Error('test disconnect');
    if (pollCount === 3) hooks.get('deleteCombat')?.(battle);
  }
  return await mockSession.evaluateAuditedAsync(body, arg);
};

try {
  const settings = {
    stateDir: tmpDir,
    mode: 'pl',
    targetUrl: 'https://example.invalid/game',
    cdpPort: 9333
  };
  fs.writeFileSync(configPath, JSON.stringify(settings));
  const cfgArgs = ['--config', configPath];

  // Strict bind positional validation
  await assert.rejects(() => runBindCommand([...cfgArgs, 'bogus']), /未知 bind 子操作/);
  await assert.rejects(() => runBindCommand([...cfgArgs, 'list', '--strategy', 'x']), /仅用于 bind playbook/);

  // Seed rich dnd5e 5.x items on actor A to verify official 2024 profile separation (attack, action, bonus, reaction, special, preparedSpells)
  actors[0].items = [
    { name: 'Warlock', type: 'class', system: { levels: 5, subclass: { name: 'Fiend' } } },
    { name: 'Short Sword', type: 'weapon', system: { activation: { type: 'action' } } },
    {
      name: 'Hex',
      type: 'spell',
      system: {
        level: 1,
        preparation: { mode: 'pact', prepared: true },
        properties: new Set(['concentration']),
        activities: { a1: { activation: { type: 'bonus' } } }
      }
    },
    {
      name: 'Shield',
      type: 'spell',
      system: {
        level: 1,
        preparation: { mode: 'prepared', prepared: true },
        activities: { a1: { activation: { type: 'reaction' } } }
      }
    },
    {
      name: 'Magical Cunning',
      type: 'feat',
      system: {
        uses: { max: 1, spent: 0, recovery: [{ period: 'lr' }] },
        activation: { type: 'action' }
      }
    },
    {
      name: 'Dark Ones Own Luck',
      type: 'feat',
      system: {
        uses: { max: 1, spent: 0, recovery: [{ period: 'lr' }] },
        activation: { type: 'special' }
      }
    },
    {
      name: 'Unprepared Spell',
      type: 'spell',
      system: {
        level: 2,
        preparation: { mode: 'prepared', prepared: false },
        activation: { type: 'action' }
      }
    },
    {
      name: 'Unprepared Dnd5e5x Spell',
      type: 'spell',
      system: {
        level: 1,
        method: 'spell',
        prepared: 0,
        activation: { type: 'action' }
      }
    },
    {
      name: 'Prepared Dnd5e5x Spell',
      type: 'spell',
      system: {
        level: 1,
        method: 'spell',
        prepared: 1,
        activation: { type: 'action' }
      }
    },
    {
      name: 'No Slot High Spell',
      type: 'spell',
      system: {
        level: 4,
        preparation: { mode: 'always', prepared: true },
        activation: { type: 'action' }
      }
    },
    {
      name: 'Innate Boon Spell',
      type: 'spell',
      system: {
        level: 3,
        preparation: { mode: 'innate', prepared: true },
        activation: { type: 'action' }
      }
    }
  ];

  await runBindCommand([...cfgArgs, '--actor', 'A', '--companion', 'B']);
  const assistDir = path.join(tmpDir, 'pl', 'assist');
  const profileFile = fs.readdirSync(assistDir).find((name) => name.endsWith('.profile.json'));
  assert.ok(profileFile, 'expected .profile.json generated on bind');
  const savedProfile = JSON.parse(fs.readFileSync(path.join(assistDir, profileFile), 'utf8'));
  assert.equal(savedProfile.actors[0].level, 5);
  assert.deepEqual(savedProfile.actors[0].actions.attack, ['Short Sword']);
  assert.deepEqual(savedProfile.actors[0].actions.action, ['Magical Cunning']);
  assert.deepEqual(savedProfile.actors[0].actions.bonus, []);
  assert.deepEqual(savedProfile.actors[0].actions.reaction, []);
  assert.deepEqual(savedProfile.actors[0].actions.special, ['Dark Ones Own Luck']);
  assert.deepEqual(
    savedProfile.actors[0].preparedSpells,
    [
      { name: 'Hex', level: 1, activation: ['bonus'], concentration: true },
      { name: 'Prepared Dnd5e5x Spell', level: 1, activation: ['action'], concentration: false },
      { name: 'Shield', level: 1, activation: ['reaction'], concentration: false },
      { name: 'Innate Boon Spell', level: 3, activation: ['action'], concentration: false }
    ]
  );
  assert.deepEqual(savedProfile.actors[0].concentration, ['Hex']);
  assert.equal(savedProfile.actors[0].resources[0].recovery[0], 'lr');
  assert.equal(savedProfile.actors[0].preparedSpells.some((s: { name: string }) => s.name === 'Unprepared Spell'), false);
  assert.equal(savedProfile.actors[0].preparedSpells.some((s: { name: string }) => s.name === 'Unprepared Dnd5e5x Spell'), false);
  assert.equal(savedProfile.actors[0].preparedSpells.some((s: { name: string }) => s.name === 'No Slot High Spell'), false);
  const summaryText = formatProfileSummary(savedProfile);
  assert.match(summaryText, /攻击\(1\): Short Sword/);
  assert.match(summaryText, /动作\(1\): Magical Cunning/);
  assert.match(summaryText, /特殊\/免费\(1\): Dark Ones Own Luck/);
  assert.match(summaryText, /魔法\/法术\(4\):/);
  assert.match(summaryText, /Hex\[附\]\[专\]/);
  assert.match(summaryText, /Shield\[反\]/);

  // Add playbook notes and verify refresh preserves them
  await runBindCommand([
    ...cfgArgs,
    'playbook',
    '--strategy',
    '先上脆弱诅咒再魔能爆',
    '--resource-priority',
    '契约位留给高价值专注',
    '--reactions',
    '优先留护盾术保命'
  ]);
  await runBindCommand([...cfgArgs, 'refresh']);
  const refreshedProfile = JSON.parse(fs.readFileSync(path.join(assistDir, profileFile), 'utf8'));
  assert.equal(refreshedProfile.playbook.strategy, '先上脆弱诅咒再魔能爆');
  assert.match(formatProfileSummary(refreshedProfile), /先上脆弱诅咒再魔能爆/);

  // Fingerprint changes when actor kit changes
  const altered = structuredClone(refreshedProfile.actors);
  altered[0].level = 6;
  assert.notEqual(computeProfileFingerprint(altered), refreshedProfile.fingerprint);
  assert.equal(buildProfileData(altered).fingerprint, computeProfileFingerprint(altered));

  await runBindCommand([...cfgArgs, 'list']);
  await runAssistCommand([...cfgArgs, '--timeout', '9', '--no-panel', '--no-popup', '--interval-ms', '300']);

  const jsonlName = fs.readdirSync(assistDir).find((name) => name.endsWith('.jsonl'));
  assert.ok(jsonlName, 'expected jsonl event log');
  const jsonlPath = path.join(assistDir, jsonlName);
  const reportText = fs.readFileSync(jsonlPath.replace(/\.jsonl$/, '.txt'), 'utf8');
  assert.match(reportText, /已观察到结束/);
  assert.match(reportText, /缺口 connection/);
  assert.equal(hooks.size, 0);

  await runReportCommand([...cfgArgs, '--file', jsonlPath]);
  await runBindCommand([...cfgArgs, 'clear']);

  // Mode guard
  fs.writeFileSync(configPath, JSON.stringify({ ...settings, mode: 'gm' }));
  await assert.rejects(() => runBindCommand(cfgArgs), /PL/);
  console.log('PASS CLI bind/assist/report (strict args, disconnect retry, ledger, rebuild, mode guard)');
} finally {
  CdpSession.prototype.evaluateAuditedAsync = origEval;
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
