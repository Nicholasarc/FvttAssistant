import fs from 'node:fs';
import path from 'node:path';
import { CliError } from './errors.ts';

export type FvttMode = 'gm' | 'pl';
export type CombatEngineMode = 'native';

export const DEFAULT_DM_CDP_PORT = 9333;
export const DEFAULT_PL_CDP_PORT = 9334;

export interface RawFvttConfig {
  mode?: string;
  engine?: string;
  targetUrl?: string;
  cdpPort?: number | string;
  dmCdpPort?: number | string;
  plCdpPort?: number | string;
  cdpHost?: string;
  targetId?: string;
  profile?: string;
  origin?: string;
  stateDir?: string;
  ledgerDir?: string;
}

export interface FvttConfig {
  configPath: string | null;
  workspace: string;
  mode: FvttMode;
  engine: CombatEngineMode;
  targetUrl: string;
  origin: string;
  cdpHost: string;
  cdpPort: number;
  targetId: string | null;
  profile: string;
  stateDir: string;
  plStateDir: string;
  ledgerDir: string;
}

export function parseFvttMode(raw: unknown, defaultMode: FvttMode = 'gm'): FvttMode {
  if (raw === undefined || raw === null) return defaultMode;
  const s = String(raw).trim().toLowerCase();
  if (!s) return defaultMode;
  if (s === 'gm' || s === 'dm') return 'gm';
  if (s === 'pl' || s === 'player') return 'pl';
  throw new CliError(
    'CONFIG_INVALID_MODE',
    `非法模式 mode="${String(raw)}"（仅支持 gm/dm 或 pl/player，拒绝隐式降级）`,
    2
  );
}

export function resolveCdpPort(
  raw: RawFvttConfig | null | undefined,
  mode: FvttMode,
  explicitPort?: number | string
): number {
  const rolePort = mode === 'pl' ? raw?.plCdpPort : raw?.dmCdpPort;
  const fallback = mode === 'pl' ? DEFAULT_PL_CDP_PORT : DEFAULT_DM_CDP_PORT;
  const hasExplicit = explicitPort !== undefined && explicitPort !== null && String(explicitPort).trim() !== '';
  const portRaw = hasExplicit
    ? explicitPort
    : process.env.FVTT_CDP_PORT ?? rolePort ?? raw?.cdpPort ?? fallback;
  const cdpPort = Number.parseInt(String(portRaw), 10);
  if (!Number.isFinite(cdpPort) || cdpPort < 1 || cdpPort > 65535) {
    throw new CliError('CONFIG_INVALID_PORT', `cdpPort 非法: ${String(portRaw)}`, 2);
  }
  return cdpPort;
}

export function findConfigPath(explicitPath?: string): string | null {
  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (fs.existsSync(resolved)) return resolved;
    throw new CliError('CONFIG_NOT_FOUND', `配置文件不存在: ${explicitPath}`);
  }
  const envPath = process.env.FVTT_ASSISTANT_CONFIG;
  if (envPath && fs.existsSync(envPath)) {
    return path.resolve(envPath);
  }
  let dir = path.resolve(process.cwd());
  while (true) {
    const candidate = path.join(dir, '.fvtt-assistant.json');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (!parent || parent === dir) break;
    dir = parent;
  }
  return null;
}

export function loadConfig(options: {
  configPath?: string;
  requireMode?: FvttMode;
  ensurePlDirs?: boolean;
  ensureDmDirs?: boolean;
} = {}): FvttConfig {
  const configPath = findConfigPath(options.configPath);
  let raw: RawFvttConfig = {};
  if (configPath) {
    try {
      const text = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed: unknown = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('顶层必须是 JSON 对象');
      }
      raw = parsed as RawFvttConfig;
    } catch (err) {
      throw new CliError(
        'CONFIG_INVALID',
        `配置文件解析失败 (${configPath}): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  const mode = parseFvttMode(process.env.FVTT_MODE ?? raw.mode, 'gm');

  const engineRaw = String(process.env.FVTT_COMBAT_ENGINE ?? process.env.FVTT_ENGINE ?? raw.engine ?? 'native')
    .trim()
    .toLowerCase();
  if (engineRaw !== 'native') {
    throw new CliError(
      'CONFIG_INVALID_ENGINE',
      `v1.0.0 起已彻底移除外部 arcanedesk-cli，仅支持原生战斗引擎 engine=native（当前: ${engineRaw}）`
    );
  }
  const engine: CombatEngineMode = 'native';

  if (options.requireMode === 'pl' && mode !== 'pl') {
    throw new CliError(
      'PL_MODE_NOT_ACTIVE',
      `当前配置不是 PL 模式（mode=${mode}）；请先运行 fvtt mode pl（或设置 FVTT_MODE=pl）。`
    );
  }
  if (options.requireMode === 'gm' && mode === 'pl') {
    throw new CliError(
      'PL_MODE_BLOCKED',
      '当前处于 PL（玩家）模式（mode=pl），严禁调用 GM/副 DM 命令！请先运行 fvtt mode dm 切回 DM 模式。'
    );
  }

  const targetUrl = String(process.env.FVTT_TARGET_URL ?? raw.targetUrl ?? '').trim();
  if (!targetUrl) {
    throw new CliError(
      'CONFIG_MISSING_TARGET_URL',
      'FVTT 连接未配置：在项目根放 .fvtt-assistant.json（字段见 config.example.json），或设置 FVTT_TARGET_URL / FVTT_CDP_PORT 环境变量。'
    );
  }

  let origin = String(raw.origin ?? '').trim();
  try {
    const parsedUrl = new URL(targetUrl);
    if (!origin) origin = parsedUrl.origin;
  } catch {
    throw new CliError('CONFIG_INVALID_URL', `targetUrl 不是合法 URL: ${targetUrl}`);
  }

  const cdpPort = resolveCdpPort(raw, mode);

  const cdpHost = String(process.env.FVTT_CDP_HOST ?? raw.cdpHost ?? '127.0.0.1').trim() || '127.0.0.1';
  const targetId = String(process.env.FVTT_TARGET_ID ?? raw.targetId ?? '').trim() || null;
  const profile = String(process.env.FVTT_PROFILE ?? raw.profile ?? 'foundry').trim() || 'foundry';
  const workspace = configPath ? path.dirname(configPath) : process.cwd();

  const resolveRel = (val: string | undefined, fallback: string): string => {
    const chosen = val && val.trim() ? val.trim() : fallback;
    return path.isAbsolute(chosen) ? chosen : path.join(workspace, chosen);
  };

  const stateDir = resolveRel(raw.stateDir, '.fvtt-assistant/state');
  const plStateDir = path.join(stateDir, 'pl');
  const ledgerDir = resolveRel(raw.ledgerDir, '.fvtt-assistant/battles');

  if (options.ensurePlDirs) {
    for (const sub of ['', 'recommendations', 'receipts']) {
      fs.mkdirSync(sub ? path.join(plStateDir, sub) : plStateDir, { recursive: true });
    }
  }
  if (options.ensureDmDirs) {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.mkdirSync(ledgerDir, { recursive: true });
  }

  return {
    configPath,
    workspace,
    mode,
    engine,
    targetUrl,
    origin,
    cdpHost,
    cdpPort,
    targetId,
    profile,
    stateDir,
    plStateDir,
    ledgerDir
  };
}
