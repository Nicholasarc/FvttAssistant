#!/usr/bin/env node
import { runPlCli } from '../src/pl/index.ts';

function printRootHelp(): void {
  console.log(
    [
      'FVTT Assistant CLI (v0.5.0)',
      '用法: fvtt <group> <subcommand> [options]',
      '',
      '已收敛命令组:',
      '  pl         PL（玩家）模式辅助（等价于 fvtt-pl；status / actor / watch / recommend / execute）',
      '',
      '示例:',
      '  fvtt pl status --actions',
      '  fvtt-pl watch --battle-id <id>'
    ].join('\n')
  );
}

const [group, ...rest] = process.argv.slice(2);
if (!group || group === '-h' || group === '--help' || group === 'help') {
  printRootHelp();
  process.exitCode = 0;
} else if (group === '-v' || group === '--version') {
  console.log('0.5.0');
  process.exitCode = 0;
} else if (group === 'pl') {
  process.exitCode = await runPlCli(rest);
} else {
  console.error(`FVTT_UNKNOWN_GROUP 未知命令组: ${group}（当前可用: pl）`);
  process.exitCode = 1;
}
