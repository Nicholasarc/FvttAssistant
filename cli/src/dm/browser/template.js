const op = String(arg.op || '');

if (op === 'resolve') {
  const t = canvas.scene.tokens.get(arg.tokenId);
  if (!t) throw new Error('TOKEN_NOT_FOUND ' + arg.tokenId);
  const a = canvas.tokens.get(arg.tokenId)?.actor ?? t.actor;
  const out = [];
  for (const it of a.items?.contents ?? []) {
    if (arg.itemId && it.id !== arg.itemId) continue;
    if (arg.itemName && !String(it.name).toLowerCase().includes(String(arg.itemName).toLowerCase())) continue;
    for (const act of it.system?.activities ?? []) {
      if (arg.activityId && act.id !== arg.activityId) continue;
      if (arg.activityKind && act.type !== arg.activityKind) continue;
      out.push({
        itemId: it.id,
        itemName: it.name,
        activityId: act.id,
        activityName: act.name,
        type: act.type,
        tpl: act.target?.template?.type ?? null,
        size: act.target?.template?.size ?? null,
        count: act.target?.template?.count ?? null
      });
    }
  }
  return { token: { id: t.id, name: t.name, actorType: a.type }, candidates: out };
}

if (op === 'pos') {
  const gs = canvas.grid.size;
  const sc = canvas.scene;
  let ox;
  let oy;
  let how;
  if (arg.atTokenId) {
    const t = sc.tokens.get(arg.atTokenId);
    if (!t) throw new Error('AT_TOKEN_NOT_FOUND ' + arg.atTokenId);
    ox = t.x + (t.width * gs) / 2;
    oy = t.y + (t.height * gs) / 2;
    how = 'AtTokenId';
  } else if (typeof arg.x === 'number' && typeof arg.y === 'number') {
    ox = arg.x;
    oy = arg.y;
    how = 'X/Y';
  } else if (typeof arg.toCol === 'number' && typeof arg.toRow === 'number') {
    ox = (arg.toCol + 0.5) * gs;
    oy = (arg.toRow + 0.5) * gs;
    how = 'ToCol/ToRow';
  } else {
    const t = sc.tokens.get(arg.tokenId);
    if (!t) throw new Error('TOKEN_NOT_FOUND ' + arg.tokenId);
    ox = t.x + (t.width * gs) / 2;
    oy = t.y + (t.height * gs) / 2;
    how = 'caster center';
  }
  return { x: ox, y: oy, how };
}

if (op === 'start') {
  const scene = canvas.scene;
  const tokenDoc = scene.tokens.get(arg.tokenId);
  if (!tokenDoc) throw new Error('TOKEN_NOT_FOUND ' + arg.tokenId);
  const actor = canvas.tokens.get(arg.tokenId)?.actor ?? tokenDoc.actor;
  const item = actor.items.get(arg.itemId);
  if (!item) throw new Error('ITEM_NOT_FOUND ' + arg.itemId);
  const act = item.system.activities.get(arg.activityId) ?? item.system.activities.contents?.find((a) => a.id === arg.activityId);
  if (!act) throw new Error('ACTIVITY_NOT_FOUND ' + arg.activityId);
  const hpBefore = {};
  for (const t of scene.tokens) {
    const a = t.actor;
    if (a) hpBefore[t.id] = { name: t.name, hp: Number(a.system?.attributes?.hp?.value ?? NaN) };
  }
  const slotBefore = actor.system?.spells
    ? Object.fromEntries(
        Object.entries(actor.system.spells)
          .filter(([k]) => /^spell\d/.test(k))
          .map(([k, v]) => [k, v.value])
      )
    : null;
  globalThis.__deputyTplInit = {
    at: Date.now(),
    beforeIds: (game.messages?.contents ?? []).map((m) => m.id),
    hpBefore,
    slotBefore,
    cardId: null
  };
  globalThis.__deputyTplWf = null;
  globalThis.__deputyTplPOutcome = 'pending';
  const wfo = {
    targetConfirmation: 'never',
    autoRollAttack: true,
    autoRollDamage: 'always',
    fastForwardAttack: true,
    fastForwardDamage: true,
    forceCompletion: true
  };
  const p = act.use({ create: { measuredTemplate: false }, midiOptions: { workflowOptions: wfo } }, { configure: false }, {});
  globalThis.__deputyTplP = p;
  Promise.resolve(p)
    .then((v) => { globalThis.__deputyTplPOutcome = 'resolved:' + (v ? 'obj' : 'undefined'); })
    .catch((e) => { globalThis.__deputyTplPOutcome = 'rejected:' + String(e?.message ?? e).slice(0, 200); });
  return { started: true };
}

if (op === 'probe') {
  const init = globalThis.__deputyTplInit || {};
  if (!init.cardId) {
    const c = (game.messages?.contents ?? []).find((m) => !(init.beforeIds || []).includes(m.id));
    if (c) init.cardId = c.id;
  }
  let wf = null;
  if (init.cardId && typeof MidiQOL !== 'undefined' && MidiQOL?.Workflow) {
    wf = MidiQOL.Workflow.getWorkflow('ChatMessage.' + init.cardId);
    if (!wf && MidiQOL.Workflow.workflows) {
      for (const w of MidiQOL.Workflow.workflows.values()) {
        const x = w?.deref ? w.deref() : w;
        if (x && String(x.id).includes(init.cardId)) wf = x;
      }
    }
  }
  const state = wf ? wf.nameForState(wf.currentAction) : null;
  if (wf) globalThis.__deputyTplWf = wf;
  return {
    cardId: init.cardId || null,
    hasWf: !!wf,
    state,
    suspended: !!wf?.suspended,
    pOutcome: globalThis.__deputyTplPOutcome || 'pending'
  };
}

if (op === 'place') {
  const scene = canvas.scene;
  const gs = canvas.grid.size;
  const wf = globalThis.__deputyTplWf;
  if (!wf) throw new Error('NO_WORKFLOW');
  const act = wf.activity;
  let ox;
  let oy;
  if (arg.atTokenId) {
    const t = scene.tokens.get(arg.atTokenId);
    if (!t) throw new Error('AT_TOKEN_NOT_FOUND ' + arg.atTokenId);
    ox = t.x + (t.width * gs) / 2;
    oy = t.y + (t.height * gs) / 2;
  } else if (typeof arg.x === 'number' && typeof arg.y === 'number') {
    ox = arg.x;
    oy = arg.y;
  } else if (typeof arg.toCol === 'number' && typeof arg.toRow === 'number') {
    ox = (arg.toCol + 0.5) * gs;
    oy = (arg.toRow + 0.5) * gs;
  } else {
    const t = scene.tokens.get(wf.token?.document?.id ?? wf.token?.id ?? '');
    if (!t) throw new Error('SOURCE_TOKEN_NOT_FOUND');
    ox = t.x + (t.width * gs) / 2;
    oy = t.y + (t.height * gs) / 2;
  }
  const previews = game.dnd5e.canvas.AbilityTemplate.fromActivity(act, { x: ox, y: oy, direction: arg.direction ?? 0 });
  if (!previews || !previews.length) throw new Error('NO_TEMPLATE_PREVIEW');
  const tdocs = await scene.createEmbeddedDocuments(
    'MeasuredTemplate',
    previews.map((pv) => pv.document.toObject())
  );
  const ok = await wf.processPlacedTemplates(tdocs, act);
  return {
    placed: true,
    processed: ok,
    origin: { x: ox, y: oy },
    templateIds: tdocs.map((d) => d.id),
    targets: [...(wf.targets || [])].map((t) => t.name)
  };
}

if (op === 'collect') {
  const init = globalThis.__deputyTplInit || {};
  const wf = globalThis.__deputyTplWf;
  const scene = canvas.scene;
  const hpAfter = {};
  for (const t of scene.tokens) {
    const a = t.actor;
    if (a) hpAfter[t.id] = { name: t.name, hp: Number(a.system?.attributes?.hp?.value ?? NaN) };
  }
  const hpChanges = [];
  for (const id of Object.keys(init.hpBefore || {})) {
    if (hpAfter[id] && init.hpBefore[id].hp !== hpAfter[id].hp) {
      hpChanges.push({ tokenId: id, name: hpAfter[id].name, before: init.hpBefore[id].hp, after: hpAfter[id].hp });
    }
  }
  const tokenDoc = scene.tokens.get(arg.tokenId);
  const actor = tokenDoc?.actor;
  const slotAfter = actor?.system?.spells
    ? Object.fromEntries(
        Object.entries(actor.system.spells)
          .filter(([k]) => /^spell\d/.test(k))
          .map(([k, v]) => [k, v.value])
      )
    : null;
  const nm = (game.messages?.contents ?? []).filter((m) => !(init.beforeIds || []).includes(m.id));
  return {
    state: wf ? wf.nameForState(wf.currentAction) : null,
    completed: wf ? wf.currentAction === wf.WorkflowState_Completed : false,
    aborted: wf ? wf.currentAction === wf.WorkflowState_Abort : false,
    targets: [...(wf?.targets || [])].map((t) => t.name),
    failedSaves: [...(wf?.failedSaves || [])].map((t) => t.name),
    hpChanges,
    slotBefore: init.slotBefore,
    slotAfter,
    pOutcome: globalThis.__deputyTplPOutcome || 'pending',
    newMessages: nm.map((m) => ({
      id: m.id,
      type: m.flags?.['midi-qol']?.messageType ?? null,
      text: String(m.content ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200)
    })),
    templatesLeft: scene.templates?.size ?? 0,
    cardId: init.cardId || null
  };
}

throw new Error('UNKNOWN_TEMPLATE_OP ' + op);
