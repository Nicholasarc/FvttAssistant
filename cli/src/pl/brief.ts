import fs from 'node:fs';
import path from 'node:path';
import type { FvttConfig } from '../core/config.ts';
import { readJsonFile, writeJsonFile } from './state.ts';

export interface BriefTokenInput {
  tokenId: string;
  name: string | null;
  mine: boolean;
  observable: boolean;
  disposition?: number;
  hasPlayerOwner?: boolean;
  isCharacter?: boolean;
  hp: { value: number | null; max: number | null; temp: number } | null;
  barPct: number | null;
  conditions: string[];
  defeated: boolean;
  inCombat: boolean;
}

export type FactionSide = 'ally' | 'foe' | 'neutral';

export function classifySide(t: BriefTokenInput): FactionSide {
  if (t.mine) return 'ally';
  if (t.disposition === 1) return 'ally';
  if (t.hasPlayerOwner || t.isCharacter) return 'ally';
  if (t.observable) return 'ally';
  if (t.disposition === -1) return 'foe';
  return 'neutral';
}

interface BriefSnapshotToken {
  tokenId: string;
  name: string;
  observable: boolean;
  hpVal: number | null;
  hpMax: number | null;
  down: boolean;
  defeated: boolean;
  conditions: string[];
}

interface BriefSnapshotDoc {
  schema: 'pl.brief.v1';
  battleId: string;
  round: number;
  index: number | null;
  savedAt: string;
  tokens: BriefSnapshotToken[];
}

export interface TacticalBrief {
  allies: {
    total: number;
    ok: number;
    wounded: number;
    crit: number;
    bloodied: number;
    down: number;
    downNames: string[];
    bloodiedNames: string[];
  };
  enemies: { total: number; alive: number; defeated: number; bloodied: number; bloodiedNames: string[] };
  neutral: { total: number; alive: number; defeated: number };
  deltas: {
    newlyDown: string[];
    newlyDefeated: string[];
    newlyEntered: string[];
    hpChanges: Array<{ name: string; from: number; to: number }>;
    newConditions: Array<{ name: string; cond: string }>;
    rewound: boolean;
    prevRound: number | null;
    prevIndex: number | null;
  };
  hasDeltas: boolean;
}

function isDownToken(t: BriefTokenInput): boolean {
  if (t.defeated) return true;
  if (t.conditions.includes('dead') || t.conditions.includes('unconscious')) return true;
  if (t.observable && t.hp && t.hp.value !== null && t.hp.value <= 0) return true;
  return false;
}

function briefPath(cfg: FvttConfig, battleId: string): string {
  const safeId = battleId.replace(/[^A-Za-z0-9_-]/g, '_');
  return path.join(cfg.plStateDir, `brief-${safeId}.json`);
}

export function buildTacticalBrief(
  cfg: FvttConfig,
  battle: { id: string; round: number; index: number | null } | null,
  tokens: BriefTokenInput[],
  persist = true
): TacticalBrief | null {
  if (!battle) return null;

  const combatToks = tokens.filter((t) => t.inCombat);
  const pool = combatToks.length > 0 ? combatToks : tokens.filter((t) => t.mine);

  const allies = {
    total: 0,
    ok: 0,
    wounded: 0,
    crit: 0,
    bloodied: 0,
    down: 0,
    downNames: [] as string[],
    bloodiedNames: [] as string[]
  };
  const enemies = { total: 0, alive: 0, defeated: 0, bloodied: 0, bloodiedNames: [] as string[] };
  const neutral = { total: 0, alive: 0, defeated: 0 };

  const curSnap: BriefSnapshotToken[] = [];
  for (const t of pool) {
    const label = t.name || t.tokenId;
    const down = isDownToken(t);
    const defeated = t.defeated || t.conditions.includes('dead');
    const side = classifySide(t);
    const isBloodied = t.conditions.includes('bloodied') || (t.barPct !== null && t.barPct <= 50);

    if (side === 'ally') {
      allies.total += 1;
      if (down) {
        allies.down += 1;
        allies.downNames.push(label);
      } else if (t.observable && t.hp && t.hp.value !== null && t.hp.max !== null && t.hp.max > 0) {
        const pct = (t.hp.value / t.hp.max) * 100;
        if (pct >= 70) allies.ok += 1;
        else if (pct >= 30) allies.wounded += 1;
        else allies.crit += 1;
      } else if (isBloodied) {
        allies.bloodied += 1;
        allies.bloodiedNames.push(label);
      } else {
        allies.ok += 1;
      }
      curSnap.push({
        tokenId: t.tokenId,
        name: label,
        observable: t.observable,
        hpVal: t.observable ? (t.hp?.value ?? null) : null,
        hpMax: t.observable ? (t.hp?.max ?? null) : null,
        down,
        defeated,
        conditions: [...t.conditions]
      });
    } else if (side === 'foe') {
      enemies.total += 1;
      if (defeated) {
        enemies.defeated += 1;
      } else {
        enemies.alive += 1;
        if (isBloodied) {
          enemies.bloodied += 1;
          enemies.bloodiedNames.push(label);
        }
      }
      // 防超游：快照绝不写入非 observable 单位的精确 HP
      curSnap.push({
        tokenId: t.tokenId,
        name: label,
        observable: false,
        hpVal: null,
        hpMax: null,
        down: defeated,
        defeated,
        conditions: [...t.conditions]
      });
    } else {
      neutral.total += 1;
      if (defeated) neutral.defeated += 1;
      else neutral.alive += 1;
      curSnap.push({
        tokenId: t.tokenId,
        name: label,
        observable: false,
        hpVal: null,
        hpMax: null,
        down: defeated,
        defeated,
        conditions: [...t.conditions]
      });
    }
  }

  const deltas: TacticalBrief['deltas'] = {
    newlyDown: [],
    newlyDefeated: [],
    newlyEntered: [],
    hpChanges: [],
    newConditions: [],
    rewound: false,
    prevRound: null,
    prevIndex: null
  };

  const file = briefPath(cfg, battle.id);
  let prev: BriefSnapshotDoc | null = null;
  if (fs.existsSync(file)) {
    try {
      const parsed = readJsonFile<BriefSnapshotDoc>(file);
      if (parsed && parsed.battleId === battle.id && Array.isArray(parsed.tokens)) {
        prev = parsed;
      }
    } catch {
      prev = null;
    }
  }

  if (prev) {
    if (
      battle.index !== null &&
      prev.index !== null &&
      (battle.round < prev.round || (battle.round === prev.round && battle.index < prev.index))
    ) {
      deltas.rewound = true;
      deltas.prevRound = prev.round;
      deltas.prevIndex = prev.index;
    }

    const prevMap = new Map(prev.tokens.map((p) => [p.tokenId, p]));
    for (const c of curSnap) {
      const p = prevMap.get(c.tokenId);
      if (!p) {
        deltas.newlyEntered.push(c.name);
        continue;
      }
      if (c.down && !p.down) {
        const orig = pool.find((x) => x.tokenId === c.tokenId);
        if (orig && classifySide(orig) === 'ally') {
          deltas.newlyDown.push(c.name);
        } else {
          deltas.newlyDefeated.push(c.name);
        }
      }
      if (c.observable && p.observable && c.hpVal !== null && p.hpVal !== null && c.hpVal !== p.hpVal) {
        deltas.hpChanges.push({ name: c.name, from: p.hpVal, to: c.hpVal });
      }
      const prevConds = new Set(p.conditions);
      for (const cond of c.conditions) {
        if (!prevConds.has(cond) && cond !== 'dead' && cond !== 'unconscious') {
          deltas.newConditions.push({ name: c.name, cond });
        }
      }
    }
  }

  if (persist) {
    const nextDoc: BriefSnapshotDoc = {
      schema: 'pl.brief.v1',
      battleId: battle.id,
      round: battle.round,
      index: battle.index,
      savedAt: new Date().toISOString(),
      tokens: curSnap
    };
    try {
      writeJsonFile(file, nextDoc);
    } catch {
      // 快照写入失败不影响只读状态主流程
    }
  }

  const hasDeltas =
    deltas.rewound ||
    deltas.newlyDown.length > 0 ||
    deltas.newlyDefeated.length > 0 ||
    deltas.newlyEntered.length > 0 ||
    deltas.hpChanges.length > 0 ||
    deltas.newConditions.length > 0;

  return { allies, enemies, neutral, deltas, hasDeltas };
}

export function formatBriefLines(b: TacticalBrief): string[] {
  const lines: string[] = [];
  const a = b.allies;
  const e = b.enemies;
  const n = b.neutral;
  let main = `PL BRIEF party=${a.total - a.down}/${a.total}(ok:${a.ok},wounded:${a.wounded},crit:${a.crit},bloodied:${a.bloodied},down:${a.down})`;
  if (a.downNames.length > 0) main += ` down=[${a.downNames.join(',')}]`;
  if (a.bloodiedNames.length > 0) main += ` party_bloodied=[${a.bloodiedNames.join(',')}]`;
  main += ` foes_alive=${e.alive} foes_defeated=${e.defeated}`;
  if (e.bloodied > 0) main += ` foes_bloodied=${e.bloodied}(${e.bloodiedNames.join(',')})`;
  if (n.total > 0) main += ` neutral_alive=${n.alive}`;
  lines.push(main);

  if (b.hasDeltas) {
    const parts: string[] = [];
    if (b.deltas.rewound) parts.push(`turn_rewound(from R${b.deltas.prevRound}:i${b.deltas.prevIndex})`);
    if (b.deltas.newlyDown.length > 0) parts.push(`newly_down=[${b.deltas.newlyDown.join(',')}]`);
    if (b.deltas.newlyDefeated.length > 0) parts.push(`newly_defeated=[${b.deltas.newlyDefeated.join(',')}]`);
    if (b.deltas.newlyEntered.length > 0) parts.push(`newly_entered=[${b.deltas.newlyEntered.join(',')}]`);
    if (b.deltas.hpChanges.length > 0) {
      parts.push(`hp=[${b.deltas.hpChanges.map((h) => `${h.name}:${h.from}->${h.to}`).join(',')}]`);
    }
    if (b.deltas.newConditions.length > 0) {
      parts.push(`cond=[${b.deltas.newConditions.map((x) => `${x.name}+${x.cond}`).join(',')}]`);
    }
    lines.push(`  BRIEF_DELTA ${parts.join(' ')}`);
  }
  return lines;
}
