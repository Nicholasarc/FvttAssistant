#!/usr/bin/env node
// DM 侧薄 CLI + 顶层模式选择 端到端离线回归（真实 HTTP+WS Fake CDP 原生战斗引擎 + mock 规则 HTTP 服务）
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeDmCdpServer } from './fake-dm-cdp-server.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, '..', '..');
const FVTT_ROOT_BIN = path.join(REPO_ROOT, 'cli', 'bin', 'fvtt.ts');
const FVTT_DM_BIN = path.join(REPO_ROOT, 'cli', 'bin', 'fvtt-dm.ts');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fvtt-dm-cli-test-'));
const statePath = path.join(tmpDir, 'state.json');
const wsDir = path.join(tmpDir, 'ws');
fs.mkdirSync(wsDir, { recursive: true });
const cfgPath = path.join(wsDir, '.fvtt-assistant.json');

function buildInitialState() {
  return {
    ready: true,
    user: { id: 'u-gm', name: 'DungeonMaster', isGM: true },
    world: { id: 'w-test', title: 'Test World' },
    system: { id: 'dnd5e', version: '5.3.3' },
    scene: {
      id: 'sc-1',
      name: 'Battlefield',
      gridType: 1,
      gridSize: 100,
      gridDistance: 5,
      rect: { x: 0, y: 0, width: 3000, height: 3000 }
    },
    viewedCombatId: 'cmb-1',
    dialogs: [],
    templates: [],
    journals: [],
    messages: [],
    combats: [
      {
        id: 'cmb-1',
        sceneId: 'sc-1',
        active: true,
        started: true,
        round: 2,
        turn: 0,
        combatants: [
          { id: 'cb-0', tokenId: 'tok-gob1', actorId: 'act-gob1', name: 'Goblin 1', defeated: false, initiative: 18 },
          { id: 'cb-1', tokenId: 'tok-hero', actorId: 'act-hero', name: 'Hero', defeated: false, initiative: 15 },
          { id: 'cb-2', tokenId: 'tok-gob2', actorId: 'act-gob2', name: 'Goblin 2', defeated: false, initiative: 12 },
          { id: 'cb-3', tokenId: 'tok-mage', actorId: 'act-mage', name: 'Mage', defeated: false, initiative: 10 }
        ],
        flags: {}
      }
    ],
    tokens: [
      { id: 'tok-gob1', actorId: 'act-gob1', name: 'Goblin 1', actorLink: false, disposition: -1, x: 200, y: 200, width: 1, height: 1, elevation: 0 },
      { id: 'tok-hero', actorId: 'act-hero', name: 'Hero', actorLink: true, disposition: 1, x: 300, y: 200, width: 1, height: 1, elevation: 0 },
      { id: 'tok-gob2', actorId: 'act-gob2', name: 'Goblin 2', actorLink: false, disposition: -1, x: 500, y: 200, width: 1, height: 1, elevation: 0 },
      { id: 'tok-mage', actorId: 'act-mage', name: 'Mage', actorLink: false, disposition: 1, x: 200, y: 500, width: 1, height: 1, elevation: 0 }
    ],
    actors: {
      'act-gob1': {
        id: 'act-gob1',
        name: 'Goblin 1',
        type: 'npc',
        hp: { value: 12, max: 12, temp: 0 },
        ac: { value: 15 },
        movement: { walk: 30 },
        abilities: { dex: { save: { value: 2 } } },
        statuses: [],
        spells: {},
        flags: { 'midi-qol': { actions: { action: true }, bonusUsed: true } },
        items: [
          {
            id: 'it-scim',
            name: 'Scimitar',
            type: 'weapon',
            damage: { base: { number: 1, denomination: 6, bonus: '2', types: ['slashing'] } },
            activities: [
              {
                _id: 'act-scim-atk',
                name: 'Attack',
                type: 'attack',
                activation: { type: 'action', value: 1 },
                damage: { includeBase: true, parts: [] },
                inputContract: { mode: 'selected-targets', execution: 'immediate' }
              }
            ]
          },
          {
            id: 'it-pack',
            name: 'Pack Tactics',
            type: 'feat',
            activities: []
          },
          {
            id: 'it-leg',
            name: 'Legendary Resistance (3/Day)',
            type: 'feat',
            description: 'Legendary Action Uses: 3',
            uses: { max: 3, spent: 0, label: '3/Day' },
            activities: []
          }
        ]
      },
      'act-hero': {
        id: 'act-hero',
        name: 'Hero',
        type: 'character',
        hp: { value: 30, max: 30, temp: 0 },
        ac: { value: 18 },
        movement: { walk: 30 },
        abilities: { dex: { save: { value: 1 } } },
        death: { success: 0, failure: 0 },
        statuses: [],
        spells: { spell1: { value: 3, max: 3 } },
        items: [
          {
            id: 'it-sword',
            name: 'Longsword',
            type: 'weapon',
            activities: [
              {
                _id: 'act-sword-atk',
                name: 'Slash',
                type: 'attack',
                activation: { type: 'action', value: 1 },
                damage: { parts: [] }, // 故意缺伤害，触发 Audit CHECK_DAMAGE
                inputContract: { mode: 'selected-targets', execution: 'immediate' }
              }
            ]
          },
          {
            id: 'it-loh',
            name: '圣疗',
            type: 'feat',
            uses: { max: 25, spent: 0 },
            activities: []
          }
        ]
      },
      'act-gob2': {
        id: 'act-gob2',
        name: 'Goblin 2',
        type: 'npc',
        hp: { value: 10, max: 10, temp: 0 },
        ac: { value: 14 },
        movement: { walk: 30 },
        abilities: { dex: { save: { value: 1 } } },
        statuses: [],
        spells: {},
        items: [
          {
            id: 'it-ray',
            name: 'Prismatic Ray',
            type: 'spell',
            activities: [
              {
                _id: 'act-ray-save',
                name: 'Save',
                type: 'save',
                activation: { type: 'action', value: 1 },
                damage: { parts: [{ number: 3, denomination: 6, bonus: '', types: [] }] }, // 故意缺类型，触发 CHECK_TYPE
                inputContract: { mode: 'selected-targets', execution: 'immediate' }
              }
            ]
          }
        ]
      },
      'act-mage': {
        id: 'act-mage',
        name: 'Mage',
        type: 'character',
        hp: { value: 22, max: 22, temp: 0 },
        ac: { value: 13 },
        movement: { walk: 30 },
        abilities: { dex: { save: { value: 2 } } },
        death: { success: 0, failure: 0 },
        statuses: [],
        spells: { spell1: { value: 4, max: 4 }, spell3: { value: 2, max: 2 } },
        items: [
          {
            id: 'it-fb',
            name: 'Fireball',
            type: 'spell',
            activities: [
              {
                _id: 'act-fb-save',
                name: 'Cast',
                type: 'save',
                activation: { type: 'action', value: 1 },
                save: { ability: ['dex'], dc: { value: 15 } },
                damage: { onSave: 'half', parts: [{ number: 8, denomination: 6, bonus: '', types: ['fire'] }] },
                target: { template: { type: 'sphere', size: 20, count: 1 } },
                inputContract: { mode: 'placed-template', execution: 'wait-for-human' }
              }
            ]
          }
        ]
      }
    }
  };
}

let cdpPort = 0;
let rulesPort = 0;

function writeConfig(mode = 'gm') {
  fs.writeFileSync(
    cfgPath,
    JSON.stringify(
      {
        mode,
        targetUrl: 'http://127.0.0.1:30000/game',
        cdpPort,
        profile: 'foundry',
        stateDir: '.fvtt-assistant/state',
        ledgerDir: '.fvtt-assistant/battles'
      },
      null,
      2
    ),
    'utf8'
  );
}

function resetState(mutator?: (s: ReturnType<typeof buildInitialState>) => void) {
  fs.rmSync(path.join(wsDir, '.fvtt-assistant', 'battles'), { recursive: true, force: true });
  const s = buildInitialState();
  if (mutator) mutator(s);
  fs.writeFileSync(statePath, JSON.stringify(s, null, 2), 'utf8');
}

function runNode(
  entry: string,
  args: string[],
  options: { env?: Record<string, string | undefined>; stdin?: string; timeoutMs?: number } = {}
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      FVTT_ASSISTANT_CONFIG: cfgPath,
      DM_TEST_STATE_PATH: statePath,
      FVTT_RULES_URL: `http://127.0.0.1:${rulesPort}`
    };
    delete childEnv.FVTT_MODE;
    if (options.env) {
      for (const [k, v] of Object.entries(options.env)) {
        if (v === undefined) delete childEnv[k];
        else childEnv[k] = v;
      }
    }

    const child = spawn(process.execPath, [entry, ...args], {
      cwd: wsDir,
      env: childEnv,
      windowsHide: true
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new Error(`Timeout running ${path.basename(entry)} ${args.join(' ')}`));
    }, options.timeoutMs ?? 20000);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => { stdout += d; });
    child.stderr.on('data', (d: string) => { stderr += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
    if (options.stdin !== undefined) {
      child.stdin.write(options.stdin);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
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
    console.error(`[FAIL] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const cdpServer = new FakeDmCdpServer(statePath);
const rulesServer = http.createServer((req, res) => {
  const u = new URL(req.url || '/', 'http://127.0.0.1');
  if (u.pathname === '/api/search') {
    const kw = u.searchParams.get('keyword') || '';
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        total: 1,
        results: [
          {
            title: `规则：${kw}`,
            index: 42,
            path: 'PHB/Combat/Cover',
            preview: `关于 ${kw} 的简明摘要`,
            content: `关于 ${kw} 的完整规则正文内容`
          }
        ]
      })
    );
    return;
  }
  res.writeHead(404);
  res.end();
});

try {
  resetState();
  cdpPort = await cdpServer.start();
  await new Promise<void>((resolve) => {
    rulesServer.listen(0, '127.0.0.1', () => {
      rulesPort = (rulesServer.address() as { port: number }).port;
      resolve();
    });
  });
  writeConfig('gm');

  // ==================== M1~M5 顶层 mode 选择 ====================
  await test('M1 fvtt mode show 读取当前配置模式', async () => {
    writeConfig('gm');
    const r = await runNode(FVTT_ROOT_BIN, ['mode', 'show']);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /mode=gm/);
  });

  await test('M2 fvtt mode pl 切入玩家模式并保留配置其他字段', async () => {
    const r = await runNode(FVTT_ROOT_BIN, ['mode', 'pl']);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /mode=pl/);
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    assert.equal(raw.mode, 'pl');
    assert.equal(raw.cdpPort, cdpPort);
  });

  await test('M3 fvtt mode --interactive 交互菜单输入 2 切入 PL、回车默认 DM', async () => {
    const r1 = await runNode(FVTT_ROOT_BIN, ['mode', '--interactive'], { stdin: '2\n' });
    assert.equal(r1.code, 0);
    assert.match(r1.stdout, /请选择本次进入的模式/);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).mode, 'pl');

    const r2 = await runNode(FVTT_ROOT_BIN, ['mode', '--interactive'], { stdin: '\n' });
    assert.equal(r2.code, 0);
    assert.equal(JSON.parse(fs.readFileSync(cfgPath, 'utf8')).mode, 'gm');
  });

  await test('M4 fvtt mode 非交互无参安全输出当前状态不阻塞', async () => {
    const r = await runNode(FVTT_ROOT_BIN, ['mode', '--json']);
    assert.equal(r.code, 0);
    const parsed = JSON.parse(r.stdout);
    assert.equal(parsed.mode, 'gm');
  });

  await test('M5 fvtt mode 非法参数返回 exit 2', async () => {
    const r = await runNode(FVTT_ROOT_BIN, ['mode', 'invalid-role']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /MODE_INVALID/);
  });

  // ==================== D0 安全隔离与源码一致性 ====================
  await test('D0a mode=pl 时 fvtt-dm 硬拒绝（PL_MODE_BLOCKED）', async () => {
    writeConfig('pl');
    const r = await runNode(FVTT_DM_BIN, ['state', '--quick']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /PL_MODE_BLOCKED/);
    writeConfig('gm');
  });

  await test('D0b 非 GM 账号登录时 fvtt-dm 硬拒绝（DM_REQUIRES_GM）', async () => {
    resetState((s) => { s.user.isGM = false; s.user.name = 'Player1'; });
    const r = await runNode(FVTT_DM_BIN, ['state', '--quick']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /DM_REQUIRES_GM/);
    resetState();
  });

  await test('D0c 根入口 fvtt dm 与 fvtt actor 可用', async () => {
    const r1 = await runNode(FVTT_ROOT_BIN, ['dm', 'state', '--quick']);
    assert.equal(r1.code, 0);
    assert.match(r1.stdout, /BATTLE cmb-1 R2 i0/);
    const r2 = await runNode(FVTT_ROOT_BIN, ['actor', '--help']);
    assert.equal(r2.code, 0);
    assert.match(r2.stdout, /fvtt actor/);
  });

  await test('D0d cli/src/dm/browser 与 actor/browser 核心浏览器脚本完备', async () => {
    for (const rel of [
      ['cli', 'src', 'dm', 'browser', 'session.js'],
      ['cli', 'src', 'dm', 'browser', 'deputy-lib.js'],
      ['cli', 'src', 'dm', 'browser', 'plutonium.js'],
      ['cli', 'src', 'actor', 'browser', 'actor-ops.js']
    ]) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, ...rel)), `missing ${rel.join('/')}`);
    }
  });

  // ==================== D1 state ====================
  await test('D1a state 默认仅测当前行动者到存活目标距离（3次 vs 全量6次）', async () => {
    resetState();
    cdpServer.resetStats();
    const r1 = await runNode(FVTT_DM_BIN, ['state', '--quick']);
    assert.equal(r1.code, 0);
    assert.equal(cdpServer.stats.measurePathCalls, 3);
    assert.equal(cdpServer.stats.wsConnections, 1);

    cdpServer.resetStats();
    const r2 = await runNode(FVTT_DM_BIN, ['state', '--all-distances', '--list-actions']);
    assert.equal(r2.code, 0);
    assert.equal(cdpServer.stats.measurePathCalls, 6);
    assert.equal(cdpServer.stats.wsConnections, 1);
    assert.match(r2.stdout, /ACTOR tok-gob1/);
    assert.match(r2.stdout, /uses=\[Legendary Resistance \(3\/Day\)=3\/3\]/);
    assert.match(r2.stdout, /ACTIONS act:it-scim:act-scim-atk/);
  });

  await test('D1b state --brief 单 WS 紧凑侦查（uses + ActiveEffect + 最近掷骰 + 距）', async () => {
    resetState((s) => {
      s.actors['act-hero'].effects = [
        { id: 'ef-sap', name: '劣势：下一次攻击（1Attack）', disabled: false, statuses: [], changes: [] }
      ];
      s.messages.push({
        id: 'm-recent-1',
        timestamp: Date.now(),
        speaker: { token: 'tok-gob1', alias: 'Goblin 1' },
        flags: {
          'midi-qol': {
            messageType: 'attack',
            d20AttackRoll: 20,
            attackRoll: { total: 24 },
            isHit: true,
            isCritical: true
          }
        },
        rolls: [
          { formula: '1d20 + 4', total: 24 },
          { formula: '2d6 + 2', total: 11 }
        ]
      });
    });
    cdpServer.resetStats();
    const r = await runNode(FVTT_DM_BIN, ['state', '--brief']);
    assert.equal(r.code, 0);
    assert.equal(cdpServer.stats.wsConnections, 1);
    assert.match(r.stdout, /ACTIVE tok-gob1 .*uses=\[Legendary Resistance \(3\/Day\)=3\/3\]/);
    assert.match(r.stdout, /\* FOE  Goblin 1\(tok-gob1\) .* \(2,2\) init=18/);
    assert.match(r.stdout, /  ALLY Hero\(tok-hero\) .* \(3,2\) init=15 dist=5ft .*\{劣势：下一次攻击（1Attack）\}/);
    assert.match(r.stdout, /RECENT Goblin 1: d20=20 total=24 hit=true crit=true dmg=\[2d6 \+ 2=11\]/);
  });

  // ==================== D2 actions / uses ====================
  await test('D2 actions 与 uses 过滤输出', async () => {
    resetState();
    const r1 = await runNode(FVTT_DM_BIN, ['actions', '--token', 'Goblin 1', '--match', 'Scimitar']);
    assert.equal(r1.code, 0);
    assert.match(r1.stdout, /act:it-scim:act-scim-atk/);
    assert.match(r1.stdout, /\(1 actions shown\)/);

    const r2 = await runNode(FVTT_DM_BIN, ['uses', '--token', 'Mage', '--match', 'Fireball']);
    assert.equal(r2.code, 0);
    assert.match(r2.stdout, /Fireball\/Cast\s+itemId=it-fb\s+activityId=act-fb-save/);
  });

  // ==================== D3 session ====================
  await test('D3a session audit 检出 LINKED / CHECK_DAMAGE / CHECK_TYPE / CHECK_ADVANTAGE / dialogs', async () => {
    resetState((s) => { s.dialogs = [{ id: 'dlg1', title: 'Attack Roll' }]; });
    const r = await runNode(FVTT_DM_BIN, ['session', 'audit']);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.world, 'w-test');
    assert.equal(j.sceneId, 'sc-1');
    assert.deepEqual(j.dialogs, ['Attack Roll']);
    const flat = JSON.stringify(j.checks);
    assert.match(flat, /LINKED/);
    assert.match(flat, /CHECK_DAMAGE Longsword/);
    assert.match(flat, /CHECK_TYPE Prismatic Ray/);
    assert.match(flat, /CHECK_ADVANTAGE Pack Tactics/);
  });

  await test('D3b session options 输出排序敌人与集群战术候选', async () => {
    resetState();
    const r = await runNode(FVTT_DM_BIN, ['session', 'options', '--battle-id', 'cmb-1']);
    assert.equal(r.code, 0);
    const j = JSON.parse(r.stdout);
    assert.equal(j.battle, 'cmb-1');
    assert.equal(j.choices[0].id, 'tok-hero');
  });

  await test('D3c session watch -> collect 幂等去重 -> stop -> finish(未授权拦截 & 授权清空) -> report', async () => {
    resetState();
    cdpServer.resetRuntime();
    const w = await runNode(FVTT_DM_BIN, ['session', 'watch', '--battle-id', 'cmb-1', '--world', 'w-test', '--scene', 'sc-1']);
    assert.equal(w.code, 0);

    // 触发一次 HP 变化（manual damage）让观察器采集到事件
    const dmg = await runNode(FVTT_DM_BIN, ['manual', 'damage', '--token', 'tok-hero', '--formula', '1d6', '--damage-type', 'slashing']);
    assert.equal(dmg.code, 0);

    const c1 = await runNode(FVTT_DM_BIN, ['session', 'collect', '--battle-id', 'cmb-1', '--world', 'w-test', '--scene', 'sc-1']);
    assert.equal(c1.code, 0);
    const c2 = await runNode(FVTT_DM_BIN, ['session', 'collect', '--battle-id', 'cmb-1', '--world', 'w-test', '--scene', 'sc-1']);
    assert.equal(c2.code, 0);

    const noConsent = await runNode(FVTT_DM_BIN, ['session', 'finish', '--battle-id', 'cmb-1', '--world', 'w-test', '--scene', 'sc-1']);
    assert.equal(noConsent.code, 2);
    assert.match(noConsent.stderr, /confirm before --apply/);

    const fin = await runNode(FVTT_DM_BIN, ['session', 'finish', '--battle-id', 'cmb-1', '--world', 'w-test', '--scene', 'sc-1', '--apply']);
    assert.equal(fin.code, 0);
    assert.equal(JSON.parse(fin.stdout).removed, 'cmb-1');

    const rep = await runNode(FVTT_DM_BIN, ['session', 'report', '--battle-id', 'cmb-1']);
    assert.equal(rep.code, 0);
    const rj = JSON.parse(rep.stdout);
    assert.ok(rj.observedEvents >= 1);
    const heroStat = rj.tokens.find((x: { token: string }) => x.token === 'tok-hero');
    assert.ok(heroStat && heroStat.hpLost > 0);
  });

  await test('D3d session reset 仅无遭遇时还原独立玩家棋子 + session start 开新遭遇', async () => {
    resetState((s) => {
      s.combats = [];
      s.viewedCombatId = null;
      s.actors['act-mage'].hp.value = 5;
    });
    cdpServer.resetRuntime();
    const res = await runNode(FVTT_DM_BIN, ['session', 'reset', '--tokens', 'tok-mage', '--world', 'w-test', '--scene', 'sc-1', '--apply']);
    assert.equal(res.code, 0);
    assert.equal(cdpServer.readState().actors['act-mage'].hp.value, 22);

    const st = await runNode(FVTT_DM_BIN, ['session', 'start', '--tokens', 'tok-gob1,tok-mage', '--world', 'w-test', '--scene', 'sc-1', '--apply']);
    assert.equal(st.code, 0);
    const sj = JSON.parse(st.stdout);
    assert.equal(sj.count, 2);
    assert.equal(sj.round, 1);
  });

  async function waitForHooks(minCount = 1, maxWaitMs = 5000): Promise<void> {
    const start = Date.now();
    while (cdpServer.getActiveHookCount() < minCount && Date.now() - start < maxWaitMs) {
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  // ==================== D4 watch (Hooks.on) ====================
  await test('D4a watch Hooks.on 实时唤醒 WATCH_MY_TURN 且零残留监听', async () => {
    resetState((s) => { s.combats[0].turn = 1; }); // 当前是 tok-hero
    cdpServer.resetRuntime();
    const p = runNode(FVTT_DM_BIN, ['watch', '--battle-id', 'cmb-1', '--my-tokens', 'tok-gob1', '--timeout', '10', '--chunk-ms', '5000']);
    await waitForHooks(1);
    const st = cdpServer.readState();
    st.combats[0].turn = 0; // 轮到 tok-gob1
    cdpServer.writeState(st);
    cdpServer.emitHook('updateCombat');
    const r = await p;
    assert.equal(r.code, 0);
    assert.match(r.stdout, /WATCH_MY_TURN.*token=tok-gob1.*via=updateCombat/);
    assert.equal(cdpServer.getActiveHookCount(), 0);
  });

  await test('D4b watch createChatMessage / updateChatMessage 实时唤醒 WATCH_TRIGGER 且目标去重', async () => {
    resetState((s) => { s.combats[0].turn = 1; });
    cdpServer.resetRuntime();
    const p = runNode(FVTT_DM_BIN, ['watch', '--battle-id', 'cmb-1', '--my-tokens', 'tok-gob1', '--timeout', '10', '--chunk-ms', '5000']);
    await waitForHooks(1);
    cdpServer.emitHook('updateChatMessage', {
      id: 'm-trig-1',
      timestamp: Date.now() + 50,
      speaker: { alias: 'Hero' },
      flags: {
        'midi-qol': {
          messageType: 'attack',
          targets: ['Scene.sc-1.Token.tok-gob1'],
          hitTargetUuids: ['Scene.sc-1.Token.tok-gob1'],
          isHit: true
        }
      }
    });
    const r = await p;
    assert.equal(r.code, 0);
    assert.match(r.stdout, /WATCH_TRIGGER type=attack speaker=Hero targets=Scene\.sc-1\.Token\.tok-gob1 isHit=true msg=m-trig-1/);
    assert.match(r.stdout, /via=updateChatMessage/);
    assert.equal(cdpServer.getActiveHookCount(), 0);
  });

  await test('D4c watch --standby 新战斗唤醒 + 倒序回退保护 + WS 断连重连', async () => {
    resetState((s) => { s.combats = []; s.viewedCombatId = null; });
    cdpServer.resetRuntime();
    const p = runNode(FVTT_DM_BIN, ['watch', '--standby', '--timeout', '10', '--chunk-ms', '5000']);
    await new Promise((r) => setTimeout(r, 250));
    cdpServer.forceCloseClients(); // 模拟页面重载断连
    await new Promise((r) => setTimeout(r, 400));
    resetState();
    cdpServer.emitHook('createCombat');
    const r = await p;
    assert.equal(r.code, 0);
    assert.match(r.stdout, /WATCH_BATTLE_STARTED battle=cmb-1/);

    // 倒序回退标注 rewound=true
    const r2 = await runNode(FVTT_DM_BIN, [
      'watch',
      '--battle-id', 'cmb-1',
      '--my-tokens', 'tok-gob1',
      '--last-round', '3',
      '--last-turn', '1',
      '--timeout', '5'
    ]);
    assert.equal(r2.code, 0);
    assert.match(r2.stdout, /rewound=true prev=R3:i1/);
  });

  // ==================== D5 ledger ====================
  await test('D5 ledger init/spend/超限拦截/force/sync/reconcile/journal 与本地镜像', async () => {
    resetState();
    const ovFile = path.join(tmpDir, 'ov.json');
    fs.writeFileSync(ovFile, JSON.stringify({ 'tok-gob1': { lair: 1 } }), 'utf8');

    const init = await runNode(FVTT_DM_BIN, ['ledger', 'init', '--overrides-file', ovFile]);
    assert.equal(init.code, 0);
    assert.match(init.stdout, /lair=0\/1/);
    assert.ok(fs.existsSync(path.join(wsDir, '.fvtt-assistant', 'battles', 'cmb-1', 'ledger.json')));
    assert.equal(
      cdpServer.readState().combats?.[0]?.flags?.world?.deputyLedger,
      undefined,
      'DM 账本严禁写入全员可见的 Combat.flags.world.deputyLedger'
    );

    const sp1 = await runNode(FVTT_DM_BIN, ['ledger', 'spend', '--token', 'tok-gob1', '--kind', 'reaction', '--label', 'OA']);
    assert.equal(sp1.code, 0);
    assert.match(sp1.stdout, /rea=1\/1/);

    const sp2 = await runNode(FVTT_DM_BIN, ['ledger', 'spend', '--token', 'tok-gob1', '--kind', 'reaction', '--label', 'OA2']);
    assert.equal(sp2.code, 1);
    assert.match(sp2.stderr, /BUDGET_EXCEEDED/);

    // sync: 0HP NPC → defeated=true
    const st = cdpServer.readState();
    st.actors['act-gob2'].hp.value = 0;
    cdpServer.writeState(st);
    const syn = await runNode(FVTT_DM_BIN, ['ledger', 'sync']);
    assert.equal(syn.code, 0);
    assert.match(syn.stdout, /tok-gob2/);

    // reconcile: 回填 midi flags
    const rec = await runNode(FVTT_DM_BIN, ['ledger', 'reconcile']);
    assert.equal(rec.code, 0);
    assert.match(rec.stdout, /act=1\/1 bon=1\/1/);

    // journal
    const jrn = await runNode(FVTT_DM_BIN, ['ledger', 'journal']);
    assert.equal(jrn.code, 0);
    assert.match(jrn.stdout, /JOURNAL jrn-/);
  });

  // ==================== D6 move ====================
  await test('D6 move 测距/OA候选/困难地形超速拦截/--force/--disengage', async () => {
    resetState();
    // tok-gob1 at (2,2), tok-hero at (3,2) 距离 5ft；移动到 (0,2) 离开 Hero 5ft 威胁区
    const dry = await runNode(FVTT_DM_BIN, ['move', '--token', 'tok-gob1', '--to-col', '0', '--to-row', '2', '--dry-run']);
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /DRYRUN MOVE Goblin 1.*raw=10ft/);
    assert.match(dry.stdout, /OA-CANDIDATE Hero/);

    // 困难地形 x2 走 4 格 = 40ft > 30ft 被拦截
    const over = await runNode(FVTT_DM_BIN, ['move', '--token', 'tok-gob1', '--to-col', '2', '--to-row', '6', '--terrain-multiplier', '2']);
    assert.equal(over.code, 1);
    assert.match(over.stderr, /BUDGET_EXCEEDED/);

    // --disengage 扣附赠且无 OA
    const mv = await runNode(FVTT_DM_BIN, ['move', '--token', 'tok-gob1', '--to-col', '0', '--to-row', '2', '--disengage']);
    assert.equal(mv.code, 0);
    assert.match(mv.stdout, /MOVE Goblin 1.*moved=true/);
    assert.match(mv.stdout, /DISENGAGE/);
    assert.doesNotMatch(mv.stdout, /OA-CANDIDATE/);
  });

  // ==================== D7 action ====================
  await test('D7a action 拒绝 placed-template 并引导至 fvtt-dm template', async () => {
    resetState();
    const r = await runNode(FVTT_DM_BIN, ['action', '--token', 'tok-mage', '--item', 'Fireball']);
    assert.equal(r.code, 3);
    assert.match(r.stdout, /REFUSED placed-template.*fvtt-dm template/);
  });

  await test('D7b action 状态自动转 attackRollMode + completed 扣账 + indeterminate exit 5 + record-only', async () => {
    resetState((s) => { s.actors['act-gob1'].statuses = ['poisoned']; });
    const r = await runNode(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--item', 'Scimitar',
      '--targets', 'tok-hero',
      '--cost', 'reaction'
    ]);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /AUTO-ATTACK-MODE disadvantage: attacker poisoned/);
    assert.match(r.stdout, /USE Scimitar -> completed/);
    assert.match(r.stdout, /rea=1\/1/);

    const stAfter = cdpServer.readState() as { useCalls?: Array<{ attackRollMode?: string }> };
    assert.equal(stAfter.useCalls?.[0]?.attackRollMode, 'disadvantage');

    // indeterminate -> exit 5 且不扣预算
    resetState((s) => { (s as Record<string, unknown>).mockNextUseActionStatus = 'indeterminate'; });
    const ind = await runNode(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--item', 'Scimitar',
      '--targets', 'tok-hero',
      '--cost', 'legendary'
    ]);
    assert.equal(ind.code, 5);
    assert.match(ind.stdout, /INDETERMINATE/);

    // record-only legendaryResistance
    const lr = await runNode(FVTT_DM_BIN, [
      'action',
      '--token', 'tok-gob1',
      '--cost', 'legendaryResistance',
      '--label', '传奇抗性：豁免改为成功'
    ]);
    assert.equal(lr.code, 0);
    assert.match(lr.stdout, /RECORDED \[legendaryResistance\]/);
    assert.match(lr.stdout, /lr=1\/3/);
  });

  // ==================== D8 run (Runner) ====================
  await test('D8a run Guard 拦截弹窗与 0HP 玩家死亡豁免暂停', async () => {
    resetState((s) => { s.dialogs = [{ id: 'd1', title: 'Reaction' }]; });
    const planFile = path.join(tmpDir, 'plan-dlg.json');
    fs.writeFileSync(planFile, JSON.stringify({ battleId: 'cmb-1', steps: [{ tag: 'G1', tokenId: 'tok-gob1', ops: [{ move: [200, 300] }] }] }));
    const r1 = await runNode(FVTT_DM_BIN, ['run', '--file', planFile]);
    assert.equal(r1.code, 1);
    assert.match(r1.stderr, /RESOLVE_DIALOG/);

    // 0HP PC → CHECK_DEATH_SAVE
    resetState((s) => {
      s.combats[0].turn = 1; // Hero
      s.actors['act-hero'].hp.value = 0;
    });
    const planPc = path.join(tmpDir, 'plan-pc.json');
    fs.writeFileSync(planPc, JSON.stringify({ battleId: 'cmb-1', steps: [{ tag: 'H', tokenId: 'tok-hero', ops: [{ move: [300, 300] }] }] }));
    const r2 = await runNode(FVTT_DM_BIN, ['run', '--file', planPc]);
    assert.equal(r2.code, 1);
    assert.match(r2.stderr, /CHECK_DEATH_SAVE/);
  });

  await test('D8b run 完整多 op 步骤仅复用 1 条 CDP WS 并完成 Guard/move/disengage/attack/ledger/advance', async () => {
    resetState();
    cdpServer.resetStats();
    const planFile = path.join(tmpDir, 'plan-ok.json');
    fs.writeFileSync(
      planFile,
      JSON.stringify({
        battleId: 'cmb-1',
        steps: [
          {
            tag: 'G1',
            tokenId: 'tok-gob1',
            round: 2,
            advance: true,
            ops: [
              { move: [200, 300] },
              { bonus: 'disengage' },
              { actionId: 'act:it-scim:act-scim-atk', targetTokenIds: ['tok-hero'], cost: 'action', costLabel: 'Scimitar' }
            ]
          }
        ]
      })
    );
    const r = await runNode(FVTT_DM_BIN, ['run', '--file', planFile]);
    assert.equal(r.code, 0);
    assert.equal(cdpServer.stats.wsConnections, 1); // 整条 runner 链仅复用 1 条 WS！
    assert.match(r.stdout, /MOVE\[G1#1\]/);
    assert.match(r.stdout, /BONUS\[G1#2\]: disengage/);
    assert.match(r.stdout, /ACT\[G1#3\]: d20=15 total=19 hit=true/);
    assert.match(r.stdout, /ADVANCE\[G1\]: round=2 index=1/);
  });

  await test('D8c run 多连击逐击回显 d20/hit/crit/dmg 且自动同步 0HP NPC defeated', async () => {
    resetState((s) => {
      s.combats[0].turn = 1; // Hero 回合
      s.actors['act-gob1'].hp.value = 10; // 两击各 6 点伤害直接打到 0HP
    });
    cdpServer.resetStats();
    const planFile = path.join(tmpDir, 'plan-multi.json');
    fs.writeFileSync(
      planFile,
      JSON.stringify({
        battleId: 'cmb-1',
        steps: [
          {
            tag: 'H',
            tokenId: 'tok-hero',
            round: 2,
            advance: false,
            ops: [
              {
                actions: [
                  { actionId: 'act:it-sword:act-sword-atk', targetTokenIds: ['tok-gob1'] },
                  { actionId: 'act:it-sword:act-sword-atk', targetTokenIds: ['tok-gob1'] }
                ],
                cost: 'action',
                costLabel: 'Extra Attack'
              }
            ]
          }
        ]
      })
    );
    const r = await runNode(FVTT_DM_BIN, ['run', '--file', planFile]);
    assert.equal(r.code, 0);
    assert.equal(cdpServer.stats.wsConnections, 1);
    assert.match(r.stdout, /ACT\[H#1\.1\]: d20=15 total=19 hit=true crit=false \| dmg\[1d6 \+ 2=6\]/);
    assert.match(r.stdout, /ACT\[H#1\.2\]: d20=15 total=19 hit=true crit=false \| dmg\[1d6 \+ 2=6\]/);
    assert.doesNotMatch(r.stdout, /MULTIPLE_ROLLS|NO-ATTACK-MESSAGE/);
    assert.match(r.stdout, /DEFEAT-SYNC Goblin 1 hp=0 defeated=true/);
  });

  await test('D8d run --help 输出 plan.json schema，indeterminate 返回 exit 5 并输出弹窗信息', async () => {
    const h = await runNode(FVTT_DM_BIN, ['run', '--help']);
    assert.equal(h.code, 0);
    assert.match(h.stdout, /plan\.json 格式/);
    assert.match(h.stdout, /"battleId"/);

    resetState((s) => { (s as Record<string, unknown>).mockNextUseActionStatus = 'indeterminate'; });
    const planFile = path.join(tmpDir, 'plan-ind.json');
    fs.writeFileSync(
      planFile,
      JSON.stringify({
        battleId: 'cmb-1',
        steps: [
          {
            tag: 'G1',
            tokenId: 'tok-gob1',
            round: 2,
            advance: false,
            ops: [{ actionId: 'act:it-scim:act-scim-atk', targetTokenIds: ['tok-hero'], cost: 'action' }]
          }
        ]
      })
    );
    const r = await runNode(FVTT_DM_BIN, ['run', '--file', planFile]);
    assert.equal(r.code, 5);
    assert.match(r.stdout, /INDETERMINATE/);
    assert.match(r.stdout, /DIALOG id=dlg-ind-/);
  });

  await test('D15 dialog list 与 click（含 Midi-QOL 反应选项与按钮点击）', async () => {
    resetState((s) => {
      s.dialogs = [
        {
          id: 'dlg-react-eve',
          title: '伊芙 伊芙 --------- 9',
          text: '伊芙 can use a reaction',
          options: [
            { id: 'opt-shield', value: 'shield', label: 'Shield', checked: false },
            { id: 'opt-oa', value: 'oa', label: 'Opportunity Attack', checked: false }
          ],
          buttons: [
            { label: 'Yes', action: 'yes' },
            { label: 'No', action: 'no' }
          ]
        }
      ];
    });
    const ls = await runNode(FVTT_DM_BIN, ['dialog', 'list']);
    assert.equal(ls.code, 0);
    assert.match(ls.stdout, /DIALOG id=dlg-react-eve title="伊芙 伊芙 --------- 9" \[reaction,countdown\]/);
    assert.match(ls.stdout, /options: \[0\]Shield \| \[1\]Opportunity Attack/);
    assert.match(ls.stdout, /buttons: \[0\] "Yes" \(yes\) \| \[1\] "No" \(no\)/);

    const ck = await runNode(FVTT_DM_BIN, ['dialog', 'click', '--option', 'Shield', '--button', 'Yes']);
    assert.equal(ck.code, 0);
    assert.match(ck.stdout, /DIALOG_CLICKED id=dlg-react-eve .* option="Shield" button="Yes" closed=true/);
    const stAfter = cdpServer.readState() as { dialogs?: unknown[]; dialogClicks?: Array<{ button: string; selectedOptions: string[] }> };
    assert.equal(stAfter.dialogs?.length, 0);
    assert.deepEqual(stAfter.dialogClicks?.[0]?.selectedOptions, ['Shield']);
    assert.equal(stAfter.dialogClicks?.[0]?.button, 'Yes');
  });

  // ==================== D9 template ====================
  await test('D9 template CDP bringToFront + midi 模板自动结算 + syncDefeated', async () => {
    resetState();
    cdpServer.resetRuntime();
    cdpServer.resetStats();

    // 非模板活动拒绝（exit 3）
    const nonTpl = await runNode(FVTT_DM_BIN, ['template', '--token', 'tok-gob1', '--item', 'Scimitar']);
    assert.equal(nonTpl.code, 3);
    assert.match(nonTpl.stdout, /NOT_A_TEMPLATE_ACTIVITY/);

    const r = await runNode(FVTT_DM_BIN, [
      'template',
      '--token', 'tok-mage',
      '--item', 'Fireball',
      '--at-token', 'tok-gob1',
      '--cost', 'action',
      '--poll-ms', '60'
    ]);
    assert.equal(r.code, 0);
    assert.equal(cdpServer.stats.bringToFrontCalls, 1);
    assert.match(r.stdout, /WORKFLOW state=Completed completed=true/);
    assert.match(r.stdout, /SLOTS spell3 2->1/);
    assert.match(r.stdout, /DEFEAT-SYNC/);
  });

  // ==================== D10 aoe ====================
  await test('D10 aoe 手动多目标豁免结算 + 聊天卡 + 记账', async () => {
    resetState();
    const dry = await runNode(FVTT_DM_BIN, ['aoe', '--source', 'tok-mage', '--item', 'Fireball', '--targets', 'tok-gob1,tok-gob2', '--dry-run']);
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /DRYRUN Mage · Fireball \| DC 15 dex \| dmg 8d6 fire/);

    const r = await runNode(FVTT_DM_BIN, ['aoe', '--source', 'tok-mage', '--item', 'Fireball', '--targets', 'tok-gob1,tok-gob2', '--cost', 'action']);
    assert.equal(r.code, 0);
    assert.match(r.stdout, /AOE Mage · Fireball/);
    assert.match(r.stdout, /DEFEAT-SYNC/);
    assert.match(r.stdout, /chat=msg-/);
  });

  // ==================== D11 manual ====================
  await test('D11 manual 覆盖 damage/heal/temp/consume/condition/deathsave/chat', async () => {
    resetState();
    const r1 = await runNode(FVTT_DM_BIN, ['manual', 'damage', '--token', 'tok-hero', '--formula', '2d8', '--damage-type', 'radiant']);
    assert.equal(r1.code, 0);
    assert.match(r1.stdout, /伤害 2d8=8 radiant/);

    const r2 = await runNode(FVTT_DM_BIN, ['manual', 'heal', '--token', 'tok-hero', '--amount', '5']);
    assert.equal(r2.code, 0);
    assert.match(r2.stdout, /HP 22→27/);

    const r3 = await runNode(FVTT_DM_BIN, ['manual', 'consume', '--token', 'tok-hero', '--resource', 'spell1', '--amount', '1']);
    assert.equal(r3.code, 0);
    assert.match(r3.stdout, /3→2/);

    const r4 = await runNode(FVTT_DM_BIN, ['manual', 'consume', '--token', 'tok-hero', '--item', '圣疗', '--amount', '5']);
    assert.equal(r4.code, 0);
    assert.match(r4.stdout, /25→20\/25/);

    const r5 = await runNode(FVTT_DM_BIN, ['manual', 'condition', '--token', 'tok-hero', '--add', 'poisoned,prone', '--remove', 'prone']);
    assert.equal(r5.code, 0);
    assert.match(r5.stdout, /\[poisoned\]/);

    const r6 = await runNode(FVTT_DM_BIN, ['manual', 'deathsave', '--token', 'tok-hero']);
    assert.equal(r6.code, 0);
    assert.match(r6.stdout, /成功 0→1/);

    const r7 = await runNode(FVTT_DM_BIN, ['manual', 'chat', '--token', 'tok-hero', '--text', '至圣斩！']);
    assert.equal(r7.code, 0);
    assert.match(r7.stdout, /chat msg-/);
  });

  // ==================== D12 effect ====================
  await test('D12 effect create(--dry-run 校验 DAE 未知键)/create/list/show/delete', async () => {
    resetState();
    const efFile = path.join(tmpDir, 'ef.json');
    fs.writeFileSync(
      efFile,
      JSON.stringify({
        name: 'Test Advantage',
        changes: [
          { key: 'flags.midi-qol.advantage.attack.all', mode: 0, value: 'true' },
          { key: 'flags.midi-qol.nonexistent.key', mode: 0, value: '1' }
        ]
      })
    );

    const dry = await runNode(FVTT_DM_BIN, ['effect', 'create', '--token', 'tok-hero', '--file', efFile, '--dry-run']);
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /unknownKeys=flags\.midi-qol\.nonexistent\.key/);

    const cr = await runNode(FVTT_DM_BIN, ['effect', 'create', '--token', 'tok-hero', '--file', efFile]);
    assert.equal(cr.code, 0);
    assert.match(cr.stdout, /CREATED effect ef-/);
    assert.match(cr.stdout, /WARN unknownKeys/);

    const ls = await runNode(FVTT_DM_BIN, ['effect', 'list', '--token', 'tok-hero']);
    assert.equal(ls.code, 0);
    assert.match(ls.stdout, /Test Advantage/);

    const sh = await runNode(FVTT_DM_BIN, ['effect', 'show', '--token', 'tok-hero', '--effect-name', 'Test Advantage']);
    assert.equal(sh.code, 0);
    assert.match(sh.stdout, /flags\.midi-qol\.advantage\.attack\.all/);

    const del = await runNode(FVTT_DM_BIN, ['effect', 'delete', '--token', 'tok-hero', '--effect-name', 'Test Advantage']);
    assert.equal(del.code, 0);
    assert.match(del.stdout, /DELETED effect ef-/);
  });

  // ==================== D13 rules ====================
  await test('D13 rules 查本地 5E 不全书服务（摘要与 --full）', async () => {
    const r1 = await runNode(FVTT_DM_BIN, ['rules', '掩护']);
    assert.equal(r1.code, 0);
    assert.match(r1.stdout, /TOTAL 1/);
    assert.match(r1.stdout, /简明摘要/);

    const r2 = await runNode(FVTT_DM_BIN, ['rules', '掩护', '--full']);
    assert.equal(r2.code, 0);
    assert.match(r2.stdout, /完整规则正文内容/);
  });

  // ==================== D14a actors ====================
  await test('D14a actors 紧凑目录、CR/类型过滤、自动异常标记与 actors show', async () => {
    const st = buildInitialState();
    st.actors['act-hero'].details = { level: 6 };
    st.actors['act-hero'].hp = { value: 5, max: 44, temp: 0 };
    st.actors['act-gob1'].details = { cr: 1 };
    st.actors['act-gob1'].folder = '月蚀猎群';
    st.actors['act-gob2'].details = { cr: 5 };
    st.actors['act-gob2'].prototypeToken = { width: 2, height: 2, disposition: -1, actorLink: false };
    st.actors['act-broken'] = {
      id: 'act-broken',
      name: 'TESTER',
      type: 'character',
      details: { level: 6 },
      hp: { value: 397, max: 44, temp: 848 },
      ac: { value: 15 },
      movement: { walk: 0 },
      abilities: { str: { value: 100, save: { value: 45 } } },
      items: []
    };
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2));

    const all = await runNode(FVTT_DM_BIN, ['actors']);
    assert.equal(all.code, 0);
    assert.match(all.stdout, /ACTORS total=5 matched=5/);
    assert.match(all.stdout, /\[PC!\].*TESTER.*ANOMALY:.*hp_gt_max.*huge_temp_hp.*test_name.*zero_speed.*extreme_ability\(str=100\)/);
    assert.match(all.stdout, /\[NPC\].*Goblin 2.*CR 5 \(1800 XP\).*2x2/);

    const filtered = await runNode(FVTT_DM_BIN, ['actors', '--type', 'npc', '--min-cr', '3', '--max-cr', '6']);
    assert.equal(filtered.code, 0);
    assert.match(filtered.stdout, /matched=1/);
    assert.match(filtered.stdout, /Goblin 2/);

    const show = await runNode(FVTT_DM_BIN, ['actors', 'show', 'Hero']);
    assert.equal(show.code, 0);
    assert.match(show.stdout, /Hero/);
    assert.match(show.stdout, /SLOTS: spell1=3\/3/);
  });

  // ==================== D14b scene ====================
  await test('D14b scene 非战斗态可查可玩格网/--ascii 墙体/list/capture 原生截屏', async () => {
    const st = buildInitialState();
    st.combats = [];
    st.viewedCombatId = null;
    st.scene.rect = { x: 200, y: 200, width: 1000, height: 800 };
    st.scene.walls = [{ id: 'w1', c: [600, 300, 600, 700], move: 20 }];
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2));

    // state 在无战斗态给出 scene/actors 引导
    const stNoCombat = await runNode(FVTT_DM_BIN, ['state']);
    assert.equal(stNoCombat.code, 0);
    assert.match(stNoCombat.stdout, /NO_ACTIVE_COMBAT/);

    const sc = await runNode(FVTT_DM_BIN, ['scene', '--ascii']);
    assert.equal(sc.code, 0);
    assert.match(sc.stdout, /SCENE "Battlefield".*playable=cols:2\.\.11\(10\) rows:2\.\.9\(8\).*walls=1\/1.*combat=none/);
    assert.match(sc.stdout, /ASCII_MAP/);
    assert.match(sc.stdout, /#/);
    assert.match(sc.stdout, /F/);
    assert.match(sc.stdout, /H/);

    const ls = await runNode(FVTT_DM_BIN, ['scene', 'list']);
    assert.equal(ls.code, 0);
    assert.match(ls.stdout, /SCENES count=1/);
    assert.match(ls.stdout, /\[ACTIVE,VIEWED\]/);

    const shotPath = path.join(tmpDir, 'cap.png');
    const cap = await runNode(FVTT_DM_BIN, ['scene', 'capture', '--out', shotPath, '--pan-col', '6', '--pan-row', '5', '--scale', '0.8']);
    assert.equal(cap.code, 0);
    assert.match(cap.stdout, /SCENE_CAPTURED/);
    assert.ok(fs.existsSync(shotPath) && fs.statSync(shotPath).size > 20);
  });

  // ==================== D14c encounter budget ====================
  await test('D14c encounter budget 纯离线 2024 预算 + 直连残血/异常预警', async () => {
    // 1) 纯离线模式（零 CDP 连接）
    cdpServer.resetStats();
    const off = await runNode(FVTT_DM_BIN, ['encounter', 'budget', '--party', '6,6,6', '--crs', '5,3,1,1', '--difficulty', 'moderate']);
    assert.equal(off.code, 0);
    assert.equal(cdpServer.stats.wsConnections, 0);
    assert.match(off.stdout, /target moderate=3000 XP/);
    assert.match(off.stdout, /total=2900 XP \(96\.7% of 3000, remaining=100, verdict=ON_TARGET\)/);

    // 2) 直连读取队伍血量与怪物（触发 PARTY_WOUNDED & LOW_HP_PC）
    const st = buildInitialState();
    st.actors['act-hero'].details = { level: 6 };
    st.actors['act-hero'].hp = { value: 5, max: 44, temp: 0 };
    st.actors['act-gob1'].details = { cr: 3 };
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2));

    const live = await runNode(FVTT_DM_BIN, ['encounter', 'budget', '--party-actors', 'Hero', '--monsters', 'Goblin 1', '--difficulty', 'moderate']);
    assert.equal(live.code, 0);
    assert.match(live.stdout, /PARTY_WOUNDED/);
    assert.match(live.stdout, /LOW_HP_PC Hero/);
  });

  // ==================== D14d token spawn/update/validate/remove ====================
  await test('D14d token 批量部署强绑 actorId、防重叠/越界、微调、校验与一键回滚', async () => {
    const st = buildInitialState();
    st.combats = [];
    st.viewedCombatId = null;
    st.scene.rect = { x: 0, y: 0, width: 2000, height: 2000 };
    st.actors['act-gob2'].prototypeToken = { width: 2, height: 2, disposition: -1, actorLink: false };
    fs.writeFileSync(statePath, JSON.stringify(st, null, 2));

    // 重叠拦截（(2,2) 已有 tok-gob1）
    const badOverlap = await runNode(FVTT_DM_BIN, ['token', 'spawn', '--actor', 'Hero', '--col', '2', '--row', '2']);
    assert.notEqual(badOverlap.code, 0);
    assert.match(badOverlap.stderr, /TOKEN_OVERLAP/);

    // 越界拦截（col=19, width=2 超出 0..19）
    const badOob = await runNode(FVTT_DM_BIN, ['token', 'spawn', '--actor', 'Goblin 2', '--col', '19', '--row', '5']);
    assert.notEqual(badOob.code, 0);
    assert.match(badOob.stderr, /TOKEN_OUT_OF_BOUNDS/);

    // 批量 spec：先 dry-run 再正式 spawn
    const specFile = path.join(tmpDir, 'deploy.json');
    fs.writeFileSync(
      specFile,
      JSON.stringify([
        { actor: 'Hero', name: 'Hero Copy', col: 10, row: 10, disposition: 1 },
        { actor: 'Goblin 2', name: 'Big Boss', col: 14, row: 10, disposition: -1 }
      ])
    );

    const dry = await runNode(FVTT_DM_BIN, ['token', 'spawn', '--file', specFile, '--dry-run']);
    assert.equal(dry.code, 0);
    assert.match(dry.stdout, /TOKEN_SPAWN_DRY_RUN OK.*planned=2/);
    assert.equal(JSON.parse(fs.readFileSync(statePath, 'utf8')).tokens.length, 4);

    const sp = await runNode(FVTT_DM_BIN, ['token', 'spawn', '--file', specFile]);
    assert.equal(sp.code, 0);
    assert.match(sp.stdout, /TOKEN_SPAWNED OK.*created=2 totalTokens=6 overlaps=0 oob=0 unbound=0/);
    assert.match(sp.stdout, /ROLLBACK: fvtt-dm token remove --ids /);

    // 验证新 Token 100% 绑定了 actorId 且保留了 2x2 体型
    const afterSt = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const boss = afterSt.tokens.find((t: { name: string }) => t.name === 'Big Boss');
    assert.ok(boss && boss.actorId === 'act-gob2' && boss.width === 2 && boss.height === 2);

    // update 微调位置
    const up = await runNode(FVTT_DM_BIN, ['token', 'update', '--id', boss.id, '--col', '15', '--row', '11']);
    assert.equal(up.code, 0);
    assert.match(up.stdout, /TOKEN_UPDATED.*\(15,11\)/);

    // validate 全场景体检
    const val = await runNode(FVTT_DM_BIN, ['token', 'validate']);
    assert.equal(val.code, 0);
    assert.match(val.stdout, /TOKEN_VALIDATE OK.*tokens=6 overlaps=0 oob=0 unbound=0/);

    // 按 ROLLBACK 命令回滚删除
    const rbMatch = /ROLLBACK: fvtt-dm token remove --ids ([^\r\n]+)/.exec(sp.stdout);
    assert.ok(rbMatch);
    const rm = await runNode(FVTT_DM_BIN, ['token', 'remove', '--ids', rbMatch[1]!]);
    assert.equal(rm.code, 0);
    assert.match(rm.stdout, /TOKEN_REMOVED count=2 remaining=4/);
  });

  // ==================== D14e journal ====================
  await test('D14e journal 仅 GM 日志 create/list/update/delete', async () => {
    resetState();
    const cr = await runNode(FVTT_DM_BIN, ['journal', 'create', '--name', '【GM】测试遭遇', '--text', '# 概要\n- **要点**：仅 GM 可见']);
    assert.equal(cr.code, 0);
    assert.match(cr.stdout, /JOURNAL_CREATED id=jrn-.*vis=GM-only/);
    const jId = /id=(jrn-[a-f0-9]+)/.exec(cr.stdout)![1]!;

    const ls = await runNode(FVTT_DM_BIN, ['journal', 'list', '--search', '测试遭遇']);
    assert.equal(ls.code, 0);
    assert.match(ls.stdout, /JOURNALS count=1/);
    assert.match(ls.stdout, /GM-only/);

    const up = await runNode(FVTT_DM_BIN, ['journal', 'update', '--id', jId, '--text', '更新后的内容']);
    assert.equal(up.code, 0);
    assert.match(up.stdout, /JOURNAL_UPDATED/);

    const del = await runNode(FVTT_DM_BIN, ['journal', 'delete', '--id', jId]);
    assert.equal(del.code, 0);
    assert.match(del.stdout, /JOURNAL_DELETED/);
  });

  console.log(`=== DM CLI SELFTEST ${passed} passed, ${failed} failed, total ${passed + failed} ===`);
  if (failed > 0) process.exitCode = 1;
} finally {
  await cdpServer.stop();
  await new Promise<void>((resolve) => rulesServer.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
