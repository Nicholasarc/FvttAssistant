#!/usr/bin/env node
// Zero-dependency TypeScript -> pure ESM JS emitter using Node 24's built-in module.stripTypeScriptTypes().
// Emits cli/ -> dist/ at identical directory depth so npm-installed packages under node_modules/ work natively.
import fs from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, '..', '..');
const SRC_ROOT = path.join(REPO_ROOT, 'cli');
const DIST_ROOT = path.join(REPO_ROOT, 'dist');

function rewriteTsSpecifiers(code) {
  // Rewrite static & dynamic relative .ts specifiers to .js
  return code
    .replace(/(\bfrom\s+['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3')
    .replace(/(\bimport\s*\(\s*['"])(\.\.?\/[^'"]+)\.ts(['"]\s*\))/g, '$1$2.js$3')
    .replace(/(\bimport\s+['"])(\.\.?\/[^'"]+)\.ts(['"])/g, '$1$2.js$3');
}

function walkAndEmit(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'scripts') continue;
    const srcPath = path.join(srcDir, ent.name);
    if (ent.isDirectory()) {
      walkAndEmit(srcPath, path.join(dstDir, ent.name));
      continue;
    }
    if (!ent.isFile()) continue;

    if (ent.name.endsWith('.ts') && !ent.name.endsWith('.d.ts')) {
      const raw = fs.readFileSync(srcPath, 'utf8');
      const stripped = stripTypeScriptTypes(raw, { mode: 'strip' });
      const rewritten = rewriteTsSpecifiers(stripped);
      const outPath = path.join(dstDir, ent.name.slice(0, -3) + '.js');
      fs.writeFileSync(outPath, rewritten, 'utf8');
    } else {
      fs.copyFileSync(srcPath, path.join(dstDir, ent.name));
    }
  }
}

fs.rmSync(DIST_ROOT, { recursive: true, force: true });
walkAndEmit(SRC_ROOT, DIST_ROOT);
console.log(`EMIT_DIST_OK ${SRC_ROOT} -> ${DIST_ROOT}`);
