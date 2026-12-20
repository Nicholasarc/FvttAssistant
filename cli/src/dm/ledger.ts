import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, loadJsonObjectFromFileOrInline, parseFloatArg } from './guards.ts';
import { formatLedger, saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSnippet } from './snippets.ts';

const VALID_ACTIONS = new Set(['show', 'init', 'spend', 'record', 'override', 'sync', 'journal', 'reconcile']);
const VALID_KINDS = new Set([
  'action',
  'bonus',
  'reaction',
  'legendary',
  'lair',
  'legendaryResistance',
  'movement',
  'manual',
  'other'
]);

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm ledger <show|init|spend|record|override|sync|journal|reconcile> [options]',
      '',
      '选项:',
      '  --battle-id <id>        战斗 ID（省略则用当前活动战斗）',
      '  --token <id>            目标 token ID（spend / record 必需）',
      '  --kind <kind>           预算/事件类型: action|bonus|reaction|legendary|lair|legendaryResistance|movement|manual|other',
      '  --amount <n>            数量（默认 1）',
      '  --label <text>          事项说明（spend / record 必需）',
      '  --detail <text>         补充详情',
      '  --force                 超预算强行放行',
      '  --overrides-file <path> 预算覆盖 JSON 文件（init / override）',
      '  --overrides-json <json> 预算覆盖 JSON 字符串（Windows 建议用 --overrides-file）',
      '  --json                  输出 JSON',
      '  --config <path>         指定配置文件路径'
    ].join('\n')
  );
}

export async function runLedgerCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      action: { type: 'string', default: '' },
      'battle-id': { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      kind: { type: 'string', default: 'manual' },
      amount: { type: 'string', default: '1' },
      label: { type: 'string', default: '' },
      detail: { type: 'string', default: '' },
      force: { type: 'boolean', default: false },
      'overrides-file': { type: 'string', default: '' },
      'overrides-json': { type: 'string', default: '' },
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

  const action = (positionals[0] || values.action || 'show').trim().toLowerCase();
  if (!VALID_ACTIONS.has(action)) {
    throw new CliError('LEDGER_UNKNOWN_ACTION', `未知 ledger 子动作: ${action}`, 2);
  }
  if (!VALID_KINDS.has(values.kind)) {
    throw new CliError('LEDGER_UNKNOWN_KIND', `未知预算类型: ${values.kind}`, 2);
  }

  const amount = parseFloatArg(values.amount, 1);
  const overrides = loadJsonObjectFromFileOrInline(values['overrides-file'], values['overrides-json'], 'overrides');

  if ((action === 'spend' || action === 'record') && (!values.token || !values.label)) {
    throw new CliError('LEDGER_BAD_ARGS', 'spend / record 需要 --token 和 --label', 2);
  }
  if (action === 'override' && !overrides) {
    throw new CliError('LEDGER_BAD_ARGS', 'override 需要 --overrides-file 或 --overrides-json', 2);
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    const d = await runDmSnippet<{
      ledger?: DeputyLedger;
      changed?: unknown[];
      journalId?: string;
    }>(
      session,
      'ledger',
      {
        action,
        battleId: values['battle-id'].trim(),
        tokenId: values.token.trim(),
        kind: values.kind,
        amount,
        label: values.label,
        detail: values.detail,
        force: values.force,
        overrides
      },
      { withLib: true }
    );

    if (d.ledger) saveLedgerMirror(cfg, d.ledger);

    if (values.json) {
      console.log(JSON.stringify(d));
      return 0;
    }

    if (action === 'spend') {
      console.log(`SPENT ${values.kind} x${amount}`);
      console.log(formatLedger(d.ledger));
    } else if (action === 'sync') {
      console.log(`SYNC changed=${JSON.stringify(d.changed ?? [])}`);
      console.log(formatLedger(d.ledger));
    } else if (action === 'reconcile') {
      console.log(`RECONCILE changed=${JSON.stringify(d.changed ?? [])}`);
      console.log(formatLedger(d.ledger));
    } else if (action === 'journal') {
      console.log(`JOURNAL ${d.journalId ?? ''}`);
    } else {
      console.log(formatLedger(d.ledger));
    }
    return 0;
  } finally {
    session.close();
  }
}
