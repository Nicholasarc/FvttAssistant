import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig, type FvttConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';
import { truncateOneLine } from './guards.ts';
import { readJsonFile, writeJsonFile } from './state.ts';

export type ResourcePolicy = 'conserve' | 'balanced' | 'burst';
export type TacticalPriority = 'damage' | 'heal_first' | 'control' | 'survive';

export interface PlPrefs {
  schema: 'pl.prefs.v1';
  resourcePolicy: ResourcePolicy;
  priority: TacticalPriority;
  avoidFriendlyFire: boolean;
  actionPanel: boolean;
  notes: string;
  updatedAt: string;
}

const VALID_RESOURCES = new Set<ResourcePolicy>(['conserve', 'balanced', 'burst']);
const VALID_PRIORITIES = new Set<TacticalPriority>(['damage', 'heal_first', 'control', 'survive']);

export function getPrefsPath(cfg: FvttConfig): string {
  return path.join(cfg.plStateDir, 'prefs.json');
}

export function loadPrefs(cfg: FvttConfig): PlPrefs | null {
  const p = getPrefsPath(cfg);
  if (!fs.existsSync(p)) return null;
  try {
    const raw = readJsonFile<Partial<PlPrefs>>(p);
    const resourcePolicy: ResourcePolicy = VALID_RESOURCES.has(raw.resourcePolicy as ResourcePolicy)
      ? (raw.resourcePolicy as ResourcePolicy)
      : 'balanced';
    const priority: TacticalPriority = VALID_PRIORITIES.has(raw.priority as TacticalPriority)
      ? (raw.priority as TacticalPriority)
      : 'damage';
    return {
      schema: 'pl.prefs.v1',
      resourcePolicy,
      priority,
      avoidFriendlyFire: raw.avoidFriendlyFire !== false,
      actionPanel: raw.actionPanel === true,
      notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 300) : '',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : ''
    };
  } catch {
    return null;
  }
}

export function formatPrefsLine(prefs: PlPrefs): string {
  let line = `PL PREFS resource=${prefs.resourcePolicy} priority=${prefs.priority} avoidFF=${prefs.avoidFriendlyFire ? 'yes' : 'no'} panel=${prefs.actionPanel ? 'on' : 'off'}`;
  if (prefs.notes) {
    line += ` notes=${JSON.stringify(truncateOneLine(prefs.notes, 120))}`;
  }
  return line;
}

function parseBoolFlag(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes' || v === 'on') return true;
  if (v === 'false' || v === '0' || v === 'no' || v === 'off') return false;
  throw new CliError('PL_PREFS_INVALID', `avoid-friendly-fire 必须是 true/false（收到: ${raw}）。`);
}

function printPrefsHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-pl prefs show [--json] [--config <path>]',
      '  fvtt-pl prefs set [--resource conserve|balanced|burst] [--priority damage|heal_first|control|survive] [--avoid-friendly-fire true|false] [--action-panel true|false] [--notes "..."] [--config <path>]',
      '  fvtt-pl prefs reset [--config <path>]'
    ].join('\n')
  );
}

export async function runPrefsCommand(argv: string[]): Promise<number> {
  const [action, ...rest] = argv;
  if (!action || action === '-h' || action === '--help' || action === 'help') {
    printPrefsHelp();
    return 0;
  }

  switch (action) {
    case 'show': {
      const { values } = parseArgs({
        args: rest,
        options: {
          json: { type: 'boolean', default: false },
          config: { type: 'string' },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: false
      });
      if (values.help) {
        printPrefsHelp();
        return 0;
      }
      const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
      const prefs = loadPrefs(cfg);
      if (values.json) {
        console.log(JSON.stringify({ configured: !!prefs, prefs }, null, 2));
        return 0;
      }
      if (!prefs) {
        console.log(
          'PL_PREFS_UNSET 尚未配置行动偏好。可询问玩家并用 fvtt-pl prefs set --resource conserve|balanced|burst --priority damage|heal_first|control|survive --avoid-friendly-fire true|false --notes "..." 保存。'
        );
        return 0;
      }
      console.log(formatPrefsLine(prefs));
      console.log(`FILE ${getPrefsPath(cfg)}`);
      return 0;
    }

    case 'set': {
      const { values } = parseArgs({
        args: rest,
        options: {
          resource: { type: 'string' },
          priority: { type: 'string' },
          'avoid-friendly-fire': { type: 'string' },
          'action-panel': { type: 'string' },
          notes: { type: 'string' },
          config: { type: 'string' },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: false
      });
      if (values.help) {
        printPrefsHelp();
        return 0;
      }
      const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
      const existing = loadPrefs(cfg);
      const next: PlPrefs = {
        schema: 'pl.prefs.v1',
        resourcePolicy: existing?.resourcePolicy ?? 'balanced',
        priority: existing?.priority ?? 'damage',
        avoidFriendlyFire: existing?.avoidFriendlyFire ?? true,
        actionPanel: existing?.actionPanel ?? false,
        notes: existing?.notes ?? '',
        updatedAt: new Date().toISOString()
      };

      if (values.resource !== undefined) {
        const r = values.resource.trim().toLowerCase() as ResourcePolicy;
        if (!VALID_RESOURCES.has(r)) {
          throw new CliError('PL_PREFS_INVALID', `resource 只能是 conserve | balanced | burst（收到: ${values.resource}）。`);
        }
        next.resourcePolicy = r;
      }
      if (values.priority !== undefined) {
        const p = values.priority.trim().toLowerCase() as TacticalPriority;
        if (!VALID_PRIORITIES.has(p)) {
          throw new CliError(
            'PL_PREFS_INVALID',
            `priority 只能是 damage | heal_first | control | survive（收到: ${values.priority}）。`
          );
        }
        next.priority = p;
      }
      if (values['avoid-friendly-fire'] !== undefined) {
        next.avoidFriendlyFire = parseBoolFlag(values['avoid-friendly-fire']);
      }
      if (values['action-panel'] !== undefined) {
        next.actionPanel = parseBoolFlag(values['action-panel']);
      }
      if (values.notes !== undefined) {
        next.notes = truncateOneLine(values.notes.trim(), 300);
      }

      const prefsPath = getPrefsPath(cfg);
      writeJsonFile(prefsPath, next);
      console.log(`PL_PREFS_SAVED ${formatPrefsLine(next)}`);
      console.log(`FILE ${prefsPath}`);
      return 0;
    }

    case 'reset': {
      const { values } = parseArgs({
        args: rest,
        options: {
          config: { type: 'string' },
          help: { type: 'boolean', short: 'h', default: false }
        },
        strict: true,
        allowPositionals: false
      });
      if (values.help) {
        printPrefsHelp();
        return 0;
      }
      const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
      const prefsPath = getPrefsPath(cfg);
      if (fs.existsSync(prefsPath)) {
        fs.unlinkSync(prefsPath);
      }
      console.log('PL_PREFS_RESET 已清除本地行动偏好。');
      return 0;
    }

    default:
      throw new CliError('PL_PREFS_INVALID', `未知 prefs 子动作: ${action}（可用: show, set, reset）`);
  }
}
