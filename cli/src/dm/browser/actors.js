// FVTT DM actors 浏览器端脚本：紧凑角色/怪物目录与精简战力卡
const toArr = (c) => (!c ? [] : Array.isArray(c) ? c : Array.isArray(c.contents) ? c.contents : Array.from(c));

const CR_XP_2024 = {
  '0': 0,
  '0.125': 25,
  '0.25': 50,
  '0.5': 100,
  '1': 200,
  '2': 450,
  '3': 700,
  '4': 1100,
  '5': 1800,
  '6': 2300,
  '7': 2900,
  '8': 3900,
  '9': 5000,
  '10': 5900,
  '11': 7200,
  '12': 8400,
  '13': 10000,
  '14': 11500,
  '15': 13000,
  '16': 15000,
  '17': 18000,
  '18': 20000,
  '19': 22000,
  '20': 25000,
  '21': 33000,
  '22': 41000,
  '23': 50000,
  '24': 62000,
  '25': 75000,
  '30': 155000
};

function parseCr(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim();
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number);
    if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return a / b;
    return null;
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function crToXp(cr, rawXp) {
  if (typeof rawXp === 'number' && Number.isFinite(rawXp) && rawXp >= 0) return rawXp;
  if (cr == null) return null;
  const key = String(cr);
  return Object.prototype.hasOwnProperty.call(CR_XP_2024, key) ? CR_XP_2024[key] : null;
}

function getActivitiesList(item) {
  const acts = item?.system?.activities;
  if (!acts) return [];
  if (Array.isArray(acts)) return acts;
  if (Array.isArray(acts.contents)) return acts.contents;
  if (typeof acts.toObject === 'function') return Object.values(acts.toObject());
  if (typeof acts.values === 'function') return Array.from(acts.values());
  if (typeof acts === 'object') return Object.values(acts);
  return [];
}

function extractClasses(a) {
  const items = toArr(a.items);
  const classes = items.filter((i) => i.type === 'class');
  const subclasses = items.filter((i) => i.type === 'subclass');
  if (classes.length === 0) return [];
  return classes.map((cls) => {
    const idf = cls.system?.identifier || String(cls.name || '').toLowerCase();
    const sub = subclasses.find((s) => (s.system?.classIdentifier || '').toLowerCase() === String(idf).toLowerCase());
    const lvl = Number(cls.system?.levels ?? 0) || null;
    return {
      name: cls.name || idf,
      subclass: sub?.name || null,
      levels: lvl
    };
  });
}

function extractMovement(a) {
  const m = a.system?.attributes?.movement || {};
  const speeds = {};
  for (const k of ['walk', 'fly', 'swim', 'climb', 'burrow']) {
    const v = Number(m[k]);
    if (Number.isFinite(v) && v > 0) speeds[k] = v;
  }
  const walkRaw = m.walk;
  const walk = walkRaw == null ? (speeds.walk ?? null) : Number(walkRaw);
  return { walk: Number.isFinite(walk) ? walk : null, speeds };
}

function detectAnomalies(a, summary) {
  const flags = [];
  const hpVal = summary.hp.value;
  const hpMax = summary.hp.max;
  const hpTemp = summary.hp.temp || 0;
  if (hpMax == null || hpMax <= 0) {
    flags.push('hp_max_zero');
  } else if (hpVal != null && hpVal > hpMax) {
    flags.push(`hp_gt_max(${hpVal}/${hpMax})`);
  }
  if (hpTemp >= 100 && (hpMax == null || hpMax <= 0 || hpTemp > hpMax * 2)) {
    flags.push(`huge_temp_hp(${hpTemp})`);
  }
  if (/^(test|tester|debug|dummy|沙盒|测试)/i.test(String(a.name || '').trim())) {
    flags.push('test_name');
  }
  const hasAnySpeed = Object.keys(summary.speeds || {}).length > 0;
  if (summary.walk === 0 && !hasAnySpeed) {
    flags.push('zero_speed');
  }
  const abilities = a.system?.abilities || {};
  for (const [ab, data] of Object.entries(abilities)) {
    const score = Number(data?.value);
    if (Number.isFinite(score) && score > 30) {
      flags.push(`extreme_ability(${ab}=${score})`);
    }
  }
  if (summary.itemsCount === 0) {
    flags.push('no_items');
  } else if (summary.type === 'npc' && summary.activitiesCount === 0) {
    flags.push('no_activities');
  }
  return flags;
}

function summarizeActor(a) {
  const items = toArr(a.items);
  let activitiesCount = 0;
  for (const it of items) activitiesCount += getActivitiesList(it).length;

  const hp = a.system?.attributes?.hp || {};
  const ac = a.system?.attributes?.ac || {};
  const mv = extractMovement(a);
  const cr = a.type === 'npc' ? parseCr(a.system?.details?.cr) : null;
  const xp = a.type === 'npc' ? crToXp(cr, a.system?.details?.xp?.value) : null;
  const classes = a.type === 'character' ? extractClasses(a) : [];
  let level = a.type === 'character' ? Number(a.system?.details?.level ?? 0) || null : null;
  if (level == null && classes.length > 0) {
    const sum = classes.reduce((s, c) => s + (c.levels || 0), 0);
    if (sum > 0) level = sum;
  }
  const rawType = a.system?.traits?.type;
  const creatureType = typeof rawType === 'string' ? rawType : (rawType?.value || null);
  const proto = a.prototypeToken || {};
  const summary = {
    id: a.id,
    name: a.name || '',
    type: a.type || 'unknown',
    folder: a.folder?.name || null,
    level,
    classes,
    cr,
    xp,
    creatureType,
    source: a.flags?.plutonium?.source || a.system?.details?.source?.book || null,
    hp: {
      value: hp.value != null ? Number(hp.value) : null,
      max: hp.max != null ? Number(hp.max) : null,
      temp: Number(hp.temp || 0) || 0
    },
    ac: ac.value != null ? Number(ac.value) : null,
    size: a.system?.traits?.size || 'med',
    walk: mv.walk,
    speeds: mv.speeds,
    tokenWidth: Number(proto.width ?? 1) || 1,
    tokenHeight: Number(proto.height ?? 1) || 1,
    actorLink: Boolean(proto.actorLink),
    disposition: proto.disposition != null ? Number(proto.disposition) : (a.type === 'character' ? 1 : -1),
    itemsCount: items.length,
    activitiesCount
  };
  summary.anomalies = detectAnomalies(a, summary);
  return summary;
}

function resolveActor(query) {
  const all = toArr(game.actors);
  const q = String(query || '').trim();
  if (!q) throw new Error('ACTOR_BAD_QUERY 缺少 Actor ID 或名称');
  const byId = game.actors.get?.(q) || all.find((a) => a.id === q);
  if (byId) return byId;
  const exact = all.filter((a) => String(a.name || '') === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new Error(`ACTOR_AMBIGUOUS 命中多个同名 Actor: ${exact.map((a) => `${a.name}(${a.id})`).join(', ')}`);
  }
  const lower = q.toLowerCase();
  const exactCi = all.filter((a) => String(a.name || '').toLowerCase() === lower);
  if (exactCi.length === 1) return exactCi[0];
  const partial = all.filter((a) => String(a.name || '').toLowerCase().includes(lower));
  if (partial.length === 1) return partial[0];
  if (partial.length > 1) {
    throw new Error(`ACTOR_AMBIGUOUS 模糊匹配多个 Actor: ${partial.slice(0, 8).map((a) => `${a.name}(${a.id})`).join(', ')}`);
  }
  throw new Error(`ACTOR_NOT_FOUND 未找到 Actor: ${q}`);
}

const op = String(arg.op || 'list');

if (op === 'byIds') {
  const queries = Array.isArray(arg.queries) ? arg.queries : [];
  const resolved = queries.map((q) => summarizeActor(resolveActor(q)));
  return { actors: resolved };
}

if (op === 'show') {
  const a = resolveActor(arg.query);
  const base = summarizeActor(a);
  const abilities = {};
  for (const [k, v] of Object.entries(a.system?.abilities || {})) {
    abilities[k] = {
      value: v?.value ?? null,
      mod: v?.mod ?? null,
      save: v?.save?.value ?? v?.save ?? null
    };
  }
  const spells = {};
  for (const [k, v] of Object.entries(a.system?.spells || {})) {
    if (v && Number(v.max) > 0) {
      spells[k] = { value: Number(v.value ?? 0), max: Number(v.max) };
    }
  }
  const traits = a.system?.traits || {};
  const toTraitList = (t) => {
    if (!t) return [];
    const v = t.value;
    if (Array.isArray(v)) return v;
    if (v && typeof v[Symbol.iterator] === 'function') return Array.from(v);
    return [];
  };
  const items = toArr(a.items)
    .filter((it) => ['weapon', 'spell', 'feat', 'equipment', 'consumable'].includes(it.type))
    .map((it) => {
      const acts = getActivitiesList(it).map((act) => {
        const parts = Array.isArray(act.damage?.parts)
          ? act.damage.parts.map((p) => {
              if (Array.isArray(p)) return p.join(' ');
              const num = p.number != null && p.denomination != null ? `${p.number}d${p.denomination}` : '';
              const bon = p.bonus ? `+${p.bonus}` : '';
              const types = p.types ? Array.from(p.types).join('/') : '';
              return `${num}${bon}${types ? ' ' + types : ''}`.trim();
            }).filter(Boolean)
          : [];
        const saveAb = act.save?.ability
          ? (Array.isArray(act.save.ability) ? act.save.ability : Array.from(act.save.ability)).join('/')
          : null;
        return {
          id: act._id || act.id || null,
          type: act.type || null,
          activation: act.activation?.type || null,
          dc: act.save?.dc?.value ?? null,
          save: saveAb || null,
          damage: parts
        };
      });
      return {
        id: it.id,
        name: it.name,
        type: it.type,
        level: it.type === 'spell' ? (it.system?.level ?? null) : null,
        prepared: it.type === 'spell' ? (it.system?.prepared ?? it.system?.preparation?.prepared ?? null) : null,
        uses: it.system?.uses?.max ? { value: it.system.uses.value ?? (Number(it.system.uses.max) - Number(it.system.uses.spent || 0)), max: Number(it.system.uses.max) } : null,
        activities: acts
      };
    });

  return {
    ...base,
    abilities,
    spells,
    resistances: toTraitList(traits.dr),
    immunities: toTraitList(traits.di),
    conditionImmunities: toTraitList(traits.ci),
    vulnerabilities: toTraitList(traits.dv),
    items
  };
}

// default: list
const allActors = toArr(game.actors);
const total = allActors.length;
const typeFilter = arg.type && arg.type !== 'all' ? String(arg.type).toLowerCase() : null;
const folderFilter = arg.folder ? String(arg.folder).toLowerCase() : null;
const searchFilter = arg.search ? String(arg.search).toLowerCase() : null;
const minCr = arg.minCr != null ? Number(arg.minCr) : null;
const maxCr = arg.maxCr != null ? Number(arg.maxCr) : null;
const anomaliesOnly = Boolean(arg.anomaliesOnly);
const limit = arg.limit != null && Number(arg.limit) > 0 ? Number(arg.limit) : 200;

let rows = allActors.map(summarizeActor);
if (typeFilter) rows = rows.filter((r) => r.type.toLowerCase() === typeFilter);
if (folderFilter) rows = rows.filter((r) => (r.folder || '').toLowerCase().includes(folderFilter));
if (searchFilter) {
  rows = rows.filter(
    (r) =>
      r.name.toLowerCase().includes(searchFilter) ||
      (r.folder || '').toLowerCase().includes(searchFilter) ||
      (r.creatureType || '').toLowerCase().includes(searchFilter) ||
      r.id.toLowerCase() === searchFilter
  );
}
if (minCr != null) rows = rows.filter((r) => r.cr != null && r.cr >= minCr);
if (maxCr != null) rows = rows.filter((r) => r.cr != null && r.cr <= maxCr);
if (anomaliesOnly) rows = rows.filter((r) => r.anomalies.length > 0);

const typeRank = (t) => (t === 'character' ? 0 : t === 'npc' ? 1 : 2);
rows.sort((a, b) => {
  const tr = typeRank(a.type) - typeRank(b.type);
  if (tr !== 0) return tr;
  if (a.type === 'npc' && b.type === 'npc') {
    const crDiff = (b.cr ?? -1) - (a.cr ?? -1);
    if (crDiff !== 0) return crDiff;
  }
  return a.name.localeCompare(b.name, 'zh-CN');
});

const matched = rows.length;
const truncated = matched > limit;
const out = truncated ? rows.slice(0, limit) : rows;
return {
  total,
  matched,
  truncated,
  counts: {
    characters: rows.filter((r) => r.type === 'character').length,
    npcs: rows.filter((r) => r.type === 'npc').length,
    other: rows.filter((r) => r.type !== 'character' && r.type !== 'npc').length
  },
  actors: out
};
