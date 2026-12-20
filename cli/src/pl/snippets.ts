import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CdpSession } from '../core/cdp.ts';

export type PlSnippetName = 'status' | 'actor' | 'watch' | 'live' | 'cast-prompt' | 'assist';

const BROWSER_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'browser');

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
  const body = fs.readFileSync(SNIPPET_FILES[name], 'utf8');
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
