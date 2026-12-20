import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, loadJsonObjectFromFileOrInline, parseFloatArg, parseIntArg } from './guards.ts';
import { saveLedgerMirror, type DeputyLedger } from './ledger-mirror.ts';
import { runDmSnippet } from './snippets.ts';

interface OaCandidate {
  tokenId: string;
  name: string;
  distBefore: number;
  distAfter: number;
  reactionAvailable: boolean;
}

interface MoveResult {
  tokenId: string;
  name: string;
  from: { x: number; y: number };
  after?: { x: number; y: number };
  rawDist: number;
  actualDist?: number;
  terrainMultiplier: number;
  cost: number;
  actualCost?: number;
  budgetBefore: { used: number; max: number };
  budgetAfter?: { used: number; max: number };
  overrun: boolean;
  disengage: boolean;
  dryRun: boolean;
  moved?: boolean;
  err?: string | null;
  oa?: OaCandidate[];
  oaActual?: OaCandidate[];
  ledger?: DeputyLedger | null;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm move --token <id> (--to-col <c> --to-row <r> | --path <json> | --path-file <file>) [options]',
      '',
      '选项:',
      '  --token <id>              移动的 token ID（必需）',
      '  --to-col <n>              目标左上角格列索引（0-based）',
      '  --to-row <n>              目标左上角格行索引（0-based）',
      '  --path <json>             路径点 JSON，如 [[12,10],[13,12]]',
      '  --path-file <file>        路径点 JSON 文件（Windows 推荐）',
      '  --terrain-multiplier <n>  地形倍率（默认 1，困难地形传 2）',
      '  --speed-ft <n>            临时覆盖速度上限（ft）',
      '  --threat-ft <n>           借机威胁半径（默认 5）',
      '  --disengage               扣附赠动作 1 次并跳过借机攻击候选',
      '  --force                   允许超速透支（账本记 [OVERRUN]）',
      '  --dry-run                 只测距、查预算、列 OA，不移动不写账',
      '  --json                    输出 JSON',
      '  --config <path>           指定配置文件路径'
    ].join('\n')
  );
}

export async function runMoveCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      token: { type: 'string', default: '' },
      'to-col': { type: 'string', default: '' },
      'to-row': { type: 'string', default: '' },
      path: { type: 'string', default: '' },
      'path-file': { type: 'string', default: '' },
      'terrain-multiplier': { type: 'string', default: '1' },
      'speed-ft': { type: 'string', default: '0' },
      'threat-ft': { type: 'string', default: '5' },
      disengage: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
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

  const tokenId = values.token.trim();
  if (!tokenId) throw new CliError('MOVE_BAD_ARGS', '需要 --token <id>', 2);

  let points: Array<[number, number]> = [];
  if (values['path-file'] || values.path) {
    const rawPts = loadJsonObjectFromFileOrInline<unknown>(values['path-file'], values.path, 'path');
    if (!Array.isArray(rawPts) || rawPts.length === 0) {
      throw new CliError('MOVE_BAD_PATH', 'path 必须是非空二维数组，如 [[12,10],[13,12]]', 2);
    }
    points = rawPts.map((p) => {
      if (!Array.isArray(p) || p.length < 2) {
        throw new CliError('MOVE_BAD_PATH', 'path 每个点必须是 [col, row]', 2);
      }
      return [Math.trunc(Number(p[0])), Math.trunc(Number(p[1]))];
    });
  } else if (values['to-col'] !== '' && values['to-row'] !== '') {
    const c = parseIntArg(values['to-col'], NaN);
    const r = parseIntArg(values['to-row'], NaN);
    if (!Number.isFinite(c) || !Number.isFinite(r)) {
      throw new CliError('MOVE_BAD_ARGS', '--to-col 和 --to-row 必须是整数', 2);
    }
    points = [[c, r]];
  } else {
    throw new CliError('MOVE_BAD_ARGS', '需要 --to-col/--to-row 或 --path/--path-file', 2);
  }

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    const d = await runDmSnippet<MoveResult>(
      session,
      'move',
      {
        tokenId,
        points,
        terrainMultiplier: parseFloatArg(values['terrain-multiplier'], 1),
        speedFt: parseFloatArg(values['speed-ft'], 0),
        threatFt: parseFloatArg(values['threat-ft'], 5),
        disengage: values.disengage,
        force: values.force,
        dryRun: values['dry-run']
      },
      { withLib: true, timeoutMs: 120000 }
    );

    if (d.ledger) saveLedgerMirror(cfg, d.ledger);

    if (values.json) {
      console.log(JSON.stringify(d));
      return 0;
    }

    if (d.dryRun) {
      console.log(
        `DRYRUN MOVE ${d.name} (${d.tokenId}): raw=${d.rawDist}ft x${d.terrainMultiplier} = ${d.cost}ft | budget ${d.budgetBefore.used}/${d.budgetBefore.max} | overrun=${String(d.overrun)} | from px=(${d.from.x},${d.from.y})`
      );
      for (const t of d.oa ?? []) {
        console.log(
          `  OA-CANDIDATE ${t.name} (${t.tokenId}) dist ${t.distBefore}->${t.distAfter}ft reactionAvailable=${String(t.reactionAvailable)}`
        );
      }
      return 0;
    }

    console.log(
      `MOVE ${d.name} (${d.tokenId}): raw=${d.actualDist ?? d.rawDist}ft x${d.terrainMultiplier} = ${d.actualCost ?? d.cost}ft | to px=(${d.after?.x ?? '?'},${d.after?.y ?? '?'}) | moved=${String(!!d.moved)} | budget ${d.budgetAfter?.used ?? '?'}/${d.budgetAfter?.max ?? '?'}`
    );
    if (d.err) console.log(`  WARN update error: ${d.err}`);
    if (d.overrun) console.log('  OVERRUN: 超出速度预算（已 --force 放行，账本记为透支）');
    if (d.disengage) console.log('  DISENGAGE: 已扣附赠动作 1（不列借机）');
    for (const t of d.oaActual ?? []) {
      const b = Math.round(t.distBefore * 100) / 100;
      const a = Math.round(t.distAfter * 100) / 100;
      console.log(
        `  OA-CANDIDATE ${t.name} (${t.tokenId}) dist ${b}->${a}ft reactionAvailable=${String(t.reactionAvailable)}`
      );
    }
    return 0;
  } finally {
    session.close();
  }
}
