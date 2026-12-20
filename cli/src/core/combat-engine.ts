import type { FvttConfig } from './config.ts';
import {
  invokeDmBattleContext,
  invokeDmExecuteTurn,
  invokeDmNextTurn,
  invokeDmTokenActions,
  invokeDmTurnContext,
  invokeDmUseAction,
  invokePlBattleContextForTokens,
  invokePlExecuteTurn,
  invokePlTurnContext,
  type ArcaneBattleCombatant,
  type ArcaneBattleContext,
  type ArcaneExecuteTurnAction,
  type ArcaneExecuteTurnResponse,
  type ArcaneTurnContext,
  type DmNextTurnResult,
  type DmTokenActionEntry,
  type DmTurnContext,
  type DmUseActionResult
} from './arcanedesk.ts';

/**
 * 战斗引擎抽象接口（第二阶段彻底脱离 arcanedesk-cli 的唯一替换边界）。
 *
 * 当前仓库所有非战斗能力（CDP 连接、体检、场景、Token、账本、移动、模板、AoE、手动结算、
 * Effect、监听、角色 CRUD/建卡/传图、Plutonium 导入、规则检索、汉化）均已原生实现，
 * 仅以下 6 个战斗方法仍经由外部 arcanedesk-cli 适配器委托。
 */
export interface CombatEngine {
  readonly name: string;
  getPlTurnContext(cfg: FvttConfig, timeoutMs?: number): Promise<ArcaneTurnContext>;
  getPlBattleContextForTokens(cfg: FvttConfig, allowedTokenIds: string[], timeoutMs?: number): Promise<ArcaneBattleCombatant[]>;
  executePlTurn(cfg: FvttConfig, actions: ArcaneExecuteTurnAction[], timeoutMs?: number): Promise<ArcaneExecuteTurnResponse>;
  getDmTurnContext(cfg: FvttConfig, timeoutMs?: number): Promise<DmTurnContext>;
  getDmBattleContext(cfg: FvttConfig, timeoutMs?: number): Promise<ArcaneBattleContext>;
  getDmTokenActions(cfg: FvttConfig, tokenId: string, timeoutMs?: number): Promise<DmTokenActionEntry[]>;
  useDmAction(cfg: FvttConfig, argsObj: Record<string, unknown>, timeoutMs?: number): Promise<DmUseActionResult>;
  executeDmTurn(
    cfg: FvttConfig,
    actions: ArcaneExecuteTurnAction[],
    advance?: boolean,
    timeoutMs?: number
  ): Promise<{ raw: string; parsed: ArcaneExecuteTurnResponse }>;
  nextDmTurn(cfg: FvttConfig, timeoutMs?: number): Promise<DmNextTurnResult>;
}

export const arcanedeskCombatEngine: CombatEngine = {
  name: 'arcanedesk',
  getPlTurnContext: invokePlTurnContext,
  getPlBattleContextForTokens: invokePlBattleContextForTokens,
  executePlTurn: invokePlExecuteTurn,
  getDmTurnContext: invokeDmTurnContext,
  getDmBattleContext: invokeDmBattleContext,
  getDmTokenActions: invokeDmTokenActions,
  useDmAction: invokeDmUseAction,
  executeDmTurn: invokeDmExecuteTurn,
  nextDmTurn: invokeDmNextTurn
};

export function getCombatEngine(): CombatEngine {
  return arcanedeskCombatEngine;
}
