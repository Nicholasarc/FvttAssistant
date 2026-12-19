import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FvttConfig } from './config.ts';
import { CliError } from './errors.ts';

function extractJsonObject(raw: string): Record<string, unknown> {
  if (!raw || !raw.trim()) {
    throw new CliError('PL_CLI_EMPTY', '外部 arcanedesk-cli 无输出');
  }
  const i = raw.indexOf('{');
  const j = raw.lastIndexOf('}');
  if (i < 0 || j < i) {
    throw new CliError('PL_CLI_NON_JSON', raw.slice(0, 300));
  }
  try {
    const parsed: unknown = JSON.parse(raw.slice(i, j + 1));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 顶层不是对象');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new CliError(
      'PL_CLI_BAD_JSON',
      `${err instanceof Error ? err.message : String(err)}: ${raw.slice(0, 200)}`
    );
  }
}

function unwrapEnvelope(parsed: Record<string, unknown>): Record<string, unknown> {
  if ('ok' in parsed) {
    if (parsed.ok !== true) {
      const errObj = (parsed.error && typeof parsed.error === 'object' ? parsed.error : {}) as Record<string, unknown>;
      const code = typeof errObj.code === 'string' ? errObj.code : 'PL_CLI_ERROR';
      const msg = typeof errObj.message === 'string' ? errObj.message : '';
      const details = errObj.details as { exceptionDetails?: { text?: string } } | undefined;
      const detail = details?.exceptionDetails?.text ? ` (${details.exceptionDetails.text})` : '';
      throw new CliError('PL_CLI_ERROR', `${code}: ${msg}${detail}`);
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
  timeoutMs: number
): Promise<string> {
  const baseArgs = [
    '--port',
    String(cfg.cdpPort),
    '--profile',
    cfg.profile,
    '--target-url',
    cfg.targetUrl,
    ...subArgs
  ];

  // PL 侧严禁解锁 debug-eval，显式剔除 ARCANE_FVTT_DEBUG_EVAL
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv.ARCANE_FVTT_DEBUG_EVAL;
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
      reject(new CliError('PL_CLI_TIMEOUT', `外部 arcanedesk-cli 超时 (${timeoutMs}ms)`));
    }, Math.max(5000, timeoutMs + 10000));

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => { stdout += chunk; });
    child.stderr?.on('data', (chunk: string) => { stderr += chunk; });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new CliError('PL_CLI_SPAWN_ERROR', `启动 arcanedesk-cli 失败 (${exe}): ${err.message}`));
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
