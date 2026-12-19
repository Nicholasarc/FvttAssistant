#!/usr/bin/env node
/**
 * 精确取"条目段落"：用英文名定位，只打印该条目附近的一段，不打印整页。
 *
 * 用法：
 *   node passage.js "Divine Smite"                 # 默认最多 900 字
 *   node passage.js "Aura of Protection" --max 600
 *   node passage.js --index 5166 "Aura of Protection" --max 800   # 指定条目
 *   node passage.js "Divine Smite" --json          # 结构化输出 {index,title,path,passage}
 *
 * 用途：抄法术/特性的正文描述时，从语料里取"原文那一段"，避免整页灌进上下文。
 */

const { loadEntries, lookupTerm } = require('./lib/corpus');

function parseArgs(argv) {
  const out = { term: null, index: null, max: 900, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--index') out.index = parseInt(argv[++i], 10);
    else if (a === '--max') out.max = parseInt(argv[++i], 10) || 900;
    else if (a === '--json') out.json = true;
    else if (!a.startsWith('-')) out.term = a;
  }
  return out;
}

function findMatch(entries, term, onlyIndex) {
  const re = new RegExp(String(term).trim().split(/\s+/)
    .map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), 'i');

  const pool = onlyIndex != null ? entries.filter(e => e.index === onlyIndex) : entries;
  let best = null;

  for (const e of pool) {
    const m = re.exec(e.content);
    if (!m) continue;
    const after = e.content.slice(m.index + m[0].length, m.index + m[0].length + 2);
    const heading = /^[\s\u3000：:、，,。.；;（(【\[｜|·…]/.test(after) || m.index + m[0].length >= e.content.length;
    const score = (heading ? 3 : 1);
    if (!best || score > best.score) best = { entry: e, at: m.index, len: m[0].length, score };
    if (heading) break;
  }
  return best;
}

function cutPassage(content, at, len, max) {
  const start = Math.max(0, at - 40);
  let end = Math.min(content.length, at + len + max);
  // 尽量在下一个条目标题处收尾（「｜」或行首的中英混排标题）
  const tail = content.slice(at + len, end);
  const stop = tail.search(/[｜|]\s*[A-Z]/);
  if (stop > 120) end = at + len + stop;
  return content.slice(start, end).replace(/\s+/g, ' ').trim();
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.term) {
    console.error('用法: node passage.js "English Term" [--index N] [--max 900] [--json]');
    process.exit(2);
  }

  let entries;
  try { entries = loadEntries(); } catch (e) { console.error(e.message); process.exit(2); }

  const hit = findMatch(entries, args.term, args.index);
  if (!hit) {
    console.error(`未找到「${args.term}」${args.index != null ? ` 于 #${args.index}` : ''}`);
    process.exit(1);
  }

  const passage = cutPassage(hit.entry.content, hit.at, hit.len, args.max);

  if (args.json) {
    console.log(JSON.stringify({
      index: hit.entry.index, title: hit.entry.title, path: hit.entry.path,
      heading: hit.score === 3, passage,
    }, null, 2));
  }
  else {
    console.log(`#${hit.entry.index} 《${hit.entry.title}》${hit.score === 3 ? ' 标题式' : ' 正文式'}`);
    console.log(passage);
  }
}

main();
