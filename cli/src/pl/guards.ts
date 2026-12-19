import { CliError } from '../core/errors.ts';

export const MAX_WRITE_TEXT_LENGTH = 20000;

export const ALLOWED_ACTOR_WRITE_FIELDS: readonly string[] = [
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

export const ALLOWED_ITEM_WRITE_FIELDS: readonly string[] = ['system.description.value'];

export const ALLOWED_ACTOR_WRITE_SET = new Set<string>(ALLOWED_ACTOR_WRITE_FIELDS);
export const ALLOWED_ITEM_WRITE_SET = new Set<string>(ALLOWED_ITEM_WRITE_FIELDS);

export const COMMON_SHOW_FIELDS: readonly string[] = [
  'name',
  'img',
  ...ALLOWED_ACTOR_WRITE_FIELDS,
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

export function assertWriteAllowlist(isItem: boolean, patch: Record<string, unknown>): Record<string, string> {
  const keys = Object.keys(patch);
  if (keys.length === 0) {
    throw new CliError('PL_EMPTY_PATCH', '没有要改的字段（用 --set 或 --patch-file）。');
  }
  const allowSet = isItem ? ALLOWED_ITEM_WRITE_SET : ALLOWED_ACTOR_WRITE_SET;
  const allowList = isItem ? ALLOWED_ITEM_WRITE_FIELDS : ALLOWED_ACTOR_WRITE_FIELDS;
  const validated: Record<string, string> = {};

  for (const k of keys) {
    if (!allowSet.has(k)) {
      throw new CliError(
        'PL_FIELD_NOT_ALLOWED',
        `字段 '${k}' 不在 PL 写白名单内（严禁修改 HP/AC/属性/法术位/资源/金钱/等级/状态/装备数值）。允许字段: ${allowList.join(', ')}`
      );
    }
    const v = patch[k];
    if (typeof v !== 'string') {
      throw new CliError('PL_BAD_VALUE', `白名单文本字段 '${k}' 只接受字符串。`);
    }
    if (v.length > MAX_WRITE_TEXT_LENGTH) {
      throw new CliError('PL_BAD_VALUE', `字段 '${k}' 内容过长(>${MAX_WRITE_TEXT_LENGTH})。`);
    }
    validated[k] = v;
  }
  return validated;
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
