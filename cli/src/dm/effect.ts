import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, loadJsonObjectFromFileOrInline } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = path.resolve(THIS_DIR, '..', '..', 'assets', 'effect-templates');
const VALID_ACTIONS = new Set(['list', 'show', 'create', 'delete', 'templates']);

function listBuiltinTemplates(): Array<{ name: string; file: string }> {
  if (!fs.existsSync(TEMPLATES_DIR)) return [];
  return fs
    .readdirSync(TEMPLATES_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => ({ name: f.replace(/\.json$/i, ''), file: path.join(TEMPLATES_DIR, f) }));
}

function loadBuiltinTemplate(name: string): Record<string, unknown> {
  const clean = name.trim().replace(/\.json$/i, '');
  const match = listBuiltinTemplates().find((t) => t.name.toLowerCase() === clean.toLowerCase());
  if (!match) {
    const avail = listBuiltinTemplates().map((t) => t.name).join(', ') || '(无)';
    throw new CliError('EFFECT_TEMPLATE_NOT_FOUND', `未找到内置模板 "${name}"（可用: ${avail}）`, 2);
  }
  const text = fs.readFileSync(match.file, 'utf8').replace(/^\uFEFF/, '');
  return JSON.parse(text) as Record<string, unknown>;
}

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm effect templates                                     列出内置 ActiveEffect JSON 模板',
      '  fvtt-dm effect <list|show|create|delete> --token <id> [opts]',
      '',
      '选项:',
      '  --token <id>         目标 token ID（必需）',
      '  --item <name>        改为操作指定 item 的 ActiveEffect',
      '  --effect-id <id>     Effect ID（show / delete）',
      '  --effect-name <name> Effect 名称（show / delete）',
      '  --template <name>    使用内置模板（create，可用 templates 查看）',
      '  --file <path>        ActiveEffect JSON 模板文件（create 推荐）',
      '  --json <str>         内联 ActiveEffect JSON（create）',
      '  --dry-run            只校验 DAE key，不写入（create）',
      '  --output-json        输出原始 JSON',
      '  --config <path>      指定配置文件路径'
    ].join('\n')
  );
}

export async function runEffectCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      action: { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      'effect-id': { type: 'string', default: '' },
      'effect-name': { type: 'string', default: '' },
      template: { type: 'string', default: '' },
      file: { type: 'string', default: '' },
      json: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      'output-json': { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });

  if (values.help) {
    printHelp();
    return 0;
  }

  const action = (positionals[0] || values.action || 'list').trim().toLowerCase();
  if (!VALID_ACTIONS.has(action)) {
    throw new CliError('EFFECT_UNKNOWN_ACTION', `未知 effect 子动作: ${action}（可用: list, show, create, delete, templates）`, 2);
  }
  if (action === 'templates') {
    const list = listBuiltinTemplates();
    if (values['output-json']) {
      console.log(JSON.stringify({ templates: list }, null, 2));
      return 0;
    }
    console.log(`EFFECT_TEMPLATES (${list.length}):`);
    for (const t of list) console.log(`  ${t.name}  (${t.file})`);
    return 0;
  }
  const tokenId = values.token.trim();
  if (!tokenId) throw new CliError('EFFECT_BAD_ARGS', '需要 --token <id>', 2);

  let effectData: Record<string, unknown> | null = null;
  if (action === 'create') {
    if (values.template) {
      effectData = loadBuiltinTemplate(values.template);
    } else {
      effectData = loadJsonObjectFromFileOrInline(values.file, values.json, 'effect');
    }
    if (!effectData) throw new CliError('EFFECT_BAD_ARGS', 'create 需要 --template <name>、--file <json> 或 --json <str>', 2);
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    const d = await runDmSnippet<Record<string, unknown>>(
      session,
      'effect',
      {
        action,
        tokenId,
        itemName: values.item.trim(),
        effectId: values['effect-id'].trim(),
        effectName: values['effect-name'].trim(),
        effect: effectData,
        dryRun: values['dry-run']
      },
      { withLib: true, timeoutMs: 60000 }
    );

    if (values['output-json']) {
      console.log(JSON.stringify(d));
      return 0;
    }

    if (action === 'list') {
      const effects = (d.effects as Array<{
        id: string;
        name: string;
        disabled: boolean;
        specialDuration?: string[] | null;
        changes: Array<{ key: string; mode: number; value: string }>;
      }>) ?? [];
      console.log(`EFFECTS ${String(d.parent ?? '')} (${effects.length})`);
      for (const e of effects) {
        const dis = e.disabled ? ' DISABLED' : '';
        const sd = e.specialDuration && e.specialDuration.length ? ` special=${e.specialDuration.join(',')}` : '';
        console.log(`  ${e.id} | ${e.name}${dis}${sd}`);
        for (const c of e.changes ?? []) {
          console.log(`      ${c.key} [${c.mode}] = ${c.value}`);
        }
      }
      return 0;
    }

    if (action === 'show') {
      console.log(`EFFECT ${String(d.id ?? '')} ${String(d.name ?? '')} (parent ${String(d.parent ?? '')})`);
      for (const c of (d.changes as Array<{ key: string; mode: number; value: unknown }>) ?? []) {
        console.log(`  change ${c.key} mode=${c.mode} value=${String(c.value)}`);
      }
      console.log(`  flags: ${JSON.stringify(d.flags ?? {})}`);
      console.log(`  duration: ${JSON.stringify(d.duration ?? {})}`);
      return 0;
    }

    if (action === 'create') {
      const unknown = (d.unknownKeys as string[]) ?? [];
      if (d.dryRun) {
        console.log(
          `DRYRUN create ${String(d.name ?? '')} (${String(d.parent ?? '')}) changes=${((d.changes as unknown[]) ?? []).length} unknownKeys=${unknown.join(',')} daeLoaded=${String(!!d.daeLoaded)}`
        );
        return 0;
      }
      const created = d.created as {
        id: string;
        name: string;
        changes: Array<{ key: string; mode: number; value: string }>;
      };
      console.log(
        `CREATED effect ${created.id} '${created.name}' on ${String(d.parent ?? '')} applied=${String(!!d.inApplied)}`
      );
      for (const c of created.changes ?? []) {
        console.log(`  ${c.key} [${c.mode}] = ${c.value}`);
      }
      if (unknown.length > 0) {
        console.log(`  WARN unknownKeys (不在 DAE allValidSpecKeys): ${unknown.join(', ')}`);
      }
      return 0;
    }

    if (action === 'delete') {
      const del = d.deleted as { id: string; name: string };
      console.log(`DELETED effect ${del.id} '${del.name}'`);
      return 0;
    }
    return 0;
  } finally {
    session.close();
  }
}
