// 零依赖离线 Fake CDP（HTTP /json/list + RFC 6455 WebSocket + Node vm Foundry 模拟 + 真实 Hooks.on 推送）。
// 仅用于 tests/pl-mode-selftest，不进入分发包。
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
  c.get = (id) => arr.find((x) => x.id === id);
  c.contents = arr;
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

export class FakeCdpServer {
  constructor(statePath) {
    this.statePath = statePath;
    this.server = null;
    this.port = 0;
    this.targetUrl = 'http://127.0.0.1:30000/game';
    this.sockets = new Set();
    this.hooks = new Map();
    this.nextHookId = 1;
    this.toasts = [];
    this.stats = {
      wsConnections: 0,
      evaluateCalls: 0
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
    this.toasts = [];
  }

  getActiveHookCount() {
    let n = 0;
    for (const m of this.hooks.values()) n += m.size;
    return n;
  }

  emitHook(name) {
    const map = this.hooks.get(name);
    if (!map) return 0;
    let fired = 0;
    for (const fn of Array.from(map.values())) {
      fired++;
      try { fn(); } catch { /* ignore */ }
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

    const makeItem = (raw, saveFn) => {
      const item = {
        id: raw.id,
        name: raw.name,
        type: raw.type,
        system: raw.system || {},
        async update(patch) {
          for (const [k, v] of Object.entries(patch)) {
            setPath(raw, k, v);
            setPath(item, k, v);
          }
          saveFn();
        }
      };
      Object.defineProperty(item, 'name', {
        get: () => raw.name,
        set: (v) => { raw.name = v; }
      });
      return new Proxy(item, {
        get(t, k) {
          if (k in t) return t[k];
          return raw[k];
        }
      });
    };

    const makeActor = (raw, opts, saveFn) => {
      const items = (raw.items || []).map((it) => makeItem(it, saveFn));
      const owner = opts.isOwner ?? raw.isOwner ?? false;
      const actor = {
        id: raw.id,
        name: raw.name,
        type: raw.type,
        img: raw.img || null,
        uuid: raw.uuid || `Actor.${raw.id}`,
        isOwner: owner,
        permission: owner ? 3 : (raw.permission ?? 0),
        system: raw.system || {},
        items: makeCollection(items),
        effects: makeCollection([]),
        statuses: new Set(raw.statuses || []),
        async update(patch) {
          for (const [k, v] of Object.entries(patch)) {
            setPath(raw, k, v);
            setPath(actor, k, v);
          }
          saveFn();
        }
      };
      return actor;
    };

    const buildLiveSnapshotObjects = () => {
      const state = self.readState();
      const saveFn = () => self.writeState(state);
      const isGM = state.user && state.user.isGM === true;
      const actors = (state.actors || []).map((a) => makeActor(a, { isOwner: isGM ? true : (a.isOwner ?? false) }, saveFn));
      const npcs = (state.npcs || []).map((n) => makeActor(n, { isOwner: isGM ? true : false }, saveFn));
      const allActors = actors.concat(npcs);
      const actorById = new Map(allActors.map((a) => [a.id, a]));
      const docs = (state.tokens || []).map((t) => {
        const a = t.syntheticActor
          ? makeActor(t.syntheticActor, { isOwner: isGM ? true : (t.syntheticActor.isOwner ?? false) }, saveFn)
          : (actorById.get(t.actorId) || makeActor({ id: t.actorId, name: t.name, type: 'npc', isOwner: false }, {}, saveFn));
        return {
          id: t.id,
          name: t.name,
          x: t.x || 0,
          y: t.y || 0,
          actor: a,
          width: 1,
          height: 1,
          hidden: !!t.hidden,
          displayBars: t.displayBars ?? 0,
          disposition: Number.isFinite(Number(t.disposition)) ? Number(t.disposition) : 0,
          actorLink: t.syntheticActor ? false : (t.actorLink !== false),
          combatant: t.inCombat
            ? { id: `cb-${t.id}`, tokenId: t.id, initiative: t.initiative || 0, defeated: !!t.defeated }
            : null
        };
      });
      const combatants = docs.filter((d) => d.combatant);
      const activeTokenId = state.combat ? state.combat.activeTokenId : null;
      const activeDoc = docs.find((d) => d.id === activeTokenId) || null;
      const combat = state.combat
        ? {
            id: state.combat.id,
            round: state.combat.round,
            turn: state.combat.turn,
            started: state.combat.started,
            combatant: activeDoc
              ? {
                  tokenId: activeDoc.id,
                  name: activeDoc.name,
                  actorId: activeDoc.actor.id,
                  initiative: activeDoc.combatant?.initiative ?? 0
                }
              : null,
            combatants: combatants.map((d) => ({
              tokenId: d.id,
              actorId: d.actor.id,
              name: d.name,
              defeated: !!d.combatant.defeated
            })),
            turns: combatants.map((d) => ({
              tokenId: d.id,
              actorId: d.actor.id,
              name: d.name,
              defeated: !!d.combatant.defeated
            }))
          }
        : null;
      const sceneTokens = makeCollection(docs);
      const placeables = docs.map((d) => ({
        document: d,
        actor: d.actor,
        id: d.id,
        name: d.name,
        x: d.x,
        y: d.y,
        center: { x: d.x + 50, y: d.y + 50 },
        w: 100,
        h: 100
      }));
      const tokenCollection = makeCollection(placeables);
      tokenCollection.placeables = placeables;
      const dialogMap = new Map(
        (state.openDialogs || []).map((title, idx) => [`d${idx}`, { id: `d${idx}`, rendered: true, title }])
      );

      return {
        game: {
          ready: state.ready !== false,
          user: state.user,
          world: state.world || { id: 'w1', title: '测试世界' },
          system: state.system || { id: 'dnd5e', version: '5.3.3' },
          actors: makeCollection(allActors),
          combat,
          messages: makeCollection([]),
          modules: new Map()
        },
        canvas: {
          grid: {
            size: 100,
            measurePath: (pts) => ({
              distance:
                (5 * Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y)) / 100
            })
          },
          scene: { id: 'scene-1', tokens: sceneTokens },
          tokens: tokenCollection
        },
        foundry: {
          utils: { getProperty: getPath, setProperty: setPath },
          applications: { instances: dialogMap }
        }
      };
    };

    // 每次属性访问都动态读取最新 state.json，使 Hooks.on 回调能立刻看到外部状态变化！
    const gameProxy = new Proxy(
      {},
      {
        get(_t, prop) {
          return buildLiveSnapshotObjects().game[prop];
        }
      }
    );
    const canvasProxy = new Proxy(
      {},
      {
        get(_t, prop) {
          return buildLiveSnapshotObjects().canvas[prop];
        }
      }
    );
    const foundryProxy = new Proxy(
      {},
      {
        get(_t, prop) {
          return buildLiveSnapshotObjects().foundry[prop];
        }
      }
    );

    const Hooks = {
      on(name, fn) {
        const id = self.nextHookId++;
        if (!self.hooks.has(name)) self.hooks.set(name, new Map());
        self.hooks.get(name).set(id, fn);
        return id;
      },
      off(name, id) {
        const map = self.hooks.get(name);
        if (map) map.delete(id);
      }
    };

    const ui = {
      notifications: {
        info(msg) {
          self.toasts.push(String(msg));
        }
      }
    };

    return {
      game: gameProxy,
      canvas: canvasProxy,
      foundry: foundryProxy,
      Hooks,
      ui,
      setTimeout,
      clearTimeout,
      console
    };
  }

  async handleRpc(socket, msg) {
    const id = msg.id;
    if (msg.method !== 'Runtime.evaluate') {
      sendWsText(socket, JSON.stringify({ id, error: { code: -32601, message: `Method not found: ${msg.method}` } }));
      return;
    }
    this.stats.evaluateCalls++;
    const expr = msg.params?.expression || '';
    const ctx = this.buildFoundryContext();
    try {
      const value = await vm.runInNewContext(expr, ctx, { filename: 'cdp-eval.js' });
      const cloned = value === undefined ? undefined : JSON.parse(JSON.stringify(value));
      sendWsText(socket, JSON.stringify({ id, result: { result: { type: typeof cloned, value: cloned } } }));
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      sendWsText(
        socket,
        JSON.stringify({
          id,
          result: {
            exceptionDetails: {
              text: 'Uncaught (in promise)',
              exception: { description: `Error: ${text}` }
            }
          }
        })
      );
    }
  }

  attachWebSocket(socket, head) {
    this.stats.wsConnections++;
    this.sockets.add(socket);
    let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);

    const processFrames = () => {
      while (buf.length >= 2) {
        const b0 = buf[0];
        const b1 = buf[1];
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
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
        offset += maskLen;
        const payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
        buf = buf.subarray(offset + payloadLen);

        if (maskKey) {
          for (let i = 0; i < payload.length; i++) {
            payload[i] ^= maskKey[i & 3];
          }
        }

        if (opcode === 0x8) {
          try { socket.end(encodeWsFrame(0x8, Buffer.alloc(0))); } catch { /* ignore */ }
          return;
        }
        if (opcode === 0x9) {
          try { socket.write(encodeWsFrame(0xa, payload)); } catch { /* ignore */ }
          continue;
        }
        if (opcode === 0x1) {
          try {
            const msg = JSON.parse(payload.toString('utf8'));
            void this.handleRpc(socket, msg);
          } catch {
            /* ignore malformed */
          }
        }
      }
    };

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      processFrames();
    });
    socket.on('close', () => {
      this.sockets.delete(socket);
    });
    socket.on('error', () => {
      this.sockets.delete(socket);
    });
    processFrames();
  }

  async start() {
    this.server = http.createServer((req, res) => {
      if (req.url === '/json/list' || req.url === '/json') {
        const body = JSON.stringify([
          {
            id: 'page-1',
            type: 'page',
            title: 'PL 测试世界',
            url: this.targetUrl,
            webSocketDebuggerUrl: `ws://127.0.0.1:${this.port}/devtools/page/page-1`
          }
        ]);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(body);
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    this.server.on('upgrade', (req, socket, head) => {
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
          '\r\n'
        ].join('\r\n')
      );
      this.attachWebSocket(socket, head);
    });

    await new Promise((resolve) => {
      this.server.listen(0, '127.0.0.1', () => {
        const addr = this.server.address();
        this.port = addr.port;
        resolve();
      });
    });
    return this.port;
  }

  async stop() {
    this.forceCloseClients();
    if (!this.server) return;
    await new Promise((resolve) => this.server.close(() => resolve()));
    this.server = null;
  }
}
