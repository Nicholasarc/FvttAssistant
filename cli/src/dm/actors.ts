import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, parseFloatArg, parseIntArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

export interface ActorClassSummary {
  name: string;
  subclass: string | null;
  levels: number | null;
}

export interface ActorSummary {
  id: string;
  name: string;
  type: string;
  folder: string | null;
  level: number | null;
  classes: ActorClassSummary[];
  cr: number | null;
  xp: number | null;
  creatureType: string | null;
  source: string | null;
  hp: { value: number | null; max: number | null; temp: number };
  ac: number | null;
  size: string;
  walk: number | null;
  speeds: Record<string, number>;
  tokenWidth: number;
  tokenHeight: number;
  actorLink: boolean;
  disposition: number;
  itemsCount: number;
  activitiesCount: number;
  anomalies: string[];
}

interface ActorListResult {
  total: number;
  matched: number;
  truncated: boolean;
  counts: { characters: number; npcs: number; other: number };
  actors: ActorSummary[];
}

interface ActorDetailResult extends ActorSummary {
  abilities: Record<string, { value: number | null; mod: number | null; save: number | null }>;
  spells: Record<string, { value: number; max: number }>;
  resistances: string[];
  immunities: string[];
  conditionImmunities: string[];
  vulnerabilities: string[];
  items: Array<{
    id: string;
    name: string;
    type: string;
    level: number | null;
    prepared: boolean | number | null;
    uses: { value: number; max: number } | null;
    activities: Array<{
      id: string | null;
      type: string | null;
      activation: string | null;
      dc: number | null;
      save: string | null;
      damage: string[];
    }>;
  }>;
}

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm actors [list] [options]        紧凑角色/怪物目录（自带异常标记与 CR/XP）',
      '  fvtt-dm actors show <id|name> [opts]   查看单个 Actor 的精简战力卡（无 HTML 冗余）',
      '',
      '选项 (list):',
      '  --type <character|npc|all>  按类型过滤（默认 all）',
      '  --folder <name>             按文件夹名包含过滤',
      '  --search <text>             按名称/生物类型/文件夹/ID 过滤',
      '  --min-cr <n>                NPC 最低 CR',
      '  --max-cr <n>                NPC 最高 CR',
      '  --anomalies-only            仅列出有异常标记的 Actor',
      '  --limit <n>                 最大返回条数（默认 200）',
      '  --json                      输出 JSON',
      '  --config <path>             指定配置文件路径',
      '',
      '选项 (show):',
      '  --id <id> / --name <name>   也可通过位置参数传 <id|name>',
      '  --json                      输出 JSON'
    ].join('\n')
  );
}

function formatCr(cr: number | null): string {
  if (cr == null) return '?';
  if (cr === 0.125) return '1/8';
  if (cr === 0.25) return '1/4';
  if (cr === 0.5) return '1/2';
  return String(cr);
}

function formatClassList(a: ActorSummary): string {
  if (a.classes.length > 0) {
    return a.classes
      .map((c) => `${c.name}${c.subclass ? '/' + c.subclass : ''}${c.levels ? ' ' + c.levels : ''}`)
      .join(' + ');
  }
  return a.level != null ? `Lv${a.level}` : 'Lv?';
}

function formatHp(hp: ActorSummary['hp']): string {
  const base = `${hp.value ?? '?'}/${hp.max ?? '?'}`;
  return hp.temp > 0 ? `${base}(+${hp.temp}tmp)` : base;
}

function formatSpeed(a: ActorSummary): string {
  const entries = Object.entries(a.speeds || {});
  if (entries.length === 0) return a.walk != null ? `${a.walk}ft` : '?ft';
  const parts: string[] = [];
  if (a.speeds.walk) parts.push(`${a.speeds.walk}ft`);
  for (const [k, v] of entries) {
    if (k === 'walk') continue;
    parts.push(`${k} ${v}ft`);
  }
  return parts.join('/');
}

export function formatActorRow(a: ActorSummary): string {
  const anom = a.anomalies.length > 0;
  const tag = a.type === 'character' ? (anom ? '[PC!]' : '[PC ]') : a.type === 'npc' ? (anom ? '[NPC!]' : '[NPC]') : `[${a.type}]`;
  const parts: string[] = [
    `${tag} ${a.id}`,
    a.name,
    a.type === 'character'
      ? formatClassList(a)
      : `CR ${formatCr(a.cr)}${a.xp != null ? ` (${a.xp} XP)` : ''}`,
    `HP ${formatHp(a.hp)}`,
    `AC ${a.ac ?? '?'}`,
    `${a.tokenWidth}x${a.tokenHeight}`,
    formatSpeed(a)
  ];
  if (a.folder) parts.push(`folder=${a.folder}`);
  if (a.source) parts.push(a.source);
  if (anom) parts.push(`ANOMALY: ${a.anomalies.join(',')}`);
  return parts.join(' | ');
}

export async function runActorsCommand(argv: string[]): Promise<number> {
  let sub = 'list';
  let rest = argv;
  if (argv[0] && !argv[0].startsWith('-')) {
    if (argv[0] === 'list' || argv[0] === 'show') {
      sub = argv[0];
      rest = argv.slice(1);
    } else {
      throw new CliError('ACTORS_UNKNOWN_SUB', `未知 actors 子命令: ${argv[0]}（可用: list, show）`, 2);
    }
  }

  const { values, positionals } = parseArgs({
    args: rest,
    options: {
      type: { type: 'string', default: 'all' },
      folder: { type: 'string', default: '' },
      search: { type: 'string', default: '' },
      'min-cr': { type: 'string', default: '' },
      'max-cr': { type: 'string', default: '' },
      'anomalies-only': { type: 'boolean', default: false },
      limit: { type: 'string', default: '200' },
      id: { type: 'string', default: '' },
      name: { type: 'string', default: '' },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });

  if (values.help) {
    printHelp();
    return 0;
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    if (sub === 'show') {
      const query = values.id.trim() || values.name.trim() || (positionals[0] || '').trim();
      if (!query) throw new CliError('ACTORS_BAD_ARGS', 'actors show 需要提供 <id|name>（或 --id / --name）', 2);
      const d = await runDmSnippet<ActorDetailResult>(session, 'actors', { op: 'show', query });
      if (values.json) {
        console.log(JSON.stringify(d, null, 2));
        return 0;
      }
      console.log(formatActorRow(d));
      const abLine = Object.entries(d.abilities)
        .map(([k, v]) => `${k.toUpperCase()} ${v.value ?? '?'}(save ${v.save != null && v.save >= 0 ? '+' : ''}${v.save ?? '?'})`)
        .join(' ');
      if (abLine) console.log(`  ABILITIES: ${abLine}`);
      const slotLine = Object.entries(d.spells)
        .map(([k, v]) => `${k}=${v.value}/${v.max}`)
        .join(' ');
      if (slotLine) console.log(`  SLOTS: ${slotLine}`);
      if (d.resistances.length) console.log(`  DR: ${d.resistances.join(', ')}`);
      if (d.immunities.length) console.log(`  DI: ${d.immunities.join(', ')}`);
      if (d.conditionImmunities.length) console.log(`  CI: ${d.conditionImmunities.join(', ')}`);
      if (d.vulnerabilities.length) console.log(`  DV: ${d.vulnerabilities.join(', ')}`);
      const activeItems = d.items.filter((it) => it.activities.length > 0 || it.uses);
      console.log(`  ITEMS total=${d.itemsCount} withActivities=${activeItems.length}:`);
      for (const it of activeItems.slice(0, 25)) {
        const acts = it.activities
          .map((a) => {
            const bits = [a.type || 'act'];
            if (a.activation) bits.push(a.activation);
            if (a.save) bits.push(`DC${a.dc ?? '?'} ${a.save}`);
            if (a.damage.length) bits.push(a.damage.join('+'));
            return bits.join(' ');
          })
          .join('; ');
        const usesStr = it.uses ? ` uses=${it.uses.value}/${it.uses.max}` : '';
        console.log(`    - [${it.type}] ${it.name}${usesStr}${acts ? ` => ${acts}` : ''}`);
      }
      if (activeItems.length > 25) {
        console.log(`    ... (+${activeItems.length - 25} items)`);
      }
      return 0;
    }

    // list
    const minCr = values['min-cr'] !== '' ? parseFloatArg(values['min-cr'], Number.NaN) : null;
    const maxCr = values['max-cr'] !== '' ? parseFloatArg(values['max-cr'], Number.NaN) : null;
    if (minCr !== null && Number.isNaN(minCr)) throw new CliError('ACTORS_BAD_ARGS', `--min-cr 非法: ${values['min-cr']}`, 2);
    if (maxCr !== null && Number.isNaN(maxCr)) throw new CliError('ACTORS_BAD_ARGS', `--max-cr 非法: ${values['max-cr']}`, 2);
    const limit = parseIntArg(values.limit, 200);

    const res = await runDmSnippet<ActorListResult>(session, 'actors', {
      op: 'list',
      type: values.type,
      folder: values.folder || null,
      search: values.search || null,
      minCr,
      maxCr,
      anomaliesOnly: values['anomalies-only'],
      limit
    });

    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    console.log(
      `ACTORS total=${res.total} matched=${res.matched} (characters=${res.counts.characters}, npcs=${res.counts.npcs}${res.counts.other ? `, other=${res.counts.other}` : ''})${res.truncated ? ` [showing ${res.actors.length}]` : ''}`
    );
    for (const a of res.actors) {
      console.log(formatActorRow(a));
    }
    return 0;
  } finally {
    session.close();
  }
}
