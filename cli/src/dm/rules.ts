import { parseArgs } from 'node:util';
import { CliError } from '../core/errors.ts';
import { parseIntArg } from './guards.ts';

interface RulesSearchResponse {
  total?: number;
  results?: Array<{
    title?: string;
    index?: string | number;
    path?: string;
    preview?: string;
    content?: string;
  }>;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm rules <keyword> [--max 5] [--title-only] [--full] [--url <base>] [--json]',
      '',
      '查询本地「5E 不全书」搜索服务（默认 http://127.0.0.1:13000，可用 FVTT_RULES_URL 覆盖）。'
    ].join('\n')
  );
}

export async function runRulesCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      keyword: { type: 'string', default: '' },
      max: { type: 'string', default: '5' },
      'title-only': { type: 'boolean', default: false },
      full: { type: 'boolean', default: false },
      url: { type: 'string', default: '' },
      json: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });

  if (values.help) {
    printHelp();
    return 0;
  }

  const keyword = (values.keyword || positionals.join(' ')).trim();
  if (!keyword) {
    throw new CliError('RULES_BAD_ARGS', '请提供查询关键词，例如: fvtt-dm rules "掩护"', 2);
  }

  const max = Math.max(1, parseIntArg(values.max, 5));
  const base = (values.url || process.env.FVTT_RULES_URL || 'http://127.0.0.1:13000').replace(/\/+$/, '');
  const endpoint = `${base}/api/search?keyword=${encodeURIComponent(keyword)}&pageSize=${max}${values['title-only'] ? '&titleOnly=true' : ''}`;

  let res: Response;
  try {
    res = await fetch(endpoint, { signal: AbortSignal.timeout(20000) });
  } catch (err) {
    console.log(`RULES_LOOKUP_FAILED: ${err instanceof Error ? err.message : String(err)}`);
    console.log('check FVTT_RULES_URL / start the 5E 不全书 search service (5echmweb_search)');
    return 1;
  }
  if (!res.ok) {
    console.log(`RULES_LOOKUP_FAILED: HTTP ${res.status}`);
    return 1;
  }

  const data = (await res.json()) as RulesSearchResponse;
  if (values.json) {
    console.log(JSON.stringify(data));
    return 0;
  }

  const results = Array.isArray(data.results) ? data.results : [];
  console.log(`TOTAL ${data.total ?? results.length}  (pageSize=${max}, titleOnly=${String(values['title-only'])})`);
  let i = 0;
  for (const r of results) {
    i++;
    console.log(`[${i}] ${r.title ?? ''}  (index=${r.index ?? ''})`);
    console.log(`    path: ${r.path ?? ''}`);
    let txt = String(values.full ? (r.content ?? '') : (r.preview ?? '')).replace(/\s+/g, ' ').trim();
    if (!values.full && txt.length > 420) txt = `${txt.slice(0, 420)}…`;
    if (txt) console.log(`    ${txt}`);
  }
  if (results.length === 0) {
    console.log('NO_HITS — 换同义词/更短的关键词，或去掉 --title-only');
  }
  return 0;
}
