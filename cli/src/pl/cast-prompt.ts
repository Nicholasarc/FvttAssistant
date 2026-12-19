import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';
import { runPlSnippet } from './snippets.ts';

interface CastPromptResult {
  opened?: boolean;
  actorId?: string | null;
  actorName?: string | null;
  tokenId?: string | null;
  itemId?: string | null;
  itemName?: string | null;
  itemType?: string | null;
  activityName?: string | null;
  method?: string;
  activeLayer?: string | null;
  hasTemplatePreview?: boolean;
  appTitles?: string[];
}

export async function runCastPromptCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      item: { type: 'string', default: '' },
      actor: { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      activity: { type: 'string', default: '' },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log(
      '用法: fvtt-pl cast-prompt --item <id|名> [--actor <id|名> | --token <tokenId>] [--activity <id|名>] [--config <path>]'
    );
    console.log('说明: 仅在 Foundry 中为玩家弹出原生的法术/物品使用确认框，绝不代放模板、绝不代掷骰子、绝不跳过确认。');
    return 0;
  }

  if (!values.item) {
    throw new CliError('PL_ITEM_REQUIRED', '请用 --item 指定要弹出确认框的法术或物品 id/名称。');
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const session = new CdpSession(cfg);
  try {
    const res = await runPlSnippet<CastPromptResult>(session, 'cast-prompt', {
      item: values.item,
      actor: values.actor,
      token: values.token,
      activity: values.activity
    });
    if (!res?.opened) {
      throw new CliError('PL_CAST_PROMPT_FAILED', '未能弹出确认框。');
    }
    const actPart = res.activityName ? ` activity="${res.activityName}"` : '';
    console.log(
      `PL_CAST_PROMPT_OPENED actor="${res.actorName ?? ''}" [${res.actorId ?? ''}] item="${res.itemName ?? ''}" [${res.itemId ?? ''}] type=${res.itemType ?? ''}${actPart} via=${res.method ?? ''}`
    );
    if (res.appTitles?.length || res.hasTemplatePreview || res.activeLayer) {
      console.log(
        `  UI layer=${res.activeLayer ?? ''} templatePreview=${res.hasTemplatePreview ? 'yes' : 'no'} apps=[${(res.appTitles ?? []).join(', ')}]`
      );
    }
    return 0;
  } finally {
    session.close();
  }
}
