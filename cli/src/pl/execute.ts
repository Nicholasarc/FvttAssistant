import { parseArgs } from 'node:util';
import {
  getCombatEngine,
  type CombatAction,
  type CombatExecuteTurnAction
} from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError, extractErrorMessage } from '../core/errors.ts';
import type { LiveSnapshot } from './recommend.ts';
import { runPlSnippet } from './snippets.ts';
import { getBattleActionsCached, loadRecommendation, saveReceipt, saveRecommendation } from './state.ts';

function parseIntArg(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export async function runExecuteCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'rec-id': { type: 'string', default: '' },
      option: { type: 'string', default: '' },
      confirm: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'timeout-ms': { type: 'string', default: '120000' },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log(
      '用法: fvtt-pl execute --rec-id <r-xxxx> --option <A> [--confirm | --dry-run] [--timeout-ms 120000]'
    );
    return 0;
  }

  const recId = values['rec-id'].trim();
  const optionId = values.option.trim();
  if (!recId) throw new CliError('PL_BAD_RECID', '请提供 --rec-id <r-xxxx>。');
  if (!optionId) throw new CliError('PL_OPTION_REQUIRED', '请提供 --option <选项>。');
  const timeoutMs = parseIntArg(values['timeout-ms'], 120000);

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const engine = getCombatEngine(cfg);
  const { rec } = loadRecommendation(cfg, recId);
  const saveRec = () => saveRecommendation(cfg, rec, false);

  const session = new CdpSession(cfg);
  try {
    const live = await runPlSnippet<LiveSnapshot>(session, 'live');
    if (live?.ready !== true) {
      throw new CliError('FOUNDRY_NOT_READY', 'Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。');
    }

    if (String(rec.userId) !== String(live.userId)) {
      throw new CliError('PL_REC_OTHER_USER', '这份推荐属于另一个账号，拒绝执行。');
    }

    switch (rec.status) {
      case 'executed':
        console.log(`PL_EXEC CONSUMED rec=${recId} 已经执行过（${rec.status}）；不会重复执行。`);
        return 4;
      case 'executing':
        console.log(`PL_EXEC INDETERMINATE rec=${recId} 上次执行停在 executing；禁止重放，先 fvtt-pl status 重读状态并核对。`);
        return 5;
      case 'indeterminate':
        console.log(`PL_EXEC INDETERMINATE rec=${recId} 上次执行结果不确定；禁止重放，先重读状态。`);
        return 5;
      case 'stale':
        console.log(`PL_EXEC STALE rec=${recId} 推荐已因回合变化作废；请重新推荐。`);
        return 4;
      case 'expired':
        console.log(`PL_EXEC EXPIRED rec=${recId} 推荐已过期；请重新推荐。`);
        return 4;
      case 'failed':
        console.log(`PL_EXEC FAILED rec=${recId} 上次执行被拒绝/失败（未生效）；请重新推荐。`);
        return 4;
      case 'issued':
        break;
      default:
        throw new CliError('PL_REC_BAD_STATUS', String(rec.status));
    }

    if (!rec.battleId || !rec.tokenId) {
      throw new CliError('PL_REC_INVALID', '推荐缺少 battleId 或 tokenId。');
    }

    const expiresMs = Date.parse(String(rec.expiresAt));
    if (Number.isFinite(expiresMs) && expiresMs < Date.now()) {
      rec.status = 'expired';
      saveRec();
      console.log(`PL_EXEC EXPIRED rec=${recId} 推荐已过期；请重新推荐。`);
      return 4;
    }

    const opt = (rec.options ?? []).find((o) => o.id === optionId);
    if (!opt) {
      const available = (rec.options ?? []).map((o) => o.id).join(',');
      throw new CliError('PL_OPTION_NOT_FOUND', `选项 '${optionId}' 不存在；可用: ${available}`);
    }
    if (opt.executable !== true) {
      console.log(`PL_EXEC MANUAL option=${optionId} 该选项标记为不可一键执行（需玩家手动操作）。${opt.manual ?? ''}`);
      return 4;
    }
    const ops = opt.ops ?? [];
    if (ops.length < 1) {
      throw new CliError('PL_REC_INVALID', '选项没有 ops。');
    }

    let staleReason = '';
    if (!live.battleId) staleReason = 'combat-ended';
    else if (String(live.battleId) !== String(rec.battleId)) staleReason = 'battle-changed';
    else if (live.activeIsMine !== true) staleReason = 'not-my-turn';
    else if (
      Number(live.round) !== Number(rec.round) ||
      Number(live.turnIndex) !== Number(rec.turnIndex) ||
      String(live.activeTokenId ?? '') !== String(rec.tokenId)
    ) {
      staleReason = `turn-changed active=${live.activeTokenId} R${live.round}i${live.turnIndex} expected=${rec.tokenId} R${rec.round}i${rec.turnIndex}`;
    }

    if (staleReason) {
      rec.status = 'stale';
      rec.staleReason = staleReason;
      saveRec();
      console.log(`PL_EXEC STALE rec=${recId} 推荐已作废（${staleReason}）。请重读 fvtt-pl status 并重新推荐。`);
      return 4;
    }

    const turn = await engine.getPlTurnContext(cfg, undefined, session);
    if (
      turn.ended ||
      String(turn.turn?.tokenId ?? '') !== String(rec.tokenId) ||
      Number(turn.turn?.round) !== Number(rec.round) ||
      Number(turn.turn?.index) !== Number(rec.turnIndex)
    ) {
      rec.status = 'stale';
      rec.staleReason = 'turn-context changed';
      saveRec();
      console.log(`PL_EXEC STALE rec=${recId} 实时回合与推荐不一致，请重新推荐。`);
      return 4;
    }

    const availSet = new Set((turn.actor?.availableActionIds ?? []).map(String));
    const sceneIdSet = new Set((live.sceneTokens ?? []).map((t) => String(t.tokenId)));
    const names = new Map<string, string>();
    for (const t of live.sceneTokens ?? []) {
      names.set(String(t.tokenId), String(t.name ?? ''));
    }

    const loadActionInfo = async (refresh: boolean) => {
      const bc = await getBattleActionsCached(cfg, rec.battleId, [rec.tokenId], refresh, undefined, session);
      const myCb = bc.combatants.find((c) => String(c.tokenId) === String(rec.tokenId));
      const info = new Map<string, CombatAction>();
      if (myCb) {
        for (const a of myCb.actions ?? []) info.set(String(a.id), a);
      }
      return { info, fromCache: bc.fromCache };
    };

    let actRes = await loadActionInfo(false);
    let actionInfo = actRes.info;
    if (actRes.fromCache && ops.some((op) => !actionInfo.has(String(op.actionId)))) {
      actionInfo = (await loadActionInfo(true)).info;
    }

    const planLines: string[] = [];
    let idx = 0;
    for (const op of ops) {
      idx += 1;
      const aid = String(op.actionId);
      if (!availSet.has(aid)) {
        rec.status = 'stale';
        rec.staleReason = `action unavailable ${aid}`;
        saveRec();
        console.log(`PL_EXEC STALE rec=${recId} op#${idx} 的 actionId 已不可用: ${aid}（请重新推荐）`);
        return 4;
      }
      const ai = actionInfo.get(aid);
      if (!ai || ai.input?.supported !== true || ai.input?.execution !== 'immediate') {
        rec.status = 'stale';
        rec.staleReason = `action not immediate ${aid}`;
        saveRec();
        console.log(`PL_EXEC STALE rec=${recId} op#${idx} 不再是可一键执行的 immediate 动作: ${aid}`);
        return 4;
      }
      for (const t of op.targetTokenIds ?? []) {
        if (!t || !sceneIdSet.has(String(t))) {
          rec.status = 'stale';
          rec.staleReason = `target gone ${t}`;
          saveRec();
          console.log(`PL_EXEC STALE rec=${recId} op#${idx} 的目标 token 已不在场景: ${t}`);
          return 4;
        }
      }
      const tgt = (op.targetTokenIds ?? []).map((t) => {
        const n = names.get(String(t));
        return n ? `${n} [${t}]` : String(t);
      });
      const inp = op.input ? JSON.stringify(op.input) : '{}';
      planLines.push(`  OP ${idx}: action=${aid} "${ai.name}" targets=[${tgt.join(', ')}] input=${inp}`);
    }

    console.log(
      `PL_EXEC PLAN rec=${recId} option=${opt.id} label="${opt.label}" battle=${rec.battleId} R${rec.round} i${rec.turnIndex} token=${rec.tokenId} name="${rec.activeName}" ops=${ops.length}`
    );
    for (const line of planLines) console.log(line);

    if (live.activeHp && live.activeHp.value != null && Number(live.activeHp.value) <= 0) {
      console.log(`PL_WARN_ZERO_HP 当前角色 HP=${live.activeHp.value}，请先核对死亡豁免或倒地状态。`);
    }
    if ((live.openDialogs ?? []).length > 0) {
      console.log(
        `PL_WARN_DIALOGS 页面存在待处理弹窗: ${live.openDialogs.join(', ')}（建议先处理弹窗，否则 execute-turn 可能超时）`
      );
    }

    if (values['dry-run']) {
      console.log('PL_EXEC DRYRUN 仅预检，未写入世界。');
      return 0;
    }
    if (!values.confirm) {
      console.log('PL_EXEC NEEDS_CONFIRM 尚未执行任何动作。把方案给玩家看；玩家明确同意后加 --confirm 重跑。');
      return 3;
    }

    // ---- 写入执行（全程 advance=false，不可重放） ----
    rec.status = 'executing';
    rec.startedAt = new Date().toISOString();
    saveRec();

    const before = {
      battleId: live.battleId,
      round: live.round,
      turnIndex: live.turnIndex,
      activeTokenId: live.activeTokenId,
      activeHp: live.activeHp,
      resources: live.resources,
      targetsHp: (live.sceneTokens ?? []).map((t) => ({
        tokenId: t.tokenId,
        name: t.name,
        observable: t.observable,
        hp: t.hp,
        barPct: t.barPct,
        defeated: t.defeated
      }))
    };

    const results: Array<Record<string, unknown>> = [];
    let failed = false;
    let uncertain = false;
    let failMsg = '';
    let completedOps = 0;

    for (let i = 0; i < ops.length; i += 1) {
      const opNum = i + 1;
      const op = ops[i]!;
      const spec: CombatExecuteTurnAction = {
        actionId: String(op.actionId),
        targetTokenIds: (op.targetTokenIds ?? []).map(String),
        ...(op.input ? { input: op.input } : {})
      };

      let resp: Record<string, unknown> | null = null;
      let errMsg: string | null = null;
      try {
        resp = await engine.executePlTurn(cfg, [spec], timeoutMs, session);
      } catch (err) {
        errMsg = extractErrorMessage(err);
      }

      if (errMsg) {
        uncertain = true;
        failMsg = `op#${opNum} CLI/transport error: ${errMsg}`;
        results.push({ op: opNum, actionId: spec.actionId, status: 'transport-error', message: errMsg });
        break;
      }

      const status = typeof resp?.status === 'string' && resp.status ? resp.status : 'unknown';
      results.push({ op: opNum, actionId: spec.actionId, status, response: resp });

      if (status === 'completed') {
        completedOps += 1;
        continue;
      }

      const msg =
        typeof resp?.message === 'string' && resp.message
          ? resp.message
          : typeof resp?.code === 'string' && resp.code
            ? resp.code
            : '';

      if (status === 'partial' || status === 'indeterminate' || status === 'unknown' || completedOps > 0) {
        uncertain = true;
        const partNote =
          completedOps > 0 && status !== 'partial' && status !== 'indeterminate' && status !== 'unknown'
            ? ` (前 ${completedOps} 个 op 已生效，属部分执行，勿重放整份推荐)`
            : '';
        failMsg = `op#${opNum} status=${status} ${msg}${partNote}`;
      } else {
        failed = true;
        failMsg = `op#${opNum} status=${status} ${msg}`;
      }
      break;
    }

    let post: LiveSnapshot | null = null;
    try {
      post = await runPlSnippet<LiveSnapshot>(session, 'live');
    } catch {
      post = null;
    }

    const finishedAt = new Date().toISOString();
    if (uncertain) {
      rec.status = 'indeterminate';
      rec.finishedAt = finishedAt;
      rec.message = failMsg;
    } else if (failed) {
      rec.status = 'failed';
      rec.finishedAt = finishedAt;
      rec.message = failMsg;
    } else {
      rec.status = 'executed';
      rec.finishedAt = finishedAt;
      rec.message = '';
    }
    saveRec();

    const receipt = {
      kind: 'pl-exec',
      recId,
      option: opt.id,
      label: opt.label,
      userId: live.userId,
      userName: live.userName,
      at: finishedAt,
      recStatus: rec.status,
      failMsg,
      before,
      results,
      after: post
    };
    const receiptPath = saveReceipt(cfg, `${recId}.json`, receipt);
    rec.receiptPath = receiptPath;
    saveRec();

    if (!uncertain && !failed) {
      console.log(`PL_EXEC DONE rec=${recId} option=${opt.id} ops=${ops.length}`);
    } else if (uncertain) {
      console.log(
        `PL_EXEC STOP-INDETERMINATE rec=${recId} ${failMsg} —— 已停止并记录；禁止重放，先 fvtt-pl status 重读状态并核对。`
      );
    } else {
      console.log(`PL_EXEC REJECTED rec=${recId} ${failMsg} —— 被拒绝（未生效/未完成）；请重读状态后重新推荐。`);
    }

    if (post) {
      const act = post.activeTokenId
        ? `"${post.activeName ?? ''}" [${post.activeTokenId}] mine=${post.activeIsMine ? 'yes' : 'no'}`
        : 'none';
      console.log(`PL AFTER battle=${post.battleId ?? ''} R${post.round ?? ''} i${post.turnIndex ?? ''} active=${act}`);

      const beforeByTok = new Map(before.targetsHp.map((b) => [b.tokenId, b]));
      for (const t of post.sceneTokens ?? []) {
        const bt = beforeByTok.get(t.tokenId);
        const defSuffix = t.defeated ? ' DEFEATED' : '';
        if (t.observable && t.hp) {
          const prev = bt?.hp?.value ?? '?';
          const tmp = Number(t.hp.temp ?? 0) > 0 ? `+${t.hp.temp}` : '';
          console.log(`  HP ${t.name ?? ''} [${t.tokenId}]: ${prev}->${t.hp.value ?? ''}/${t.hp.max ?? ''}${tmp}${defSuffix}`);
        } else if (t.barPct != null) {
          const prevBar = bt?.barPct != null ? `~${bt.barPct}%` : '?';
          console.log(`  BAR ${t.name ?? ''} [${t.tokenId}]: ${prevBar}->~${t.barPct}%${defSuffix}`);
        } else {
          console.log(`  TARGET ${t.name ?? ''} [${t.tokenId}]: hp=hidden${defSuffix}`);
        }
      }

      if (post.activeHp) {
        const sp = Object.entries(post.resources?.spells ?? {}).map(([k, v]) => `${k}=${v.value}/${v.max}`);
        const rs = Object.entries(post.resources?.resources ?? {}).map(([k, v]) => `${k}(${v.label})=${v.value}/${v.max}`);
        const iu = (post.resources?.itemUses ?? []).filter((u) => u && u.max).map((u) => `${u.name}=${u.value}/${u.max}`);
        const conc = post.resources?.concentration || '-';
        const iuPart = iu.length ? ` uses=[${iu.join(', ')}]` : '';
        console.log(
          `PL ME hp=${post.activeHp.value ?? ''}/${post.activeHp.max ?? ''} temp=${post.activeHp.temp ?? 0} spells=[${sp.join(' ')}] res=[${rs.join(' ')}]${iuPart} conc=${conc}`
        );
      }
    }

    console.log(`RECEIPT ${receiptPath}`);
    if (uncertain) return 5;
    if (failed) return 1;
    return 0;
  } finally {
    session.close();
  }
}
