import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CdpSession } from '../core/cdp.ts';
import { getCombatEngine, type CombatBattleCombatant } from '../core/combat-engine.ts';
import type { FvttConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';

export interface PlRecommendationOp {
  actionId: string;
  targetTokenIds: string[];
  input?: Record<string, unknown>;
}

export interface PlRecommendationOption {
  id: string;
  label: string;
  rationale?: string;
  risk?: string;
  executable: boolean;
  ops?: PlRecommendationOp[];
  manual?: string;
}

export interface PlRecommendationRecord {
  schema: 'pl.recommend.v1';
  recId: string;
  status: 'issued' | 'executing' | 'executed' | 'stale' | 'expired' | 'failed' | 'indeterminate';
  createdAt: string;
  expiresAt: string;
  userId: string;
  userName: string;
  battleId: string;
  round: number;
  turnIndex: number;
  tokenId: string;
  activeName: string;
  actorId: string;
  summary: string;
  options: PlRecommendationOption[];
  staleReason?: string;
  startedAt?: string;
  finishedAt?: string;
  message?: string;
  receiptPath?: string;
}

interface ActionsCacheDoc {
  schema: 'pl.actions-cache.v1';
  engine?: string;
  battleId: string;
  cachedAt: string;
  tokenIds: string[];
  combatants: CombatBattleCombatant[];
}

export function writeJsonFile(filePath: string, obj: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const content = `${JSON.stringify(obj, null, 2)}\n`;
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

export function readJsonFile<T = unknown>(filePath: string): T {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(raw) as T;
}

export function getRecommendationPath(cfg: FvttConfig, recId: string): string {
  return path.join(cfg.plStateDir, 'recommendations', `${recId}.json`);
}

export function loadRecommendation(cfg: FvttConfig, recId: string): { path: string; rec: PlRecommendationRecord } {
  if (!/^r-[A-Za-z0-9]{4,32}$/.test(recId)) {
    throw new CliError('PL_BAD_RECID', '推荐 id 格式非法。');
  }
  const recPath = getRecommendationPath(cfg, recId);
  if (!fs.existsSync(recPath)) {
    throw new CliError('PL_REC_NOT_FOUND', recId);
  }
  const rec = readJsonFile<PlRecommendationRecord>(recPath);
  return { path: recPath, rec };
}

export function saveRecommendation(cfg: FvttConfig, rec: PlRecommendationRecord, updateLatest = false): string {
  const recPath = getRecommendationPath(cfg, rec.recId);
  writeJsonFile(recPath, rec);
  if (updateLatest) {
    writeJsonFile(path.join(cfg.plStateDir, 'latest.json'), rec);
  }
  return recPath;
}

export function saveReceipt(cfg: FvttConfig, fileName: string, receipt: unknown): string {
  const receiptPath = path.join(cfg.plStateDir, 'receipts', fileName);
  writeJsonFile(receiptPath, receipt);
  return receiptPath;
}

export function generateRecId(): string {
  return `r-${crypto.randomBytes(5).toString('hex')}`;
}

export function generateActorReceiptFilename(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `actor-${stamp}-${crypto.randomBytes(3).toString('hex')}.json`;
}

export async function getBattleActionsCached(
  cfg: FvttConfig,
  battleId: string,
  myTokenIds: string[],
  refresh = false,
  timeoutMs = 30000,
  session?: CdpSession
): Promise<{ combatants: CombatBattleCombatant[]; fromCache: boolean }> {
  const mine = Array.from(new Set(myTokenIds.filter(Boolean).map(String)));
  const safeId = battleId ? battleId.replace(/[^A-Za-z0-9_-]/g, '_') : '';
  const cachePath = safeId ? path.join(cfg.plStateDir, `actions-${safeId}.json`) : '';

  if (!refresh && cachePath && fs.existsSync(cachePath)) {
    try {
      const cached = readJsonFile<ActionsCacheDoc>(cachePath);
      const cachedAtMs = Date.parse(String(cached.cachedAt ?? ''));
      const cachedSet = new Set((cached.tokenIds ?? []).map(String));
      const allCovered = mine.every((id) => cachedSet.has(id));
      const engineMatches = (cached.engine ?? 'arcanedesk') === cfg.engine;
      if (
        cached.battleId === battleId &&
        engineMatches &&
        allCovered &&
        Number.isFinite(cachedAtMs) &&
        Date.now() - cachedAtMs < 30 * 60 * 1000
      ) {
        return { combatants: Array.isArray(cached.combatants) ? cached.combatants : [], fromCache: true };
      }
    } catch {
      // 缓存损坏时自动重拉
    }
  }

  const filtered = await getCombatEngine(cfg).getPlBattleContextForTokens(cfg, mine, timeoutMs, session);
  if (cachePath) {
    const doc: ActionsCacheDoc = {
      schema: 'pl.actions-cache.v1',
      engine: cfg.engine,
      battleId,
      cachedAt: new Date().toISOString(),
      tokenIds: mine,
      combatants: filtered
    };
    writeJsonFile(cachePath, doc);
  }
  return { combatants: filtered, fromCache: false };
}
