#!/usr/bin/env node
/**
 * 第一步：抽出可翻译条目，自动查名，标记已翻译/待确认，生成精简 todo。
 *
 * 用法：
 *   node extract.js <actor.json> [-o todo.json] [--types feat,spell,equipment] [--with-desc] [--force]
 *
 * 设计原则（省 token）：
 *   - 默认**不**把描述正文写进 todo，只留长度；需要时加 --with-desc
 *   - 描述里已有中文的条目判为"已翻译"，默认跳过（--force 强制重译）
 *   - 每个条目只给 3 个候选，够判断即可
 *
 * todo 结构：
 *   { source, actor, generatedAt, policy, stats,
 *     items: [{ id, type, name, name_zh, name_reason, status, name_candidates, desc_len, description_zh }] }
 *   status: auto（可直接用）/ review（需人工确认）/ skip（已有译文，跳过）
 */

const fs = require('fs');
const path = require('path');
const { loadEntries, lookupTerm, pickTrustedName, TYPE_TO_CATS, lookupComposite } = require('./lib/corpus');

const DEFAULT_TYPES = ['feat', 'spell', 'equipment', 'weapon', 'loot', 'consumable', 'container', 'tool'];
const LOCKED_TYPES = new Set(['class', 'subclass', 'race', 'background']);

function parseArgs(argv) {
  const out = { file: null, out: null, types: DEFAULT_TYPES, withDesc: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--out') out.out = argv[++i];
    else if (a === '--types') out.types = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--with-desc') out.withDesc = true;
    else if (a === '--force') out.force = true;
    else if (!a.startsWith('-')) out.file = a;
  }
  return out;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksTranslated(html) {
  const text = stripHtml(html);
  if (text.length < 20) return false;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  return cjk / text.length > 0.15;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.file) {
    console.error('用法: node extract.js <actor.json> [-o todo.json] [--types ...] [--with-desc] [--force]');
    process.exit(2);
  }

  const actor = JSON.parse(fs.readFileSync(args.file, 'utf8').replace(/^\uFEFF/, ''));
  const items = Array.isArray(actor.items) ? actor.items : [];
  const allowed = new Set(args.types);
  const targets = items.filter(it => allowed.has(it.type) && !LOCKED_TYPES.has(it.type));

  let entries;
  try {
    entries = loadEntries();
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }

  const todoItems = targets.map(it => {
    const desc = it.system && it.system.description && it.system.description.value || '';
    // 法术直接在「万法大全速查表」里按名字对，命中的就是官方写法，最省事也最准
    const filterEntry = it.type === 'spell' ? (e => /万法大全|法术速查/.test(e.title + ' ' + e.path)) : null;
    const composed = lookupComposite(entries, it.name, TYPE_TO_CATS[it.type], filterEntry);
    const res = composed.result;
    const pick = { name: composed.name, reason: composed.reason };
    const translated = !args.force && looksTranslated(desc);

    let status = 'auto';
    if (translated) status = 'skip';
    else if (!pick.name) status = 'review';

    const row = {
      id: it._id,
      type: it.type,
      name: it.name,
      name_zh: translated ? it.name : pick.name,
      name_reason: translated ? '已翻译，跳过' : pick.reason,
      status,
      name_candidates: res.candidates
        .filter(c => c.name !== '(未取到中文)')
        .slice(0, 3)
        .map(c => ({ name: c.name, count: c.count, heading: c.heading, title: c.samples[0] ? c.samples[0].title : '', index: c.samples[0] ? c.samples[0].index : null })),
      desc_len: stripHtml(desc).length,
      description_zh: '',
    };
    if (args.withDesc) row.description = desc;
    return row;
  });

  const stats = {
    itemsTotal: items.length,
    translatable: todoItems.length,
    auto: todoItems.filter(x => x.status === 'auto').length,
    review: todoItems.filter(x => x.status === 'review').length,
    skip: todoItems.filter(x => x.status === 'skip').length,
  };

  const todo = {
    source: path.resolve(args.file),
    actor: actor.name,
    generatedAt: new Date().toISOString(),
    policy: {
      translatableTypes: [...allowed],
      lockedTypes: [...LOCKED_TYPES],
      glossary: 'references/glossary.json（伤害类型/学派/状态/属性/机制/稀有度，必须先对齐）',
      rule: '法术与特性描述以不全书原文为准；查不到的条目可自译但必须恪守术语表；已有译文默认跳过。',
    },
    stats,
    items: todoItems,
  };

  const outPath = args.out || args.file.replace(/\.json$/i, '') + '.todo.json';
  fs.writeFileSync(outPath, JSON.stringify(todo, null, 2), 'utf8');

  console.log(`todo: ${outPath}`);
  console.log(`可翻译 ${stats.translatable}｜自动 ${stats.auto}｜待确认 ${stats.review}｜已翻译跳过 ${stats.skip}`);
  for (const it of todoItems) {
    if (it.status === 'review') {
      const cand = it.name_candidates.map(c => `${c.name}×${c.count}`).join(' / ') || '（无候选）';
      console.log(`  review  ${it.type} 「${it.name}」 → ${cand}`);
    }
  }
}

main();



