import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import type { ActorSummary } from './actors.ts';
import { loadDmConfig, splitListArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

// 2024 DMG Chapter 3: Combat Encounter Difficulty (XP Budget per Character)
const XP_BUDGET_2024: Record<number, { low: number; moderate: number; high: number }> = {
  1: { low: 50, moderate: 75, high: 100 },
  2: { low: 100, moderate: 150, high: 200 },
  3: { low: 150, moderate: 225, high: 400 },
  4: { low: 250, moderate: 375, high: 500 },
  5: { low: 500, moderate: 750, high: 1100 },
  6: { low: 600, moderate: 1000, high: 1400 },
  7: { low: 750, moderate: 1300, high: 1700 },
  8: { low: 1000, moderate: 1700, high: 2100 },
  9: { low: 1300, moderate: 2000, high: 2600 },
  10: { low: 1600, moderate: 2300, high: 3100 },
  11: { low: 1900, moderate: 2900, high: 4100 },
  12: { low: 2200, moderate: 3700, high: 4700 },
  13: { low: 2600, moderate: 4200, high: 5400 },
  14: { low: 2900, moderate: 4900, high: 6200 },
  15: { low: 3300, moderate: 5400, high: 7800 },
  16: { low: 3800, moderate: 6100, high: 9800 },
  17: { low: 4500, moderate: 7200, high: 11700 },
  18: { low: 5000, moderate: 8700, high: 14200 },
  19: { low: 5500, moderate: 10700, high: 17200 },
  20: { low: 6400, moderate: 13200, high: 22000 }
};

const CR_XP_2024: Record<string, number> = {
  '0': 0,
  '0.125': 25,
  '0.25': 50,
  '0.5': 100,
  '1': 200,
  '2': 450,
  '3': 700,
  '4': 1100,
  '5': 1800,
  '6': 2300,
  '7': 2900,
  '8': 3900,
  '9': 5000,
  '10': 5900,
  '11': 7200,
  '12': 8400,
  '13': 10000,
  '14': 11500,
  '15': 13000,
  '16': 15000,
  '17': 18000,
  '18': 20000,
  '19': 22000,
  '20': 25000,
  '21': 33000,
  '22': 41000,
  '23': 50000,
  '24': 62000,
  '25': 75000,
  '30': 155000
};

type Difficulty = 'low' | 'moderate' | 'high';

function parseCrToken(raw: string): number {
  const s = raw.trim();
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return a / b;
    throw new CliError('ENCOUNTER_BAD_CR', `CR 格式非法: ${raw}`, 2);
  }
  const n = Number(s);
  if (!Number.isFinite(n) || n < 0) throw new CliError('ENCOUNTER_BAD_CR', `CR 格式非法: ${raw}`, 2);
  return n;
}

function xpForCr(cr: number): number {
  const key = String(cr);
  const xp = CR_XP_2024[key];
  if (xp === undefined) throw new CliError('ENCOUNTER_UNSUPPORTED_CR', `未收录的 CR 数值: ${cr}`, 2);
  return xp;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm encounter budget [options]',
      '',
      '按 2024 DMG 规则计算遭遇 XP 预算与怪群平衡（不加多怪倍数）：',
      '  --party <lvl1,lvl2,...>          直接指定队伍各角色等级（如 6,6,6；纯离线，不连 CDP）',
      '  --party-actors <id|name,...>     从 Foundry 读取角色等级与当前血量',
      '  --difficulty <low|moderate|high> 目标难度（默认 moderate）',
      '  --crs <cr1,cr2,...>              直接指定怪物 CR 列表（如 5,3,1,1）',
      '  --monsters <id|name,...>         从 Foundry 读取怪物 CR/XP/HP/AC（可重复传同名或 ID）',
      '  --json                           输出 JSON',
      '  --config <path>                  指定配置文件路径'
    ].join('\n')
  );
}

export async function runEncounterCommand(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '-h' || sub === '--help' || sub === 'help') {
    printHelp();
    return 0;
  }
  if (sub !== 'budget') {
    throw new CliError('ENCOUNTER_UNKNOWN_SUB', `未知 encounter 子命令: ${sub}（可用: budget）`, 2);
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      party: { type: 'string', multiple: true },
      'party-actors': { type: 'string', multiple: true },
      difficulty: { type: 'string', default: 'moderate' },
      crs: { type: 'string', multiple: true },
      monsters: { type: 'string', multiple: true },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    printHelp();
    return 0;
  }

  const diffRaw = values.difficulty.trim().toLowerCase();
  if (!['low', 'moderate', 'high'].includes(diffRaw)) {
    throw new CliError('ENCOUNTER_BAD_DIFFICULTY', `--difficulty 必须是 low | moderate | high，收到: ${values.difficulty}`, 2);
  }
  const difficulty = diffRaw as Difficulty;

  const partyLevelsRaw = splitListArg(values.party);
  const partyActorQueries = splitListArg(values['party-actors']);
  const crListRaw = splitListArg(values.crs);
  const monsterQueries = splitListArg(values.monsters);

  if (partyLevelsRaw.length === 0 && partyActorQueries.length === 0) {
    throw new CliError('ENCOUNTER_BAD_ARGS', '需要 --party <6,6,6> 或 --party-actors <id|name,...>', 2);
  }

  let partyActors: ActorSummary[] = [];
  let monsterActors: ActorSummary[] = [];
  if (partyActorQueries.length > 0 || monsterQueries.length > 0) {
    const cfg = loadDmConfig(values.config);
    const session = new CdpSession(cfg);
    try {
      if (partyActorQueries.length > 0) {
        const res = await runDmSnippet<{ actors: ActorSummary[] }>(session, 'actors', {
          op: 'byIds',
          queries: partyActorQueries
        });
        partyActors = res.actors;
      }
      if (monsterQueries.length > 0) {
        const res = await runDmSnippet<{ actors: ActorSummary[] }>(session, 'actors', {
          op: 'byIds',
          queries: monsterQueries
        });
        monsterActors = res.actors;
      }
    } finally {
      session.close();
    }
  }

  const levels: number[] = [];
  for (const s of partyLevelsRaw) {
    const lv = Number.parseInt(s, 10);
    if (!Number.isFinite(lv) || lv < 1 || lv > 20) {
      throw new CliError('ENCOUNTER_BAD_LEVEL', `队伍等级必须在 1..20 之间: ${s}`, 2);
    }
    levels.push(lv);
  }
  for (const a of partyActors) {
    const lv = a.level ?? 1;
    if (lv < 1 || lv > 20) {
      throw new CliError('ENCOUNTER_BAD_LEVEL', `角色 ${a.name} 等级超出 1..20: ${lv}`, 2);
    }
    levels.push(lv);
  }

  const budgets = { low: 0, moderate: 0, high: 0 };
  for (const lv of levels) {
    const row = XP_BUDGET_2024[lv]!;
    budgets.low += row.low;
    budgets.moderate += row.moderate;
    budgets.high += row.high;
  }

  const monsters: Array<{ name: string; cr: number; xp: number; hp: number | null; ac: number | null; anomalies: string[] }> = [];
  for (const s of crListRaw) {
    const cr = parseCrToken(s);
    monsters.push({ name: `CR ${s}`, cr, xp: xpForCr(cr), hp: null, ac: null, anomalies: [] });
  }
  for (const m of monsterActors) {
    const cr = m.cr ?? 0;
    const xp = m.xp ?? xpForCr(cr);
    monsters.push({
      name: m.name,
      cr,
      xp,
      hp: m.hp.max ?? m.hp.value ?? null,
      ac: m.ac,
      anomalies: m.anomalies
    });
  }

  const targetBudget = budgets[difficulty];
  const totalMonsterXp = monsters.reduce((s, m) => s + m.xp, 0);
  const totalMonsterHp = monsters.every((m) => m.hp != null) ? monsters.reduce((s, m) => s + (m.hp || 0), 0) : null;
  const pct = targetBudget > 0 ? Math.round((totalMonsterXp / targetBudget) * 1000) / 10 : 0;

  let verdict: 'NO_MONSTERS' | 'UNDER' | 'ON_TARGET' | 'OVER' = 'NO_MONSTERS';
  if (monsters.length > 0) {
    if (totalMonsterXp > targetBudget) verdict = 'OVER';
    else if (pct >= 80) verdict = 'ON_TARGET';
    else verdict = 'UNDER';
  }

  const warnings: string[] = [];
  let partyHpNow: number | null = null;
  let partyHpMax: number | null = null;
  if (partyActors.length > 0) {
    partyHpNow = partyActors.reduce((s, a) => s + (a.hp.value ?? 0), 0);
    partyHpMax = partyActors.reduce((s, a) => s + (a.hp.max ?? 0), 0);
    const hpPct = partyHpMax > 0 ? Math.round((partyHpNow / partyHpMax) * 1000) / 10 : 100;
    if (hpPct < 70) {
      warnings.push(`PARTY_WOUNDED 队伍当前仅 ${partyHpNow}/${partyHpMax} HP (${hpPct}%)，纸面难度实际压力偏高`);
    }
    for (const a of partyActors) {
      if (a.hp.max && a.hp.value != null && a.hp.value / a.hp.max < 0.25) {
        warnings.push(`LOW_HP_PC ${a.name} 仅剩 ${a.hp.value}/${a.hp.max} HP`);
      }
      if (a.anomalies.length > 0) {
        warnings.push(`PC_ANOMALY ${a.name}: ${a.anomalies.join(',')}`);
      }
    }
  }
  for (const m of monsters) {
    if (m.anomalies.length > 0) {
      warnings.push(`MONSTER_ANOMALY ${m.name}: ${m.anomalies.join(',')}`);
    }
  }
  if (monsters.length > levels.length * 2) {
    warnings.push(`ACTION_ECONOMY 怪物数(${monsters.length})超过队伍人数 2 倍(${levels.length * 2})`);
  }

  const out = {
    ruleset: 'dnd5e-2024',
    partySize: levels.length,
    partyLevels: levels,
    partyHp: partyHpMax != null ? { value: partyHpNow, max: partyHpMax } : null,
    difficulty,
    budgets,
    targetBudget,
    monsters,
    totalMonsterXp,
    totalMonsterHp,
    budgetPct: pct,
    remainingXp: targetBudget - totalMonsterXp,
    verdict,
    warnings
  };

  if (values.json) {
    console.log(JSON.stringify(out, null, 2));
    return 0;
  }

  console.log(
    `ENCOUNTER_BUDGET (2024 DMG, 无多怪倍数) party=[${levels.join(',')}] (n=${levels.length}${partyHpMax != null ? `, HP ${partyHpNow}/${partyHpMax}` : ''})`
  );
  console.log(`  BUDGETS: low=${budgets.low} | moderate=${budgets.moderate} | high=${budgets.high} (target ${difficulty}=${targetBudget} XP)`);
  if (monsters.length > 0) {
    console.log(
      `  MONSTERS (${monsters.length}): total=${totalMonsterXp} XP (${pct}% of ${targetBudget}, remaining=${targetBudget - totalMonsterXp}, verdict=${verdict})${totalMonsterHp != null ? ` totalHP=${totalMonsterHp}` : ''}`
    );
    for (const m of monsters) {
      console.log(`    - ${m.name} | CR ${m.cr} | ${m.xp} XP${m.hp != null ? ` | HP ${m.hp}` : ''}${m.ac != null ? ` | AC ${m.ac}` : ''}`);
    }
  }
  for (const w of warnings) {
    console.log(`  WARN: ${w}`);
  }
  return 0;
}
