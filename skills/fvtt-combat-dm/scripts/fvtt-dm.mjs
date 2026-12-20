#!/usr/bin/env node
// 免 PATH 兜底启动器：兼容仓库布局（skills/fvtt-combat-dm/scripts -> cli/src/dm/index.ts）
// 与已安装布局（.agents/skills/fvtt-combat-dm/scripts -> .agents/fvtt-cli/src/dm/index.ts，经 realpath 兼容 junction）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const selfReal = fs.realpathSync(fileURLToPath(import.meta.url));
const selfDir = path.dirname(selfReal);
const candidates = [
  process.env.FVTT_CLI_ROOT ? path.join(process.env.FVTT_CLI_ROOT, 'src', 'dm', 'index.ts') : '',
  path.resolve(selfDir, '..', '..', '..', 'cli', 'src', 'dm', 'index.ts'),
  path.resolve(selfDir, '..', '..', '..', 'fvtt-cli', 'src', 'dm', 'index.ts')
].filter(Boolean);

const target = candidates.find((p) => fs.existsSync(p));
if (!target) {
  console.error(
    `FVTT_CLI_NOT_FOUND 找不到统一 DM CLI 入口（已检查: ${candidates.join(' ; ')}）；请重新运行 install.ps1 或设置 FVTT_CLI_ROOT。`
  );
  process.exit(1);
}

const mod = await import(pathToFileURL(target).href);
process.exitCode = await mod.runDmCli(process.argv.slice(2));
