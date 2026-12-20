import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CdpSession } from '../core/cdp.ts';
import { loadLocalLedgers } from './ledger-mirror.ts';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BROWSER_DIR = path.join(THIS_DIR, 'browser');

export type DmSnippetName =
  | 'state'
  | 'uses'
  | 'watch'
  | 'ledger'
  | 'move'
  | 'action-helpers'
  | 'runner-helpers'
  | 'template'
  | 'aoe'
  | 'manual'
  | 'effect'
  | 'actors'
  | 'scene'
  | 'token'
  | 'journal'
  | 'plutonium'
  | 'dialog';

const cache = new Map<string, string>();

const GM_PREAMBLE = [
  'if (typeof game === "undefined" || !game?.ready) throw new Error("FOUNDRY_NOT_READY");',
  'if (!game?.user?.isGM) throw new Error("DM_REQUIRES_GM 当前账号不是 GM（" + (game?.user?.name || "unknown") + "）；DM 命令必须使用 GM 账号登录");'
].join('\n');

function readBrowserFile(filename: string): string {
  const cached = cache.get(filename);
  if (cached !== undefined) return cached;
  const full = path.join(BROWSER_DIR, filename);
  const src = fs.readFileSync(full, 'utf8');
  cache.set(filename, src);
  return src;
}

export function getDeputyLibSource(): string {
  return readBrowserFile('deputy-lib.js');
}

export function getSessionScriptSource(): string {
  return readBrowserFile('session.js');
}

export async function runDmSnippet<T = unknown>(
  session: CdpSession,
  name: DmSnippetName,
  arg: Record<string, unknown> = {},
  options: { withLib?: boolean; skipGmCheck?: boolean; timeoutMs?: number } = {}
): Promise<T> {
  const parts: string[] = [];
  if (!options.skipGmCheck) {
    parts.push(GM_PREAMBLE);
  }
  if (options.withLib) {
    parts.push(getDeputyLibSource());
  }
  parts.push(readBrowserFile(`${name}.js`));
  const needsLocalLedgers = Boolean(options.withLib || name === 'state');
  let effectiveArg = arg;
  if (needsLocalLedgers && session.config?.ledgerDir && arg.__localLedgers === undefined) {
    const battleHint = typeof arg.battleId === 'string' && arg.battleId.trim() ? arg.battleId.trim() : undefined;
    effectiveArg = { ...arg, __localLedgers: loadLocalLedgers(session.config, battleHint) };
  }
  return await session.evaluateAuditedAsync<T>(parts.join('\n'), effectiveArg, options.timeoutMs ?? 30000);
}

export async function runDmSessionOp<T = unknown>(
  session: CdpSession,
  query: Record<string, unknown>,
  timeoutMs = 30000
): Promise<T> {
  const body = `${getSessionScriptSource()}\nreturn await session(arg);`;
  let effectiveQuery = query;
  if (session.config?.ledgerDir && query.__localLedgers === undefined) {
    const battleHint = typeof query.battle === 'string' && query.battle.trim() ? query.battle.trim() : undefined;
    effectiveQuery = { ...query, __localLedgers: loadLocalLedgers(session.config, battleHint) };
  }
  return await session.evaluateAuditedAsync<T>(body, effectiveQuery, timeoutMs);
}
