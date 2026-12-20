const op = String(arg.op || 'list');
const BLOCKING_RE = /Attack Roll|Damage Roll|Saving Throw|Reaction|Midi-QOL|Target Confirmation|Configuration|攻击掷骰|攻击检定|伤害掷骰|伤害检定|豁免检定|属性检定|反应|目标确认/i;
const REACTION_RE = /---+\s*\d+|Reaction|Saving Throw|反应|豁免/i;

function getOpenApps() {
  const apps = [];
  const seen = new Set();
  const pushApp = (w) => {
    if (!w || !w.rendered) return;
    const wid = String(w.id ?? w.appId ?? '');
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
    if (BLOCKING_RE.test(title) || isDialogCtor || isDialogEl) {
      if (wid) seen.add(wid);
      apps.push({ w, wid: wid || title || ctorName || 'dialog', title: title || ctorName || wid || 'dialog', el, bodyText });
    }
  };
  try {
    for (const w of (foundry?.applications?.instances?.values?.() ?? [])) pushApp(w);
  } catch { /* ignore */ }
  try {
    for (const w of Object.values(globalThis.ui?.windows ?? {})) pushApp(w);
  } catch { /* ignore */ }
  return apps;
}

function getButtons(el) {
  if (!el || typeof el.querySelectorAll !== 'function') return [];
  const out = [];
  for (const b of Array.from(el.querySelectorAll('button'))) {
    if (b.disabled) continue;
    if (b.classList?.contains?.('header-control') || b.getAttribute?.('data-action') === 'close') continue;
    const label = String(b.innerText ?? b.textContent ?? '').replace(/\s+/g, ' ').trim();
    const action = String(b.getAttribute?.('data-action') ?? b.getAttribute?.('data-button') ?? '').trim();
    if (!label && !action) continue;
    out.push({ el: b, index: out.length, action: action || null, label: label || action });
  }
  return out;
}

function getOptions(el) {
  if (!el || typeof el.querySelectorAll !== 'function') return [];
  const out = [];
  for (const inp of Array.from(el.querySelectorAll('input[type="radio"], input[type="checkbox"]'))) {
    if (inp.disabled) continue;
    const id = String(inp.id ?? '');
    const lblEl = (id && el.querySelector?.(`label[for="${id}"]`)) || inp.closest?.('label') || inp.parentElement;
    const label = String(lblEl?.innerText ?? lblEl?.textContent ?? inp.value ?? id).replace(/\s+/g, ' ').trim();
    out.push({
      el: inp,
      index: out.length,
      type: String(inp.type || ''),
      value: String(inp.value ?? ''),
      label,
      checked: !!inp.checked
    });
  }
  return out;
}

function describeApp(a) {
  const isCountdown = /---+\s*\d+/.test(a.title);
  const isReaction = isCountdown || REACTION_RE.test(a.title) || a.bodyText.includes('can use a reaction');
  return {
    id: a.wid,
    title: a.title,
    isReaction,
    isCountdown,
    text: a.bodyText.slice(0, 260),
    options: getOptions(a.el).map(({ index, type, value, label, checked }) => ({ index, type, value, label, checked })),
    buttons: getButtons(a.el).map(({ index, action, label }) => ({ index, action, label }))
  };
}

if (op === 'list') {
  return { dialogs: getOpenApps().map(describeApp) };
}

if (op === 'click') {
  const apps = getOpenApps();
  if (apps.length === 0) {
    return { ok: false, code: 'DIALOG_NOT_FOUND', message: '当前没有已打开的阻塞/反应弹窗（可能倒计时已自然结束）。', dialogs: [] };
  }

  let target = null;
  if (arg.id) {
    target = apps.find((a) => a.wid === String(arg.id)) ?? null;
  } else if (arg.match) {
    const q = String(arg.match).toLowerCase();
    target = apps.find((a) => a.title.toLowerCase().includes(q) || a.bodyText.toLowerCase().includes(q)) ?? null;
  } else if (apps.length === 1) {
    target = apps[0];
  } else {
    return {
      ok: false,
      code: 'MULTIPLE_DIALOGS',
      message: `当前有 ${apps.length} 个弹窗，请指定 --id 或 --match。`,
      dialogs: apps.map(describeApp)
    };
  }

  if (!target) {
    return {
      ok: false,
      code: 'DIALOG_NOT_FOUND',
      message: `未找到匹配弹窗（id=${arg.id || ''} match=${arg.match || ''}）。`,
      dialogs: apps.map(describeApp)
    };
  }

  let pickedOption = null;
  if (arg.option) {
    const opts = getOptions(target.el);
    const oq = String(arg.option).toLowerCase();
    const hitOpt =
      opts.find((o) => o.label.toLowerCase() === oq || o.value.toLowerCase() === oq) ??
      opts.find((o) => o.label.toLowerCase().includes(oq) || o.value.toLowerCase().includes(oq)) ??
      null;
    if (!hitOpt) {
      return {
        ok: false,
        code: 'OPTION_NOT_FOUND',
        message: `未找到选项 "${arg.option}"`,
        dialogs: [describeApp(target)]
      };
    }
    if (!hitOpt.el.checked) {
      hitOpt.el.click?.();
      hitOpt.el.checked = true;
      if (typeof Event === 'function') {
        hitOpt.el.dispatchEvent?.(new Event('change', { bubbles: true }));
      }
    }
    pickedOption = hitOpt.label;
  }

  const buttons = getButtons(target.el);
  let hitBtn = null;
  if (arg.index !== null && arg.index !== undefined && Number.isInteger(Number(arg.index))) {
    hitBtn = buttons[Number(arg.index)] ?? null;
  } else if (arg.button) {
    const bq = String(arg.button).toLowerCase();
    hitBtn =
      buttons.find((b) => b.label.toLowerCase() === bq || String(b.action || '').toLowerCase() === bq) ??
      buttons.find((b) => b.label.toLowerCase().includes(bq) || String(b.action || '').toLowerCase().includes(bq)) ??
      null;
  }

  if (!hitBtn) {
    return {
      ok: false,
      code: 'BUTTON_NOT_FOUND',
      message: `未找到按钮（button=${arg.button || ''} index=${arg.index ?? ''}）`,
      dialogs: [describeApp(target)]
    };
  }

  const beforeIds = new Set((game.messages?.contents ?? []).map((m) => String(m.id ?? '')));
  if (typeof hitBtn.el.click === 'function') {
    hitBtn.el.click();
  } else if (typeof hitBtn.el.onClick === 'function') {
    await hitBtn.el.onClick();
  }

  const waitMs = Math.max(50, Math.min(5000, Number(arg.waitMs ?? 800)));
  const endAt = Date.now() + waitMs;
  let closed = false;
  while (Date.now() < endAt) {
    const stillOpen = getOpenApps().some((a) => a.wid === target.wid);
    if (!stillOpen) {
      closed = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 80));
  }
  // Brief settle for Midi-QOL follow-up HP/chat sync after dialog closes
  if (closed) await new Promise((r) => setTimeout(r, 150));

  const newMsgs = (game.messages?.contents ?? [])
    .filter((m) => m && !beforeIds.has(String(m.id ?? '')))
    .map((m) => ({
      id: m.id,
      speaker: m.speaker?.alias ?? m.speaker?.token ?? '',
      type: m.flags?.['midi-qol']?.messageType ?? null,
      text: String(m.content ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140)
    }));

  return {
    ok: true,
    clicked: {
      dialogId: target.wid,
      title: target.title,
      option: pickedOption,
      button: hitBtn.label,
      action: hitBtn.action
    },
    closed,
    remainingDialogs: getOpenApps().map(describeApp),
    newMessages: newMsgs
  };
}

throw new Error('UNKNOWN_DIALOG_OP ' + op);
