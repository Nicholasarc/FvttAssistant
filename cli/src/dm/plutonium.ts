import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, parseFloatArg, parseIntArg, splitListArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

function printHelp(): void {
  console.log(
    [
      'FVTT Assistant · Plutonium / 5e.tools 怪物检索与导入（原生 CDP 直连）',
      '用法:',
      '  fvtt-dm plutonium candidates [--min-cr 0] [--max-cr 10] [--q <text>] [--source XMM] [--limit 100] [--json]',
      '  fvtt-dm plutonium statblock --names "Werebear,Owlbear" [--source XMM] [--json]',
      '  fvtt-dm plutonium import --names "Werebear,Owlbear" [--source XMM] [--dry-run] [--json]',
      '',
      '说明:',
      '  - 默认 source=XMM（2024 Monster Manual），传 --source * 搜索全部来源',
      '  - import 自动按 flags.plutonium source+hash 去重并回读验证新创建的 Actor'
    ].join('\n')
  );
}

export async function runPlutoniumCommand(argv: string[]): Promise<number> {
  const [first, ...rest] = argv;
  if (!first || first === '-h' || first === '--help' || first === 'help') {
    printHelp();
    return 0;
  }
  const sub = first.toLowerCase();
  if (sub !== 'candidates' && sub !== 'statblock' && sub !== 'import') {
    throw new CliError('PLUTONIUM_UNKNOWN_SUB', `未知 plutonium 子命令: ${first}（可用: candidates, statblock, import）`, 2);
  }

  const { values, positionals } = parseArgs({
    args: rest,
    options: {
      'min-cr': { type: 'string', default: '' },
      'max-cr': { type: 'string', default: '' },
      q: { type: 'string', default: '' },
      source: { type: 'string', default: 'XMM' },
      limit: { type: 'string', default: '250' },
      names: { type: 'string', multiple: true },
      'dry-run': { type: 'boolean', default: false },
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
    if (sub === 'candidates') {
      const argObj: Record<string, unknown> = {
        op: 'candidates',
        source: values.source || 'XMM',
        q: values.q || positionals.join(' '),
        maxRows: parseIntArg(values.limit, 250)
      };
      if (values['min-cr'] !== '') argObj.minCR = parseFloatArg(values['min-cr'], 0);
      if (values['max-cr'] !== '') argObj.maxCR = parseFloatArg(values['max-cr'], 99);

      const res = await runDmSnippet<{
        count: number;
        shown: number;
        truncated: boolean;
        text: string;
        items: unknown[];
      }>(session, 'plutonium', argObj, { timeoutMs: 45000 });

      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`PLUTONIUM_CANDIDATES source=${values.source} total=${res.count} shown=${res.shown}${res.truncated ? ' (truncated)' : ''}`);
      if (res.text) console.log(res.text);
      return 0;
    }

    const nameList = [...splitListArg(values.names), ...positionals].filter(Boolean);
    if (nameList.length === 0) {
      throw new CliError('PLUTONIUM_BAD_ARGS', `${sub} 需要至少一个怪物名称（--names "Werebear,Owlbear" 或位置参数）`, 2);
    }

    if (sub === 'statblock') {
      const res = await runDmSnippet<{ count: number; text: string }>(
        session,
        'plutonium',
        { op: 'statblock', source: values.source || 'XMM', names: nameList },
        { timeoutMs: 45000 }
      );
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
      } else {
        console.log(res.text);
      }
      return 0;
    }

    // import
    const res = await runDmSnippet<{
      dryRun: boolean;
      source: string;
      results: Array<{
        name: string;
        skipped?: string;
        error?: string;
        planned?: { source: string; cr: unknown; hp: unknown };
        existing?: Array<{ id: string; name: string }>;
        created?: Array<{ id: string; name: string; cr: unknown; hpMax: unknown; ac: unknown; items: unknown; activities: unknown }>;
      }>;
    }>(
      session,
      'plutonium',
      { op: 'import', source: values.source || 'XMM', names: nameList, dryRun: values['dry-run'] },
      { timeoutMs: 90000 }
    );

    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }

    console.log(`PLUTONIUM_IMPORT${res.dryRun ? ' [DRYRUN]' : ''} source=${res.source} requested=${nameList.length}`);
    for (const item of res.results) {
      if (item.error) {
        console.log(`  [FAIL] ${item.name}: ${item.error}`);
      } else if (item.skipped) {
        const ids = (item.existing ?? []).map((e) => `${e.name}(${e.id})`).join(', ');
        console.log(`  [SKIP] ${item.name}: ${item.skipped} -> ${ids}`);
      } else if (item.planned) {
        console.log(`  [PLAN] ${item.name} (${item.planned.source}) CR=${String(item.planned.cr)} HP=${String(item.planned.hp)}`);
      } else if (item.created && item.created.length > 0) {
        for (const c of item.created) {
          console.log(
            `  [ OK ] ${c.name} (${c.id}) CR=${String(c.cr)} HP=${String(c.hpMax)} AC=${String(c.ac)} items=${String(c.items)} acts=${String(c.activities)}`
          );
        }
      } else {
        console.log(`  [WARN] ${item.name}: 未检测到新 Actor`);
      }
    }
    return res.results.some((r) => Boolean(r.error)) ? 1 : 0;
  } finally {
    session.close();
  }
}
