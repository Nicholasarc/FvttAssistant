import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const PKG_PATH = path.resolve(THIS_DIR, '..', '..', 'package.json');

function readCliVersion(): string {
  try {
    const raw = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8').replace(/^\uFEFF/, '')) as { version?: unknown };
    if (typeof raw?.version === 'string' && raw.version.trim()) {
      return raw.version.trim();
    }
  } catch {
    // Fallback below
  }
  return '0.0.0';
}

export const CLI_VERSION: string = readCliVersion();
