import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { runCheck } from './check.ts';
import { DEFAULT_DM_CDP_PORT, DEFAULT_PL_CDP_PORT, parseFvttMode, type FvttMode } from './config.ts';
import { CliError, extractErrorMessage, isCliError } from './errors.ts';
import { executeLaunch, findChromeExecutable } from './launch.ts';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLI_ROOT = path.resolve(THIS_DIR, '..', '..');
const REPO_ROOT = path.resolve(CLI_ROOT, '..');

function resolveBundleSkillsDir(): string {
  const defaultPath = path.join(REPO_ROOT, 'skills');
  if (fs.existsSync(defaultPath)) return defaultPath;
  const metaPath = path.join(CLI_ROOT, '.install-meta.json');
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8').replace(/^\uFEFF/, '')) as { skillsDir?: unknown };
      if (typeof meta?.skillsDir === 'string' && meta.skillsDir.trim() && fs.existsSync(meta.skillsDir.trim())) {
        return path.resolve(meta.skillsDir.trim());
      }
    } catch {
      // Ignore invalid install metadata
    }
  }
  return defaultPath;
}

function isValidHttpUrl(raw: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function hashDir(dir: string): string {
  const entries: string[] = [];
  const walk = (cur: string) => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        const rel = path.relative(dir, full).replace(/\\/g, '/');
        const h = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
        entries.push(`${rel}|${h}`);
      }
    }
  };
  walk(dir);
  entries.sort();
  return entries.join('\n');
}

function copyDirRecursive(src: string, dst: string): void {
  fs.mkdirSync(dst, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name);
    const d = path.join(dst, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else if (ent.isFile()) fs.copyFileSync(s, d);
  }
}

function resolveAgentSkillsDir(workspace: string, agentRaw: string): string {
  const a = agentRaw.trim().toLowerCase();
  if (a === 'claude' || a === 'claude-code') return path.join(workspace, '.claude', 'skills');
  if (a === 'cursor') return path.join(workspace, '.cursor', 'skills');
  if (a === 'agents' || a === 'codex' || a === 'antigravity' || a === 'opencode') {
    return path.join(workspace, '.agents', 'skills');
  }
  if (a === '' || a === 'auto') {
    if (fs.existsSync(path.join(workspace, '.agents'))) return path.join(workspace, '.agents', 'skills');
    if (fs.existsSync(path.join(workspace, '.claude'))) return path.join(workspace, '.claude', 'skills');
    if (fs.existsSync(path.join(workspace, '.cursor'))) return path.join(workspace, '.cursor', 'skills');
    return path.join(workspace, '.agents', 'skills');
  }
  throw new CliError(
    'ONBOARD_INVALID_AGENT',
    `未知 --agent 值: ${agentRaw}（支持: auto | agents | claude | codex | cursor | antigravity）`,
    2
  );
}

function printHelp(): void {
  console.log(
    [
      'FVTT Assistant · 新用户一键引导',
      '  身份选择 → 环境检查 → 安装技能 → 写 .fvtt-assistant.json → 起专用调试 Chrome → 登录 → 只读体检',
      '',
      '用法: fvtt onboard [options]',
      '',
      '选项:',
      '  --mode <gm|dm|pl>        身份（默认交互询问；非交互默认沿用配置或 gm）',
      '  --target-url <url>       FVTT 游戏页网址（如 https://host:port/game）',
      '  --port <n>               CDP 调试端口（默认 DM=9333，PL=9334）',
      '  --workspace <dir>        工作区目录（默认当前目录）',
      '  --agent <name>           Agent 技能目录预设（auto|agents|claude|codex|cursor|antigravity）',
      '  --skills-dir <dir>       显式指定技能安装目录（优先级高于 --agent）',
      '  --chrome <path>          指定 Chrome 可执行路径',
      '  --no-launch              不启动调试 Chrome',
      '  --no-wait                不等待登录和体检，写完配置后直接退出',
      '  --skip-install           跳过复制技能目录',
      '  --force                  覆盖已有配置文件中的旧值'
    ].join('\n')
  );
}

export async function runOnboardCommand(argv: string[]): Promise<number> {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        mode: { type: 'string', default: '' },
        'target-url': { type: 'string', default: '' },
        port: { type: 'string', default: '' },
        workspace: { type: 'string', default: '' },
        agent: { type: 'string', default: 'auto' },
        'skills-dir': { type: 'string', default: '' },
        chrome: { type: 'string', default: '' },
        'no-launch': { type: 'boolean', default: false },
        'no-wait': { type: 'boolean', default: false },
        'skip-install': { type: 'boolean', default: false },
        force: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false }
      },
      strict: true,
      allowPositionals: false
    });

    if (values.help) {
      printHelp();
      return 0;
    }

    const isInteractive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const workspace = path.resolve(values.workspace || process.cwd());
    fs.mkdirSync(workspace, { recursive: true });
    const skillsDest = values['skills-dir']
      ? path.resolve(values['skills-dir'])
      : resolveAgentSkillsDir(workspace, values.agent);
    const cfgPath = path.join(workspace, '.fvtt-assistant.json');

    console.log('');
    console.log('== FVTT Assistant · 新用户引导 ==');
    console.log(`工作区:   ${workspace}`);
    console.log(`技能目录: ${skillsDest}`);
    console.log(`配置文件: ${cfgPath}`);
    console.log('');

    let existing: Record<string, unknown> | null = null;
    if (fs.existsSync(cfgPath) && !values.force) {
      try {
        existing = JSON.parse(fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '')) as Record<string, unknown>;
      } catch {
        throw new CliError('CONFIG_INVALID', `现有配置不是合法 JSON: ${cfgPath}（请修复或加 --force 重写）`);
      }
    }

    const rl = isInteractive ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
    try {
      // 0) 身份选择
      let mode: FvttMode;
      const modeIn = values.mode.trim().toLowerCase();
      if (modeIn) {
        if (modeIn === 'dm' || modeIn === 'gm') mode = 'gm';
        else if (modeIn === 'pl' || modeIn === 'player') mode = 'pl';
        else throw new CliError('ONBOARD_INVALID_MODE', `mode 只能是 dm/gm 或 pl: ${values.mode}`, 2);
      } else if (rl) {
        const ans = (await rl.question('您的身份？ DM（直接回车，默认） / PL 玩家（输入 PL）: ')).trim().toLowerCase();
        if (ans === '' || ans === 'd' || ans === 'dm' || ans === 'gm' || ans === '1') mode = 'gm';
        else if (ans === 'p' || ans === 'pl' || ans === 'player' || ans === '2' || ans === '玩家') mode = 'pl';
        else throw new CliError('ONBOARD_INVALID_MODE', `未知身份选择: "${ans}"（请输入 dm 或 pl）`, 2);
      } else {
        mode = parseFvttMode(existing?.mode, 'gm');
      }
      console.log(`本次身份: ${mode === 'pl' ? 'PL（玩家）' : 'DM（默认）'}`);

      // 1) 本机环境概览
      console.log('[1/5] 检查本机环境（只读）');
      console.log(`  [ OK ] Node.js ${process.version}`);
      let chromePath: string | null = null;
      if (!values['no-launch']) {
        try {
          chromePath = findChromeExecutable(values.chrome || undefined);
          if (chromePath) console.log(`  [ OK ] Chrome: ${chromePath}`);
          else console.log('  [WARN] 未找到 Chrome：可用 --chrome 指定路径，或设环境变量 FVTT_CHROME');
        } catch (err) {
          console.log(`  [WARN] ${extractErrorMessage(err)}`);
        }
      }
      console.log('');

      // 2) 安装技能（若仓库或安装元数据中的 skills/ 存在）
      const bundleSkills = resolveBundleSkillsDir();
      if (values['skip-install']) {
        console.log('[2/5] 跳过技能安装（--skip-install）');
      } else if (!fs.existsSync(bundleSkills)) {
        console.log(`[2/5] 未检测到自带 skills 目录（${bundleSkills}），跳过技能安装`);
      } else {
        console.log('[2/5] 安装技能');
        fs.mkdirSync(skillsDest, { recursive: true });
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        const backupRoot = path.join(workspace, '.fvtt-assistant', 'backup', `skills-${stamp}`);
        let backedUp = false;

        for (const ent of fs.readdirSync(bundleSkills, { withFileTypes: true })) {
          if (!ent.isDirectory() || !ent.name.startsWith('fvtt-')) continue;
          const srcDir = path.join(bundleSkills, ent.name);
          const dstDir = path.join(skillsDest, ent.name);
          if (path.resolve(srcDir).toLowerCase() === path.resolve(dstDir).toLowerCase()) {
            console.log(`  [ = ] ${ent.name}（已在该位置，跳过）`);
            continue;
          }
          if (fs.existsSync(dstDir)) {
            if (hashDir(srcDir) === hashDir(dstDir)) {
              console.log(`  [ = ] ${ent.name}（内容一致，跳过）`);
              continue;
            }
            fs.mkdirSync(backupRoot, { recursive: true });
            fs.renameSync(dstDir, path.join(backupRoot, ent.name));
            backedUp = true;
            console.log(`  [ ~ ] ${ent.name}（旧目录已备份）`);
          }
          copyDirRecursive(srcDir, dstDir);
          console.log(`  [ + ] ${ent.name}`);
        }
        if (backedUp) console.log(`  备份目录: ${backupRoot}`);
      }
      console.log('');

      // 3) 写入配置
      console.log('[3/5] 写入连接配置（仅写 .fvtt-assistant.json，不含账号密码）');
      const out: Record<string, unknown> = existing ? { ...existing } : {};
      let urlIn = values['target-url'].trim();
      if (!urlIn && typeof out.targetUrl === 'string' && out.targetUrl && !values.force) {
        urlIn = out.targetUrl;
        console.log(`  沿用现有 targetUrl: ${urlIn}`);
      }
      while (!isValidHttpUrl(urlIn)) {
        if (urlIn) console.log(`  地址不合法（需要 http(s) 开头）: ${urlIn}`);
        if (!rl) {
          throw new CliError('ONBOARD_MISSING_URL', '缺少 --target-url：非交互模式请传 --target-url "https://<host>:<port>/game"', 2);
        }
        urlIn = (await rl.question('FVTT 游戏网址（进入游戏后地址栏的完整 URL，形如 https://host:port/game）: ')).trim();
      }
      out.targetUrl = urlIn;

      const defaultPort = mode === 'pl' ? DEFAULT_PL_CDP_PORT : DEFAULT_DM_CDP_PORT;
      const roleExistingPort = mode === 'pl' ? out.plCdpPort : out.dmCdpPort;
      const prevExistingPort = Number.parseInt(String(out.cdpPort ?? ''), 10);
      const reusableExistingPort =
        roleExistingPort ??
        (Number.isFinite(prevExistingPort) &&
        !((mode === 'pl' && prevExistingPort === DEFAULT_DM_CDP_PORT) || (mode === 'gm' && prevExistingPort === DEFAULT_PL_CDP_PORT))
          ? prevExistingPort
          : undefined);
      const portNum = values.port
        ? Number.parseInt(values.port, 10)
        : Number.parseInt(String(reusableExistingPort ?? defaultPort), 10);
      if (!Number.isFinite(portNum) || portNum < 1 || portNum > 65535) {
        throw new CliError('ONBOARD_INVALID_PORT', `cdpPort 不合法: ${String(values.port || out.cdpPort)}`, 2);
      }
      out.cdpPort = portNum;
      out.profile = String(process.env.FVTT_PROFILE ?? out.profile ?? 'foundry').trim() || 'foundry';
      if (!out.stateDir) out.stateDir = '.fvtt-assistant/state';
      if (!out.ledgerDir) out.ledgerDir = '.fvtt-assistant/battles';
      out.mode = mode;

      fs.writeFileSync(cfgPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
      console.log(`  [ OK ] 已写入: ${cfgPath}`);
      console.log(`         targetUrl=${out.targetUrl}  cdpPort=${out.cdpPort}  profile=${out.profile}  mode=${out.mode}`);
      console.log('');

      // 4) 启动专用调试 Chrome
      if (values['no-launch']) {
        console.log('[4/5] 跳过启动调试 Chrome（--no-launch）');
      } else if (!chromePath) {
        console.log('[4/5] 跳过启动调试 Chrome：未找到 Chrome');
      } else {
        console.log('[4/5] 启动专用调试 Chrome（独立 user-data-dir + 本地调试端口）');
        try {
          const launched = await executeLaunch({ configPath: cfgPath, chromePath });
          console.log(`  [${launched.status}] port=${launched.plan.cdpPort} profile=${launched.plan.userDataDir}`);
        } catch (err) {
          console.log(`  [WARN] 启动调试 Chrome 失败: ${extractErrorMessage(err)}`);
        }
      }
      console.log('');

      // 5) 登录 + 体检
      if (values['no-wait']) {
        console.log('[5/5] --no-wait：不等登录、不体检');
        console.log(`下一步：在调试 Chrome 登录后运行 fvtt check --config "${cfgPath}"`);
        return 0;
      }

      console.log('[5/5] 等待登录并体检');
      if (rl) {
        const who = mode === 'pl' ? '玩家账号' : 'GM 账号';
        await rl.question(`  请在专用调试 Chrome 中用${who}登录后按回车开始体检... `);
      }
      const report = await runCheck({ configPath: cfgPath });
      for (const r of report.results) {
        console.log(`[${r.status.padEnd(4)}] ${r.area}: ${r.detail}`);
      }
      return report.ok ? 0 : 1;
    } finally {
      rl?.close();
    }
  } catch (err) {
    if (isCliError(err)) {
      console.error(err.message);
      return err.exitCode;
    }
    console.error(extractErrorMessage(err));
    return 1;
  }
}
