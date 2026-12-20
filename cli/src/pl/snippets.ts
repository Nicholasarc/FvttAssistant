import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CdpSession } from '../core/cdp.ts';
import { FORBIDDEN_PL_WRITE_PATH_SOURCE, MAX_WRITE_JSON_LENGTH, MAX_WRITE_TEXT_LENGTH } from './guards.ts';

export type PlSnippetName = 'status' | 'actor' | 'watch' | 'live' | 'cast-prompt' | 'assist';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const BROWSER_DIR = path.join(THIS_DIR, 'browser');
const SPELL_RULES_PATH = path.resolve(THIS_DIR, '..', 'core', 'browser', 'spell-rules.js');

const SNIPPET_FILES: Record<PlSnippetName, string> = {
  status: path.join(BROWSER_DIR, 'status.js'),
  actor: path.join(BROWSER_DIR, 'actor.js'),
  watch: path.join(BROWSER_DIR, 'watch.js'),
  live: path.join(BROWSER_DIR, 'live.js'),
  'cast-prompt': path.join(BROWSER_DIR, 'cast-prompt.js'),
  assist: path.join(BROWSER_DIR, 'assist.js')
};

const cache = new Map<PlSnippetName, string>();

function loadAuditedSnippet(name: PlSnippetName): string {
  const hit = cache.get(name);
  if (hit !== undefined) return hit;
  const parts: string[] = [];
  if (name === 'actor') {
    parts.push(
      `const FORBIDDEN_PL_WRITE_PATH_RE = new RegExp(${JSON.stringify(FORBIDDEN_PL_WRITE_PATH_SOURCE)});`,
      `const PL_MAX_WRITE_TEXT_LENGTH = ${MAX_WRITE_TEXT_LENGTH};`,
      `const PL_MAX_WRITE_JSON_LENGTH = ${MAX_WRITE_JSON_LENGTH};`
    );
  } else if (name === 'assist') {
    parts.push(fs.readFileSync(SPELL_RULES_PATH, 'utf8'));
  }
  parts.push(fs.readFileSync(SNIPPET_FILES[name], 'utf8'));
  const body = parts.join('\n');
  cache.set(name, body);
  return body;
}

/**
 * 仅允许执行封闭枚举内的 6 个经审计 PL 浏览器脚本，严禁外部注入脚本路径或代码字符串。
 */
export async function runPlSnippet<T = unknown>(
  session: CdpSession,
  name: PlSnippetName,
  arg: Record<string, unknown> = {},
  timeoutMs = 30000
): Promise<T> {
  const body = loadAuditedSnippet(name);
  return await session.evaluateAuditedAsync<T>(body, arg, timeoutMs);
}
