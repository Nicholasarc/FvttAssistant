import { parseArgs } from 'node:util';
import { getCombatEngine, type DmTurnContext } from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig } from './guards.ts';
import { runDmSnippet } from './snippets.ts';
import { getTokenLabel, loadBattleTags } from './tags.ts';

interface StateToken {
  id: string;
  name: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
  col: number;
  row: number;
  hp: number | null;
  max: number | null;
  temp: number;
  ac: number | null;
  conditions: string[];
  defeated: boolean | null;
  initiative: number | null;
}

interface StateResult {
  battleId: string | null;
  round?: number | null;
  index?: number | null;
  started?: boolean;
  active?: { tokenId: string; name: string } | null;
  tokens?: StateToken[];
  dist?: Array<[string, string, number]>;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm state [options]',
      '',
      '选项:',
      '  --quick            跳过 turn-context，仅用单条 CDP WS 读战况与测距',
      '  --all-distances    计算全量上三角两两距离（默认仅测当前行动者到存活目标）',
      '  --full             输出完整字段（含 name/px/id 与全量两两距离）',
      '  --list-actions     附加当前行动者 availableActionIds 全量',
      '  --tags-file <path> 自定义标签映射文件（默认 <stateDir>/battle-tags.json）',
      '  --json             输出 JSON',
      '  --config <path>    指定配置文件路径'
    ].join('\n')
  );
}

export async function runStateCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      quick: { type: 'boolean', default: false },
      'all-distances': { type: 'boolean', default: false },
      full: { type: 'boolean', default: false },
      'list-actions': { type: 'boolean', default: false },
      'tags-file': { type: 'string', default: '' },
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

  const cfg = loadDmConfig(values.config);
  const tags = loadBattleTags(cfg, values['tags-file']);
  const session = new CdpSession(cfg);
  try {
    const d = await runDmSnippet<StateResult>(session, 'state', {
      allDistances: values.full || values['all-distances']
    });

    if (!d || !d.battleId) {
      if (values.json) {
        console.log(JSON.stringify({ battleId: null }));
      } else {
        console.log('NO_ACTIVE_COMBAT（提示：非战斗态查看场景与棋子请用 fvtt-dm scene，查角色/怪物请用 fvtt-dm actors）');
      }
      return 0;
    }

    const actName = d.active?.name ?? 'null';
    const actId = d.active?.tokenId ?? '';

    let turnCtx: DmTurnContext | null = null;
    if (!values.quick || values['list-actions']) {
      turnCtx = await getCombatEngine(cfg).getDmTurnContext(cfg, undefined, session);
      if (turnCtx.battleId !== d.battleId || (actId && turnCtx.turn?.tokenId !== actId)) {
        throw new CliError('REFRESH_TURN', '战况读取期间回合已变化，请重读 state');
      }
    }

    if (values.json) {
      console.log(JSON.stringify({ state: d, turnContext: turnCtx }));
      return 0;
    }

    console.log(`BATTLE ${d.battleId} R${d.round ?? ''} i${d.index ?? ''} started=${String(!!d.started)} turn=${actName}(${actId})`);

    for (const t of d.tokens ?? []) {
      const cond = (t.conditions ?? []).join(',');
      const tempPart = Number(t.temp) > 0 ? `+${t.temp}` : '';
      let line = `${getTokenLabel(tags, t.id)} hp=${t.hp ?? '?'}/${t.max ?? '?'}${tempPart} ac=${t.ac ?? '?'} (${t.col},${t.row}) init=${t.initiative ?? ''}`;
      if (cond) line += ` [${cond}]`;
      if (t.defeated) line += ' DEFEATED';
      if (values.full) line += ` name=${t.name} px=(${t.x}),(${t.y}) id=${t.id}`;
      console.log(line);
    }

    const pairTexts = (d.dist ?? []).map(
      ([a, b, dist]) => `${getTokenLabel(tags, a)}-${getTokenLabel(tags, b)}=${dist}`
    );
    console.log(`DIST ${pairTexts.join(' ')}`);

    if (turnCtx) {
      if (turnCtx.actor) {
        const resParts: string[] = [];
        const resObj = turnCtx.actor.resources ?? {};
        for (const [k, v] of Object.entries(resObj)) {
          if (Number(v) !== 0) resParts.push(`${k}=${String(v)}`);
        }
        const conc = turnCtx.actor.concentration ? 'yes' : '-';
        const cond2 = (turnCtx.actor.conditions ?? []).join(',');
        const avail = turnCtx.actor.availableActionIds ?? [];
        const tokLabel = getTokenLabel(tags, turnCtx.turn?.tokenId ?? actId);
        console.log(
          `ACTOR ${tokLabel} hp=${turnCtx.actor.hp?.value ?? '?'} conc=${conc} res=[${resParts.join(',')}] cond=[${cond2}] nActions=${avail.length}`
        );
        if (values['list-actions']) {
          console.log(`ACTIONS ${avail.join(',')}`);
        }
      } else {
        console.log('NO_ACTIVE_COMBAT');
      }
    }
    return 0;
  } finally {
    session.close();
  }
}
