// Foundry debug-eval script body. Import 2024 monsters from 5e.tools data via Plutonium.
// arg: { names: ["Werebear", ...], source?: "XMM" }
// Skips monsters already present with the same Plutonium source+hash; verifies each imported Actor.
// Uses the two-argument pImportEntry(entry, new ImportOpts({})).
const names = (arg && arg.names) || [];
const source = (arg && arg.source) || "XMM";
if (!game.modules.get("plutonium")?.active) throw new Error("plutonium module not active");
if (typeof plutonium?.importer?.creature?.pImportEntry !== "function") throw new Error("pImportEntry missing");

const V = plutonium.salphar.Vetools;
const all = (await V.pGetAllCreatures()).monster;
const out = [];

function summary(a) {
  return {
    id: a.id, name: a.name, type: a.type,
    cr: a.system?.details?.cr, hpMax: a.system?.attributes?.hp?.max, hpValue: a.system?.attributes?.hp?.value,
    ac: a.system?.attributes?.ac?.value, size: a.system?.traits?.size,
    abilities: ["str", "dex", "con", "int", "wis", "cha"].map(k => a.system?.abilities?.[k]?.value),
    items: a.items?.size,
    activities: a.items?.reduce((n, i) => n + (i.system.activities ? Object.values(i.system.activities.toObject()).length : 0), 0),
    tokenImg: a.prototypeToken?.texture?.src, width: a.prototypeToken?.width, height: a.prototypeToken?.height,
    img: a.img
  };
}

for (const n of names) {
  const entry = all.find(c => c.name === n && c.source === source);
  if (!entry) { out.push({ name: n, error: "entry not found in " + source }); continue; }
  const expectedHash = encodeURIComponent(n.toLowerCase()) + "_" + source.toLowerCase();
  const existing = game.actors.filter(a =>
    a.flags?.plutonium?.source === source && a.flags?.plutonium?.hash === expectedHash);
  if (existing.length) {
    out.push({ name: n, skipped: "already exists (same source+hash)", existing: existing.map(a => ({ id: a.id, name: a.name })) });
    continue;
  }
  const before = new Set(game.actors.map(a => a.id));
  try {
    await plutonium.importer.creature.pImportEntry(entry, new plutonium.importer.ImportOpts({}));
  } catch (e) {
    out.push({ name: n, error: String(e?.message || e) });
    continue;
  }
  const created = game.actors.filter(a => !before.has(a.id));
  out.push({ name: n, created: created.map(summary) });
}
return out;
