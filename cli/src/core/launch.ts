import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { findConfigPath, type FvttMode, type RawFvttConfig } from './config.ts';
import { CliError, extractErrorMessage, isCliError } from './errors.ts';

export interface LaunchOptions {
  configPath?: string;
  chromePath?: string;
  userDataDir?: string;
  targetUrl?: string;
  cdpPort?: number;
  mode?: FvttMode;
  dryRun?: boolean;
  json?: boolean;
}

export interface LaunchPlan {
  chrome: string;
  userDataDir: string;
  cdpPort: number;
  targetUrl: string;
  mode: FvttMode;
  args: string[];
}

export function findChromeExecutable(explicitPath?: string): string | null {
  if (explicitPath && explicitPath.trim()) {
    const p = path.resolve(explicitPath.trim());
    if (fs.existsSync(p)) return p;
    throw new CliError('CHROME_NOT_FOUND', `Chrome 不存在: ${explicitPath}`);
  }
  const envChrome = process.env.FVTT_CHROME?.trim();
  if (envChrome && fs.existsSync(envChrome)) {
    return path.resolve(envChrome);
  }

  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles;
    const pf86 = process.env['ProgramFiles(x86)'];
    const local = process.env.LOCALAPPDATA;
    if (pf) candidates.push(path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (pf86) candidates.push(path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    if (local) candidates.push(path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
  } else {
    candidates.push('/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }

  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }

  const lookupCmd = process.platform === 'win32' ? 'where' : 'which';
  const lookupTarget = process.platform === 'win32' ? 'chrome.exe' : 'google-chrome';
  const res = spawnSync(lookupCmd, [lookupTarget], { encoding: 'utf8', windowsHide: true });
  if (res.status === 0 && res.stdout) {
    const first = res.stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && fs.existsSync(first)) return first;
  }
  return null;
}

export async function testTcpPort(port: number, host = '127.0.0.1', timeoutMs = 500): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try { socket.destroy(); } catch { /* ignore */ }
      resolve(ok);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

function readRawConfigIfExists(explicitPath?: string): { path: string | null; raw: RawFvttConfig | null } {
  const cfgPath = findConfigPath(explicitPath);
  if (!cfgPath) return { path: null, raw: null };
  try {
    const text = fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('顶层必须是 JSON 对象');
    }
    return { path: cfgPath, raw: parsed as RawFvttConfig };
  } catch (err) {
    throw new CliError(
      'CONFIG_INVALID',
      `配置文件不是合法 JSON: ${cfgPath} (${err instanceof Error ? err.message : String(err)})`
    );
  }
}

export function buildLaunchPlan(opts: LaunchOptions): LaunchPlan {
  const { raw } = readRawConfigIfExists(opts.configPath);
  const modeRaw = (opts.mode ?? process.env.FVTT_MODE ?? raw?.mode ?? 'gm').trim().toLowerCase();
  const mode: FvttMode = modeRaw === 'pl' ? 'pl' : 'gm';

  const targetUrl = String(opts.targetUrl ?? process.env.FVTT_TARGET_URL ?? raw?.targetUrl ?? '').trim();
  if (!targetUrl) {
    throw new CliError(
      'LAUNCH_MISSING_URL',
      '没有游戏网址：请在 .fvtt-assistant.json 写 targetUrl，或传 --target-url "https://host/game"。',
      2
    );
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('scheme must be http or https');
    }
  } catch {
    throw new CliError('LAUNCH_INVALID_URL', `targetUrl 不是合法的 http(s) 绝对地址: ${targetUrl}`, 2);
  }

  const portVal =
    opts.cdpPort && opts.cdpPort > 0
      ? opts.cdpPort
      : Number.parseInt(String(process.env.FVTT_CDP_PORT ?? raw?.cdpPort ?? 9333), 10);
  if (!Number.isFinite(portVal) || portVal < 1 || portVal > 65535) {
    throw new CliError('LAUNCH_INVALID_PORT', `cdpPort 不合法: ${String(portVal)}`, 2);
  }

  const chrome = findChromeExecutable(opts.chromePath);
  if (!chrome) {
    throw new CliError(
      'CHROME_NOT_FOUND',
      '找不到 Chrome。请用 --chrome 指定 chrome.exe 的完整路径，或设置环境变量 FVTT_CHROME。'
    );
  }

  const profName = mode === 'pl' ? 'chrome-profile-pl' : 'chrome-profile';
  const userDataDir = path.resolve(
    opts.userDataDir?.trim() || path.join(os.homedir(), '.fvtt-assistant', profName)
  );

  const args = [
    `--remote-debugging-port=${portVal}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--new-window',
    parsedUrl.toString()
  ];

  return {
    chrome,
    userDataDir,
    cdpPort: portVal,
    targetUrl: parsedUrl.toString(),
    mode,
    args
  };
}

export async function executeLaunch(
  opts: LaunchOptions
): Promise<{ status: 'dry-run' | 'reused' | 'launched'; plan: LaunchPlan }> {
  const plan = buildLaunchPlan(opts);
  if (opts.dryRun) {
    return { status: 'dry-run', plan };
  }
  const listening = await testTcpPort(plan.cdpPort, '127.0.0.1', 500);
  if (listening) {
    return { status: 'reused', plan };
  }
  fs.mkdirSync(plan.userDataDir, { recursive: true });
  const child = spawn(plan.chrome, plan.args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false
  });
  child.unref();
  return { status: 'launched', plan };
}

function printHelp(): void {
  console.log(
    [
      'FVTT Assistant · 启动专用调试 Chrome（独立 profile + 127.0.0.1 CDP，绝不触碰日常浏览器）',
      '用法: fvtt launch [options]',
      '',
      '选项:',
      '  --config <path>          指定 .fvtt-assistant.json 路径',
      '  --chrome <path>          指定 Chrome 可执行文件路径（或设环境变量 FVTT_CHROME）',
      '  --user-data-dir <dir>    指定独立 profile 目录（默认 ~/.fvtt-assistant/chrome-profile[-pl]）',
      '  --target-url <url>       覆盖目标游戏网址',
      '  --port <n>               覆盖 CDP 端口（默认读取配置或 9333）',
      '  --mode <gm|pl>           指定模式（默认读取配置）',
      '  --dry-run                只打印启动计划，不启动进程',
      '  --json                   以 JSON 输出结果'
    ].join('\n')
  );
}

export async function runLaunchCommand(argv: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        config: { type: 'string' },
        chrome: { type: 'string' },
        'user-data-dir': { type: 'string' },
        'target-url': { type: 'string' },
        port: { type: 'string' },
        mode: { type: 'string' },
        'dry-run': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false }
      },
      strict: true,
      allowPositionals: false
    });

    if (values.help) {
      printHelp();
      return 0;
    }

    let mode: FvttMode | undefined;
    if (values.mode) {
      const m = values.mode.trim().toLowerCase();
      if (m === 'gm' || m === 'dm') mode = 'gm';
      else if (m === 'pl' || m === 'player') mode = 'pl';
      else throw new CliError('LAUNCH_INVALID_MODE', `mode 只能是 gm/dm 或 pl: ${values.mode}`, 2);
    }

    const cdpPort = values.port ? Number.parseInt(values.port, 10) : undefined;
    const { status, plan } = await executeLaunch({
      configPath: values.config,
      chromePath: values.chrome,
      userDataDir: values['user-data-dir'],
      targetUrl: values['target-url'],
      cdpPort,
      mode,
      dryRun: values['dry-run'],
      json: values.json
    });

    if (values.json) {
      console.log(JSON.stringify({ ok: true, status, ...plan }));
      return 0;
    }

    if (status === 'dry-run') {
      console.log('PLAN（--dry-run：未启动任何进程）');
      console.log(`  chrome      = ${plan.chrome}`);
      console.log(`  user-data   = ${plan.userDataDir}`);
      console.log(`  cdp port    = ${plan.cdpPort} (只监听 127.0.0.1)`);
      console.log(`  open url    = ${plan.targetUrl}`);
      console.log(`  mode        = ${plan.mode}`);
      console.log(`  args        = ${plan.args.join(' ')}`);
      return 0;
    }

    if (status === 'reused') {
      console.log(
        `[复用] 127.0.0.1:${plan.cdpPort} 已有进程在监听，不重复拉起 Chrome。若它不是本套组的专用调试 Chrome，请更换 cdpPort 或先关闭那个进程。`
      );
      if (plan.mode === 'pl') {
        console.log('      确认该窗口已用玩家账号登录后，运行 fvtt check 或 fvtt-pl status。');
      } else {
        console.log('      确认该窗口已用 GM 账号登录后，运行 fvtt check 体检。');
      }
      return 0;
    }

    console.log(`[已启动] 专用调试 Chrome（mode=${plan.mode}，profile 目录: ${plan.userDataDir}）`);
    console.log(`          调试端口 127.0.0.1:${plan.cdpPort}，已打开 ${plan.targetUrl}`);
    if (plan.mode === 'pl') {
      console.log(
        '          请在这个新窗口里用你的玩家账号登录并直接在此游玩（密码不要发给 Agent，也不要在日常浏览器重复登录同一账号）。进入游戏画面后运行 fvtt check 或 fvtt-pl status。'
      );
    } else {
      console.log(
        '          请在这个新窗口里用 GM 账号自行登录（密码不要发给 Agent）。进入游戏画面后运行 fvtt check 体检。'
      );
    }
    console.log('          提示：不要关闭或改动你的日常浏览器。');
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
