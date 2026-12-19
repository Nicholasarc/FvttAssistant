// Foundry debug-eval script body. Detailed plain-text statblock summary for a shortlist.
// arg: { names: ["Werebear", ...], source?: "XMM" }
// Returns a single string; keep the list small (4–8 names) to stay under the CLI stdout limit.
const V = plutonium.salphar.Vetools;
const all = (await V.pGetAllCreatures()).monster;
const source = (arg && arg.source) || "XMM";
const names = (arg && arg.names) || [];

function clean(s) {
  return String(s)
    .replace(/\{@atkr [a-z]+\}/g, "攻击")
    .replace(/\{@hit ([^}]+)\}/g, "命中+$1")
    .replace(/\{@damage ([^}|]+)(?:\|[^}]*)?\}/g, "$1")
    .replace(/\{@dc ([^}]+)\}/g, "DC$1")
    .replace(/\{@\w+ ([^}|]+)(?:\|[^}]*)?\}/g, "$1")
    .replace(/\{@\w+\}/g, "");
}

function block(x, depth) {
  if (x == null || depth > 6) return "";
  if (typeof x === "string") return clean(x);
  if (Array.isArray(x)) return x.map(e => block(e, depth + 1)).filter(Boolean).join(" / ");
  if (typeof x === "object") {
    if (x.type === "list") return (x.items || []).map(e => block(e, depth + 1)).join("; ");
    if (x.type === "table") return "[table]";
    const head = x.name ? x.name + ": " : "";
    const body = x.entries != null ? block(x.entries, depth + 1) : "";
    return head + body;
  }
  return "";
}

const out = [];
for (const n of names) {
  const c = all.find(x => x.source === source && x.name === n);
  if (!c) { out.push("## MISSING " + n + " (" + source + ")"); continue; }
  out.push("## " + c.name + " | CR " + (c.cr && c.cr.cr != null ? c.cr.cr : c.cr) +
    " | HP " + (c.hp && c.hp.average) + " (" + (c.hp && c.hp.formula) + ")" +
    " | AC " + JSON.stringify(c.ac) + " | " + JSON.stringify(c.speed || {}));
  out.push("abilities: " + ["str", "dex", "con", "int", "wis", "cha"].map(k => k + " " + c[k]).join(" ") +
    " | saves: " + JSON.stringify(c.save || {}) + " | skills: " + JSON.stringify(c.skill || {}));
  out.push("senses: " + JSON.stringify(c.senses || []) + " | languages: " + JSON.stringify(c.languages || []) +
    " | resist: " + JSON.stringify(c.resist || []) + " | immune: " + JSON.stringify(c.immune || []));
  for (const k of ["trait", "action", "bonus", "reaction", "legendary"]) {
    if (c[k] && c[k].length) out.push(k.toUpperCase() + " -> " + c[k].map(e => block(e, 0)).join(" || "));
  }
  if (c.spellcasting && c.spellcasting.length) {
    out.push("SPELLCASTING -> " + c.spellcasting.map(sc => block(sc, 0)).join(" || "));
  }
  out.push("");
}
let text = out.join("\n");
if (text.length > 30000) text = text.slice(0, 30000) + "\n...[truncated; ask for fewer names]";
return text;
