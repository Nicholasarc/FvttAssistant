// Shared spell preparation/usability rules for dnd5e 4.x (boolean preparation.prepared)
// and dnd5e 5.x (numeric system.prepared: 0=unprepared, 1=prepared, 2=always).
function isSpellUnprepared(item) {
  if (item?.type !== 'spell') return false;
  const level = Number(item.system?.level ?? 0);
  if (!Number.isFinite(level) || level <= 0) return false;
  const method = String(item.system?.method ?? item.system?.preparation?.mode ?? '').toLowerCase();
  if (method === 'atwill' || method === 'innate' || method === 'always' || method === 'pact' || method === 'ritual') {
    return false;
  }
  if (item.system?.prepared === 0 || item.system?.prepared === false) return true;
  if (item.system?.preparation?.mode === 'prepared' && item.system?.preparation?.prepared === false) return true;
  if (typeof item.system?.preparation?.prepared === 'boolean') return !item.system.preparation.prepared;
  return false;
}

function isSpellUsable(item) {
  if (item?.type !== 'spell') return true;
  return !isSpellUnprepared(item);
}
