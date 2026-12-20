import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  findPassage,
  loadCorpusEntries,
  lookupComposite,
  lookupTerm,
  TYPE_TO_CATS
} from '../core/corpus.ts';
import { CliError, extractErrorMessage, isCliError } from '../core/errors.ts';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const GLOSSARY_PATH = path.resolve(THIS_DIR, '..', '..', 'assets', 'glossary.json');

const DEFAULT_TYPES = ['feat', 'spell', 'equipment', 'weapon', 'loot', 'consumable', 'container', 'tool'];
const LOCKED_TYPES = new Set(['class', 'subclass', 'race', 'background']);

function stripHtml(html: string): string {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksTranslated(html: string): boolean {
  const text = stripHtml(html);
  if (text.length < 20) return false;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  return cjk / text.length > 0.15;
}

function normalizedJson(obj: unknown, depth = 0): string {
  if (depth > 80) return '"<too-deep>"';
  if (obj === null || obj === undefined) return 'null';
  if (typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) {
    return `[${obj.map((e) => normalizedJson(e, depth + 1)).join(',')}]`;
  }
  const rec = obj as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${normalizedJson(rec[k], depth + 1)}`).join(',')}}`;
}

function advancementComparable(adv: unknown): string {
  if (adv === null || adv === undefined) return 'null';
  const arr = Array.isArray(adv) ? adv : [adv];
  const stripped = arr.map((entry) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entry as Record<string, unknown>)) {
        if (k === 'title') continue; // 纯显示，允许翻译
        copy[k] = v;
      }
      return copy;
    }
    return entry;
  });
  return normalizedJson(stripped);
}

function readJsonFile<T>(filePath: string): T {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new CliError('TRANSLATE_FILE_NOT_FOUND', `找不到文件: ${filePath}`, 2);
  }
  try {
    const raw = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new CliError(
      'TRANSLATE_BAD_JSON',
      `JSON 解析失败 (${filePath}): ${err instanceof Error ? err.message : String(err)}`,
      2
    );
  }
}

interface ActorItem {
  _id: string;
  type: string;
  name: string;
  flags?: unknown;
  system?: {
    description?: { value?: string; chat?: string };
    identifier?: unknown;
    source?: unknown;
    levels?: unknown;
    classIdentifier?: unknown;
    advancement?: unknown;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface ActorExport {
  _id?: string;
  name?: string;
  items?: ActorItem[];
  [key: string]: unknown;
}

interface TodoItem {
  id: string;
  type: string;
  name: string;
  name_zh: string;
  name_reason: string;
  status: 'auto' | 'review' | 'skip';
  name_candidates: Array<{
    name: string;
    count: number;
    heading: number;
    title: string;
    index: number | null;
  }>;
  desc_len: number;
  description_zh: string;
  description?: string;
}

interface TodoFile {
  source: string;
  actor: string;
  generatedAt: string;
  policy: {
    translatableTypes: string[];
    lockedTypes: string[];
    glossary: string;
  };
  stats: {
    itemsTotal: number;
    translatable: number;
    auto: number;
    review: number;
    skip: number;
  };
  items: TodoItem[];
}

export function compareActorJsonFiles(originalPath: string, translatedPath: string): {
  ok: boolean;
  errors: string[];
  renamed: Array<{ type: string; from: string; to: string }>;
  descChanged: number;
} {
  const ja = readJsonFile<ActorExport>(originalPath);
  const jb = readJsonFile<ActorExport>(translatedPath);

  const errors: string[] = [];
  const renamed: Array<{ type: string; from: string; to: string }> = [];
  let descChanged = 0;

  if (ja._id !== jb._id) {
    errors.push(`actor _id 变化: ${String(ja._id)} -> ${String(jb._id)}`);
  }

  const aItems = Array.isArray(ja.items) ? ja.items : [];
  const bItems = Array.isArray(jb.items) ? jb.items : [];
  if (aItems.length !== bItems.length) {
    errors.push(`item 数量不一致: ${aItems.length} -> ${bItems.length}`);
  }

  const bById = new Map<string, ActorItem>();
  for (const it of bItems) {
    bById.set(String(it._id), it);
  }

  for (const it of aItems) {
    const jt = bById.get(String(it._id));
    if (!jt) {
      errors.push(`译卡缺少 item:「${it.name}」(${it._id})`);
      continue;
    }

    const label = `${it.type} / ${it.name}`;
    if (it.type !== jt.type) {
      errors.push(`type 被改动 [${label}]: ${it.type} -> ${jt.type}`);
    }

    const aSys = it.system ?? {};
    const bSys = jt.system ?? {};
    const protectedFields: Array<[string, unknown, unknown]> = [
      ['system.identifier', aSys.identifier, bSys.identifier],
      ['system.source', aSys.source, bSys.source],
      ['system.levels', aSys.levels, bSys.levels],
      ['system.classIdentifier', aSys.classIdentifier, bSys.classIdentifier],
      ['flags', it.flags, jt.flags]
    ];
    for (const [field, aVal, bVal] of protectedFields) {
      if (normalizedJson(aVal) !== normalizedJson(bVal)) {
        errors.push(`受保护字段被改动 [${label}]: ${field}`);
      }
    }

    if (advancementComparable(aSys.advancement) !== advancementComparable(bSys.advancement)) {
      errors.push(`受保护字段被改动 [${label}]: system.advancement`);
    }

    if (LOCKED_TYPES.has(it.type)) {
      if (it.name !== jt.name) {
        errors.push(`红线：受锁类型名被改动 [${it.type}] 『${it.name}』->『${jt.name}』`);
      }
    } else if (it.name !== jt.name) {
      renamed.push({ type: it.type, from: it.name, to: jt.name });
    }

    const aDesc = String(aSys.description?.value ?? '');
    const bDesc = String(bSys.description?.value ?? '');
    if (aDesc !== bDesc) descChanged++;
  }

  return { ok: errors.length === 0, errors, renamed, descChanged };
}

function printHelp(): void {
  console.log(
    [
      'FVTT Assistant · 人物卡离线汉化工具箱（纯离线 JSON 处理，DM/PL 通用）',
      '用法: fvtt translate <subcommand> [options]',
      '',
      '子命令:',
      '  extract <actor.json> [-o todo.json] [--types ...] [--with-desc] [--force] [--data <data.js>]',
      '      抽出可翻译条目，结合本地 5E 语料自动匹配建议译名（默认跳过已含中文的条目）',
      '  apply <actor.json> <todo.json> [-o out.CN.json]',
      '      将 todo.json 的译名与译文写回新文件（原卡不覆盖；硬锁 class/subclass/race/background）',
      '  compare <original.json> <translated.json> [--json]',
      '      校验原卡与译卡差异，确保 0 受保护字段/职业名违规',
      '  lookup [--type <itemType>] [--spell] [--brief] [--ctx] [--json] [--data <data.js>] <term...>',
      '      在本地 5E 不全书语料中按类型反查权威中文译名（同名不同义自动区分）',
      '  passage <term> [--index N] [--max 900] [--json] [--data <data.js>]',
      '      精确截取语料中某条目的正文片段（省上下文）',
      '  glossary [--json]',
      '      输出 2024 PHB 标准术语表路径与内容'
    ].join('\n')
  );
}

export async function runTranslateCommand(argv: string[]): Promise<number> {
  try {
    const [first, ...rest] = argv;
    if (!first || first === '-h' || first === '--help' || first === 'help') {
      printHelp();
      return 0;
    }
    const sub = first.toLowerCase();

    if (sub === 'glossary') {
      const { values } = parseArgs({
        args: rest,
        options: {
          json: { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: false
      });
      if (values.help) {
        printHelp();
        return 0;
      }
      const data = readJsonFile<Record<string, unknown>>(GLOSSARY_PATH);
      if (values.json) {
        console.log(JSON.stringify({ path: GLOSSARY_PATH, glossary: data }, null, 2));
      } else {
        console.log(`GLOSSARY ${GLOSSARY_PATH}`);
        console.log(JSON.stringify(data, null, 2));
      }
      return 0;
    }

    if (sub === 'extract') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          out: { type: 'string', short: 'o', default: '' },
          types: { type: 'string', default: '' },
          'with-desc': { type: 'boolean', default: false },
          force: { type: 'boolean', default: false },
          data: { type: 'string', default: '' },
          'no-corpus': { type: 'boolean', default: false },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: true
      });
      if (values.help) {
        printHelp();
        return 0;
      }
      const actorPath = positionals[0];
      if (!actorPath) {
        throw new CliError('TRANSLATE_BAD_ARGS', '用法: fvtt translate extract <actor.json> [-o todo.json] [--data <data.js>]', 2);
      }
      const actor = readJsonFile<ActorExport>(actorPath);
      const items = Array.isArray(actor.items) ? actor.items : [];
      const typesList = values.types
        ? values.types.split(',').map((s) => s.trim()).filter(Boolean)
        : DEFAULT_TYPES;
      const allowed = new Set(typesList);
      const targets = items.filter((it) => allowed.has(it.type) && !LOCKED_TYPES.has(it.type));

      const entries = values['no-corpus'] ? null : loadCorpusEntries(values.data || undefined);

      const todoItems: TodoItem[] = targets.map((it) => {
        const desc = String(it.system?.description?.value ?? '');
        const translated = !values.force && looksTranslated(desc);

        let nameZh = translated ? it.name : '';
        let nameReason = translated ? '已翻译，跳过' : '未查语料（--no-corpus），需人工确认';
        let candidates: TodoItem['name_candidates'] = [];

        if (entries) {
          const filterEntry =
            it.type === 'spell' ? (e: { title: string; path: string }) => /万法大全|法术速查/.test(`${e.title} ${e.path}`) : null;
          const composed = lookupComposite(entries, it.name, TYPE_TO_CATS[it.type], filterEntry);
          if (!translated) {
            nameZh = composed.name;
            nameReason = composed.reason;
          }
          candidates = composed.result.candidates
            .filter((c) => c.name !== '(未取到中文)')
            .slice(0, 3)
            .map((c) => ({
              name: c.name,
              count: c.count,
              heading: c.heading,
              title: c.samples[0]?.title ?? '',
              index: c.samples[0]?.index ?? null
            }));
        }

        const status: TodoItem['status'] = translated ? 'skip' : nameZh ? 'auto' : 'review';
        const row: TodoItem = {
          id: it._id,
          type: it.type,
          name: it.name,
          name_zh: nameZh,
          name_reason: nameReason,
          status,
          name_candidates: candidates,
          desc_len: stripHtml(desc).length,
          description_zh: ''
        };
        if (values['with-desc']) row.description = desc;
        return row;
      });

      const stats = {
        itemsTotal: items.length,
        translatable: todoItems.length,
        auto: todoItems.filter((x) => x.status === 'auto').length,
        review: todoItems.filter((x) => x.status === 'review').length,
        skip: todoItems.filter((x) => x.status === 'skip').length
      };

      const todo: TodoFile = {
        source: path.resolve(actorPath),
        actor: String(actor.name ?? ''),
        generatedAt: new Date().toISOString(),
        policy: {
          translatableTypes: [...allowed],
          lockedTypes: [...LOCKED_TYPES],
          glossary: GLOSSARY_PATH
        },
        stats,
        items: todoItems
      };

      const outPath = path.resolve(values.out || actorPath.replace(/\.json$/i, '') + '.todo.json');
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${JSON.stringify(todo, null, 2)}\n`, 'utf8');
      console.log(`EXTRACTED ${outPath}`);
      console.log(
        `STATS total=${stats.itemsTotal} translatable=${stats.translatable} auto=${stats.auto} review=${stats.review} skip=${stats.skip}`
      );
      return 0;
    }

    if (sub === 'apply') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          out: { type: 'string', short: 'o', default: '' },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: true
      });
      if (values.help) {
        printHelp();
        return 0;
      }
      const [actorPath, todoPath] = positionals;
      if (!actorPath || !todoPath) {
        throw new CliError('TRANSLATE_BAD_ARGS', '用法: fvtt translate apply <actor.json> <todo.json> [-o out.CN.json]', 2);
      }

      const actor = readJsonFile<ActorExport>(actorPath);
      const todo = readJsonFile<TodoFile>(todoPath);
      const items = Array.isArray(actor.items) ? actor.items : [];
      const byId = new Map(items.map((it) => [String(it._id), it]));
      const allowed = new Set(todo.policy?.translatableTypes ?? []);

      const errors: string[] = [];
      let changedName = 0;
      let changedDesc = 0;
      let untouched = 0;

      for (const t of todo.items ?? []) {
        const item = byId.get(String(t.id));
        if (!item) {
          errors.push(`找不到 item: ${t.type} 「${t.name}」 (${t.id})`);
          continue;
        }
        if (item.type !== t.type) {
          errors.push(`类型不符: ${t.id} 卡内是 ${item.type}，todo 是 ${t.type}`);
          continue;
        }
        if (LOCKED_TYPES.has(item.type)) {
          errors.push(`禁止改动受锁类型: ${item.type} 「${item.name}」`);
          continue;
        }
        if (allowed.size > 0 && !allowed.has(item.type)) {
          errors.push(`类型不在白名单: ${item.type} 「${item.name}」`);
          continue;
        }
        const hasName = typeof t.name_zh === 'string' && t.name_zh.trim().length > 0;
        const hasDesc = typeof t.description_zh === 'string' && t.description_zh.trim().length > 0;
        if (!hasName && !hasDesc) {
          untouched++;
          continue;
        }
        if (hasName) {
          item.name = t.name_zh.trim();
          changedName++;
        }
        if (hasDesc) {
          item.system = item.system ?? {};
          item.system.description = item.system.description ?? {};
          item.system.description.value = t.description_zh;
          changedDesc++;
        }
      }

      if (errors.length > 0) {
        console.error(`拒绝写回，存在 ${errors.length} 个问题：`);
        for (const e of errors) console.error(`  ! ${e}`);
        return 1;
      }

      const outPath = path.resolve(values.out || actorPath.replace(/\.json$/i, '') + '.CN.json');
      if (path.resolve(actorPath).toLowerCase() === outPath.toLowerCase()) {
        throw new CliError('TRANSLATE_OVERWRITE_BLOCKED', '禁止覆盖原卡文件；请使用 .CN.json 或另指定 -o 输出路径。', 2);
      }
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, `${JSON.stringify(actor, null, 2)}\n`, 'utf8');
      console.log(`APPLIED ${outPath}`);
      console.log(`改名 ${changedName} 条，改描述 ${changedDesc} 条，未处理 ${untouched} 条`);
      console.log(`下一步校验: fvtt translate compare "${actorPath}" "${outPath}"`);
      return 0;
    }

    if (sub === 'compare') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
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
      const [origPath, transPath] = positionals;
      if (!origPath || !transPath) {
        throw new CliError('TRANSLATE_BAD_ARGS', '用法: fvtt translate compare <original.json> <translated.json>', 2);
      }
      const res = compareActorJsonFiles(origPath, transPath);
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return res.ok ? 0 : 1;
      }
      console.log(`COMPARE ok=${String(res.ok)} violations=${res.errors.length} renamed=${res.renamed.length} descChanged=${res.descChanged}`);
      for (const e of res.errors) {
        console.log(`  [FAIL] ${e}`);
      }
      if (res.ok) {
        console.log('校验通过：0 违规，所有受保护字段与职业/子职业名均未改动。');
      }
      return res.ok ? 0 : 1;
    }

    if (sub === 'lookup') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          type: { type: 'string', default: '' },
          spell: { type: 'boolean', default: false },
          brief: { type: 'boolean', default: false },
          ctx: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
          data: { type: 'string', default: '' },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: true
      });
      if (values.help) {
        printHelp();
        return 0;
      }
      if (positionals.length === 0) {
        throw new CliError('TRANSLATE_BAD_ARGS', '用法: fvtt translate lookup [--type <itemType>] [--spell] [--brief] "English Name" ...', 2);
      }
      const entries = loadCorpusEntries(values.data || undefined);
      const accept = values.type ? TYPE_TO_CATS[values.type] ?? null : null;
      const filterEntry = values.spell
        ? (e: { title: string; path: string }) => /万法大全|法术速查/.test(`${e.title} ${e.path}`)
        : null;
      const results = positionals.map((t) => lookupTerm(entries, t, { accept, filterEntry }));

      if (values.json) {
        console.log(JSON.stringify({ type: values.type || null, results }, null, 2));
        return 0;
      }
      if (values.brief) {
        for (const r of results) {
          const tops = r.candidates
            .filter((c) => c.name !== '(未取到中文)')
            .slice(0, 3)
            .map((c) => `${c.name}${c.heading ? '*' : ''}×${c.count}`)
            .join(' | ');
          console.log(`${r.term}\t${tops || '（无）'}`);
        }
        return 0;
      }
      for (const r of results) {
        const scope = values.type ? `（按 ${values.type} 优先）` : '';
        console.log(`=== ${r.term}${scope}  命中 ${r.total} ===`);
        if (!r.total) {
          console.log('  资料库无此条 → 换写法再查，仍无则标注「资料库无此条」');
        } else {
          for (const c of r.candidates.slice(0, 5)) {
            const tag = c.heading ? `标题式×${c.heading}` : '正文式';
            const s = c.samples[0];
            const sample = s ? `〔${s.title} #${s.index} ${s.cat}〕` : '';
            console.log(`  ${c.name}  ×${c.count} (${tag}) ${sample}`);
            if (values.ctx && s) console.log(`      ${s.ctx}`);
          }
        }
        console.log('');
      }
      return 0;
    }

    if (sub === 'passage') {
      const { values, positionals } = parseArgs({
        args: rest,
        options: {
          index: { type: 'string', default: '' },
          max: { type: 'string', default: '900' },
          json: { type: 'boolean', default: false },
          data: { type: 'string', default: '' },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: true
      });
      if (values.help) {
        printHelp();
        return 0;
      }
      const term = positionals.join(' ').trim();
      if (!term) {
        throw new CliError('TRANSLATE_BAD_ARGS', '用法: fvtt translate passage "English Term" [--index N] [--max 900]', 2);
      }
      const entries = loadCorpusEntries(values.data || undefined);
      const idx = values.index !== '' ? Number.parseInt(values.index, 10) : null;
      const max = Number.parseInt(values.max, 10) || 900;
      const hit = findPassage(entries, term, { index: idx !== null && Number.isFinite(idx) ? idx : null, max });
      if (!hit) {
        console.error(`未找到「${term}」${idx != null ? ` 于 #${idx}` : ''}`);
        return 1;
      }
      if (values.json) {
        console.log(JSON.stringify(hit, null, 2));
      } else {
        console.log(`#${hit.index} 《${hit.title}》${hit.heading ? ' 标题式' : ' 正文式'}`);
        console.log(hit.passage);
      }
      return 0;
    }

    throw new CliError(
      'TRANSLATE_UNKNOWN_SUB',
      `未知 translate 子命令: ${first}（可用: extract, apply, compare, lookup, passage, glossary）`,
      2
    );
  } catch (err) {
    if (isCliError(err)) {
      console.error(err.message);
      return err.exitCode;
    }
    console.error(extractErrorMessage(err));
    return 1;
  }
}
