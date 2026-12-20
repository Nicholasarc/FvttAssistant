import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getCombatEngine, type CombatBattleContext } from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { loadDmConfig } from './guards.ts';
import { runDmSnippet } from './snippets.ts';
import { getTokenLabel, loadBattleTags } from './tags.ts';

function matchesFilter(target: string, filter: string): boolean {
  if (!filter) return true;
  return target.toLowerCase().includes(filter.toLowerCase());
}

export async function runActionsCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      token: { type: 'string', default: '' },
      match: { type: 'string', default: '' },
      all: { type: 'boolean', default: false },
      refresh: { type: 'boolean', default: false },
      'battle-id': { type: 'string', default: '' },
      'tags-file': { type: 'string', default: '' },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log(
      '用法: fvtt-dm actions [--token <TAG|名|id>] [--match <regex>] [--all] [--refresh] [--battle-id <id>] [--json]'
    );
    return 0;
  }

  const cfg = loadDmConfig(values.config);
  const tags = loadBattleTags(cfg, values['tags-file']);

  const cachePath = path.join(cfg.stateDir, 'battle-context-last.json');
  let bc: (CombatBattleContext & { engine?: string }) | null = null;
  if (!values.refresh && values['battle-id'] && fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as CombatBattleContext & { engine?: string };
      if (cached && cached.battleId === values['battle-id'] && cached.engine === cfg.engine) {
        bc = cached;
      }
    } catch { /* ignore stale cache */ }
  }
  if (!bc) {
    bc = await getCombatEngine(cfg).getDmBattleContext(cfg);
    try {
      fs.writeFileSync(cachePath, JSON.stringify({ ...bc, engine: cfg.engine }), 'utf8');
    } catch { /* ignore */ }
  }

  const matchRe = values.match ? new RegExp(values.match, 'i') : null;
  const combatants = Array.isArray(bc.combatants) ? bc.combatants : [];

  if (values.json) {
    console.log(JSON.stringify(bc));
    return 0;
  }

  console.log(`BATTLE ${bc.battleId ?? ''}`);
  if (combatants.length === 0) {
    console.log('NO_ACTIVE_COMBAT');
    return 0;
  }

  let shown = 0;
  for (const c of combatants) {
    const label = getTokenLabel(tags, c.tokenId);
    if (
      values.token &&
      !matchesFilter(label, values.token) &&
      !matchesFilter(c.name ?? '', values.token) &&
      !matchesFilter(c.tokenId, values.token)
    ) {
      continue;
    }
    const lines: string[] = [];
    for (const a of Array.isArray(c.actions) ? c.actions : []) {
      if (!values.all && a.kind !== 'attack' && a.kind !== 'save') continue;
      if (matchRe && !matchRe.test(`${a.itemName ?? ''} ${a.name ?? ''}`)) continue;
      lines.push(`  ${a.id} ${a.itemName ?? ''}/${a.name ?? ''} [${a.kind ?? ''}] ${a.summary ?? ''}`);
    }
    if (lines.length > 0) {
      console.log(`[${label}] ${c.name} (${c.tokenId})`);
      for (const l of lines) console.log(l);
      shown += lines.length;
    }
  }
  console.log(`(${shown} actions shown)`);
  return 0;
}

interface UseTokenEntry {
  tokenId: string;
  name: string;
  items: Array<{
    name: string;
    itemId: string;
    acts: Array<{
      id: string;
      name: string;
      type: string;
      act: string;
      v: number | null;
    }>;
  }>;
}

export async function runUsesCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      token: { type: 'string', default: '' },
      match: { type: 'string', default: '' },
      all: { type: 'boolean', default: false },
      'tags-file': { type: 'string', default: '' },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log('用法: fvtt-dm uses [--token <TAG|名|id>] [--match <regex>] [--all] [--json]');
    return 0;
  }

  const cfg = loadDmConfig(values.config);
  const tags = loadBattleTags(cfg, values['tags-file']);
  const matchRe = values.match ? new RegExp(values.match, 'i') : null;

  const session = new CdpSession(cfg);
  try {
    const tokens = await runDmSnippet<UseTokenEntry[]>(session, 'uses', {});
    if (values.json) {
      console.log(JSON.stringify(tokens));
      return 0;
    }
    for (const t of Array.isArray(tokens) ? tokens : []) {
      const label = getTokenLabel(tags, t.tokenId);
      if (
        values.token &&
        !matchesFilter(label, values.token) &&
        !matchesFilter(t.name ?? '', values.token) &&
        !matchesFilter(t.tokenId, values.token)
      ) {
        continue;
      }
      const lines: string[] = [];
      for (const it of t.items ?? []) {
        if (matchRe && !matchRe.test(it.name ?? '')) continue;
        for (const a of it.acts ?? []) {
          if (!values.all && !a.act) continue;
          const vPart = a.v !== null && a.v !== undefined ? ` ${a.v}` : '';
          lines.push(`  ${it.name}/${a.name}  itemId=${it.itemId}  activityId=${a.id}  [${a.type}; ${a.act}${vPart}]`);
        }
      }
      if (lines.length > 0) {
        console.log(`[${label}] ${t.name} token=${t.tokenId}`);
        for (const l of lines) console.log(l);
      }
    }
    return 0;
  } finally {
    session.close();
  }
}
