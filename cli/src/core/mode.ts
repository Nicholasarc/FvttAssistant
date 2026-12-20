import fs from 'node:fs';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  DEFAULT_DM_CDP_PORT,
  DEFAULT_PL_CDP_PORT,
  findConfigPath,
  parseFvttMode,
  resolveCdpPort,
  type FvttMode,
  type RawFvttConfig
} from './config.ts';
import { CliError, extractErrorMessage, isCliError } from './errors.ts';

function readRawConfig(configPath: string): Record<string, unknown> {
  try {
    const text = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('顶层必须是 JSON 对象');
    }
    return parsed as Record<string, unknown>;
  } catch (err) {
    throw new CliError(
      'CONFIG_INVALID',
      `配置文件解析失败 (${configPath}): ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

function normalizeChoice(raw: string): FvttMode | null {
  const s = raw.trim().toLowerCase();
  if (s === '' || s === '1' || s === 'dm' || s === 'gm') return 'gm';
  if (s === '2' || s === 'pl' || s === 'player') return 'pl';
  return null;
}

function formatModeLabel(mode: FvttMode): string {
  return mode === 'pl' ? 'PL（玩家）' : 'DM（默认）';
}

function printNextSteps(mode: FvttMode): void {
  if (mode === 'pl') {
    console.log('已进入 PL（玩家）模式（GM/副 DM 命令已硬隔离）：');
    console.log('  fvtt-pl status --actions    查看我方状态与动作');
    console.log('  fvtt-pl watch --standby     后台事件监听与提醒');
    console.log('  fvtt-pl prefs show          查看/配置行动偏好');
  } else {
    console.log('已进入 DM（地下城主 / 副 DM）模式：');
    console.log('  fvtt-dm session audit       开战前只读体检');
    console.log('  fvtt-dm state               只读战况与测距');
    console.log('  fvtt-dm watch --standby     事件驱动回合/反应监听');
    console.log('  fvtt-dm ledger show         查看战斗账本');
  }
}

function printModeHelp(): void {
  console.log(
    [
      'FVTT Assistant · 身份与模式切换（DM 默认 / PL 玩家）',
      '用法:',
      '  fvtt mode                  交互式选择进入 DM 或 PL 模式（非交互终端则显示当前模式）',
      '  fvtt mode dm               切入 DM（地下城主 / 副 DM）模式（写 "mode":"gm"）',
      '  fvtt mode pl               切入 PL（玩家）模式（写 "mode":"pl"）',
      '  fvtt mode show             查看当前生效模式与配置文件路径',
      '',
      '选项:',
      '  --config <path>            指定 .fvtt-assistant.json 路径',
      '  --interactive              强制从标准输入读取交互选择（即使非 TTY）',
      '  --json                     以 JSON 格式输出结果'
    ].join('\n')
  );
}

async function promptInteractiveMode(currentMode: FvttMode, configPath: string): Promise<FvttMode> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log('FVTT Assistant · 请选择本次进入的模式');
    console.log(`配置文件: ${configPath}（当前: ${formatModeLabel(currentMode)} mode=${currentMode}）`);
    console.log('  [1] DM（地下城主 / 副 DM，默认）');
    console.log('  [2] PL（玩家模式，防超游读遮罩 & 写白名单）');
    const answer = await rl.question('请选择 [1/2，回车默认 1=DM]: ');
    const chosen = normalizeChoice(answer);
    if (!chosen) {
      throw new CliError('MODE_INVALID', `无效选择: "${answer.trim()}"（请输入 1/dm 或 2/pl）`, 2);
    }
    return chosen;
  } finally {
    rl.close();
  }
}

export async function runModeCommand(argv: string[]): Promise<number> {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: {
        config: { type: 'string' },
        interactive: { type: 'boolean', short: 'i', default: false },
        show: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false }
      },
      strict: true,
      allowPositionals: true
    });

    if (values.help) {
      printModeHelp();
      return 0;
    }

    const configPath = findConfigPath(values.config);
    if (!configPath) {
      throw new CliError(
        'CONFIG_NOT_FOUND',
        '未找到 .fvtt-assistant.json：先运行 onboard.ps1 完成接入并写入配置，或通过 --config 指定路径。'
      );
    }

    const raw = readRawConfig(configPath);
    const fileMode = parseFvttMode(raw.mode, 'gm');
    const envOverrideRaw = process.env.FVTT_MODE?.trim() ? process.env.FVTT_MODE.trim() : null;
    const envOverride = envOverrideRaw ? parseFvttMode(envOverrideRaw) : null;
    const effectiveMode: FvttMode = envOverride ?? fileMode;

    const action = (positionals[0] ?? '').trim().toLowerCase();

    // 1) show 模式，或非 TTY 下无参数调用
    if (values.show || action === 'show' || action === 'status') {
      if (values.json) {
        console.log(
          JSON.stringify({
            mode: effectiveMode,
            fileMode,
            envOverride,
            role: effectiveMode === 'pl' ? 'pl' : 'dm',
            configPath
          })
        );
      } else {
        const envNote = envOverride ? ` (env FVTT_MODE=${envOverride})` : '';
        console.log(`FVTT IDENTITY ${formatModeLabel(effectiveMode)} mode=${effectiveMode}${envNote} config=${configPath}`);
      }
      return 0;
    }

    let wanted: FvttMode | null = null;
    if (action) {
      if (action === 'dm' || action === 'gm') wanted = 'gm';
      else if (action === 'pl' || action === 'player') wanted = 'pl';
      else {
        throw new CliError('MODE_INVALID', `未知模式: ${action}（可用: dm | pl | show）`, 2);
      }
    } else if (values.interactive || (process.stdin.isTTY && process.stdout.isTTY)) {
      wanted = await promptInteractiveMode(effectiveMode, configPath);
    } else {
      // 非交互终端且未指定参数：安全返回当前模式与提示，不阻塞挂起
      if (values.json) {
        console.log(
          JSON.stringify({
            mode: effectiveMode,
            fileMode,
            envOverride,
            role: effectiveMode === 'pl' ? 'pl' : 'dm',
            configPath,
            hint: 'Use "fvtt mode dm" or "fvtt mode pl" to switch mode.'
          })
        );
      } else {
        const envNote = envOverride ? ` (env FVTT_MODE=${envOverride})` : '';
        console.log(`FVTT IDENTITY ${formatModeLabel(effectiveMode)} mode=${effectiveMode}${envNote} config=${configPath}`);
        console.log('提示: 切换模式请运行 fvtt mode dm（默认）或 fvtt mode pl；在交互终端直接运行 fvtt mode 可菜单选择。');
      }
      return 0;
    }

    raw.mode = wanted;
    const rawCfg = raw as RawFvttConfig;
    const prevPort = Number.parseInt(String(rawCfg.cdpPort ?? ''), 10);
    let portSwitched: { from: number | null; to: number } | null = null;
    if (wanted === 'pl' && rawCfg.plCdpPort !== undefined && rawCfg.plCdpPort !== null && String(rawCfg.plCdpPort).trim() !== '') {
      const nextPort = resolveCdpPort({ plCdpPort: rawCfg.plCdpPort }, 'pl');
      if (prevPort !== nextPort) portSwitched = { from: Number.isFinite(prevPort) ? prevPort : null, to: nextPort };
      raw.cdpPort = nextPort;
    } else if (wanted === 'gm' && rawCfg.dmCdpPort !== undefined && rawCfg.dmCdpPort !== null && String(rawCfg.dmCdpPort).trim() !== '') {
      const nextPort = resolveCdpPort({ dmCdpPort: rawCfg.dmCdpPort }, 'gm');
      if (prevPort !== nextPort) portSwitched = { from: Number.isFinite(prevPort) ? prevPort : null, to: nextPort };
      raw.cdpPort = nextPort;
    } else if (wanted === 'pl' && (!Number.isFinite(prevPort) || prevPort === DEFAULT_DM_CDP_PORT)) {
      raw.cdpPort = DEFAULT_PL_CDP_PORT;
      portSwitched = { from: Number.isFinite(prevPort) ? prevPort : null, to: DEFAULT_PL_CDP_PORT };
    } else if (wanted === 'gm' && (!Number.isFinite(prevPort) || prevPort === DEFAULT_PL_CDP_PORT)) {
      raw.cdpPort = DEFAULT_DM_CDP_PORT;
      portSwitched = { from: Number.isFinite(prevPort) ? prevPort : null, to: DEFAULT_DM_CDP_PORT };
    }
    const effectivePort = resolveCdpPort(raw as RawFvttConfig, wanted);
    fs.writeFileSync(configPath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');

    if (values.json) {
      console.log(
        JSON.stringify({
          mode: wanted,
          role: wanted === 'pl' ? 'pl' : 'dm',
          cdpPort: effectivePort,
          portSwitched,
          configPath,
          envWarning: envOverride && envOverride !== wanted ? `FVTT_MODE=${envOverride} 环境变量当前覆盖配置文件` : null
        })
      );
      return 0;
    }

    console.log(`FVTT IDENTITY ${formatModeLabel(wanted)} mode=${wanted} cdpPort=${effectivePort} config=${configPath}`);
    if (portSwitched) {
      console.log(`已同步切换默认调试端口: ${portSwitched.from ?? '(未设)'} -> ${portSwitched.to}（避免与另一身份 Chrome 端口冲突）`);
    }
    if (envOverride && envOverride !== wanted) {
      console.log(`WARN 当前进程设置了环境变量 FVTT_MODE=${envOverride}，它会临时覆盖配置文件中的 mode=${wanted}。`);
    }
    printNextSteps(wanted);
    return 0;
  } catch (err) {
    if (isCliError(err)) {
      console.error(err.message);
      return err.exitCode;
    }
    console.error(extractErrorMessage(err));
    return 1;
  }
}
