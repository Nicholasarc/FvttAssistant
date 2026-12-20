import { CliError } from '../core/errors.ts';

export const MAX_WRITE_TEXT_LENGTH = 20000;
export const MAX_WRITE_JSON_LENGTH = 100000;

export const NARRATIVE_ACTOR_FIELDS: readonly string[] = [
  'system.details.biography.value',
  'system.details.biography.public',
  'system.details.appearance',
  'system.details.trait',
  'system.details.ideal',
  'system.details.bond',
  'system.details.flaw',
  'system.details.alignment',
  'system.details.gender',
  'system.details.eyes',
  'system.details.height',
  'system.details.faith',
  'system.details.hair',
  'system.details.skin',
  'system.details.age',
  'system.details.weight'
];

/**
 * PL 模式允许玩家维护自己拥有（isOwner）的角色卡数值、法术准备与内嵌物品，
 * 但严禁修改权限归属、系统元数据与原型污染路径（防止越权提权或损坏文档结构）。
 */
export const FORBIDDEN_PL_WRITE_PATH_SOURCE =
  '^(?:ownership|permission|_id|folder|sort|_stats|prototypeToken\\.actorLink)(?:\\.|$)|(?:^|\\.)(?:__proto__|constructor|prototype)(?:\\.|$)';

export const FORBIDDEN_PL_WRITE_PATH_RE = new RegExp(FORBIDDEN_PL_WRITE_PATH_SOURCE);

export const COMMON_SHOW_FIELDS: readonly string[] = [
  'name',
  'img',
  ...NARRATIVE_ACTOR_FIELDS,
  'system.attributes.hp.value',
  'system.attributes.hp.max',
  'system.attributes.hp.temp',
  'system.attributes.inspiration',
  'system.currency.pp',
  'system.currency.gp',
  'system.currency.ep',
  'system.currency.sp',
  'system.currency.cp'
];

export function assertPlWritePatch(patch: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(patch);
  if (keys.length === 0) {
    throw new CliError('PL_EMPTY_PATCH', '没有要改的字段（用 --set 或 --patch-file）。');
  }
  const validated: Record<string, unknown> = {};

  for (const k of keys) {
    const key = k.trim();
    if (!key) {
      throw new CliError('PL_BAD_PATCH', '字段路径不能为空。');
    }
    if (FORBIDDEN_PL_WRITE_PATH_RE.test(key)) {
      throw new CliError(
        'PL_FIELD_NOT_ALLOWED',
        `字段 '${key}' 为受保护的系统/权限路径，PL 模式严禁修改（ownership/permission/_id/folder/_stats 等）。`
      );
    }
    const v = patch[k];
    if (typeof v === 'string') {
      if (v.length > MAX_WRITE_TEXT_LENGTH) {
        throw new CliError('PL_BAD_VALUE', `字段 '${key}' 文本过长(>${MAX_WRITE_TEXT_LENGTH})。`);
      }
      validated[key] = v;
    } else if (typeof v === 'number') {
      if (!Number.isFinite(v)) {
        throw new CliError('PL_BAD_VALUE', `字段 '${key}' 数值非法。`);
      }
      validated[key] = v;
    } else if (typeof v === 'boolean' || v === null) {
      validated[key] = v;
    } else if (typeof v === 'object') {
      const serialized = JSON.stringify(v);
      if (serialized.length > MAX_WRITE_JSON_LENGTH) {
        throw new CliError('PL_BAD_VALUE', `字段 '${key}' JSON 数据过大(>${MAX_WRITE_JSON_LENGTH})。`);
      }
      validated[key] = v;
    } else {
      throw new CliError('PL_BAD_VALUE', `字段 '${key}' 值类型不支持。`);
    }
  }
  return validated;
}

export function parsePlSetValue(rawVal: string): unknown {
  if (rawVal === 'true') return true;
  if (rawVal === 'false') return false;
  if (rawVal === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(rawVal)) return Number(rawVal);
  if ((rawVal.startsWith('{') && rawVal.endsWith('}')) || (rawVal.startsWith('[') && rawVal.endsWith(']'))) {
    try {
      return JSON.parse(rawVal);
    } catch {
      return rawVal;
    }
  }
  return rawVal;
}

export function truncateOneLine(s: string | null | undefined, maxLen = 160): string {
  if (s == null) return '';
  const one = String(s).replace(/\s+/g, ' ').trim();
  return one.length > maxLen ? `${one.slice(0, maxLen)}…` : one;
}

export function formatPreviewValue(v: unknown, maxLen = 200): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return truncateOneLine(v, maxLen);
  return truncateOneLine(JSON.stringify(v), maxLen);
}

export function formatFullValue(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return v;
  if (typeof v === 'boolean' || typeof v === 'number') return String(v);
  return JSON.stringify(v, null, 2);
}

export function canonicalStringify(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return JSON.stringify(v);
  if (typeof v === 'boolean') return `b:${v}`;
  if (typeof v === 'number') return `n:${Object.is(v, -0) ? '0' : String(v)}`;
  if (Array.isArray(v)) {
    return `[${v.map((x) => canonicalStringify(x)).join(',')}]`;
  }
  if (typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
  }
  return `x:${String(v)}`;
}
