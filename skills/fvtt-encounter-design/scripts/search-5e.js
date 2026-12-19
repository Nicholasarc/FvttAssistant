#!/usr/bin/env node
// Search the local 5E 不全书 corpus (data.js) for a regex and print snippets.
// Usage: node search-5e.js "<regex>" [maxHits=6] [before=300] [after=900]
// Optional env: FIVE_E_DATA=<path to data.js>
const fs = require("fs");

const dataPath = process.env.FIVE_E_DATA;
if (!dataPath) { console.error("Set FIVE_E_DATA=<path to the 5E 不全书 data.js>"); process.exit(2); }
const pattern = process.argv[2];
const maxHits = Number(process.argv[3] || 6);
const before = Number(process.argv[4] || 300);
const after = Number(process.argv[5] || 900);

if (!pattern) {
  console.error('Usage: node search-5e.js "<regex>" [maxHits=6] [before=300] [after=900]');
  process.exit(2);
}

const src = fs.readFileSync(dataPath, "utf8").replace(/^\uFEFF/, "");
// data.js declares: var contents = new Array("...", "...");
const contents = new Function(src + "\nreturn contents;")();

let hits = 0;
for (let i = 0; i < contents.length && hits < maxHits; i++) {
  const text = contents[i];
  const re = new RegExp(pattern, "g");
  let m;
  while ((m = re.exec(text)) && hits < maxHits) {
    hits++;
    const a = Math.max(0, m.index - before);
    const b = Math.min(text.length, m.index + after);
    console.log(`--- entry#${i} @${m.index} ---`);
    console.log(text.slice(a, b).replace(/\n/g, " | "));
    if (m.index === re.lastIndex) re.lastIndex++; // guard against zero-length matches
  }
}
console.log(`pattern=${pattern} hits=${hits} entries=${contents.length}`);
