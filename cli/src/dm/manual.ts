import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, parseFloatArg, splitListArg } from './guards.ts';
import { saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSnippet } from './snippets.ts';

const VALID_MODES = new Set(['damage', 'heal', 'temp', 'set-hp', 'consume', 'condition', 'deathsave', 'chat']);

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm manual <damage|heal|temp|set-hp|consume|condition|deathsave|chat> [options]',
      '',
      '示例:',
      '  fvtt-dm manual damage --token <id> --formula 2d8 --damage-type radiant --label "至圣斩"',
      '  fvtt-dm manual heal --token <id> --amount 25 --label "圣疗"',
      '  fvtt-dm manual consume --token <id> --resource spell1 --amount 1',
      '  fvtt-dm manual condition --token <id> --add poisoned,prone --remove restrained',
      '  fvtt-dm manual deathsave --token <id>',
      '  fvtt-dm manual chat --text "..." [--token <id>]'
    ].join('\n')
  );
}

export async function runManualCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      mode: { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      amount: { type: 'string', default: '0' },
      formula: { type: 'string', default: '' },
      'damage-type': { type: 'string', default: '' },
      resource: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      add: { type: 'string', multiple: true },
      remove: { type: 'string', multiple: true },
      text: { type: 'string', default: '' },
      label: { type: 'string', default: '' },
      detail: { type: 'string', default: '' },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });

  if (values.help) {
    printHelp();
    return 0;
  }

  const mode = (positionals[0] || values.mode || '').trim().toLowerCase();
  if (!VALID_MODES.has(mode)) {
    throw new CliError(
      'MANUAL_UNKNOWN_MODE',
      `未知 manual 模式: ${mode || '(空)'}（可用: damage, heal, temp, set-hp, consume, condition, deathsave, chat）`,
      2
    );
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    const d = await runDmSnippet<{ summary?: string; chatId?: string | null; ledger?: DeputyLedger | null }>(
      session,
      'manual',
      {
        mode,
        tokenId: values.token.trim(),
        amount: parseFloatArg(values.amount, mode === 'consume' ? 1 : 0),
        formula: values.formula.trim(),
        damageType: values['damage-type'].trim(),
        resource: values.resource.trim(),
        itemName: values.item.trim(),
        add: splitListArg(values.add),
        remove: splitListArg(values.remove),
        text: values.text,
        label: values.label,
        detail: values.detail
      },
      { withLib: true, timeoutMs: 120000 }
    );

    if (d.ledger) saveLedgerMirror(cfg, d.ledger);

    if (values.json) {
      console.log(JSON.stringify(d));
      return 0;
    }

    if (d.summary) console.log(d.summary);
    else console.log(JSON.stringify(d));
    if (d.chatId && !d.summary?.includes(d.chatId)) console.log(`chat=${d.chatId}`);
    return 0;
  } finally {
    session.close();
  }
}
