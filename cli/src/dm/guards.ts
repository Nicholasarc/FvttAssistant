import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, type FvttConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';

export function loadDmConfig(configPath?: string): FvttConfig {
  return loadConfig({
    configPath,
    requireMode: 'gm',
    ensureDmDirs: true
  });
}

export function splitListArg(values: string | string[] | undefined): string[] {
  if (!values) return [];
  const raw = Array.isArray(values) ? values : [values];
  const out: string[] = [];
  for (const item of raw) {
    for (const part of String(item).split(',')) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

export function parseIntArg(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function parseFloatArg(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function assertSafeId(value: string, label = 'id'): void {
  if (!value || !/^[A-Za-z0-9_-]+$/.test(value)) {
    throw new CliError('DM_INVALID_ID', `${label} 非法: ${value}`, 2);
  }
}

export function loadJsonObjectFromFileOrInline<T = Record<string, unknown>>(
  filePath?: string,
  inlineJson?: string,
  label = 'JSON'
): T | null {
  let rawText = '';
  if (filePath && filePath.trim()) {
    const resolved = path.resolve(filePath.trim());
    if (!fs.existsSync(resolved)) {
      throw new CliError('DM_FILE_NOT_FOUND', `${label} 文件不存在: ${filePath}`, 2);
    }
    rawText = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
  } else if (inlineJson && inlineJson.trim()) {
    const trimmed = inlineJson.trim();
    if (fs.existsSync(trimmed) && fs.statSync(trimmed).isFile()) {
      rawText = fs.readFileSync(trimmed, 'utf8').replace(/^\uFEFF/, '');
    } else {
      rawText = trimmed;
    }
  } else {
    return null;
  }

  try {
    return JSON.parse(rawText) as T;
  } catch (err) {
    throw new CliError(
      'DM_BAD_JSON',
      `${label} 解析失败: ${err instanceof Error ? err.message : String(err)}（提示：Windows 下传 JSON 建议用 --file <path>）`,
      2
    );
  }
}
