/**
 * 《5E 不全书》语料查询库。
 *
 * 数据源：https://github.com/DND5eChm/5echmweb_search 的 data.js
 *   需要环境变量 DATA_JS 指向 data.js（未设置会在加载时报错）；也可用 FIVE_E_DATA。
 * 结构：var contents = new Array( content, title, path, content, title, path, ... )
 *
 * 关键设计：同名不同义（Shield = 盾牌 / 护盾术）按**页面类别**区分，
 * 由调用方给出期望类别（物品查物品页、法术查法术页），不做全局统一。
 */

const fs = require('fs');
const vm = require('vm');

const DATA_PATH = process.env.DATA_JS || process.env.FIVE_E_DATA || '';

let _cache = null;

function loadEntries() {
  if (_cache) return _cache;
  if (!fs.existsSync(DATA_PATH)) {
    const err = new Error('找不到语料数据: ' + DATA_PATH + '\n仓库: https://github.com/DND5eChm/5echmweb_search');
    err.code = 'NO_DATA';
    throw err;
  }
  const src = fs.readFileSync(DATA_PATH, 'utf8').replace(/^\uFEFF/, '');
  const arr = vm.runInNewContext(src + '\n;contents', {}, { timeout: 180000 });
  const out = [];
  for (let i = 0; i + 2 < arr.length; i += 3) {
    out.push({
      index: i / 3,
      content: String(arr[i] || ''),
      title: String(arr[i + 1] || ''),
      path: String(arr[i + 2] || ''),
    });
  }
  _cache = out;
  return out;
}

const CAT_RULES = [
  ['spell', /法术详述|法术列表|法术速查|法术大全|^[一二三四五六七八九]环$|法术$/],
  ['item', /武器|护甲|冒险用品|装备|物品|宝藏|奇物|普通|非普通|珍稀|极珍稀|传奇|神器|工具/],
  ['class', /职业|子职|专长|背景|种族|物种|战技|流派/],
  ['creature', /怪物|生物|野兽|龙类|恶魔|魔鬼|亡灵/],
];

/** 语料页面的类别：spell / item / class / creature / other */
function pageCategory(e) {
  if (e._cat) return e._cat;
  const t = `${e.title} ${e.path}`;
  for (const [cat, re] of CAT_RULES) {
    if (re.test(t)) { e._cat = cat; return cat; }
  }
  e._cat = 'other';
  return 'other';
}

const TYPE_TO_CATS = {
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
  background: ['class'],
};

function buildRegex(term) {
  const parts = String(term).trim().split(/\s+/).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(parts.join('\\s*'), 'gi');
}

function cleanName(raw) {
  let s = (raw || '').trim();
  s = s.replace(/^(\d+|[一二三四五六七八九十]+)?\s*级\s*[：:]?\s*/, '');   // 去掉 "5级：" / "级：" 前缀
  s = s.replace(/^[（(]\s*/, '').replace(/[）)]\s*$/, '');
  s = s.replace(/[、，,。；;：:｜|\-\s]+$/, '');
  s = s.replace(/[（(][^）)]*$/, '');   // 去掉未闭合的左括号尾巴，如「施法（灵能」
  return s.trim();
}

function isHeadingContext(content, start, end) {
  // 中文名常直接贴着英文（「圣疗Lay on Hands」「至圣斩Divine Smite」），所以不检查英文前面，
  // 只看英文后面：后面是空白/标点 → 像标题；后面还是汉字（「圣疗Lay on Hands特性」）→ 正文中的引用。
  const after = content.slice(end, end + 2);
  return end >= content.length || /^[\s\u3000：:、，,。.；;（(【\[｜|·…]/.test(after);
}

/**
 * 取出命中位置所在的"英文词块"（字母、撇号、连字符、空格组成的连续片段）。
 * 用来判断命中是不是完整条目名：搜 "Javelin" 时，`Javelin of Lightning` 整段不等于 "Javelin"，
 * 说明那是另一件物品，直接排除；同理 "Fire" 不会命中 "Fireball"。
 */
function englishRunAt(content, start, end) {
  let a = start;
  let b = end;
  while (a > 0 && /[A-Za-z'’ -]/.test(content[a - 1])) a--;
  while (b < content.length && /[A-Za-z'’ -]/.test(content[b])) b++;
  return content.slice(a, b).trim();
}

function normalizeTerm(s) {
  return String(s).replace(/\s+/g, ' ').trim().toLowerCase();
}

function scanTerm(entries, term, catFilter, entryFilter) {
  const re = buildRegex(term);
  const normTerm = normalizeTerm(term);
  const map = new Map();

  for (const e of entries) {
    const cat = pageCategory(e);
    if (catFilter && !catFilter.has(cat)) continue;
    if (entryFilter && !entryFilter(e)) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(e.content)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      // 英文整段必须等于查询词，否则是另一条物品/法术（Javelin of Lightning ≠ Javelin）
      if (normalizeTerm(englishRunAt(e.content, start, end)) !== normTerm) continue;
      const before = e.content.slice(Math.max(0, start - 40), start);
      const runMatch = before.match(/[\u4e00-\u9fff\u3007·（）()、：:\-]+[ \t\u3000]*$/);
      const name = cleanName(runMatch ? runMatch[0] : '');
      const key = name || '(未取到中文)';
      // 英文后面紧跟另一个英文单词 → 说明只是更长英文短语的前缀（如「Shield of Faith」「Javelin of Lightning」），降权
      const partial = /^\s+[A-Za-z]/.test(e.content.slice(end, end + 3));
      const heading = !partial && isHeadingContext(e.content, start, end) && name.length > 0;

      const cur = map.get(key) || { name: key, count: 0, heading: 0, catHit: 0, byCat: {}, samples: [] };
      cur.count++;
      if (heading) cur.heading++;
      cur.catHit++;
      cur.byCat[cat] = (cur.byCat[cat] || 0) + 1;

      if (cur.samples.length < 2) {
        cur.samples.push({
          title: e.title,
          index: e.index,
          cat,
          heading,
          ctx: e.content.slice(Math.max(0, start - 30), end + 40).replace(/\s+/g, ' ').trim(),
        });
      }
      map.set(key, cur);
      if (m[0].length === 0) re.lastIndex++;
    }
  }

  const list = [...map.values()]
    .map(c => ({
      ...c,
      score: c.heading * 3 + c.count + Math.max(0, 6 - c.name.length) * 2
        - (c.name.length > 8 ? 2 : 0)
        - (/^(你|我|其|该|此|并|或|与|和|在|把|将|对|使|如果|当|若)/.test(c.name) ? 3 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.heading - a.heading || b.count - a.count);

  return { total: list.reduce((s, x) => s + x.count, 0), candidates: list };
}

/**
 * 用英文名反查中文名候选。
 *
 * 给了 accept（期望页面类别）时，**先只在对应类别的页面里找**；找不到才退回到全库。
 * 这样「Shield」在装备里得到「盾牌」，在法术里得到「护盾术」，不做全局统一。
 *
 * @param {Array} entries 语料
 * @param {string} term 英文名
 * @param {{accept?: string[]}} [opts]
 */
function lookupTerm(entries, term, opts = {}) {
  const accept = Array.isArray(opts.accept) && opts.accept.length ? new Set(opts.accept) : null;

  let scoped = null;
  if (accept) scoped = scanTerm(entries, term, accept, opts.filterEntry);

  if (scoped && scoped.total > 0) {
    return { term: String(term), scope: [...accept], total: scoped.total, candidates: scoped.candidates };
  }

  const all = scanTerm(entries, term, null, opts.filterEntry);
  return { term: String(term), scope: null, total: all.total, candidates: all.candidates };
}

/**
 * 自动选名：只接受"标题式 + 出现≥2 次 + 形似词条"的候选，否则返回空串等人工确认。
 */
function pickTrustedName(result) {
  const real = result.candidates.filter(c => c.name !== '(未取到中文)');
  if (!real.length) return { name: '', reason: '无候选' };

  const top = real[0];
  const nameLike = n => /^[\u4e00-\u9fff·]{2,6}$/.test(n) && !/^(你|我|其|该|此|并|或|与|和|在|把|将|对|使|如果|当|若)/.test(n);
  const rival = real.find(c => c !== top && c.heading >= 2 && nameLike(c.name) && c.count >= Math.max(3, top.count * 0.5));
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

/**
 * 组合名回退：整串查不到时，按冒号拆分逐段查，再拼回去。
 * 例：「Fighting Style: Blessed Warrior」→「战斗风格：受祝福的勇士」。
 */
function lookupComposite(entries, name, accept, filterEntry) {
  const full = lookupTerm(entries, name, { accept, filterEntry });
  const pick = pickTrustedName(full);
  if (pick.name) return { name: pick.name, reason: pick.reason, result: full };

  const parts = String(name).split(/\s*[:：]\s*/).filter(Boolean);
  if (parts.length < 2) return { name: '', reason: pick.reason, result: full };

  const subs = parts.map(part => {
    const r = lookupTerm(entries, part, { accept, filterEntry });
    const pk = pickTrustedName(r);
    return { part, name: pk.name, result: r };
  });

  if (subs.every(s => s.name)) {
    return { name: subs.map(s => s.name).join('：'), reason: '组合译名（分项均命中）', result: full, parts: subs };
  }
  const detail = subs.map(s => `${s.part}=${s.name || '无'}`).join(' / ');
  return { name: '', reason: `${pick.reason}；分项：${detail}`, result: full, parts: subs };
}

module.exports = {
  DATA_PATH, loadEntries, lookupTerm, pickTrustedName, pageCategory, TYPE_TO_CATS, lookupComposite,
};










