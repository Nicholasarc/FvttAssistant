import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { CdpSession, type CdpTargetInfo } from './cdp.ts';
import { findConfigPath, type FvttConfig, type FvttMode, type RawFvttConfig } from './config.ts';
import { CliError, extractErrorMessage, isCliError } from './errors.ts';

export type CheckStatus = 'PASS' | 'WARN' | 'FAIL' | 'SKIP' | 'INFO';

export interface CheckItem {
  area: string;
  status: CheckStatus;
  detail: string;
}

export interface CheckReport {
  ok: boolean;
  configPath: string | null;
  config: {
    targetUrl: string;
    cdpHost: string;
    cdpPort: number;
    profile: string;
    mode: FvttMode;
  };
  results: CheckItem[];
}

export interface CheckOptions {
  configPath?: string;
  localOnly?: boolean;
  timeoutMs?: number;
}

function shortText(s: string, max = 280): string {
  const one = String(s || '').replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

function isSameOriginOrHost(urlA: string, urlB: string): boolean {
  try {
    const a = new URL(urlA);
    const b = new URL(urlB);
    const portA = a.port || (a.protocol === 'https:' ? '443' : '80');
    const portB = b.port || (b.protocol === 'https:' ? '443' : '80');
    if (portA !== portB) return false;
    if (a.hostname.toLowerCase() === b.hostname.toLowerCase()) return true;
    const local = new Set(['localhost', '127.0.0.1', '[::1]']);
    return local.has(a.hostname.toLowerCase()) && local.has(b.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isLoginPage(tab: CdpTargetInfo): boolean {
  const url = String(tab.url || '').toLowerCase();
  return /\/(join|auth|setup)(\/|$|\?)/.test(url);
}

function isGamePage(tab: CdpTargetInfo): boolean {
  const url = String(tab.url || '').toLowerCase();
  return /\/game(\/|$|\?)/.test(url);
}

function probeCommandVersion(cmd: string, args: string[]): { ok: boolean; output: string } {
  try {
    const res =
      process.platform === 'win32'
        ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `${cmd} ${args.join(' ')}`], {
            encoding: 'utf8',
            timeout: 8000,
            windowsHide: true
          })
        : spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000, windowsHide: true });
    const out = `${res.stdout || ''}${res.stderr || ''}`.trim();
    return { ok: res.status === 0, output: out };
  } catch (err) {
    return { ok: false, output: err instanceof Error ? err.message : String(err) };
  }
}

interface NativeWorldProbe {
  ready: boolean;
  foundryVersion: string | null;
  system: { id: string | null; version: string | null };
  world: { id: string | null; title: string | null };
  user: { id: string; name: string; isGM: boolean } | null;
  activeModules: Array<{ id: string; version: string | null }>;
  ownedActors?: Array<{ id: string; name: string; type: string }>;
}

const NATIVE_PROBE_SCRIPT = `
const u = game?.user ?? null;
const sys = game?.system ?? null;
const w = game?.world ?? null;
const allMods = game?.modules?.contents ?? Array.from(game?.modules ?? []);
const activeModules = allMods
  .filter((m) => m && m.active)
  .map((m) => ({ id: String(m.id), version: m.version ?? null }));
const out = {
  ready: game?.ready === true,
  foundryVersion: game?.version ?? null,
  system: { id: sys?.id ?? null, version: sys?.version ?? null },
  world: { id: w?.id ?? null, title: w?.title ?? null },
  user: u ? { id: String(u.id), name: String(u.name ?? ''), isGM: u.isGM === true } : null,
  activeModules
};
if (arg && arg.includeOwned) {
  const actors = game?.actors?.contents ?? Array.from(game?.actors ?? []);
  out.ownedActors = actors
    .filter((a) => a && a.isOwner === true)
    .map((a) => ({ id: String(a.id), name: String(a.name ?? ''), type: String(a.type ?? '') }));
}
return out;
`;

export async function runCheck(opts: CheckOptions = {}): Promise<CheckReport> {
  const results: CheckItem[] = [];
  const add = (area: string, status: CheckStatus, detail: string) => {
    results.push({ area, status, detail });
  };

  // 1) Node
  const nodeVer = process.version;
  const majorMatch = /^v(\d+)\./.exec(nodeVer);
  const major = majorMatch ? Number.parseInt(majorMatch[1], 10) : 0;
  if (major >= 24) {
    add('Node', 'PASS', `Node.js ${nodeVer}`);
  } else {
    add('Node', 'WARN', `Node.js ${nodeVer}（推荐 Node.js 24.x 原生 TypeScript 运行环境）`);
  }

  // 2) External combat engine CLI (arcanedesk-cli) — currently needed for combat execution; native CDP handles everything else
  const cliExe = (process.env.FVTT_CLI_EXE || 'arcanedesk-cli').trim();
  const cliProbe = probeCommandVersion(cliExe, ['--version']);
  if (cliProbe.ok && /\d+\.\d+/.test(cliProbe.output)) {
    add('战斗引擎', 'PASS', `外部依赖 ${cliExe} ${shortText(cliProbe.output, 80)}（战斗执行委托可用）`);
  } else {
    add(
      '战斗引擎',
      'WARN',
      `未检测到外部 ${cliExe}：连接体检/场景/Token/角色/Effect/汉化均已原生 CDP 直连可用；仅战斗代操与 PL 一键执行当前仍依赖它（安装: npm install -g @arcanedesk-cli/cli@latest）。`
    );
  }

  // 3) Optional: 5E rules service / local data.js
  const rulesUrl = (process.env.FVTT_RULES_URL || 'http://127.0.0.1:13000').replace(/\/+$/, '');
  const localDataJs = process.env.DATA_JS || process.env.FIVE_E_DATA || '';
  try {
    const resp = await fetch(`${rulesUrl}/api/search?keyword=test&pageSize=1`, {
      signal: AbortSignal.timeout(3000)
    });
    if (resp.ok) {
      const json = (await resp.json()) as { total?: unknown };
      if (json && json.total !== undefined) {
        add('不全书', 'PASS', `可选：搜索服务可用 ${rulesUrl}（total=${String(json.total)}）`);
      } else {
        add('不全书', 'INFO', `可选：${rulesUrl} 有响应但格式非预期`);
      }
    } else {
      add('不全书', 'INFO', `可选：${rulesUrl} 返回 HTTP ${resp.status}${localDataJs ? `；本地语料=${localDataJs}` : ''}`);
    }
  } catch {
    if (localDataJs && fs.existsSync(localDataJs)) {
      add('不全书', 'PASS', `可选：本地离线语料可用 (${localDataJs})`);
    } else {
      add('不全书', 'INFO', `可选：未检测到搜索服务 ${rulesUrl} 或 DATA_JS（仅规则速查/汉化查名需要）；不影响接入。`);
    }
  }

  // 4) Optional: Python Pillow
  const pilProbe = probeCommandVersion('python', ['-c', '"import PIL; print(PIL.__version__)"']);
  if (pilProbe.ok && /^\d+/.test(pilProbe.output)) {
    add('Pillow', 'PASS', `可选：Python Pillow ${shortText(pilProbe.output, 40)}（token 裁切与网格预览可用）`);
  } else {
    add('Pillow', 'INFO', '可选：未检测到 Python Pillow（做 token 裁切/网格预览时需要：pip install pillow）；不影响接入。');
  }

  // 5) Config
  let cfgPath: string | null = null;
  try {
    cfgPath = findConfigPath(opts.configPath);
  } catch (err) {
    add('配置', 'FAIL', err instanceof Error ? err.message : String(err));
  }

  let raw: RawFvttConfig | null = null;
  let targetUrl = '';
  let cdpHost = '127.0.0.1';
  let cdpPort = 9333;
  let profile = 'foundry';
  let mode: FvttMode = 'gm';
  let origin = '';
  let targetId: string | null = null;

  if (!cfgPath && !opts.configPath) {
    // Allow env-only config if FVTT_TARGET_URL is set
    if (process.env.FVTT_TARGET_URL) {
      raw = {};
    } else {
      add('配置', 'FAIL', '未找到 .fvtt-assistant.json。请运行 fvtt onboard（或 onboard.ps1），或把 config.example.json 复制到工作区并填写 targetUrl。');
    }
  } else if (cfgPath) {
    try {
      const text = fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('顶层必须是 JSON 对象');
      }
      raw = parsed as RawFvttConfig;
    } catch (err) {
      add('配置', 'FAIL', `配置文件不是合法 JSON: ${cfgPath} (${shortText(err instanceof Error ? err.message : String(err), 160)})`);
    }
  }

  let configValid = false;
  if (raw) {
    targetUrl = String(process.env.FVTT_TARGET_URL ?? raw.targetUrl ?? '').trim();
    cdpHost = String(process.env.FVTT_CDP_HOST ?? raw.cdpHost ?? '127.0.0.1').trim() || '127.0.0.1';
    const portRaw = process.env.FVTT_CDP_PORT ?? raw.cdpPort ?? 9333;
    cdpPort = Number.parseInt(String(portRaw), 10);
    profile = String(process.env.FVTT_PROFILE ?? raw.profile ?? 'foundry').trim() || 'foundry';
    const modeRaw = String(process.env.FVTT_MODE ?? raw.mode ?? 'gm').trim().toLowerCase();
    targetId = String(process.env.FVTT_TARGET_ID ?? raw.targetId ?? '').trim() || null;

    if (modeRaw !== 'gm' && modeRaw !== 'pl') {
      add('配置', 'FAIL', `mode 只能是 gm 或 pl: ${modeRaw}`);
    } else {
      mode = modeRaw;
    }

    let urlValid = false;
    if (targetUrl) {
      try {
        const u = new URL(targetUrl);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          urlValid = true;
          origin = String(raw.origin || u.origin).trim();
        }
      } catch { /* invalid */ }
    }

    if (!targetUrl) {
      add('配置', 'FAIL', `配置里缺少 targetUrl: ${cfgPath ?? '(env)'}`);
    } else if (!urlValid) {
      add('配置', 'FAIL', `targetUrl 不是合法的 http(s) 绝对地址: ${targetUrl}`);
    } else if (!Number.isFinite(cdpPort) || cdpPort < 1 || cdpPort > 65535) {
      add('配置', 'FAIL', `cdpPort 不合法: ${String(portRaw)}`);
    } else if (modeRaw === 'gm' || modeRaw === 'pl') {
      configValid = true;
      add('配置', 'PASS', `targetUrl=${targetUrl}  cdp=${cdpHost}:${cdpPort}  profile=${profile}  mode=${mode}  (${cfgPath ?? 'env'})`);
      if (!/\/game(\/|$|\?)/.test(targetUrl)) {
        add('配置', 'WARN', 'targetUrl 不带 /game：请确认它是进入游戏页的地址（通常以 /game 结尾）');
      }
    }
  }

  // 6) Native CDP & Foundry probe
  const timeoutMs = opts.timeoutMs ?? 15000;
  if (opts.localOnly) {
    add('连接', 'SKIP', '--local-only：跳过 CDP/Foundry 探测');
  } else if (!configValid) {
    add('连接', 'SKIP', '缺少有效配置，跳过 CDP/Foundry 探测');
  } else {
    let tabs: CdpTargetInfo[] | null = null;
    try {
      const resp = await fetch(`http://${cdpHost}:${cdpPort}/json`, {
        signal: AbortSignal.timeout(Math.min(timeoutMs, 8000))
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (!Array.isArray(json)) throw new Error('/json 返回不是数组');
      tabs = json as CdpTargetInfo[];
    } catch (err) {
      const hint =
        mode === 'pl'
          ? `可运行 fvtt launch 启动 PL 专用调试 Chrome（端口 ${cdpPort}，独立 profile，不影响日常浏览器）。`
          : `检查调试 Chrome 是否用 --remote-debugging-port=${cdpPort} 启动。可运行 fvtt launch。`;
      add('CDP', 'FAIL', `无法连接 ${cdpHost}:${cdpPort} (${shortText(err instanceof Error ? err.message : String(err), 160)})。${hint}`);
    }

    if (tabs) {
      const pageTabs = tabs.filter((t) => t.type === 'page');
      const matched = pageTabs.filter((t) => t.url && isSameOriginOrHost(t.url, targetUrl));
      const gameTabs = matched.filter((t) => isGamePage(t) || (!isLoginPage(t) && matched.length > 0));
      const loginTabs = matched.filter((t) => isLoginPage(t));

      let hasGameTab = false;
      if (gameTabs.length > 0) {
        hasGameTab = true;
        add(
          'CDP',
          'PASS',
          `原生 CDP 可达，匹配 Foundry 标签页 ${gameTabs.length} 个: ${shortText(gameTabs.map((t) => t.title || t.url || t.id).join(' / '), 120)}`
        );
      } else if (loginTabs.length > 0) {
        const who =
          mode === 'pl'
            ? '请在弹出的专用调试 Chrome 窗口里用你的玩家账号登录'
            : '请在这个调试窗口里用 GM 账号自行登录';
        add('CDP', 'FAIL', `页面停在登录页：${who}，然后重跑 fvtt check`);
      } else {
        const urls = pageTabs.slice(0, 4).map((t) => t.url || '(empty)').join(' | ');
        add(
          'CDP',
          'FAIL',
          `调试 Chrome 可达，但没有匹配 targetUrl 的 Foundry 标签页（page 标签 ${pageTabs.length} 个）。请在调试窗口打开 ${targetUrl}；当前标签: ${shortText(urls, 200)}`
        );
      }

      if (hasGameTab) {
        const fakeCfg: FvttConfig = {
          configPath: cfgPath,
          workspace: process.cwd(),
          mode,
          targetUrl,
          origin,
          cdpHost,
          cdpPort,
          targetId,
          profile,
          stateDir: '',
          plStateDir: '',
          ledgerDir: '',
          cliExe
        };
        const session = new CdpSession(fakeCfg);
        try {
          const probe = await session.evaluateAuditedAsync<NativeWorldProbe>(
            NATIVE_PROBE_SCRIPT,
            { includeOwned: mode === 'pl' },
            timeoutMs
          );
          add(
            'Foundry',
            probe.ready ? 'PASS' : 'FAIL',
            `ready=${String(probe.ready)}  Foundry=${probe.foundryVersion ?? '?'}  系统=${probe.system?.id ?? '?'} ${probe.system?.version ?? ''}  世界=${probe.world?.title ?? '?'}`
          );

          if (probe.user) {
            if (mode === 'pl') {
              if (probe.user.isGM) {
                add('账号', 'FAIL', `当前用户 ${probe.user.name} 是 GM：PL 模式严禁使用 GM 账号！请切换玩家（非 GM）账号，或运行 fvtt mode dm。`);
              } else {
                add('账号', 'PASS', `当前用户 ${probe.user.name} 是玩家（非 GM）`);
              }
            } else if (probe.user.isGM) {
              add('账号', 'PASS', `当前用户 ${probe.user.name} 是 GM`);
            } else {
              add('账号', 'FAIL', `当前用户 ${probe.user.name} 不是 GM：写操作会被拒绝。请换 GM 账号登录，或运行 fvtt mode pl。`);
            }
          } else {
            add('账号', 'FAIL', '未读取到 game.user（页面可能尚未登录或未就绪）');
          }

          if (probe.system?.id === 'dnd5e') {
            add('系统', 'PASS', `系统是 dnd5e ${probe.system.version ?? ''}`.trim());
          } else {
            add('系统', 'FAIL', `当前系统是 ${probe.system?.id ?? '(未知)'}：本套件只支持 dnd5e`);
          }

          const activeMap = new Map((probe.activeModules ?? []).map((m) => [m.id, m.version]));
          if (activeMap.has('midi-qol')) {
            const mv = activeMap.get('midi-qol') ? ` ${activeMap.get('midi-qol')}` : '';
            add('midi-qol', 'PASS', `检测到 MidiQOL${mv}（战斗自动化可用）`);
          } else {
            const msg =
              mode === 'pl'
                ? '未检测到 midi-qol：PL 一键执行不可用（监听/推荐/改卡仍可用）。'
                : '未检测到 midi-qol：战斗代操/副 DM 不可用；备团/建卡/导入/汉化仍可用。';
            add('midi-qol', 'WARN', msg);
          }

          if (mode === 'pl') {
            const owned = probe.ownedActors ?? [];
            if (owned.length > 0) {
              const sample = owned
                .slice(0, 8)
                .map((a) => `${a.name}(${a.type})`)
                .join('、');
              add('PL 角色', 'PASS', `当前账号拥有 ${owned.length} 个 Actor: ${shortText(sample, 160)}`);
            } else {
              add('PL 角色', 'WARN', '当前账号没有拥有任何 Actor：请让 GM 在权限里将角色卡设为 Owner。');
            }
          } else {
            const watchMods: Array<[string, string]> = [
              ['midi-qol', '战斗代操/副DM'],
              ['dae', 'DAE effect'],
              ['times-up', '到期自动化'],
              ['ActiveAuras', '光环'],
              ['auraeffects', '光环(备选)'],
              ['plutonium', 'Plutonium 导入/布怪'],
              ['babele', 'Babele 中文化']
            ];
            const have: string[] = [];
            const miss: string[] = [];
            for (const [id, label] of watchMods) {
              if (activeMap.has(id)) {
                const ver = activeMap.get(id);
                have.push(ver ? `${id} ${ver}` : id);
              } else {
                miss.push(`${id}(${label})`);
              }
            }
            add(
              '模块清单',
              'INFO',
              `active ${activeMap.size} 个；已启用: ${have.length ? have.join(', ') : '（无关注模块）'}`
            );
            add('可选模块', 'INFO', `未启用: ${miss.length ? miss.join(', ') : '无（关注模块全在）'}`);
          }
        } catch (err) {
          add('Foundry', 'FAIL', `原生 CDP 探测失败: ${shortText(extractErrorMessage(err), 200)}`);
        } finally {
          await session.close();
        }
      }
    }
  }

  const failCount = results.filter((r) => r.status === 'FAIL').length;
  const warnCount = results.filter((r) => r.status === 'WARN').length;
  const ok = failCount === 0;
  if (ok) {
    if (opts.localOnly) {
      add('结论', 'PASS', `本机环境检查通过（--local-only：未连接 Foundry）。WARN ${warnCount} 项。`);
    } else {
      add('结论', 'PASS', `接入体检通过（WARN ${warnCount} 项，按需处理）。`);
    }
  } else {
    add('结论', 'FAIL', `${failCount} 项 FAIL，先按上面的提示处理再重跑 fvtt check。`);
  }

  return {
    ok,
    configPath: cfgPath,
    config: { targetUrl, cdpHost, cdpPort, profile, mode },
    results
  };
}

function printHelp(): void {
  console.log(
    [
      'FVTT Assistant · 原生 CDP 只读接入体检（不写世界、不改配置）',
      '用法: fvtt check [options]',
      '',
      '选项:',
      '  --config <path>      指定 .fvtt-assistant.json 路径（默认向上查找）',
      '  --local-only         只查本机环境与配置，不连 CDP',
      '  --timeout <ms>       CDP 探测超时毫秒（默认 15000）',
      '  --json               输出机器可读 JSON'
    ].join('\n')
  );
}

export async function runCheckCommand(argv: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        config: { type: 'string' },
        'local-only': { type: 'boolean', default: false },
        timeout: { type: 'string', default: '15000' },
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

    const timeoutMs = Number.parseInt(values.timeout, 10);
    const report = await runCheck({
      configPath: values.config,
      localOnly: values['local-only'],
      timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 15000
    });

    if (values.json) {
      console.log(JSON.stringify(report, null, 2));
      return report.ok ? 0 : 1;
    }

    const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
    console.log('');
    console.log(`== FVTT 接入体检  ${now} ==`);
    for (const r of report.results) {
      const tag =
        r.status === 'PASS'
          ? '[ OK ]'
          : r.status === 'WARN'
            ? '[WARN]'
            : r.status === 'FAIL'
              ? '[FAIL]'
              : r.status === 'SKIP'
                ? '[SKIP]'
                : '[INFO]';
      console.log(`${tag} ${r.area}: ${r.detail}`);
    }
    console.log('');
    console.log(report.ok ? '体检通过。' : '体检未通过：看上面的 FAIL 项。');
    return report.ok ? 0 : 1;
  } catch (err) {
    if (isCliError(err)) {
      console.error(err.message);
      return err.exitCode;
    }
    console.error(extractErrorMessage(err));
    return 1;
  }
}
