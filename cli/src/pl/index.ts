import { CliError, extractErrorMessage, isCliError } from '../core/errors.ts';
import { CLI_VERSION } from '../core/version.ts';
import { runActorCommand } from './actor.ts';
import { runAssistCommand, runBindCommand, runReportCommand } from './assist.ts';
import { runCastPromptCommand } from './cast-prompt.ts';
import { runExecuteCommand } from './execute.ts';
import { runPrefsCommand } from './prefs.ts';
import { runRecommendCommand } from './recommend.ts';
import { runStatusCommand } from './status.ts';
import { runWatchCommand } from './watch.ts';

function printPlHelp(): void {
  console.log(
    [
      `FVTT Assistant · PL（玩家）模式薄 CLI（v${CLI_VERSION}）`,
      '用法: fvtt-pl <subcommand> [options]',
      '',
      '子命令（严格防超游读遮罩 / 写白名单 / 不提供 debug-eval）:',
      '  status     只读状态（身份、回合、我方资源、实测距离、--actions / --full / --json）',
      '  actor       查看或修改白名单叙事文本（list | show | set ... [--apply]）',
      '  cast-prompt 仅弹出 Foundry 原生施法/物品确认框（不代放模板、不代掷骰子）',
      '  prefs       配置玩家行动风格偏好（show | set | reset，作为战术推荐依据）',
      '  watch      Hooks.on 事件驱动跨轮监听与右下角桌面提醒',
      '  bind       持久化绑定出战角色并生成预烘焙能力画像（--actor | list | refresh | playbook | clear）',
      '  assist     持续监听绑定角色、页内折叠面板与战后复盘日志（请勿与 watch 并行）',
      '  report     从本地 .jsonl 事件文件重建玩家战斗复盘（--file <path.jsonl>）',
      '  recommend  校验并登记战术推荐（--json / --file，不执行）',
      '  execute    玩家确认后按序一键执行（--rec-id ... --option ... --confirm，advance=false）',
      '',
      '运行 fvtt-pl <subcommand> --help 查看详细参数。'
    ].join('\n')
  );
}

export async function runPlCli(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '-h' || sub === '--help' || sub === 'help') {
    printPlHelp();
    return 0;
  }
  if (sub === '-v' || sub === '--version') {
    console.log(CLI_VERSION);
    return 0;
  }

  try {
    switch (sub) {
      case 'status':
        return await runStatusCommand(rest);
      case 'actor':
        return await runActorCommand(rest);
      case 'cast-prompt':
        return await runCastPromptCommand(rest);
      case 'prefs':
        return await runPrefsCommand(rest);
      case 'watch':
        return await runWatchCommand(rest);
      case 'bind':
        return await runBindCommand(rest);
      case 'assist':
        return await runAssistCommand(rest);
      case 'report':
        return await runReportCommand(rest);
      case 'recommend':
        return await runRecommendCommand(rest);
      case 'execute':
        return await runExecuteCommand(rest);
      case 'debug-eval':
      case 'eval':
      case 'exec-js':
        throw new CliError(
          'PL_DEBUG_EVAL_FORBIDDEN',
          'PL CLI 严禁暴露 debug-eval 或任意脚本执行；请仅使用 status / actor / cast-prompt / prefs / watch / bind / assist / report / recommend / execute。'
        );
      default:
        throw new CliError(
          'PL_UNKNOWN_COMMAND',
          `未知 fvtt-pl 子命令: ${sub}（可用: status, actor, cast-prompt, prefs, watch, bind, assist, report, recommend, execute）`
        );
    }
  } catch (err) {
    if (isCliError(err)) {
      if (err.rawOutput) {
        console.log(err.rawOutput);
      } else {
        console.error(err.message);
      }
      return err.exitCode;
    }
    console.error(extractErrorMessage(err));
    return 1;
  }
}
