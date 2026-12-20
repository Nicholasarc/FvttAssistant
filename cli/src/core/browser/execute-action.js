// Native Foundry 13 / dnd5e 5.3.3 / Midi-QOL 13 single-action execution script.
// Supports both DM (use-action / execute-turn) and PL (execute-turn, hard-locked advance=false).
const plMode = arg?.plMode === true;
C.assertReady();
C.assertMode(plMode);

const targetTokenIds = Array.isArray(arg?.targetTokenIds) ? arg.targetTokenIds.map(String).filter(Boolean) : [];
const attackRollMode = String(arg?.attackRollMode ?? '').trim().toLowerCase();
const attackMode = String(arg?.attackMode ?? '').trim();
const rawSpellLevel = arg?.spellLevel;
const timeoutMs = Math.max(500, Number(arg?.timeoutMs ?? 90000));
const pollMs = Math.max(20, Math.min(500, Number(arg?.pollMs ?? 150)));
const dialogGraceMs = Math.max(50, Number(arg?.dialogGraceMs ?? 1500));
const settleGraceMs = Math.max(20, Number(arg?.settleGraceMs ?? 120));

function reject(code, message) {
  return {
    ok: false,
    status: 'rejected',
    code,
    message,
    damageRolled: [],
    tokenDiffs: [],
    slotDiffs: {},
    workflowState: null
  };
}

// 1) Resolve source token & enforce mode/ownership guards
const activeCombat = C.getActiveCombat();
let sourceTokenId = arg?.sourceTokenId ? String(arg.sourceTokenId) : '';
if (!sourceTokenId) {
  if (!activeCombat || activeCombat.started !== true || !activeCombat.combatant?.tokenId) {
    return reject('NO_ACTIVE_COMBAT', '当前没有进行中的战斗或活动回合。');
  }
  sourceTokenId = String(activeCombat.combatant.tokenId);
}

const sourceDoc = C.getTokenDoc(sourceTokenId);
if (!sourceDoc || (plMode && sourceDoc.hidden === true)) {
  return reject('TOKEN_NOT_FOUND', `找不到行动棋子: ${sourceTokenId}`);
}
const actor = C.getTokenActor(sourceDoc);
if (!actor) {
  return reject('ACTOR_NOT_FOUND', `棋子缺少关联 Actor: ${sourceTokenId}`);
}

if (plMode) {
  if (actor.isOwner !== true) {
    return reject('PL_NOT_OWNER', `您不是 ${sourceDoc.name ?? sourceTokenId} 的拥有者。`);
  }
  if (!activeCombat || activeCombat.started !== true || String(activeCombat.combatant?.tokenId ?? '') !== sourceTokenId) {
    return reject('PL_NOT_MY_TURN', '现在不是该角色的回合。');
  }
}

// 2) Pre-flight blocking dialog guard (avoid stacking dialogs)
const preDialogs = C.findBlockingDialogs();
if (preDialogs.length > 0) {
  return reject('RESOLVE_DIALOG', `页面存在待处理弹窗，请先处理后再执行: ${preDialogs.map((d) => d.title).join(', ')}`);
}

// 3) Resolve item & activity
const { item, actWrap } = C.resolveItemAndActivity(actor, {
  actionId: arg?.actionId,
  itemId: arg?.itemId,
  activityId: arg?.activityId
});
if (!item || !actWrap) {
  return reject('ACTION_NOT_FOUND', `未找到指定动作: actionId=${arg?.actionId ?? ''} itemId=${arg?.itemId ?? ''} activityId=${arg?.activityId ?? ''}`);
}

const actionEntry = C.buildActionEntry(actor, item, actWrap);
if (actionEntry.input.supported !== true || actionEntry.input.mode === 'placed-template' || actionEntry.input.execution === 'wait-for-human') {
  return reject(
    'ACTION_NOT_IMMEDIATE',
    `${actionEntry.itemName}/${actionEntry.activityName} 为 ${actionEntry.input.mode}/${actionEntry.input.execution}，不能直接一键执行。`
  );
}

// 4) Validate spell slot if casting a leveled spell
let spellSlotKey = null;
if (rawSpellLevel !== undefined && rawSpellLevel !== null && rawSpellLevel !== '') {
  if (String(rawSpellLevel).toLowerCase() === 'pact') {
    spellSlotKey = 'pact';
  } else {
    const lvl = Number.parseInt(String(rawSpellLevel), 10);
    if (!Number.isFinite(lvl) || lvl < 1 || lvl > 9) {
      return reject('INVALID_SPELL_LEVEL', `非法施法环阶: ${String(rawSpellLevel)}`);
    }
    spellSlotKey = `spell${lvl}`;
  }
  const { map: slotsMap, hasAnySlots } = C.getSpellSlots(actor);
  if (hasAnySlots) {
    const slotObj = slotsMap[spellSlotKey];
    if (!slotObj || slotObj.value <= 0) {
      return reject('NO_SPELL_SLOT', `目标环阶 ${spellSlotKey} 已无可用法术位。`);
    }
  }
} else if (actionEntry.slotAvailable === false) {
  return reject('NO_SPELL_SLOT', `${actionEntry.itemName} 所需环阶已无可用法术位。`);
}

// 5) Validate targets
for (const tid of targetTokenIds) {
  const td = C.getTokenDoc(tid);
  if (!td || (plMode && td.hidden === true)) {
    return reject('TARGET_NOT_FOUND', `目标棋子不存在或不可见: ${tid}`);
  }
}
if (plMode && targetTokenIds.length === 0 && (actionEntry.input.required || []).includes('targetTokenIds')) {
  return reject('TARGETS_REQUIRED', `${actionEntry.name} 需要至少一个目标棋子。`);
}

// 6) Snapshot before state (for tokenDiffs, slotDiffs, message tracking)
const beforeMsgIds = new Set(C.toList(game.messages).map((m) => String(m?.id ?? '')));
const beforeDialogIds = new Set(preDialogs.map((d) => d.id));
const beforeTokens = new Map();
for (const td of C.getSceneTokenDocs()) {
  if (!td || (plMode && td.hidden === true)) continue;
  const a = C.getTokenActor(td);
  if (!a) continue;
  const observable = !plMode || C.canPlObserve(a);
  if (!observable) continue;
  const hp = a.system?.attributes?.hp ?? {};
  const statuses = a.statuses instanceof Set ? Array.from(a.statuses) : Array.from(a.statuses ?? []);
  beforeTokens.set(String(td.id), {
    name: String(td.name ?? a.name ?? td.id),
    hp: Number(hp.value ?? 0),
    temp: Number(hp.temp ?? 0),
    statuses
  });
}
const beforeSlots = C.getSpellSlots(actor).map;

// 7) Apply targets via Foundry v13 Token#setTarget (or legacy updateTokenTargets)
C.setUserTargets(targetTokenIds);

// 8) Build dnd5e 5.3.3 + Midi-QOL 13 usage payload and dispatch
const wfo = {
  targetConfirmation: 'never',
  autoRollAttack: true,
  autoRollDamage: 'always',
  fastForwardAttack: true,
  fastForwardDamage: true,
  forceCompletion: true
};
if (attackRollMode === 'advantage') {
  wfo.advantage = true;
} else if (attackRollMode === 'disadvantage') {
  wfo.disadvantage = true;
}

const midiOptions = {
  workflowOptions: wfo,
  fastForward: true,
  fastForwardAttack: true,
  fastForwardDamage: true,
  targetConfirmation: 'never'
};
if (attackRollMode === 'advantage') midiOptions.advantage = true;
if (attackRollMode === 'disadvantage') midiOptions.disadvantage = true;

const usage = {
  create: { measuredTemplate: false },
  midiOptions
};
if (spellSlotKey) {
  usage.spell = { slot: spellSlotKey };
}

const liveAct = actWrap.live;
if (typeof liveAct?.use !== 'function' && typeof item?.use !== 'function') {
  return reject('ACTIVITY_USE_UNAVAILABLE', `${actionEntry.itemName}/${actionEntry.activityName} 缺少 use() 方法。`);
}

let useSettled = false;
let settledAt = 0;
let useResult = null;
let useError = null;
let preRollHookId = null;

// When caller explicitly chooses an attackMode (e.g. 'thrown' | 'oneHanded' | 'twoHanded'),
// bind a narrowly scoped preRollAttack hook so Midi-QOL does not pause on AttackRollConfigurationDialog.
if (attackMode && typeof Hooks !== 'undefined' && typeof Hooks?.on === 'function') {
  preRollHookId = Hooks.on('dnd5e.preRollAttack', (rollConfig, dialogConfig) => {
    const subj = rollConfig?.subject;
    const subjItem = subj?.item;
    if (subjItem && String(subjItem.id) === String(item.id) && String(subjItem.actor?.id ?? '') === String(actor.id)) {
      rollConfig.attackMode = attackMode;
      if (dialogConfig && typeof dialogConfig === 'object') {
        dialogConfig.configure = false;
      }
    }
  });
}

try {
  const rawPromise = typeof liveAct?.use === 'function'
    ? liveAct.use(usage, { configure: false }, { create: true })
    : item.use(usage, { configure: false }, { create: true });
  Promise.resolve(rawPromise)
    .then((res) => {
      useResult = res;
      useSettled = true;
      settledAt = Date.now();
    })
    .catch((err) => {
      useError = err?.message ?? String(err);
      useSettled = true;
      settledAt = Date.now();
    });
} catch (err) {
  useError = err?.message ?? String(err);
  useSettled = true;
  settledAt = Date.now();
}

function getNewMessages() {
  return C.toList(game.messages).filter((m) => m && !beforeMsgIds.has(String(m.id ?? '')));
}

function findWorkflow() {
  if (useResult && typeof useResult === 'object') {
    if ('currentAction' in useResult || 'WorkflowState_Completed' in useResult) return useResult;
    if (useResult.workflow && typeof useResult.workflow === 'object') return useResult.workflow;
  }
  if (typeof MidiQOL !== 'undefined' && MidiQOL?.Workflow) {
    const newMsgs = getNewMessages();
    for (let i = newMsgs.length - 1; i >= 0; i--) {
      const mid = String(newMsgs[i].id ?? '');
      if (!mid) continue;
      try {
        const direct = MidiQOL.Workflow.getWorkflow?.('ChatMessage.' + mid);
        if (direct) return direct;
      } catch { /* ignore */ }
    }
    const wfMap = MidiQOL.Workflow.workflows;
    if (wfMap && typeof wfMap.values === 'function') {
      const newIds = new Set(newMsgs.map((m) => String(m.id ?? '')));
      for (const w of wfMap.values()) {
        const x = w?.deref ? w.deref() : w;
        if (!x) continue;
        const wid = String(x.id ?? '');
        for (const mid of newIds) {
          if (mid && wid.includes(mid)) return x;
        }
      }
    }
  }
  return null;
}

function workflowStateName(wf) {
  if (!wf) return null;
  if (typeof wf.nameForState === 'function') {
    try {
      return String(wf.nameForState(wf.currentAction) ?? '');
    } catch { /* ignore */ }
  }
  if (wf.currentAction === wf.WorkflowState_Completed) return 'Completed';
  if (wf.currentAction === wf.WorkflowState_Abort) return 'Abort';
  return wf.currentAction != null ? String(wf.currentAction) : null;
}

// 9) Poll workflow / promise / blocking dialogs until settled or timeout
const deadline = Date.now() + timeoutMs;
let outcome = null;
let outcomeCode = null;
let outcomeMsg = null;
let finalWf = null;
let dialogFirstSeenAt = 0;
let blockingDialogs = [];

while (Date.now() < deadline) {
  const wf = findWorkflow();
  if (wf) finalWf = wf;

  if (wf) {
    const stName = workflowStateName(wf);
    if (wf.currentAction === wf.WorkflowState_Completed || stName === 'Completed') {
      outcome = 'completed';
      break;
    }
    if (wf.currentAction === wf.WorkflowState_Abort || stName === 'Abort') {
      outcome = 'aborted';
      break;
    }
    if (stName === 'AwaitTemplate' && wf.suspended) {
      outcome = 'indeterminate';
      outcomeCode = 'AWAIT_TEMPLATE';
      outcomeMsg = '工作流停在 AwaitTemplate（模板法术请改用 fvtt-dm template 或手动放置）';
      break;
    }
  }

  const newDialogs = C.findBlockingDialogs(beforeDialogIds);
  if (newDialogs.length > 0) {
    const allCountdown = newDialogs.every((d) => d.isCountdown === true);
    const allReactions = newDialogs.every((d) => d.isReaction === true);
    // PL 模式：带倒计时的反应/豁免弹窗应由玩家自己在页面点击或等倒计时结束，不提前 1.5s 强退；
    // DM 模式：反应/豁免弹窗尽快（450ms 待按钮渲染）回报给 AI 自主决策，避免白等消耗倒计时。
    const effectiveGraceMs = plMode
      ? (allCountdown ? timeoutMs : dialogGraceMs)
      : (allReactions ? Math.min(dialogGraceMs, 450) : dialogGraceMs);
    if (!dialogFirstSeenAt) {
      dialogFirstSeenAt = Date.now();
    } else if (Date.now() - dialogFirstSeenAt >= effectiveGraceMs) {
      blockingDialogs = newDialogs;
      outcome = 'indeterminate';
      outcomeCode = 'RESOLVE_DIALOG';
      outcomeMsg = `RESOLVE_DIALOG: 工作流因弹窗挂起（请处理后再核对状态，禁止重放）: ${newDialogs.map((d) => d.title).join(', ')}`;
      break;
    }
  } else {
    dialogFirstSeenAt = 0;
  }

  if (useSettled) {
    if (useError) {
      outcome = 'errored';
      outcomeCode = 'USE_ACTION_ERROR';
      outcomeMsg = String(useError);
      break;
    }
    if (!wf && newDialogs.length === 0 && Date.now() - settledAt >= settleGraceMs) {
      outcome = 'completed';
      break;
    }
  }

  await new Promise((r) => setTimeout(r, pollMs));
}

if (preRollHookId != null && typeof Hooks !== 'undefined' && typeof Hooks?.off === 'function') {
  try {
    Hooks.off('dnd5e.preRollAttack', preRollHookId);
  } catch { /* ignore */ }
}

if (!outcome) {
  outcome = 'indeterminate';
  outcomeCode = 'WORKFLOW_TIMEOUT';
  outcomeMsg = `动作执行超时 (${timeoutMs}ms)，结果不确定；禁止重放，请先回读战况。`;
}

// 10) Collect diffs & rolled damage
const newMessages = getNewMessages();
const tokenDiffs = [];
for (const [tid, prev] of beforeTokens.entries()) {
  const td = C.getTokenDoc(tid);
  const a = td ? C.getTokenActor(td) : null;
  if (!a) continue;
  const hp = a.system?.attributes?.hp ?? {};
  const hpAfter = Number(hp.value ?? 0);
  const tempAfter = Number(hp.temp ?? 0);
  const stAfter = a.statuses instanceof Set ? Array.from(a.statuses) : Array.from(a.statuses ?? []);
  const prevSet = new Set(prev.statuses);
  const afterSet = new Set(stAfter);
  const statusesAdded = stAfter.filter((s) => !prevSet.has(s));
  const statusesRemoved = prev.statuses.filter((s) => !afterSet.has(s));
  if (
    hpAfter !== prev.hp ||
    tempAfter !== prev.temp ||
    statusesAdded.length > 0 ||
    statusesRemoved.length > 0
  ) {
    tokenDiffs.push({
      tokenId: tid,
      name: prev.name,
      hpBefore: prev.hp,
      hpAfter,
      tempHpBefore: prev.temp,
      tempHpAfter: tempAfter,
      statusesAdded,
      statusesRemoved
    });
  }
}

const afterSlots = C.getSpellSlots(actor).map;
const slotDiffs = {};
for (const [k, afterVal] of Object.entries(afterSlots)) {
  const prevVal = beforeSlots[k];
  if (prevVal && prevVal.value !== afterVal.value) {
    slotDiffs[k] = { before: prevVal.value, after: afterVal.value };
  }
}

const damageRolled = [];
if (Array.isArray(finalWf?.damageRolls) && finalWf.damageRolls.length > 0) {
  for (const r of finalWf.damageRolls) {
    if (!r) continue;
    const critFlag = typeof r.isCritical === 'boolean'
      ? r.isCritical
      : (typeof r.options?.isCritical === 'boolean' ? r.options.isCritical : undefined);
    damageRolled.push({
      formula: String(r.formula ?? ''),
      total: Number(r.total ?? 0),
      ...(critFlag !== undefined ? { isCritical: critFlag } : {})
    });
  }
} else {
  for (const m of newMessages) {
    const rolls = Array.isArray(m.rolls) ? m.rolls : [];
    const mType = m.flags?.['midi-qol']?.messageType;
    const slice = mType === 'attack' && rolls.length > 1 ? rolls.slice(1) : (mType === 'attack' ? [] : rolls);
    for (const r of slice) {
      if (r && r.total != null) {
        const critFlag = typeof r.isCritical === 'boolean'
          ? r.isCritical
          : (typeof r.options?.isCritical === 'boolean' ? r.options.isCritical : undefined);
        damageRolled.push({
          formula: String(r.formula ?? ''),
          total: Number(r.total),
          ...(critFlag !== undefined ? { isCritical: critFlag } : {})
        });
      }
    }
  }
}

function tokenNamesFromSet(col) {
  if (!col) return [];
  const out = [];
  for (const t of C.toList(col)) {
    const nm = String(t?.name ?? t?.document?.name ?? t?.id ?? '').trim();
    if (nm) out.push(nm);
  }
  return out;
}

const midiAtkMsg = newMessages.find((m) => m?.flags?.['midi-qol']?.messageType === 'attack')
  ?? newMessages.find((m) => m?.flags?.['midi-qol']?.d20AttackRoll != null || m?.flags?.['midi-qol']?.attackRoll != null)
  ?? null;
const midiAtkFlags = midiAtkMsg?.flags?.['midi-qol'] ?? null;

const wfAtkRoll = finalWf?.attackRoll ?? null;
const hitTargets = tokenNamesFromSet(finalWf?.hitTargets);
const hasSave =
  actionEntry.kind === 'save' ||
  finalWf?.hasSave === true ||
  (Array.isArray(finalWf?.saveRolls) && finalWf.saveRolls.length > 0);
const failedSaves = hasSave ? tokenNamesFromSet(finalWf?.failedSaves) : [];
const allSaves = hasSave ? tokenNamesFromSet(finalWf?.saves) : [];
const failedSet = new Set(failedSaves);
const savedTargets = allSaves.filter((n) => !failedSet.has(n));

let attack = null;
if (wfAtkRoll || midiAtkFlags) {
  let d20 = finalWf?.d20AttackRoll ?? midiAtkFlags?.d20AttackRoll ?? null;
  if (d20 == null && wfAtkRoll?.terms) {
    const d20Term = Array.isArray(wfAtkRoll.terms)
      ? wfAtkRoll.terms.find((t) => Number(t?.faces) === 20 && Array.isArray(t?.results))
      : null;
    if (d20Term) {
      const active = d20Term.results.find((r) => r?.active !== false && !r?.discarded) ?? d20Term.results[0];
      if (active?.result != null) d20 = active.result;
    }
  }
  const totalRaw = wfAtkRoll?.total ?? midiAtkFlags?.attackRoll?.total ?? midiAtkMsg?.rolls?.[0]?.total ?? null;
  const formula = String(wfAtkRoll?.formula ?? midiAtkFlags?.attackRoll?.formula ?? midiAtkMsg?.rolls?.[0]?.formula ?? '');
  const advNum = wfAtkRoll?.options?.advantageMode ?? midiAtkFlags?.attackRoll?.options?.advantageMode ?? null;
  const mode = advNum === 1 || /\b2d20kh\b/i.test(formula)
    ? 'adv'
    : advNum === -1 || /\b2d20kl\b/i.test(formula)
      ? 'dis'
      : 'normal';
  const isCritical = typeof finalWf?.isCritical === 'boolean'
    ? finalWf.isCritical
    : typeof wfAtkRoll?.isCritical === 'boolean'
      ? wfAtkRoll.isCritical
      : (typeof midiAtkFlags?.isCritical === 'boolean' ? midiAtkFlags.isCritical : null);
  const isFumble = typeof finalWf?.isFumble === 'boolean'
    ? finalWf.isFumble
    : typeof wfAtkRoll?.isFumble === 'boolean'
      ? wfAtkRoll.isFumble
      : (typeof midiAtkFlags?.isFumble === 'boolean' ? midiAtkFlags.isFumble : null);
  const isHit = typeof midiAtkFlags?.isHit === 'boolean'
    ? midiAtkFlags.isHit
    : (finalWf?.hitTargets ? hitTargets.length > 0 : null);
  attack = {
    d20,
    total: totalRaw != null ? Number(totalRaw) : null,
    formula: formula || null,
    mode,
    isHit,
    isCritical,
    isFumble
  };
}

const hadSideEffects =
  tokenDiffs.length > 0 ||
  Object.keys(slotDiffs).length > 0 ||
  newMessages.length > 0;

let finalStatus = 'completed';
let ok = true;
if (outcome === 'completed') {
  finalStatus = 'completed';
  ok = true;
} else if (outcome === 'aborted') {
  if (!hadSideEffects) {
    finalStatus = 'rejected';
    outcomeCode = 'WORKFLOW_ABORTED';
    outcomeMsg = '工作流已中止且未产生世界变更。';
    ok = false;
  } else {
    finalStatus = 'indeterminate';
    outcomeCode = 'WORKFLOW_ABORTED';
    outcomeMsg = '工作流中止但已产生部分消息或状态变化，禁止重放。';
    ok = true;
  }
} else if (outcome === 'errored') {
  if (!hadSideEffects) {
    finalStatus = 'rejected';
    ok = false;
  } else {
    finalStatus = 'indeterminate';
    ok = true;
  }
} else {
  finalStatus = 'indeterminate';
  ok = true;
}

// Clear user targets only when workflow is cleanly finished or rejected (leave intact on indeterminate/suspended)
if (finalStatus === 'completed' || finalStatus === 'rejected') {
  C.setUserTargets([]);
}

return {
  ok,
  status: finalStatus,
  code: outcomeCode,
  message: outcomeMsg,
  workflowState: workflowStateName(finalWf),
  attack,
  hitTargets,
  failedSaves,
  savedTargets,
  dialogs: blockingDialogs,
  damageRolled,
  tokenDiffs,
  slotDiffs,
  newMessageIds: newMessages.map((m) => String(m.id ?? ''))
};
