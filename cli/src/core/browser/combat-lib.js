// Native Foundry 13 / dnd5e 5.3.3 / Midi-QOL 13 shared combat helper library.
// Audited internal script; never accepts external arbitrary code.

const C = (() => {
  const BLOCKING_DIALOG_RE = /Attack Roll|Damage Roll|Saving Throw|Reaction|Midi-QOL|Target Confirmation|Configuration|攻击掷骰|攻击检定|伤害掷骰|伤害检定|豁免检定|属性检定|反应|目标确认/i;
  const TEMPLATE_TYPES = new Set(['sphere', 'cone', 'line', 'cube', 'cylinder', 'radius', 'wall', 'square', 'circle', 'ray', 'rect']);
  const UNSUPPORTED_KINDS = new Set(['summon', 'transform', 'enchant']);

  function assertReady() {
    if (typeof game === 'undefined' || game?.ready !== true) {
      throw new Error('FOUNDRY_NOT_READY Foundry 页面尚未就绪。');
    }
  }

  function assertMode(plMode) {
    const u = game.user;
    if (!u) throw new Error(plMode ? 'PL_NO_GAME_USER' : 'DM_NO_GAME_USER');
    if (plMode) {
      if (u.isGM === true) {
        throw new Error('PL_REQUIRES_NON_GM PL 模式严禁使用 GM 账号；请切换玩家账号或改用 DM 身份。');
      }
    } else if (u.isGM !== true) {
      throw new Error('DM_REQUIRES_GM 当前账号不是 GM（' + (u.name || 'unknown') + '）；DM 命令必须使用 GM 账号登录');
    }
  }

  function getActiveCombat() {
    const rawC = game.combat ?? null;
    if (!rawC) return null;
    if (rawC.active === false) return null;
    if (rawC.scene?.id && canvas?.scene?.id && rawC.scene.id !== canvas.scene.id) return null;
    return rawC;
  }

  function getSceneTokenDocs() {
    const fromScene = canvas?.scene?.tokens?.contents;
    if (Array.isArray(fromScene)) return fromScene.filter(Boolean);
    const fromIterable = canvas?.scene?.tokens ? Array.from(canvas.scene.tokens) : [];
    if (fromIterable.length > 0) return fromIterable.filter(Boolean);
    return Array.from(canvas?.tokens?.placeables ?? [])
      .map((t) => t?.document)
      .filter(Boolean);
  }

  function getTokenDoc(tokenId) {
    if (!tokenId) return null;
    const direct = canvas?.scene?.tokens?.get?.(tokenId);
    if (direct) return direct;
    return getSceneTokenDocs().find((d) => String(d.id ?? d._id ?? '') === String(tokenId)) ?? null;
  }

  function getTokenActor(tokenDoc) {
    if (!tokenDoc) return null;
    const placeable = canvas?.tokens?.get?.(tokenDoc.id);
    return placeable?.actor ?? tokenDoc.actor ?? null;
  }

  function canPlObserve(actor) {
    return !!(actor && (actor.isOwner === true || Number(actor.permission ?? 0) >= 2));
  }

  function toList(coll) {
    if (!coll) return [];
    if (Array.isArray(coll.contents)) return coll.contents;
    if (Array.isArray(coll)) return coll;
    if (typeof coll.values === 'function') return Array.from(coll.values());
    if (typeof coll.toObject === 'function') {
      try {
        const obj = coll.toObject();
        if (obj && typeof obj === 'object') return Object.values(obj);
      } catch { /* ignore */ }
    }
    if (typeof coll === 'object') return Object.values(coll);
    return [];
  }

  function extractActivities(item) {
    const rawActs = item?.system?.activities;
    if (!rawActs) return [];
    const list = toList(rawActs).filter(Boolean);
    // Merge toObject() fallback for metadata when live activities omit raw fields
    let objMap = {};
    try {
      if (typeof rawActs.toObject === 'function') objMap = rawActs.toObject() || {};
    } catch { /* ignore */ }
    return list.map((live) => {
      const id = String(live.id ?? live._id ?? '');
      const plain = (id && objMap[id]) ? objMap[id] : live;
      return { id, live, plain };
    }).filter((x) => x.id);
  }

  function getSpellSlots(actor) {
    const spells = actor?.system?.spells ?? {};
    const map = {};
    let hasAnySlots = false;
    for (const [k, v] of Object.entries(spells)) {
      if (!v || typeof v !== 'object') continue;
      if (!/^spell\d+$/.test(k) && k !== 'pact') continue;
      const max = Number(v.max ?? 0);
      const value = Number(v.value ?? 0);
      const level = k === 'pact' ? Number(v.level ?? 0) : Number.parseInt(k.slice(5), 10);
      if (Number.isFinite(max) && max > 0) hasAnySlots = true;
      map[k] = {
        value: Number.isFinite(value) ? value : 0,
        max: Number.isFinite(max) ? max : 0,
        level: Number.isFinite(level) ? level : 0
      };
    }
    return { map, hasAnySlots };
  }

  function isUnpreparedSpell(item) {
    if (item?.type !== 'spell') return false;
    const level = Number(item.system?.level ?? 0);
    if (!Number.isFinite(level) || level <= 0) return false;
    const method = String(item.system?.method ?? item.system?.preparation?.mode ?? '').toLowerCase();
    if (method === 'atwill' || method === 'innate' || method === 'always' || method === 'pact') return false;
    if (item.system?.prepared === 0 || item.system?.prepared === false) return true;
    if (item.system?.preparation?.mode === 'prepared' && item.system?.preparation?.prepared === false) return true;
    return false;
  }

  function hasSpellSlotForLevel(actor, item, actPlain) {
    if (item?.type !== 'spell') return { spellLevel: null, slotAvailable: true };
    const level = Number(item.system?.level ?? 0);
    if (!Number.isFinite(level) || level <= 0) return { spellLevel: 0, slotAvailable: true };
    const method = String(item.system?.method ?? item.system?.preparation?.mode ?? '').toLowerCase();
    if (method === 'atwill' || method === 'innate') return { spellLevel: level, slotAvailable: true };
    if (actPlain?.consumption?.spellSlot === false) return { spellLevel: level, slotAvailable: true };
    const { map, hasAnySlots } = getSpellSlots(actor);
    if (!hasAnySlots) return { spellLevel: level, slotAvailable: true };
    for (const slot of Object.values(map)) {
      if (slot.level >= level && slot.value > 0) {
        return { spellLevel: level, slotAvailable: true };
      }
    }
    return { spellLevel: level, slotAvailable: false };
  }

  function checkUsesAvailable(item, actPlain) {
    const actUses = actPlain?.uses;
    if (actUses && Number(actUses.max ?? 0) > 0) {
      const max = Number(actUses.max);
      const spent = Number(actUses.spent ?? 0);
      const val = actUses.value != null ? Number(actUses.value) : Math.max(0, max - (Number.isFinite(spent) ? spent : 0));
      if (val <= 0) return false;
    }
    const itemUses = item?.system?.uses;
    if (itemUses && Number(itemUses.max ?? 0) > 0) {
      const targets = Array.isArray(actPlain?.consumption?.targets) ? actPlain.consumption.targets : [];
      const consumesItemUses = targets.some((t) => t?.type === 'itemUses');
      if (consumesItemUses) {
        const max = Number(itemUses.max);
        const spent = Number(itemUses.spent ?? 0);
        const val = itemUses.value != null ? Number(itemUses.value) : Math.max(0, max - (Number.isFinite(spent) ? spent : 0));
        if (val <= 0) return false;
      }
    }
    return true;
  }

  function formatDamageParts(item, actPlain) {
    const parts = [];
    const dmg = actPlain?.damage;
    const fmtPart = (p) => {
      if (!p) return '';
      const types = p.types instanceof Set ? Array.from(p.types) : Array.isArray(p.types) ? p.types : [];
      const typeStr = types.length > 0 ? ' ' + types.join('/') : '';
      if (p.custom?.enabled && p.custom?.formula) return `${p.custom.formula}${typeStr}`;
      if (p.number && p.denomination) {
        const bonus = p.bonus ? (String(p.bonus).startsWith('+') || String(p.bonus).startsWith('-') ? p.bonus : '+' + p.bonus) : '';
        return `${p.number}d${p.denomination}${bonus}${typeStr}`;
      }
      if (p.bonus) return `${p.bonus}${typeStr}`;
      return '';
    };
    const dmgParts = Array.isArray(dmg?.parts) ? dmg.parts : [];
    const hasEmbeddedBase = dmgParts.some((p) => p && p.base === true);
    if (dmg?.includeBase && !hasEmbeddedBase && item?.system?.damage?.base) {
      const s = fmtPart(item.system.damage.base);
      if (s) parts.push(s);
    }
    for (const p of dmgParts) {
      const s = fmtPart(p);
      if (s) parts.push(s);
    }
    if (actPlain?.healing) {
      const s = fmtPart(actPlain.healing);
      if (s) parts.push(s);
    }
    return parts.join(' + ');
  }

  function parseNumeric(val) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim() !== '') {
      const n = Number(val.trim());
      if (Number.isFinite(n)) return n;
    }
    return null;
  }

  function buildActionEntry(actor, item, actWrap) {
    const { id: actId, live, plain } = actWrap;
    const kind = String(live.type ?? plain.type ?? 'utility');
    const actName = String(live.name || plain.name || kind || 'Use');
    const activation = String(plain.activation?.type ?? live.activation?.type ?? item.system?.activation?.type ?? '');

    const tplObj = plain.target?.template ?? live.target?.template ?? item.system?.target?.template ?? null;
    const tplType = String(tplObj?.type ?? '').trim().toLowerCase();
    const tplSize = parseNumeric(tplObj?.size);

    const affectsObj = plain.target?.affects ?? live.target?.affects ?? item.system?.target?.affects ?? null;
    const affectsType = String(affectsObj?.type ?? '').trim().toLowerCase();
    const affectsCount = parseNumeric(affectsObj?.count);

    const rawRange = (plain.range?.override ? plain.range : null)
      ?? item.system?.range
      ?? plain.range
      ?? live.range
      ?? {};
    const rangeUnits = String(rawRange.units ?? '').trim().toLowerCase();
    let rangeVal = parseNumeric(rawRange.value ?? rawRange.reach);
    const atkTypeVal = String(plain.attack?.type?.value ?? live.attack?.type?.value ?? '').toLowerCase();
    if (rangeVal == null) {
      if (rangeUnits === 'self') rangeVal = 0;
      else if (rangeUnits === 'touch' || atkTypeVal === 'melee') {
        const props = item.system?.properties;
        const hasReach = props instanceof Set ? props.has('rch') : Array.isArray(props) ? props.includes('rch') : false;
        rangeVal = hasReach ? 10 : 5;
      }
    }

    const { spellLevel, slotAvailable } = hasSpellSlotForLevel(actor, item, plain);
    const usesAvailable = checkUsesAvailable(item, plain);

    const optional = [];
    if (kind === 'attack') {
      optional.push('input.attackRollMode');
      const props = item.system?.properties;
      const hasMultiMode = props instanceof Set
        ? (props.has('thr') || props.has('ver'))
        : Array.isArray(props)
          ? (props.includes('thr') || props.includes('ver'))
          : false;
      if (hasMultiMode) optional.push('input.attackMode');
    }
    if (spellLevel != null && spellLevel >= 1) optional.push('input.spellLevel');

    // Derive inputContract (respect explicit fixture inputContract if present)
    let input;
    const explicitContract = plain.inputContract ?? live.inputContract;
    if (explicitContract && typeof explicitContract === 'object') {
      input = {
        supported: explicitContract.supported !== false && explicitContract.mode !== 'unsupported',
        mode: String(explicitContract.mode ?? 'selected-targets'),
        execution: String(explicitContract.execution ?? 'immediate'),
        required: Array.isArray(explicitContract.required)
          ? explicitContract.required.map(String)
          : (explicitContract.mode === 'selected-targets' ? ['targetTokenIds'] : []),
        optional: Array.isArray(explicitContract.optional) ? explicitContract.optional.map(String) : optional
      };
    } else if (tplType && TEMPLATE_TYPES.has(tplType)) {
      input = {
        supported: true,
        mode: 'placed-template',
        execution: 'wait-for-human',
        required: [],
        optional
      };
    } else if (UNSUPPORTED_KINDS.has(kind)) {
      input = {
        supported: false,
        mode: 'unsupported',
        execution: 'wait-for-human',
        required: [],
        optional: []
      };
    } else if (rangeUnits === 'self' && (!affectsType || affectsType === 'self')) {
      input = {
        supported: true,
        mode: 'self',
        execution: 'immediate',
        required: [],
        optional
      };
    } else if (
      kind === 'attack' ||
      kind === 'save' ||
      kind === 'damage' ||
      (kind === 'heal' && affectsType !== 'self' && rangeUnits !== 'self') ||
      (affectsType && affectsType !== 'self')
    ) {
      input = {
        supported: true,
        mode: 'selected-targets',
        execution: 'immediate',
        required: ['targetTokenIds'],
        optional
      };
    } else {
      input = {
        supported: true,
        mode: 'self',
        execution: 'immediate',
        required: [],
        optional
      };
    }

    const targetKind = tplType
      ? 'space'
      : affectsType
        ? affectsType
        : input.mode === 'self'
          ? 'self'
          : 'creature';
    const targetCount = tplType ? null : (affectsCount ?? (input.mode === 'selected-targets' ? 1 : 1));

    const summaryParts = [kind];
    if (activation) summaryParts.push(activation);
    if (atkTypeVal) summaryParts.push(atkTypeVal);
    if (spellLevel != null && spellLevel >= 1) summaryParts.push(`L${spellLevel}`);
    if (rangeVal != null && rangeVal > 0) summaryParts.push(`${rangeVal} ft`);
    else if (rangeUnits === 'self') summaryParts.push('self');
    if (tplType) summaryParts.push(tplSize ? `${tplType} ${tplSize}ft` : tplType);
    if (kind === 'save') {
      const abilities = plain.save?.ability instanceof Set
        ? Array.from(plain.save.ability)
        : Array.isArray(plain.save?.ability)
          ? plain.save.ability
          : (plain.save?.ability ? [plain.save.ability] : []);
      const dcVal = plain.save?.dc?.value ?? live.save?.dc?.value ?? null;
      if (dcVal || abilities.length) {
        summaryParts.push(`DC ${dcVal ?? '?'} ${abilities.join('/').toUpperCase()}`.trim());
      }
    }
    const dmgText = formatDamageParts(item, plain);
    if (dmgText) summaryParts.push(dmgText);
    if (!slotAvailable) summaryParts.push('[无可用环位]');
    if (!usesAvailable) summaryParts.push('[次数已空]');

    const actionId = `act:${item.id}:${actId}`;
    const displayName = actName && actName.toLowerCase() !== String(item.name || '').toLowerCase()
      ? `${item.name} (${actName})`
      : String(item.name || actName);

    return {
      id: actionId,
      itemId: String(item.id),
      itemName: String(item.name || ''),
      activityId: actId,
      activityName: actName,
      activation: activation || undefined,
      name: displayName,
      kind,
      summary: summaryParts.join('; '),
      spellLevel,
      slotAvailable,
      usesAvailable,
      available: slotAvailable && usesAvailable,
      target: {
        kind: targetKind,
        count: targetCount,
        range: rangeVal
      },
      input
    };
  }

  function extractActorActions(actor) {
    const actions = [];
    const availableActionIds = [];
    if (!actor) return { actions, availableActionIds };
    const items = toList(actor.items);
    for (const item of items) {
      if (!item || !item.id) continue;
      if (isUnpreparedSpell(item)) continue;
      const acts = extractActivities(item);
      for (const actWrap of acts) {
        if (actWrap.plain?.midiProperties?.automationOnly === true) continue;
        const entry = buildActionEntry(actor, item, actWrap);
        actions.push(entry);
        if (entry.available) {
          availableActionIds.push(entry.id);
        }
      }
    }
    return { actions, availableActionIds };
  }

  function extractActorResources(actor) {
    const out = {};
    if (!actor?.system) return out;
    const { map } = getSpellSlots(actor);
    for (const [k, v] of Object.entries(map)) {
      if (v.max > 0 || v.value > 0) out[k] = v.value;
    }
    for (const [k, r] of Object.entries(actor.system.resources ?? {})) {
      if (r && typeof r === 'object' && (Number(r.max ?? 0) > 0 || Number(r.value ?? 0) > 0)) {
        out[k] = Number(r.value ?? 0);
      }
    }
    return out;
  }

  function extractActorItemUses(actor) {
    const out = {};
    if (!actor) return out;
    for (const item of toList(actor.items)) {
      const u = item?.system?.uses;
      if (!u || typeof u !== 'object') continue;
      const max = Number(u.max ?? 0);
      if (!Number.isFinite(max) || max <= 0) continue;
      const spent = Number(u.spent ?? 0);
      const val = u.value != null && Number.isFinite(Number(u.value))
        ? Number(u.value)
        : Math.max(0, max - (Number.isFinite(spent) ? spent : 0));
      const label = String(item.name || item.id || '').trim();
      if (label) out[label] = { value: val, max };
    }
    return out;
  }

  function extractConcentration(actor) {
    if (!actor) return null;
    for (const e of toList(actor.effects)) {
      const st = e?.statuses instanceof Set ? Array.from(e.statuses) : Array.from(e?.statuses ?? []);
      if (st.includes('concentrating')) return e.name ?? 'concentrating';
    }
    const statuses = actor.statuses instanceof Set ? Array.from(actor.statuses) : Array.from(actor.statuses ?? []);
    if (statuses.includes('concentrating')) return 'concentrating';
    return null;
  }

  const REACTION_DIALOG_RE = /---+\s*\d+|Reaction|Saving Throw|反应|豁免/i;

  function extractDialogButtons(el) {
    if (!el || typeof el.querySelectorAll !== 'function') return [];
    const btns = Array.from(el.querySelectorAll('button'));
    const out = [];
    for (const b of btns) {
      if (b.disabled) continue;
      if (b.classList?.contains?.('header-control') || b.getAttribute?.('data-action') === 'close') continue;
      const label = String(b.innerText ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
      const action = String(b.getAttribute?.('data-action') ?? b.getAttribute?.('data-button') ?? '').trim();
      if (!label && !action) continue;
      out.push({ index: out.length, action: action || null, label: label || action });
    }
    return out;
  }

  function findBlockingDialogs(excludeIds = null) {
    const found = [];
    const seen = new Set();
    const checkApp = (w) => {
      if (!w || !w.rendered) return;
      const wid = String(w.id ?? w.appId ?? '');
      if (excludeIds && wid && excludeIds.has(wid)) return;
      if (wid && seen.has(wid)) return;
      const title = String(w.title ?? '');
      const ctorName = String(w.constructor?.name ?? '');
      const el = w.element?.[0] ?? w.element ?? null;
      const tagName = String(el?.tagName ?? '').toUpperCase();
      const bodyText = String(el?.innerText ?? el?.textContent ?? '').replace(/\s+/g, ' ').trim();
      const isDialogCtor = /Dialog/i.test(ctorName);
      const isDialogEl =
        tagName === 'DIALOG' ||
        !!(el?.matches?.('dialog[open]') || bodyText.includes('can use a reaction'));
      if (BLOCKING_DIALOG_RE.test(title) || isDialogCtor || isDialogEl) {
        if (wid) seen.add(wid);
        const isCountdown = /---+\s*\d+/.test(title);
        const isReaction = isCountdown || REACTION_DIALOG_RE.test(title) || bodyText.includes('can use a reaction');
        found.push({
          id: wid || title || ctorName || 'dialog',
          title: title || ctorName || wid || 'dialog',
          isReaction,
          isCountdown,
          text: bodyText ? bodyText.slice(0, 180) : '',
          buttons: extractDialogButtons(el)
        });
      }
    };
    try {
      for (const w of (foundry?.applications?.instances?.values?.() ?? [])) checkApp(w);
    } catch { /* ignore */ }
    try {
      for (const w of Object.values(globalThis.ui?.windows ?? {})) checkApp(w);
    } catch { /* ignore */ }
    return found;
  }

  function resolveItemAndActivity(actor, spec) {
    let itemId = spec.itemId ? String(spec.itemId) : '';
    let activityId = spec.activityId ? String(spec.activityId) : '';
    const actionId = spec.actionId ? String(spec.actionId) : '';

    if (actionId && (!itemId || !activityId)) {
      if (actionId.startsWith('act:')) {
        const parts = actionId.split(':');
        if (parts.length >= 3) {
          itemId = parts[1];
          activityId = parts.slice(2).join(':');
        }
      } else if (actionId.includes(':')) {
        const idx = actionId.indexOf(':');
        itemId = actionId.slice(0, idx);
        activityId = actionId.slice(idx + 1);
      }
    }

    const items = toList(actor?.items);
    if (itemId) {
      const item = actor?.items?.get?.(itemId) ?? items.find((i) => String(i.id) === itemId) ?? null;
      if (!item) return { item: null, actWrap: null };
      const acts = extractActivities(item);
      if (activityId) {
        const hit = acts.find((a) => a.id === activityId) ?? null;
        return { item, actWrap: hit };
      }
      if (acts.length === 1) return { item, actWrap: acts[0] };
      return { item, actWrap: null };
    }

    // Fallback: match raw activityId or itemId across all items
    if (actionId) {
      for (const item of items) {
        const acts = extractActivities(item);
        const hit = acts.find((a) => a.id === actionId);
        if (hit) return { item, actWrap: hit };
      }
    }
    return { item: null, actWrap: null };
  }

  function setUserTargets(tokenIds) {
    const ids = Array.isArray(tokenIds) ? tokenIds.map(String).filter(Boolean) : [];
    // Foundry v13+: Token#setTarget + UserTargets; legacy v12/mocks: game.user.updateTokenTargets
    if (typeof game.user?.updateTokenTargets === 'function') {
      game.user.updateTokenTargets(ids);
      try {
        if (typeof game.user.broadcastActivity === 'function') {
          game.user.broadcastActivity({ targets: ids });
        }
      } catch { /* ignore */ }
      return;
    }

    // Clear existing targets first
    try {
      const existing = Array.from(game.user?.targets ?? []);
      for (const t of existing) {
        if (typeof t?.setTarget === 'function') {
          t.setTarget(false, { user: game.user, releaseOthers: false, groupSelection: true });
        }
      }
      if (typeof game.user?.targets?.clear === 'function') {
        game.user.targets.clear();
      }
    } catch { /* ignore */ }

    // Set requested targets
    const setIds = [];
    for (let i = 0; i < ids.length; i++) {
      const tid = ids[i];
      const placeable = canvas?.tokens?.get?.(tid);
      if (placeable && typeof placeable.setTarget === 'function') {
        placeable.setTarget(true, {
          user: game.user,
          releaseOthers: i === 0,
          groupSelection: i < ids.length - 1
        });
        setIds.push(tid);
      }
    }
    try {
      if (typeof game.user?.broadcastActivity === 'function') {
        game.user.broadcastActivity({ targets: setIds });
      }
    } catch { /* ignore */ }
  }

  return {
    assertReady,
    assertMode,
    getActiveCombat,
    getSceneTokenDocs,
    getTokenDoc,
    getTokenActor,
    canPlObserve,
    toList,
    extractActivities,
    getSpellSlots,
    buildActionEntry,
    extractActorActions,
    extractActorResources,
    extractActorItemUses,
    extractConcentration,
    findBlockingDialogs,
    resolveItemAndActivity,
    setUserTargets
  };
})();
