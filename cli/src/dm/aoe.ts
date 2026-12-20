import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, splitListArg } from './guards.ts';
import { saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSnippet } from './snippets.ts';

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm aoe --source <tokenId> --item <name> --targets <id1,id2> [options]',
      '',
      '副 DM 手动 AoE / 多目标豁免兜底结算:',
      '  --source <id>             施放者 token ID（必需）',
      '  --item <name>             法术/物品名（必需）',
      '  --activity-id <id>        指定 save Activity ID',
      '  --targets <id1,id2>       目标 token ID 列表（必需，逗号分隔或重复传入）',
      '  --save-ability <ab>       覆盖豁免属性（如 dex/con/wis）',
      '  --dc <n>                  覆盖豁免 DC',
      '  --damage <formula>        覆盖伤害公式（如 8d6）',
      '  --damage-type <type>      覆盖伤害类型（如 fire）',
      '  --half-on-save            豁免成功半伤',
      '  --cost <kind>             预算类型（none|action|bonus|legendary|lair）',
      '  --dry-run                 只预检，不掷骰不扣血',
      '  --json                    输出 JSON',
      '  --config <path>           指定配置文件路径'
    ].join('\n')
  );
}

export async function runAoeCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      source: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      'activity-id': { type: 'string', default: '' },
      targets: { type: 'string', multiple: true },
      'save-ability': { type: 'string', default: '' },
      dc: { type: 'string', default: '' },
      damage: { type: 'string', default: '' },
      'damage-type': { type: 'string', default: '' },
      'half-on-save': { type: 'boolean', default: false },
      cost: { type: 'string', default: 'none' },
      'dry-run': { type: 'boolean', default: false },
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

  const sourceTokenId = values.source.trim();
  const itemName = values.item.trim();
  const targets = splitListArg(values.targets);
  if (!sourceTokenId || !itemName || targets.length === 0) {
    throw new CliError('AOE_BAD_ARGS', '需要 --source, --item 和 --targets', 2);
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    const d = await runDmSnippet<{
      dryRun?: boolean;
      source: string;
      item: string;
      ability: string;
      dc: number;
      formula?: string;
      dtype?: string;
      halfOnSave?: boolean;
      targets?: string[];
      damage?: { formula: string; total: number; type: string; halfOnSave: boolean };
      results?: Array<{
        name: string;
        save: { nat: number | null; mod: number; total: number; dc: number; success: boolean };
        damage: { taken: number };
        hp: { before: { hp: number; temp: number }; after: { hp: number; temp: number } };
      }>;
      chatId?: string | null;
      ledgerNote?: string | null;
      defeatSync?: Array<{ name: string; hp: number; defeated: boolean }>;
      ledger?: DeputyLedger | null;
    }>(
      session,
      'aoe',
      {
        sourceTokenId,
        itemName,
        activityId: values['activity-id'].trim(),
        targets,
        saveAbility: values['save-ability'].trim(),
        dc: values.dc.trim(),
        damage: values.damage.trim(),
        damageType: values['damage-type'].trim(),
        halfOnSave: values['half-on-save'],
        cost: values.cost,
        dryRun: values['dry-run']
      },
      { withLib: true, timeoutMs: 200000 }
    );

    if (d.ledger) saveLedgerMirror(cfg, d.ledger);

    if (values.json) {
      console.log(JSON.stringify(d));
      return 0;
    }

    if (d.dryRun) {
      console.log(
        `DRYRUN ${d.source} · ${d.item} | DC ${d.dc} ${d.ability} | dmg ${d.formula ?? ''} ${d.dtype ?? ''} | halfOnSave=${String(!!d.halfOnSave)} | targets=${(d.targets ?? []).join(',')}`
      );
      return 0;
    }

    console.log(
      `AOE ${d.source} · ${d.item} | DC ${d.dc} ${d.ability} | dmg ${d.damage?.formula ?? ''}=${d.damage?.total ?? ''} ${d.damage?.type ?? ''} | halfOnSave=${String(!!d.damage?.halfOnSave)}`
    );
    for (const r of d.results ?? []) {
      const sign = r.save.mod >= 0 ? '+' : '';
      console.log(
        `  ${r.name}: save d20=${r.save.nat ?? '?'}${sign}${r.save.mod}=${r.save.total} vs ${r.save.dc} -> ${r.save.success ? 'success' : 'fail'} | taken ${r.damage.taken} | hp ${r.hp.before.hp}->${r.hp.after.hp} temp ${r.hp.before.temp}->${r.hp.after.temp}`
      );
    }
    if ((d.defeatSync ?? []).length > 0) {
      console.log(
        `DEFEAT-SYNC ${d.defeatSync!.map((x) => `${x.name} hp=${x.hp} defeated=${String(x.defeated)}`).join('; ')}`
      );
    }
    if (d.ledgerNote) console.log(`LEDGER NOTE: ${d.ledgerNote}`);
    if (d.chatId) console.log(`chat=${d.chatId}`);
    return 0;
  } finally {
    session.close();
  }
}
