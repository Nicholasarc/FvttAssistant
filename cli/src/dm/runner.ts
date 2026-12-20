import { parseArgs } from 'node:util';
import { getCombatEngine, type CombatExecuteTurnAction } from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { CliError, extractErrorMessage } from '../core/errors.ts';
import { loadDmConfig, loadJsonObjectFromFileOrInline } from './guards.ts';
import { saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSessionOp, runDmSnippet } from './snippets.ts';
import { getTokenLabel, loadBattleTags } from './tags.ts';

interface RunnerActionItem {
  actionId: string;
  targetTokenIds?: string[];
  input?: Record<string, unknown>;
}

interface RunnerOp {
  move?: [number, number];
  bonus?: string;
  actionId?: string;
  targetTokenIds?: string[];
  input?: Record<string, unknown>;
  actions?: RunnerActionItem[];
  cost?: string;
  costAmount?: number;
  costLabel?: string;
  forceMove?: boolean;
  forceCost?: boolean;
  allowNonSquare?: boolean;
}

interface RunnerStep {
  tag?: string;
  tokenId: string;
  round?: number;
  advance?: boolean;
  ops: RunnerOp[];
}

interface RunnerPlan {
  battleId: string;
  steps: RunnerStep[];
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm run (--file <plan.json> | --json <str>) [options]',
      '',
      'FVTT 战斗回合批处理执行器（单 WS 复用前置 Guard / move / disengage / 多连击 / 同步 defeated / 账本入账 / 过回合）:',
      '  --file <path>      计划 JSON 文件路径（Windows 推荐）',
      '  --json <str>       内联计划 JSON 字符串',
      '  --dry-run          只校验计划并打印当前回合，不写世界',
      '  --tags-file <path> 自定义标签文件',
      '  --skip-guard       跳过常规 op/advance 前置 Guard（仍保留 skip 0HP 校验）',
      '  --ignore-dialogs   忽略非阻断弹窗检查',
      '  --config <path>    指定配置文件路径',
      '',
      'plan.json 格式（每个 op 只能含 move / bonus / actionId / actions 四选一；advance 默认 true）:',
      '  {',
      '    "battleId": "<combatId>",',
      '    "steps": [{',
      '      "tag": "雷恩", "tokenId": "<tokenId>", "round": 3, "advance": true,',
      '      "ops": [',
      '        { "move": [1400, 1100] },',
      '        { "bonus": "disengage" },',
      '        { "actionId": "act:<itemId>:<activityId>", "targetTokenIds": ["<targetId>"], "input": { "spellLevel": 2 }, "cost": "action", "costLabel": "长剑" },',
      '        { "actions": [{ "actionId": "act:...", "targetTokenIds": ["..."] }, { "actionId": "act:...", "targetTokenIds": ["..."] }], "cost": "action" }',
      '      ]',
      '    }]',
      '  }'
    ].join('\n')
  );
}

const PLAN_SCHEMA_HINT = '（合法格式: {"battleId":"<id>","steps":[{"tokenId":"<id>","round":1,"advance":true,"ops":[{"move":[x,y]}|{"bonus":"disengage"}|{"actionId":"act:item:act","targetTokenIds":["<id>"],"cost":"action"}|{"actions":[...]}]}]}；详见 fvtt-dm run --help）';

function validatePlan(plan: RunnerPlan): void {
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
    throw new CliError('PLAN_EMPTY', `计划为空${PLAN_SCHEMA_HINT}`, 2);
  }
  if (!plan.battleId || !/^[A-Za-z0-9_-]+$/.test(plan.battleId)) {
    throw new CliError('INVALID_BATTLE_ID', `非法 battleId: ${String(plan.battleId ?? '')}${PLAN_SCHEMA_HINT}`, 2);
  }
  for (const s of plan.steps) {
    if (!s.tokenId || !/^[A-Za-z0-9_-]+$/.test(s.tokenId) || !Array.isArray(s.ops)) {
      throw new CliError('INVALID_STEP', `非法 step: ${JSON.stringify(s)}${PLAN_SCHEMA_HINT}`, 2);
    }
    for (const o of s.ops) {
      const kinds = ['move', 'bonus', 'actionId', 'actions'].filter(
        (k) => (o as Record<string, unknown>)[k] !== undefined && (o as Record<string, unknown>)[k] !== null
      );
      if (kinds.length !== 1) throw new CliError('INVALID_OP', `每个 op 只能包含一种操作: ${JSON.stringify(o)}${PLAN_SCHEMA_HINT}`, 2);
      if (o.move !== undefined) {
        if (!Array.isArray(o.move) || o.move.length !== 2 || !o.move.every((v) => Number.isInteger(v))) {
          throw new CliError('INVALID_MOVE', `move 必须是 [int, int]: ${JSON.stringify(o.move)}`, 2);
        }
      }
      if (o.bonus !== undefined && o.bonus !== 'disengage') {
        throw new CliError('INVALID_BONUS', `未知 bonus op: ${String(o.bonus)}`, 2);
      }
      if (o.costAmount !== undefined && !(Number(o.costAmount) > 0)) {
        throw new CliError('INVALID_COST', `costAmount 必须 > 0`, 2);
      }
      const actionEntries: RunnerActionItem[] = o.actions
        ? o.actions
        : o.actionId
          ? [{ actionId: o.actionId, targetTokenIds: o.targetTokenIds, input: o.input }]
          : [];
      for (const a of actionEntries) {
        if (!a.actionId) throw new CliError('MISSING_ACTION', '缺少 actionId', 2);
        for (const id of a.targetTokenIds ?? []) {
          if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new CliError('INVALID_TARGET', `非法目标 id: ${id}`, 2);
        }
      }
    }
  }
}

export async function runRunnerCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      file: { type: 'string', default: '' },
      json: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      'tags-file': { type: 'string', default: '' },
      'skip-guard': { type: 'boolean', default: false },
      'ignore-dialogs': { type: 'boolean', default: false },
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

  const plan = loadJsonObjectFromFileOrInline<RunnerPlan>(values.file, values.json, 'plan');
  if (!plan) throw new CliError('RUNNER_BAD_ARGS', '需要 --file <plan.json> 或 --json <str>', 2);
  validatePlan(plan);

  const cfg = loadDmConfig(values.config);
  const engine = getCombatEngine(cfg);
  const tags = loadBattleTags(cfg, values['tags-file']);
  const battleId = plan.battleId;
  const steps = plan.steps;

  const session = new CdpSession(cfg);
  try {
    let state = await engine.getDmTurnContext(cfg, undefined, session);
    if (state.battleId !== battleId || state.ended) {
      console.log(
        `STOP: battle mismatch or ended. active=${state.battleId ?? 'null'} ended=${String(!!state.ended)} expected=${battleId}`
      );
      return 2;
    }

    if (values['dry-run']) {
      console.log(
        `DRYRUN battle=${state.battleId ?? ''} round=${state.turn?.round ?? ''} index=${state.turn?.index ?? ''} active=${state.turn?.name ?? ''} (${state.turn?.tokenId ?? ''})`
      );
      for (const s of steps) {
        const opsText = s.ops.map((o) => {
          if (o.move) return `move->[${o.move[0]},${o.move[1]}]`;
          if (o.bonus) return `bonus:${o.bonus}`;
          if (o.actions) return o.actions.map((a) => `actions:${a.actionId}->[${(a.targetTokenIds ?? []).join(',')}]`).join(' ; ');
          if (o.actionId) return `${o.actionId}->[${(o.targetTokenIds ?? []).join(',')}]`;
          return 'UNKNOWN-OP';
        });
        console.log(`  ${s.tag ?? ''} token=${s.tokenId} advance=${String(s.advance ?? true)} :: ${opsText.join(' ; ')}`);
      }
      return 0;
    }
    const confirmGuard = async (
      turn: NonNullable<typeof state.turn>,
      tid: string,
      movementUsed: number,
      op: RunnerOp | null,
      phase: string
    ) => {
      if (values['skip-guard'] && phase !== 'skip') return;
      const targets: string[] = [];
      if (op) {
        if (Array.isArray(op.targetTokenIds)) targets.push(...op.targetTokenIds);
        if (Array.isArray(op.actions)) {
          for (const a of op.actions) {
            if (Array.isArray(a.targetTokenIds)) targets.push(...a.targetTokenIds);
          }
        }
      }
      const g = {
        mode: 'Guard',
        battle: battleId,
        round: turn.round,
        turn: turn.index,
        token: tid,
        move: op?.move ?? null,
        targets,
        used: movementUsed,
        phase,
        cost: op?.bonus ? 'bonus' : (op?.cost ?? null),
        amount: op?.costAmount ?? null,
        forceMove: !!op?.forceMove,
        forceCost: !!op?.forceCost,
        allowNonSquare: !!op?.allowNonSquare,
        ignoreDialogs: values['ignore-dialogs']
      };
      const guard = await runDmSessionOp<{ ok?: boolean }>(session, g);
      if (!guard?.ok) throw new CliError('GUARD_FAILED', '前置 Guard 校验未通过');
    };

    const spendLedger = async (tid: string, kind: string, amount: number, label: string, detail: string) => {
      try {
        const r = await runDmSnippet<{ skipped?: boolean; ok?: boolean; ledger?: DeputyLedger }>(
          session,
          'runner-helpers',
          { op: 'ledgerSpend', battle: battleId, tokenId: tid, kind, amount, label, detail },
          { withLib: true }
        );
        if (r?.skipped) throw new Error('Missing ledger entry');
        if (r?.ledger) saveLedgerMirror(cfg, r.ledger);
      } catch (err) {
        throw new CliError('LEDGER_FAILED', `after dispatch. Read back before resuming. ${extractErrorMessage(err)}`);
      }
    };

    let firstStep = true;
    for (const step of steps) {
      const tag = step.tag ?? getTokenLabel(tags, step.tokenId);
      const tid = step.tokenId;

      if (!firstStep) {
        state = await engine.getDmTurnContext(cfg, undefined, session);
      }
      firstStep = false;
      if (state.battleId !== battleId || state.ended) {
        console.log(`STOP[${tag}]: combat ended`);
        return 2;
      }
      const turn = state.turn;
      if (!turn || turn.tokenId !== tid || (step.round !== undefined && Number(step.round) !== Number(turn.round))) {
        console.log(
          `STOP[${tag}]: active turn is ${turn?.name ?? ''} (${turn?.tokenId ?? ''}) round=${turn?.round ?? ''} index=${turn?.index ?? ''}; expected token ${tid}`
        );
        return 2;
      }

      const actorHp = Number(state.actor?.hp?.value ?? 0);
      if (actorHp <= 0) {
        await confirmGuard(turn, tid, 0, null, 'skip');
        const nt = await engine.nextDmTurn(cfg, undefined, session);
        const c = nt.combat;
        const cur = c?.current ? `${c.current.name}(${c.current.tokenId})` : 'null';
        console.log(`SKIP[${tag}]: actor hp=${actorHp} 倒地跳过 -> round=${c?.round ?? ''} index=${c?.turn ?? ''} current=${cur}`);
        continue;
      }

      if (step.ops.length === 0) {
        console.log(`STOP[${tag}]: no ops`);
        return 2;
      }

      const hpNow = new Map<string, number>();
      for (const cb of state.combatants ?? []) {
        if (cb.tokenId && cb.hp?.value !== undefined) hpNow.set(cb.tokenId, Number(cb.hp.value));
      }

      let movementUsed = 0;
      let opIndex = 0;

      for (const op of step.ops) {
        opIndex++;
        await confirmGuard(turn, tid, movementUsed, op, 'op');

        if (op.move) {
          const [mx, my] = op.move;
          const refId =
            step.ops.flatMap((x) => x.targetTokenIds ?? x.actions?.flatMap((a) => a.targetTokenIds ?? []) ?? [])[0] ?? '';
          const md = await runDmSnippet<{
            moved: boolean;
            from: { x: number; y: number };
            to: { x: number; y: number };
            dist: number;
            distToRef: number | null;
            err: string | null;
          }>(session, 'runner-helpers', { op: 'move', tokenId: tid, x: mx, y: my, refId }, { withLib: false, timeoutMs: 60000 });

          if (!md.moved) {
            console.log(`STOP[${tag}]: move not synced: ${JSON.stringify(md)}`);
            return 2;
          }
          movementUsed += Number(md.dist || 0);
          console.log(
            `MOVE[${tag}#${opIndex}]: ${md.dist}ft -> (${md.to.x},${md.to.y}) | toRef=${md.distToRef ?? ''}ft | cumulativeMove=${movementUsed}ft`
          );
          await spendLedger(tid, 'movement', Number(md.dist || 0), `移动 ${md.dist}ft`, `(${md.from.x},${md.from.y}) -> (${md.to.x},${md.to.y})`);
          continue;
        }

        if (op.bonus) {
          if (op.bonus === 'disengage') {
            const dj = await runDmSnippet<{ ok: boolean; error?: string }>(
              session,
              'runner-helpers',
              { op: 'disengage', tokenId: tid }
            );
            if (!dj.ok) {
              console.log(`STOP[${tag}]: bonus disengage failed: ${dj.error ?? ''}`);
              return 2;
            }
            console.log(`BONUS[${tag}#${opIndex}]: disengage (Nimble Escape) — 本回合移动不引发借机攻击`);
            await spendLedger(tid, 'bonus', 1, 'Disengage (Nimble Escape)', 'bonus op');
          } else {
            console.log(`WARN[${tag}#${opIndex}]: unknown bonus op ${op.bonus}`);
          }
          continue;
        }

        if (op.actionId || op.actions) {
          const actionsArr: CombatExecuteTurnAction[] = op.actions
            ? op.actions.map((a) => ({
                actionId: String(a.actionId),
                targetTokenIds: (a.targetTokenIds ?? []).map(String),
                ...(a.input ? { input: a.input } : {})
              }))
            : [
                {
                  actionId: String(op.actionId),
                  targetTokenIds: (op.targetTokenIds ?? []).map(String),
                  ...(op.input ? { input: op.input } : {})
                }
              ];

          const t0 = Date.now();
          const { raw, parsed: exec } = await engine.executeDmTurn(cfg, actionsArr, false, undefined, session);
          if (exec.status !== 'completed') {
            const isInd = exec.status === 'indeterminate' || exec.status === 'partial';
            const resList = Array.isArray(exec.results)
              ? (exec.results as Array<{
                  dialogs?: Array<{
                    id: string;
                    title: string;
                    text?: string;
                    buttons?: Array<{ index: number; label: string }>;
                  }>;
                }>)
              : [];
            const dialogs = resList.flatMap((x) => x.dialogs ?? []);
            console.log(
              `STOP[${tag}#${opIndex}]: execute-turn status=${exec.status ?? ''} code=${exec.code ?? ''} message=${exec.message ?? raw.slice(0, 300)}`
            );
            for (const dlg of dialogs) {
              const btnStr = (dlg.buttons ?? []).map((b) => `[${b.index}] "${b.label}"`).join(' | ');
              console.log(`  DIALOG id=${dlg.id} title="${dlg.title}" buttons=[${btnStr}]`);
              if (dlg.text) console.log(`    text: ${dlg.text}`);
            }
            if (isInd) {
              console.log('INDETERMINATE — 状态不确定，禁止重放；若为反应/豁免弹窗请先用 fvtt-dm dialog list/click 或待玩家处理后再回读 state --brief');
              return 5;
            }
            return 2;
          }

          const pd = await runDmSnippet<{
            round: number | null;
            turnIndex: number | null;
            turnTokenId: string | null;
            turnName: string | null;
            msgs: Array<{
              id: string;
              d20: unknown;
              total: number | null;
              isHit: boolean | null;
              isCritical: boolean | null;
              rolls: Array<{ formula?: string; total?: number }>;
            }>;
            hps: Record<string, { name: string; hp: number; max: number; temp: number }>;
            defeatSync?: Array<{ name: string; hp: number; defeated: boolean }>;
          }>(session, 'runner-helpers', { op: 'post', floor: t0, source: tid }, { withLib: true });

          const targetIds = Array.from(new Set(actionsArr.flatMap((a) => a.targetTokenIds)));
          const hpNotes = targetIds.map((tt) => {
            const bh = hpNow.has(tt) ? hpNow.get(tt) : null;
            const ah = pd.hps[tt] ? pd.hps[tt]!.hp : null;
            if (pd.hps[tt]) hpNow.set(tt, Number(pd.hps[tt]!.hp));
            return `${getTokenLabel(tags, tt)} HP ${bh ?? ''}->${ah ?? ''}`;
          });
          for (const [k, v] of Object.entries(pd.hps)) {
            hpNow.set(k, Number(v.hp));
          }

          const nextSuffix = `next=${pd.turnName ?? ''}(${pd.turnTokenId ?? ''}) r${pd.round ?? ''} idx${pd.turnIndex ?? ''}`;
          if (pd.msgs.length === 1) {
            const m = pd.msgs[0]!;
            const dmgRolls = m.rolls.slice(1).map((x) => `${x.formula ?? ''}=${x.total ?? ''}`);
            console.log(
              `ACT[${tag}#${opIndex}]: d20=${String(m.d20 ?? '')} total=${m.total ?? ''} hit=${String(m.isHit)} crit=${String(m.isCritical)} | dmg[${dmgRolls.join(',')}] | ${hpNotes.join('; ')} | ${nextSuffix}`
            );
          } else if (pd.msgs.length > 1) {
            for (let mi = 0; mi < pd.msgs.length; mi++) {
              const m = pd.msgs[mi]!;
              const dmgRolls = m.rolls.slice(1).map((x) => `${x.formula ?? ''}=${x.total ?? ''}`);
              console.log(
                `ACT[${tag}#${opIndex}.${mi + 1}]: d20=${String(m.d20 ?? '')} total=${m.total ?? ''} hit=${String(m.isHit)} crit=${String(m.isCritical)} | dmg[${dmgRolls.join(',')}]`
              );
            }
            console.log(`ACT[${tag}#${opIndex}]: ${hpNotes.join('; ')} | ${nextSuffix}`);
          } else {
            const resList = Array.isArray(exec.results)
              ? (exec.results as Array<{
                  damageRolled?: Array<{ formula?: string; total?: number }>;
                  failedSaves?: string[];
                  savedTargets?: string[];
                }>)
              : [];
            const fallbackDmg = resList
              .flatMap((x) => x.damageRolled ?? [])
              .map((x) => `${x.formula ?? ''}=${x.total ?? ''}`);
            const failSaves = resList.flatMap((x) => x.failedSaves ?? []);
            const passSaves = resList.flatMap((x) => x.savedTargets ?? []);
            const bits: string[] = [];
            if (failSaves.length) bits.push(`fail=[${failSaves.join(',')}]`);
            if (passSaves.length) bits.push(`pass=[${passSaves.join(',')}]`);
            if (fallbackDmg.length) bits.push(`dmg[${fallbackDmg.join(',')}]`);
            if (bits.length === 0) bits.push('OK');
            console.log(`ACT[${tag}#${opIndex}]: ${bits.join(' | ')} | ${hpNotes.join('; ')} | ${nextSuffix}`);
          }

          if ((pd.defeatSync ?? []).length > 0) {
            console.log(
              `DEFEAT-SYNC ${pd.defeatSync!.map((x) => `${x.name} hp=${x.hp} defeated=${String(x.defeated)}`).join('; ')}`
            );
          }

          if (op.cost) {
            const cAmt = op.costAmount !== undefined ? Number(op.costAmount) : 1;
            const cLabel = op.costLabel || op.cost;
            await spendLedger(tid, op.cost, cAmt, cLabel, `actionId=${op.actionId ?? actionsArr[0]?.actionId ?? ''}`);
          }
          continue;
        }

        throw new CliError('UNKNOWN_OP', '未知 op 类型', 2);
      }

      if (step.advance !== false) {
        await confirmGuard(turn, tid, movementUsed, null, 'advance');
        const nt = await engine.nextDmTurn(cfg, undefined, session);
        const c = nt.combat;
        const cur = c?.current ? `${c.current.name}(${c.current.tokenId})` : 'null';
        console.log(`ADVANCE[${tag}]: round=${c?.round ?? ''} index=${c?.turn ?? ''} current=${cur}`);
      }
    }

    console.log('--- final ---');
    const fin = await engine.getDmTurnContext(cfg, undefined, session);
    console.log(
      `round=${fin.turn?.round ?? ''} index=${fin.turn?.index ?? ''} turn=${fin.turn?.name ?? ''} (${fin.turn?.tokenId ?? ''}) ended=${String(!!fin.ended)}`
    );
    for (const cb of fin.combatants ?? []) {
      console.log(
        `  ${cb.name ?? ''} ${cb.tokenId} hp=${cb.hp?.value ?? '?'} temp=${cb.hp?.temp ?? 0} defeated=${String(!!cb.defeated)} cond=[${(cb.conditions ?? []).join(',')}]`
      );
    }
    return 0;
  } finally {
    session.close();
  }
}
