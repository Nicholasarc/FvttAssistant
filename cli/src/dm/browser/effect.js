const tok = D.tokenOf(arg.tokenId);
const actor = tok.actor;
if (!actor) throw new Error('NO_ACTOR ' + arg.tokenId);
let parent = actor;
if (arg.itemName) {
  parent =
    actor.items.find((i) => i.name === arg.itemName) ||
    actor.items.find((i) => String(i.name).toLowerCase().includes(String(arg.itemName).toLowerCase()));
  if (!parent) throw new Error('ITEM_NOT_FOUND ' + arg.itemName);
}
const sum = (e) => ({
  id: e.id,
  name: e.name,
  disabled: !!e.disabled,
  changes: (e.changes || []).map((c) => ({ key: c.key, mode: c.mode, value: String(c.value).slice(0, 100) })),
  duration: e.duration ? { rounds: e.duration.rounds, turns: e.duration.turns, seconds: e.duration.seconds } : null,
  specialDuration: e.flags?.dae?.specialDuration ?? null
});
const parentLabel = parent === actor ? 'actor:' + actor.name : 'item:' + parent.name;

if (arg.action === 'list') {
  return { parent: parentLabel, effects: (parent.effects?.contents ?? []).map(sum) };
}
if (arg.action === 'show') {
  const e =
    (arg.effectId && parent.effects.get(arg.effectId)) ||
    (arg.effectName && parent.effects.find((x) => x.name === arg.effectName)) ||
    (arg.effectId && parent.effects.find((x) => x.id === arg.effectId));
  if (!e) throw new Error('EFFECT_NOT_FOUND');
  return {
    parent: parentLabel,
    id: e.id,
    name: e.name,
    disabled: e.disabled,
    changes: e.changes,
    duration: e.duration,
    flags: e.flags,
    transfer: e.transfer,
    statuses: Array.from(e.statuses || []),
    origin: e.origin
  };
}
if (arg.action === 'create') {
  const data = arg.effect;
  if (!data || !data.name || !Array.isArray(data.changes)) {
    throw new Error('effect data needs name and changes[]');
  }
  const valid = game.modules?.get?.('dae')?.api?.allValidSpecKeys ?? null;
  const unknown = valid ? data.changes.map((c) => c.key).filter((k) => !valid.includes(k)) : [];
  const badMode = data.changes
    .filter((c) => typeof c.mode !== 'number' || c.mode < 0 || c.mode > 5)
    .map((c) => c.key);
  if (badMode.length) throw new Error('bad change mode for: ' + badMode.join(', '));
  if (arg.dryRun) {
    return { dryRun: true, parent: parentLabel, name: data.name, changes: data.changes, unknownKeys: unknown, daeLoaded: !!valid };
  }
  const created = await parent.createEmbeddedDocuments('ActiveEffect', [data]);
  const e = created[0];
  return {
    created: sum(e),
    parent: parentLabel,
    unknownKeys: unknown,
    inApplied: (actor.appliedEffects || []).some((x) => x.id === e.id)
  };
}
if (arg.action === 'delete') {
  const e =
    (arg.effectId && (parent.effects.get(arg.effectId) || parent.effects.find((x) => x.id === arg.effectId))) ||
    (arg.effectName && parent.effects.find((x) => x.name === arg.effectName));
  if (!e) throw new Error('EFFECT_NOT_FOUND');
  await parent.deleteEmbeddedDocuments('ActiveEffect', [e.id]);
  return { deleted: { id: e.id, name: e.name }, parent: parentLabel };
}
throw new Error('UNKNOWN_EFFECT_ACTION ' + arg.action);
