import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';
import { buildTacticalBrief, formatBriefLines } from './brief.ts';
import { truncateOneLine } from './guards.ts';
import { formatPrefsLine, loadPrefs } from './prefs.ts';
import { runPlSnippet } from './snippets.ts';
import { getBattleActionsCached } from './state.ts';

interface HpInfo {
  value: number | null;
  max: number | null;
  temp: number;
}

interface ItemUseInfo {
  id: string | null;
  name: string;
  value: number;
  max: number;
  spent: number;
}

interface StatusActor {
  actorId: string;
  uuid: string | null;
  name: string;
  img: string | null;
  type: string;
  level: number | null;
  hp: HpInfo;
  ac: number | null;
  items: number | null;
  spells: Record<string, { value: number; max: number }>;
  resources: Record<string, { label: string; value: number; max: number }>;
  itemUses: ItemUseInfo[];
  concentration: string | null;
  linkedTokenId: string | null;
}

interface StatusToken {
  tokenId: string;
  name: string | null;
  actorId: string | null;
  mine: boolean;
  observable: boolean;
  linked: boolean;
  actorType: string | null;
  disposition?: number;
  hasPlayerOwner?: boolean;
  isCharacter?: boolean;
  hp: HpInfo | null;
  barPct: number | null;
  ac: number | null;
  conditions: string[];
  col: number;
  row: number;
  initiative: number | null;
  defeated: boolean;
  inCombat: boolean;
}

interface StatusResult {
  ready: boolean;
  isGM: boolean;
  user: { id: string; name: string } | null;
  world: { id: string | null; title: string | null } | null;
  system: { id: string | null; version: string | null } | null;
  battle: {
    id: string;
    round: number;
    index: number | null;
    started: boolean;
    active: {
      tokenId: string | null;
      name: string | null;
      isMine: boolean;
      actorId: string | null;
    } | null;
  } | null;
  myTokens: string[];
  myActors: StatusActor[];
  distances: Array<{ from: string; to: string; name: string | null; feet: number }>;
  tokens: StatusToken[];
}

export async function printStatusWithSession(
  cfg: ReturnType<typeof loadConfig>,
  session: CdpSession,
  opts: { actions: boolean; refreshActions: boolean; full: boolean; json: boolean }
): Promise<void> {
  const s = await runPlSnippet<StatusResult>(session, 'status');
  if (!s || s.ready !== true) {
    throw new CliError('FOUNDRY_NOT_READY', 'Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。');
  }

  const identity = {
    ready: s.ready,
    userId: s.user?.id ?? null,
    name: s.user?.name ?? null,
    isGM: s.isGM === true,
    worldId: s.world?.id ?? null,
    worldTitle: s.world?.title ?? null,
    systemId: s.system?.id ?? null,
    systemVersion: s.system?.version ?? null
  };

  const actionsOut: Array<{
    tokenId: string;
    combatant: string;
    actionId: string;
    itemName?: string;
    name: string;
    kind?: string;
    summary?: string;
    target?: { kind?: string | null; count?: number | null; range?: number | null };
    mode?: string;
    execution?: string;
    supported?: boolean;
    slotAvailable?: boolean;
    spellLevel?: number | null;
    optional: string[];
    required: string[];
  }> = [];

  if (opts.actions && s.battle) {
    const mine = Array.isArray(s.myTokens) ? s.myTokens : [];
    const mineSet = new Set(mine.map(String));
    const bc = await getBattleActionsCached(cfg, String(s.battle.id), mine, opts.refreshActions, undefined, session);
    for (const cb of bc.combatants) {
      if (!mineSet.has(String(cb.tokenId))) continue;
      for (const a of cb.actions ?? []) {
        const contract = a.input ?? {};
        actionsOut.push({
          tokenId: cb.tokenId,
          combatant: cb.name,
          actionId: a.id,
          itemName: a.itemName,
          name: a.name,
          kind: a.kind,
          summary: a.summary,
          target: a.target,
          mode: contract.mode,
          execution: contract.execution,
          supported: contract.supported,
          slotAvailable: a.slotAvailable,
          spellLevel: a.spellLevel,
          optional: Array.isArray(contract.optional) ? contract.optional : [],
          required: Array.isArray(contract.required) ? contract.required : []
        });
      }
    }
  }

  const prefs = loadPrefs(cfg);
  const brief = buildTacticalBrief(
    cfg,
    s.battle ? { id: s.battle.id, round: s.battle.round, index: s.battle.index } : null,
    s.tokens ?? [],
    true
  );

  if (opts.json) {
    console.log(JSON.stringify({ identity, status: s, myActions: actionsOut, prefs, brief }, null, 2));
    return;
  }

  console.log(
    `PL USER ${identity.name ?? ''} [${identity.userId ?? ''}] gm=${identity.isGM ? 'yes' : 'no'} world="${s.world?.title ?? ''}" system=${s.system?.id ?? ''} ${s.system?.version ?? ''}`
  );

  if (s.battle) {
    const act = s.battle.active;
    const actTxt = act
      ? `active="${act.name ?? ''}" [${act.tokenId ?? ''}] mine=${act.isMine ? 'yes' : 'no'}`
      : 'active=none';
    console.log(
      `PL BATTLE ${s.battle.id} R${s.battle.round} i${s.battle.index ?? ''} started=${s.battle.started} ${actTxt}`
    );
    const mineNow = act && act.isMine && s.battle.started ? 'yes' : 'no';
    console.log(`PL TURN mine=${mineNow}`);
  } else {
    console.log('PL BATTLE none');
    console.log('PL TURN mine=no (no active combat)');
  }

  const myToks = (s.tokens ?? []).filter((t) => t.mine);
  console.log(`PL MY TOKENS n=${myToks.length}`);
  for (const t of myToks) {
    const tmp = t.hp && Number(t.hp.temp) > 0 ? `+${t.hp.temp}` : '';
    const cond = (t.conditions ?? []).join(',');
    let line = `  MYTOKEN ${t.name ?? ''} [${t.tokenId}] actor=${t.actorId ?? ''} hp=${t.hp?.value ?? ''}/${t.hp?.max ?? ''}${tmp} ac=${t.ac ?? ''} pos=(${t.col},${t.row}) init=${t.initiative ?? ''}`;
    if (t.defeated) line += ' DEFEATED';
    if (cond) line += ` [${cond}]`;
    console.log(line);
  }

  const myActors = s.myActors ?? [];
  console.log(`PL MY ACTORS n=${myActors.length}`);
  for (const a of myActors) {
    const tmp = a.hp && Number(a.hp.temp) > 0 ? `+${a.hp.temp}` : '';
    const sp = Object.entries(a.spells ?? {}).map(([k, v]) => `${k}=${v.value}/${v.max}`);
    const rs = Object.entries(a.resources ?? {}).map(([k, v]) => `${k}(${v.label})=${v.value}/${v.max}`);
    const iu = (a.itemUses ?? []).filter((u) => u && u.max).map((u) => `${u.name}=${u.value}/${u.max}`);
    const conc = a.concentration || '-';
    let line = `  ACTOR [${a.actorId}] ${a.name} type=${a.type} hp=${a.hp?.value ?? ''}/${a.hp?.max ?? ''}${tmp} ac=${a.ac ?? ''} lvl=${a.level ?? ''} items=${a.items ?? ''}`;
    if (sp.length) line += ` spells=[${sp.join(' ')}]`;
    if (rs.length) line += ` res=[${rs.join(' ')}]`;
    if (iu.length) line += ` uses=[${iu.join(', ')}]`;
    line += ` conc=${conc}`;
    if (a.linkedTokenId) line += ` token=${a.linkedTokenId}`;
    console.log(line);
  }

  if (prefs) {
    console.log(formatPrefsLine(prefs));
  }
  if (brief) {
    for (const bl of formatBriefLines(brief)) {
      console.log(bl);
    }
  }

  const dists = s.distances ?? [];
  if (dists.length > 0) {
    const dParts = dists.map((d) => `${d.name ?? ''}[${d.to}]=${d.feet}ft`);
    console.log(`PL DIST from=${dists[0]!.from} :: ${dParts.join(' ')}`);
  }

  if (opts.full) {
    const allToks = s.tokens ?? [];
    console.log(`PL SCENE TOKENS n=${allToks.length}`);
    for (const t of allToks) {
      const cond = (t.conditions ?? []).join(',');
      const mineMark = t.mine ? '*' : ' ';
      let line: string;
      if (t.observable && t.hp) {
        const tmp = Number(t.hp.temp) > 0 ? `+${t.hp.temp}` : '';
        line = `  TOKEN ${mineMark} ${t.name ?? ''} [${t.tokenId}] actor=${t.actorId ?? ''} type=${t.actorType ?? ''} hp=${t.hp.value ?? ''}/${t.hp.max ?? ''}${tmp} ac=${t.ac ?? ''} pos=(${t.col},${t.row}) init=${t.initiative ?? ''} inCombat=${t.inCombat}`;
      } else {
        const barTxt = t.barPct != null ? `bar=~${t.barPct}%` : 'hp=hidden';
        const sideTxt = t.disposition === 1 ? 'friendly' : t.disposition === -1 ? 'hostile' : (t.hasPlayerOwner || t.isCharacter) ? 'ally?' : 'neutral';
        line = `  TOKEN ${mineMark} ${t.name ?? ''} [${t.tokenId}] side=${sideTxt} ${barTxt} ac=hidden pos=(${t.col},${t.row}) init=${t.initiative ?? ''} inCombat=${t.inCombat}`;
      }
      if (t.defeated) line += ' DEFEATED';
      if (cond) line += ` [${cond}]`;
      console.log(line);
    }
  }

  if (opts.actions) {
    if (actionsOut.length === 0) {
      console.log('PL ACTIONS none（battle-context 未返回我的 token 的可用动作；可能没有战斗或我的 token 不在战斗里）');
    } else {
      console.log(`PL ACTIONS n=${actionsOut.length}`);
      for (const a of actionsOut) {
        const opt = a.optional.join(',');
        const slotTag = a.slotAvailable === false ? ' slots=EMPTY' : '';
        console.log(
          `  ACTION id=${a.actionId} token=${a.tokenId} kind=${a.kind ?? ''} name="${a.name}" summary="${truncateOneLine(a.summary, 120)}" target=${a.target?.kind ?? ''}/${a.target?.count ?? ''}/${a.target?.range ?? ''} mode=${a.mode ?? ''} exec=${a.execution ?? ''} optional=[${opt}]${slotTag}`
        );
      }
    }
  }
}

export async function runStatusCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      actions: { type: 'boolean', default: false },
      'refresh-actions': { type: 'boolean', default: false },
      full: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log(
      '用法: fvtt-pl status [--actions] [--refresh-actions] [--full] [--json] [--config <path>]'
    );
    return 0;
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const session = new CdpSession(cfg);
  try {
    await printStatusWithSession(cfg, session, {
      actions: values.actions,
      refreshActions: values['refresh-actions'],
      full: values.full,
      json: values.json
    });
    return 0;
  } finally {
    session.close();
  }
}
