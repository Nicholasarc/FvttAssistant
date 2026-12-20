import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getCombatEngine } from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { CliError, extractErrorMessage } from '../core/errors.ts';
import {
  loadDmConfig,
  loadJsonObjectFromFileOrInline,
  parseFloatArg,
  parseIntArg,
  splitListArg
} from './guards.ts';
import { formatLedger, formatLedgerTokenLine, saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSnippet } from './snippets.ts';

const VALID_COSTS = new Set(['none', 'action', 'bonus', 'reaction', 'legendary', 'lair', 'legendaryResistance']);
const VALID_ROLL_MODES = new Set(['', 'normal', 'advantage', 'disadvantage']);

interface ActionCandidate {
  itemId: string;
  itemName: string;
  activityId: string;
  activityName: string;
  type: string;
  activation: string | null;
}

interface ResolveResult {
  token: { id: string; name: string; actorType: string };
  candidates: ActionCandidate[];
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm action --token <id> [options]',
      '',
      '副 DM 单动作执行器（支持轮外 reaction / legendary / mythic / lair；成功后扣账并自动同步 NPC 0HP defeated）:',
      '  --battle-id <id>          战斗 ID（可选）',
      '  --token <id>              施放/行动 token ID（必需）',
      '  --item <name>             物品名（子串匹配）',
      '  --item-id <id>            物品 ID',
      '  --activity-id <id>        Activity ID',
      '  --activity-kind <kind>    Activity 类型（attack/save/utility/...）',
      '  --targets <id1,id2>       目标 token ID 列表（可重复或逗号分隔）',
      '  --spell-level <n>         施法环阶',
      '  --attack-roll-mode <m>    normal | advantage | disadvantage',
      '  --no-auto-attack-mode     关闭简化状态→攻击优劣势兜底判定',
      '  --input-file <path>       透传给 use-action 的额外 JSON 文件',
      '  --input-json <json>       透传给 use-action 的额外 JSON',
      '  --cost <kind>             none|action|bonus|reaction|legendary|lair|legendaryResistance',
      '  --cost-amount <n>         预算消耗数量（默认 1）',
      '  --force                   允许超预算放行',
      '  --record-only             仅记账不调引擎（传奇抗性自动走此模式）',
      '  --label <text>            账本标签',
      '  --detail <text>           账本详情',
      '  --dry-run                 只解析并检视，不执行不扣账',
      '  --full-ledger             落账后打印完整全员账本（默认仅打印当前行动者单行余量）',
      '  --timeout-ms <ms>         外部 use-action 超时（默认 120000）',
      '  --config <path>           指定配置文件路径'
    ].join('\n')
  );
}

export async function runActionCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'battle-id': { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      'item-id': { type: 'string', default: '' },
      'activity-id': { type: 'string', default: '' },
      'activity-kind': { type: 'string', default: '' },
      targets: { type: 'string', multiple: true },
      'spell-level': { type: 'string', default: '' },
      'attack-roll-mode': { type: 'string', default: '' },
      'no-auto-attack-mode': { type: 'boolean', default: false },
      'input-file': { type: 'string', default: '' },
      'input-json': { type: 'string', default: '' },
      cost: { type: 'string', default: 'none' },
      'cost-amount': { type: 'string', default: '1' },
      force: { type: 'boolean', default: false },
      'record-only': { type: 'boolean', default: false },
      label: { type: 'string', default: '' },
      detail: { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      'full-ledger': { type: 'boolean', default: false },
      'timeout-ms': { type: 'string', default: '120000' },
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
  if (!tokenId) throw new CliError('ACTION_BAD_ARGS', '需要 --token <id>', 2);
  if (!VALID_COSTS.has(values.cost)) throw new CliError('ACTION_BAD_ARGS', `非法 --cost: ${values.cost}`, 2);
  if (!VALID_ROLL_MODES.has(values['attack-roll-mode'])) {
    throw new CliError('ACTION_BAD_ARGS', `非法 --attack-roll-mode: ${values['attack-roll-mode']}`, 2);
  }

  const targets = splitListArg(values.targets);
  const costAmount = parseFloatArg(values['cost-amount'], 1);
  const timeoutMs = parseIntArg(values['timeout-ms'], 120000);
  const extraInput = loadJsonObjectFromFileOrInline<Record<string, unknown>>(
    values['input-file'],
    values['input-json'],
    'input'
  );

  const cfg = loadDmConfig(values.config);
  const engine = getCombatEngine(cfg);
  const session = new CdpSession(cfg);
  try {
    // 1) 纯记账路径（RecordOnly 或 legendaryResistance）
    if (values['record-only'] || values.cost === 'legendaryResistance') {
      const label = values.label || values.item || 'manual';
      const ledgerKind = values.cost === 'none' ? 'manual' : values.cost;
      const d = await runDmSnippet<{ ledger: DeputyLedger }>(
        session,
        'action-helpers',
        {
          op: 'recordOnly',
          battleId: values['battle-id'].trim(),
          tokenId,
          kind: ledgerKind,
          amount: costAmount,
          label,
          detail: values.detail,
          force: values.force
        },
        { withLib: true }
      );
      saveLedgerMirror(cfg, d.ledger);
      console.log(`RECORDED [${ledgerKind}] ${label}`);
      console.log(values['full-ledger'] ? formatLedger(d.ledger) : formatLedgerTokenLine(d.ledger, tokenId));
      return 0;
    }

    // 2) 解析 item / activity
    const res = await runDmSnippet<ResolveResult>(
      session,
      'action-helpers',
      {
        op: 'resolve',
        tokenId,
        itemName: values.item,
        itemId: values['item-id'],
        activityId: values['activity-id'],
        activityKind: values['activity-kind']
      },
      { withLib: true }
    );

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
          `  ${c.itemName}/${c.activityName} [${c.type}] itemId=${c.itemId} activityId=${c.activityId} activation=${c.activation ?? ''}`
        );
      }
      return 2;
    }

    const cand = cands[0]!;
    const labelText = values.label || cand.itemName;

    // 3) token-actions 校验 inputContract
    let contractMode = '';
    let contractExec = '';
    let effAct = cand.activation ?? '';
    try {
      const actions = await engine.getDmTokenActions(cfg, tokenId, undefined, session);
      const taAct = actions.find((a) => a.activityId === cand.activityId && a.itemId === cand.itemId);
      if (!taAct) {
        console.log('WARN: token-actions 未找到该 activity，跳过 contract 检查');
      } else {
        contractMode = String(taAct.inputContract?.mode ?? '');
        contractExec = String(taAct.inputContract?.execution ?? '');
        if (taAct.activation) effAct = String(taAct.activation);
      }
    } catch {
      console.log('WARN: token-actions 查询失败，跳过 contract 检查');
    }

    if (contractMode === 'unsupported') {
      console.log(
        `REFUSED unsupported contract: ${cand.itemName}/${cand.activityName} → 手动结算后用 --record-only --cost <kind> 记账`
      );
      return 3;
    }
    if (contractMode === 'placed-template' || contractExec === 'wait-for-human') {
      console.log(
        `REFUSED placed-template/wait-for-human: ${cand.itemName}/${cand.activityName} → 优先用 fvtt-dm template（midi 自动结算），或 fvtt-dm aoe 手动兜底`
      );
      return 3;
    }

    console.log(
      `ACTION ${res.token.name} | ${cand.itemName}/${cand.activityName} | type=${cand.type} activation=${effAct} mode=${contractMode} exec=${contractExec}`
    );

    // 4) 简化状态 → attackRollMode 兜底
    let attackRollMode = values['attack-roll-mode'];
    const hasExplicitMode = !!(extraInput && 'attackRollMode' in extraInput);
    if (
      cand.type === 'attack' &&
      !values['no-auto-attack-mode'] &&
      !attackRollMode &&
      !hasExplicitMode &&
      targets.length > 0
    ) {
      const cond = await runDmSnippet<{ attacker: string[]; target: string[]; dist: number; targetName: string }>(
        session,
        'action-helpers',
        { op: 'cond', tokenId, targetId: targets[0] },
        { withLib: true }
      );
      const adv: string[] = [];
      const dis: string[] = [];
      const warns: string[] = [];

      for (const s of cond.attacker ?? []) {
        if (s === 'poisoned' || s === 'blinded' || s === 'restrained' || s === 'prone') dis.push(`attacker ${s}`);
        if (s === 'paralyzed' || s === 'stunned' || s === 'unconscious' || s === 'incapacitated') {
          warns.push(`attacker ${s}: cannot act!`);
        }
      }
      for (const s of cond.target ?? []) {
        if (['blinded', 'paralyzed', 'petrified', 'restrained', 'stunned', 'unconscious'].includes(s)) {
          adv.push(`target ${s}`);
        } else if (s === 'prone') {
          if (Number(cond.dist) <= 5.01) adv.push('target prone (within 5ft)');
          else dis.push('target prone (>5ft)');
        }
      }
      if (warns.length) console.log(`  WARN ${warns.join(' ')}`);
      if (adv.length && dis.length) {
        console.log(`AUTO-ATTACK-MODE normal (cancel) adv[${adv.join(', ')}] dis[${dis.join(', ')}]`);
      } else if (adv.length) {
        attackRollMode = 'advantage';
        console.log(`AUTO-ATTACK-MODE advantage: ${adv.join(', ')}`);
      } else if (dis.length) {
        attackRollMode = 'disadvantage';
        console.log(`AUTO-ATTACK-MODE disadvantage: ${dis.join(', ')}`);
      }
    }
    if (attackRollMode && attackRollMode !== 'normal') {
      console.log(`ATTACK-ROLL-MODE ${attackRollMode}`);
    }

    if (values['dry-run']) {
      console.log('DRYRUN — 未执行、未扣账');
      return 0;
    }

    // 5) 预算预检（不扣）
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

    // 6) 组装并委托 use-action
    const argsObj: Record<string, unknown> = {
      sourceTokenId: tokenId,
      itemId: cand.itemId,
      activityId: cand.activityId
    };
    if (targets.length > 0) argsObj.targetSpec = { mode: 'tokens', tokenIds: targets };
    if (values['spell-level']) argsObj.spellLevel = parseIntArg(values['spell-level'], 1);
    if (attackRollMode && attackRollMode !== 'normal') argsObj.attackRollMode = attackRollMode;
    if (extraInput) {
      for (const [k, v] of Object.entries(extraInput)) argsObj[k] = v;
    }

    const r = await engine.useDmAction(cfg, argsObj, timeoutMs, session);
    const receiptPath = path.join(cfg.stateDir, 'last-deputy-action.json');
    try {
      fs.writeFileSync(receiptPath, r.raw, 'utf8');
    } catch { /* ignore */ }

    if (!r.ok) {
      console.log(`FAIL ${r.error?.code ?? 'ERROR'}: ${r.error?.message ?? ''}`);
      return 1;
    }

    const d = r.data ?? {};
    const status = String(d.status ?? '');
    const atk = d.attack ?? null;
    const dmg = (d.damageRolled ?? []).map((x) => `${x.formula ?? ''}=${x.total ?? ''}`);
    const slotParts = Object.entries(d.slotDiffs ?? {}).map(([k, v]) => `${k} ${v.before}->${v.after}`);
    const parts = (d.tokenDiffs ?? []).map((x) => {
      let s = `${x.name ?? ''} hp ${x.hpBefore ?? '?'}->${x.hpAfter ?? '?'}`;
      if ((x.tempHpBefore ?? 0) !== 0 || (x.tempHpAfter ?? 0) !== 0) {
        s += ` temp ${x.tempHpBefore ?? 0}->${x.tempHpAfter ?? 0}`;
      }
      if ((x.statusesAdded ?? []).length > 0) s += ` +[${x.statusesAdded!.join(',')}]`;
      if ((x.statusesRemoved ?? []).length > 0) s += ` -[${x.statusesRemoved!.join(',')}]`;
      return s;
    });

    let line = `USE ${cand.itemName} -> ${status}`;
    if (atk) {
      const atkBits: string[] = [];
      if (atk.d20 != null) atkBits.push(`d20=${String(atk.d20)}`);
      if (atk.total != null) atkBits.push(`total=${atk.total}`);
      if (atk.mode === 'adv') atkBits.push('[ADV]');
      else if (atk.mode === 'dis') atkBits.push('[DIS]');
      if (atk.isHit != null) atkBits.push(`hit=${String(atk.isHit)}`);
      if (atk.isCritical != null) atkBits.push(`crit=${String(atk.isCritical)}`);
      if (atk.isFumble === true) atkBits.push('fumble=true');
      if (atkBits.length) line += ` | ${atkBits.join(' ')}`;
    }
    if ((d.failedSaves ?? []).length > 0 || (d.savedTargets ?? []).length > 0) {
      const saveBits: string[] = [];
      if ((d.failedSaves ?? []).length > 0) saveBits.push(`fail=[${d.failedSaves!.join(',')}]`);
      if ((d.savedTargets ?? []).length > 0) saveBits.push(`pass=[${d.savedTargets!.join(',')}]`);
      line += ` | save: ${saveBits.join(' ')}`;
    }
    if (dmg.length && atk?.isHit !== false) line += ` | dmg: ${dmg.join(', ')}`;
    if (parts.length) line += ` | ${parts.join('; ')}`;
    if (slotParts.length) line += ` | slots: ${slotParts.join(', ')}`;
    console.log(line);

    if (atk?.isCritical === true && (d.damageRolled ?? []).some((x) => x.isCritical === false)) {
      console.log('WARN CRIT_DAMAGE_FLAG_FALSE: 攻击为重击(isCritical=true)，但伤害掷骰未带重击标记，请核对 Midi-QOL 重击设置与伤害公式');
    }

    // 7) 落账本 + 同步 NPC defeated
    if (status === 'completed') {
      const kind = values.cost === 'none' ? 'manual' : values.cost;
      const detailStr = `${values.detail} ${parts.join('; ')} ${dmg.join(', ')}`.trim().slice(0, 1000);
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
    }

    if (status === 'indeterminate' || status === 'partial') {
      const d2 = await runDmSnippet<{ ledger: DeputyLedger }>(
        session,
        'action-helpers',
        {
          op: 'indeterminate',
          battleId: values['battle-id'].trim(),
          tokenId,
          label: labelText,
          detail: `use-action returned ${status} — DO NOT REPLAY; reconcile from state`
        },
        { withLib: true }
      );
      saveLedgerMirror(cfg, d2.ledger);
      for (const dlg of d.dialogs ?? []) {
        const btnStr = (dlg.buttons ?? []).map((b) => `[${b.index}] "${b.label}"`).join(' | ');
        console.log(`DIALOG id=${dlg.id} title="${dlg.title}" buttons=[${btnStr}]`);
        if (dlg.text) console.log(`  text: ${dlg.text}`);
      }
      console.log(`INDETERMINATE — 状态不确定，禁止重放；若为反应/豁免弹窗请先处理（授权代操可用 fvtt-dm dialog click）后再回读 state --brief（收据 ${receiptPath}）`);
      return 5;
    }

    console.log(`NON_COMPLETED status=${status} — 未扣账`);
    return 1;
  } finally {
    session.close();
  }
}
