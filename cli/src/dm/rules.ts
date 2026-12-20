import { parseArgs } from 'node:util';
import { loadCorpusEntries, searchCorpusRegex } from '../core/corpus.ts';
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

interface RulesContentResponse {
  title?: string;
  path?: string;
  content?: string;
}

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm rules <keyword> [--max 5] [--title-only] [--full] [--url <base>] [--json]',
      '  fvtt-dm rules --content <index> [--url <base>] [--json]              读取指定编号条目正文',
      '  fvtt-dm rules <regex> --local [--data <data.js>] [--max 6] [--json]  直查本地 5E 语料 data.js',
      '',
      '默认查询本地「5E 不全书」HTTP 搜索服务（http://127.0.0.1:13000，可用 FVTT_RULES_URL 覆盖）；',
      '加 --local（或传 --data）时离线正则检索 DATA_JS / FIVE_E_DATA。'
    ].join('\n')
  );
}

export async function runRulesCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      keyword: { type: 'string', default: '' },
      content: { type: 'string', default: '' },
      local: { type: 'boolean', default: false },
      data: { type: 'string', default: '' },
      max: { type: 'string', default: '5' },
      before: { type: 'string', default: '200' },
      after: { type: 'string', default: '600' },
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

  const base = (values.url || process.env.FVTT_RULES_URL || 'http://127.0.0.1:13000').replace(/\/+$/, '');
  const max = Math.max(1, parseIntArg(values.max, 5));

  // 1) Local corpus mode
  if (values.local || values.data) {
    const entries = loadCorpusEntries(values.data || undefined);
    if (values.content) {
      const idx = parseIntArg(values.content, -1);
      const entry = entries.find((e) => e.index === idx);
      if (!entry) {
        throw new CliError('RULES_NOT_FOUND', `本地语料中未找到 index=${values.content}`, 1);
      }
      if (values.json) {
        console.log(JSON.stringify(entry));
        return 0;
      }
      console.log(`=== [${entry.index}] ${entry.title} ===`);
      console.log(`path: ${entry.path}`);
      console.log('');
      console.log(entry.content);
      return 0;
    }

    const pattern = (values.keyword || positionals.join(' ')).trim();
    if (!pattern) {
      throw new CliError('RULES_BAD_ARGS', '请提供查询关键词/正则，例如: fvtt-dm rules "掩护" --local', 2);
    }
    const { hits, totalEntries } = searchCorpusRegex(entries, pattern, {
      maxHits: max,
      before: parseIntArg(values.before, 200),
      after: parseIntArg(values.after, 600),
      titleOnly: values['title-only']
    });
    if (values.json) {
      console.log(JSON.stringify({ mode: 'local', pattern, totalEntries, hits }));
      return 0;
    }
    console.log(`LOCAL_RULES hits=${hits.length} entries=${totalEntries} pattern=${pattern}`);
    for (const h of hits) {
      console.log(`--- [${h.index}] ${h.title} @${h.offset} (${h.path}) ---`);
      console.log(h.snippet);
    }
    if (hits.length === 0) {
      console.log('NO_HITS — 换同义词/更短的关键词，或去掉 --title-only');
    }
    return 0;
  }

  // 2) HTTP content fetch by index
  if (values.content) {
    const idx = parseIntArg(values.content, -1);
    if (idx < 0) throw new CliError('RULES_BAD_ARGS', `--content 需要非负整数索引: ${values.content}`, 2);
    let res: Response;
    try {
      res = await fetch(`${base}/api/content/${idx}`, { signal: AbortSignal.timeout(20000) });
    } catch (err) {
      console.log(`RULES_LOOKUP_FAILED: ${err instanceof Error ? err.message : String(err)}`);
      console.log('check FVTT_RULES_URL / start the 5E 不全书 search service (5echmweb_search) or pass --local');
      return 1;
    }
    if (!res.ok) {
      console.log(`RULES_LOOKUP_FAILED: HTTP ${res.status}`);
      return 1;
    }
    const doc = (await res.json()) as RulesContentResponse;
    if (values.json) {
      console.log(JSON.stringify({ index: idx, ...doc }));
      return 0;
    }
    console.log(`=== [${idx}] ${doc.title ?? ''} ===`);
    console.log(`path: ${doc.path ?? ''}`);
    console.log('');
    console.log(doc.content ?? '');
    return 0;
  }

  // 3) HTTP search
  const keyword = (values.keyword || positionals.join(' ')).trim();
  if (!keyword) {
    throw new CliError('RULES_BAD_ARGS', '请提供查询关键词，例如: fvtt-dm rules "掩护"', 2);
  }

  const endpoint = `${base}/api/search?keyword=${encodeURIComponent(keyword)}&pageSize=${max}${values['title-only'] ? '&titleOnly=true' : ''}`;

  let res: Response;
  try {
    res = await fetch(endpoint, { signal: AbortSignal.timeout(20000) });
  } catch (err) {
    console.log(`RULES_LOOKUP_FAILED: ${err instanceof Error ? err.message : String(err)}`);
    console.log('check FVTT_RULES_URL / start the 5E 不全书 search service (5echmweb_search) or pass --local');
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
