import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { getCombatEngine } from '../core/combat-engine.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, parseIntArg } from './guards.ts';
import { runDmSessionOp } from './snippets.ts';

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm next-turn [options]',
      '',
      '推进当前战斗至下一回合（默认先做前置 Guard 检查弹窗与 0HP 玩家死亡豁免，单条 CDP WS 复用）:',
      '  --battle-id <id>       期望战斗 ID（不匹配则拒绝）',
      '  --expect-token <id>    期望当前行动棋子 ID（防止重复推进）',
      '  --expect-round <n>     期望当前轮次（不匹配则拒绝）',
      '  --expect-turn <n>      期望当前回合下标（不匹配则拒绝）',
      '  --ignore-dialogs       忽略非阻断弹窗检查',
      '  --skip-guard           跳过前置 Guard 校验（仍校验 --expect-* 参数）',
      '  --dry-run              仅校验当前回合与 Guard，不推进回合',
      '  --json                 输出 JSON',
      '  --config <path>        指定配置文件路径'
    ].join('\n')
  );
}

export async function runNextTurnCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'battle-id': { type: 'string', default: '' },
      'expect-token': { type: 'string', default: '' },
      'expect-round': { type: 'string', default: '' },
      'expect-turn': { type: 'string', default: '' },
      'ignore-dialogs': { type: 'boolean', default: false },
      'skip-guard': { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    printHelp();
    return 0;
  }

  const cfg = loadDmConfig(values.config);
  const engine = getCombatEngine(cfg);
  const session = new CdpSession(cfg);
  try {
    const before = await engine.getDmTurnContext(cfg, undefined, session);
    if (!before.battleId || before.ended) {
      throw new CliError('NO_ACTIVE_COMBAT', '当前没有进行中的战斗，无法推进回合。');
    }

    const wantBattle = values['battle-id'].trim();
    if (wantBattle && before.battleId !== wantBattle) {
      throw new CliError('BATTLE_MISMATCH', `当前战斗为 ${before.battleId}，与期望 ${wantBattle} 不符。`, 2);
    }

    const turn = before.turn;
    const wantToken = values['expect-token'].trim();
    if (wantToken && String(turn?.tokenId ?? '') !== wantToken) {
      throw new CliError(
        'TURN_MISMATCH',
        `当前回合棋子为 ${turn?.name ?? ''}(${turn?.tokenId ?? ''})，与期望 ${wantToken} 不符（可能已被推进）。`,
        2
      );
    }

    if (values['expect-round'] !== '') {
      const wantRound = parseIntArg(values['expect-round'], NaN);
      if (!Number.isInteger(wantRound) || Number(turn?.round) !== wantRound) {
        throw new CliError(
          'TURN_MISMATCH',
          `当前轮次为 R${turn?.round ?? ''}，与期望 R${values['expect-round']} 不符。`,
          2
        );
      }
    }

    if (values['expect-turn'] !== '') {
      const wantTurn = parseIntArg(values['expect-turn'], NaN);
      if (!Number.isInteger(wantTurn) || Number(turn?.index) !== wantTurn) {
        throw new CliError(
          'TURN_MISMATCH',
          `当前回合下标为 i${turn?.index ?? ''}，与期望 i${values['expect-turn']} 不符。`,
          2
        );
      }
    }

    if (!values['skip-guard'] && turn?.tokenId) {
      const guard = await runDmSessionOp<{ ok?: boolean }>(session, {
        mode: 'Guard',
        battle: before.battleId,
        round: turn.round,
        turn: turn.index,
        token: turn.tokenId,
        move: null,
        targets: [],
        used: 0,
        phase: 'advance',
        cost: null,
        amount: null,
        forceMove: false,
        forceCost: false,
        allowNonSquare: false,
        ignoreDialogs: values['ignore-dialogs']
      });
      if (!guard?.ok) {
        throw new CliError('GUARD_FAILED', '前置 Guard 校验未通过');
      }
    }

    const prevSummary = {
      battleId: before.battleId,
      round: turn?.round ?? null,
      turn: turn?.index ?? null,
      tokenId: turn?.tokenId ?? null,
      name: turn?.name ?? null
    };

    if (values['dry-run']) {
      if (values.json) {
        console.log(JSON.stringify({ dryRun: true, before: prevSummary }));
      } else {
        console.log(
          `DRYRUN NEXT_TURN R${prevSummary.round ?? ''} i${prevSummary.turn ?? ''} ${prevSummary.name ?? ''}(${prevSummary.tokenId ?? ''}) — 校验通过，未推进`
        );
      }
      return 0;
    }

    const res = await engine.nextDmTurn(cfg, undefined, session);
    const c = res.combat;
    if (values.json) {
      console.log(JSON.stringify({ before: prevSummary, combat: c ?? null }));
      return 0;
    }

    const curText = c?.current ? `${c.current.name ?? ''}(${c.current.tokenId ?? ''})` : 'null';
    const nextText = c?.next ? `${c.next.name ?? ''}(${c.next.tokenId ?? ''})` : 'null';
    console.log(
      `NEXT_TURN R${prevSummary.round ?? ''} i${prevSummary.turn ?? ''} ${prevSummary.name ?? ''}(${prevSummary.tokenId ?? ''}) -> R${c?.round ?? ''} i${c?.turn ?? ''} ${curText} | next=${nextText}`
    );
    return 0;
  } finally {
    session.close();
  }
}
