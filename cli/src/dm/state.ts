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
  actorType?: string | null;
  disposition?: number;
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
  effects?: string[];
  defeated: boolean | null;
  initiative: number | null;
}

interface StateActiveDetail {
  tokenId: string;
  name: string;
  concentration: string | null;
  slots: Record<string, { value: number; max: number }>;
  resources: Record<string, { value: number; max: number; label?: string }>;
  itemUses: Record<string, { value: number; max: number }>;
  economy: { action: string; bonus: string; reaction: string; move: string } | null;
}

interface StateRecentRoll {
  id: string;
  speaker: string;
  type: string;
  d20: unknown;
  total: number | null;
  isHit: boolean | null;
  isCritical: boolean | null;
  dmg: string[];
}

interface StateResult {
  battleId: string | null;
  round?: number | null;
  index?: number | null;
  started?: boolean;
  active?: { tokenId: string; name: string } | null;
  tokens?: StateToken[];
  dist?: Array<[string, string, number]>;
  activeDetail?: StateActiveDetail | null;
  recentRolls?: StateRecentRoll[] | null;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm state [options]',
      '',
      '选项:',
      '  --brief            单 WS 紧凑战中侦查（当前行动者资源/uses/经济、存活单位 HP/状态/效果/距、最近掷骰）',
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
      brief: { type: 'boolean', default: false },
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
      allDistances: values.full || values['all-distances'],
      brief: values.brief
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

    if (values.brief) {
      if (values.json) {
        console.log(JSON.stringify(d));
        return 0;
      }
      console.log(`BATTLE ${d.battleId} R${d.round ?? ''} i${d.index ?? ''} turn=${actName}(${actId})`);
      const ad = d.activeDetail;
      const actTok = (d.tokens ?? []).find((t) => t.id === actId);
      if (ad) {
        const tempPart = actTok && Number(actTok.temp) > 0 ? `+${actTok.temp}` : '';
        const slotParts = Object.entries(ad.slots ?? {}).map(([k, v]) => `${k}=${v.value}/${v.max}`);
        const resParts = Object.entries(ad.resources ?? {}).map(([, v]) => `${v.label || 'res'}=${v.value}/${v.max}`);
        const useParts = Object.entries(ad.itemUses ?? {}).map(([k, v]) => `${k}=${v.value}/${v.max}`);
        const ecoPart = ad.economy
          ? `eco=[act=${ad.economy.action} bon=${ad.economy.bonus} rea=${ad.economy.reaction} move=${ad.economy.move}]`
          : '';
        const bits = [
          `ACTIVE ${getTokenLabel(tags, actId)}`,
          actTok ? `hp=${actTok.hp ?? '?'}/${actTok.max ?? '?'}${tempPart}` : '',
          `conc=${ad.concentration ?? '-'}`,
          slotParts.length ? `slots=[${slotParts.join(',')}]` : '',
          resParts.length ? `res=[${resParts.join(',')}]` : '',
          useParts.length ? `uses=[${useParts.join(',')}]` : '',
          ecoPart
        ].filter(Boolean);
        console.log(bits.join(' '));
      }
      const distMap = new Map<string, number>();
      for (const [a, b, distVal] of d.dist ?? []) {
        if (a === actId) distMap.set(b, distVal);
        else if (b === actId) distMap.set(a, distVal);
      }
      let defeatedCount = 0;
      for (const t of d.tokens ?? []) {
        if (t.defeated && t.actorType !== 'character') {
          defeatedCount += 1;
          continue;
        }
        const side = (t.disposition ?? 0) > 0 ? 'ALLY' : (t.disposition ?? 0) < 0 ? 'FOE ' : 'NEUT';
        const tempPart = Number(t.temp) > 0 ? `+${t.temp}` : '';
        const dVal = distMap.has(t.id) ? ` dist=${distMap.get(t.id)}ft` : '';
        const cond = (t.conditions ?? []).length ? ` [${t.conditions.join(',')}]` : '';
        const eff = (t.effects ?? []).length ? ` {${t.effects!.join(', ')}}` : '';
        const def = t.defeated ? ' DEFEATED' : '';
        const label = getTokenLabel(tags, t.id);
        const namePart = label === t.id ? `${t.name}(${t.id})` : `${label}/${t.name}(${t.id})`;
        const curMark = t.id === actId ? '*' : ' ';
        const initPart = t.initiative != null ? ` init=${t.initiative}` : '';
        console.log(
          `${curMark} ${side} ${namePart} hp=${t.hp ?? '?'}/${t.max ?? '?'}${tempPart} ac=${t.ac ?? '?'} (${t.col},${t.row})${initPart}${dVal}${cond}${eff}${def}`
        );
      }
      if (defeatedCount > 0) console.log(`  (${defeatedCount} defeated NPCs hidden)`);
      for (const rr of d.recentRolls ?? []) {
        const rBits: string[] = [];
        if (rr.d20 != null) rBits.push(`d20=${String(rr.d20)}`);
        if (rr.total != null) rBits.push(`total=${rr.total}`);
        if (rr.isHit != null) rBits.push(`hit=${String(rr.isHit)}`);
        if (rr.isCritical != null) rBits.push(`crit=${String(rr.isCritical)}`);
        if (rr.dmg.length) rBits.push(`dmg=[${rr.dmg.join(',')}]`);
        console.log(`RECENT ${rr.speaker || rr.type}: ${rBits.join(' ')}`);
      }
      return 0;
    }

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
        const useParts = Object.entries(turnCtx.actor.itemUses ?? {}).map(([k, v]) => `${k}=${v.value}/${v.max}`);
        const conc = turnCtx.actor.concentration ? 'yes' : '-';
        const cond2 = (turnCtx.actor.conditions ?? []).join(',');
        const avail = turnCtx.actor.availableActionIds ?? [];
        const tokLabel = getTokenLabel(tags, turnCtx.turn?.tokenId ?? actId);
        const usesSeg = useParts.length ? ` uses=[${useParts.join(',')}]` : '';
        console.log(
          `ACTOR ${tokLabel} hp=${turnCtx.actor.hp?.value ?? '?'} conc=${conc} res=[${resParts.join(',')}]${usesSeg} cond=[${cond2}] nActions=${avail.length}`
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
