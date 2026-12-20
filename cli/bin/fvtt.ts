#!/usr/bin/env node
import { runModeCommand } from '../src/core/mode.ts';
import { runDmCli } from '../src/dm/index.ts';
import { runPlCli } from '../src/pl/index.ts';

function printRootHelp(): void {
  console.log(
    [
      'FVTT Assistant CLI (v0.6.1)',
      '用法: fvtt <group> <subcommand> [options]',
      '',
      '命令组:',
      '  mode       选择或切换本次进入的模式（交互菜单 / fvtt mode dm | pl | show）',
      '  dm         DM / 副 DM 备团与战斗薄 CLI（等价于 fvtt-dm；scene / actors / token / encounter / journal / state / actions / uses / session / watch / ledger / move / action / run / template / aoe / manual / effect / rules）',
      '  pl         PL（玩家）模式薄 CLI（等价于 fvtt-pl；status / actor / cast-prompt / prefs / watch / recommend / execute）',
      '',
      '示例:',
      '  fvtt mode                  # 交互选择进入 DM 或 PL 模式',
      '  fvtt mode dm               # 切入 DM 模式',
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
  console.log('0.6.1');
  process.exitCode = 0;
} else if (group === 'mode' || group === 'enter' || group === 'select') {
  process.exitCode = await runModeCommand(rest);
} else if (group === 'dm' || group === 'gm') {
  process.exitCode = await runDmCli(rest);
} else if (group === 'pl') {
  process.exitCode = await runPlCli(rest);
} else {
  console.error(`FVTT_UNKNOWN_GROUP 未知命令组: ${group}（可用: mode, dm, pl）`);
  process.exitCode = 1;
}
