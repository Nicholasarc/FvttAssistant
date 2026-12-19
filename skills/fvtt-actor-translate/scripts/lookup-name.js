#!/usr/bin/env node
/**
 * 用英文原名在《5E 不全书》数据里反查官方中文译名（命令行入口）。
 *
 * 用法：
 *   node lookup-name.js "Aura of Protection" "Lay on Hands"
 *   node lookup-name.js --type equipment "Shield"      # 按物品页优先 → 盾牌
 *   node lookup-name.js --type spell "Shield"          # 按法术页优先 → 护盾术
 *   node lookup-name.js --brief "Acid" "Cold"          # 一行一个词，省 token
 *   node lookup-name.js --ctx "Faithful Steed"         # 附带上下文
 *
 * 同名不同义靠 --type 区分（对应 Foundry 的 item type）：
 *   spell → 法术页；feat → 职业/专长页；equipment/weapon/loot/consumable/container/tool → 物品页。
 */

const { loadEntries, lookupTerm, TYPE_TO_CATS } = require('./lib/corpus');



function parseArgs(argv) {
  const out = { terms: [], type: null, json: false, ctx: false, brief: false, spell: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--ctx') out.ctx = true;
    else if (a === '--brief') out.brief = true;
    else if (a === '--type') out.type = argv[++i];
    else if (a === '--spell') out.spell = true;
    else if (!a.startsWith('-')) out.terms.push(a);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.terms.length) {
    console.error('用法: node lookup-name.js [--type <itemType>] [--brief] [--ctx] [--json] "English Name" ...');
    process.exit(2);
  }

  let entries;
  try {
    entries = loadEntries();
  }
  catch (e) {
    console.error(e.message);
    process.exit(2);
  }

  const accept = args.type ? (TYPE_TO_CATS[args.type] || null) : null;
  // --spell：只查「万法大全速查表」那一页，法术名一次到位（护盾术Shield / 火焰箭Fire Bolt）
  const filterEntry = args.spell ? (e => /万法大全|法术速查/.test(e.title + ' ' + e.path)) : null;
  const results = args.terms.map(t => lookupTerm(entries, t, { accept, filterEntry }));

  if (args.json) {
    console.log(JSON.stringify({ type: args.type, results }, null, 2));
    return;
  }

  if (args.brief) {
    for (const r of results) {
      const tops = r.candidates
        .filter(c => c.name !== '(未取到中文)')
        .slice(0, 3)
        .map(c => `${c.name}${c.heading ? '*' : ''}×${c.count}`)
        .join(' | ');
      console.log(`${r.term}\t${tops || '（无）'}`);
    }
    return;
  }

  for (const r of results) {
    const scope = args.type ? `（按 ${args.type} 优先）` : '';
    console.log(`=== ${r.term}${scope}  命中 ${r.total} ===`);
    if (!r.total) {
      console.log('  资料库无此条 → 换写法再查（单复数/撇号/空格），仍无则标注「资料库无此条」');
    }
    else {
      for (const c of r.candidates.slice(0, 5)) {
        const tag = c.heading ? `标题式×${c.heading}` : '正文式';
        const s = c.samples[0];
        const sample = s ? `〔${s.title} #${s.index} ${s.cat}〕` : '';
        console.log(`  ${c.name}  ×${c.count} (${tag}) ${sample}`);
        if (args.ctx && s) console.log('      ' + s.ctx);
      }
    }
    console.log('');
  }
}

main();


