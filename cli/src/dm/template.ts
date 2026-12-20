import { parseArgs } from 'node:util';
import { getCombatEngine } from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { CliError, extractErrorMessage } from '../core/errors.ts';
import { loadDmConfig, parseFloatArg, parseIntArg } from './guards.ts';
import { formatLedger, formatLedgerTokenLine, saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSnippet } from './snippets.ts';

const VALID_COSTS = new Set(['none', 'action', 'bonus', 'reaction', 'legendary', 'lair', 'legendaryResistance']);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface TemplateCandidate {
  itemId: string;
  itemName: string;
  activityId: string;
  activityName: string;
  type: string;
  tpl: string | null;
  size: number | null;
  count: number | null;
}

interface ProbeResult {
  cardId: string | null;
  hasWf: boolean;
  state: string | null;
  suspended: boolean;
  pOutcome: string;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm template --token <id> --item <name> [options]',
      '',
      '副 DM 模板法术执行器（CDP bringToFront + midi-qol 工作流自动结算 AoE）:',
      '  --battle-id <id>          战斗 ID（可选）',
      '  --token <id>              施法者 token ID（必需）',
      '  --item <name>             法术/物品名',
      '  --item-id <id>            物品 ID',
      '  --activity-id <id>        Activity ID',
      '  --activity-kind <kind>    Activity 类型',
      '  --at-token <id>           以指定目标 token 中心放模板',
      '  --to-col <n> --to-row <n> 以 0-based 格中心放模板',
      '  --x <px> --y <px>         以像素坐标放模板',
      '  --direction <deg>         锥形/线形方向角度（默认 0）',
      '  --cost <kind>             none|action|bonus|reaction|legendary|lair|legendaryResistance',
      '  --cost-amount <n>         消耗数量（默认 1）',
      '  --force                   超预算强行放行',
      '  --label <text>            账本标签',
      '  --detail <text>           账本详情',
      '  --dry-run                 只预检定位，不放模板不扣账',
      '  --full-ledger             落账后打印完整全员账本（默认仅打印当前行动者单行余量）',
      '  --timeout-ms <ms>         工作流等待超时（默认 90000）',
      '  --poll-ms <ms>            轮询间隔（默认 400）',
      '  --config <path>           指定配置文件路径'
    ].join('\n')
  );
}

export async function runTemplateCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'battle-id': { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      'item-id': { type: 'string', default: '' },
      'activity-id': { type: 'string', default: '' },
      'activity-kind': { type: 'string', default: '' },
      'at-token': { type: 'string', default: '' },
      'to-col': { type: 'string', default: '' },
      'to-row': { type: 'string', default: '' },
      x: { type: 'string', default: '' },
      y: { type: 'string', default: '' },
      direction: { type: 'string', default: '0' },
      cost: { type: 'string', default: 'none' },
      'cost-amount': { type: 'string', default: '1' },
      force: { type: 'boolean', default: false },
      label: { type: 'string', default: '' },
      detail: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      'full-ledger': { type: 'boolean', default: false },
      'timeout-ms': { type: 'string', default: '90000' },
      'poll-ms': { type: 'string', default: '400' },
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

  const tokenId = values.token.trim();
  if (!tokenId) throw new CliError('TEMPLATE_BAD_ARGS', '需要 --token <id>', 2);
  if (!VALID_COSTS.has(values.cost)) throw new CliError('TEMPLATE_BAD_ARGS', `非法 --cost: ${values.cost}`, 2);

  const costAmount = parseFloatArg(values['cost-amount'], 1);
  const direction = parseFloatArg(values.direction, 0);
  const timeoutMs = parseIntArg(values['timeout-ms'], 90000);
  const pollMs = Math.max(50, parseIntArg(values['poll-ms'], 400));

  const toCol = values['to-col'] !== '' ? parseIntArg(values['to-col'], NaN) : undefined;
  const toRow = values['to-row'] !== '' ? parseIntArg(values['to-row'], NaN) : undefined;
  const px = values.x !== '' ? parseFloatArg(values.x, NaN) : undefined;
  const py = values.y !== '' ? parseFloatArg(values.y, NaN) : undefined;

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    // 1) 解析 item / activity
    const res = await runDmSnippet<{
      token: { id: string; name: string; actorType: string };
      candidates: TemplateCandidate[];
    }>(session, 'template', {
      op: 'resolve',
      tokenId,
      itemName: values.item,
      itemId: values['item-id'],
      activityId: values['activity-id'],
      activityKind: values['activity-kind']
    });

    const cands = Array.isArray(res.candidates) ? res.candidates : [];
    if (cands.length === 0) {
      console.log(
        `NO_ACTION_FOUND token=${tokenId} itemName='${values.item}' activityId='${values['activity-id']}' kind='${values['activity-kind']}'`
      );
      return 1;
    }
    if (cands.length > 1) {
      console.log(`MULTIPLE_ACTIONS token=${res.token.name} — 加 --activity-id 或 --activity-kind 精确选择:`);
      for (const c of cands) {
        console.log(
          `  ${c.itemName}/${c.activityName} [${c.type}] itemId=${c.itemId} activityId=${c.activityId} template=${c.tpl ?? ''} ${c.size ?? ''}ft x${c.count ?? ''}`
        );
      }
      return 2;
    }

    const cand = cands[0]!;
    const labelText = values.label || cand.itemName;

    let contractMode = '';
    let contractExec = '';
    try {
      const actions = await getCombatEngine(cfg).getDmTokenActions(cfg, tokenId, undefined, session);
      const taAct = actions.find((a) => a.activityId === cand.activityId && a.itemId === cand.itemId);
      if (taAct) {
        contractMode = String(taAct.inputContract?.mode ?? '');
        contractExec = String(taAct.inputContract?.execution ?? '');
      }
    } catch { /* ignore */ }

    console.log(
      `TEMPLATE-ACTION ${res.token.name} | ${cand.itemName}/${cand.activityName} | type=${cand.type} template=${cand.tpl ?? ''} ${cand.size ?? ''}ft x${cand.count ?? ''} contract=${contractMode}/${contractExec}`
    );
    if (!cand.tpl) {
      console.log(`NOT_A_TEMPLATE_ACTIVITY: ${cand.itemName}/${cand.activityName} 没有 template — 这类活动用 fvtt-dm action`);
      return 3;
    }

    // 2) 计算模板原点
    const pos = await runDmSnippet<{ x: number; y: number; how: string }>(session, 'template', {
      op: 'pos',
      tokenId,
      atTokenId: values['at-token'].trim(),
      x: px,
      y: py,
      toCol,
      toRow
    });
    console.log(`TEMPLATE-AT x=${Math.round(pos.x * 10) / 10} y=${Math.round(pos.y * 10) / 10} (${pos.how}) direction=${direction}`);

    if (values['dry-run']) {
      console.log('DRYRUN — 未执行、未掷骰、未扣账');
      return 0;
    }

    // 3) 预算预检
    if (values.cost !== 'none') {
      try {
        const b = await runDmSnippet<{ used: number; max: number }>(
          session,
          'action-helpers',
          {
            op: 'precheck',
            battleId: values['battle-id'].trim(),
            tokenId,
            kind: values.cost,
            amount: costAmount,
            force: values.force
          },
          { withLib: true }
        );
        console.log(`BUDGET ${values.cost} ${b.used}/${b.max} (+${costAmount})`);
      } catch (err) {
        console.log(`BUDGET_PRECHECK_FAILED: ${extractErrorMessage(err)}`);
        return 4;
      }
    }

    // 4) CDP 原生 Page.bringToFront（消除 Chrome 后台定时器节流）
    try {
      await session.bringToFront(5000);
    } catch { /* ignore if unsupported */ }

    // 5) 阶段 A：发起工作流
    try {
      await runDmSnippet(session, 'template', {
        op: 'start',
        tokenId,
        itemId: cand.itemId,
        activityId: cand.activityId
      });
    } catch (err) {
      console.log(`START_FAILED: ${extractErrorMessage(err)}`);
      return 1;
    }

    // 6) 轮询至 AwaitTemplate
    let probe: ProbeResult = { cardId: null, hasWf: false, state: null, suspended: false, pOutcome: 'pending' };
    let deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      probe = await runDmSnippet<ProbeResult>(session, 'template', { op: 'probe' });
      if (probe.state === 'AwaitTemplate' && probe.suspended) break;
      if (probe.state === 'Completed' || probe.state === 'Abort') break;
      await sleep(pollMs);
    }
    console.log(`WORKFLOW card=${probe.cardId ?? ''} state=${probe.state ?? ''} suspended=${String(probe.suspended)}`);
    if (probe.state !== 'AwaitTemplate') {
      console.log(`UNEXPECTED_STATE ${probe.state ?? ''} — 未放模板、未扣账；先读状态再决定（不要重放）`);
      return 5;
    }

    // 7) 阶段 B：代码放模板并交给 workflow
    try {
      const placed = await runDmSnippet<{ templateIds: string[]; targets: string[] }>(session, 'template', {
        op: 'place',
        atTokenId: values['at-token'].trim(),
        x: px,
        y: py,
        toCol,
        toRow,
        direction
      });
      console.log(`PLACED templates=${(placed.templateIds ?? []).length} targets=[${(placed.targets ?? []).join(', ')}]`);
    } catch (err) {
      console.log(`PLACE_FAILED: ${extractErrorMessage(err)} — 先回读世界状态（可能有模板/workflow 挂起），不要重放`);
      return 5;
    }

    // 8) 轮询至完成
    deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      probe = await runDmSnippet<ProbeResult>(session, 'template', { op: 'probe' });
      if (probe.state === 'Completed' || probe.state === 'Abort') break;
      await sleep(pollMs);
    }
    console.log(`WORKFLOW-FINAL state=${probe.state ?? ''} suspended=${String(probe.suspended)}`);

    // 9) 阶段 C：收集结果
    const r = await runDmSnippet<{
      state: string | null;
      completed: boolean;
      aborted: boolean;
      targets: string[];
      failedSaves: string[];
      hpChanges: Array<{ tokenId: string; name: string; before: number; after: number }>;
      slotBefore: Record<string, number> | null;
      slotAfter: Record<string, number> | null;
      pOutcome: string;
    }>(session, 'template', { op: 'collect', tokenId });

    console.log(`WORKFLOW state=${r.state ?? ''} completed=${String(r.completed)} p=${r.pOutcome}`);
    for (const c of r.hpChanges ?? []) {
      console.log(`  HP ${c.name} ${c.before}->${c.after}`);
    }
    if ((r.targets ?? []).length > 0) console.log(`  TARGETS ${r.targets.join(', ')}`);
    if ((r.failedSaves ?? []).length > 0) console.log(`  FAILED-SAVES ${r.failedSaves.join(', ')}`);
    if (r.slotBefore && r.slotAfter) {
      const diffs: string[] = [];
      for (const [k, v] of Object.entries(r.slotAfter)) {
        if (r.slotBefore[k] !== v) diffs.push(`${k} ${r.slotBefore[k]}->${v}`);
      }
      if (diffs.length > 0) console.log(`  SLOTS ${diffs.join(', ')}`);
    }

    if (!r.completed) {
      if (r.aborted) {
        console.log('ABORTED — 未完成结算');
        return 1;
      }
      console.log(`INCOMPLETE — 工作流仍停在 ${r.state ?? ''}；模板已放。禁止重放；先读状态与 workflow，再决定手动处理。`);
      return 5;
    }

    // 10) 记账本 + 同步 defeated
    const kind = values.cost === 'none' ? 'manual' : values.cost;
    const detailStr = `${values.detail} ${(r.hpChanges ?? []).map((x) => `${x.name} hp ${x.before}->${x.after}`).join('; ')}`
      .trim()
      .slice(0, 1000);
    const d2 = await runDmSnippet<{
      ledger: DeputyLedger;
      defeatSync?: Array<{ name: string; hp: number; defeated: boolean }>;
    }>(
      session,
      'action-helpers',
      {
        op: 'commit',
        battleId: values['battle-id'].trim(),
        tokenId,
        kind,
        amount: costAmount,
        label: labelText,
        detail: detailStr,
        force: values.force
      },
      { withLib: true }
    );
    saveLedgerMirror(cfg, d2.ledger);
    if ((d2.defeatSync ?? []).length > 0) {
      console.log(
        `DEFEAT-SYNC ${d2.defeatSync!.map((x) => `${x.name} hp=${x.hp} defeated=${String(x.defeated)}`).join('; ')}`
      );
    }
    console.log(values['full-ledger'] ? formatLedger(d2.ledger) : formatLedgerTokenLine(d2.ledger, tokenId));
    return 0;
  } finally {
    session.close();
  }
}
