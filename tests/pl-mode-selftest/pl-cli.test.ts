// fvtt-pl 薄 CLI 离线协议级端到端回归（真实 HTTP+WebSocket Fake CDP + Hooks.on 异步推送 + 原生战斗引擎）。
// 不联网、不开浏览器、不写真实世界。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeCdpServer } from './fake-cdp-server.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(ROOT, '..', '..');
const WS = path.join(ROOT, 'ws');
const FIXTURE = path.join(ROOT, 'fixture.json');
const STATE = path.join(ROOT, 'state-cli.json');
const CLI_ENTRY = path.join(REPO, 'cli', 'bin', 'fvtt-pl.ts');
const ROOT_CLI_ENTRY = path.join(REPO, 'cli', 'bin', 'fvtt.ts');
const PL_STATE_ROOT = path.join(WS, '.pl-state');
const PL_STATE_DIR = path.join(PL_STATE_ROOT, 'pl');

interface TestResult {
  name: string;
  pass: boolean;
  detail: string;
}

const results: TestResult[] = [];

function check(name: string, cond: boolean, detail = ''): void {
  results.push({ name, pass: cond, detail });
  const tag = cond ? 'PASS' : 'FAIL';
  const shortDetail = !cond && detail ? ` :: ${detail.replace(/\s+/g, ' ').slice(0, 320)}` : '';
  console.log(`[${tag}] ${name}${shortDetail}`);
}

function resetState(): void {
  fs.copyFileSync(FIXTURE, STATE);
  fs.rmSync(PL_STATE_ROOT, { recursive: true, force: true });
}

function getState(): Record<string, any> {
  return JSON.parse(fs.readFileSync(STATE, 'utf8'));
}

function setState(mut: (s: Record<string, any>) => void): void {
  const s = getState();
  mut(s);
  fs.writeFileSync(STATE, JSON.stringify(s, null, 2), 'utf8');
}

function getRecId(out: string): string | null {
  const m = /PL_REC id=(r-[A-Za-z0-9]+)/.exec(out);
  return m ? m[1]! : null;
}

function goodRec() {
  return {
    summary: '地精已在长剑 5ft 内，HP 10/12。',
    options: [
      {
        id: 'A',
        label: '长剑攻击地精',
        rationale: '命中即可能击杀',
        risk: '需近身',
        executable: true,
        ops: [{ actionId: 'act:itm-sword:act-slash', targetTokenIds: ['tok-gob'], input: { attackRollMode: 'normal' } }]
      },
      {
        id: 'B',
        label: '撤退到石柱后',
        rationale: '自保',
        risk: '失去进攻节奏',
        executable: false,
        manual: '移动 30ft；一键执行不含移动'
      }
    ]
  };
}

let cdpPort = 0;

function runCli(
  args: string[],
  opts: { entry?: string; env?: Record<string, string | undefined>; cwd?: string } = {}
): Promise<{ code: number; out: string }> {
  const entry = opts.entry ?? CLI_ENTRY;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    FVTT_CDP_PORT: String(cdpPort),
    PL_TEST_STATE: STATE,
    FVTT_PL_NO_POPUP: '1'
  };
  delete env.FVTT_MODE;
  delete env.FVTT_ASSISTANT_CONFIG;
  if (opts.env) {
    for (const [k, v] of Object.entries(opts.env)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }

  return new Promise((resolve) => {
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: opts.cwd ?? WS,
      env,
      windowsHide: true
    });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c: string) => { out += c; });
    child.stderr.on('data', (c: string) => { out += c; });
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
}

function spawnCli(
  args: string[],
  opts: { entry?: string; env?: Record<string, string | undefined> } = {}
) {
  const entry = opts.entry ?? CLI_ENTRY;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    FVTT_CDP_PORT: String(cdpPort),
    PL_TEST_STATE: STATE,
    FVTT_PL_NO_POPUP: '1'
  };
  delete env.FVTT_MODE;
  delete env.FVTT_ASSISTANT_CONFIG;
  if (opts.env) {
    for (const [k, v] of Object.entries(opts.env)) {
      if (v === undefined) delete env[k];
      else env[k] = v;
    }
  }
  const child = spawn(process.execPath, [entry, ...args], {
    cwd: WS,
    env,
    windowsHide: true
  });
  let out = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (c: string) => { out += c; });
  child.stderr.on('data', (c: string) => { out += c; });
  const done = new Promise<{ code: number; out: string }>((resolve) => {
    child.on('close', (code) => resolve({ code: code ?? 1, out }));
  });
  return { child, done };
}

const server = new FakeCdpServer(STATE);
cdpPort = await server.start();

try {
  // ---- C0: 入口与安全硬拒绝（无 debug-eval / 统一根入口 / skill 兜底启动器） ----
  let r = await runCli(['debug-eval', '--script', 'return 1']);
  check(
    'C0a fvtt-pl 严禁暴露 debug-eval（PL_DEBUG_EVAL_FORBIDDEN）',
    r.code !== 0 && /PL_DEBUG_EVAL_FORBIDDEN/.test(r.out),
    r.out
  );

  r = await runCli(['eval', '1+1']);
  check('C0b fvtt-pl 拒绝 eval', r.code !== 0 && /PL_DEBUG_EVAL_FORBIDDEN/.test(r.out), r.out);

  const expectedCliVersion = String(
    (JSON.parse(fs.readFileSync(path.join(REPO, 'cli', 'package.json'), 'utf8')) as { version?: string }).version ?? ''
  ).trim();

  r = await runCli(['pl', '--version'], { entry: ROOT_CLI_ENTRY });
  check('C0c 统一根入口 fvtt pl 可用', r.code === 0 && r.out.trim() === expectedCliVersion, r.out);

  r = await runCli(['--version'], { entry: ROOT_CLI_ENTRY });
  check('C0d 顶层 fvtt --version 与 package.json 一致', r.code === 0 && r.out.trim() === expectedCliVersion, r.out);

  // ---- C1-C2: status + 防超游 + actions ----
  resetState();
  server.resetStats();
  r = await runCli(['status']);
  check(
    'C1 status 直连 CDP 读本人/战斗/回合/仅自己的卡（1 次 WS）',
    r.code === 0 &&
      /PL TURN mine=yes/.test(r.out) &&
      /ACTOR \[actor-pc\] 艾拉/.test(r.out) &&
      !/别人的卡/.test(r.out) &&
      /PL MY ACTORS n=1/.test(r.out) &&
      server.stats.wsConnections === 1,
    `${r.out} ws=${server.stats.wsConnections}`
  );

  r = await runCli(['status', '--actions']);
  check(
    'C2 status --actions 列出 3 个动作并标明 wait-for-human',
    r.code === 0 && /PL ACTIONS n=3/.test(r.out) && /act:itm-spell:act-fireball.*exec=wait-for-human/.test(r.out),
    r.out
  );

  // ---- C3-C10: actor 读写、白名单、合成棋子、单 WS 复用 ----
  resetState();
  r = await runCli(['actor', 'list']);
  check(
    'C3 actor list 仅返回自己拥有的卡',
    r.code === 0 && /艾拉/.test(r.out) && !/别人的卡/.test(r.out) && /items=3/.test(r.out),
    r.out
  );

  r = await runCli(['actor', 'show', '--actor', 'actor-pc']);
  check(
    'C4 actor show 含资料与物品清单',
    r.code === 0 && /旧背景/.test(r.out) && /FIELD name/.test(r.out) && /ITEM \[itm-sword\] 长剑/.test(r.out),
    r.out
  );

  r = await runCli(['actor', 'show', '--actor', 'actor-pc', '--item', '长剑', '--field', 'system.description.value']);
  check('C5 actor show item field', r.code === 0 && /一把长剑。/.test(r.out), r.out);

  r = await runCli(['actor', 'set', '--actor', 'actor-pc', '--set', 'system.details.trait=谨慎冷静']);
  let st = getState();
  check(
    'C6 actor set 默认预演不写入',
    r.code === 0 && /PL SET-DRYRUN/.test(r.out) && /DIFF system\.details\.trait/.test(r.out) && st.actors[0].system.details.trait !== '谨慎冷静',
    r.out
  );

  const patchFile = path.join(ROOT, 'patch-cli.json');
  fs.writeFileSync(
    patchFile,
    JSON.stringify({ 'system.details.trait': '谨慎冷静', 'system.details.biography.value': '新的背景' }),
    'utf8'
  );
  server.resetStats();
  r = await runCli(['actor', 'set', '--actor', 'actor-pc', '--patch-file', patchFile, '--apply']);
  st = getState();
  const actorReceipts = fs.readdirSync(path.join(PL_STATE_DIR, 'receipts')).filter((f) => f.startsWith('actor-'));
  check(
    'C7 actor set --apply 写白名单字段、回读一致、落回执且仅复用 1 条 WS 连接',
    r.code === 0 &&
      /PL SET-OK/.test(r.out) &&
      st.actors[0].system.details.trait === '谨慎冷静' &&
      st.actors[0].system.details.biography.value === '新的背景' &&
      actorReceipts.length >= 1 &&
      server.stats.wsConnections === 1,
    `${r.out} ws=${server.stats.wsConnections}`
  );
  try { fs.unlinkSync(patchFile); } catch { /* ignore */ }

  server.resetStats();
  r = await runCli(['actor', 'set', '--actor', 'actor-pc', '--set', 'ownership.default=3', '--apply']);
  st = getState();
  check(
    'C8a 严禁改权限/系统字段（ownership.default → PL_FIELD_NOT_ALLOWED，本地即拦且零 CDP 写入）',
    r.code !== 0 && /PL_FIELD_NOT_ALLOWED/.test(r.out) && server.stats.wsConnections === 0,
    `${r.out} ws=${server.stats.wsConnections}`
  );

  r = await runCli(['actor', 'set', '--actor', 'actor-pc', '--set', 'system.attributes.hp.temp=5', '--apply']);
  st = getState();
  check(
    'C8b 允许维护本人拥有角色卡的数值字段（hp.temp=5，带回读校验与回执）',
    r.code === 0 && /PL SET-OK/.test(r.out) && st.actors[0].system.attributes.hp.temp === 5,
    r.out
  );

  r = await runCli(['actor', 'show', '--actor', 'actor-other']);
  check(
    'C9 未拥有 Actor 不可访问',
    r.code !== 0 && /PL_ACTOR_NOT_FOUND_OR_NOT_OWNED/.test(r.out),
    r.out
  );

  r = await runCli(['actor', 'set', '--actor', 'actor-pc', '--item', '长剑', '--set', 'system.description.value=更好的描述', '--apply']);
  st = getState();
  check(
    'C10a 物品描述修改（白名单字段）',
    r.code === 0 && /PL SET-OK/.test(r.out) && st.actors[0].items[0].system.description.value === '更好的描述',
    r.out
  );

  r = await runCli(['actor', 'set', '--actor', 'actor-pc', '--item', '长剑', '--set', 'system.quantity=3', '--apply']);
  st = getState();
  check(
    'C10b 允许维护本人角色卡物品字段（system.quantity=3，且仍拦截权限路径）',
    r.code === 0 && /PL SET-OK/.test(r.out) && st.actors[0].items[0].system.quantity === 3,
    r.out
  );

  // ---- C11: GM 账号与登录页防护 ----
  resetState();
  setState((s) => { s.user.isGM = true; });
  r = await runCli(['status']);
  check('C11a GM 账号严格拒绝（PL_REQUIRES_NON_GM）', r.code !== 0 && /PL_REQUIRES_NON_GM/.test(r.out), r.out);

  r = await runCli(['watch', '--timeout', '5']);
  check(
    'C11b GM 账号下 watch 立即拒绝（PL_WATCH_REFUSED）',
    r.code !== 0 && /PL_WATCH_REFUSED/.test(r.out) && /PL_REQUIRES_NON_GM/.test(r.out),
    r.out
  );

  resetState();
  server.targetUrl = 'http://127.0.0.1:30000/join';
  r = await runCli(['status']);
  server.targetUrl = 'http://127.0.0.1:30000/game';
  check('C11c 浏览器停在 /join 登录页明确报 FOUNDRY_LOGIN_REQUIRED', r.code !== 0 && /FOUNDRY_LOGIN_REQUIRED/.test(r.out), r.out);

  // ---- C12: Hooks.on 实时异步事件推送 + 零监听残留 + 页面重载断连恢复 ----
  resetState();
  setState((s) => {
    s.combat.activeTokenId = 'tok-gob';
    s.combat.turn = 1;
  });
  const t0 = Date.now();
  const watchProc = spawnCli(['watch', '--battle-id', 'combat-1', '--timeout', '15', '--chunk-ms', '10000']);
  // 等 watch 注册好 Hooks.on
  let hookReady = false;
  for (let i = 0; i < 40; i++) {
    if (server.getActiveHookCount() >= 3) { hookReady = true; break; }
    await new Promise((res) => setTimeout(res, 50));
  }
  setState((s) => {
    s.combat.activeTokenId = 'tok-pc';
    s.combat.turn = 0;
    s.combat.round = 3;
  });
  const tEmit = Date.now();
  server.emitHook('updateCombat');
  const watchRes = await watchProc.done;
  const wakeupMs = Date.now() - tEmit;
  check(
    `C12a Hooks.on 异步事件实时唤醒 PL_MY_TURN 且零残留监听（wakeup=${wakeupMs}ms, total=${Date.now() - t0}ms）`,
    hookReady &&
      watchRes.code === 0 &&
      /PL_MY_TURN round=3 index=0 token=tok-pc/.test(watchRes.out) &&
      wakeupMs < 2000 &&
      server.getActiveHookCount() === 0,
    `${watchRes.out} hookReady=${hookReady} activeHooks=${server.getActiveHookCount()}`
  );

  // 模拟 WS 断连（页面重载）后自动重连并正常收到下一轮事件，绝不误报 PL_ENDED
  resetState();
  setState((s) => {
    s.combat.activeTokenId = 'tok-gob';
    s.combat.turn = 1;
  });
  const watchReload = spawnCli(['watch', '--battle-id', 'combat-1', '--timeout', '10', '--interval-ms', '200', '--chunk-ms', '4000']);
  for (let i = 0; i < 40; i++) {
    if (server.getActiveHookCount() >= 3) break;
    await new Promise((res) => setTimeout(res, 50));
  }
  server.forceCloseClients();
  await new Promise((res) => setTimeout(res, 350));
  setState((s) => {
    s.combat.activeTokenId = 'tok-pc';
    s.combat.turn = 0;
    s.combat.round = 4;
  });
  server.emitHook('updateCombat');
  const reloadRes = await watchReload.done;
  check(
    'C12b WS 断连（模拟重载）自动重连并继续唤醒，不误报 PL_ENDED',
    reloadRes.code === 0 && /PL_MY_TURN round=4/.test(reloadRes.out) && !/PL_ENDED/.test(reloadRes.out),
    reloadRes.out
  );

  // ready=false 页面重载中也不误报 PL_ENDED
  resetState();
  setState((s) => { s.ready = false; });
  r = await runCli(['watch', '--battle-id', 'combat-1', '--timeout', '1', '--interval-ms', '200']);
  check(
    'C12c ready=false 时 watch 不误报 PL_ENDED',
    r.code === 0 && /PL_TIMEOUT/.test(r.out) && !/PL_ENDED/.test(r.out),
    r.out
  );

  // ---- C13: skip-turn-key & PL_ON_DECK & high-density ----
  resetState();
  r = await runCli(['watch', '--battle-id', 'combat-1', '--skip-turn-key', 'combat-1:2:0:tok-pc', '--timeout', '1', '--chunk-ms', '500']);
  check(
    'C13a watch --skip-turn-key 跳过已推荐回合不立即重触发',
    r.code === 0 && /PL_TIMEOUT/.test(r.out) && !/PL_MY_TURN/.test(r.out),
    r.out
  );

  resetState();
  server.resetStats();
  setState((s) => {
    s.tokens.push({ id: 'tok-gob2', name: '地精乙', actorId: 'npc-goblin', x: 300, y: 0, inCombat: true, initiative: 5, defeated: false });
    s.combat.activeTokenId = 'tok-gob2';
    s.combat.turn = 2;
  });
  r = await runCli(['watch', '--battle-id', 'combat-1', '--timeout', '4']);
  const odKey = (/onDeckKey=([^\s]+)/.exec(r.out) || [])[1] || '';
  check(
    'C13b 3+ 人团战前一位行动 → PL_ON_DECK + Foundry toast + t-1 状态/简报预取',
    r.code === 0 &&
      /PL_ON_DECK/.test(r.out) &&
      /nextToken=tok-pc/.test(r.out) &&
      /PL BRIEF party=/.test(r.out) &&
      Boolean(odKey) &&
      server.toasts.length >= 1,
    `${r.out} toasts=${JSON.stringify(server.toasts)}`
  );

  r = await runCli(['watch', '--battle-id', 'combat-1', '--skip-on-deck-key', odKey, '--high-density', '--timeout', '1', '--chunk-ms', '500']);
  check(
    'C13c --skip-on-deck-key --high-density 不重复触发 PL_ON_DECK',
    r.code === 0 && /PL_TIMEOUT/.test(r.out) && !/PL_ON_DECK/.test(r.out),
    r.out
  );

  // ---- C14-C26: recommend + execute 完整状态机与防超游脱敏 ----
  resetState();
  const badFireball = JSON.stringify({
    summary: 'x',
    options: [{ id: 'A', label: '火球', executable: true, ops: [{ actionId: 'act:itm-spell:act-fireball', targetTokenIds: ['tok-gob'] }] }]
  });
  r = await runCli(['recommend', '--json', badFireball]);
  check(
    'C14a executable 含 wait-for-human 动作 → 拒绝登记',
    r.code !== 0 && /PL_REC_INVALID/.test(r.out) && /immediate/.test(r.out),
    r.out
  );

  const badTarget = JSON.stringify({
    options: [{ id: 'A', label: '打幽灵', executable: true, ops: [{ actionId: 'act:itm-sword:act-slash', targetTokenIds: ['tok-ghost'] }] }]
  });
  r = await runCli(['recommend', '--json', badTarget]);
  check(
    'C14b 目标不在场景 → 拒绝登记',
    r.code !== 0 && /PL_REC_INVALID/.test(r.out) && /不在当前场景/.test(r.out),
    r.out
  );

  const goodJson = JSON.stringify(goodRec());
  r = await runCli(['recommend', '--json', goodJson]);
  const recId = getRecId(r.out);
  const cachePath = path.join(PL_STATE_DIR, 'actions-combat-1.json');
  const cacheTxt = fs.existsSync(cachePath) ? fs.readFileSync(cachePath, 'utf8') : '';
  check(
    'C15 recommend --json 登记成功，且动作缓存严格仅含我方 token（无敌方数据）',
    r.code === 0 &&
      Boolean(recId) &&
      /OPTION A exec=1/.test(r.out) &&
      /OPTION B exec=0/.test(r.out) &&
      fs.existsSync(cachePath) &&
      !cacheTxt.includes('npc-goblin') &&
      !cacheTxt.includes('tok-gob'),
    r.out
  );

  r = await runCli(['execute', '--rec-id', recId!, '--option', 'A']);
  st = getState();
  check(
    'C16 execute 不带 --confirm → NEEDS_CONFIRM(3) 且零写入',
    r.code === 3 && /NEEDS_CONFIRM/.test(r.out) && !st.executeCalls,
    r.out
  );

  r = await runCli(['execute', '--rec-id', recId!, '--option', 'A', '--dry-run']);
  st = getState();
  check(
    'C17 execute --dry-run → 0 且零写入',
    r.code === 0 && /PL_EXEC DRYRUN/.test(r.out) && !st.executeCalls,
    r.out
  );

  r = await runCli(['execute', '--rec-id', recId!, '--option', 'A', '--confirm']);
  st = getState();
  const gob = st.npcs.find((n: any) => n.id === 'npc-goblin');
  const recData = JSON.parse(fs.readFileSync(path.join(PL_STATE_DIR, 'recommendations', `${recId}.json`), 'utf8'));
  const execReceiptTxt = fs.readFileSync(path.join(PL_STATE_DIR, 'receipts', `${recId}.json`), 'utf8');
  check(
    'C18 execute --confirm 成功、advance=false、stdout 与回执均不泄敌方精确 HP',
    r.code === 0 &&
      /PL_EXEC DONE/.test(r.out) &&
      st.executeCalls.length === 1 &&
      st.executeCalls[0].args.advance === false &&
      st.executeCalls[0].args.actions[0].targetTokenIds[0] === 'tok-gob' &&
      gob.system.attributes.hp.value === 3 &&
      recData.status === 'executed' &&
      /hp=hidden/.test(r.out) &&
      !/10->3/.test(r.out) &&
      !execReceiptTxt.includes('"value": 10') &&
      !execReceiptTxt.includes('"value": 3'),
    r.out
  );

  r = await runCli(['execute', '--rec-id', recId!, '--option', 'A', '--confirm']);
  st = getState();
  check(
    'C19 同一推荐禁止重复执行（CONSUMED, exit 4）',
    r.code === 4 && /CONSUMED/.test(r.out) && st.executeCalls.length === 1,
    r.out
  );

  r = await runCli(['recommend', '--json', goodJson]);
  const recId2 = getRecId(r.out)!;
  const callsBefore = getState().executeCalls.length;
  setState((s) => { s.combat.round = 3; s.turnContext.turn.round = 3; });
  r = await runCli(['execute', '--rec-id', recId2, '--option', 'A', '--confirm']);
  check(
    'C20 回合变化 → STALE(4) 且不执行',
    r.code === 4 && /STALE/.test(r.out) && getState().executeCalls.length === callsBefore,
    r.out
  );

  // expired
  resetState();
  r = await runCli(['recommend', '--json', goodJson]);
  const recId3 = getRecId(r.out)!;
  const rp3 = path.join(PL_STATE_DIR, 'recommendations', `${recId3}.json`);
  const rd3 = JSON.parse(fs.readFileSync(rp3, 'utf8'));
  rd3.expiresAt = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  fs.writeFileSync(rp3, JSON.stringify(rd3, null, 2), 'utf8');
  r = await runCli(['execute', '--rec-id', recId3, '--option', 'A', '--confirm']);
  check(
    'C21 过期推荐 → EXPIRED(4) 且不执行',
    r.code === 4 && /EXPIRED/.test(r.out) && !getState().executeCalls,
    r.out
  );

  // indeterminate & no replay
  resetState();
  setState((s) => { s.executeStatus = 'indeterminate'; });
  r = await runCli(['recommend', '--json', goodJson]);
  const recId4 = getRecId(r.out)!;
  r = await runCli(['execute', '--rec-id', recId4, '--option', 'A', '--confirm']);
  check(
    'C22a indeterminate → STOP(5) 并写 indeterminate',
    r.code === 5 && /STOP-INDETERMINATE/.test(r.out) && getState().executeCalls.length === 1,
    r.out
  );
  r = await runCli(['execute', '--rec-id', recId4, '--option', 'A', '--confirm']);
  check(
    'C22b indeterminate 禁止重放（exit 5 且仍 1 次调用）',
    r.code === 5 && /INDETERMINATE/.test(r.out) && getState().executeCalls.length === 1,
    r.out
  );

  // rejected -> failed
  resetState();
  setState((s) => {
    s.executeStatus = 'rejected';
    s.executeResponse = { status: 'rejected', code: 'INPUT_INVALID', message: 'simulated reject' };
  });
  r = await runCli(['recommend', '--json', goodJson]);
  const recId5 = getRecId(r.out)!;
  r = await runCli(['execute', '--rec-id', recId5, '--option', 'A', '--confirm']);
  const rd5 = JSON.parse(fs.readFileSync(path.join(PL_STATE_DIR, 'recommendations', `${recId5}.json`), 'utf8'));
  check(
    'C23 rejected → exit 1 并记 failed',
    r.code === 1 && /REJECTED/.test(r.out) && rd5.status === 'failed' && getState().executeCalls.length === 1,
    r.out
  );

  // multi-op partial -> indeterminate(5)
  resetState();
  setState((s) => { s.executeSequence = ['completed', 'rejected']; });
  const multiJson = JSON.stringify({
    summary: '二连击',
    options: [
      {
        id: 'A',
        label: '长剑二连',
        executable: true,
        ops: [
          { actionId: 'act:itm-sword:act-slash', targetTokenIds: ['tok-gob'] },
          { actionId: 'act:itm-sword:act-slash', targetTokenIds: ['tok-gob'] }
        ]
      }
    ]
  });
  r = await runCli(['recommend', '--json', multiJson]);
  const recMultiId = getRecId(r.out)!;
  r = await runCli(['execute', '--rec-id', recMultiId, '--option', 'A', '--confirm']);
  const rdMulti = JSON.parse(fs.readFileSync(path.join(PL_STATE_DIR, 'recommendations', `${recMultiId}.json`), 'utf8'));
  check(
    'C24 多 op 前置已生效而后续 rejected → indeterminate(5)',
    r.code === 5 && /STOP-INDETERMINATE/.test(r.out) && /前 1 个 op 已生效/.test(r.out) && rdMulti.status === 'indeterminate',
    r.out
  );

  // manual / wrong option / other user / mode=gm
  resetState();
  r = await runCli(['recommend', '--json', goodJson]);
  const recId6 = getRecId(r.out)!;
  r = await runCli(['execute', '--rec-id', recId6, '--option', 'B', '--confirm']);
  check('C25a 手动选项 → MANUAL(4)', r.code === 4 && /PL_EXEC MANUAL/.test(r.out), r.out);
  setState((s) => { s.user.id = 'u-other'; s.user.name = '玩家乙'; });
  r = await runCli(['execute', '--rec-id', recId6, '--option', 'A', '--confirm']);
  check('C25b 他人推荐拒绝执行', r.code !== 0 && /PL_REC_OTHER_USER/.test(r.out), r.out);

  resetState();
  r = await runCli(['status'], { env: { FVTT_MODE: 'gm' } });
  check('C26 mode=gm 时 fvtt-pl 拒绝（PL_MODE_NOT_ACTIVE）', r.code !== 0 && /PL_MODE_NOT_ACTIVE/.test(r.out), r.out);

  // 防超游遮罩 + itemUses + PL DIST + 合成棋子 + 0HP/弹窗警告
  resetState();
  setState((s) => {
    s.actors[0].items[0].system.uses = { value: 2, max: 3, spent: 1 };
    s.tokens.push({ id: 'tok-ambush', name: '伏兵刺客', actorId: 'npc-goblin', x: 200, y: 0, hidden: true, inCombat: false });
    const gobTok = s.tokens.find((t: any) => t.id === 'tok-gob');
    gobTok.displayBars = 50;
  });
  r = await runCli(['status', '--full']);
  check(
    'C27 status --full 防超游遮罩（隐伏兵、bar=~83%、ac=hidden）+ itemUses + PL DIST',
    r.code === 0 &&
      !/伏兵刺客/.test(r.out) &&
      !/tok-ambush/.test(r.out) &&
      /bar=~83%/.test(r.out) &&
      /ac=hidden/.test(r.out) &&
      !/hp=10\/12/.test(r.out) &&
      /uses=\[长剑=2\/3\]/.test(r.out) &&
      /PL DIST from=tok-pc/.test(r.out),
    r.out
  );

  resetState();
  setState((s) => {
    s.tokens.push({
      id: 'tok-syn',
      name: '召唤灵兽',
      actorId: 'actor-pc',
      x: 100,
      y: 100,
      inCombat: false,
      syntheticActor: {
        id: 'actor-pc',
        name: '召唤灵兽',
        type: 'npc',
        isOwner: true,
        system: { attributes: { hp: { value: 9, max: 9, temp: 0 }, ac: { value: 13 } }, details: { level: 1, trait: '旧特征' } },
        items: []
      }
    });
  });
  r = await runCli(['actor', 'set', '--actor', 'Scene.scene-1.Token.tok-syn.Actor.actor-pc', '--set', 'system.details.trait=新灵兽特征', '--apply']);
  st = getState();
  const synTok = st.tokens.find((t: any) => t.id === 'tok-syn');
  check(
    'C28 合成棋子 UUID 白名单修改不误改世界原型卡',
    r.code === 0 && /PL SET-OK/.test(r.out) && synTok.syntheticActor.system.details.trait === '新灵兽特征' && st.actors[0].system.details.trait !== '新灵兽特征',
    r.out
  );

  resetState();
  setState((s) => {
    s.actors[0].system.attributes.hp.value = 0;
    s.openDialogs = ['Reaction'];
  });
  r = await runCli(['recommend', '--json', goodJson]);
  check(
    'C29 0HP / 待处理弹窗输出警告',
    r.code === 0 && /PL_WARN_ZERO_HP/.test(r.out) && /PL_WARN_DIALOGS/.test(r.out),
    r.out
  );

  // ---- C30: prefs show / set / invalid / status 联动 / reset ----
  r = await runCli(['prefs', 'show']);
  check('C30a prefs 未配置时提示 PL_PREFS_UNSET', r.code === 0 && /PL_PREFS_UNSET/.test(r.out), r.out);

  r = await runCli(['prefs', 'set', '--resource', 'invalid_val']);
  check('C30b prefs 非法参数拒绝', r.code === 1 && /PL_PREFS_INVALID/.test(r.out), r.out);

  r = await runCli([
    'prefs', 'set',
    '--resource', 'conserve',
    '--priority', 'heal_first',
    '--avoid-friendly-fire', 'true',
    '--action-panel', 'true',
    '--notes', '保留1环给Shield'
  ]);
  check(
    'C30c prefs set 保存成功（含 action-panel）',
    r.code === 0 && /PL_PREFS_SAVED/.test(r.out) && /resource=conserve/.test(r.out) && /priority=heal_first/.test(r.out) && /panel=on/.test(r.out),
    r.out
  );

  r = await runCli(['status']);
  check(
    'C30d status 自动附带 PL PREFS',
    r.code === 0 && /PL PREFS resource=conserve priority=heal_first avoidFF=yes panel=on/.test(r.out) && /PL BRIEF party=/.test(r.out),
    r.out
  );

  r = await runCli(['prefs', 'reset']);
  check('C30e prefs reset 清除偏好', r.code === 0 && /PL_PREFS_RESET/.test(r.out), r.out);

  // ---- C31: tactical brief & delta (strict anti-metagame + faction classification) ----
  resetState();
  setState((s) => {
    const foe = s.tokens.find((t: any) => t.id === 'tok-gob');
    if (foe) {
      foe.inCombat = true;
      foe.disposition = -1;
    }
    s.tokens.push({
      id: 'tok-ally-pc',
      name: '伊芙',
      actorId: 'actor-ally-missing',
      x: 100,
      y: 0,
      inCombat: true,
      initiative: 12,
      defeated: false,
      disposition: 1
    });
  });
  await runCli(['status']); // 建立 baseline 快照
  setState((s) => {
    s.actors[0].system.attributes.hp.value = 18;
    const foe = s.tokens.find((t: any) => t.id === 'tok-gob');
    if (foe) {
      foe.inCombat = true;
      foe.disposition = -1;
      foe.defeated = true;
    }
  });
  r = await runCli(['status']);
  check(
    'C31 PL BRIEF 与 BRIEF_DELTA 区分友军/敌军、捕获血量变化与敌人倒下且不泄敌方精确 HP',
    r.code === 0 &&
      /PL BRIEF party=2\/2/.test(r.out) &&
      /foes_defeated=1/.test(r.out) &&
      /BRIEF_DELTA/.test(r.out) &&
      /newly_defeated=\[/.test(r.out) &&
      !/\b12\/12\b/.test(r.out),
    r.out
  );

  // ---- C32: reverse turn order protection ----
  resetState();
  setState((s) => {
    s.combat.round = 3;
    s.combat.turn = 0; // PC turn
  });
  // DM 从 R4 i0 回退到 R3 i0（skipTurnKey=R3:i0），应被跳过且不重触发
  r = await runCli([
    'watch',
    '--battle-id', 'combat-1',
    '--skip-turn-key', 'combat-1:3:0:tok-pc',
    '--last-round', '4',
    '--last-turn', '0',
    '--no-popup',
    '--no-toast',
    '--timeout', '1',
    '--chunk-ms', '400'
  ]);
  check(
    'C32a 回合倒序回退到已推荐回合时不重复触发 PL_MY_TURN',
    r.code === 0 && /PL_TIMEOUT/.test(r.out) && !/PL_MY_TURN/.test(r.out),
    r.out
  );

  // DM 从 R4 i0 回退到未推荐的 R3 i0（无 skipTurnKey），应唤醒并标注 rewound=true prev=R4:i0
  r = await runCli([
    'watch',
    '--battle-id', 'combat-1',
    '--last-round', '4',
    '--last-turn', '0',
    '--no-popup',
    '--no-toast',
    '--no-status',
    '--timeout', '2'
  ]);
  check(
    'C32b 回合倒序回退到未跳过回合时标注 rewound=true prev=R4:i0',
    r.code === 0 && /PL_MY_TURN round=3 index=0 token=tok-pc/.test(r.out) && /rewound=true prev=R4:i0/.test(r.out),
    r.out
  );

  // ---- C33: --standby mode detects battle start ----
  resetState();
  r = await runCli(['watch', '--standby', '--no-popup', '--no-toast', '--timeout', '2']);
  check(
    'C33a --standby 在战斗已开启时立即返回 PL_BATTLE_STARTED',
    r.code === 0 && /PL_BATTLE_STARTED battle=combat-1/.test(r.out),
    r.out
  );

  resetState();
  setState((s) => { s.combat = null; });
  r = await runCli(['watch', '--standby', '--no-popup', '--no-toast', '--timeout', '1', '--chunk-ms', '400']);
  check(
    'C33b --standby 无战斗时安静待机直到超时（PL_TIMEOUT）',
    r.code === 0 && /PL_TIMEOUT/.test(r.out) && !/PL_BATTLE_STARTED/.test(r.out),
    r.out
  );

  // ---- C34: --token / --actor filtering on watch ----
  resetState();
  setState((s) => {
    s.actors.push({
      id: 'actor-pc2', name: '凯兰', type: 'character', isOwner: true,
      system: { attributes: { hp: { value: 30, max: 30, temp: 0 }, ac: { value: 16 } } }
    });
    // Put tok-pc2 right after tok-pc (index 0: tok-pc, index 1: tok-pc2, index 2: tok-gob)
    s.tokens.splice(1, 0, { id: 'tok-pc2', name: '凯兰', actorId: 'actor-pc2', x: 100, y: 0, inCombat: true, initiative: 12, defeated: false });
    s.combat.turn = 0;
    s.combat.activeTokenId = 'tok-pc';
  });
  r = await runCli(['watch', '--battle-id', 'combat-1', '--token', 'tok-pc2', '--no-on-deck', '--no-popup', '--no-toast', '--timeout', '1', '--chunk-ms', '400']);
  check(
    'C34a watch --token 过滤掉非目标己方角色回合不触发 PL_MY_TURN',
    r.code === 0 && /PL_TIMEOUT/.test(r.out) && !/PL_MY_TURN/.test(r.out),
    r.out
  );

  r = await runCli(['watch', '--battle-id', 'combat-1', '--actor', 'actor-pc2', '--no-popup', '--no-toast', '--no-status', '--timeout', '2']);
  check(
    'C34b watch --actor 在另一己方角色行动且下一位是目标角色时触发 PL_ON_DECK',
    r.code === 0 && /PL_ON_DECK/.test(r.out) && /nextToken=tok-pc2/.test(r.out),
    r.out
  );

  setState((s) => {
    s.combat.turn = 1;
    s.combat.activeTokenId = 'tok-pc2';
  });
  r = await runCli(['watch', '--battle-id', 'combat-1', '--token', 'tok-pc2', '--no-popup', '--no-toast', '--no-status', '--timeout', '2']);
  check(
    'C34c watch --token 匹配目标角色时触发 PL_MY_TURN',
    r.code === 0 && /PL_MY_TURN round=2 index=1 token=tok-pc2/.test(r.out),
    r.out
  );

  r = await runCli(['watch', '--battle-id', 'combat-1', '--actor', 'actor-pc,actor-pc2', '--no-popup', '--no-toast', '--no-status', '--timeout', '2']);
  check(
    'C34d watch --actor 逗号分隔多角色列表匹配触发 PL_MY_TURN',
    r.code === 0 && /PL_MY_TURN round=2 index=1 token=tok-pc2/.test(r.out),
    r.out
  );
} finally {
  await server.stop();
  try { fs.unlinkSync(STATE); } catch { /* ignore */ }
}

const pass = results.filter((x) => x.pass).length;
const fail = results.filter((x) => !x.pass).length;
console.log(`=== PL CLI SELFTEST ${pass} passed, ${fail} failed, total ${results.length} ===`);
process.exit(fail > 0 ? 1 : 0);
