import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CdpSession } from './cdp.ts';
import type {
  CombatBattleCombatant,
  CombatBattleContext,
  CombatEngine,
  CombatExecuteTurnAction,
  CombatExecuteTurnResponse,
  CombatTurnContext,
  DmNextTurnResult,
  DmTokenActionEntry,
  DmTurnContext,
  DmUseActionResult
} from './combat-engine.ts';
import type { FvttConfig } from './config.ts';
import { CliError } from './errors.ts';

type NativeCombatScriptName = 'next-turn' | 'turn-context' | 'battle-context' | 'token-actions' | 'execute-action';

const BROWSER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser');
const scriptCache = new Map<string, string>();

function readBrowserScript(filename: string): string {
  const hit = scriptCache.get(filename);
  if (hit !== undefined) return hit;
  const src = fs.readFileSync(path.join(BROWSER_DIR, filename), 'utf8');
  scriptCache.set(filename, src);
  return src;
}

async function runWithSession<T>(
  cfg: FvttConfig,
  existingSession: CdpSession | undefined,
  fn: (session: CdpSession) => Promise<T>
): Promise<T> {
  if (existingSession) {
    return await fn(existingSession);
  }
  const session = new CdpSession(cfg);
  try {
    return await fn(session);
  } finally {
    session.close();
  }
}

async function evalCombatScript<T>(
  session: CdpSession,
  name: NativeCombatScriptName,
  arg: Record<string, unknown>,
  timeoutMs: number
): Promise<T> {
  const body = `${readBrowserScript('spell-rules.js')}\n${readBrowserScript('combat-lib.js')}\n${readBrowserScript(`${name}.js`)}`;
  return await session.evaluateAuditedAsync<T>(body, arg, timeoutMs);
}

function assertDmCfg(cfg: FvttConfig): void {
  if (cfg.mode !== 'gm') {
    throw new CliError('PL_MODE_BLOCKED', '当前处于 PL 模式，禁止调用 DM 引擎命令！');
  }
}

function assertPlCfg(cfg: FvttConfig): void {
  if (cfg.mode !== 'pl') {
    throw new CliError('PL_MODE_NOT_ACTIVE', '当前配置不是 PL 模式，禁止调用 PL 引擎命令！');
  }
}

interface NativeActionExecRaw {
  ok: boolean;
  status: string;
  code?: string | null;
  message?: string | null;
  workflowState?: string | null;
  attack?: {
    d20?: unknown;
    total?: number | null;
    formula?: string | null;
    mode?: 'adv' | 'dis' | 'normal';
    isHit?: boolean | null;
    isCritical?: boolean | null;
    isFumble?: boolean | null;
  } | null;
  hitTargets?: string[];
  failedSaves?: string[];
  savedTargets?: string[];
  dialogs?: Array<{
    id: string;
    title: string;
    isReaction?: boolean;
    text?: string;
    buttons?: Array<{ index: number; action: string | null; label: string }>;
  }>;
  damageRolled?: Array<{ formula?: string; total?: number; isCritical?: boolean }>;
  tokenDiffs?: Array<{
    tokenId?: string;
    name?: string;
    hpBefore?: number;
    hpAfter?: number;
    tempHpBefore?: number;
    tempHpAfter?: number;
    statusesAdded?: string[];
    statusesRemoved?: string[];
  }>;
  slotDiffs?: Record<string, { before: number; after: number }>;
  newMessageIds?: string[];
}

function extractTargetsFromUseActionArgs(argsObj: Record<string, unknown>): string[] {
  const targetSpec = argsObj.targetSpec as { tokenIds?: unknown } | undefined;
  if (targetSpec && Array.isArray(targetSpec.tokenIds)) {
    return targetSpec.tokenIds.map(String).filter(Boolean);
  }
  if (Array.isArray(argsObj.targetTokenIds)) {
    return argsObj.targetTokenIds.map(String).filter(Boolean);
  }
  return [];
}

async function executeActionList(
  cfg: FvttConfig,
  session: CdpSession,
  actions: CombatExecuteTurnAction[],
  plMode: boolean,
  timeoutMs: number
): Promise<{
  status: string;
  code?: string;
  message?: string;
  results: Array<{
    actionId: string;
    status: string;
    code?: string | null;
    message?: string | null;
    attack?: NativeActionExecRaw['attack'];
    hitTargets?: string[];
    failedSaves?: string[];
    savedTargets?: string[];
    dialogs?: NativeActionExecRaw['dialogs'];
    damageRolled?: unknown[];
    tokenDiffs?: unknown[];
    slotDiffs?: unknown;
  }>;
}> {
  // Bring Chrome tab to front to prevent background timer throttling of Midi-QOL workflows
  try {
    await session.bringToFront(5000);
  } catch { /* ignore if unsupported */ }

  const results: Array<{
    actionId: string;
    status: string;
    code?: string | null;
    message?: string | null;
    attack?: NativeActionExecRaw['attack'];
    hitTargets?: string[];
    failedSaves?: string[];
    savedTargets?: string[];
    dialogs?: NativeActionExecRaw['dialogs'];
    damageRolled?: unknown[];
    tokenDiffs?: unknown[];
    slotDiffs?: unknown;
  }> = [];

  let completedCount = 0;
  for (const act of actions) {
    const inp = (act.input && typeof act.input === 'object' ? act.input : {}) as Record<string, unknown>;
    const evalTimeout = Math.max(timeoutMs + 10000, 15000);
    const res = await evalCombatScript<NativeActionExecRaw>(
      session,
      'execute-action',
      {
        plMode,
        actionId: act.actionId,
        targetTokenIds: Array.isArray(act.targetTokenIds) ? act.targetTokenIds : [],
        attackRollMode: typeof inp.attackRollMode === 'string' ? inp.attackRollMode : '',
        attackMode: typeof inp.attackMode === 'string' ? inp.attackMode : '',
        spellLevel: inp.spellLevel ?? null,
        timeoutMs
      },
      evalTimeout
    );

    const status = res?.status || 'indeterminate';
    results.push({
      actionId: act.actionId,
      status,
      code: res?.code ?? null,
      message: res?.message ?? null,
      attack: res?.attack ?? null,
      hitTargets: res?.hitTargets ?? [],
      failedSaves: res?.failedSaves ?? [],
      savedTargets: res?.savedTargets ?? [],
      dialogs: res?.dialogs ?? [],
      damageRolled: res?.damageRolled ?? [],
      tokenDiffs: res?.tokenDiffs ?? [],
      slotDiffs: res?.slotDiffs ?? {}
    });

    if (status === 'completed') {
      completedCount += 1;
      continue;
    }

    if (status === 'indeterminate' || status === 'partial') {
      return {
        status,
        code: res?.code ?? undefined,
        message: res?.message ?? undefined,
        results
      };
    }

    if (completedCount > 0) {
      return {
        status: 'partial',
        code: res?.code ?? 'PARTIAL_EXECUTION',
        message: res?.message ?? `前 ${completedCount} 个动作已生效，后续动作失败`,
        results
      };
    }

    return {
      status,
      code: res?.code ?? undefined,
      message: res?.message ?? undefined,
      results
    };
  }

  return { status: 'completed', results };
}

/**
 * 原生 Foundry 13 / dnd5e 5.3.3 / Midi-QOL 13 战斗引擎（零外部 arcanedesk-cli 依赖）。
 */
export const nativeCombatEngine: CombatEngine = {
  name: 'native',

  async getPlTurnContext(cfg: FvttConfig, timeoutMs = 30000, session?: CdpSession): Promise<CombatTurnContext> {
    assertPlCfg(cfg);
    return await runWithSession(cfg, session, (s) =>
      evalCombatScript<CombatTurnContext>(s, 'turn-context', { plMode: true }, timeoutMs)
    );
  },

  async getPlBattleContextForTokens(
    cfg: FvttConfig,
    allowedTokenIds: string[],
    timeoutMs = 30000,
    session?: CdpSession
  ): Promise<CombatBattleCombatant[]> {
    assertPlCfg(cfg);
    const data = await runWithSession(cfg, session, (s) =>
      evalCombatScript<CombatBattleContext>(
        s,
        'battle-context',
        { plMode: true, allowedTokenIds: allowedTokenIds.filter(Boolean) },
        timeoutMs
      )
    );
    return Array.isArray(data?.combatants) ? data.combatants : [];
  },

  async executePlTurn(
    cfg: FvttConfig,
    actions: CombatExecuteTurnAction[],
    timeoutMs = 120000,
    session?: CdpSession
  ): Promise<CombatExecuteTurnResponse> {
    assertPlCfg(cfg);
    // PL 硬锁 advance = false —— 绝不替玩家自动推进回合
    return await runWithSession(cfg, session, async (s) => {
      const exec = await executeActionList(cfg, s, actions, true, timeoutMs);
      return {
        status: exec.status,
        ...(exec.code ? { code: exec.code } : {}),
        ...(exec.message ? { message: exec.message } : {}),
        advance: false,
        results: exec.results
      };
    });
  },

  async getDmTurnContext(cfg: FvttConfig, timeoutMs = 30000, session?: CdpSession): Promise<DmTurnContext> {
    assertDmCfg(cfg);
    return await runWithSession(cfg, session, (s) =>
      evalCombatScript<DmTurnContext>(s, 'turn-context', { plMode: false }, timeoutMs)
    );
  },

  async getDmBattleContext(cfg: FvttConfig, timeoutMs = 30000, session?: CdpSession): Promise<CombatBattleContext> {
    assertDmCfg(cfg);
    return await runWithSession(cfg, session, (s) =>
      evalCombatScript<CombatBattleContext>(s, 'battle-context', { plMode: false }, timeoutMs)
    );
  },

  async getDmTokenActions(
    cfg: FvttConfig,
    tokenId: string,
    timeoutMs = 30000,
    session?: CdpSession
  ): Promise<DmTokenActionEntry[]> {
    assertDmCfg(cfg);
    const data = await runWithSession(cfg, session, (s) =>
      evalCombatScript<{ tokenId: string; actions: DmTokenActionEntry[] }>(
        s,
        'token-actions',
        { tokenId },
        timeoutMs
      )
    );
    return Array.isArray(data?.actions) ? data.actions : [];
  },

  async useDmAction(
    cfg: FvttConfig,
    argsObj: Record<string, unknown>,
    timeoutMs = 120000,
    session?: CdpSession
  ): Promise<DmUseActionResult> {
    assertDmCfg(cfg);
    return await runWithSession(cfg, session, async (s) => {
      try {
        await s.bringToFront(5000);
      } catch { /* ignore */ }

      const targetTokenIds = extractTargetsFromUseActionArgs(argsObj);
      const evalTimeout = Math.max(timeoutMs + 10000, 15000);
      const res = await evalCombatScript<NativeActionExecRaw>(
        s,
        'execute-action',
        {
          plMode: false,
          sourceTokenId: typeof argsObj.sourceTokenId === 'string' ? argsObj.sourceTokenId : '',
          actionId: typeof argsObj.actionId === 'string' ? argsObj.actionId : '',
          itemId: typeof argsObj.itemId === 'string' ? argsObj.itemId : '',
          activityId: typeof argsObj.activityId === 'string' ? argsObj.activityId : '',
          targetTokenIds,
          attackRollMode: typeof argsObj.attackRollMode === 'string' ? argsObj.attackRollMode : '',
          attackMode: typeof argsObj.attackMode === 'string' ? argsObj.attackMode : '',
          spellLevel: argsObj.spellLevel ?? null,
          timeoutMs
        },
        evalTimeout
      );

      if (!res || res.ok === false) {
        const errPayload = {
          ok: false,
          error: {
            code: res?.code || 'USE_ACTION_FAILED',
            message: res?.message || `status=${res?.status || 'unknown'}`
          },
          data: res ?? undefined
        };
        return {
          raw: JSON.stringify(errPayload),
          ok: false,
          error: errPayload.error,
          data: {
            status: res?.status ?? 'rejected',
            damageRolled: res?.damageRolled ?? [],
            tokenDiffs: res?.tokenDiffs ?? [],
            slotDiffs: res?.slotDiffs ?? {},
            workflowState: res?.workflowState ?? null
          }
        };
      }

      const okPayload = {
        ok: true,
        data: {
          status: res.status,
          code: res.code ?? undefined,
          message: res.message ?? undefined,
          attack: res.attack ?? null,
          hitTargets: res.hitTargets ?? [],
          failedSaves: res.failedSaves ?? [],
          savedTargets: res.savedTargets ?? [],
          dialogs: res.dialogs ?? [],
          damageRolled: res.damageRolled ?? [],
          tokenDiffs: res.tokenDiffs ?? [],
          slotDiffs: res.slotDiffs ?? {},
          workflowState: res.workflowState ?? null
        }
      };
      return {
        raw: JSON.stringify(okPayload),
        ok: true,
        data: okPayload.data
      };
    });
  },

  async executeDmTurn(
    cfg: FvttConfig,
    actions: CombatExecuteTurnAction[],
    advance = false,
    timeoutMs = 120000,
    session?: CdpSession
  ): Promise<{ raw: string; parsed: CombatExecuteTurnResponse }> {
    assertDmCfg(cfg);
    return await runWithSession(cfg, session, async (s) => {
      const exec = await executeActionList(cfg, s, actions, false, timeoutMs);
      let nextTurnData: DmNextTurnResult | undefined;
      if (exec.status === 'completed' && advance) {
        nextTurnData = await evalCombatScript<DmNextTurnResult>(s, 'next-turn', {}, Math.min(timeoutMs, 30000));
      }
      const parsed: CombatExecuteTurnResponse = {
        status: exec.status,
        ...(exec.code ? { code: exec.code } : {}),
        ...(exec.message ? { message: exec.message } : {}),
        results: exec.results,
        ...(nextTurnData ? { combat: nextTurnData.combat } : {})
      };
      return {
        raw: JSON.stringify(parsed),
        parsed
      };
    });
  },

  async nextDmTurn(cfg: FvttConfig, timeoutMs = 30000, session?: CdpSession): Promise<DmNextTurnResult> {
    assertDmCfg(cfg);
    return await runWithSession(cfg, session, (s) =>
      evalCombatScript<DmNextTurnResult>(s, 'next-turn', {}, timeoutMs)
    );
  }
};
