#!/usr/bin/env node
/**
 * 第三步：把 todo 里的译文写回人物卡，生成新文件（原件不动）。
 *
 * 用法：
 *   node apply.js <actor.json> <todo.json> [-o out.json]
 *
 * 只做两件事：
 *   1. 对 todo 中 name_zh 非空的条目，写 item.name
 *   2. 对 todo 中 description_zh 非空的条目，写 item.system.description.value
 * 其余字段、其余条目、条目数量与 _id 全部保持原样。
 *
 * 职业/子职业/种族/背景（class/subclass/race/background）拒绝改名，直接报错退出。
 */

const fs = require('fs');

const LOCKED_TYPES = new Set(['class', 'subclass', 'race', 'background']);

function parseArgs(argv) {
  const out = { actor: null, todo: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-o' || a === '--out') out.out = argv[++i];
    else if (!a.startsWith('-')) {
      if (!out.actor) out.actor = a;
      else if (!out.todo) out.todo = a;
    }
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.actor || !args.todo) {
    console.error('用法: node apply.js <actor.json> <todo.json> [-o out.json]');
    process.exit(2);
  }

  const actor = JSON.parse(fs.readFileSync(args.actor, 'utf8').replace(/^\uFEFF/, ''));
  const todo = JSON.parse(fs.readFileSync(args.todo, 'utf8').replace(/^\uFEFF/, ''));

  const items = Array.isArray(actor.items) ? actor.items : [];
  const byId = new Map(items.map(it => [it._id, it]));
  const allowed = new Set((todo.policy && todo.policy.translatableTypes) || []);

  const errors = [];
  const changed = { name: 0, description: 0, untouched: 0 };

  for (const t of (todo.items || [])) {
    const item = byId.get(t.id);
    if (!item) { errors.push(`找不到 item: ${t.type} 「${t.name}」 (${t.id})`); continue; }
    if (item.type !== t.type) { errors.push(`类型不符: ${t.id} 卡内是 ${item.type}，todo 是 ${t.type}`); continue; }
    if (LOCKED_TYPES.has(item.type)) { errors.push(`禁止改动类型: ${item.type} 「${item.name}」`); continue; }
    if (allowed.size && !allowed.has(item.type)) { errors.push(`类型不在白名单: ${item.type} 「${item.name}」`); continue; }

    const hasName = typeof t.name_zh === 'string' && t.name_zh.trim().length > 0;
    const hasDesc = typeof t.description_zh === 'string' && t.description_zh.trim().length > 0;

    if (!hasName && !hasDesc) { changed.untouched++; continue; }

    if (hasName) { item.name = t.name_zh.trim(); changed.name++; }
    if (hasDesc) {
      item.system = item.system || {};
      item.system.description = item.system.description || {};
      item.system.description.value = t.description_zh;
      changed.description++;
    }
  }

  if (errors.length) {
    console.error('拒绝写回，存在 ' + errors.length + ' 个问题：');
    for (const e of errors) console.error('  ! ' + e);
    process.exit(1);
  }

  const outPath = args.out || args.actor.replace(/\.json$/i, '') + '.CN.json';
  fs.writeFileSync(outPath, JSON.stringify(actor, null, 2), 'utf8');

  console.log('已写出: ' + outPath);
  console.log(`改名 ${changed.name} 条，改描述 ${changed.description} 条，未处理 ${changed.untouched} 条`);
  console.log('下一步：pwsh -NoProfile -File compare-actor.ps1 -Original <原卡> -Translated ' + outPath);
}

main();
