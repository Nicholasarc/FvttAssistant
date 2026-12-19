// Foundry debug-eval script body (dsh debug-eval supplies `arg` and wraps this as a function).
// Compact candidate list from 5e.tools data via Plutonium's Vetools.
// arg: { minCR?: number, maxCR?: number, q?: string, source?: string, maxRows?: number }
// Returns plain JSON: { count, text } — text lines: "Name | CR3 | HP58 | AC17 | fey"
const V = plutonium.salphar.Vetools;
const all = (await V.pGetAllCreatures()).monster;

function crNum(c) {
  const s = String(c == null ? "" : c);
  if (s.includes("/")) {
    const [a, b] = s.split("/").map(Number);
    return b ? a / b : 0;
  }
  return Number(s) || 0;
}

const source = arg && arg.source ? arg.source : "XMM";
const min = arg && arg.minCR != null ? Number(arg.minCR) : 0;
const max = arg && arg.maxCR != null ? Number(arg.maxCR) : 99;
const q = String(arg && arg.q ? arg.q : "").trim().toLowerCase();
const maxRows = arg && arg.maxRows ? Number(arg.maxRows) : 250;

const rows = all
  .filter(c => source === "*" || c.source === source)
  .filter(c => {
    const n = crNum(c.cr && c.cr.cr != null ? c.cr.cr : c.cr);
    return n >= min && n <= max;
  })
  .filter(c => !q || String(c.name || "").toLowerCase().includes(q))
  .map(c => {
    const cr = c.cr && c.cr.cr != null ? c.cr.cr : c.cr;
    const ac = Array.isArray(c.ac)
      ? c.ac.map(a => (a && typeof a === "object" ? String(a.ac) : String(a))).join("/")
      : String(c.ac);
    let ty = c.type;
    if (ty && typeof ty === "object") ty = [ty.type, ...(ty.tags || [])].filter(Boolean).join("/");
    const hp = c.hp && c.hp.average != null ? c.hp.average : "?";
    return { n: crNum(cr), s: [c.name, "CR" + cr, "HP" + hp, "AC" + ac, String(ty || "")].join(" | ") };
  })
  .sort((a, b) => a.n - b.n || a.s.localeCompare(b.s));

const shown = rows.slice(0, maxRows).map(r => r.s);
let text = shown.join("\n");
if (text.length > 22000) text = text.slice(0, 22000) + "\n...[truncated; narrow the filter]";
return { count: rows.length, shown: shown.length, truncated: rows.length > maxRows, text };
