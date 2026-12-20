// 零依赖离线 Fake CDP 服务器（DM 侧全功能模拟：Foundry 13 / dnd5e 5.x / MidiQOL 13 / DAE）。
// 仅用于 tests/dm-cli-selftest，不进入分发包。
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import vm from 'node:vm';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function setPath(target, p, value) {
  const parts = p.split('.');
  let cur = target;
  for (let k = 0; k < parts.length - 1; k++) {
    if (cur[parts[k]] == null || typeof cur[parts[k]] !== 'object') cur[parts[k]] = {};
    cur = cur[parts[k]];
  }
  cur[parts[parts.length - 1]] = value;
}

function getPath(target, p) {
  let cur = target;
  for (const k of p.split('.')) {
    if (cur == null) return undefined;
    cur = cur[k];
  }
  return cur;
}

function makeCollection(arr) {
  const c = arr.slice();
  c.get = (id) => arr.find((x) => x.id === id || x._id === id);
  c.find = (fn) => arr.find(fn);
  c.contents = arr;
  c.values = () => arr.values();
  Object.defineProperty(c, 'size', { get: () => arr.length });
  return c;
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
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

function sendWsText(socket, text) {
  if (socket.destroyed) return;
  socket.write(encodeWsFrame(0x1, Buffer.from(text, 'utf8')));
}

export class FakeDmCdpServer {
  constructor(statePath) {
    this.statePath = statePath;
    this.server = null;
    this.port = 0;
    this.targetUrl = 'http://127.0.0.1:30000/game';
    this.sockets = new Set();
    this.hooks = new Map();
    this.nextHookId = 1;
    this.persistentGlobal = {};
    this.workflows = new Map();
    this.stats = {
      wsConnections: 0,
      evaluateCalls: 0,
      bringToFrontCalls: 0,
      measurePathCalls: 0
    };
  }

  readState() {
    return JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
  }

  writeState(state) {
    fs.writeFileSync(this.statePath, JSON.stringify(state, null, 2), 'utf8');
  }

  resetStats() {
    this.stats.wsConnections = 0;
    this.stats.evaluateCalls = 0;
    this.stats.bringToFrontCalls = 0;
    this.stats.measurePathCalls = 0;
  }

  resetRuntime() {
    this.hooks.clear();
    this.persistentGlobal = {};
    this.workflows.clear();
  }

  getActiveHookCount() {
    let n = 0;
    for (const m of this.hooks.values()) n += m.size;
    return n;
  }

  emitHook(name, ...args) {
    const map = this.hooks.get(name);
    if (!map) return 0;
    let fired = 0;
    for (const fn of Array.from(map.values())) {
      fired++;
      try {
        fn(...args);
      } catch { /* ignore */ }
    }
    return fired;
  }

  forceCloseClients() {
    for (const s of Array.from(this.sockets)) {
      try { s.destroy(); } catch { /* ignore */ }
    }
    this.sockets.clear();
  }

  buildFoundryContext() {
    const self = this;

    const loadSt = () => self.readState();
    const saveSt = (st) => self.writeState(st);

    // Maintain a single mutable snapshot per evaluate, writing back on mutations
    let st = loadSt();
    const syncIn = () => { st = loadSt(); };
    const syncOut = () => { saveSt(st); };

    const makeEffectObj = (raw, parentEffectsArr) => ({
      ...raw,
      statuses: new Set(raw.statuses || []),
      get id() { return raw.id; },
      get name() { return raw.name; },
      get disabled() { return !!raw.disabled; },
      get changes() { return raw.changes || []; },
      get duration() { return raw.duration || {}; },
      get flags() { return raw.flags || {}; },
      get transfer() { return !!raw.transfer; },
      get origin() { return raw.origin ?? null; },
      async delete() {
        const idx = parentEffectsArr.findIndex((x) => x.id === raw.id);
        if (idx >= 0) parentEffectsArr.splice(idx, 1);
        syncOut();
      }
    });

    const makeItemObj = (raw) => {
      raw.effects = raw.effects || [];
      const actsRaw = raw.activities || [];
      const acts = actsRaw.map((a) => ({
        ...a,
        id: a._id || a.id,
        _id: a._id || a.id,
        async use(usage) {
          syncIn();
          st.useCalls = st.useCalls || [];
          st.useCalls.push({
            tokenId: raw._ownerTokenId,
            itemId: raw.id,
            activityId: a._id || a.id,
            attackRollMode: usage?.midiOptions?.workflowOptions?.disadvantage
              ? 'disadvantage'
              : usage?.midiOptions?.workflowOptions?.advantage
                ? 'advantage'
                : 'normal',
            targets: Array.from(currentTargets)
          });

          // Template activity -> enters AwaitTemplate for fvtt-dm template test D9
          if (a.target?.template?.type) {
            const cardId = 'card-' + crypto.randomBytes(4).toString('hex');
            const msg = {
              id: cardId,
              timestamp: Date.now(),
              content: `<p>${raw.name}</p>`,
              speaker: { alias: raw._ownerName || 'Caster' },
              flags: { 'midi-qol': { messageType: 'item' } }
            };
            st.messages.push(msg);
            const wfId = 'ChatMessage.' + cardId;
            const wf = {
              id: wfId,
              activity: a,
              token: { id: raw._ownerTokenId, document: { id: raw._ownerTokenId } },
              WorkflowState_AwaitTemplate: 1,
              WorkflowState_Completed: 2,
              WorkflowState_Abort: 3,
              currentAction: 1,
              suspended: true,
              targets: new Set(),
              failedSaves: new Set(),
              nameForState(code) {
                return { 1: 'AwaitTemplate', 2: 'Completed', 3: 'Abort' }[code] ?? 'Unknown';
              },
              async processPlacedTemplates(tdocs) {
                const targets = [];
                for (const tk of st.tokens) {
                  if (tk.id === raw._ownerTokenId) continue;
                  const ac = st.actors[tk.actorId];
                  if (!ac) continue;
                  if (tk.disposition < 0 && (ac.hp?.value ?? 0) > 0) {
                    ac.hp.value = Math.max(0, ac.hp.value - 14);
                    targets.push({ id: tk.id, name: tk.name });
                  }
                }
                const casterTk = st.tokens.find((t) => t.id === raw._ownerTokenId);
                const casterAc = casterTk ? st.actors[casterTk.actorId] : null;
                if (casterAc?.spells?.spell3 && casterAc.spells.spell3.value > 0) {
                  casterAc.spells.spell3.value -= 1;
                }
                wf.targets = new Set(targets);
                wf.failedSaves = new Set(targets);
                wf.currentAction = 2; // Completed
                wf.suspended = false;
                syncOut();
                return tdocs.length > 0;
              }
            };
            self.workflows.set(wfId, wf);
            syncOut();
            return wf;
          }

          // Simulate suspended dialog (indeterminate) when requested by test D7b
          if (st.mockNextUseActionStatus === 'indeterminate') {
            st.mockNextUseActionStatus = null;
            const cardId = 'card-' + crypto.randomBytes(4).toString('hex');
            st.messages.push({ id: cardId, timestamp: Date.now(), speaker: { token: raw._ownerTokenId }, flags: { 'midi-qol': { messageType: 'item' } }, rolls: [] });
            st.dialogs = st.dialogs || [];
            st.dialogs.push({ id: 'dlg-ind-' + cardId, title: 'Reaction' });
            const wfId = 'ChatMessage.' + cardId;
            const wf = {
              id: wfId,
              WorkflowState_Completed: 2,
              WorkflowState_Abort: 3,
              currentAction: 1,
              suspended: true,
              damageRolls: [],
              nameForState: (code) => ({ 1: 'AwaitReaction', 2: 'Completed', 3: 'Abort' }[code] ?? 'Unknown')
            };
            self.workflows.set(wfId, wf);
            syncOut();
            return wf;
          }

          // Normal immediate action execution (Scimitar / attacks)
          for (const tid of currentTargets) {
            const tk = st.tokens.find((t) => t.id === tid);
            const ac = tk ? st.actors[tk.actorId] : null;
            if (ac && ac.hp) {
              ac.hp.value = Math.max(0, Number(ac.hp.value ?? 0) - 6);
            }
          }
          const cardId = 'atk-' + crypto.randomBytes(4).toString('hex');
          st.messages.push({
            id: cardId,
            timestamp: Date.now() + 5,
            speaker: { token: raw._ownerTokenId || '', alias: raw._ownerName || '' },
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
          const wfId = 'ChatMessage.' + cardId;
          const wf = {
            id: wfId,
            WorkflowState_Completed: 2,
            WorkflowState_Abort: 3,
            currentAction: 2,
            suspended: false,
            damageRolls: [{ formula: '1d6 + 2', total: 6 }],
            nameForState: (code) => ({ 2: 'Completed', 3: 'Abort' }[code] ?? 'Unknown')
          };
          self.workflows.set(wfId, wf);
          syncOut();
          return wf;
        }
      }));
      const actsCol = makeCollection(acts);
      actsCol.toObject = () => Object.fromEntries(acts.map((a) => [a._id, a]));

      return {
        id: raw.id,
        name: raw.name,
        type: raw.type || 'weapon',
        system: {
          description: { value: raw.description || '' },
          damage: raw.damage || {},
          uses: raw.uses
            ? {
                get max() { return raw.uses.max; },
                get spent() { return raw.uses.spent ?? 0; },
                get value() { return Math.max(0, Number(raw.uses.max || 0) - Number(raw.uses.spent || 0)); },
                label: raw.uses.label || ''
              }
            : undefined,
          activities: actsCol
        },
        get effects() {
          return makeCollection(raw.effects.map((e) => makeEffectObj(e, raw.effects)));
        },
        async update(patch) {
          for (const [k, v] of Object.entries(patch)) {
            if (k === 'system.uses.spent' && raw.uses) raw.uses.spent = Number(v);
            else setPath(raw, k, v);
          }
          syncOut();
          return this;
        },
        async createEmbeddedDocuments(type, list) {
          if (type !== 'ActiveEffect') return [];
          const out = [];
          for (const item of list) {
            const created = { id: 'ef-' + crypto.randomBytes(4).toString('hex'), disabled: false, ...item };
            raw.effects.push(created);
            out.push(makeEffectObj(created, raw.effects));
          }
          syncOut();
          return out;
        },
        async deleteEmbeddedDocuments(type, ids) {
          if (type !== 'ActiveEffect') return [];
          raw.effects = raw.effects.filter((e) => !ids.includes(e.id));
          syncOut();
          return ids;
        }
      };
    };

    const makeActorObj = (actorId, tokenRaw = null) => {
      const a = st.actors[actorId];
      if (!a) return null;
      a.effects = a.effects || [];
      a.flags = a.flags || {};
      a.statuses = a.statuses || [];
      a.death = a.death || { success: 0, failure: 0 };
      const items = (a.items || []).map((it) =>
        makeItemObj({ ...it, _ownerTokenId: tokenRaw?.id ?? null, _ownerName: tokenRaw?.name ?? a.name })
      );
      const proto = {
        name: a.prototypeToken?.name || a.name,
        width: a.prototypeToken?.width ?? 1,
        height: a.prototypeToken?.height ?? 1,
        actorLink: a.prototypeToken?.actorLink ?? (a.type === 'character'),
        disposition: a.prototypeToken?.disposition ?? (a.type === 'character' ? 1 : -1),
        hidden: a.prototypeToken?.hidden ?? false,
        texture: { src: a.prototypeToken?.texture?.src || 'icons/svg/mystery-man.svg' },
        toObject() {
          // 刻意像真实 Foundry v13 一样不带 actorId，用来验证 token spawn 必须通过 getTokenDocument 绑定
          return {
            name: this.name,
            width: this.width,
            height: this.height,
            actorLink: this.actorLink,
            disposition: this.disposition,
            hidden: this.hidden,
            texture: { ...this.texture }
          };
        }
      };
      const actorObj = {
        id: a.id,
        name: a.name,
        type: a.type || 'npc',
        folder: a.folder ? { name: a.folder } : null,
        prototypeToken: proto,
        async getTokenDocument(overrides = {}) {
          const merged = { ...proto.toObject(), actorId: a.id, ...overrides };
          return { toObject: () => ({ ...merged }) };
        },
        isToken: !!tokenRaw && !tokenRaw.actorLink,
        token: tokenRaw ? { id: tokenRaw.id } : null,
        get flags() { return a.flags; },
        get statuses() { return new Set(a.statuses); },
        get effects() { return makeCollection(a.effects.map((e) => makeEffectObj(e, a.effects))); },
        get appliedEffects() { return a.effects.filter((e) => !e.disabled).map((e) => makeEffectObj(e, a.effects)); },
        items: makeCollection(items),
        system: {
          attributes: {
            get hp() { return a.hp; },
            get ac() { return a.ac || { value: 12 }; },
            get movement() { return a.movement || { walk: 30 }; },
            get death() { return a.death; }
          },
          get details() { return a.details || {}; },
          get traits() { return a.traits || {}; },
          get spells() { return a.spells || {}; },
          get abilities() { return a.abilities || {}; }
        },
        async update(patch) {
          for (const [k, v] of Object.entries(patch)) {
            if (k === 'system.attributes.hp.value') a.hp.value = Number(v);
            else if (k === 'system.attributes.hp.temp') a.hp.temp = Number(v);
            else if (k.startsWith('system.spells.')) {
              const segs = k.split('.');
              if (a.spells?.[segs[2]]) a.spells[segs[2]][segs[3]] = v;
            } else {
              setPath(a, k, v);
            }
          }
          syncOut();
          self.emitHook('updateActor', actorObj);
          return actorObj;
        },
        async applyDamage(entries) {
          let total = 0;
          for (const e of entries || []) total += Number(e.value || 0);
          let rem = total;
          if ((a.hp.temp || 0) > 0) {
            const absorb = Math.min(a.hp.temp, rem);
            a.hp.temp -= absorb;
            rem -= absorb;
          }
          a.hp.value = Math.max(0, Number(a.hp.value || 0) - rem);
          syncOut();
          self.emitHook('updateActor', actorObj);
          return actorObj;
        },
        async toggleStatusEffect(id, opts = {}) {
          const active = opts.active !== undefined ? !!opts.active : !a.statuses.includes(id);
          if (active && !a.statuses.includes(id)) a.statuses.push(id);
          if (!active) a.statuses = a.statuses.filter((x) => x !== id);
          syncOut();
          return active;
        },
        async rollDeathSave() {
          a.death.success = Number(a.death.success || 0) + 1;
          syncOut();
          return { total: 14 };
        },
        async setFlag(scope, key, val) {
          a.flags[scope] = a.flags[scope] || {};
          a.flags[scope][key] = val;
          syncOut();
        },
        getFlag(scope, key) {
          return a.flags?.[scope]?.[key];
        },
        async createEmbeddedDocuments(type, list) {
          if (type !== 'ActiveEffect') return [];
          const out = [];
          for (const item of list) {
            const created = { id: 'ef-' + crypto.randomBytes(4).toString('hex'), disabled: false, ...item };
            a.effects.push(created);
            out.push(makeEffectObj(created, a.effects));
          }
          syncOut();
          return out;
        },
        async deleteEmbeddedDocuments(type, ids) {
          if (type !== 'ActiveEffect') return [];
          a.effects = a.effects.filter((e) => !ids.includes(e.id));
          syncOut();
          return ids;
        }
      };
      return actorObj;
    };

    const makeCombatObj = (raw) => {
      if (!raw) return null;
      raw.flags = raw.flags || {};
      const wrapCb = (cb) => ({
        get id() { return cb.id; },
        get tokenId() { return cb.tokenId; },
        get actorId() { return cb.actorId; },
        get name() { return cb.name; },
        get defeated() { return !!cb.defeated; },
        get initiative() { return cb.initiative; },
        get token() { return getTokenDoc(cb.tokenId); },
        async update(patch) {
          Object.assign(cb, patch);
          syncOut();
        }
      });
      const getCbs = () => {
        syncIn();
        const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
        return (curRaw.combatants || []).map(wrapCb);
      };
      const combatObj = {
        get id() { return raw.id; },
        get active() { syncIn(); return !!(st.combats.find((x) => x.id === raw.id)?.active ?? raw.active); },
        get started() { syncIn(); return !!(st.combats.find((x) => x.id === raw.id)?.started ?? raw.started); },
        get round() { syncIn(); return (st.combats.find((x) => x.id === raw.id)?.round ?? raw.round) ?? 0; },
        get turn() { syncIn(); return (st.combats.find((x) => x.id === raw.id)?.turn ?? raw.turn) ?? 0; },
        get scene() { return { id: raw.sceneId || st.scene.id }; },
        get combatants() { return makeCollection(getCbs()); },
        get turns() { return getCbs(); },
        get combatant() {
          const list = getCbs();
          return list[this.turn] ?? null;
        },
        getFlag(scope, key) {
          syncIn();
          const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
          const val = curRaw.flags?.[scope]?.[key];
          return val !== undefined ? JSON.parse(JSON.stringify(val)) : undefined;
        },
        async setFlag(scope, key, val) {
          syncIn();
          const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
          curRaw.flags = curRaw.flags || {};
          curRaw.flags[scope] = curRaw.flags[scope] || {};
          curRaw.flags[scope][key] = JSON.parse(JSON.stringify(val));
          syncOut();
        },
        async updateEmbeddedDocuments(type, updates) {
          syncIn();
          const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
          if (type === 'Combatant') {
            for (const u of updates) {
              const target = curRaw.combatants.find((x) => x.id === u._id);
              if (target) Object.assign(target, u);
            }
            syncOut();
          }
        },
        async rollInitiative(ids) {
          syncIn();
          const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
          let init = 20;
          for (const cb of curRaw.combatants) {
            if (!ids || ids.includes(cb.id)) cb.initiative = init--;
          }
          syncOut();
        },
        async startCombat() {
          syncIn();
          const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
          curRaw.started = true;
          curRaw.round = 1;
          curRaw.turn = 0;
          syncOut();
        },
        async nextTurn() {
          syncIn();
          const curRaw = st.combats.find((x) => x.id === raw.id) || raw;
          if (curRaw.combatants && curRaw.combatants.length > 0) {
            curRaw.turn = ((curRaw.turn ?? 0) + 1) % curRaw.combatants.length;
            if (curRaw.turn === 0) curRaw.round = (curRaw.round ?? 1) + 1;
            syncOut();
          }
          return this;
        },
        async delete() {
          syncIn();
          st.combats = st.combats.filter((x) => x.id !== raw.id);
          if (st.viewedCombatId === raw.id) st.viewedCombatId = st.combats[0]?.id ?? null;
          syncOut();
          self.emitHook('deleteCombat', combatObj);
        }
      };
      return combatObj;
    };

    const getTokenDoc = (id) => {
      const raw = st.tokens.find((t) => t.id === id);
      if (!raw) return null;
      const gs = st.scene.gridSize || 100;
      const actor = makeActorObj(raw.actorId, raw);
      const activeCombatRaw = st.combats.find((c) => c.id === st.viewedCombatId) || st.combats.find((c) => c.active);
      const cbRaw = activeCombatRaw?.combatants?.find((x) => x.tokenId === raw.id) ?? null;
      return {
        get id() { return raw.id; },
        get name() { return raw.name; },
        get actorId() { return raw.actorId; },
        get actorLink() { return !!raw.actorLink; },
        get disposition() { return raw.disposition ?? 0; },
        get hidden() { return !!raw.hidden; },
        get x() { return raw.x; },
        get y() { return raw.y; },
        get width() { return raw.width ?? 1; },
        get height() { return raw.height ?? 1; },
        get elevation() { return raw.elevation ?? 0; },
        get parent() { return { id: st.scene.id }; },
        get baseActor() { return st.actors[raw.actorId] ? { id: raw.actorId } : null; },
        delta: !raw.actorLink
          ? {
              async restore() {
                const a = st.actors[raw.actorId];
                if (a && a.hp) a.hp.value = a.hp.max;
                syncOut();
              }
            }
          : null,
        actor,
        combatant: cbRaw,
        object: {
          center: { x: raw.x + ((raw.width ?? 1) * gs) / 2, y: raw.y + ((raw.height ?? 1) * gs) / 2 },
          checkCollision: () => !!raw.blocked
        }
      };
    };

    let currentTargets = new Set();

    const makePlaceable = (raw) => {
      const doc = getTokenDoc(raw.id);
      return {
        get id() { return raw.id; },
        get name() { return raw.name; },
        get actor() { return doc.actor; },
        document: doc,
        setTarget(targeted, opts = {}) {
          if (opts.releaseOthers) currentTargets.clear();
          if (targeted) currentTargets.add(raw.id);
          else currentTargets.delete(raw.id);
        }
      };
    };

    const sceneObj = {
      get id() { return st.scene.id; },
      get name() { return st.scene.name; },
      get active() { return true; },
      get isActive() { return true; },
      get background() { return { src: st.scene.background || null }; },
      get grid() { return { type: st.scene.gridType ?? 1, size: st.scene.gridSize ?? 100, distance: st.scene.gridDistance ?? 5, units: 'ft' }; },
      get dimensions() {
        const rect = st.scene.rect || { x: 0, y: 0, width: 3000, height: 3000 };
        return {
          size: st.scene.gridSize ?? 100,
          distance: st.scene.gridDistance ?? 5,
          units: 'ft',
          width: rect.x + rect.width,
          height: rect.y + rect.height,
          sceneX: rect.x,
          sceneY: rect.y,
          sceneWidth: rect.width,
          sceneHeight: rect.height,
          sceneRect: rect
        };
      },
      get walls() {
        syncIn();
        return makeCollection(st.scene.walls || []);
      },
      get tokens() {
        syncIn();
        const docs = st.tokens.map((t) => getTokenDoc(t.id));
        return makeCollection(docs);
      },
      get templates() {
        return makeCollection(st.templates || []);
      },
      async updateEmbeddedDocuments(type, updates) {
        if (type === 'Token') {
          for (const u of updates) {
            const raw = st.tokens.find((t) => t.id === u._id);
            if (raw) {
              for (const k of ['x', 'y', 'name', 'width', 'height', 'disposition', 'hidden', 'elevation']) {
                if (u[k] !== undefined) raw[k] = u[k];
              }
            }
          }
          syncOut();
          for (const u of updates) {
            const doc = getTokenDoc(u._id);
            if (doc) self.emitHook('updateToken', doc);
          }
        }
      },
      async createEmbeddedDocuments(type, docs) {
        if (type === 'MeasuredTemplate') {
          st.templates = st.templates || [];
          const created = docs.map((d) => ({ id: 'tpl-' + crypto.randomBytes(4).toString('hex'), ...d }));
          st.templates.push(...created);
          syncOut();
          return created;
        }
        if (type === 'Token') {
          const created = [];
          for (const d of docs) {
            const raw = {
              id: 'tok-' + crypto.randomBytes(4).toString('hex'),
              actorId: d.actorId || null,
              name: d.name || '',
              actorLink: !!d.actorLink,
              disposition: d.disposition ?? 0,
              hidden: !!d.hidden,
              x: Number(d.x ?? 0),
              y: Number(d.y ?? 0),
              width: Number(d.width ?? 1),
              height: Number(d.height ?? 1),
              elevation: Number(d.elevation ?? 0)
            };
            st.tokens.push(raw);
            created.push(getTokenDoc(raw.id));
          }
          syncOut();
          return created;
        }
        return [];
      },
      async deleteEmbeddedDocuments(type, ids) {
        if (type === 'Token') {
          st.tokens = st.tokens.filter((t) => !ids.includes(t.id));
          syncOut();
          return ids;
        }
        return [];
      }
    };

    const canvasObj = {
      scene: sceneObj,
      get dimensions() { return sceneObj.dimensions; },
      async pan(opts) {
        st.lastPan = opts;
        syncOut();
      },
      grid: {
        get size() { return st.scene.gridSize || 100; },
        measurePath(pts) {
          self.stats.measurePathCalls++;
          const gs = st.scene.gridSize || 100;
          const distPerGrid = st.scene.gridDistance || 5;
          let total = 0;
          for (let i = 1; i < pts.length; i++) {
            const dx = Math.abs(pts[i].x - pts[i - 1].x) / gs;
            const dy = Math.abs(pts[i].y - pts[i - 1].y) / gs;
            total += Math.max(dx, dy) * distPerGrid;
          }
          return { distance: Math.round(total * 100) / 100 };
        }
      },
      tokens: {
        get placeables() { return st.tokens.map((t) => makePlaceable(t)); },
        get(id) {
          const raw = st.tokens.find((t) => t.id === id);
          return raw ? makePlaceable(raw) : null;
        }
      }
    };

    const userTargetsProxy = {
      get ids() { return new Set(currentTargets); },
      clear() { currentTargets.clear(); },
      [Symbol.iterator]() {
        const list = Array.from(currentTargets).map((id) => {
          const raw = st.tokens.find((t) => t.id === id);
          return raw ? makePlaceable(raw) : { id };
        });
        return list[Symbol.iterator]();
      }
    };

    const gameObj = {
      get ready() { syncIn(); return st.ready !== false; },
      get user() { return { ...st.user, targets: userTargetsProxy, broadcastActivity() {} }; },
      get world() { return st.world; },
      get system() { return st.system; },
      get combats() { syncIn(); return makeCollection(st.combats.map((c) => makeCombatObj(c))); },
      get combat() {
        syncIn();
        const raw = st.combats.find((c) => c.id === st.viewedCombatId) || st.combats.find((c) => c.active);
        return makeCombatObj(raw);
      },
      get actors() {
        syncIn();
        return makeCollection(Object.keys(st.actors || {}).map((id) => makeActorObj(id)));
      },
      get scenes() {
        const col = makeCollection([sceneObj]);
        col.active = sceneObj;
        col.viewed = sceneObj;
        return col;
      },
      get messages() {
        syncIn();
        return makeCollection(st.messages || []);
      },
      get journal() {
        syncIn();
        const list = (st.journals || []).map((j) => {
          const pages = (j.pages && j.pages.length ? j.pages : [{ id: 'pg-0', name: 'Page', type: 'text', text: { content: j.content || '' } }]).map((p) => ({
            ...p,
            async update(patch) {
              if (patch['text.content'] !== undefined) {
                p.text = { ...(p.text || {}), content: patch['text.content'] };
                j.content = patch['text.content'];
              }
              if (patch.name !== undefined) p.name = patch.name;
              syncOut();
            }
          }));
          return {
            ...j,
            getFlag: (scope, key) => j.flags?.[scope]?.[key],
            pages: makeCollection(pages),
            async delete() {
              st.journals = (st.journals || []).filter((x) => x.id !== j.id);
              syncOut();
            }
          };
        });
        return makeCollection(list);
      },
      modules: {
        get(id) {
          if (id === 'dae') {
            return {
              api: {
                allValidSpecKeys: [
                  'flags.midi-qol.advantage.attack.all',
                  'flags.midi-qol.disadvantage.attack.all',
                  'flags.midi-qol.disadvantage.save.dex'
                ]
              }
            };
          }
          return null;
        }
      },
      dnd5e: {
        canvas: {
          AbilityTemplate: {
            fromActivity(act, origin) {
              return [
                {
                  document: {
                    toObject: () => ({
                      t: act.target?.template?.type || 'sphere',
                      distance: act.target?.template?.size || 20,
                      x: origin.x,
                      y: origin.y,
                      direction: origin.direction ?? 0
                    })
                  }
                }
              ];
            }
          }
        }
      }
    };

    const HooksObj = {
      on(name, fn) {
        if (!self.hooks.has(name)) self.hooks.set(name, new Map());
        const id = self.nextHookId++;
        self.hooks.get(name).set(id, fn);
        return id;
      },
      off(name, id) {
        const map = self.hooks.get(name);
        if (map) map.delete(id);
      }
    };

    class FakeRoll {
      constructor(formula, data = {}) {
        this.formula = formula;
        this.data = data;
        this.total = 0;
        this.dice = [];
      }
      async evaluate() {
        if (this.formula.includes('1d20')) {
          const mod = Number(this.data.mod || 0);
          const nat = 10;
          this.total = nat + mod;
          this.dice = [{ results: [{ result: nat }] }];
          return this;
        }
        const m = /(\d+)d(\d+)(?:\s*([+-]\s*\d+))?/i.exec(this.formula);
        if (m) {
          const n = Number(m[1]);
          const d = Number(m[2]);
          const b = m[3] ? Number(m[3].replace(/\s+/g, '')) : 0;
          this.total = Math.max(1, n * Math.ceil(d / 2) + b);
          return this;
        }
        this.total = Number(this.formula) || 10;
        return this;
      }
    }

    const CombatClass = {
      async create(spec) {
        const id = 'cmb-' + crypto.randomBytes(4).toString('hex');
        const cbs = (spec.combatants || []).map((x, idx) => {
          const tk = st.tokens.find((t) => t.id === x.tokenId);
          return {
            id: 'cb-' + idx,
            tokenId: x.tokenId,
            actorId: x.actorId,
            name: tk?.name || x.tokenId,
            defeated: false,
            initiative: null
          };
        });
        const raw = {
          id,
          sceneId: spec.scene || st.scene.id,
          active: !!spec.active,
          started: false,
          round: 0,
          turn: 0,
          combatants: cbs,
          flags: {}
        };
        st.combats.push(raw);
        if (spec.active) st.viewedCombatId = id;
        syncOut();
        const obj = makeCombatObj(raw);
        self.emitHook('createCombat', obj);
        return obj;
      }
    };

    const uiObj = {
      combat: {
        async initialize({ combat }) {
          st.viewedCombatId = combat.id;
          syncOut();
        }
      }
    };

    const ChatMessageClass = {
      async create(payload) {
        const msg = { id: 'msg-' + crypto.randomBytes(4).toString('hex'), timestamp: Date.now(), ...payload };
        st.messages.push(msg);
        syncOut();
        return msg;
      }
    };

    const JournalEntryClass = {
      async create(payload) {
        st.journals = st.journals || [];
        const pages = (payload.pages || []).map((p, idx) => ({
          id: p.id || `pg-${idx}-${crypto.randomBytes(2).toString('hex')}`,
          name: p.name || 'Page',
          type: p.type || 'text',
          text: p.text || { format: 1, content: '' }
        }));
        const j = { id: 'jrn-' + crypto.randomBytes(4).toString('hex'), ownership: { default: 0 }, ...payload, pages };
        st.journals.push(j);
        syncOut();
        return j;
      }
    };

    const MidiQOLObj = {
      hasUsedBonusAction(actor) { return !!actor.flags?.['midi-qol']?.bonusUsed; },
      hasUsedReaction(actor) { return !!actor.flags?.['midi-qol']?.reactionUsed; },
      Workflow: {
        workflows: self.workflows,
        getWorkflow(id) { return self.workflows.get(id) ?? null; }
      }
    };

    const foundryObj = {
      utils: {
        randomID: (n = 16) => crypto.randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n),
        getProperty: (obj, p) => {
          if (p.startsWith('system.spells.')) {
            const segs = p.split('.');
            return obj.system?.spells?.[segs[2]]?.[segs[3]];
          }
          return getPath(obj, p);
        }
      },
      applications: {
        get instances() {
          syncIn();
          const m = new Map();
          for (const d of st.dialogs || []) {
            const btnEls = (d.buttons || []).map((b) => ({
              disabled: false,
              innerText: b.label,
              textContent: b.label,
              getAttribute: (k) => (k === 'data-action' ? (b.action || null) : null),
              click() {
                st.dialogClicks = st.dialogClicks || [];
                st.dialogClicks.push({
                  id: d.id,
                  button: b.label,
                  selectedOptions: (d.options || []).filter((o) => o.checked).map((o) => o.label)
                });
                st.dialogs = (st.dialogs || []).filter((x) => x.id !== d.id);
                syncOut();
              }
            }));
            const optEls = (d.options || []).map((o) => ({
              disabled: false,
              type: o.type || 'radio',
              id: o.id || '',
              value: o.value || o.label,
              get checked() { return !!o.checked; },
              set checked(v) { o.checked = !!v; },
              parentElement: { innerText: o.label, textContent: o.label },
              click() {
                for (const other of d.options || []) {
                  if ((o.type || 'radio') === 'radio') other.checked = false;
                }
                o.checked = true;
              },
              dispatchEvent() {}
            }));
            const el = {
              tagName: 'DIALOG',
              innerText: d.text || d.title || '',
              textContent: d.text || d.title || '',
              matches: (sel) => sel === 'dialog[open]',
              querySelectorAll(sel) {
                if (sel === 'button') return btnEls;
                if (sel.includes('input')) return optEls;
                return [];
              }
            };
            m.set(d.id || d.title, { id: d.id, title: d.title, rendered: true, element: el });
          }
          return m;
        }
      }
    };

    const CONFIGObj = {
      statusEffects: [
        { id: 'poisoned', name: 'Poisoned' },
        { id: 'prone', name: 'Prone' },
        { id: 'restrained', name: 'Restrained' },
        { id: 'blinded', name: 'Blinded' }
      ]
    };

    const sandbox = {
      game: gameObj,
      canvas: canvasObj,
      Hooks: HooksObj,
      Roll: FakeRoll,
      Combat: CombatClass,
      ui: uiObj,
      ChatMessage: ChatMessageClass,
      JournalEntry: JournalEntryClass,
      MidiQOL: MidiQOLObj,
      foundry: foundryObj,
      CONFIG: CONFIGObj,
      globalThis: self.persistentGlobal,
      setTimeout,
      clearTimeout,
      Date,
      Math,
      JSON,
      Array,
      Object,
      Map,
      Set,
      Number,
      String,
      Boolean,
      RegExp,
      Error,
      Promise,
      Symbol
    };
    return vm.createContext(sandbox);
  }

  async handleRpc(socket, msg) {
    const { id, method, params } = msg;
    if (method === 'Page.bringToFront') {
      this.stats.bringToFrontCalls++;
      sendWsText(socket, JSON.stringify({ id, result: {} }));
      return;
    }
    if (method === 'Page.captureScreenshot') {
      // 1x1 valid PNG
      const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      sendWsText(socket, JSON.stringify({ id, result: { data: tinyPng } }));
      return;
    }
    if (method !== 'Runtime.evaluate') {
      sendWsText(socket, JSON.stringify({ id, error: { code: -32601, message: `Unknown method ${method}` } }));
      return;
    }
    this.stats.evaluateCalls++;
    try {
      const ctx = this.buildFoundryContext();
      const val = await vm.runInContext(params.expression, ctx, { timeout: 15000 });
      sendWsText(socket, JSON.stringify({ id, result: { result: { type: typeof val, value: val } } }));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendWsText(
        socket,
        JSON.stringify({
          id,
          result: {
            exceptionDetails: {
              text: 'Uncaught',
              exception: { description: `Error: ${message}`, value: message }
            }
          }
        })
      );
    }
  }

  async start() {
    this.server = http.createServer((req, res) => {
      if (req.url === '/json/list') {
        const targets = [
          {
            id: 'dm-page-1',
            type: 'page',
            title: 'Foundry VTT',
            url: this.targetUrl,
            webSocketDebuggerUrl: `ws://127.0.0.1:${this.port}/devtools/page/dm-page-1`
          }
        ];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(targets));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    this.server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) { socket.destroy(); return; }
      const accept = crypto.createHash('sha1').update(String(key) + WS_GUID).digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );
      this.stats.wsConnections++;
      this.sockets.add(socket);

      let buf = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 2) {
          const opcode = buf[0] & 0x0f;
          const masked = (buf[1] & 0x80) !== 0;
          let payloadLen = buf[1] & 0x7f;
          let offset = 2;
          if (payloadLen === 126) {
            if (buf.length < 4) return;
            payloadLen = buf.readUInt16BE(2);
            offset = 4;
          } else if (payloadLen === 127) {
            if (buf.length < 10) return;
            payloadLen = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskLen = masked ? 4 : 0;
          if (buf.length < offset + maskLen + payloadLen) return;
          const maskKey = masked ? buf.subarray(offset, offset + 4) : null;
          const payload = Buffer.from(buf.subarray(offset + maskLen, offset + maskLen + payloadLen));
          buf = buf.subarray(offset + maskLen + payloadLen);
          if (maskKey) {
            for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4];
          }
          if (opcode === 0x8) {
            try { socket.end(); } catch { /* ignore */ }
            return;
          }
          if (opcode === 0x9) {
            socket.write(encodeWsFrame(0xa, payload));
            continue;
          }
          if (opcode === 0x1) {
            try {
              const msg = JSON.parse(payload.toString('utf8'));
              void this.handleRpc(socket, msg);
            } catch { /* ignore */ }
          }
        }
      });

      socket.on('close', () => { this.sockets.delete(socket); });
      socket.on('error', () => { this.sockets.delete(socket); });
    });

    await new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve();
      });
    });
    return this.port;
  }

  async stop() {
    this.forceCloseClients();
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
  }
}
