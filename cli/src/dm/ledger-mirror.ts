import fs from 'node:fs';
import path from 'node:path';
import type { FvttConfig } from '../core/config.ts';

export interface DeputyLedgerCombatant {
  name: string;
  tokenId: string;
  actorId?: string | null;
  max: {
    action: number;
    bonus: number;
    reaction: number;
    movementFt: number;
    legendary: number;
    lair: number;
    legendaryResistance: number;
  };
  state: {
    actionUsed: number;
    bonusUsed: number;
    reactionUsed: number;
    movementUsedFt: number;
    legendaryUsed: number;
    lrUsed: number;
    lairRound: number | null;
    lairUsed: number;
    turnKey: string | null;
  };
}

export interface DeputyLedgerEvent {
  id?: string;
  at?: string;
  round?: number;
  turnIndex?: number;
  kind?: string;
  tokenId?: string | null;
  name?: string | null;
  label?: string;
  detail?: string;
  cost?: string | null;
  costAmount?: number;
}

export interface DeputyLedger {
  schema?: string;
  battleId: string;
  sceneId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  round: number;
  turnIndex: number;
  journalId?: string;
  combatants?: Record<string, DeputyLedgerCombatant>;
  events?: DeputyLedgerEvent[];
  notes?: unknown[];
}

export function saveLedgerMirror(cfg: FvttConfig, ledger: DeputyLedger | null | undefined): string | null {
  if (!ledger || !ledger.battleId) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(ledger.battleId)) return null;
  const dir = path.join(cfg.ledgerDir, ledger.battleId);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, 'ledger.json');
  const content = `${JSON.stringify(ledger, null, 2)}\n`;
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
  return filePath;
}

export function loadLedgerMirror(cfg: FvttConfig, battleId: string): DeputyLedger | null {
  if (!battleId || !/^[A-Za-z0-9_-]+$/.test(battleId)) return null;
  const filePath = path.join(cfg.ledgerDir, battleId, 'ledger.json');
  if (!fs.existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')) as DeputyLedger;
    if (parsed && typeof parsed === 'object' && typeof parsed.battleId === 'string') {
      return parsed;
    }
  } catch {
    // Ignore unreadable local ledger file
  }
  return null;
}

export function loadLocalLedgers(cfg: FvttConfig, battleId?: string): Record<string, DeputyLedger> {
  const out: Record<string, DeputyLedger> = {};
  if (battleId) {
    const one = loadLedgerMirror(cfg, battleId);
    if (one) out[one.battleId] = one;
    return out;
  }
  if (!cfg.ledgerDir || !fs.existsSync(cfg.ledgerDir)) return out;
  try {
    const entries = fs
      .readdirSync(cfg.ledgerDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory() && /^[A-Za-z0-9_-]+$/.test(ent.name))
      .map((ent) => {
        const filePath = path.join(cfg.ledgerDir, ent.name, 'ledger.json');
        try {
          const st = fs.statSync(filePath);
          return { name: ent.name, mtimeMs: st.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((x): x is { name: string; mtimeMs: number } => x !== null)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 10);

    for (const ent of entries) {
      const one = loadLedgerMirror(cfg, ent.name);
      if (one) out[one.battleId] = one;
    }
  } catch {
    // Ignore unreadable ledger directory
  }
  return out;
}

export function formatLedger(ledger: DeputyLedger | null | undefined): string {
  if (!ledger) return 'LEDGER (none)';
  const events = Array.isArray(ledger.events) ? ledger.events : [];
  const lines: string[] = [
    `LEDGER ${ledger.battleId} R${ledger.round} i${ledger.turnIndex} updated=${ledger.updatedAt ?? ''} events=${events.length}`
  ];

  const entries = ledger.combatants ? Object.values(ledger.combatants) : [];
  for (const e of entries) {
    if (!e || !e.state || !e.max) continue;
    const s = e.state;
    const m = e.max;
    const lair = Number(m.lair) > 0
      ? `${s.lairRound === ledger.round ? Number(s.lairUsed || 0) : 0}/${m.lair}`
      : '-';
    lines.push(
      `  ${e.name} [${e.tokenId}] act=${s.actionUsed}/${m.action} bon=${s.bonusUsed}/${m.bonus} rea=${s.reactionUsed}/${m.reaction} move=${s.movementUsedFt}/${m.movementFt}ft leg=${s.legendaryUsed}/${m.legendary} lr=${s.lrUsed}/${m.legendaryResistance} lair=${lair}`
    );
  }

  const tail = events.length > 6 ? events.slice(-6) : events;
  for (const ev of tail) {
    if (!ev) continue;
    const costPart = ev.cost ? `${ev.cost} cost=${ev.costAmount ?? ''}` : ' cost=';
    lines.push(
      `  EV R${ev.round ?? ''}i${ev.turnIndex ?? ''} [${ev.kind ?? ''}] ${ev.tokenId ?? ''} ${ev.label ?? ''} ${costPart} ${ev.detail ?? ''}`.trimEnd()
    );
  }
  return lines.join('\n');
}

export function formatLedgerTokenLine(ledger: DeputyLedger | null | undefined, tokenId: string): string {
  if (!ledger) return 'LEDGER (none)';
  const e = ledger.combatants?.[tokenId];
  if (!e || !e.state || !e.max) {
    return `LEDGER ${ledger.battleId} R${ledger.round} i${ledger.turnIndex} events=${Array.isArray(ledger.events) ? ledger.events.length : 0}`;
  }
  const s = e.state;
  const m = e.max;
  const lair = Number(m.lair) > 0
    ? ` lair=${s.lairRound === ledger.round ? Number(s.lairUsed || 0) : 0}/${m.lair}`
    : '';
  const leg = Number(m.legendary) > 0 ? ` leg=${s.legendaryUsed}/${m.legendary}` : '';
  const lr = Number(m.legendaryResistance) > 0 ? ` lr=${s.lrUsed}/${m.legendaryResistance}` : '';
  return `LEDGER R${ledger.round} i${ledger.turnIndex} | ${e.name} [${e.tokenId}] act=${s.actionUsed}/${m.action} bon=${s.bonusUsed}/${m.bonus} rea=${s.reactionUsed}/${m.reaction} move=${s.movementUsedFt}/${m.movementFt}ft${leg}${lr}${lair}`;
}
