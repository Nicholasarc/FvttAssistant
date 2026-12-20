#!/usr/bin/env node
// 原生战斗引擎（NativeFoundryEngine）全链路离线回归测试（零 arcanedesk-cli，真实 HTTP+WS Fake CDP + Foundry 13 / dnd5e 5.3.3 / Midi-QOL 13 模拟）。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, '..', '..');
const FVTT_BIN = path.join(REPO_ROOT, 'cli', 'bin', 'fvtt.ts');
const FVTT_DM_BIN = path.join(REPO_ROOT, 'cli', 'bin', 'fvtt-dm.ts');
const FVTT_PL_BIN = path.join(REPO_ROOT, 'cli', 'bin', 'fvtt-pl.ts');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeWsFrame(opcode: number, payloadBuf: Buffer): Buffer {
  const len = payloadBuf.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | opcode;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function makeCollection<T extends { id?: string; _id?: string }>(arr: T[]) {
  const c = arr.slice() as T[] & {
    get: (id: string) => T | undefined;
    find: (fn: (x: T) => boolean) => T | undefined;
    contents: T[];
    values: () => IterableIterator<T>;
    size: number;
    toObject?: () => Record<string, T>;
  };
  c.get = (id: string) => arr.find((x) => x.id === id || x._id === id);
  c.find = (fn: (x: T) => boolean) => arr.find(fn);
  c.contents = arr;
  c.values = () => arr.values();
  Object.defineProperty(c, 'size', { get: () => arr.length });
  return c;
}

function setPath(target: Record<string, any>, dotPath: string, value: unknown): void {
  const parts = dotPath.split('.');
  let cur: Record<string, any> = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    if (cur[k] == null || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]!] = value;
}

function getPath(target: Record<string, any>, dotPath: string): unknown {
  let cur: any = target;
  for (const k of dotPath.split('.')) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

interface MockState {
  ready: boolean;
  user: { id: string; name: string; isGM: boolean };
  world: { id: string; title: string };
  system: { id: string; version: string };
  scene: { id: string; name: string; gridSize: number; gridDistance: number; rect: { x: number; y: number; width: number; height: number } };
  combat: {
    id: string;
    sceneId: string;
    active: boolean;
    started: boolean;
    round: number;
    turn: number;
    combatants: Array<{ id: string; tokenId: string; actorId: string; name: string; defeated: boolean; initiative: number }>;
    flags: Record<string, any>;
  } | null;
  tokens: Array<{
    id: string;
    actorId: string;
    name: string;
    x: number;
    y: number;
    width: number;
    height: number;
    hidden?: boolean;
    actorLink: boolean;
    disposition: number;
    displayBars?: number;
  }>;
  actors: Record<string, any>;
  messages: any[];
  dialogs: Array<{ id: string; title: string }>;
  // Test behavior controls
  nextActionMode: 'normal' | 'suspend-dialog' | 'abort-clean' | 'error-clean' | 'error-second-op';
  useCalls: Array<Record<string, any>>;
  targetCalls: string[][];
  nextTurnCalls: number;
}

function buildInitialState(mode: 'gm' | 'pl' = 'gm'): MockState {
  const isGM = mode === 'gm';
  return {
    ready: true,
    user: isGM
      ? { id: 'u-gm', name: 'DungeonMaster', isGM: true }
      : { id: 'u-pl', name: 'PlayerElla', isGM: false },
    world: { id: 'w-native', title: 'Native Combat Test World' },
    system: { id: 'dnd5e', version: '5.3.3' },
    scene: { id: 'sc-1', name: 'Arena', gridSize: 100, gridDistance: 5, rect: { x: 0, y: 0, width: 2000, height: 2000 } },
    combat: {
      id: 'cmb-native',
      sceneId: 'sc-1',
      active: true,
      started: true,
      round: 2,
      turn: isGM ? 0 : 1,
      combatants: [
        { id: 'cb-0', tokenId: 'tok-gob1', actorId: 'act-gob1', name: 'Goblin 1', defeated: false, initiative: 18 },
        { id: 'cb-1', tokenId: 'tok-pc', actorId: 'act-pc', name: 'Ella', defeated: false, initiative: 15 },
        { id: 'cb-2', tokenId: 'tok-gob2', actorId: 'act-gob2', name: 'Goblin 2', defeated: false, initiative: 12 },
        { id: 'cb-3', tokenId: 'tok-hidden', actorId: 'act-hidden', name: 'Hidden Assassin', defeated: false, initiative: 9 }
      ],
      flags: {}
    },
    tokens: [
      { id: 'tok-gob1', actorId: 'act-gob1', name: 'Goblin 1', x: 200, y: 200, width: 1, height: 1, hidden: false, actorLink: false, disposition: -1, displayBars: 50 },
      { id: 'tok-pc', actorId: 'act-pc', name: 'Ella', x: 300, y: 200, width: 1, height: 1, hidden: false, actorLink: true, disposition: 1, displayBars: 50 },
      { id: 'tok-gob2', actorId: 'act-gob2', name: 'Goblin 2', x: 500, y: 200, width: 1, height: 1, hidden: false, actorLink: false, disposition: -1, displayBars: 0 },
      { id: 'tok-hidden', actorId: 'act-hidden', name: 'Hidden Assassin', x: 600, y: 200, width: 1, height: 1, hidden: true, actorLink: false, disposition: -1, displayBars: 0 }
    ],
    actors: {
      'act-gob1': {
        id: 'act-gob1',
        name: 'Goblin 1',
        type: 'npc',
        isOwner: isGM,
        permission: isGM ? 3 : 0,
        hp: { value: 14, max: 14, temp: 0 },
        ac: { value: 15 },
        movement: { walk: 30 },
        statuses: [],
        effects: [],
        spells: { spell1: { value: 2, max: 2 }, spell4: { value: 1, max: 1 } },
        flags: {},
        items: [
          {
            id: 'it-scim',
            name: 'Scimitar',
            type: 'weapon',
            system: {
              damage: { base: { number: 1, denomination: 6, bonus: '2', types: ['slashing'] } },
              range: { value: 5, units: 'ft' }
            },
            activities: [
              {
                _id: 'act-scim-atk',
                name: 'Attack',
                type: 'attack',
                activation: { type: 'action', value: 1 },
                attack: { type: { value: 'melee', classification: 'weapon' } },
                damage: { includeBase: true, parts: [] }
              }
            ]
          },
          {
            id: 'it-bolt',
            name: 'Guiding Bolt',
            type: 'spell',
            system: {
              level: 1,
              prepared: 1,
              range: { value: 120, units: 'ft' }
            },
            activities: [
              {
                _id: 'act-bolt-atk',
                name: 'Cast',
                type: 'attack',
                activation: { type: 'action', value: 1 },
                attack: { type: { value: 'ranged', classification: 'spell' } },
                damage: { parts: [{ number: 4, denomination: 6, bonus: '', types: ['radiant'] }] }
              }
            ]
          },
          {
            id: 'it-unprep',
            name: 'Unprepared Sleep',
            type: 'spell',
            system: { level: 1, prepared: 0, method: 'spell' },
            activities: [{ _id: 'act-sleep', name: 'Cast', type: 'utility', activation: { type: 'action' } }]
          },
          {
            id: 'it-auto',
            name: 'Internal Trigger',
            type: 'feat',
            system: {},
            activities: [
              {
                _id: 'act-auto-only',
                name: 'Auto',
                type: 'utility',
                midiProperties: { automationOnly: true }
              }
            ]
          }
        ]
      },
      'act-pc': {
        id: 'act-pc',
        name: 'Ella',
        type: 'character',
        isOwner: true,
        permission: 3,
        hp: { value: 28, max: 32, temp: 4 },
        ac: { value: 17 },
        movement: { walk: 30 },
        statuses: [],
        effects: [{ id: 'ef-conc', name: 'Bless', statuses: ['concentrating'] }],
        spells: {
          spell1: { value: 2, max: 4 },
          spell2: { value: 1, max: 2 },
          spell3: { value: 0, max: 2 } // 故意把 3 环清空，测 [无可用环位]
        },
        resources: { primary: { label: '气', value: 2, max: 4 } },
        flags: {},
        items: [
          {
            id: 'it-longsword',
            name: 'Longsword',
            type: 'weapon',
            system: {
              damage: { base: { number: 1, denomination: 8, bonus: '3', types: ['slashing'] } },
              range: { value: 5, units: 'ft' }
            },
            activities: [
              {
                _id: 'act-ls-atk',
                name: 'Slash',
                type: 'attack',
                activation: { type: 'action', value: 1 },
                attack: { type: { value: 'melee', classification: 'weapon' } },
                damage: { includeBase: true, parts: [] }
              }
            ]
          },
          {
            id: 'it-cure',
            name: 'Cure Wounds',
            type: 'spell',
            system: { level: 1, prepared: 1, range: { units: 'touch' } },
            activities: [
              {
                _id: 'act-cure-heal',
                name: 'Heal',
                type: 'heal',
                activation: { type: 'action', value: 1 },
                target: { affects: { type: 'creature', count: '1' } },
                healing: { number: 2, denomination: 8, bonus: '3', types: ['healing'] }
              }
            ]
          },
          {
            id: 'it-fb',
            name: 'Fireball',
            type: 'spell',
            system: { level: 3, prepared: 1, range: { value: 150, units: 'ft' } },
            activities: [
              {
                _id: 'act-fb-save',
                name: 'Cast',
                type: 'save',
                activation: { type: 'action', value: 1 },
                save: { ability: ['dex'], dc: { value: 15 } },
                damage: { parts: [{ number: 8, denomination: 6, bonus: '', types: ['fire'] }] },
                target: { template: { type: 'sphere', size: 20, count: 1 } }
              }
            ]
          },
          {
            id: 'it-cs',
            name: 'Counterspell',
            type: 'spell',
            system: { level: 3, prepared: 1, range: { value: 60, units: 'ft' } },
            activities: [
              {
                _id: 'act-cs-save',
                name: 'Counter',
                type: 'save',
                activation: { type: 'reaction', value: 1 },
                save: { ability: ['con'], dc: { value: 15 } }
              }
            ]
          },
          {
            id: 'it-summon',
            name: 'Summon Beast',
            type: 'spell',
            system: { level: 2, prepared: 1, range: { value: 90, units: 'ft' } },
            activities: [
              {
                _id: 'act-sum',
                name: 'Summon',
                type: 'summon',
                activation: { type: 'action', value: 1 }
              }
            ]
          }
        ]
      },
      'act-gob2': {
        id: 'act-gob2',
        name: 'Goblin 2',
        type: 'npc',
        isOwner: isGM,
        permission: isGM ? 3 : 0,
        hp: { value: 10, max: 10, temp: 0 },
        ac: { value: 14 },
        movement: { walk: 30 },
        statuses: [],
        effects: [],
        spells: {},
        flags: {},
        items: [
          {
            id: 'it-bow',
            name: 'Shortbow',
            type: 'weapon',
            system: { range: { value: 80, units: 'ft' } },
            activities: [
              {
                _id: 'act-bow-atk',
                name: 'Shoot',
                type: 'attack',
                activation: { type: 'action', value: 1 },
                attack: { type: { value: 'ranged', classification: 'weapon' } },
                damage: { parts: [{ number: 1, denomination: 6, bonus: '2', types: ['piercing'] }] }
              }
            ]
          }
        ]
      },
      'act-hidden': {
        id: 'act-hidden',
        name: 'Hidden Assassin',
        type: 'npc',
        isOwner: isGM,
        permission: isGM ? 3 : 0,
        hp: { value: 78, max: 78, temp: 0 },
        ac: { value: 16 },
        movement: { walk: 30 },
        statuses: [],
        effects: [],
        spells: {},
        flags: {},
        items: [
          {
            id: 'it-dagger',
            name: 'Venom Dagger',
            type: 'weapon',
            system: {},
            activities: [{ _id: 'act-dag-atk', name: 'Stab', type: 'attack', activation: { type: 'action' } }]
          }
        ]
      }
    },
    messages: [],
    dialogs: [],
    nextActionMode: 'normal',
    useCalls: [],
    targetCalls: [],
    nextTurnCalls: 0
  };
}

class NativeFakeCdpServer {
  state: MockState;
  server: http.Server | null = null;
  port = 0;
  workflows = new Map<string, any>();
  stats = { wsConnections: 0, evaluateCalls: 0, bringToFrontCalls: 0 };

  constructor(initial: MockState) {
    this.state = initial;
  }

  reset(initial: MockState): void {
    this.state = initial;
    this.workflows.clear();
    this.stats = { wsConnections: 0, evaluateCalls: 0, bringToFrontCalls: 0 };
  }

  private buildContext() {
    const self = this;
    const st = this.state;

    const makeItem = (rawItem: any, ownerActor: any, ownerTokenId: string | null) => {
      const actsRaw = rawItem.activities || [];
      const acts = actsRaw.map((a: any) => {
        const actObj: any = {
          ...a,
          id: a._id || a.id,
          _id: a._id || a.id,
          async use(usage: any, dialog: any, message: any) {
            const callIdx = st.useCalls.length;
            st.useCalls.push({
              actorId: ownerActor.id,
              tokenId: ownerTokenId,
              itemId: rawItem.id,
              activityId: actObj.id,
              usage,
              dialog,
              message,
              targets: currentTargets.slice()
            });

            if (st.nextActionMode === 'error-clean') {
              throw new Error('SIMULATED_CLEAN_ERROR');
            }
            if (st.nextActionMode === 'error-second-op' && callIdx >= 1) {
              throw new Error('SECOND_OP_FAILED');
            }

            const cardId = 'msg-' + crypto.randomBytes(4).toString('hex');
            const wfId = 'ChatMessage.' + cardId;

            if (st.nextActionMode === 'abort-clean') {
              const wf = {
                id: wfId,
                WorkflowState_Completed: 2,
                WorkflowState_Abort: 3,
                currentAction: 3,
                suspended: false,
                damageRolls: [],
                nameForState: (c: number) => (c === 2 ? 'Completed' : c === 3 ? 'Abort' : 'Running')
              };
              self.workflows.set(wfId, wf);
              return wf;
            }

            if (st.nextActionMode === 'suspend-dialog') {
              st.messages.push({
                id: cardId,
                timestamp: Date.now(),
                speaker: { token: ownerTokenId, alias: ownerActor.name },
                flags: { 'midi-qol': { messageType: 'item' } },
                rolls: []
              });
              st.dialogs.push({ id: 'dlg-react-' + callIdx, title: 'Reaction: Shield' });
              const wf = {
                id: wfId,
                WorkflowState_Completed: 2,
                WorkflowState_Abort: 3,
                currentAction: 1,
                suspended: true,
                damageRolls: [],
                nameForState: (c: number) => (c === 1 ? 'AwaitReaction' : c === 2 ? 'Completed' : 'Abort')
              };
              self.workflows.set(wfId, wf);
              return wf;
            }

            // Normal execution: apply spell slot deduction, damage/heal, status, chat message, completed workflow
            if (usage?.spell?.slot && ownerActor.spells?.[usage.spell.slot]) {
              ownerActor.spells[usage.spell.slot].value = Math.max(0, ownerActor.spells[usage.spell.slot].value - 1);
            } else if (rawItem.type === 'spell' && Number(rawItem.system?.level ?? 0) > 0) {
              const sk = `spell${rawItem.system.level}`;
              if (ownerActor.spells?.[sk] && ownerActor.spells[sk].value > 0) {
                ownerActor.spells[sk].value -= 1;
              }
            }

            const isHeal = actObj.type === 'heal';
            const dmgAmt = isHeal ? -9 : 8;
            for (const tid of currentTargets) {
              const tk = st.tokens.find((t) => t.id === tid);
              const targetActor = tk ? st.actors[tk.actorId] : null;
              if (!targetActor) continue;
              if (isHeal) {
                targetActor.hp.value = Math.min(targetActor.hp.max, targetActor.hp.value + 9);
              } else {
                let rem = dmgAmt;
                if (targetActor.hp.temp > 0) {
                  const absorb = Math.min(targetActor.hp.temp, rem);
                  targetActor.hp.temp -= absorb;
                  rem -= absorb;
                }
                targetActor.hp.value = Math.max(0, targetActor.hp.value - rem);
                if (rawItem.id === 'it-scim' && !targetActor.statuses.includes('bleeding')) {
                  targetActor.statuses.push('bleeding');
                }
              }
            }

            const dmgRoll = isHeal ? { formula: '2d8+3', total: 9 } : { formula: '1d8+3', total: dmgAmt };
            st.messages.push({
              id: cardId,
              timestamp: Date.now() + 2,
              speaker: { token: ownerTokenId, alias: ownerActor.name },
              flags: {
                'midi-qol': {
                  messageType: actObj.type === 'attack' ? 'attack' : 'item',
                  d20AttackRoll: 16,
                  attackRoll: { total: 21 },
                  isHit: true,
                  isCritical: false
                }
              },
              rolls: actObj.type === 'attack' ? [{ formula: '1d20+5', total: 21 }, dmgRoll] : [dmgRoll]
            });

            const wf = {
              id: wfId,
              WorkflowState_Completed: 2,
              WorkflowState_Abort: 3,
              currentAction: 2,
              suspended: false,
              damageRolls: [dmgRoll],
              nameForState: (c: number) => (c === 2 ? 'Completed' : c === 3 ? 'Abort' : 'Running')
            };
            self.workflows.set(wfId, wf);
            return wf;
          }
        };
        return actObj;
      });
      const actsCol = makeCollection(acts);
      actsCol.toObject = () => Object.fromEntries(acts.map((a: any) => [a._id, a]));
      return {
        id: rawItem.id,
        name: rawItem.name,
        type: rawItem.type,
        system: {
          ...(rawItem.system || {}),
          activities: actsCol
        }
      };
    };

    const makeActor = (raw: any, ownerTokenId: string | null = null) => {
      const items = (raw.items || []).map((it: any) => makeItem(it, raw, ownerTokenId));
      const effects = (raw.effects || []).map((e: any) => ({ ...e, statuses: new Set(e.statuses || []) }));
      return {
        id: raw.id,
        name: raw.name,
        type: raw.type,
        isOwner: st.user.isGM ? true : !!raw.isOwner,
        permission: st.user.isGM ? 3 : (raw.permission ?? 0),
        system: {
          attributes: {
            hp: raw.hp,
            ac: raw.ac,
            movement: raw.movement || { walk: 30 }
          },
          spells: raw.spells || {},
          resources: raw.resources || {}
        },
        items: makeCollection(items),
        effects: makeCollection(effects),
        get statuses() {
          return new Set(raw.statuses || []);
        },
        getFlag(scope: string, key: string) {
          return raw.flags?.[scope]?.[key];
        },
        async setFlag(scope: string, key: string, val: unknown) {
          raw.flags = raw.flags || {};
          raw.flags[scope] = raw.flags[scope] || {};
          raw.flags[scope][key] = val;
        }
      };
    };

    let currentTargets: string[] = [];

    const makeTokenDoc = (t: any) => {
      const a = makeActor(st.actors[t.actorId], t.id);
      const cb = st.combat?.combatants.find((x) => x.tokenId === t.id) ?? null;
      return {
        id: t.id,
        _id: t.id,
        name: t.name,
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        hidden: !!t.hidden,
        actorLink: t.actorLink,
        disposition: t.disposition,
        displayBars: t.displayBars ?? 0,
        actor: a,
        combatant: cb
          ? {
              id: cb.id,
              tokenId: cb.tokenId,
              initiative: cb.initiative,
              get defeated() {
                return cb.defeated;
              },
              async update(patch: Record<string, any>) {
                if ('defeated' in patch) cb.defeated = !!patch.defeated;
              }
            }
          : null
      };
    };

    const getTokenDocs = () => st.tokens.map(makeTokenDoc);

    const combatProxy = st.combat
      ? {
          get id() { return st.combat!.id; },
          get active() { return st.combat!.active; },
          get started() { return st.combat!.started; },
          get round() { return st.combat!.round; },
          get turn() { return st.combat!.turn; },
          scene: { id: st.combat.sceneId },
          get combatant() {
            const cb = st.combat!.combatants[st.combat!.turn];
            if (!cb) return null;
            const doc = getTokenDocs().find((d) => d.id === cb.tokenId) ?? null;
            return { ...cb, token: doc, actor: doc?.actor ?? null };
          },
          get combatants() {
            const docs = getTokenDocs();
            return makeCollection(
              st.combat!.combatants.map((cb) => {
                const doc = docs.find((d) => d.id === cb.tokenId) ?? null;
                return {
                  ...cb,
                  token: doc,
                  actor: doc?.actor ?? null,
                  async update(patch: Record<string, any>) {
                    if ('defeated' in patch) cb.defeated = !!patch.defeated;
                  }
                };
              })
            );
          },
          get turns() {
            return st.combat!.combatants.map((cb) => ({ ...cb }));
          },
          getFlag(scope: string, key: string) {
            return st.combat!.flags?.[scope]?.[key];
          },
          async setFlag(scope: string, key: string, val: unknown) {
            st.combat!.flags[scope] = st.combat!.flags[scope] || {};
            st.combat!.flags[scope][key] = val;
          },
          async nextTurn() {
            st.nextTurnCalls += 1;
            const n = st.combat!.combatants.length;
            if (n > 0) {
              st.combat!.turn = (st.combat!.turn + 1) % n;
              if (st.combat!.turn === 0) st.combat!.round += 1;
            }
            return this;
          },
          async updateEmbeddedDocuments(type: string, updates: Array<Record<string, any>>) {
            if (type !== 'Combatant') return [];
            for (const u of updates) {
              const cb = st.combat!.combatants.find((x) => x.id === u._id);
              if (cb && 'defeated' in u) cb.defeated = !!u.defeated;
            }
            return updates;
          }
        }
      : null;

    const sceneTokensProxy = () => makeCollection(getTokenDocs());
    const placeablesProxy = () => {
      const docs = getTokenDocs();
      const arr = docs.map((d) => ({
        id: d.id,
        name: d.name,
        x: d.x,
        y: d.y,
        w: d.width * st.scene.gridSize,
        h: d.height * st.scene.gridSize,
        center: { x: d.x + (d.width * st.scene.gridSize) / 2, y: d.y + (d.height * st.scene.gridSize) / 2 },
        document: d,
        actor: d.actor,
        setTarget(targeted: boolean, opts: { releaseOthers?: boolean } = {}) {
          if (opts.releaseOthers) currentTargets = [];
          if (targeted) {
            if (!currentTargets.includes(d.id)) currentTargets.push(d.id);
          } else {
            currentTargets = currentTargets.filter((x) => x !== d.id);
          }
          st.targetCalls.push(currentTargets.slice());
        }
      }));
      const col = makeCollection(arr) as ReturnType<typeof makeCollection> & { placeables: typeof arr };
      col.placeables = arr;
      return col;
    };

    const userTargetsProxy = {
      get ids() { return new Set(currentTargets); },
      clear() {
        currentTargets = [];
        st.targetCalls.push([]);
      },
      [Symbol.iterator]() {
        const ps = placeablesProxy();
        return currentTargets.map((id) => ps.get(id) || { id })[Symbol.iterator]();
      }
    };

    // Foundry v13: intentionally NO game.user.updateTokenTargets (verifies Token#setTarget path!)
    const userObj = {
      ...st.user,
      targets: userTargetsProxy,
      broadcastActivity() {}
    };

    const game = {
      get ready() { return st.ready; },
      version: '13.351',
      user: userObj,
      world: st.world,
      system: st.system,
      get combat() { return combatProxy; },
      get combats() { return makeCollection(combatProxy ? [combatProxy] : []); },
      get actors() { return makeCollection(Object.values(st.actors).map((a) => makeActor(a))); },
      get messages() { return makeCollection(st.messages); },
      modules: new Map([['midi-qol', { id: 'midi-qol', active: true, version: '13.0.63' }]])
    };

    const canvas = {
      grid: {
        size: st.scene.gridSize,
        distance: st.scene.gridDistance,
        measurePath(pts: Array<{ x: number; y: number }>) {
          const dx = pts[pts.length - 1]!.x - pts[0]!.x;
          const dy = pts[pts.length - 1]!.y - pts[0]!.y;
          const cells = Math.max(Math.abs(dx), Math.abs(dy)) / st.scene.gridSize;
          return { distance: Math.round(cells * st.scene.gridDistance) };
        }
      },
      dimensions: { sceneRect: st.scene.rect },
      scene: {
        id: st.scene.id,
        name: st.scene.name,
        grid: { type: 1, size: st.scene.gridSize, distance: st.scene.gridDistance },
        dimensions: { sceneRect: st.scene.rect },
        get tokens() { return sceneTokensProxy(); },
        async updateEmbeddedDocuments(type: string, updates: Array<Record<string, any>>) {
          if (type !== 'Token') return [];
          for (const u of updates) {
            const tk = st.tokens.find((t) => t.id === u._id);
            if (tk) {
              if (u.x !== undefined) tk.x = Number(u.x);
              if (u.y !== undefined) tk.y = Number(u.y);
            }
          }
          return updates;
        }
      },
      get tokens() { return placeablesProxy(); }
    };

    const foundry = {
      utils: {
        getProperty: getPath,
        setProperty: setPath,
        randomID: () => crypto.randomBytes(8).toString('hex')
      },
      applications: {
        get instances() {
          return new Map(st.dialogs.map((d) => [d.id, { id: d.id, rendered: true, title: d.title }]));
        }
      }
    };

    const MidiQOL = {
      Workflow: {
        workflows: self.workflows,
        getWorkflow(id: string) {
          return self.workflows.get(id) ?? null;
        }
      }
    };

    const ChatMessage = {
      async create(data: any) {
        const msg = { id: 'chat-' + crypto.randomBytes(4).toString('hex'), timestamp: Date.now(), ...data };
        st.messages.push(msg);
        return msg;
      }
    };

    return { game, canvas, foundry, MidiQOL, ChatMessage, setTimeout, clearTimeout, console };
  }

  async start(): Promise<number> {
    this.server = http.createServer((req, res) => {
      if (req.url === '/json/list' || req.url === '/json') {
        const body = JSON.stringify([
          {
            id: 'page-1',
            type: 'page',
            title: 'Foundry Native Test',
            url: 'http://127.0.0.1:30000/game',
            webSocketDebuggerUrl: `ws://127.0.0.1:${this.port}/devtools/page/page-1`
          }
        ]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    this.server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.destroy();
        return;
      }
      const accept = crypto.createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          '',
          ''
        ].join('\r\n')
      );
      this.stats.wsConnections += 1;

      let buf = Buffer.alloc(0);
      socket.on('data', (chunk: Buffer) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const b0 = buf[0]!;
          const b1 = buf[1]!;
          const opcode = b0 & 0x0f;
          const masked = (b1 & 0x80) !== 0;
          let len = b1 & 0x7f;
          let offset = 2;
          if (len === 126) {
            if (buf.length < 4) return;
            len = buf.readUInt16BE(2);
            offset = 4;
          } else if (len === 127) {
            if (buf.length < 10) return;
            len = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + len) return;
          const mask = masked ? buf.subarray(offset, offset + 4) : null;
          offset += maskLen;
          const data = Buffer.from(buf.subarray(offset, offset + len));
          buf = buf.subarray(offset + len);
          if (mask) {
            for (let i = 0; i < data.length; i++) data[i] = data[i]! ^ mask[i % 4]!;
          }
          if (opcode === 0x8) {
            socket.end();
            return;
          }
          if (opcode === 0x1) {
            void this.handleRpc(socket, data.toString('utf8'));
          }
        }
      });
    });

    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', () => resolve()));
    const addr = this.server.address() as { port: number };
    this.port = addr.port;
    return this.port;
  }

  private async handleRpc(socket: import('node:net').Socket, raw: string): Promise<void> {
    const req = JSON.parse(raw) as { id: number; method: string; params?: Record<string, any> };
    const send = (payload: Record<string, unknown>) => {
      if (!socket.destroyed) socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(payload), 'utf8')));
    };

    if (req.method === 'Page.bringToFront') {
      this.stats.bringToFrontCalls += 1;
      send({ id: req.id, result: {} });
      return;
    }

    if (req.method === 'Runtime.evaluate') {
      this.stats.evaluateCalls += 1;
      const expr = String(req.params?.expression ?? '');
      try {
        const ctx = vm.createContext(this.buildContext());
        const val = await vm.runInContext(expr, ctx, { timeout: 15000 });
        const serialized = val === undefined ? undefined : JSON.parse(JSON.stringify(val));
        send({ id: req.id, result: { result: { type: typeof serialized, value: serialized } } });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        send({
          id: req.id,
          result: {
            exceptionDetails: {
              text: 'Uncaught',
              exception: { description: `Error: ${msg}`, value: msg }
            }
          }
        });
      }
      return;
    }

    send({ id: req.id, result: {} });
  }

  async stop(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve) => this.server!.close(() => resolve()));
  }
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fvtt-native-combat-test-'));
const wsDir = path.join(tmpDir, 'ws');
fs.mkdirSync(wsDir, { recursive: true });
const cfgPath = path.join(wsDir, '.fvtt-assistant.json');

const server = new NativeFakeCdpServer(buildInitialState('gm'));
const cdpPort = await server.start();

function clearLocalLedgers(): void {
  fs.rmSync(path.join(wsDir, '.fvtt-assistant', 'battles'), { recursive: true, force: true });
}

function writeConfig(mode: 'gm' | 'pl', engine?: string): void {
  clearLocalLedgers();
  const doc: Record<string, unknown> = {
    mode,
    targetUrl: 'http://127.0.0.1:30000/game',
    cdpPort,
    profile: 'foundry',
    stateDir: '.fvtt-assistant/state',
    ledgerDir: '.fvtt-assistant/battles'
  };
  if (engine !== undefined) doc.engine = engine;
  fs.writeFileSync(cfgPath, JSON.stringify(doc, null, 2), 'utf8');
}

function runCli(
  entry: string,
  args: string[],
  envOverrides: Record<string, string | undefined> = {}
): Promise<{ code: number; stdout: string; stderr: string; out: string }> {
  return new Promise((resolve, reject) => {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      FVTT_ASSISTANT_CONFIG: cfgPath,
      // 故意指向不存在的外部 CLI，证明原生引擎 100% 不依赖 arcanedesk-cli！
      FVTT_CLI_EXE: '__MUST_NOT_BE_CALLED_ARCANEDESK__',
      FVTT_PL_NO_POPUP: '1'
    };
    delete env.FVTT_MODE;
    delete env.FVTT_ENGINE;
    delete env.FVTT_COMBAT_ENGINE;
    for (const [k, v] of Object.entries(envOverrides)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }

    const child = spawn(process.execPath, [entry, ...args], {
      cwd: wsDir,
      env,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error(`Timeout running ${path.basename(entry)} ${args.join(' ')}`));
    }, 20000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => { stdout += d; });
    child.stderr.on('data', (d: string) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr, out: `${stdout}${stderr}` });
    });
  });
}

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

try {
  // ==================== N1: 配置与双轨引擎切换 ====================
  await test('N1a 默认使用原生战斗引擎（fvtt check 零 arcanedesk-cli 通过）+ 非法 engine 拒绝', async () => {
    writeConfig('gm'); // 不写 engine 字段，默认 native
    const chk = await runCli(FVTT_BIN, ['check', '--config', cfgPath, '--local-only', '--json']);
    assert.equal(chk.code, 0, chk.out);
    const report = JSON.parse(chk.stdout) as { results: Array<{ area: string; status: string; detail: string }> };
    const engItem = report.results.find((x) => x.area === '战斗引擎');
    assert.ok(engItem && engItem.status === 'PASS' && /engine=native/.test(engItem.detail), JSON.stringify(engItem));

    writeConfig('gm', 'invalid-engine');
    const bad = await runCli(FVTT_DM_BIN, ['state']);
    assert.notEqual(bad.code, 0);
    assert.match(bad.out, /CONFIG_INVALID_ENGINE/);
  });

  await test('N1b v1.0.0 已彻底移除 arcanedesk 引擎（配置 engine=arcanedesk 明确拒绝）', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'arcanedesk');
    const arc = await runCli(FVTT_DM_BIN, ['actions']);
    assert.notEqual(arc.code, 0);
    assert.match(arc.out, /CONFIG_INVALID_ENGINE/);

    writeConfig('gm', 'native');
    const nat = await runCli(FVTT_DM_BIN, ['actions']);
    assert.equal(nat.code, 0, nat.out);
    assert.match(nat.stdout, /act:it-scim:act-scim-atk/);
  });

  // ==================== N2: DM 原生上下文、动作表与合约拦截 ====================
  await test('N2a DM state --list-actions 单条 CDP WS 返回完整战况、资源与 act:<item>:<act> 动作 ID', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');
    const r = await runCli(FVTT_DM_BIN, ['state', '--list-actions']);
    assert.equal(r.code, 0, r.out);
    assert.equal(server.stats.wsConnections, 1, `expected 1 WS, got ${server.stats.wsConnections}`);
    assert.match(r.stdout, /BATTLE cmb-native R2 i0 started=true turn=Goblin 1\(tok-gob1\)/);
    assert.match(r.stdout, /res=\[spell1=2,spell4=1\]/);
    assert.match(r.stdout, /ACTIONS act:it-scim:act-scim-atk,act:it-bolt:act-bolt-atk/);
    assert.doesNotMatch(r.stdout, /act-sleep/); // 未准备法术过滤
    assert.doesNotMatch(r.stdout, /act-auto-only/); // automationOnly 过滤
  });

  await test('N2b DM actions 过滤、DC/伤害摘要与 [无可用环位] 标注', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');
    const r = await runCli(FVTT_DM_BIN, ['actions', '--token', 'Ella', '--all']);
    assert.equal(r.code, 0, r.out);
    assert.match(r.stdout, /act:it-longsword:act-ls-atk Longsword\/Longsword \(Slash\) \[attack\]/);
    assert.match(r.stdout, /act:it-fb:act-fb-save Fireball\/Fireball \(Cast\) \[save\].*DC 15 DEX.*8d6 fire.*\[无可用环位\]/);
    assert.match(r.stdout, /act:it-cs:act-cs-save Counterspell\/Counterspell \(Counter\) \[save\].*\[无可用环位\]/);
  });

  await test('N2c DM action 原生 token-actions 拦截 placed-template（Fireball）与 unsupported（Summon）', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');
    const fb = await runCli(FVTT_DM_BIN, ['action', '--token', 'tok-pc', '--item', 'Fireball']);
    assert.equal(fb.code, 3, fb.out);
    assert.match(fb.stdout, /REFUSED placed-template.*fvtt-dm template/);

    const sum = await runCli(FVTT_DM_BIN, ['action', '--token', 'tok-pc', '--item', 'Summon Beast']);
    assert.equal(sum.code, 3, sum.out);
    assert.match(sum.stdout, /REFUSED unsupported contract/);
  });

  // ==================== N3: DM 原生 action 执行、优劣势、升环、弹窗挂起与账本 ====================
  await test('N3a DM action 单 WS 执行：poisoned→disadvantage + bringToFront + targets + MidiQOL 完成 + diff + 扣账', async () => {
    const st = buildInitialState('gm');
    st.actors['act-gob1'].statuses = ['poisoned'];
    server.reset(st);
    writeConfig('gm', 'native');

    const r = await runCli(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--item', 'Scimitar',
      '--targets', 'tok-pc',
      '--cost', 'reaction'
    ]);
    assert.equal(r.code, 0, r.out);
    assert.equal(server.stats.wsConnections, 1, `expected 1 WS, got ${server.stats.wsConnections}`);
    assert.equal(server.stats.bringToFrontCalls, 1);
    assert.match(r.stdout, /AUTO-ATTACK-MODE disadvantage: attacker poisoned/);
    assert.match(r.stdout, /USE Scimitar -> completed \| d20=16 total=21 hit=true crit=false \| dmg: 1d8\+3=8 \| Ella hp 28->24 temp 4->0 \+\[bleeding\]/);
    assert.match(r.stdout, /LEDGER R2 i0 \| Goblin 1 \[tok-gob1\].*rea=1\/1/);
    assert.doesNotMatch(r.stdout, /Ella \[tok-pc\]/);

    assert.equal(server.state.useCalls.length, 1);
    assert.equal(server.state.useCalls[0]!.usage.midiOptions.workflowOptions.disadvantage, true);
    assert.equal(server.state.useCalls[0]!.usage.midiOptions.workflowOptions.advantage, undefined);
    assert.deepEqual(Array.from(server.state.useCalls[0]!.targets), ['tok-pc']);
    // 完成后自动清空目标
    assert.deepEqual(Array.from(server.state.targetCalls[server.state.targetCalls.length - 1]!), []);
  });

  await test('N3a2 DM action --full-ledger 输出完整账本', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');
    const r = await runCli(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--item', 'Scimitar',
      '--targets', 'tok-pc',
      '--cost', 'action',
      '--full-ledger'
    ]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.stdout, /LEDGER cmb-native R2 i0/);
    assert.match(r.stdout, /Ella \[tok-pc\]/);
  });

  await test('N3b DM action 升环施法（--spell-level 4）传递 usage.spell.slot 并校验空环阶拒绝', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');

    const up = await runCli(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--item', 'Guiding Bolt',
      '--targets', 'tok-pc',
      '--spell-level', '4',
      '--cost', 'action'
    ]);
    assert.equal(up.code, 0, up.out);
    assert.equal(server.state.useCalls[0]!.usage.spell.slot, 'spell4');
    assert.equal(server.state.actors['act-gob1'].spells.spell4.value, 0);

    // 再次 4 环施法（已空）→ 拒绝 NO_SPELL_SLOT，零额外调用
    const empty = await runCli(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--item', 'Guiding Bolt',
      '--targets', 'tok-pc',
      '--spell-level', '4',
      '--cost', 'none'
    ]);
    assert.equal(empty.code, 1, empty.out);
    assert.match(empty.stdout, /FAIL NO_SPELL_SLOT/);
    assert.equal(server.state.useCalls.length, 1);
  });

  await test('N3c DM action 弹窗防护：前置弹窗安全拒绝 + 执行中弹窗挂起返回 INDETERMINATE(5) 不扣账', async () => {
    // 1) 前置弹窗直接拒绝，不调 activity.use
    const st1 = buildInitialState('gm');
    st1.dialogs = [{ id: 'pre-dlg', title: 'Reaction: Opportunity Attack' }];
    server.reset(st1);
    writeConfig('gm', 'native');
    const pre = await runCli(FVTT_DM_BIN, [
      'action', '--token', 'tok-gob1', '--item', 'Scimitar', '--targets', 'tok-pc', '--cost', 'action'
    ]);
    assert.equal(pre.code, 1, pre.out);
    assert.match(pre.stdout, /FAIL RESOLVE_DIALOG/);
    assert.equal(server.state.useCalls.length, 0);

    // 2) 执行中途弹出 Reaction 弹窗挂起 → exit 5 INDETERMINATE，写入 indeterminate 账本记录，不扣预算
    const st2 = buildInitialState('gm');
    st2.nextActionMode = 'suspend-dialog';
    server.reset(st2);
    clearLocalLedgers();
    const mid = await runCli(FVTT_DM_BIN, [
      'action', '--token', 'tok-gob1', '--item', 'Scimitar', '--targets', 'tok-pc', '--cost', 'action'
    ]);
    assert.equal(mid.code, 5, mid.out);
    assert.match(mid.stdout, /USE Scimitar -> indeterminate/);
    assert.match(mid.stdout, /INDETERMINATE/);
    assert.equal(server.state.combat?.flags?.world?.deputyLedger, undefined, 'DM 账本严禁写入全员可见的 Combat.flags.world.deputyLedger');
    const localLedgerPath = path.join(wsDir, '.fvtt-assistant', 'battles', 'cmb-native', 'ledger.json');
    assert.ok(fs.existsSync(localLedgerPath), 'expected local GM ledger file');
    const localLedger = JSON.parse(fs.readFileSync(localLedgerPath, 'utf8'));
    assert.equal(localLedger?.combatants?.['tok-gob1']?.state?.actionUsed ?? 0, 0);
  });

  // ==================== N4: DM 原生 run 批处理 + nextTurn + 单 WS 复用 ====================
  await test('N4a DM run 全链（move + disengage + 原生 executeDmTurn + 原生 nextTurn）复用 1 条 CDP WS', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');
    const planFile = path.join(tmpDir, 'native-plan.json');
    fs.writeFileSync(
      planFile,
      JSON.stringify({
        battleId: 'cmb-native',
        steps: [
          {
            tag: 'G1',
            tokenId: 'tok-gob1',
            round: 2,
            advance: true,
            ops: [
              { move: [200, 300] },
              { bonus: 'disengage' },
              { actionId: 'act:it-scim:act-scim-atk', targetTokenIds: ['tok-pc'], cost: 'action', costLabel: 'Scimitar' }
            ]
          }
        ]
      }),
      'utf8'
    );

    const r = await runCli(FVTT_DM_BIN, ['run', '--file', planFile]);
    assert.equal(r.code, 0, r.out);
    assert.equal(server.stats.wsConnections, 1, `expected 1 WS, got ${server.stats.wsConnections}`);
    assert.match(r.stdout, /MOVE\[G1#1\]/);
    assert.match(r.stdout, /BONUS\[G1#2\]: disengage/);
    assert.match(r.stdout, /ACT\[G1#3\]: d20=16 total=21 hit=true/);
    assert.match(r.stdout, /ADVANCE\[G1\]: round=2 index=1 current=Ella\(tok-pc\)/);
    assert.equal(server.state.nextTurnCalls, 1);
    assert.equal(server.state.combat!.turn, 1);
  });

  await test('N4b DM run 0HP NPC 自动通过原生 nextTurn 跳过', async () => {
    const st = buildInitialState('gm');
    st.actors['act-gob1'].hp.value = 0;
    server.reset(st);
    writeConfig('gm', 'native');
    const planFile = path.join(tmpDir, 'native-skip.json');
    fs.writeFileSync(
      planFile,
      JSON.stringify({
        battleId: 'cmb-native',
        steps: [{ tag: 'G1', tokenId: 'tok-gob1', ops: [{ move: [200, 300] }] }]
      }),
      'utf8'
    );
    const r = await runCli(FVTT_DM_BIN, ['run', '--file', planFile]);
    assert.equal(r.code, 0, r.out);
    assert.match(r.stdout, /SKIP\[G1\]: actor hp=0 倒地跳过 -> round=2 index=1 current=Ella\(tok-pc\)/);
    assert.equal(server.state.nextTurnCalls, 1);
  });

  await test('N4c DM next-turn 独立推回合命令：单 WS 复用 + --expect-* 防误推 + Guard 拦弹窗 + --dry-run', async () => {
    server.reset(buildInitialState('gm'));
    writeConfig('gm', 'native');

    // 1) --expect-token 不匹配 → exit 2 且不推进
    const badTok = await runCli(FVTT_DM_BIN, ['next-turn', '--expect-token', 'tok-pc']);
    assert.equal(badTok.code, 2, badTok.out);
    assert.match(badTok.out, /TURN_MISMATCH/);
    assert.equal(server.state.nextTurnCalls, 0);

    // 2) 存在弹窗时默认 Guard 拦截 RESOLVE_DIALOG
    server.state.dialogs = [{ id: 'd-nt', title: 'Reaction' }];
    const blk = await runCli(FVTT_DM_BIN, ['next-turn']);
    assert.equal(blk.code, 1, blk.out);
    assert.match(blk.out, /RESOLVE_DIALOG/);
    assert.equal(server.state.nextTurnCalls, 0);
    server.state.dialogs = [];

    // 3) --dry-run 不推进
    const dry = await runCli(FVTT_DM_BIN, ['next-turn', '--dry-run']);
    assert.equal(dry.code, 0, dry.out);
    assert.match(dry.stdout, /DRYRUN NEXT_TURN R2 i0 Goblin 1\(tok-gob1\)/);
    assert.equal(server.state.nextTurnCalls, 0);

    // 4) 正式推进，仅复用 1 条 CDP WS
    server.stats.wsConnections = 0;
    const ok = await runCli(FVTT_DM_BIN, [
      'next-turn', '--expect-token', 'tok-gob1', '--expect-round', '2', '--expect-turn', '0'
    ]);
    assert.equal(ok.code, 0, ok.out);
    assert.equal(server.stats.wsConnections, 1, `expected 1 WS, got ${server.stats.wsConnections}`);
    assert.match(ok.stdout, /NEXT_TURN R2 i0 Goblin 1\(tok-gob1\) -> R2 i1 Ella\(tok-pc\) \| next=Goblin 2\(tok-gob2\)/);
    assert.equal(server.state.nextTurnCalls, 1);
    assert.equal(server.state.combat!.turn, 1);
  });

  // ==================== N5: PL 原生源头物理隔离 + 法术位空标 + recommend ====================
  await test('N5a PL status --actions 单 WS 源头隔离敌方数据，并标注 3 环空法术位 [无可用环位] / slots=EMPTY', async () => {
    fs.rmSync(path.join(wsDir, '.fvtt-assistant'), { recursive: true, force: true });
    server.reset(buildInitialState('pl'));
    writeConfig('pl', 'native');

    const r = await runCli(FVTT_PL_BIN, ['status', '--actions']);
    assert.equal(r.code, 0, r.out);
    assert.equal(server.stats.wsConnections, 1, `expected 1 WS, got ${server.stats.wsConnections}`);
    assert.match(r.stdout, /PL TURN mine=yes/);
    assert.match(r.stdout, /ACTION id=act:it-longsword:act-ls-atk.*mode=selected-targets exec=immediate/);
    assert.match(r.stdout, /ACTION id=act:it-fb:act-fb-save.*\[无可用环位\].*mode=placed-template exec=wait-for-human.*slots=EMPTY/);
    assert.match(r.stdout, /ACTION id=act:it-cs:act-cs-save.*\[无可用环位\].*slots=EMPTY/);

    // 校验本地动作缓存严格物理隔离：不含任何敌方或隐藏棋子
    const cacheFile = path.join(wsDir, '.fvtt-assistant', 'state', 'pl', 'actions-cmb-native.json');
    const cacheText = fs.readFileSync(cacheFile, 'utf8');
    assert.match(cacheText, /tok-pc/);
    assert.doesNotMatch(cacheText, /tok-gob1|tok-gob2|tok-hidden|Hidden Assassin|Venom Dagger/);
  });

  await test('N5b PL recommend 原生校验：拒空环阶法术/模板法术，接受可一键执行的近战与升环治疗', async () => {
    server.reset(buildInitialState('pl'));
    writeConfig('pl', 'native');

    // 1) 空 3 环的 Counterspell 不在 availableActionIds 中 → 拒绝推荐
    const emptySlotFile = path.join(tmpDir, 'rec-empty-slot.json');
    fs.writeFileSync(
      emptySlotFile,
      JSON.stringify({
        summary: '尝试推荐空环阶反制法术',
        options: [
          {
            id: 'A',
            label: '施放 Counterspell',
            executable: true,
            ops: [{ actionId: 'act:it-cs:act-cs-save', targetTokenIds: ['tok-gob1'] }]
          }
        ]
      }),
      'utf8'
    );
    const bad1 = await runCli(FVTT_PL_BIN, ['recommend', '--file', emptySlotFile]);
    assert.notEqual(bad1.code, 0);
    assert.match(bad1.out, /PL_REC_INVALID/);

    // 2) 模板法术 Fireball → 拒绝推荐
    const tplFile = path.join(tmpDir, 'rec-tpl.json');
    fs.writeFileSync(
      tplFile,
      JSON.stringify({
        summary: '尝试推荐火球术',
        options: [
          {
            id: 'A',
            label: '火球术',
            executable: true,
            ops: [{ actionId: 'act:it-fb:act-fb-save', targetTokenIds: ['tok-gob1'] }]
          }
        ]
      }),
      'utf8'
    );
    const bad2 = await runCli(FVTT_PL_BIN, ['recommend', '--file', tplFile]);
    assert.notEqual(bad2.code, 0);
    assert.match(bad2.out, /PL_REC_INVALID/);

    // 3) 合法推荐（长剑攻击 + 2 环升环治疗术）
    const okFile = path.join(tmpDir, 'rec-ok.json');
    fs.writeFileSync(
      okFile,
      JSON.stringify({
        summary: '长剑攻击 Goblin 1 或 2 环治疗自己',
        options: [
          {
            id: 'A',
            label: '长剑攻击 Goblin 1',
            executable: true,
            ops: [{ actionId: 'act:it-longsword:act-ls-atk', targetTokenIds: ['tok-gob1'], input: { attackRollMode: 'advantage' } }]
          },
          {
            id: 'B',
            label: '2环治疗术',
            executable: true,
            ops: [{ actionId: 'act:it-cure:act-cure-heal', targetTokenIds: ['tok-pc'], input: { spellLevel: 2 } }]
          }
        ]
      }),
      'utf8'
    );
    const ok = await runCli(FVTT_PL_BIN, ['recommend', '--file', okFile]);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.stdout, /PL_REC id=r-[A-Za-z0-9]+/);
  });

  // ==================== N6: PL 原生 execute + advance=false 硬锁 + 防泄密 + 异常与越权 ====================
  await test('N6a PL execute --confirm 原生执行：advance=false 硬锁 + 不泄不可观测敌方精确 HP + 升环消耗正确', async () => {
    server.reset(buildInitialState('pl'));
    writeConfig('pl', 'native');

    const recFile = path.join(tmpDir, 'rec-exec.json');
    fs.writeFileSync(
      recFile,
      JSON.stringify({
        summary: '攻击不可观测血量的 Goblin 2',
        options: [
          {
            id: 'A',
            label: '长剑攻击 Goblin 2',
            executable: true,
            ops: [{ actionId: 'act:it-longsword:act-ls-atk', targetTokenIds: ['tok-gob2'], input: { attackRollMode: 'advantage' } }]
          }
        ]
      }),
      'utf8'
    );
    const recRes = await runCli(FVTT_PL_BIN, ['recommend', '--file', recFile]);
    assert.equal(recRes.code, 0, recRes.out);
    const recId = /PL_REC id=(r-[A-Za-z0-9]+)/.exec(recRes.stdout)?.[1];
    assert.ok(recId);

    const execRes = await runCli(FVTT_PL_BIN, ['execute', '--rec-id', recId, '--option', 'A', '--confirm']);
    assert.equal(execRes.code, 0, execRes.out);
    assert.match(execRes.stdout, /PL_EXEC DONE/);
    // 硬锁 advance=false：绝不推进回合
    assert.equal(server.state.nextTurnCalls, 0);
    assert.equal(server.state.combat!.turn, 1);
    // 真实扣血（10 -> 2）
    assert.equal(server.state.actors['act-gob2'].hp.value, 2);
    // 防超游防泄密：Goblin 2 不可观测且 displayBars=0，stdout 与 receipt 绝不能泄露 "10->2" 或精确 HP=2
    assert.match(execRes.stdout, /TARGET Goblin 2 \[tok-gob2\]: hp=hidden/);
    assert.doesNotMatch(execRes.stdout, /Goblin 2.*(10->2|2\/10)/);
    const receiptPath = /RECEIPT (.+)/.exec(execRes.stdout)?.[1]?.trim();
    assert.ok(receiptPath && fs.existsSync(receiptPath));
    const receiptText = fs.readFileSync(receiptPath, 'utf8');
    assert.doesNotMatch(receiptText, /"hpAfter":\s*2/);
    assert.doesNotMatch(receiptText, /"hpBefore":\s*10/);
  });

  await test('N6b PL execute 多 op 部分成功（op#1 成功、op#2 失败）→ exit 5 indeterminate 且禁止重放', async () => {
    const st = buildInitialState('pl');
    st.nextActionMode = 'error-second-op';
    server.reset(st);
    writeConfig('pl', 'native');

    const recFile = path.join(tmpDir, 'rec-partial.json');
    fs.writeFileSync(
      recFile,
      JSON.stringify({
        summary: '双动作测试部分失败',
        options: [
          {
            id: 'A',
            label: '连续两次攻击',
            executable: true,
            ops: [
              { actionId: 'act:it-longsword:act-ls-atk', targetTokenIds: ['tok-gob1'] },
              { actionId: 'act:it-longsword:act-ls-atk', targetTokenIds: ['tok-gob1'] }
            ]
          }
        ]
      }),
      'utf8'
    );
    const recRes = await runCli(FVTT_PL_BIN, ['recommend', '--file', recFile]);
    const recId = /PL_REC id=(r-[A-Za-z0-9]+)/.exec(recRes.stdout)?.[1]!;
    const exec1 = await runCli(FVTT_PL_BIN, ['execute', '--rec-id', recId, '--option', 'A', '--confirm']);
    assert.equal(exec1.code, 5, exec1.out);
    assert.match(exec1.stdout, /PL_EXEC STOP-INDETERMINATE/);

    const callsBeforeReplay = server.state.useCalls.length;
    const exec2 = await runCli(FVTT_PL_BIN, ['execute', '--rec-id', recId, '--option', 'A', '--confirm']);
    assert.equal(exec2.code, 5, exec2.out);
    assert.match(exec2.stdout, /INDETERMINATE/);
    assert.equal(server.state.useCalls.length, callsBeforeReplay);
  });

  await test('N6c PL execute 执行中途弹窗挂起 → exit 5 indeterminate（RESOLVE_DIALOG）且禁止重放', async () => {
    const st = buildInitialState('pl');
    st.nextActionMode = 'suspend-dialog';
    server.reset(st);
    writeConfig('pl', 'native');

    const recFile = path.join(tmpDir, 'rec-dlg.json');
    fs.writeFileSync(
      recFile,
      JSON.stringify({
        summary: '测试中途弹窗挂起',
        options: [
          {
            id: 'A',
            label: '长剑攻击',
            executable: true,
            ops: [{ actionId: 'act:it-longsword:act-ls-atk', targetTokenIds: ['tok-gob1'] }]
          }
        ]
      }),
      'utf8'
    );
    const recRes = await runCli(FVTT_PL_BIN, ['recommend', '--file', recFile]);
    const recId = /PL_REC id=(r-[A-Za-z0-9]+)/.exec(recRes.stdout)?.[1]!;
    const exec = await runCli(FVTT_PL_BIN, ['execute', '--rec-id', recId, '--option', 'A', '--confirm']);
    assert.equal(exec.code, 5, exec.out);
    assert.match(exec.stdout, /PL_EXEC STOP-INDETERMINATE.*RESOLVE_DIALOG/);
  });

  await test('N6d 权限与模式边界：GM 账号跑 PL 原生引擎硬拒 + mode=pl 跑 DM 原生引擎硬拒', async () => {
    server.reset(buildInitialState('gm')); // GM 账号
    writeConfig('pl', 'native');
    const gmOnPl = await runCli(FVTT_PL_BIN, ['status', '--actions']);
    assert.notEqual(gmOnPl.code, 0);
    assert.match(gmOnPl.out, /PL_REQUIRES_NON_GM/);

    const plOnDm = await runCli(FVTT_DM_BIN, ['actions']);
    assert.notEqual(plOnDm.code, 0);
    assert.match(plOnDm.out, /PL_MODE_BLOCKED/);
  });
} finally {
  await server.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`=== NATIVE COMBAT SELFTEST ${passed} passed, ${failed} failed, total ${passed + failed} ===`);
process.exit(failed === 0 ? 0 : 1);
