const op = String(arg?.op || 'candidates');
if (!game.modules?.get('plutonium')?.active) {
  throw new Error('PLUTONIUM_NOT_ACTIVE plutonium 模块未启用');
}
const V = globalThis.plutonium?.salphar?.Vetools;
if (!V || typeof V.pGetAllCreatures !== 'function') {
  throw new Error('PLUTONIUM_API_MISSING plutonium.salphar.Vetools.pGetAllCreatures 不可用');
}

function crNum(c) {
  const s = String(c == null ? '' : c);
  if (s.includes('/')) {
    const [a, b] = s.split('/').map(Number);
    return b ? a / b : 0;
  }
  return Number(s) || 0;
}

const all = (await V.pGetAllCreatures()).monster ?? [];
const source = arg?.source ? String(arg.source) : 'XMM';

if (op === 'candidates') {
  const min = arg?.minCR != null ? Number(arg.minCR) : 0;
  const max = arg?.maxCR != null ? Number(arg.maxCR) : 99;
  const q = String(arg?.q || '').trim().toLowerCase();
  const maxRows = arg?.maxRows ? Number(arg.maxRows) : 250;

  const rows = all
    .filter((c) => source === '*' || c.source === source)
    .filter((c) => {
      const n = crNum(c.cr && c.cr.cr != null ? c.cr.cr : c.cr);
      return n >= min && n <= max;
    })
    .filter((c) => !q || String(c.name || '').toLowerCase().includes(q))
    .map((c) => {
      const cr = c.cr && c.cr.cr != null ? c.cr.cr : c.cr;
      const ac = Array.isArray(c.ac)
        ? c.ac.map((a) => (a && typeof a === 'object' ? String(a.ac) : String(a))).join('/')
        : String(c.ac ?? '?');
      let ty = c.type;
      if (ty && typeof ty === 'object') ty = [ty.type, ...(ty.tags || [])].filter(Boolean).join('/');
      const hp = c.hp && c.hp.average != null ? c.hp.average : '?';
      return {
        n: crNum(cr),
        name: c.name,
        source: c.source,
        cr: String(cr ?? '?'),
        hp,
        ac,
        type: String(ty || ''),
        line: [c.name, 'CR' + cr, 'HP' + hp, 'AC' + ac, String(ty || '')].join(' | ')
      };
    })
    .sort((a, b) => a.n - b.n || a.line.localeCompare(b.line));

  const shown = rows.slice(0, maxRows);
  let text = shown.map((r) => r.line).join('\n');
  if (text.length > 22000) text = text.slice(0, 22000) + '\n...[truncated; narrow the filter]';
  return { count: rows.length, shown: shown.length, truncated: rows.length > maxRows, items: shown, text };
}

if (op === 'statblock') {
  const names = Array.isArray(arg?.names) ? arg.names : [];
  function clean(s) {
    return String(s)
      .replace(/\{@atkr [a-z]+\}/g, '攻击')
      .replace(/\{@hit ([^}]+)\}/g, '命中+$1')
      .replace(/\{@damage ([^}|]+)(?:\|[^}]*)?\}/g, '$1')
      .replace(/\{@dc ([^}]+)\}/g, 'DC$1')
      .replace(/\{@\w+ ([^}|]+)(?:\|[^}]*)?\}/g, '$1')
      .replace(/\{@\w+\}/g, '');
  }
  function block(x, depth) {
    if (x == null || depth > 6) return '';
    if (typeof x === 'string') return clean(x);
    if (Array.isArray(x)) return x.map((e) => block(e, depth + 1)).filter(Boolean).join(' / ');
    if (typeof x === 'object') {
      if (x.type === 'list') return (x.items || []).map((e) => block(e, depth + 1)).join('; ');
      if (x.type === 'table') return '[table]';
      const head = x.name ? x.name + ': ' : '';
      const body = x.entries != null ? block(x.entries, depth + 1) : '';
      return head + body;
    }
    return '';
  }

  const out = [];
  for (const n of names) {
    const c = all.find((x) => (source === '*' || x.source === source) && x.name === n);
    if (!c) {
      out.push('## MISSING ' + n + ' (' + source + ')');
      continue;
    }
    out.push(
      '## ' +
        c.name +
        ' (' +
        c.source +
        ') | CR ' +
        (c.cr && c.cr.cr != null ? c.cr.cr : c.cr) +
        ' | HP ' +
        (c.hp && c.hp.average) +
        ' (' +
        (c.hp && c.hp.formula) +
        ') | AC ' +
        JSON.stringify(c.ac) +
        ' | ' +
        JSON.stringify(c.speed || {})
    );
    out.push(
      'abilities: ' +
        ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((k) => k + ' ' + c[k]).join(' ') +
        ' | saves: ' +
        JSON.stringify(c.save || {}) +
        ' | skills: ' +
        JSON.stringify(c.skill || {})
    );
    out.push(
      'senses: ' +
        JSON.stringify(c.senses || []) +
        ' | languages: ' +
        JSON.stringify(c.languages || []) +
        ' | resist: ' +
        JSON.stringify(c.resist || []) +
        ' | immune: ' +
        JSON.stringify(c.immune || [])
    );
    for (const k of ['trait', 'action', 'bonus', 'reaction', 'legendary']) {
      if (c[k] && c[k].length) out.push(k.toUpperCase() + ' -> ' + c[k].map((e) => block(e, 0)).join(' || '));
    }
    if (c.spellcasting && c.spellcasting.length) {
      out.push('SPELLCASTING -> ' + c.spellcasting.map((sc) => block(sc, 0)).join(' || '));
    }
    out.push('');
  }
  let text = out.join('\n');
  if (text.length > 30000) text = text.slice(0, 30000) + '\n...[truncated; ask for fewer names]';
  return { count: names.length, text };
}

if (op === 'import') {
  if (typeof globalThis.plutonium?.importer?.creature?.pImportEntry !== 'function') {
    throw new Error('PLUTONIUM_IMPORTER_MISSING plutonium.importer.creature.pImportEntry 不可用');
  }
  const names = Array.isArray(arg?.names) ? arg.names : [];
  const dryRun = arg?.dryRun === true;
  const out = [];

  function summary(a) {
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      cr: a.system?.details?.cr,
      hpMax: a.system?.attributes?.hp?.max,
      hpValue: a.system?.attributes?.hp?.value,
      ac: a.system?.attributes?.ac?.value,
      size: a.system?.traits?.size,
      items: a.items?.size,
      activities: a.items?.reduce(
        (n, i) => n + (i.system?.activities ? Object.values(i.system.activities.toObject()).length : 0),
        0
      ),
      tokenImg: a.prototypeToken?.texture?.src,
      width: a.prototypeToken?.width,
      height: a.prototypeToken?.height,
      img: a.img
    };
  }

  for (const n of names) {
    const entry = all.find((c) => c.name === n && (source === '*' || c.source === source));
    if (!entry) {
      out.push({ name: n, error: 'entry not found in ' + source });
      continue;
    }
    const effSource = entry.source;
    const expectedHash = encodeURIComponent(n.toLowerCase()) + '_' + String(effSource).toLowerCase();
    const existing = game.actors.filter(
      (a) => a.flags?.plutonium?.source === effSource && a.flags?.plutonium?.hash === expectedHash
    );
    if (existing.length) {
      out.push({
        name: n,
        skipped: 'already exists (same source+hash)',
        existing: existing.map((a) => ({ id: a.id, name: a.name }))
      });
      continue;
    }
    if (dryRun) {
      out.push({
        name: n,
        planned: { source: effSource, cr: entry.cr?.cr ?? entry.cr ?? null, hp: entry.hp?.average ?? null }
      });
      continue;
    }
    const before = new Set(game.actors.map((a) => a.id));
    try {
      await globalThis.plutonium.importer.creature.pImportEntry(entry, new globalThis.plutonium.importer.ImportOpts({}));
    } catch (e) {
      out.push({ name: n, error: String(e?.message || e) });
      continue;
    }
    const created = game.actors.filter((a) => !before.has(a.id));
    out.push({ name: n, created: created.map(summary) });
  }
  return { dryRun, source, results: out };
}

throw new Error('PLUTONIUM_UNKNOWN_OP ' + op);
