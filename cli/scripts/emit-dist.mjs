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

/**
 * Lexer-aware specifier rewriter: converts relative `.ts` ESM specifiers to `.js`
 * only in real import/export specifier positions (handles multiline imports and
 * never corrupts comments or arbitrary string literals).
 */
export function rewriteTsSpecifiers(code) {
  let out = '';
  let i = 0;
  const n = code.length;
  let lastWord = '';
  let prevNonSpaceChar = '';
  let expectSpecifierAfter = null; // 'from' | 'import' | 'import-call' | null

  const isIdentStart = (ch) => /[A-Za-z_$]/.test(ch);
  const isIdentPart = (ch) => /[A-Za-z0-9_$]/.test(ch);

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    // Line comment
    if (ch === '/' && next === '/') {
      const start = i;
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      out += code.slice(start, i);
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i = Math.min(n, i + 2);
      out += code.slice(start, i);
      continue;
    }

    // Template literal (preserve verbatim; skip embedded expressions safely enough for ESM specifiers)
    if (ch === '`') {
      const start = i;
      i++;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '`') {
          i++;
          break;
        }
        i++;
      }
      out += code.slice(start, i);
      lastWord = '';
      prevNonSpaceChar = '`';
      expectSpecifierAfter = null;
      continue;
    }

    // Single or double quoted string literal (cannot span unescaped newline in JS)
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === '\n' || code[i] === '\r') {
          break;
        }
        if (code[i] === quote) {
          i++;
          closed = true;
          break;
        }
        i++;
      }
      const literal = code.slice(start, i);
      const inner = closed ? literal.slice(1, -1) : '';
      if (closed && expectSpecifierAfter && /^\.\.?\/[^'"]+\.ts$/.test(inner)) {
        out += `${quote}${inner.slice(0, -3)}.js${quote}`;
      } else {
        out += literal;
      }
      lastWord = '';
      prevNonSpaceChar = quote;
      expectSpecifierAfter = null;
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < n && isIdentPart(code[i])) i++;
      const word = code.slice(start, i);
      out += word;
      if (word === 'from' && prevNonSpaceChar !== '.') {
        expectSpecifierAfter = 'from';
      } else if (word === 'import' && prevNonSpaceChar !== '.') {
        expectSpecifierAfter = 'import';
      } else {
        expectSpecifierAfter = null;
      }
      lastWord = word;
      prevNonSpaceChar = word[word.length - 1];
      continue;
    }

    // Dynamic import( './foo.ts' )
    if (ch === '(') {
      out += ch;
      expectSpecifierAfter = lastWord === 'import' ? 'import-call' : null;
      lastWord = '';
      prevNonSpaceChar = '(';
      i++;
      continue;
    }

    // Whitespace preserves pending specifier expectation
    if (/\s/.test(ch)) {
      out += ch;
      i++;
      continue;
    }

    // Any other punctuation cancels specifier expectation
    out += ch;
    lastWord = '';
    prevNonSpaceChar = ch;
    expectSpecifierAfter = null;
    i++;
  }

  return out;
}

function walkAndEmit(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name === 'scripts' || ent.name === '.install-meta.json') continue;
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

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  fs.rmSync(DIST_ROOT, { recursive: true, force: true });
  walkAndEmit(SRC_ROOT, DIST_ROOT);
  console.log(`EMIT_DIST_OK ${SRC_ROOT} -> ${DIST_ROOT}`);
}
