import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FvttConfig } from './config.ts';
import { CliError } from './errors.ts';

function extractJsonObject(raw: string, errPrefix = 'PL_CLI'): Record<string, unknown> {
  if (!raw || !raw.trim()) {
    throw new CliError(`${errPrefix}_EMPTY`, '外部 arcanedesk-cli 无输出');
  }
  const i = raw.indexOf('{');
  const j = raw.lastIndexOf('}');
  if (i < 0 || j < i) {
    throw new CliError(`${errPrefix}_NON_JSON`, raw.slice(0, 300));
  }
  try {
    const parsed: unknown = JSON.parse(raw.slice(i, j + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 顶层不是对象');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new CliError(
      `${errPrefix}_BAD_JSON`,
      `${err instanceof Error ? err.message : String(err)}: ${raw.slice(0, 200)}`
    );
  }
}

function unwrapEnvelope(parsed: Record<string, unknown>, errPrefix = 'PL_CLI'): Record<string, unknown> {
  if ('ok' in parsed) {
    if (parsed.ok !== true) {
      const errObj = (parsed.error && typeof parsed.error === 'object' ? parsed.error : {}) as Record<string, unknown>;
      const code = typeof errObj.code === 'string' ? errObj.code : `${errPrefix}_ERROR`;
      const msg = typeof errObj.message === 'string' ? errObj.message : '';
      const details = errObj.details as { exceptionDetails?: { text?: string } } | undefined;
      const detail = details?.exceptionDetails?.text ? ` (${details.exceptionDetails.text})` : '';
      throw new CliError(`${errPrefix}_ERROR`, `${code}: ${msg}${detail}`);
    }
    if ('data' in parsed && parsed.data && typeof parsed.data === 'object') {
      return parsed.data as Record<string, unknown>;
    }
  }
  return parsed;
}

function quoteCmdArg(arg: string): string {
  if (/^[A-Za-z0-9_@:./\\=-]+$/.test(arg)) return arg;
  return `"${arg.replace(/"/g, '""')}"`;
}

async function runExternalCli(
  cfg: FvttConfig,
  subArgs: string[],
  timeoutMs: number,
  options: { allowDebugEval?: boolean; errPrefix?: string } = {}
): Promise<string> {
  const errPrefix = options.errPrefix ?? 'PL_CLI';
  const baseArgs = [
    '--port',
    String(cfg.cdpPort),
    '--profile',
    cfg.profile,
    '--target-url',
    cfg.targetUrl,
    ...subArgs
  ];

  // PL 侧严禁解锁 debug-eval，显式剔除 ARCANE_FVTT_DEBUG_EVAL；DM 侧也默认不解锁（直连 CDP 已取代 debug-eval）
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  if (options.allowDebugEval && cfg.mode === 'gm') {
    childEnv.ARCANE_FVTT_DEBUG_EVAL = '1';
  } else {
    delete childEnv.ARCANE_FVTT_DEBUG_EVAL;
  }
  childEnv.ARCANE_FVTT_ORIGIN = cfg.origin;
  if (!childEnv.NO_COLOR) childEnv.NO_COLOR = '1';

  const exe = cfg.cliExe;
  const lower = exe.toLowerCase();

  let command: string;
  let args: string[];
  let useShell = false;

  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs') || lower.endsWith('.ts')) {
    command = process.execPath;
    args = [exe, ...baseArgs];
  } else if (lower.endsWith('.ps1')) {
    command = 'pwsh';
    args = ['-NoProfile', '-File', exe, ...baseArgs];
  } else if (process.platform === 'win32') {
    command = process.env.ComSpec || 'cmd.exe';
    const cmdLine = [quoteCmdArg(exe), ...baseArgs.map(quoteCmdArg)].join(' ');
    args = ['/d', '/s', '/c', `"${cmdLine}"`];
    useShell = false;
  } else {
    command = exe;
    args = baseArgs;
  }

  return await new Promise<string>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(command, args, {
      env: childEnv,
      shell: useShell,
      windowsHide: true,
      windowsVerbatimArguments: process.platform === 'win32' && command.toLowerCase().endsWith('cmd.exe')
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      reject(new CliError(`${errPrefix}_TIMEOUT`, `外部 arcanedesk-cli 超时 (${timeoutMs}ms)`));
    }, Math.max(5000, timeoutMs + 10000));

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr?.on('data', (chunk: string) => { stderr += chunk; });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new CliError(`${errPrefix}_SPAWN_ERROR`, `启动 arcanedesk-cli 失败 (${exe}): ${err.message}`));
    });

    child.on('close', () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(stdout.trim() ? stdout : stderr);
    });
  });
}

export interface ArcaneTurnContext {
  battleId?: string | null;
  ended?: boolean;
  turn?: {
    round?: number;
    index?: number;
    tokenId?: string;
    name?: string;
    actorId?: string;
  };
  actor?: {
    availableActionIds?: string[];
  };
}

export interface ArcaneActionInput {
  supported?: boolean;
  mode?: string;
  execution?: string;
  required?: string[];
  optional?: string[];
}

export interface ArcaneActionTarget {
  kind?: string | null;
  count?: number | null;
  range?: number | null;
}

export interface ArcaneAction {
  id: string;
  itemId?: string;
  itemName?: string;
  name: string;
  kind?: string;
  summary?: string;
  target?: ArcaneActionTarget;
  input?: ArcaneActionInput;
}

export interface ArcaneBattleCombatant {
  tokenId: string;
  name: string;
  actions: ArcaneAction[];
}

export interface ArcaneBattleContext {
  battleId?: string | null;
  combatants?: ArcaneBattleCombatant[];
}

export interface ArcaneExecuteTurnAction {
  actionId: string;
  targetTokenIds: string[];
  input?: Record<string, unknown>;
}

export interface ArcaneExecuteTurnResponse {
  status?: string;
  code?: string;
  message?: string;
  [key: string]: unknown;
}

/**
 * 仅允许委托以下 3 个 --no-gm 引擎命令；严禁暴露 debug-eval 或 GM 写命令。
 */
export async function invokePlTurnContext(
  cfg: FvttConfig,
  timeoutMs = 30000
): Promise<ArcaneTurnContext> {
  const raw = await runExternalCli(cfg, ['turn-context', '--no-gm', '--timeout', String(timeoutMs)], timeoutMs);
  const data = unwrapEnvelope(extractJsonObject(raw));
  // 防超游二次脱敏：只保留回合元数据与当前行动者的 availableActionIds，丢弃外部 CLI 返回的敌方 combatants 明细
  const turn = (data.turn && typeof data.turn === 'object' ? data.turn : undefined) as ArcaneTurnContext['turn'];
  const actorRaw = (data.actor && typeof data.actor === 'object' ? data.actor : undefined) as
    | { availableActionIds?: unknown }
    | undefined;
  const availableActionIds = Array.isArray(actorRaw?.availableActionIds)
    ? actorRaw.availableActionIds.map((x) => String(x))
    : [];
  return {
    battleId: typeof data.battleId === 'string' ? data.battleId : null,
    ended: data.ended === true,
    turn,
    actor: { availableActionIds }
  };
}

export async function invokePlBattleContextForTokens(
  cfg: FvttConfig,
  allowedTokenIds: string[],
  timeoutMs = 30000
): Promise<ArcaneBattleCombatant[]> {
  const raw = await runExternalCli(
    cfg,
    ['battle-context', '--no-gm', '--stdout', '--timeout', String(timeoutMs)],
    timeoutMs
  );
  const data = unwrapEnvelope(extractJsonObject(raw)) as unknown as ArcaneBattleContext;
  const allowSet = new Set(allowedTokenIds.filter(Boolean));
  const out: ArcaneBattleCombatant[] = [];
  for (const cb of Array.isArray(data.combatants) ? data.combatants : []) {
    const tid = String(cb?.tokenId ?? '');
    if (!tid) continue;
    if (allowSet.size > 0 && !allowSet.has(tid)) continue;
    out.push({
      tokenId: tid,
      name: String(cb?.name ?? ''),
      actions: Array.isArray(cb?.actions) ? cb.actions : []
    });
  }
  return out;
}

export async function invokePlExecuteTurn(
  cfg: FvttConfig,
  actions: ArcaneExecuteTurnAction[],
  timeoutMs = 120000
): Promise<ArcaneExecuteTurnResponse> {
  const tmpFile = path.join(os.tmpdir(), `fvtt-pl-turn-${crypto.randomBytes(8).toString('hex')}.json`);
  // 硬约束 advance: false —— PL 模式绝不替玩家自动过回合
  const payload = { actions, advance: false };
  fs.writeFileSync(tmpFile, JSON.stringify(payload), 'utf8');
  try {
    const raw = await runExternalCli(
      cfg,
      ['execute-turn', '--json', `@${tmpFile}`, '--no-gm', '--yes', '--timeout', String(timeoutMs)],
      timeoutMs
    );
    return unwrapEnvelope(extractJsonObject(raw)) as ArcaneExecuteTurnResponse;
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

// ============================================================================
// DM 侧引擎委托接口（强校验 cfg.mode === 'gm'；直连 CDP 已取代 debug-eval）
// ============================================================================

function assertDmCfg(cfg: FvttConfig): void {
  if (cfg.mode !== 'gm') {
    throw new CliError('PL_MODE_BLOCKED', '当前处于 PL 模式，禁止调用 DM 引擎命令！');
  }
}

export interface DmTurnContextCombatant {
  tokenId: string;
  name?: string;
  hp?: { value?: number; max?: number; temp?: number };
  defeated?: boolean;
  conditions?: string[];
}

export interface DmTurnContext {
  battleId?: string | null;
  ended?: boolean;
  turn?: {
    round?: number;
    index?: number;
    tokenId?: string;
    name?: string;
    actorId?: string;
  };
  actor?: {
    hp?: { value?: number; max?: number; temp?: number };
    concentration?: unknown;
    resources?: Record<string, unknown>;
    conditions?: string[];
    availableActionIds?: string[];
  };
  combatants?: DmTurnContextCombatant[];
}

export interface DmTokenActionEntry {
  itemId?: string;
  itemName?: string;
  activityId?: string;
  activityName?: string;
  activation?: string;
  inputContract?: {
    mode?: string;
    execution?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface DmUseActionResult {
  raw: string;
  ok: boolean;
  error?: { code?: string; message?: string };
  data?: {
    status?: string;
    damageRolled?: Array<{ formula?: string; total?: number }>;
    tokenDiffs?: Array<{
      name?: string;
      hpBefore?: number;
      hpAfter?: number;
      tempHpBefore?: number;
      tempHpAfter?: number;
      statusesAdded?: string[];
      statusesRemoved?: string[];
    }>;
    [key: string]: unknown;
  };
}

export interface DmNextTurnResult {
  combat?: {
    round?: number;
    turn?: number;
    current?: { tokenId?: string; name?: string } | null;
    next?: { tokenId?: string; name?: string } | null;
  };
}

export async function invokeDmTurnContext(cfg: FvttConfig, timeoutMs = 30000): Promise<DmTurnContext> {
  assertDmCfg(cfg);
  const raw = await runExternalCli(cfg, ['turn-context', '--timeout', String(timeoutMs)], timeoutMs, {
    errPrefix: 'DM_CLI'
  });
  return unwrapEnvelope(extractJsonObject(raw, 'DM_CLI'), 'DM_CLI') as unknown as DmTurnContext;
}

export async function invokeDmBattleContext(cfg: FvttConfig, timeoutMs = 30000): Promise<ArcaneBattleContext> {
  assertDmCfg(cfg);
  const raw = await runExternalCli(cfg, ['battle-context', '--stdout', '--timeout', String(timeoutMs)], timeoutMs, {
    errPrefix: 'DM_CLI'
  });
  return unwrapEnvelope(extractJsonObject(raw, 'DM_CLI'), 'DM_CLI') as unknown as ArcaneBattleContext;
}

export async function invokeDmTokenActions(
  cfg: FvttConfig,
  tokenId: string,
  timeoutMs = 30000
): Promise<DmTokenActionEntry[]> {
  assertDmCfg(cfg);
  const raw = await runExternalCli(cfg, ['token-actions', tokenId, '--timeout', String(timeoutMs)], timeoutMs, {
    errPrefix: 'DM_CLI'
  });
  const data = unwrapEnvelope(extractJsonObject(raw, 'DM_CLI'), 'DM_CLI');
  return Array.isArray(data.actions) ? (data.actions as DmTokenActionEntry[]) : [];
}

export async function invokeDmUseAction(
  cfg: FvttConfig,
  argsObj: Record<string, unknown>,
  timeoutMs = 120000
): Promise<DmUseActionResult> {
  assertDmCfg(cfg);
  const tmpFile = path.join(os.tmpdir(), `fvtt-dm-use-${crypto.randomBytes(8).toString('hex')}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify(argsObj), 'utf8');
  try {
    const raw = await runExternalCli(
      cfg,
      ['use-action', '--json', `@${tmpFile}`, '--timeout', String(timeoutMs)],
      timeoutMs,
      { errPrefix: 'DM_CLI' }
    );
    const parsed = extractJsonObject(raw, 'DM_CLI');
    if ('ok' in parsed) {
      return {
        raw,
        ok: parsed.ok === true,
        error: parsed.error as { code?: string; message?: string } | undefined,
        data: parsed.data as DmUseActionResult['data']
      };
    }
    return { raw, ok: true, data: parsed as DmUseActionResult['data'] };
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

export async function invokeDmExecuteTurn(
  cfg: FvttConfig,
  actions: ArcaneExecuteTurnAction[],
  advance = false,
  timeoutMs = 120000
): Promise<{ raw: string; parsed: ArcaneExecuteTurnResponse }> {
  assertDmCfg(cfg);
  const tmpFile = path.join(os.tmpdir(), `fvtt-dm-turn-${crypto.randomBytes(8).toString('hex')}.json`);
  fs.writeFileSync(tmpFile, JSON.stringify({ actions, advance }), 'utf8');
  try {
    const raw = await runExternalCli(
      cfg,
      ['execute-turn', '--json', `@${tmpFile}`, '--yes', '--timeout', String(timeoutMs)],
      timeoutMs,
      { errPrefix: 'DM_CLI' }
    );
    const parsed = unwrapEnvelope(extractJsonObject(raw, 'DM_CLI'), 'DM_CLI') as ArcaneExecuteTurnResponse;
    return { raw, parsed };
  } finally {
    try { fs.unlinkSync(tmpFile); } catch { /* ignore */ }
  }
}

export async function invokeDmNextTurn(cfg: FvttConfig, timeoutMs = 30000): Promise<DmNextTurnResult> {
  assertDmCfg(cfg);
  const raw = await runExternalCli(cfg, ['next-turn', '--timeout', String(timeoutMs)], timeoutMs, {
    errPrefix: 'DM_CLI'
  });
  return unwrapEnvelope(extractJsonObject(raw, 'DM_CLI'), 'DM_CLI') as unknown as DmNextTurnResult;
}

export async function invokeDmBringFront(cfg: FvttConfig, timeoutMs = 10000): Promise<void> {
  assertDmCfg(cfg);
  await runExternalCli(cfg, ['bring-front'], timeoutMs, { errPrefix: 'DM_CLI' });
}
