#!/usr/bin/env node
import { runActorDomainCommand } from '../src/actor/index.ts';
import { runCheckCommand } from '../src/core/check.ts';
import { runLaunchCommand } from '../src/core/launch.ts';
import { runModeCommand } from '../src/core/mode.ts';
import { runOnboardCommand } from '../src/core/onboard.ts';
import { CLI_VERSION } from '../src/core/version.ts';
import { runDmCli } from '../src/dm/index.ts';
import { runPlCli } from '../src/pl/index.ts';
import { runTranslateCommand } from '../src/translate/index.ts';

const VERSION = CLI_VERSION;

function printRootHelp(): void {
  console.log(
    [
      `FVTT Assistant CLI (v${VERSION})`,
      '用法: fvtt <group> <subcommand> [options]',
      '',
      '入口与连接（原生 CDP 直连，不依赖外部 CLI）:',
      '  mode       选择或切换本次进入的模式（交互菜单 / fvtt mode dm | pl | show）',
      '  onboard    新用户一键引导（身份 → 环境 → 技能 → 配置 → 专用 Chrome → 体检）',
      '  launch     启动专用调试 Chrome（独立 profile + 127.0.0.1，不碰日常浏览器）',
      '  check      原生 CDP 只读接入体检（--local-only / --json）',
      '',
      '公用角色卡与离线工具（按 mode 自动执行 DM/PL 权限门禁）:',
      '  actor      角色卡统一入口（list / show / set / item / make-token / create / set-token / translate）',
      '  translate  离线 fvtt-Actor-*.json 汉化工具箱（extract / apply / compare / lookup / passage / glossary）',
      '',
      '模式专用命令组:',
      '  dm         DM / 副 DM 备团与战斗 CLI（等价于 fvtt-dm；scene / actors / token / encounter / plutonium / journal / state / actions / uses / session / watch / ledger / move / action / run / template / aoe / manual / effect / rules）',
      '  pl         PL（玩家）模式 CLI（等价于 fvtt-pl；status / actor / cast-prompt / prefs / watch / recommend / execute）',
      '',
      '示例:',
      '  fvtt mode                  # 交互选择进入 DM 或 PL 模式',
      '  fvtt check                 # 原生 CDP 接入体检',
      '  fvtt actor list            # 按当前模式查看角色目录',
      '  fvtt dm state              # 读战况与测距',
      '  fvtt pl status --actions   # 读玩家状态与动作'
    ].join('\n')
  );
}

const [group, ...rest] = process.argv.slice(2);
if (!group || group === '-h' || group === '--help' || group === 'help') {
  printRootHelp();
  process.exitCode = 0;
} else if (group === '-v' || group === '--version') {
  console.log(VERSION);
  process.exitCode = 0;
} else if (group === 'mode' || group === 'enter' || group === 'select') {
  process.exitCode = await runModeCommand(rest);
} else if (group === 'onboard') {
  process.exitCode = await runOnboardCommand(rest);
} else if (group === 'launch' || group === 'launch-chrome' || group === 'chrome') {
  process.exitCode = await runLaunchCommand(rest);
} else if (group === 'check' || group === 'doctor') {
  process.exitCode = await runCheckCommand(rest);
} else if (group === 'actor' || group === 'actors') {
  process.exitCode = await runActorDomainCommand(rest);
} else if (group === 'translate') {
  process.exitCode = await runTranslateCommand(rest);
} else if (group === 'dm' || group === 'gm') {
  process.exitCode = await runDmCli(rest);
} else if (group === 'pl') {
  process.exitCode = await runPlCli(rest);
} else {
  console.error(`FVTT_UNKNOWN_GROUP 未知命令组: ${group}（可用: mode, onboard, launch, check, actor, translate, dm, pl）`);
  process.exitCode = 1;
}
