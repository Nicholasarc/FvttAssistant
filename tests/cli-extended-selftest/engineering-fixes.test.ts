import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DM_CDP_PORT,
  DEFAULT_PL_CDP_PORT,
  findConfigPath,
  loadConfig,
  parseFvttMode,
  resolveCdpPort
} from '../../cli/src/core/config.ts';
import { isCliError } from '../../cli/src/core/errors.ts';
import { sendDesktopPopup } from '../../cli/src/core/notify.ts';
import { CLI_VERSION } from '../../cli/src/core/version.ts';
import { rewriteTsSpecifiers } from '../../cli/scripts/emit-dist.mjs';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, '..', '..');
const FVTT_BIN = path.join(REPO_ROOT, 'cli', 'bin', 'fvtt.ts');

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`[PASS] ${name}`);
  } catch (err) {
    failed++;
    console.error(`[FAIL] ${name}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fvtt-eng-fixes-'));

try {
  await test('F1 parseFvttMode 严格 Fail-Closed（接受 gm/dm/pl/player，拒绝非法值）', () => {
    assert.equal(parseFvttMode(undefined), 'gm');
    assert.equal(parseFvttMode(''), 'gm');
    assert.equal(parseFvttMode('gm'), 'gm');
    assert.equal(parseFvttMode('DM'), 'gm');
    assert.equal(parseFvttMode('pl'), 'pl');
    assert.equal(parseFvttMode('player'), 'pl');

    for (const bad of ['p1', 'admin', 'spectator', 'true']) {
      let caught: unknown = null;
      try {
        parseFvttMode(bad);
      } catch (e) {
        caught = e;
      }
      assert.ok(isCliError(caught) && caught.code === 'CONFIG_INVALID_MODE', `expected CONFIG_INVALID_MODE for "${bad}"`);
    }

    // loadConfig 面对非法 mode 必须报错而非静默降级为 gm
    const badCfgPath = path.join(tmpRoot, 'bad-mode.json');
    fs.writeFileSync(
      badCfgPath,
      JSON.stringify({ mode: 'p1', targetUrl: 'http://127.0.0.1:30000/game', cdpPort: 9333 }),
      'utf8'
    );
    assert.throws(
      () => loadConfig({ configPath: badCfgPath }),
      (err) => isCliError(err) && err.code === 'CONFIG_INVALID_MODE'
    );

    // mode="player" 正确解析为 pl
    const playerCfgPath = path.join(tmpRoot, 'player-mode.json');
    fs.writeFileSync(
      playerCfgPath,
      JSON.stringify({ mode: 'player', targetUrl: 'http://127.0.0.1:30000/game' }),
      'utf8'
    );
    const loaded = loadConfig({ configPath: playerCfgPath });
    assert.equal(loaded.mode, 'pl');
    assert.equal(loaded.cdpPort, DEFAULT_PL_CDP_PORT);
  });

  await test('F2 fvtt mode 切换身份自动联动默认端口 9333<->9334 并支持 dmCdpPort/plCdpPort', () => {
    const cfgPath = path.join(tmpRoot, 'port-switch.json');
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ mode: 'gm', targetUrl: 'http://127.0.0.1:30000/game', cdpPort: DEFAULT_DM_CDP_PORT }),
      'utf8'
    );

    const toPl = spawnSync(process.execPath, [FVTT_BIN, 'mode', 'pl', '--config', cfgPath, '--json'], {
      encoding: 'utf8',
      windowsHide: true
    });
    assert.equal(toPl.status, 0, toPl.stderr);
    const plOut = JSON.parse(toPl.stdout);
    assert.equal(plOut.mode, 'pl');
    assert.equal(plOut.cdpPort, DEFAULT_PL_CDP_PORT);

    const toDm = spawnSync(process.execPath, [FVTT_BIN, 'mode', 'dm', '--config', cfgPath, '--json'], {
      encoding: 'utf8',
      windowsHide: true
    });
    assert.equal(toDm.status, 0, toDm.stderr);
    const dmOut = JSON.parse(toDm.stdout);
    assert.equal(dmOut.mode, 'gm');
    assert.equal(dmOut.cdpPort, DEFAULT_DM_CDP_PORT);

    // 角色专属端口 dmCdpPort / plCdpPort 优先于通用 cdpPort
    assert.equal(resolveCdpPort({ cdpPort: 9333, dmCdpPort: 9401, plCdpPort: 9402 }, 'gm'), 9401);
    assert.equal(resolveCdpPort({ cdpPort: 9333, dmCdpPort: 9401, plCdpPort: 9402 }, 'pl'), 9402);

    // 非默认自定义端口（如 9555）在未设角色专属端口时保持不动
    const customPath = path.join(tmpRoot, 'custom-port.json');
    fs.writeFileSync(
      customPath,
      JSON.stringify({ mode: 'gm', targetUrl: 'http://127.0.0.1:30000/game', cdpPort: 9555 }),
      'utf8'
    );
    const keepCustom = spawnSync(process.execPath, [FVTT_BIN, 'mode', 'pl', '--config', customPath, '--json'], {
      encoding: 'utf8',
      windowsHide: true
    });
    assert.equal(keepCustom.status, 0, keepCustom.stderr);
    assert.equal(JSON.parse(keepCustom.stdout).cdpPort, 9555);
  });

  await test('F3 findConfigPath 不再向 THIS_DIR 越界回退查找', () => {
    const emptyDir = path.join(tmpRoot, 'isolated-empty');
    fs.mkdirSync(emptyDir, { recursive: true });
    const prevCwd = process.cwd();
    const prevEnv = process.env.FVTT_ASSISTANT_CONFIG;
    try {
      delete process.env.FVTT_ASSISTANT_CONFIG;
      process.chdir(emptyDir);
      assert.equal(findConfigPath(), null);
    } finally {
      process.chdir(prevCwd);
      if (prevEnv !== undefined) process.env.FVTT_ASSISTANT_CONFIG = prevEnv;
    }
  });

  await test('F4 sendDesktopPopup 防御性处理与 dm/watch.ts 传参完整', () => {
    // 禁用弹窗模式下不应抛出任何异常（即便外部强转缺省字段）
    assert.doesNotThrow(() => {
      sendDesktopPopup({
        kind: 'info',
        tag: 'test',
        title: 't',
        body: 'b',
        disabled: true
      });
    });

    const watchSrc = fs.readFileSync(path.join(REPO_ROOT, 'cli', 'src', 'dm', 'watch.ts'), 'utf8');
    const calls = watchSrc.match(/sendDesktopPopup\(\{[\s\S]*?\}\);/g) ?? [];
    assert.equal(calls.length, 3, `expected 3 sendDesktopPopup calls in dm/watch.ts, got ${calls.length}`);
    for (const call of calls) {
      assert.match(call, /\bkind\s*:/, 'missing kind in dm/watch.ts sendDesktopPopup');
      assert.match(call, /\btag\s*:/, 'missing tag in dm/watch.ts sendDesktopPopup');
    }
  });

  await test('F5 runner-helpers disengage 对隐藏棋子仅密语 GM 且不硬编码哥布林文案', async () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'cli', 'src', 'dm', 'browser', 'runner-helpers.js'), 'utf8');
    const AsyncFn = Object.getPrototypeOf(async () => {}).constructor as new (
      argName: string,
      body: string
    ) => (arg: Record<string, unknown>) => Promise<Record<string, unknown>>;

    const createdMessages: Array<Record<string, unknown>> = [];
    const tokens = new Map<string, Record<string, unknown>>([
      ['tok-hidden', { id: 'tok-hidden', name: 'Assassin', hidden: true, actor: { setFlag: async () => {} } }],
      ['tok-vis', { id: 'tok-vis', name: 'Scout', hidden: false, actor: { setFlag: async () => {} } }]
    ]);

    const prevCanvas = (globalThis as Record<string, unknown>).canvas;
    const prevGame = (globalThis as Record<string, unknown>).game;
    const prevChat = (globalThis as Record<string, unknown>).ChatMessage;
    try {
      Object.assign(globalThis, {
        canvas: { tokens: { get: (id: string) => tokens.get(id) } },
        game: {
          combat: { round: 2, turn: 1 },
          user: { id: 'gm-1', isGM: true },
          users: { contents: [{ id: 'gm-1', isGM: true }, { id: 'pl-1', isGM: false }] }
        },
        ChatMessage: {
          getWhisperRecipients: (role: string) => (role === 'GM' ? [{ id: 'gm-1' }] : []),
          create: async (msg: Record<string, unknown>) => {
            createdMessages.push(msg);
          }
        }
      });

      const fn = new AsyncFn('arg', src);
      const rHidden = await fn({ op: 'disengage', tokenId: 'tok-hidden' });
      assert.equal(rHidden.ok, true);
      assert.equal(rHidden.hidden, true);
      assert.equal(rHidden.whispered, true);
      assert.deepEqual(createdMessages[0].whisper, ['gm-1']);
      assert.doesNotMatch(String(createdMessages[0].content), /灵巧脱逃/);

      const rVis = await fn({ op: 'disengage', tokenId: 'tok-vis' });
      assert.equal(rVis.ok, true);
      assert.equal(rVis.hidden, false);
      assert.equal(rVis.whispered, false);
      assert.equal(createdMessages[1].whisper, undefined);
    } finally {
      (globalThis as Record<string, unknown>).canvas = prevCanvas;
      (globalThis as Record<string, unknown>).game = prevGame;
      (globalThis as Record<string, unknown>).ChatMessage = prevChat;
    }
  });

  await test('F6 PL browser/actor.js 缺少单源写保护注入时 Fail-Closed 拒执行', async () => {
    const src = fs.readFileSync(path.join(REPO_ROOT, 'cli', 'src', 'pl', 'browser', 'actor.js'), 'utf8');
    const AsyncFn = Object.getPrototypeOf(async () => {}).constructor as new (
      argName: string,
      body: string
    ) => (arg: Record<string, unknown>) => Promise<unknown>;

    const prevGame = (globalThis as Record<string, unknown>).game;
    try {
      (globalThis as Record<string, unknown>).game = { ready: true, user: { id: 'p1', isGM: false } };
      await assert.rejects(() => new AsyncFn('arg', src)({ op: 'list' }), /PL_WRITE_GUARD_NOT_INITIALIZED/);
    } finally {
      (globalThis as Record<string, unknown>).game = prevGame;
    }
  });

  await test('F7 emit-dist rewriteTsSpecifiers 兼容多行 import、正则引号且不误伤字符串/注释', () => {
    const sample = [
      "import {\n  alpha,\n  beta\n} from './core/config.ts';",
      "export * from '../shared/util.ts';",
      "const mod = await import(\n  './lazy.ts'\n);",
      'const doc = "import \'./keep-str.ts\'; from \'./keep-str2.ts\'";',
      "// from './keep-comment.ts'",
      "const quoteRe = /'/;",
      "import { afterRegex } from './after-regex.ts';"
    ].join('\n');

    const out = rewriteTsSpecifiers(sample);
    assert.match(out, /from '\.\/core\/config\.js'/);
    assert.match(out, /from '\.\.\/shared\/util\.js'/);
    assert.match(out, /import\(\s*'\.\/lazy\.js'\s*\)/);
    assert.match(out, /from '\.\/after-regex\.js'/);
    assert.match(out, /keep-str\.ts/);
    assert.match(out, /keep-str2\.ts/);
    assert.match(out, /keep-comment\.ts/);
  });

  await test('F8 CLI_VERSION 与 manifest.json / package.json / cli/package.json 单源一致', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    const cliPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'cli', 'package.json'), 'utf8'));
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'manifest.json'), 'utf8'));
    assert.equal(CLI_VERSION, manifest.version);
    assert.equal(CLI_VERSION, rootPkg.version);
    assert.equal(CLI_VERSION, cliPkg.version);
  });
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

console.log(`=== ENGINEERING FIXES SELFTEST ${passed} passed, ${failed} failed, total ${passed + failed} ===`);
if (failed > 0) process.exit(1);
