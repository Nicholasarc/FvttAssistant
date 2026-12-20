import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, parseIntArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

interface DialogOptionInfo {
  index: number;
  type: string;
  value: string;
  label: string;
  checked: boolean;
}

interface DialogButtonInfo {
  index: number;
  action: string | null;
  label: string;
}

interface DialogInfo {
  id: string;
  title: string;
  isReaction: boolean;
  isCountdown: boolean;
  text: string;
  options: DialogOptionInfo[];
  buttons: DialogButtonInfo[];
}

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm dialog list [options]                                   查看当前页面打开的 Midi-QOL / Foundry 弹窗与按钮',
      '  fvtt-dm dialog click (--button <名> | --index <n>) [options]    点击原生弹窗按钮（仅 DM 授权代操时使用，AI 自行决策）',
      '',
      '选项:',
      '  --id <dialogId>      指定弹窗 ID（仅 1 个弹窗时可省略）',
      '  --match <text>       按标题或正文子串匹配弹窗',
      '  --option <label>     先选中弹窗内的单选/复选反应项（如 "Shield"）',
      '  --button <label>     要点击的按钮文字或 data-action（如 "Yes" / "No" / "Shield"）',
      '  --index <n>          要点击的按钮序号（0-based，与 --button 二选一）',
      '  --wait-ms <ms>       点击后等待弹窗关闭的超时（默认 800）',
      '  --json               输出原始 JSON',
      '  --config <path>      指定配置文件路径'
    ].join('\n')
  );
}

function formatDialog(d: DialogInfo): string[] {
  const lines: string[] = [];
  const tags = [d.isReaction ? 'reaction' : '', d.isCountdown ? 'countdown' : ''].filter(Boolean).join(',');
  lines.push(`DIALOG id=${d.id} title="${d.title}"${tags ? ` [${tags}]` : ''}`);
  if (d.text) lines.push(`  text: ${d.text}`);
  if (d.options.length > 0) {
    const optStr = d.options.map((o) => `[${o.index}]${o.checked ? '*' : ''}${o.label}`).join(' | ');
    lines.push(`  options: ${optStr}`);
  }
  const btnStr = d.buttons.map((b) => `[${b.index}] "${b.label}"${b.action ? ` (${b.action})` : ''}`).join(' | ');
  lines.push(`  buttons: ${btnStr || '(none)'}`);
  return lines;
}

export async function runDialogCommand(argv: string[]): Promise<number> {
  let sub = 'list';
  let rest = argv;
  if (argv[0] && !argv[0].startsWith('-')) {
    sub = argv[0].trim().toLowerCase();
    rest = argv.slice(1);
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      id: { type: 'string', default: '' },
      match: { type: 'string', default: '' },
      option: { type: 'string', default: '' },
      button: { type: 'string', default: '' },
      index: { type: 'string', default: '' },
      'wait-ms': { type: 'string', default: '800' },
      json: { type: 'boolean', default: false },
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
  if (sub !== 'list' && sub !== 'click') {
    throw new CliError('DIALOG_UNKNOWN_SUB', `未知 dialog 子命令: ${sub}（可用: list, click）`, 2);
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    if (sub === 'list') {
      const res = await runDmSnippet<{ dialogs: DialogInfo[] }>(session, 'dialog', { op: 'list' });
      if (values.json) {
        console.log(JSON.stringify(res));
        return 0;
      }
      const list = res?.dialogs ?? [];
      if (list.length === 0) {
        console.log('DIALOGS (none)');
        return 0;
      }
      for (const d of list) {
        for (const line of formatDialog(d)) console.log(line);
      }
      return 0;
    }

    const idx = values.index !== '' ? parseIntArg(values.index, NaN) : null;
    if (idx !== null && Number.isNaN(idx)) {
      throw new CliError('DIALOG_BAD_ARGS', `非法 --index: ${values.index}`, 2);
    }
    if (!values.button.trim() && idx === null) {
      throw new CliError('DIALOG_BAD_ARGS', 'dialog click 需要指定 --button <label> 或 --index <n>', 2);
    }

    try {
      await session.bringToFront(5000);
    } catch { /* ignore */ }

    const res = await runDmSnippet<{
      ok: boolean;
      code?: string;
      message?: string;
      clicked?: { dialogId: string; title: string; option: string | null; button: string; action: string | null };
      closed?: boolean;
      dialogs?: DialogInfo[];
      remainingDialogs?: DialogInfo[];
      newMessages?: Array<{ id: string; speaker: string; type: string | null; text: string }>;
    }>(session, 'dialog', {
      op: 'click',
      id: values.id.trim(),
      match: values.match.trim(),
      option: values.option.trim(),
      button: values.button.trim(),
      index: idx,
      waitMs: parseIntArg(values['wait-ms'], 800)
    });

    if (values.json) {
      console.log(JSON.stringify(res));
      return res?.ok ? 0 : 1;
    }

    if (!res?.ok) {
      console.log(`DIALOG_FAIL ${res?.code ?? 'ERROR'}: ${res?.message ?? ''}`);
      for (const d of res?.dialogs ?? []) {
        for (const line of formatDialog(d)) console.log(line);
      }
      return 1;
    }

    const c = res.clicked!;
    const optPart = c.option ? ` option="${c.option}"` : '';
    console.log(`DIALOG_CLICKED id=${c.dialogId} title="${c.title}"${optPart} button="${c.button}" closed=${String(!!res.closed)}`);
    for (const m of res.newMessages ?? []) {
      console.log(`  MSG ${m.speaker || m.type || m.id}: ${m.text}`);
    }
    if ((res.remainingDialogs ?? []).length > 0) {
      for (const d of res.remainingDialogs!) {
        for (const line of formatDialog(d)) console.log(line);
      }
    }
    return 0;
  } finally {
    session.close();
  }
}
