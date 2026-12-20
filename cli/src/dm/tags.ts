import fs from 'node:fs';
import path from 'node:path';
import type { FvttConfig } from '../core/config.ts';

export type BattleTagsMap = Record<string, string>;

export function loadBattleTags(cfg: FvttConfig, explicitPath?: string): BattleTagsMap {
  const tagsPath = explicitPath && explicitPath.trim()
    ? path.resolve(explicitPath.trim())
    : path.join(cfg.stateDir, 'battle-tags.json');
  if (!fs.existsSync(tagsPath)) return {};
  try {
    const text = fs.readFileSync(tagsPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: BattleTagsMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (v !== null && v !== undefined) out[k] = String(v);
    }
    return out;
  } catch {
    return {};
  }
}

export function getTokenLabel(tags: BattleTagsMap, tokenId: string): string {
  return tags[tokenId] ?? tokenId;
}
