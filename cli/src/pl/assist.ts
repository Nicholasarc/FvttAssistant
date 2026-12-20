import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError, extractErrorMessage } from '../core/errors.ts';
import { sendDesktopPopup } from '../core/notify.ts';
import { runPlSnippet } from './snippets.ts';

export interface AssistActorInfo {
  id: string;
  name: string;
}

export interface AssistRowSnapshot {
  id: string;
  token: string;
  name: string;
  hp: number | null;
  max: number | null;
  temp: number;
  slots: Array<[string, number | null, number]>;
  pact: number | null;
  resources: Array<[string, number, number]>;
  x: number | null;
  y: number | null;
  effects: string[];
  focus: string | null;
}

export interface AssistEvent {
  seq?: number;
  at?: number;
  epoch?: string;
  battle?: string | null;
  round?: number | null;
  index?: number | null;
  type: 'start' | 'state' | 'turn' | 'deck' | 'workflow' | 'gap' | 'end';
  id?: string;
  name?: string;
  item?: string;
  attack?: number | null;
  rolled?: number | null;
  reason?: string;
  count?: number;
  rows?: AssistRowSnapshot[];
}

export interface AssistProfileResource {
  name: string;
  type: string;
  max: number;
  recovery: string[];
}

export interface AssistPreparedSpell {
  name: string;
  level: number;
  activation: string[];
  concentration: boolean;
}

export interface AssistActorCapability {
  id: string;
  name: string;
  level: number | null;
  hpMax: number | null;
  classes: Array<{ name: string; level: number; subclass?: string }>;
  spells: {
    pactMax: number | null;
    pactLevel: number | null;
    slots: Array<[string, number]>;
  };
  resources: AssistProfileResource[];
  actions: {
    attack?: string[];
    action: string[];
    bonus: string[];
    reaction: string[];
    special?: string[];
  };
  preparedSpells?: AssistPreparedSpell[];
  concentration: string[];
}

export interface AssistPlaybook {
  strategy?: string;
  resourcePriority?: string;
  reactions?: string;
  notes?: string;
}

export interface AssistProfileFile {
  schemaVersion: 1;
  updatedAt: string;
  fingerprint: string;
  actors: AssistActorCapability[];
  playbook?: AssistPlaybook;
}

interface AssistIdentityResponse {
  identity: string;
  actors: AssistActorInfo[];
}

interface AssistProfileResponse {
  identity: string;
  profiles: AssistActorCapability[];
}

interface AssistPollResponse {
  epoch: string;
  events: AssistEvent[];
  dropped: number;
  view: string;
  ended: boolean;
}

const TRACKED_ROW_KEYS: Array<keyof AssistRowSnapshot> = [
  'token',
  'hp',
  'temp',
  'pact',
  'slots',
  'focus',
  'effects',
  'resources',
  'x',
  'y'
];

const FATAL_ASSIST_ERROR_RE = /PL_REQUIRES_NON_GM|PL_IDENTITY_CHANGED|PL_ALREADY_RUNNING|TypeError|ReferenceError|SyntaxError/;

/**
 * Resolve actor names or IDs against the current user's owned actor roster.
 * Throws if an entry is missing, ambiguous (duplicate names), or duplicated in the binding.
 */
export function selectBoundActorIds(actors: AssistActorInfo[], values: string[]): string[] {
  const ids = values.map((raw) => {
    const value = raw.trim();
    const matches = actors.filter((actor) => actor.id === value || actor.name === value);
    if (matches.length === 0) {
      throw new CliError('PL_BIND_NOT_FOUND', `角色不存在或无拥有权限: ${value}`);
    }
    if (matches.length > 1) {
      throw new CliError('PL_BIND_AMBIGUOUS', `角色名重复，请改用角色 ID: ${value}`);
    }
    return matches[0].id;
  });
  if (new Set(ids).size !== ids.length) {
    throw new CliError('PL_BIND_DUPLICATE', '绑定名单中存在重复角色');
  }
  return ids;
}

/**
 * Parse a local JSONL assist event log, tolerating corrupted/truncated lines
 * (e.g., if the CLI process was force-killed mid-write) by recording a gap event.
 */
export function parseJsonlEvents(text: string): AssistEvent[] {
  const events: AssistEvent[] = [];
  let corruptCount = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof (parsed as AssistEvent).type === 'string') {
        events.push(parsed as AssistEvent);
      } else {
        corruptCount += 1;
      }
    } catch {
      corruptCount += 1;
    }
  }
  if (corruptCount > 0) {
    events.push({ type: 'gap', reason: 'corrupt_line', count: corruptCount });
  }
  return events;
}

/**
 * Build a conservative, honest post-combat summary without inferring unverified
 * hits, effective damage, healing attribution, or turn efficiency.
 */
export function formatAssistSummary(events: AssistEvent[]): string {
  const stats = new Map<string, { first: AssistRowSnapshot; last: AssistRowSnapshot; minHp: number | null; changes: string[] }>();
  const log: string[] = [];
  let gaps = 0;

  for (const ev of events) {
    if (ev.type === 'workflow') {
      const atk = ev.attack ?? '—';
      const dmg = ev.rolled ?? '—';
      log.push(`R${ev.round ?? '?'} ${ev.name ?? '?'} ${ev.item ?? '行动'} 攻击掷值 ${atk} 伤害骰合计 ${dmg}（未核实命中或实际结算）`);
    } else if (ev.type === 'gap') {
      gaps += 1;
      log.push(`缺口 ${ev.reason ?? '未知'}${ev.count ? ` × ${ev.count}` : ''}`);
    } else if (ev.type === 'start') {
      log.push(`接入 R${ev.round ?? '?'}，顺位索引 ${ev.index ?? '?'}`);
    } else if (ev.type === 'turn' || ev.type === 'deck') {
      log.push(`R${ev.round ?? '?'} ${ev.type === 'turn' ? '行动提醒' : '预备提醒'} ${ev.name ?? '?'}`);
    }

    for (const row of ev.rows ?? []) {
      let entry = stats.get(row.id);
      if (!entry) {
        entry = {
          first: row,
          last: row,
          minHp: typeof row.hp === 'number' && Number.isFinite(row.hp) ? row.hp : null,
          changes: []
        };
        stats.set(row.id, entry);
      } else {
        const diffs: string[] = [];
        for (const key of TRACKED_ROW_KEYS) {
          const prevVal = entry.last[key];
          const nextVal = row[key];
          if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
            diffs.push(`${key} ${JSON.stringify(prevVal)} → ${JSON.stringify(nextVal)}`);
          }
        }
        if (diffs.length > 0) {
          entry.changes.push(`R${ev.round ?? '?'} ${diffs.join(' / ')}`);
        }
        if (typeof row.hp === 'number' && Number.isFinite(row.hp)) {
          entry.minHp = entry.minHp === null ? row.hp : Math.min(entry.minHp, row.hp);
        }
        entry.last = row;
      }
    }
  }

  const actorSections = Array.from(stats.values(), (entry) =>
    [
      `${entry.first.name}   HP ${entry.first.hp ?? '?'} → ${entry.last.hp ?? '?'}   最低 ${entry.minHp ?? '?'}`,
      entry.last.focus ? `结束时检查专注 ${entry.last.focus}` : '',
      entry.last.pact === 0 ? '契约位耗尽，检查恢复能力' : '',
      ...entry.changes
    ]
      .filter(Boolean)
      .join('\n')
  );

  return [
    '玩家战斗复盘',
    events.some((ev) => ev.type === 'end') ? '已观察到结束' : '仅覆盖监听时段',
    `记录缺口 ${gaps} 次。HP 为采样值，无法归因伤害。行动提醒不代表已行动。`,
    ...actorSections,
    ...log
  ].join('\n\n') + '\n';
}

function getBindingFile(assistDir: string, identity: string): { key: string; filePath: string; profilePath: string } {
  const key = createHash('sha256').update(identity).digest('hex').slice(0, 24);
  return {
    key,
    filePath: path.join(assistDir, `${key}.json`),
    profilePath: path.join(assistDir, `${key}.profile.json`)
  };
}

/**
 * Deterministic fingerprint of the extracted static capability profiles.
 * Used to detect when a character leveled up, swapped prepared spells, or changed items.
 */
export function computeProfileFingerprint(actors: AssistActorCapability[]): string {
  return createHash('sha256').update(JSON.stringify(actors)).digest('hex').slice(0, 16);
}

export function buildProfileData(
  actors: AssistActorCapability[],
  existingPlaybook?: AssistPlaybook
): AssistProfileFile {
  const profile: AssistProfileFile = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    fingerprint: computeProfileFingerprint(actors),
    actors
  };
  if (existingPlaybook && Object.keys(existingPlaybook).length > 0) {
    profile.playbook = existingPlaybook;
  }
  return profile;
}

export function readProfileFile(profilePath: string): AssistProfileFile | null {
  if (!fs.existsSync(profilePath)) return null;
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(profilePath, 'utf8'));
    if (
      raw &&
      typeof raw === 'object' &&
      !Array.isArray(raw) &&
      typeof (raw as AssistProfileFile).fingerprint === 'string' &&
      Array.isArray((raw as AssistProfileFile).actors)
    ) {
      return raw as AssistProfileFile;
    }
  } catch {
    return null;
  }
  return null;
}

export function formatProfileSummary(profile: AssistProfileFile): string {
  const lines: string[] = [];
  for (const actor of profile.actors) {
    const cls = actor.classes.map((c) => `${c.name}${c.level ? ` ${c.level}` : ''}`).join('/');
    lines.push(`画像 · ${actor.name}${cls ? ` (${cls})` : actor.level ? ` (Lv.${actor.level})` : ''} · HP上限 ${actor.hpMax ?? '?'}`);
    const slotParts: string[] = [];
    if (actor.spells.pactMax !== null) {
      slotParts.push(`契约位 ${actor.spells.pactMax}${actor.spells.pactLevel ? ` (${actor.spells.pactLevel}环)` : ''}`);
    }
    if (actor.spells.slots.length > 0) {
      slotParts.push(
        actor.spells.slots.map(([k, max]) => `${/^spell([1-9])$/.test(k) ? `${k.slice(5)}环` : k} ${max}`).join('·')
      );
    }
    if (slotParts.length > 0) lines.push(`  法术位: ${slotParts.join(' | ')}`);
    if (actor.resources.length > 0) {
      lines.push(
        `  资源(${actor.resources.length}): ${actor.resources
          .map((r) => `${r.name}×${r.max}${r.recovery.length ? `(${r.recovery.join('/')})` : ''}`)
          .join(' · ')}`
      );
    }
    if (actor.actions.attack && actor.actions.attack.length > 0) {
      lines.push(`  攻击(${actor.actions.attack.length}): ${actor.actions.attack.join('、')}`);
    }
    if (actor.actions.action.length > 0) {
      lines.push(`  动作(${actor.actions.action.length}): ${actor.actions.action.join('、')}`);
    }
    if (actor.actions.bonus.length > 0) {
      lines.push(`  附赠动作(${actor.actions.bonus.length}): ${actor.actions.bonus.join('、')}`);
    }
    if (actor.actions.reaction.length > 0) {
      lines.push(`  反应(${actor.actions.reaction.length}): ${actor.actions.reaction.join('、')}`);
    }
    if (actor.actions.special && actor.actions.special.length > 0) {
      lines.push(`  特殊/免费(${actor.actions.special.length}): ${actor.actions.special.join('、')}`);
    }
    if (actor.preparedSpells && actor.preparedSpells.length > 0) {
      const byLevel = new Map<number, AssistPreparedSpell[]>();
      for (const sp of actor.preparedSpells) {
        const list = byLevel.get(sp.level) ?? [];
        list.push(sp);
        byLevel.set(sp.level, list);
      }
      lines.push(`  魔法/法术(${actor.preparedSpells.length}):`);
      for (const lvl of Array.from(byLevel.keys()).sort((a, b) => a - b)) {
        const label = lvl === 0 ? '戏法' : `${lvl}环`;
        const formatted = (byLevel.get(lvl) ?? []).map((sp) => {
          const tags: string[] = [];
          if (sp.activation.includes('bonus')) tags.push('附');
          if (sp.activation.includes('reaction')) tags.push('反');
          if (sp.activation.includes('special')) tags.push('特');
          if (sp.concentration) tags.push('专');
          return tags.length > 0 ? `${sp.name}[${tags.join('][')}]` : sp.name;
        });
        lines.push(`    ${label}: ${formatted.join(' · ')}`);
      }
    }
    const spellNames = new Set((actor.preparedSpells ?? []).map((s) => s.name));
    const nonSpellConc = actor.concentration.filter((name) => !spellNames.has(name));
    if (nonSpellConc.length > 0) {
      lines.push(`  专注项(${nonSpellConc.length}): ${nonSpellConc.join('、')}`);
    }
  }
  const pb = profile.playbook;
  if (pb && (pb.strategy || pb.resourcePriority || pb.reactions || pb.notes)) {
    lines.push('预烘焙策略备注:');
    if (pb.strategy) lines.push(`  打法思路: ${pb.strategy}`);
    if (pb.resourcePriority) lines.push(`  资源优先级: ${pb.resourcePriority}`);
    if (pb.reactions) lines.push(`  反应提醒: ${pb.reactions}`);
    if (pb.notes) lines.push(`  补充备注: ${pb.notes}`);
  }
  return lines.join('\n');
}

function hasPlaybookFlags(values: {
  strategy?: string;
  'resource-priority'?: string;
  reactions?: string;
  notes?: string;
  clear?: boolean;
}): boolean {
  return Boolean(
    values.strategy !== undefined ||
      values['resource-priority'] !== undefined ||
      values.reactions !== undefined ||
      values.notes !== undefined ||
      values.clear
  );
}

function assertOriginMatch(identity: string, targetUrl: string): void {
  const expectedOrigin = new URL(targetUrl).origin;
  if (!identity.startsWith(`${expectedOrigin}|`)) {
    throw new CliError('PL_ORIGIN_MISMATCH', `当前页面站点与配置不一致（期望 ${expectedOrigin}）`);
  }
}

function readBindingIds(filePath: string): string[] {
  const raw: unknown = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string')) {
    throw new CliError('PL_BIND_CORRUPT', `本地绑定文件格式无效: ${filePath}`);
  }
  return raw as string[];
}

export async function runBindCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      actor: { type: 'string' },
      companion: { type: 'string', multiple: true },
      strategy: { type: 'string' },
      'resource-priority': { type: 'string' },
      reactions: { type: 'string' },
      notes: { type: 'string' },
      clear: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    }
  });

  if (values.help) {
    console.log(
      [
        '用法:',
        '  fvtt-pl bind --actor <nameOrId> [--companion <nameOrId> ...] [--config <path>]',
        '  fvtt-pl bind list [--config <path>]',
        '  fvtt-pl bind refresh [--config <path>]',
        '  fvtt-pl bind playbook [--strategy <text>] [--resource-priority <text>] [--reactions <text>] [--notes <text>] [--clear] [--config <path>]',
        '  fvtt-pl bind clear [--config <path>]',
        '',
        '说明: 按 (origin, world, user) 隔离保存本机出战角色绑定与预烘焙能力画像（仅影响 fvtt-pl assist）。'
      ].join('\n')
    );
    return 0;
  }

  const action = positionals[0] ?? '';
  if (positionals.length > 1) {
    throw new CliError('PL_BIND_ARGS', `多余的位置参数: ${positionals.slice(1).join(' ')}`);
  }
  if (action && !['list', 'clear', 'refresh', 'playbook'].includes(action)) {
    throw new CliError(
      'PL_BIND_ARGS',
      `未知 bind 子操作: ${action}（可用: list, refresh, playbook, clear，或传 --actor 设置绑定）`
    );
  }
  if (action !== 'playbook' && hasPlaybookFlags(values)) {
    throw new CliError('PL_BIND_ARGS', '--strategy / --resource-priority / --reactions / --notes / --clear 仅用于 bind playbook');
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const assistDir = path.join(cfg.plStateDir, 'assist');
  fs.mkdirSync(assistDir, { recursive: true });

  const session = new CdpSession(cfg);
  const callAssist = <T>(arg: Record<string, unknown>) => runPlSnippet<T>(session, 'assist', arg, 8000);
  try {
    const { identity, actors } = await callAssist<AssistIdentityResponse>({ op: 'identity' });
    assertOriginMatch(identity, cfg.targetUrl);
    const { filePath, profilePath } = getBindingFile(assistDir, identity);

    if (action === 'clear') {
      fs.rmSync(filePath, { force: true });
      console.log('PL_BIND_CLEARED');
      return 0;
    }

    if (values.actor) {
      if (action) {
        throw new CliError('PL_BIND_ARGS', `bind ${action} 不能与 --actor 同时使用`);
      }
      const selectedIds = selectBoundActorIds(actors, [values.actor, ...(values.companion ?? [])]);
      fs.writeFileSync(filePath, JSON.stringify(selectedIds));
      console.log('PL_BOUND', selectedIds.map((id) => actors.find((a) => a.id === id)?.name ?? id).join(' + '));

      const existing = readProfileFile(profilePath);
      const { profiles } = await callAssist<AssistProfileResponse>({ op: 'profile', identity, ids: selectedIds });
      const nextProfile = buildProfileData(profiles, existing?.playbook);
      fs.writeFileSync(profilePath, JSON.stringify(nextProfile, null, 2));
      console.log('PL_PROFILE_SAVED', profilePath);
      console.log(formatProfileSummary(nextProfile));
      return 0;
    }

    if (values.companion?.length) {
      throw new CliError('PL_BIND_ARGS', '设置绑定时必须提供 --actor');
    }

    if (!fs.existsSync(filePath)) {
      throw new CliError('PL_BIND_EMPTY', '尚未绑定出战角色，请先运行: fvtt-pl bind --actor "主角名" [--companion "伙伴名"]');
    }

    const boundIds = readBindingIds(filePath);
    if (boundIds.length === 0) {
      throw new CliError('PL_BIND_EMPTY', '本地绑定名单为空，请重新运行 fvtt-pl bind --actor ...');
    }

    if (action === 'refresh') {
      const validIds = selectBoundActorIds(actors, boundIds);
      const existing = readProfileFile(profilePath);
      const { profiles } = await callAssist<AssistProfileResponse>({ op: 'profile', identity, ids: validIds });
      const nextProfile = buildProfileData(profiles, existing?.playbook);
      fs.writeFileSync(profilePath, JSON.stringify(nextProfile, null, 2));
      console.log('PL_PROFILE_SAVED', profilePath);
      console.log(formatProfileSummary(nextProfile));
      return 0;
    }

    if (action === 'playbook') {
      let profile = readProfileFile(profilePath);
      if (!profile) {
        const validIds = selectBoundActorIds(actors, boundIds);
        const { profiles } = await callAssist<AssistProfileResponse>({ op: 'profile', identity, ids: validIds });
        profile = buildProfileData(profiles);
      }
      if (hasPlaybookFlags(values)) {
        if (values.clear) {
          delete profile.playbook;
        } else {
          const nextPb: AssistPlaybook = { ...(profile.playbook ?? {}) };
          if (values.strategy !== undefined) nextPb.strategy = values.strategy.trim() || undefined;
          if (values['resource-priority'] !== undefined) nextPb.resourcePriority = values['resource-priority'].trim() || undefined;
          if (values.reactions !== undefined) nextPb.reactions = values.reactions.trim() || undefined;
          if (values.notes !== undefined) nextPb.notes = values.notes.trim() || undefined;
          const cleaned = Object.fromEntries(Object.entries(nextPb).filter(([, v]) => v !== undefined)) as AssistPlaybook;
          if (Object.keys(cleaned).length > 0) profile.playbook = cleaned;
          else delete profile.playbook;
        }
        profile.updatedAt = new Date().toISOString();
        fs.writeFileSync(profilePath, JSON.stringify(profile, null, 2));
        console.log('PL_PLAYBOOK_SAVED', profilePath);
      }
      console.log(formatProfileSummary(profile));
      return 0;
    }

    const labels = boundIds.map((id) => {
      const match = actors.find((actor) => actor.id === id);
      return match ? `${match.name} (${match.id})` : `[不可用] (${id})`;
    });
    console.log('PL_BOUND', labels.join(' + '));

    const existing = readProfileFile(profilePath);
    if (!existing) {
      console.log('PL_PROFILE_MISSING 运行 fvtt-pl bind refresh 生成预烘焙能力画像');
    } else {
      console.log(formatProfileSummary(existing));
      const allOwned = boundIds.every((id) => actors.some((a) => a.id === id));
      if (allOwned) {
        const { profiles } = await callAssist<AssistProfileResponse>({ op: 'profile', identity, ids: boundIds });
        if (computeProfileFingerprint(profiles) !== existing.fingerprint) {
          console.log('PL_PROFILE_STALE 角色卡已变化（升级/换法术/改物品），建议运行 fvtt-pl bind refresh');
        }
      }
    }
    return 0;
  } finally {
    session.close();
  }
}

export async function runReportCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    strict: true,
    options: {
      file: { type: 'string' },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    }
  });

  if (values.help) {
    console.log('用法: fvtt-pl report --file <events.jsonl> [--config <path>]');
    return 0;
  }

  const file = values.file;
  if (!file || !file.endsWith('.jsonl')) {
    throw new CliError('PL_REPORT_FILE', '请用 --file 指定本地 .jsonl 事件文件');
  }
  loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const text = fs.readFileSync(file, 'utf8');
  console.log(formatAssistSummary(parseJsonlEvents(text)));
  return 0;
}

export async function runAssistCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    allowPositionals: false,
    strict: true,
    options: {
      config: { type: 'string' },
      timeout: { type: 'string' },
      'interval-ms': { type: 'string' },
      'no-panel': { type: 'boolean', default: false },
      'no-popup': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false }
    }
  });

  if (values.help) {
    console.log(
      [
        '用法: fvtt-pl assist [--no-panel] [--no-popup] [--timeout <seconds>] [--interval-ms 2000] [--config <path>]',
        '',
        '说明: 持续监听绑定角色并显示页内折叠面板，退出或战斗结束时生成本地 JSONL 与 TXT 复盘。请勿与 fvtt-pl watch 并行运行。'
      ].join('\n')
    );
    return 0;
  }

  const timeoutSec = Number(values.timeout ?? 0);
  if (!Number.isFinite(timeoutSec) || timeoutSec < 0) {
    throw new CliError('PL_ASSIST_TIMEOUT', 'timeout 需为非负秒数');
  }
  const intervalMs = Number(values['interval-ms'] ?? 2000);
  if (!Number.isFinite(intervalMs) || intervalMs < 200) {
    throw new CliError('PL_ASSIST_INTERVAL', 'interval-ms 需为 >= 200 的毫秒数');
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const assistDir = path.join(cfg.plStateDir, 'assist');
  fs.mkdirSync(assistDir, { recursive: true });

  const session = new CdpSession(cfg);
  const callAssist = <T>(arg: Record<string, unknown>) => runPlSnippet<T>(session, 'assist', arg, 8000);

  let stopped = false;
  let started = false;
  let logFile: string | undefined;
  let baseArg: { identity: string; ids: string[]; owner: string; panel: boolean } | undefined;

  const requestStop = () => {
    stopped = true;
  };
  process.on('SIGINT', requestStop);
  process.on('SIGTERM', requestStop);

  try {
    const { identity, actors } = await callAssist<AssistIdentityResponse>({ op: 'identity' });
    assertOriginMatch(identity, cfg.targetUrl);
    const { key, filePath: bindingFile, profilePath } = getBindingFile(assistDir, identity);

    if (!fs.existsSync(bindingFile)) {
      throw new CliError('PL_BIND_EMPTY', '请先运行 fvtt-pl bind --actor "主角名" [--companion "伙伴名"]');
    }

    const boundIds = selectBoundActorIds(actors, readBindingIds(bindingFile));
    if (boundIds.length === 0) {
      throw new CliError('PL_BIND_EMPTY', '绑定名单为空');
    }

    console.log('PL_BOUND', boundIds.map((id) => actors.find((a) => a.id === id)?.name ?? id).join(' + '));
    const existingProfile = readProfileFile(profilePath);
    if (!existingProfile) {
      console.log('PL_PROFILE_MISSING 运行 fvtt-pl bind refresh 生成预烘焙能力画像');
    } else if (existingProfile.playbook) {
      const pb = existingProfile.playbook;
      const parts = [pb.strategy, pb.resourcePriority, pb.reactions, pb.notes].filter(Boolean);
      if (parts.length > 0) console.log('PL_PLAYBOOK', parts.join(' | '));
    }

    const deadline = timeoutSec > 0 ? Date.now() + timeoutSec * 1000 : Number.POSITIVE_INFINITY;
    const owner = randomUUID();
    baseArg = {
      identity,
      ids: boundIds,
      owner,
      panel: !values['no-panel']
    };
    logFile = path.join(assistDir, `${Date.now()}-${key}-${owner.slice(0, 8)}.jsonl`);
    const appendEvent = (event: AssistEvent) => {
      fs.appendFileSync(logFile!, `${JSON.stringify(event)}\n`);
    };

    let epoch: string | undefined;
    let ack = 0;
    let dropped = 0;
    let lastView: string | undefined;
    let errors = 0;
    let activeBattle: string | null | undefined;
    started = true;

    while (!stopped && Date.now() < deadline) {
      let resp: AssistPollResponse;
      try {
        resp = await callAssist<AssistPollResponse>({ ...baseArg, epoch, ack });
      } catch (err) {
        const msg = extractErrorMessage(err);
        if (FATAL_ASSIST_ERROR_RE.test(msg)) {
          throw err;
        }
        session.close();
        if (errors === 0) {
          appendEvent({ type: 'gap', at: Date.now(), reason: 'connection' });
        }
        errors += 1;
        if (errors >= 15) {
          throw err;
        }
        await sleep(Math.min(errors * 1000, 5000));
        continue;
      }

      errors = 0;
      if (epoch !== resp.epoch) {
        if (epoch !== undefined) {
          appendEvent({ type: 'gap', at: Date.now(), reason: 'reload' });
        }
        epoch = resp.epoch;
        ack = 0;
        dropped = 0;
      }
      if (resp.dropped > dropped) {
        appendEvent({ type: 'gap', at: Date.now(), reason: 'overflow', count: resp.dropped - dropped });
      }
      dropped = resp.dropped;

      for (const ev of resp.events) {
        if (typeof ev.seq === 'number' && ev.seq <= ack) continue;
        if (activeBattle && ev.battle && ev.battle !== activeBattle) {
          appendEvent({ type: 'gap', at: Date.now(), reason: 'battle changed' });
          return 0;
        }
        if (ev.battle) {
          activeBattle = ev.battle;
        }
        appendEvent({ ...ev, epoch });
        if (typeof ev.seq === 'number') {
          ack = ev.seq;
        }
        if (ev.type === 'turn' || ev.type === 'deck' || ev.type === 'end') {
          console.log(`PL_${ev.type.toUpperCase()}`, ev.name ?? '');
        }
        if (ev.type === 'turn') {
          sendDesktopPopup({
            kind: 'my_turn',
            tag: 'FVTT 助手 · 你的回合',
            title: '到你的回合了！',
            body: `轮到 ${ev.name ?? '你的角色'} 行动（点击卡片可关闭）`,
            matchTitle: session.targetInfo?.title,
            durationMs: 20000,
            disabled: values['no-popup']
          });
        } else if (ev.type === 'deck') {
          sendDesktopPopup({
            kind: 'on_deck',
            tag: 'FVTT 助手 · 预备提醒',
            title: '快轮到你的回合了',
            body: `下一位轮到 ${ev.name ?? '你的角色'} 行动（点击卡片可关闭）`,
            matchTitle: session.targetInfo?.title,
            durationMs: 15000,
            disabled: values['no-popup']
          });
        }
      }

      if (lastView !== resp.view) {
        lastView = resp.view;
        console.log(resp.view);
      }
      if (resp.ended) {
        break;
      }
      const remain = deadline - Date.now();
      if (remain <= 0) break;
      await sleep(Math.min(intervalMs, remain));
    }
    return 0;
  } finally {
    process.off('SIGINT', requestStop);
    process.off('SIGTERM', requestStop);
    if (started && baseArg) {
      try {
        await callAssist({ ...baseArg, op: 'stop' });
      } catch {
        // Page may already be closed; browser lease will auto-clean after 20s.
      }
    }
    session.close();
    if (logFile && fs.existsSync(logFile)) {
      const reportFile = logFile.replace(/\.jsonl$/, '.txt');
      const events = parseJsonlEvents(fs.readFileSync(logFile, 'utf8'));
      fs.writeFileSync(reportFile, formatAssistSummary(events));
      console.log('PL_REPORT', reportFile);
    }
  }
}
