#!/usr/bin/env node
// 扩展 CLI 全能力离线回归：check / launch / onboard / plutonium / rules(--local & --content) /
// effect templates / translate / shared fvtt actor (DM CRUD + native create/set-token + PL Policy Gate)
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

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fvtt-ext-cli-test-'));

// 1x1 valid PNG bytes
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const pngPath = path.join(tmpDir, 'sample-token.png');
fs.writeFileSync(pngPath, TINY_PNG);

// Minimal fake RFC6455 WS + CDP HTTP server (zero deps)
function encodeWsFrame(payloadStr: string): Buffer {
  const payload = Buffer.from(payloadStr, 'utf8');
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buf: Buffer): { frames: Array<{ opcode: number; text: string }>; rest: Buffer } {
  const frames: Array<{ opcode: number; text: string }> = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let payloadLen = b1 & 0x7f;
    let pos = offset + 2;
    if (payloadLen === 126) {
      if (pos + 2 > buf.length) break;
      payloadLen = buf.readUInt16BE(pos);
      pos += 2;
    } else if (payloadLen === 127) {
      if (pos + 8 > buf.length) break;
      payloadLen = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + payloadLen > buf.length) break;
    const maskKey = masked ? buf.subarray(pos, pos + 4) : null;
    pos += maskLen;
    const data = Buffer.from(buf.subarray(pos, pos + payloadLen));
    if (maskKey) {
      for (let i = 0; i < data.length; i++) data[i] ^= maskKey[i % 4];
    }
    frames.push({ opcode, text: data.toString('utf8') });
    offset = pos + payloadLen;
  }
  return { frames, rest: buf.subarray(offset) };
}

function setNestedPath(obj: Record<string, unknown>, dotPath: string, value: unknown): void {
  const parts = dotPath.split('.');
  let cur: Record<string, unknown> = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i];
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

function createFakeFoundryState() {
  const mkItem = (raw: Record<string, unknown>) => {
    const it: Record<string, unknown> = {
      ...raw,
      toObject() {
        return JSON.parse(JSON.stringify({ _id: this._id, id: this.id, name: this.name, type: this.type, system: this.system, flags: this.flags }));
      },
      async update(patch: Record<string, unknown>) {
        for (const [k, v] of Object.entries(patch)) setNestedPath(this, k, v);
        return this;
      }
    };
    return it;
  };

  const makeItemsColl = (arr: Array<Record<string, unknown>>) => {
    const coll = {
      contents: arr,
      get size() {
        return arr.length;
      },
      get(id: string) {
        return arr.find((x) => x.id === id || x._id === id) ?? null;
      },
      filter(fn: (x: Record<string, unknown>) => boolean) {
        return arr.filter(fn);
      },
      map(fn: (x: Record<string, unknown>) => unknown) {
        return arr.map(fn);
      },
      reduce(fn: (acc: number, x: Record<string, unknown>) => number, init: number) {
        return arr.reduce(fn, init);
      },
      [Symbol.iterator]() {
        return arr[Symbol.iterator]();
      }
    };
    return coll;
  };

  let nextId = 100;
  const mkActor = (raw: Record<string, unknown>) => {
    const itemList = ((raw.items as Array<Record<string, unknown>>) ?? []).map((x) => mkItem(x));
    const actor: Record<string, unknown> = {
      ...raw,
      items: makeItemsColl(itemList),
      async update(patch: Record<string, unknown>) {
        for (const [k, v] of Object.entries(patch)) setNestedPath(this, k, v);
        return this;
      },
      async createEmbeddedDocuments(_kind: string, docs: Array<Record<string, unknown>>) {
        const created: Array<Record<string, unknown>> = [];
        for (const d of docs) {
          const id = `itm-${++nextId}`;
          const rec = mkItem({ ...JSON.parse(JSON.stringify(d)), id, _id: id });
          itemList.push(rec);
          created.push(rec);
        }
        return created;
      },
      async deleteEmbeddedDocuments(_kind: string, ids: string[]) {
        for (const id of ids) {
          const idx = itemList.findIndex((x) => x.id === id || x._id === id);
          if (idx >= 0) itemList.splice(idx, 1);
        }
      }
    };
    return actor;
  };

  const actorsArr: Array<Record<string, unknown>> = [
    mkActor({
      id: 'act-pc',
      name: '艾拉',
      type: 'character',
      isOwner: true,
      img: 'icons/pc.png',
      prototypeToken: { name: '艾拉', texture: { src: 'icons/pc.png' }, width: 1, height: 1, actorLink: true, disposition: 1 },
      system: {
        details: { biography: { value: '<p>旧背景</p>' }, level: 5 },
        attributes: { hp: { value: 38, max: 38, temp: 0 }, ac: { value: 17 }, movement: { walk: 30 } },
        traits: { size: 'med' }
      },
      flags: {},
      items: [
        {
          id: 'itm-sword',
          _id: 'itm-sword',
          name: '长剑',
          type: 'weapon',
          system: { description: { value: '<p>一把长剑</p>' }, quantity: 1, activities: [] },
          flags: {}
        }
      ]
    }),
    mkActor({
      id: 'act-npc',
      name: '地精斥候',
      type: 'npc',
      isOwner: false,
      img: 'icons/goblin.png',
      prototypeToken: { name: '地精斥候', texture: { src: 'icons/goblin.png' }, width: 1, height: 1, actorLink: false, disposition: -1 },
      system: {
        details: { cr: 0.25, biography: { value: '<p>地精</p>' } },
        attributes: { hp: { value: 7, max: 7, temp: 0 }, ac: { value: 15 }, movement: { walk: 30 } },
        traits: { size: 'sm' }
      },
      flags: {},
      items: []
    })
  ];

  const actorsColl = {
    contents: actorsArr,
    get(id: string) {
      return actorsArr.find((a) => a.id === id) ?? null;
    },
    find(fn: (a: Record<string, unknown>) => boolean) {
      return actorsArr.find(fn) ?? null;
    },
    filter(fn: (a: Record<string, unknown>) => boolean) {
      return actorsArr.filter(fn);
    },
    map(fn: (a: Record<string, unknown>) => unknown) {
      return actorsArr.map(fn);
    },
    [Symbol.iterator]() {
      return actorsArr[Symbol.iterator]();
    }
  };

  const packDocs: Record<string, Record<string, unknown>> = {
    'pack-fireball': {
      _id: 'pack-fireball',
      name: 'Fireball',
      type: 'spell',
      system: { level: 3, description: { value: '<p>Boom</p>' }, activities: { a1: { _id: 'a1', type: 'save' } } },
      toObject() {
        return JSON.parse(JSON.stringify({ _id: this._id, name: this.name, type: this.type, system: this.system }));
      }
    }
  };

  const modulesArr = [
    { id: 'midi-qol', active: true, version: '13.0.63' },
    { id: 'dae', active: true, version: '13.0.28' },
    { id: 'plutonium', active: true, version: '5.0.0' }
  ];

  const vetoolsMonsters = [
    {
      name: 'Werebear',
      source: 'XMM',
      cr: '5',
      hp: { average: 135, formula: '18d8+54' },
      ac: [15],
      type: 'monstrosity',
      str: 19, dex: 10, con: 17, int: 11, wis: 12, cha: 12,
      action: [{ name: 'Multiattack', entries: ['Makes two {@atkr m} attacks, {@hit 7}, {@damage 2d8+4}.'] }]
    },
    {
      name: 'Owlbear',
      source: 'XMM',
      cr: '3',
      hp: { average: 59, formula: '7d10+21' },
      ac: [13],
      type: 'monstrosity',
      str: 20, dex: 12, con: 17, int: 3, wis: 12, cha: 7
    }
  ];

  const uploadedFiles: Array<{ dir: string; name: string; size: number }> = [];

  const state = {
    tabUrl: 'http://127.0.0.1:30000/game',
    user: { id: 'u-gm', name: 'GMUser', isGM: true },
    uploadedFiles,
    actorsArr,
    sandbox: {
      atob: (b64: string) => Buffer.from(b64, 'base64').toString('binary'),
      File: class FakeFile {
        name: string;
        size: number;
        type: string;
        constructor(parts: Uint8Array[], name: string, opts?: { type?: string }) {
          this.name = name;
          this.size = parts.reduce((s, p) => s + p.length, 0);
          this.type = opts?.type ?? '';
        }
      },
      FilePicker: {
        async createDirectory() {},
        async upload(_src: string, targetDir: string, file: { name: string; size: number }) {
          uploadedFiles.push({ dir: targetDir, name: file.name, size: file.size });
          return { path: `${targetDir.replace(/\/+$/, '')}/${file.name}` };
        }
      },
      Actor: {
        async create(data: Record<string, unknown>) {
          const id = `act-${++nextId}`;
          const rec = mkActor({
            id,
            name: data.name,
            type: data.type || 'npc',
            isOwner: true,
            img: data.img || 'icons/default.png',
            prototypeToken: data.prototypeToken || { texture: { src: 'icons/default.png' }, width: 1, height: 1 },
            flags: data.flags || {},
            system: data.system || { details: {}, attributes: { hp: { value: 10, max: 10 }, ac: { value: 12 } }, traits: { size: 'med' } },
            items: data.items || []
          });
          actorsArr.push(rec);
          return rec;
        }
      },
      canvas: {
        scene: {
          id: 'sc-1',
          name: 'TestScene',
          tokens: { contents: [], get: () => null, [Symbol.iterator]: () => [][Symbol.iterator]() }
        },
        tokens: { get: () => null }
      },
      plutonium: {
        salphar: {
          Vetools: {
            async pGetAllCreatures() {
              return { monster: vetoolsMonsters };
            }
          }
        },
        importer: {
          ImportOpts: class ImportOpts {},
          creature: {
            async pImportEntry(entry: { name: string; source: string; cr: string; hp: { average: number }; ac: number[] }) {
              const hash = encodeURIComponent(entry.name.toLowerCase()) + '_' + entry.source.toLowerCase();
              const id = `act-plut-${++nextId}`;
              actorsArr.push(
                mkActor({
                  id,
                  name: entry.name,
                  type: 'npc',
                  isOwner: true,
                  img: 'icons/monster.png',
                  prototypeToken: { texture: { src: 'icons/monster.png' }, width: 1, height: 1 },
                  flags: { plutonium: { source: entry.source, hash } },
                  system: {
                    details: { cr: Number(entry.cr) },
                    attributes: { hp: { value: entry.hp.average, max: entry.hp.average }, ac: { value: entry.ac[0] } },
                    traits: { size: 'lg' }
                  },
                  items: []
                })
              );
            }
          }
        }
      },
      game: {
        ready: true,
        version: '13.351',
        world: { id: 'w-ext', title: 'Extended Test World' },
        system: { id: 'dnd5e', version: '5.3.3' },
        get user() {
          return state.user;
        },
        modules: {
          contents: modulesArr,
          get(id: string) {
            return modulesArr.find((m) => m.id === id) ?? null;
          },
          [Symbol.iterator]() {
            return modulesArr[Symbol.iterator]();
          }
        },
        actors: actorsColl,
        packs: {
          contents: [
            {
              collection: 'dnd5e.spells24',
              metadata: { id: 'dnd5e.spells24', type: 'Item', label: 'Spells', packageName: 'dnd5e' },
              visible: true,
              index: { size: 1 },
              async getIndex() {
                return { contents: [{ _id: 'pack-fireball', name: 'Fireball', type: 'spell' }] };
              },
              async getDocument(docId: string) {
                return packDocs[docId] ?? null;
              }
            },
            {
              collection: 'world.gm-secret-items',
              metadata: { id: 'world.gm-secret-items', type: 'Item', label: 'GM Secrets', packageName: 'world' },
              visible: false,
              index: { size: 1 },
              async getIndex() {
                return { contents: [{ _id: 'pack-fireball', name: 'Fireball', type: 'spell' }] };
              },
              async getDocument(docId: string) {
                return packDocs[docId] ?? null;
              }
            },
            {
              collection: 'dnd5e.monsters',
              metadata: { id: 'dnd5e.monsters', type: 'Actor', label: 'Monsters', packageName: 'dnd5e' },
              visible: true,
              index: { size: 0 },
              async getIndex() {
                return { contents: [] };
              },
              async getDocument() {
                return null;
              }
            }
          ],
          get(id: string) {
            return this.contents.find((p: { collection: string }) => p.collection === id) ?? null;
          }
        },
        combat: null
      }
    }
  };
  return state;
}

async function startFakeCdp(state: ReturnType<typeof createFakeFoundryState>) {
  const server = http.createServer((req, res) => {
    if (req.url === '/json' || req.url === '/json/list') {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'page-1',
            type: 'page',
            title: 'Foundry Virtual Tabletop',
            url: state.tabUrl,
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/page-1`
          }
        ])
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');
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

    let buffer: Buffer = Buffer.alloc(0);
    socket.on('data', async (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const { frames, rest } = decodeWsFrames(buffer);
      buffer = Buffer.from(rest);
      for (const f of frames) {
        if (f.opcode === 8) {
          socket.end();
          return;
        }
        if (f.opcode !== 1) continue;
        const msg = JSON.parse(f.text) as { id: number; method: string; params?: Record<string, unknown> };
        if (msg.method === 'Runtime.evaluate') {
          const expr = String(msg.params?.expression ?? '');
          try {
            const ctx = vm.createContext({ ...state.sandbox, globalThis: state.sandbox });
            const val = await vm.runInContext(expr, ctx);
            socket.write(encodeWsFrame(JSON.stringify({ id: msg.id, result: { result: { type: 'object', value: val } } })));
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            socket.write(
              encodeWsFrame(
                JSON.stringify({
                  id: msg.id,
                  result: { exceptionDetails: { text: errMsg, exception: { description: errMsg } } }
                })
              )
            );
          }
        } else {
          socket.write(encodeWsFrame(JSON.stringify({ id: msg.id, result: {} })));
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return { server, port };
}

async function runCli(
  binPath: string,
  args: string[],
  envExtra: Record<string, string> = {}
): Promise<{ code: number; stdout: string; stderr: string; out: string }> {
  return await new Promise((resolve) => {
    const child = spawn(process.execPath, [binPath, ...args], {
      env: { ...process.env, ...envExtra },
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString('utf8'); });
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr, out: stdout + stderr }));
  });
}

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${name} :: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Start fake CDP + fake rules HTTP server
const state = createFakeFoundryState();
const cdp = await startFakeCdp(state);

const rulesServer = http.createServer((req, res) => {
  if (req.url?.startsWith('/api/content/42')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ title: '圣武士', path: 'topics/paladin.htm', content: '至圣斩Divine Smite：命中时造成额外光耀伤害。' }));
    return;
  }
  if (req.url?.startsWith('/api/search')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ total: 1, results: [{ index: 42, title: '圣武士', path: 'topics/paladin.htm', preview: '至圣斩Divine Smite' }] }));
    return;
  }
  res.writeHead(404);
  res.end();
});
await new Promise<void>((resolve) => rulesServer.listen(0, '127.0.0.1', () => resolve()));
const rulesPort = (rulesServer.address() as { port: number }).port;

// Create fake corpus data.js & actor export JSON
const fakeDataJs = path.join(tmpDir, 'data.js');
fs.writeFileSync(
  fakeDataJs,
  `var contents = new Array(
    "护盾术Shield 一环 防护 反应 护盾术Shield：当你被攻击命中时使用反应获得+5 AC。 护盾术Shield",
    "5E万法大全",
    "topics/速查/法术速查/5E万法大全.html",
    "盾牌Shield 护甲 AC+2 盾牌Shield 需要单手握持。 盾牌Shield",
    "护甲与盾牌装备",
    "topics/装备/护甲.html",
    "至圣斩Divine Smite：当你用近战武器命中时，可以消耗法术位造成额外光耀伤害。 至圣斩Divine Smite｜圣疗Lay on Hands",
    "圣武士职业",
    "topics/玩家手册2024/角色职业/圣武士.htm"
  );`,
  'utf8'
);

const origActorJson = path.join(tmpDir, 'fvtt-Actor-paladin.json');
fs.writeFileSync(
  origActorJson,
  JSON.stringify(
    {
      _id: 'actor123',
      name: 'Sir Test',
      items: [
        {
          _id: 'c1',
          type: 'class',
          name: 'Paladin',
          flags: { plutonium: { source: 'XPHB' } },
          system: { identifier: 'paladin', levels: 5, advancement: [{ _id: 'a1', title: 'HP', value: 10 }] }
        },
        {
          _id: 's1',
          type: 'spell',
          name: 'Shield',
          flags: {},
          system: { description: { value: '<p>An invisible barrier of magical force appears.</p>' } }
        },
        {
          _id: 'e1',
          type: 'equipment',
          name: 'Shield',
          flags: {},
          system: { description: { value: '<p>A wooden or metal shield increases AC by 2.</p>' } }
        },
        {
          _id: 'f1',
          type: 'feat',
          name: 'Divine Smite',
          flags: {},
          system: { description: { value: '<p>Deal extra radiant damage on a melee hit.</p>' } }
        }
      ]
    },
    null,
    2
  ),
  'utf8'
);

const wsGm = path.join(tmpDir, 'ws-gm');
const wsPl = path.join(tmpDir, 'ws-pl');
fs.mkdirSync(wsGm, { recursive: true });
fs.mkdirSync(wsPl, { recursive: true });
const cfgGm = path.join(wsGm, '.fvtt-assistant.json');
const cfgPl = path.join(wsPl, '.fvtt-assistant.json');
fs.writeFileSync(
  cfgGm,
  JSON.stringify({ targetUrl: 'http://127.0.0.1:30000/game', cdpPort: cdp.port, profile: 'foundry', mode: 'gm' }),
  'utf8'
);
fs.writeFileSync(
  cfgPl,
  JSON.stringify({ targetUrl: 'http://127.0.0.1:30000/game', cdpPort: cdp.port, profile: 'foundry', mode: 'pl' }),
  'utf8'
);

try {
  // ---- E1: fvtt check (native CDP, zero arcanedesk-cli) ----
  await test('E1a fvtt check --local-only --json 离线通过', async () => {
    const r = await runCli(FVTT_BIN, ['check', '--config', cfgGm, '--local-only', '--json']);
    assert.equal(r.code, 0, r.out);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.equal(j.config.mode, 'gm');
  });

  await test('E1b fvtt check 原生 CDP GM 体检通过（含模块清单）', async () => {
    state.tabUrl = 'http://127.0.0.1:30000/game';
    state.user = { id: 'u-gm', name: 'GMUser', isGM: true };
    const r = await runCli(FVTT_BIN, ['check', '--config', cfgGm, '--json']);
    assert.equal(r.code, 0, r.out);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.ok(j.results.some((x: { area: string; status: string }) => x.area === '账号' && x.status === 'PASS'));
    assert.ok(j.results.some((x: { area: string; detail: string }) => x.area === '模块清单' && x.detail.includes('plutonium')));
  });

  await test('E1c fvtt check 原生 CDP PL 模式发现 GM 账号强制 FAIL', async () => {
    state.user = { id: 'u-gm', name: 'GMUser', isGM: true };
    const r = await runCli(FVTT_BIN, ['check', '--config', cfgPl, '--json']);
    assert.equal(r.code, 1, r.out);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, false);
    assert.ok(j.results.some((x: { area: string; status: string }) => x.area === '账号' && x.status === 'FAIL'));
  });

  await test('E1d fvtt check 原生 CDP PL 模式非 GM 账号通过并列出拥有 Actor', async () => {
    state.user = { id: 'u-pl', name: 'PlayerOne', isGM: false };
    const r = await runCli(FVTT_BIN, ['check', '--config', cfgPl, '--json']);
    assert.equal(r.code, 0, r.out);
    const j = JSON.parse(r.stdout);
    assert.equal(j.ok, true);
    assert.ok(j.results.some((x: { area: string; detail: string }) => x.area === 'PL 角色' && x.detail.includes('艾拉')));
  });

  await test('E1e fvtt check 停在 /join 登录页报 FAIL', async () => {
    state.tabUrl = 'http://127.0.0.1:30000/join';
    const r = await runCli(FVTT_BIN, ['check', '--config', cfgGm, '--json']);
    assert.equal(r.code, 1, r.out);
    const j = JSON.parse(r.stdout);
    assert.ok(j.results.some((x: { area: string; detail: string }) => x.area === 'CDP' && x.detail.includes('登录页')));
    state.tabUrl = 'http://127.0.0.1:30000/game';
    state.user = { id: 'u-gm', name: 'GMUser', isGM: true };
  });

  // ---- E2: fvtt launch & fvtt onboard ----
  await test('E2a fvtt launch --dry-run 区分 GM/PL 独立 profile 且绑定 127.0.0.1', async () => {
    const fakeChrome = path.join(tmpDir, 'fake-chrome.exe');
    fs.writeFileSync(fakeChrome, '');
    const rGm = await runCli(FVTT_BIN, ['launch', '--config', cfgGm, '--chrome', fakeChrome, '--dry-run', '--json']);
    assert.equal(rGm.code, 0, rGm.out);
    const jGm = JSON.parse(rGm.stdout);
    assert.ok(jGm.userDataDir.endsWith('chrome-profile'));
    assert.ok(jGm.args.includes('--remote-debugging-address=127.0.0.1'));

    const rPl = await runCli(FVTT_BIN, ['launch', '--config', cfgPl, '--chrome', fakeChrome, '--dry-run', '--json']);
    assert.equal(rPl.code, 0, rPl.out);
    const jPl = JSON.parse(rPl.stdout);
    assert.ok(jPl.userDataDir.endsWith('chrome-profile-pl'));
  });

  await test('E2b fvtt onboard --no-launch --no-wait --skip-install 写出配置', async () => {
    const wsNew = path.join(tmpDir, 'ws-onboard');
    const r = await runCli(FVTT_BIN, [
      'onboard',
      '--workspace', wsNew,
      '--mode', 'pl',
      '--target-url', 'https://fvtt.example.com/game',
      '--port', '9444',
      '--no-launch',
      '--no-wait',
      '--skip-install'
    ]);
    assert.equal(r.code, 0, r.out);
    const written = JSON.parse(fs.readFileSync(path.join(wsNew, '.fvtt-assistant.json'), 'utf8'));
    assert.equal(written.mode, 'pl');
    assert.equal(written.cdpPort, 9444);
    assert.equal(written.targetUrl, 'https://fvtt.example.com/game');
  });

  // ---- E3: rules (--local & --content) & effect templates ----
  await test('E3a fvtt-dm rules --local 与 HTTP --content 均可用', async () => {
    const rLocal = await runCli(FVTT_DM_BIN, ['rules', '至圣斩', '--local', '--data', fakeDataJs, '--json']);
    assert.equal(rLocal.code, 0, rLocal.out);
    const jLocal = JSON.parse(rLocal.stdout);
    assert.equal(jLocal.mode, 'local');
    assert.ok(jLocal.hits.length >= 1);

    const rHttp = await runCli(FVTT_DM_BIN, ['rules', '--content', '42', '--url', `http://127.0.0.1:${rulesPort}`, '--json']);
    assert.equal(rHttp.code, 0, rHttp.out);
    const jHttp = JSON.parse(rHttp.stdout);
    assert.equal(jHttp.title, '圣武士');
    assert.ok(jHttp.content.includes('Divine Smite'));
  });

  await test('E3b fvtt-dm effect templates 列出 5 个内置模板（含 1Attack 劣势）', async () => {
    const r = await runCli(FVTT_DM_BIN, ['effect', 'templates', '--output-json']);
    assert.equal(r.code, 0, r.out);
    const j = JSON.parse(r.stdout);
    assert.equal(j.templates.length, 5);
    assert.ok(j.templates.some((t: { name: string }) => t.name === 'disadvantage-attack-1attack'));
  });

  // ---- E4: fvtt-dm plutonium ----
  await test('E4 fvtt-dm plutonium candidates / statblock / import(含 dry-run 与去重)', async () => {
    const rCand = await runCli(FVTT_DM_BIN, ['plutonium', 'candidates', '--min-cr', '2', '--max-cr', '5', '--config', cfgGm, '--json']);
    assert.equal(rCand.code, 0, rCand.out);
    const jCand = JSON.parse(rCand.stdout);
    assert.equal(jCand.count, 2);

    const rStat = await runCli(FVTT_DM_BIN, ['plutonium', 'statblock', '--names', 'Werebear', '--config', cfgGm]);
    assert.equal(rStat.code, 0, rStat.out);
    assert.ok(rStat.stdout.includes('Werebear') && rStat.stdout.includes('命中+7'));

    const rDry = await runCli(FVTT_DM_BIN, ['plutonium', 'import', '--names', 'Werebear', '--dry-run', '--config', cfgGm, '--json']);
    assert.equal(rDry.code, 0, rDry.out);
    assert.ok(JSON.parse(rDry.stdout).results[0].planned);

    const rImp1 = await runCli(FVTT_DM_BIN, ['plutonium', 'import', '--names', 'Werebear', '--config', cfgGm, '--json']);
    assert.equal(rImp1.code, 0, rImp1.out);
    assert.equal(JSON.parse(rImp1.stdout).results[0].created.length, 1);

    const rImp2 = await runCli(FVTT_DM_BIN, ['plutonium', 'import', '--names', 'Werebear', '--config', cfgGm, '--json']);
    assert.equal(rImp2.code, 0, rImp2.out);
    assert.ok(JSON.parse(rImp2.stdout).results[0].skipped.includes('already exists'));
  });

  // ---- E5: fvtt translate ----
  await test('E5a fvtt translate lookup 同名不同义（法术 Shield=护盾术 vs 装备 Shield=盾牌）', async () => {
    const rSpell = await runCli(FVTT_BIN, ['translate', 'lookup', '--spell', '--brief', '--data', fakeDataJs, 'Shield']);
    assert.equal(rSpell.code, 0, rSpell.out);
    assert.ok(rSpell.stdout.includes('护盾术'), rSpell.stdout);

    const rEq = await runCli(FVTT_BIN, ['translate', 'lookup', '--type', 'equipment', '--brief', '--data', fakeDataJs, 'Shield']);
    assert.equal(rEq.code, 0, rEq.out);
    assert.ok(rEq.stdout.includes('盾牌'), rEq.stdout);
  });

  await test('E5b fvtt translate extract -> apply -> compare 完整闭环 + 红线拦截', async () => {
    const todoFile = path.join(tmpDir, 'paladin.todo.json');
    const cnFile = path.join(tmpDir, 'paladin.CN.json');

    const rExt = await runCli(FVTT_BIN, ['translate', 'extract', origActorJson, '-o', todoFile, '--data', fakeDataJs]);
    assert.equal(rExt.code, 0, rExt.out);
    const todo = JSON.parse(fs.readFileSync(todoFile, 'utf8'));
    assert.equal(todo.items.length, 3); // class 被锁定不抽出
    assert.equal(todo.items.find((x: { id: string }) => x.id === 's1').name_zh, '护盾术');
    assert.equal(todo.items.find((x: { id: string }) => x.id === 'e1').name_zh, '盾牌');
    assert.equal(todo.items.find((x: { id: string }) => x.id === 'f1').name_zh, '至圣斩');

    const rApp = await runCli(FVTT_BIN, ['translate', 'apply', origActorJson, todoFile, '-o', cnFile]);
    assert.equal(rApp.code, 0, rApp.out);

    const rCmp = await runCli(FVTT_BIN, ['translate', 'compare', origActorJson, cnFile, '--json']);
    assert.equal(rCmp.code, 0, rCmp.out);
    const jCmp = JSON.parse(rCmp.stdout);
    assert.equal(jCmp.ok, true);
    assert.equal(jCmp.renamed.length, 3);

    // 破坏职业名，应触发红线报错
    const brokenFile = path.join(tmpDir, 'paladin.BROKEN.json');
    const broken = JSON.parse(fs.readFileSync(cnFile, 'utf8'));
    broken.items[0].name = '圣武士';
    fs.writeFileSync(brokenFile, JSON.stringify(broken), 'utf8');
    const rBad = await runCli(FVTT_BIN, ['translate', 'compare', origActorJson, brokenFile, '--json']);
    assert.equal(rBad.code, 1, rBad.out);
    assert.ok(JSON.parse(rBad.stdout).errors.some((e: string) => e.includes('红线')));
  });

  await test('E5c fvtt translate passage 与 glossary', async () => {
    const rPas = await runCli(FVTT_BIN, ['translate', 'passage', 'Divine Smite', '--data', fakeDataJs, '--json']);
    assert.equal(rPas.code, 0, rPas.out);
    assert.ok(JSON.parse(rPas.stdout).passage.includes('光耀伤害'));

    const rGlo = await runCli(FVTT_BIN, ['translate', 'glossary', '--json']);
    assert.equal(rGlo.code, 0, rGlo.out);
    assert.ok(JSON.parse(rGlo.stdout).glossary);
  });

  // ---- E6: Shared fvtt actor + Mode Policy Gate ----
  await test('E6a PL 模式下 fvtt actor 严格隔离非拥有卡与 GM 专属操作，允许维护本人角色卡与合集导入', async () => {
    state.user = { id: 'u-pl', name: 'PlayerOne', isGM: false };

    const rList = await runCli(FVTT_BIN, ['actor', 'list', '--config', cfgPl]);
    assert.equal(rList.code, 0, rList.out);
    assert.ok(rList.stdout.includes('艾拉') && !rList.stdout.includes('地精斥候'), rList.stdout);

    // 严禁改权限/系统路径
    const rBadSet = await runCli(FVTT_BIN, ['actor', 'set', '--actor', 'act-pc', '--set', 'ownership.default=3', '--apply', '--config', cfgPl]);
    assert.notEqual(rBadSet.code, 0);
    assert.ok(rBadSet.out.includes('PL_FIELD_NOT_ALLOWED'), rBadSet.out);

    // 允许维护自己拥有角色卡的数值与法术/物品（从玩家可见 Item 合集复制 + 自动备份删除）
    const rCopyPl = await runCli(FVTT_BIN, [
      'actor', 'item', 'copy', '--actor', 'act-pc', '--pack', 'dnd5e.spells24', '--entry-name', 'Fireball', '--config', cfgPl, '--json'
    ]);
    assert.equal(rCopyPl.code, 0, rCopyPl.out);
    const plCopiedId = JSON.parse(rCopyPl.stdout).created.id;
    assert.ok(plCopiedId);

    const rDelPl = await runCli(FVTT_BIN, [
      'actor', 'item', 'delete', '--actor', 'act-pc', '--item', plCopiedId, '--config', cfgPl, '--json'
    ]);
    assert.equal(rDelPl.code, 0, rDelPl.out);
    assert.equal(JSON.parse(rDelPl.stdout).verifiedGone, true);

    // 严禁操作非本人拥有的 Actor
    const rOtherCopy = await runCli(FVTT_BIN, [
      'actor', 'item', 'copy', '--actor', 'act-npc', '--pack', 'dnd5e.spells24', '--entry-name', 'Fireball', '--config', cfgPl
    ]);
    assert.notEqual(rOtherCopy.code, 0);
    assert.ok(rOtherCopy.out.includes('PL_ACTOR_NOT_FOUND_OR_NOT_OWNED'), rOtherCopy.out);

    // 严禁读取隐藏合集与非 Item 合集
    const rHiddenPack = await runCli(FVTT_BIN, [
      'actor', 'item', 'copy', '--actor', 'act-pc', '--pack', 'world.gm-secret-items', '--entry-name', 'Fireball', '--config', cfgPl
    ]);
    assert.notEqual(rHiddenPack.code, 0);
    assert.ok(rHiddenPack.out.includes('PL_PACK_HIDDEN'), rHiddenPack.out);

    const rMonsterPack = await runCli(FVTT_BIN, [
      'actor', 'item', 'copy', '--actor', 'act-pc', '--pack', 'dnd5e.monsters', '--entry-name', 'Dragon', '--config', cfgPl
    ]);
    assert.notEqual(rMonsterPack.code, 0);
    assert.ok(rMonsterPack.out.includes('PL_PACK_FORBIDDEN'), rMonsterPack.out);

    // 世界级建卡与传图仍为 GM 专属
    const rCreate = await runCli(FVTT_BIN, ['actor', 'create', '--name', 'Cheat', '--config', cfgPl]);
    assert.notEqual(rCreate.code, 0);
    assert.ok(rCreate.out.includes('PL_MODE_BLOCKED'), rCreate.out);

    const rSetTok = await runCli(FVTT_BIN, ['actor', 'set-token', '--actor', 'act-pc', '--token-path', pngPath, '--config', cfgPl]);
    assert.notEqual(rSetTok.code, 0);
    assert.ok(rSetTok.out.includes('PL_MODE_BLOCKED'), rSetTok.out);
  });

  await test('E6b DM 模式下 fvtt actor set / item CRUD（copy/create/backup/delete + 回读）', async () => {
    state.user = { id: 'u-gm', name: 'GMUser', isGM: true };

    // set dry-run then apply
    const rDry = await runCli(FVTT_BIN, ['actor', 'set', '--actor', 'act-npc', '--set', 'system.attributes.hp.value=5', '--config', cfgGm, '--json']);
    assert.equal(rDry.code, 0, rDry.out);
    assert.equal(JSON.parse(rDry.stdout).dryRun, true);

    const rApp = await runCli(FVTT_BIN, ['actor', 'set', '--actor', 'act-npc', '--set', 'system.attributes.hp.value=5', '--apply', '--config', cfgGm, '--json']);
    assert.equal(rApp.code, 0, rApp.out);
    assert.equal(JSON.parse(rApp.stdout).after['system.attributes.hp.value'], 5);

    // item copy from compendium
    const rCopy = await runCli(FVTT_BIN, [
      'actor', 'item', 'copy', '--actor', 'act-npc', '--pack', 'dnd5e.spells24', '--entry-name', 'Fireball', '--config', cfgGm, '--json'
    ]);
    assert.equal(rCopy.code, 0, rCopy.out);
    const newId = JSON.parse(rCopy.stdout).created.id;
    assert.ok(newId);

    // item backup
    const backupFile = path.join(tmpDir, 'item-bak.json');
    const rBak = await runCli(FVTT_BIN, ['actor', 'item', 'backup', '--actor', 'act-npc', '--item', newId, '--out', backupFile, '--config', cfgGm]);
    assert.equal(rBak.code, 0, rBak.out);
    assert.ok(fs.existsSync(backupFile));

    // item delete (creates rollback backup & verifies gone)
    const rDel = await runCli(FVTT_BIN, ['actor', 'item', 'delete', '--actor', 'act-npc', '--item', newId, '--config', cfgGm, '--json']);
    assert.equal(rDel.code, 0, rDel.out);
    const jDel = JSON.parse(rDel.stdout);
    assert.equal(jDel.verifiedGone, true);
    assert.ok(fs.existsSync(jDel.backupPath));
  });

  await test('E6c DM 模式下 fvtt actor create（dry-run 落盘 -> --apply 原生 CDP 创建 + 幂等防重）与 set-token', async () => {
    state.user = { id: 'u-gm', name: 'GMUser', isGM: true };
    const reqId = 'test-req-unique-001';

    const rPlan = await runCli(FVTT_BIN, [
      'actor', 'create', '--name', '蓝鳞半龙', '--token-path', pngPath, '--request-id', reqId, '--config', cfgGm, '--json'
    ]);
    assert.equal(rPlan.code, 0, rPlan.out);
    const jPlan = JSON.parse(rPlan.stdout);
    assert.equal(jPlan.dryRun, true);
    assert.ok(fs.existsSync(jPlan.outPath));

    const rApply = await runCli(FVTT_BIN, [
      'actor', 'create', '--name', '蓝鳞半龙', '--token-path', pngPath, '--request-id', reqId, '--apply', '--config', cfgGm, '--json'
    ]);
    assert.equal(rApply.code, 0, rApply.out);
    const jApply = JSON.parse(rApply.stdout);
    assert.equal(jApply.status, 'completed');
    assert.ok(jApply.uploadedImgPath.endsWith('.png'));

    // 幂等重放：相同 requestId 不重复建卡
    const rDup = await runCli(FVTT_BIN, [
      'actor', 'create', '--name', '蓝鳞半龙', '--request-id', reqId, '--apply', '--config', cfgGm, '--json'
    ]);
    assert.equal(rDup.code, 0, rDup.out);
    assert.equal(JSON.parse(rDup.stdout).status, 'already_exists_request_id');

    // set-token dry-run & live
    const rTokDry = await runCli(FVTT_BIN, ['actor', 'set-token', '--actor', 'act-npc', '--token-path', pngPath, '--dry-run', '--config', cfgGm, '--json']);
    assert.equal(rTokDry.code, 0, rTokDry.out);
    assert.equal(JSON.parse(rTokDry.stdout).dryRun, true);

    const rTokLive = await runCli(FVTT_BIN, ['actor', 'set-token', '--actor', 'act-npc', '--token-path', pngPath, '--config', cfgGm, '--json']);
    assert.equal(rTokLive.code, 0, rTokLive.out);
    const jTok = JSON.parse(rTokLive.stdout);
    assert.equal(jTok.ok, true);
    assert.ok(jTok.prototypeTokenSrc.endsWith('.png'));
  });
} finally {
  cdp.server.close();
  rulesServer.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log(`=== EXTENDED CLI SELFTEST ${passed} passed, ${failed} failed, total ${passed + failed} ===`);
if (failed > 0) process.exit(1);
