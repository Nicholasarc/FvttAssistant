return Array.from(canvas.tokens.placeables)
  .filter((t) => t.actor)
  .map((t) => ({
    tokenId: t.id,
    name: t.name,
    items: (t.actor.items?.contents ?? []).map((i) => ({
      name: i.name,
      itemId: i.id,
      acts: Array.from(i.system?.activities?.values?.() || []).map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        act: a.activation?.type || '',
        v: a.activation?.value ?? null
      }))
    }))
  }));
