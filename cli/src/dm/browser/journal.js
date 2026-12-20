// FVTT DM journal 浏览器端脚本：仅 GM 可见日志的列出/创建/更新/删除
const toArr = (c) => (!c ? [] : Array.isArray(c) ? c : Array.isArray(c.contents) ? c.contents : Array.from(c));

const op = String(arg.op || 'list');

if (op === 'list') {
  const search = arg.search ? String(arg.search).toLowerCase() : null;
  let list = toArr(game.journal).map((j) => ({
    id: j.id,
    name: j.name || '',
    pages: toArr(j.pages).map((p) => ({ id: p.id, name: p.name || '', type: p.type || 'text', chars: String(p.text?.content || '').length })),
    ownershipDefault: Number(j.ownership?.default ?? 0)
  }));
  if (search) list = list.filter((j) => j.name.toLowerCase().includes(search));
  return { count: list.length, journals: list };
}

if (op === 'create') {
  const name = String(arg.name || '').trim();
  if (!name) throw new Error('JOURNAL_BAD_ARGS 缺少 --name');
  const pageName = String(arg.pageName || '总览').trim() || '总览';
  const html = String(arg.html || '');
  const ownership = arg.public ? { default: 2 } : { default: 0 };
  const j = await JournalEntry.create({
    name,
    ownership,
    pages: [{ name: pageName, type: 'text', text: { format: 1, content: html } }]
  });
  return {
    id: j.id,
    name: j.name,
    ownership: j.ownership || ownership,
    pages: toArr(j.pages).map((p) => ({ id: p.id, name: p.name, chars: String(p.text?.content || '').length }))
  };
}

if (op === 'update') {
  const id = String(arg.id || '').trim();
  const j = game.journal?.get?.(id) || toArr(game.journal).find((x) => x.id === id);
  if (!j) throw new Error(`JOURNAL_NOT_FOUND 未找到日志: ${id}`);
  const pages = toArr(j.pages);
  const idx = Number(arg.pageIndex ?? 0);
  const page = pages[idx];
  if (!page) throw new Error(`JOURNAL_PAGE_NOT_FOUND 日志 ${id} 没有第 ${idx} 页`);
  const patch = { 'text.content': String(arg.html || '') };
  if (arg.pageName) patch.name = String(arg.pageName);
  await page.update(patch);
  return {
    id: j.id,
    name: j.name,
    pageId: page.id,
    pageName: page.name,
    chars: String(arg.html || '').length
  };
}

if (op === 'delete') {
  const id = String(arg.id || '').trim();
  const j = game.journal?.get?.(id) || toArr(game.journal).find((x) => x.id === id);
  if (!j) throw new Error(`JOURNAL_NOT_FOUND 未找到日志: ${id}`);
  const name = j.name;
  await j.delete();
  return { deleted: true, id, name };
}

throw new Error(`JOURNAL_BAD_OP 未知操作: ${op}`);
