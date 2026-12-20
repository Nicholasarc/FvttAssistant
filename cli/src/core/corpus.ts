import fs from 'node:fs';
import vm from 'node:vm';
import { CliError } from './errors.ts';

export interface CorpusEntry {
  index: number;
  content: string;
  title: string;
  path: string;
  _cat?: string;
}

export interface LookupSample {
  title: string;
  index: number;
  cat: string;
  heading: boolean;
  ctx: string;
}

export interface LookupCandidate {
  name: string;
  count: number;
  heading: number;
  catHit: number;
  byCat: Record<string, number>;
  samples: LookupSample[];
  score: number;
}

export interface LookupTermResult {
  term: string;
  scope: string[] | null;
  total: number;
  candidates: LookupCandidate[];
}

export const TYPE_TO_CATS: Record<string, string[]> = {
  spell: ['spell', 'class'],
  feat: ['class'],
  equipment: ['item'],
  weapon: ['item'],
  loot: ['item'],
  consumable: ['item'],
  container: ['item'],
  tool: ['item'],
  class: ['class'],
  subclass: ['class'],
  race: ['class'],
  background: ['class']
};

const CAT_RULES: Array<[string, RegExp]> = [
  ['spell', /法术详述|法术列表|法术速查|法术大全|^[一二三四五六七八九]环$|法术$/],
  ['item', /武器|护甲|冒险用品|装备|物品|宝藏|奇物|普通|非普通|珍稀|极珍稀|传奇|神器|工具/],
  ['class', /职业|子职|专长|背景|种族|物种|战技|流派/],
  ['creature', /怪物|生物|野兽|龙类|恶魔|魔鬼|亡灵/]
];

const entryCache = new Map<string, CorpusEntry[]>();

export function resolveCorpusPath(explicitPath?: string): string {
  const chosen = (explicitPath || process.env.DATA_JS || process.env.FIVE_E_DATA || '').trim();
  if (!chosen) {
    throw new CliError(
      'CORPUS_NO_DATA',
      '未指定本地 5E 语料文件：请传 --data <path/to/data.js>，或设置环境变量 DATA_JS / FIVE_E_DATA（仓库: https://github.com/DND5eChm/5echmweb_search）。',
      2
    );
  }
  if (!fs.existsSync(chosen)) {
    throw new CliError('CORPUS_NO_DATA', `找不到语料数据: ${chosen}`, 2);
  }
  return chosen;
}

export function loadCorpusEntries(explicitPath?: string): CorpusEntry[] {
  const dataPath = resolveCorpusPath(explicitPath);
  const cached = entryCache.get(dataPath);
  if (cached) return cached;

  const src = fs.readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, '');
  const arr = vm.runInNewContext(`${src}\n;contents`, {}, { timeout: 180000 }) as unknown[];
  if (!Array.isArray(arr)) {
    throw new CliError('CORPUS_INVALID', `语料文件未导出 contents 数组: ${dataPath}`);
  }
  const out: CorpusEntry[] = [];
  for (let i = 0; i + 2 < arr.length; i += 3) {
    out.push({
      index: i / 3,
      content: String(arr[i] ?? ''),
      title: String(arr[i + 1] ?? ''),
      path: String(arr[i + 2] ?? '')
    });
  }
  entryCache.set(dataPath, out);
  return out;
}

export function pageCategory(e: CorpusEntry): string {
  if (e._cat) return e._cat;
  const t = `${e.title} ${e.path}`;
  for (const [cat, re] of CAT_RULES) {
    if (re.test(t)) {
      e._cat = cat;
      return cat;
    }
  }
  e._cat = 'other';
  return 'other';
}

function buildRegex(term: string): RegExp {
  const parts = String(term)
    .trim()
    .split(/\s+/)
    .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(parts.join('\\s*'), 'gi');
}

function cleanName(raw: string): string {
  let s = (raw || '').trim();
  s = s.replace(/^(\d+|[一二三四五六七八九十]+)?\s*级\s*[：:]?\s*/, '');
  s = s.replace(/^[（(]\s*/, '').replace(/[）)]\s*$/, '');
  s = s.replace(/[、，,。；;：:｜|\-\s]+$/, '');
  s = s.replace(/[（(][^）)]*$/, '');
  return s.trim();
}

function isHeadingContext(content: string, end: number): boolean {
  const after = content.slice(end, end + 2);
  return end >= content.length || /^[\s\u3000：:、，,。.；;（(【\[｜|·…]/.test(after);
}

function englishRunAt(content: string, start: number, end: number): string {
  let a = start;
  let b = end;
  while (a > 0 && /[A-Za-z'’ -]/.test(content[a - 1])) a--;
  while (b < content.length && /[A-Za-z'’ -]/.test(content[b])) b++;
  return content.slice(a, b).trim();
}

function normalizeTerm(s: string): string {
  return String(s).replace(/\s+/g, ' ').trim().toLowerCase();
}

function scanTerm(
  entries: CorpusEntry[],
  term: string,
  catFilter: Set<string> | null,
  entryFilter?: ((e: CorpusEntry) => boolean) | null
): { total: number; candidates: LookupCandidate[] } {
  const re = buildRegex(term);
  const normTerm = normalizeTerm(term);
  const map = new Map<string, Omit<LookupCandidate, 'score'>>();

  for (const e of entries) {
    const cat = pageCategory(e);
    if (catFilter && !catFilter.has(cat)) continue;
    if (entryFilter && !entryFilter(e)) continue;

    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(e.content)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (normalizeTerm(englishRunAt(e.content, start, end)) !== normTerm) {
        if (m[0].length === 0) re.lastIndex++;
        continue;
      }
      const before = e.content.slice(Math.max(0, start - 40), start);
      const runMatch = before.match(/[\u4e00-\u9fff\u3007·（）()、：:\-]+[ \t\u3000]*$/);
      const name = cleanName(runMatch ? runMatch[0] : '');
      const key = name || '(未取到中文)';
      const partial = /^\s+[A-Za-z]/.test(e.content.slice(end, end + 3));
      const heading = !partial && isHeadingContext(e.content, end) && name.length > 0;

      const cur = map.get(key) ?? { name: key, count: 0, heading: 0, catHit: 0, byCat: {}, samples: [] };
      cur.count++;
      if (heading) cur.heading++;
      cur.catHit++;
      cur.byCat[cat] = (cur.byCat[cat] ?? 0) + 1;

      if (cur.samples.length < 2) {
        cur.samples.push({
          title: e.title,
          index: e.index,
          cat,
          heading,
          ctx: e.content.slice(Math.max(0, start - 30), end + 40).replace(/\s+/g, ' ').trim()
        });
      }
      map.set(key, cur);
      if (m[0].length === 0) re.lastIndex++;
    }
  }

  const list: LookupCandidate[] = [...map.values()]
    .map((c) => ({
      ...c,
      score:
        c.heading * 3 +
        c.count +
        Math.max(0, 6 - c.name.length) * 2 -
        (c.name.length > 8 ? 2 : 0) -
        (/^(你|我|其|该|此|并|或|与|和|在|把|将|对|使|如果|当|若)/.test(c.name) ? 3 : 0)
    }))
    .sort((a, b) => b.score - a.score || b.heading - a.heading || b.count - a.count);

  return { total: list.reduce((s, x) => s + x.count, 0), candidates: list };
}

export function lookupTerm(
  entries: CorpusEntry[],
  term: string,
  opts: { accept?: string[] | null; filterEntry?: ((e: CorpusEntry) => boolean) | null } = {}
): LookupTermResult {
  const accept = Array.isArray(opts.accept) && opts.accept.length > 0 ? new Set(opts.accept) : null;
  if (accept) {
    const scoped = scanTerm(entries, term, accept, opts.filterEntry);
    if (scoped.total > 0) {
      return { term: String(term), scope: [...accept], total: scoped.total, candidates: scoped.candidates };
    }
  }
  const all = scanTerm(entries, term, null, opts.filterEntry);
  return { term: String(term), scope: null, total: all.total, candidates: all.candidates };
}

export function pickTrustedName(result: LookupTermResult): { name: string; reason: string } {
  const real = result.candidates.filter((c) => c.name !== '(未取到中文)');
  if (!real.length) return { name: '', reason: '无候选' };

  const top = real[0];
  const nameLike = (n: string) =>
    /^[\u4e00-\u9fff·]{2,6}$/.test(n) && !/^(你|我|其|该|此|并|或|与|和|在|把|将|对|使|如果|当|若)/.test(n);
  const rival = real.find(
    (c) => c !== top && c.heading >= 2 && nameLike(c.name) && c.count >= Math.max(3, top.count * 0.5)
  );
  const isClean = /^[\u4e00-\u9fff·]{2,8}$/.test(top.name);
  if (!isClean) return { name: '', reason: '候选含杂质，需人工确认' };
  if (top.heading >= 1 && top.count >= 2 && !(rival && rival.heading >= 1)) {
    return { name: top.name, reason: '自动匹配（标题式，唯一）' };
  }
  if (real.length === 1 && top.count >= 3) {
    return { name: top.name, reason: '自动匹配（唯一候选）' };
  }
  if (rival) return { name: '', reason: `存在竞争候选（${top.name} / ${rival.name}），需人工确认` };
  return { name: '', reason: '证据不足，需人工确认' };
}

export function lookupComposite(
  entries: CorpusEntry[],
  name: string,
  accept?: string[] | null,
  filterEntry?: ((e: CorpusEntry) => boolean) | null
): { name: string; reason: string; result: LookupTermResult } {
  const full = lookupTerm(entries, name, { accept, filterEntry });
  const pick = pickTrustedName(full);
  if (pick.name) return { name: pick.name, reason: pick.reason, result: full };

  const parts = String(name)
    .split(/\s*[:：]\s*/)
    .filter(Boolean);
  if (parts.length < 2) return { name: '', reason: pick.reason, result: full };

  const subs = parts.map((part) => {
    const r = lookupTerm(entries, part, { accept, filterEntry });
    const pk = pickTrustedName(r);
    return { part, name: pk.name };
  });
  if (subs.every((s) => s.name)) {
    return { name: subs.map((s) => s.name).join('：'), reason: '组合译名（分项均命中）', result: full };
  }
  const detail = subs.map((s) => `${s.part}=${s.name || '无'}`).join(' / ');
  return { name: '', reason: `${pick.reason}；分项：${detail}`, result: full };
}

export interface PassageHit {
  index: number;
  title: string;
  path: string;
  heading: boolean;
  passage: string;
}

export function findPassage(
  entries: CorpusEntry[],
  term: string,
  opts: { index?: number | null; max?: number } = {}
): PassageHit | null {
  const max = opts.max && opts.max > 0 ? opts.max : 900;
  const re = new RegExp(
    String(term)
      .trim()
      .split(/\s+/)
      .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s*'),
    'i'
  );
  const pool = opts.index != null ? entries.filter((e) => e.index === opts.index) : entries;
  let best: { entry: CorpusEntry; at: number; len: number; score: number } | null = null;

  for (const e of pool) {
    const m = re.exec(e.content);
    if (!m) continue;
    const after = e.content.slice(m.index + m[0].length, m.index + m[0].length + 2);
    const heading =
      /^[\s\u3000：:、，,。.；;（(【\[｜|·…]/.test(after) || m.index + m[0].length >= e.content.length;
    const score = heading ? 3 : 1;
    if (!best || score > best.score) best = { entry: e, at: m.index, len: m[0].length, score };
    if (heading) break;
  }
  if (!best) return null;

  const start = Math.max(0, best.at - 40);
  let end = Math.min(best.entry.content.length, best.at + best.len + max);
  const tail = best.entry.content.slice(best.at + best.len, end);
  const stop = tail.search(/[｜|]\s*[A-Z]/);
  if (stop > 120) end = best.at + best.len + stop;
  const passage = best.entry.content.slice(start, end).replace(/\s+/g, ' ').trim();

  return {
    index: best.entry.index,
    title: best.entry.title,
    path: best.entry.path,
    heading: best.score === 3,
    passage
  };
}

export interface LocalSearchHit {
  index: number;
  title: string;
  path: string;
  offset: number;
  snippet: string;
}

export function searchCorpusRegex(
  entries: CorpusEntry[],
  pattern: string,
  opts: { maxHits?: number; before?: number; after?: number; titleOnly?: boolean } = {}
): { hits: LocalSearchHit[]; totalEntries: number } {
  const maxHits = opts.maxHits && opts.maxHits > 0 ? opts.maxHits : 6;
  const before = opts.before ?? 200;
  const after = opts.after ?? 600;
  let re: RegExp;
  try {
    re = new RegExp(pattern, 'gi');
  } catch {
    re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
  }

  const hits: LocalSearchHit[] = [];
  for (const e of entries) {
    if (hits.length >= maxHits) break;
    if (opts.titleOnly) {
      re.lastIndex = 0;
      if (!re.test(e.title)) continue;
      hits.push({
        index: e.index,
        title: e.title,
        path: e.path,
        offset: 0,
        snippet: e.content.slice(0, after).replace(/\s+/g, ' ').trim()
      });
      continue;
    }

    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(e.content)) !== null && hits.length < maxHits) {
      const a = Math.max(0, m.index - before);
      const b = Math.min(e.content.length, m.index + after);
      hits.push({
        index: e.index,
        title: e.title,
        path: e.path,
        offset: m.index,
        snippet: e.content.slice(a, b).replace(/\s+/g, ' ').trim()
      });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return { hits, totalEntries: entries.length };
}
