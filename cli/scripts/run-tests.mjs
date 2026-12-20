#!/usr/bin/env node
// Unified offline regression test runner for FVTT Assistant.
// Discovers and runs all tests/**/*.test.{ts,cjs}, syntax/doc/glossary guards, and emit-dist smoke checks.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(THIS_DIR, '..', '..');
const TESTS_DIR = path.join(REPO_ROOT, 'tests');

function discoverTestFiles(dir) {
  const found = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      found.push(...discoverTestFiles(full));
    } else if (ent.isFile() && /\.test\.(ts|cjs|mjs|js)$/.test(ent.name)) {
      found.push(full);
    }
  }
  found.sort((a, b) => a.localeCompare(b));
  return found;
}

function runStep(label, command, args) {
  console.log(`\n==> ${label}`);
  const res = spawnSync(command, args, {
    cwd: REPO_ROOT,
    stdio: 'inherit',
    windowsHide: true
  });
  if (res.error) {
    console.error(`FAIL ${label}: ${res.error.message}`);
    process.exit(1);
  }
  if (res.status !== 0) {
    console.error(`FAIL ${label} (exit ${res.status ?? 1})`);
    process.exit(res.status ?? 1);
  }
}

const testFiles = discoverTestFiles(TESTS_DIR);
if (testFiles.length === 0) {
  console.error('No test files discovered under tests/');
  process.exit(1);
}

console.log(`Discovered ${testFiles.length} test file(s):`);
for (const f of testFiles) {
  console.log(`  - ${path.relative(REPO_ROOT, f)}`);
}

for (const file of testFiles) {
  const rel = path.relative(REPO_ROOT, file);
  runStep(`Node test: ${rel}`, process.execPath, [file]);
}

// Emit dist/ and smoke-test compiled JS entrypoints
runStep('Emit dist/', process.execPath, [path.join(REPO_ROOT, 'cli', 'scripts', 'emit-dist.mjs')]);

const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'manifest.json'), 'utf8'));
const expectedVersion = String(manifest.version);
for (const binName of ['fvtt.js', 'fvtt-dm.js', 'fvtt-pl.js']) {
  const binPath = path.join(REPO_ROOT, 'dist', 'bin', binName);
  const res = spawnSync(process.execPath, [binPath, '--version'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true
  });
  const got = (res.stdout || '').trim();
  if (res.status !== 0 || got !== expectedVersion) {
    console.error(`FAIL dist smoke (${binName}): exit=${res.status} stdout="${got}" stderr="${(res.stderr || '').trim()}" expected="${expectedVersion}"`);
    process.exit(1);
  }
}
console.log(`DIST_SMOKE_OK version=${expectedVersion} bins=3`);

if (process.platform === 'win32') {
  const psExe = spawnSync('pwsh', ['-v'], { stdio: 'ignore', windowsHide: true }).status === 0 ? 'pwsh' : 'powershell.exe';
  runStep('Static syntax, glossary & doc guard', psExe, [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.join(REPO_ROOT, 'tests', 'dm-session-selftest', 'run-tests.ps1')
  ]);
  runStep('Build check-only', psExe, [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    path.join(REPO_ROOT, 'build.ps1'),
    '-CheckOnly'
  ]);
}

console.log('\nALL_TESTS_PASSED');
