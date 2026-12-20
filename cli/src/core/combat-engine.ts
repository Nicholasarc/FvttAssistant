import type { CdpSession } from './cdp.ts';
import type { FvttConfig } from './config.ts';
import { nativeCombatEngine } from './native-combat.ts';

export interface CombatTurnContext {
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

export interface CombatActionInput {
  supported?: boolean;
  mode?: string;
  execution?: string;
  required?: string[];
  optional?: string[];
}

export interface CombatActionTarget {
  kind?: string | null;
  count?: number | null;
  range?: number | null;
}

export interface CombatAction {
  id: string;
  itemId?: string;
  itemName?: string;
  activityId?: string;
  activityName?: string;
  activation?: string;
  name: string;
  kind?: string;
  summary?: string;
  spellLevel?: number | null;
  slotAvailable?: boolean;
  usesAvailable?: boolean;
  available?: boolean;
  target?: CombatActionTarget;
  input?: CombatActionInput;
}

export interface CombatBattleCombatant {
  tokenId: string;
  name: string;
  actions: CombatAction[];
}

export interface CombatBattleContext {
  battleId?: string | null;
  combatants?: CombatBattleCombatant[];
}

export interface CombatExecuteTurnAction {
  actionId: string;
  targetTokenIds: string[];
  input?: Record<string, unknown>;
}

export interface CombatExecuteTurnResponse {
  status?: string;
  code?: string;
  message?: string;
  [key: string]: unknown;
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
    itemUses?: Record<string, { value: number; max: number }>;
    conditions?: string[];
    availableActionIds?: string[];
  };
  combatants?: DmTurnContextCombatant[];
}

export interface DmTokenActionEntry {
  actionId?: string;
  itemId?: string;
  itemName?: string;
  activityId?: string;
  activityName?: string;
  kind?: string;
  activation?: string;
  summary?: string;
  target?: CombatActionTarget;
  spellLevel?: number | null;
  slotAvailable?: boolean;
  inputContract?: {
    supported?: boolean;
    mode?: string;
    execution?: string;
    required?: string[];
    optional?: string[];
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface CombatAttackOutcome {
  d20?: unknown;
  total?: number | null;
  formula?: string | null;
  mode?: 'adv' | 'dis' | 'normal';
  isHit?: boolean | null;
  isCritical?: boolean | null;
  isFumble?: boolean | null;
}

export interface CombatBlockingDialog {
  id: string;
  title: string;
  isReaction?: boolean;
  text?: string;
  buttons?: Array<{ index: number; action: string | null; label: string }>;
}

export interface DmUseActionResult {
  raw: string;
  ok: boolean;
  error?: { code?: string; message?: string };
  data?: {
    status?: string;
    code?: string;
    message?: string;
    attack?: CombatAttackOutcome | null;
    hitTargets?: string[];
    failedSaves?: string[];
    savedTargets?: string[];
    dialogs?: CombatBlockingDialog[];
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
    workflowState?: string | null;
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

/**
 * 原生战斗引擎抽象接口（v1.0.0 起彻底脱离外部 arcanedesk-cli，全量基于原生 CDP 直连 Foundry）。
 */
export interface CombatEngine {
  readonly name: 'native';
  getPlTurnContext(cfg: FvttConfig, timeoutMs?: number, session?: CdpSession): Promise<CombatTurnContext>;
  getPlBattleContextForTokens(
    cfg: FvttConfig,
    allowedTokenIds: string[],
    timeoutMs?: number,
    session?: CdpSession
  ): Promise<CombatBattleCombatant[]>;
  executePlTurn(
    cfg: FvttConfig,
    actions: CombatExecuteTurnAction[],
    timeoutMs?: number,
    session?: CdpSession
  ): Promise<CombatExecuteTurnResponse>;
  getDmTurnContext(cfg: FvttConfig, timeoutMs?: number, session?: CdpSession): Promise<DmTurnContext>;
  getDmBattleContext(cfg: FvttConfig, timeoutMs?: number, session?: CdpSession): Promise<CombatBattleContext>;
  getDmTokenActions(
    cfg: FvttConfig,
    tokenId: string,
    timeoutMs?: number,
    session?: CdpSession
  ): Promise<DmTokenActionEntry[]>;
  useDmAction(
    cfg: FvttConfig,
    argsObj: Record<string, unknown>,
    timeoutMs?: number,
    session?: CdpSession
  ): Promise<DmUseActionResult>;
  executeDmTurn(
    cfg: FvttConfig,
    actions: CombatExecuteTurnAction[],
    advance?: boolean,
    timeoutMs?: number,
    session?: CdpSession
  ): Promise<{ raw: string; parsed: CombatExecuteTurnResponse }>;
  nextDmTurn(cfg: FvttConfig, timeoutMs?: number, session?: CdpSession): Promise<DmNextTurnResult>;
}

export { nativeCombatEngine };

export function getCombatEngine(_cfg?: Pick<FvttConfig, 'engine'>): CombatEngine {
  return nativeCombatEngine;
}
