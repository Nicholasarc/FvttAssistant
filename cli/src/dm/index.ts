import { extractErrorMessage, isCliError } from '../core/errors.ts';
import { runActionCommand } from './action.ts';
import { runActionsCommand, runUsesCommand } from './actions.ts';
import { runActorsCommand } from './actors.ts';
import { runAoeCommand } from './aoe.ts';
import { runEffectCommand } from './effect.ts';
import { runEncounterCommand } from './encounter.ts';
import { runJournalCommand } from './journal.ts';
import { runLedgerCommand } from './ledger.ts';
import { runManualCommand } from './manual.ts';
import { runMoveCommand } from './move.ts';
import { runRulesCommand } from './rules.ts';
import { runRunnerCommand } from './runner.ts';
import { runSceneCommand } from './scene.ts';
import { runSessionCommand } from './session.ts';
import { runStateCommand } from './state.ts';
import { runTemplateCommand } from './template.ts';
import { runTokenCommand } from './token.ts';
import { runWatchCommand } from './watch.ts';

function printDmHelp(): void {
  console.log(
    [
      'FVTT Assistant · DM / 副 DM 薄 CLI（v0.6.1）',
      '用法: fvtt-dm <subcommand> [options]',
      '',
      '备团 / 场景 / 布场（非战斗态可用）:',
      '  scene      场景快照/0-based 可玩格网/已有 Token/墙体与截屏（show | list | capture，支持 --ascii）',
      '  actors     紧凑角色与怪物目录/异常标记/精简战力卡（list | show，支持 --type/--folder/--min-cr/--max-cr）',
      '  token      防呆批量部署/移动/删除/校验（list | spawn | update | remove | validate，强制绑定 actorId）',
      '  encounter  2024 DMG 遭遇 XP 预算与怪群平衡校验（budget，纯离线或直连读取队伍/怪物）',
      '  journal    仅 GM 可见日志管理（list | create | update | delete）',
      '',
      '只读 / 战况 / 会话 / 监听:',
      '  state      只读战况快照与测距（--quick / --all-distances / --full / --list-actions）',
      '  actions    battle-context 动作 ID 速查（--token / --match / --all）',
      '  uses       itemId + activityId 速查（use-action / 轮外动作用）',
      '  session    战斗全生命周期（audit | snapshot | options | start | watch | collect | stop | finish | report | reset）',
      '  watch      Hooks.on 事件驱动监听（回合唤醒 / 反应触发窗口 / --standby / 自动重连）',
      '',
      '核心战斗写操作与账本:',
      '  ledger     战斗账本（show | init | spend | record | override | sync | journal | reconcile）',
      '  move       格路径移动、速度预算与借机攻击候选（--disengage / --force / --dry-run）',
      '  action     单动作执行（可轮外 reaction/legendary/mythic/lair，自动扣账与 syncDefeated）',
      '  run        战斗回合批处理执行器（前置 Guard + 单 WS 复用 + 账本集成）',
      '',
      'AoE / 手动兜底 / 效果 / 规则:',
      '  template   模板法术（CDP bringToFront + midi-qol 自动结算）',
      '  aoe        手动多目标豁免结算（兜底）',
      '  manual     手动结算模板（damage | heal | temp | set-hp | consume | condition | deathsave | chat）',
      '  effect     ActiveEffect 工具箱（list | show | create | delete，含 DAE 键校验）',
      '  rules      5E 不全书本地规则速查',
      '',
      '运行 fvtt-dm <subcommand> --help 查看详细参数。'
    ].join('\n')
  );
}

export async function runDmCli(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '-h' || sub === '--help' || sub === 'help') {
    printDmHelp();
    return 0;
  }
  if (sub === '-v' || sub === '--version') {
    console.log('0.6.1');
    return 0;
  }

  try {
    switch (sub) {
      case 'scene':
        return await runSceneCommand(rest);
      case 'actors':
      case 'actor':
        return await runActorsCommand(rest);
      case 'token':
      case 'tokens':
        return await runTokenCommand(rest);
      case 'encounter':
        return await runEncounterCommand(rest);
      case 'journal':
        return await runJournalCommand(rest);
      case 'state':
        return await runStateCommand(rest);
      case 'actions':
        return await runActionsCommand(rest);
      case 'uses':
        return await runUsesCommand(rest);
      case 'session':
        return await runSessionCommand(rest);
      case 'watch':
        return await runWatchCommand(rest);
      case 'ledger':
        return await runLedgerCommand(rest);
      case 'move':
        return await runMoveCommand(rest);
      case 'action':
        return await runActionCommand(rest);
      case 'run':
      case 'runner':
        return await runRunnerCommand(rest);
      case 'template':
        return await runTemplateCommand(rest);
      case 'aoe':
        return await runAoeCommand(rest);
      case 'manual':
        return await runManualCommand(rest);
      case 'effect':
        return await runEffectCommand(rest);
      case 'rules':
        return await runRulesCommand(rest);
      default:
        console.error(
          `DM_UNKNOWN_COMMAND 未知 fvtt-dm 子命令: ${sub}（可用: scene, actors, token, encounter, journal, state, actions, uses, session, watch, ledger, move, action, run, template, aoe, manual, effect, rules）`
        );
        return 1;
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
