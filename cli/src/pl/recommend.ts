import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { getCombatEngine, type CombatAction } from '../core/combat-engine.ts';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';
import { truncateOneLine } from './guards.ts';
import { runPlSnippet } from './snippets.ts';
import {
  generateRecId,
  getBattleActionsCached,
  saveRecommendation,
  type PlRecommendationOp,
  type PlRecommendationOption,
  type PlRecommendationRecord
} from './state.ts';

export interface LiveSnapshot {
  ready: boolean;
  userId: string;
  userName: string;
  isGM: boolean;
  battleId: string | null;
  started: boolean;
  round: number | null;
  turnIndex: number | null;
  activeTokenId: string | null;
  activeName: string | null;
  activeActorId: string | null;
  activeActorName: string | null;
  activeActorType: string | null;
  activeIsMine: boolean;
  activeHp: { value: number | null; max: number | null; temp: number } | null;
  resources: {
    spells?: Record<string, { value: number; max: number }>;
    resources?: Record<string, { label: string; value: number; max: number }>;
    itemUses?: Array<{ id: string | null; name: string; value: number; max: number; spent: number }>;
    concentration?: string | null;
    hp?: unknown;
  };
  openDialogs: string[];
  sceneTokens: Array<{
    tokenId: string;
    name: string | null;
    isMine: boolean;
    observable: boolean;
    hp: { value: number | null; max: number | null; temp: number } | null;
    barPct: number | null;
    defeated: boolean;
  }>;
  combatantTokenIds: string[];
}

const OPT_KEYS = new Set(['id', 'label', 'rationale', 'risk', 'executable', 'ops', 'manual']);
const OP_KEYS = new Set(['actionId', 'targetTokenIds', 'input']);
const INPUT_KEYS = new Set([
  'attackRollMode',
  'attackMode',
  'spellLevel',
  'declaredRiders',
  'selections',
  'allocation',
  'targetSpec'
]);

function parseIntArg(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export async function runRecommendCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      file: { type: 'string', default: '' },
      json: { type: 'string', default: '' },
      ttl: { type: 'string', default: '900' },
      'max-options': { type: 'string', default: '6' },
      'max-ops': { type: 'string', default: '8' },
      'refresh-actions': { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log(
      '用法: fvtt-pl recommend (--file <path> | --json <str>) [--ttl 900] [--refresh-actions] [--config <path>]'
    );
    return 0;
  }

  if (!values.file && !values.json) {
    throw new CliError('PL_REC_INVALID', '请提供 --file 或 --json。');
  }
  if (values.file && values.json) {
    throw new CliError('PL_REC_INVALID', '不能同时传 --file 与 --json。');
  }

  const ttlSec = parseIntArg(values.ttl, 900);
  const maxOptions = parseIntArg(values['max-options'], 6);
  const maxOps = parseIntArg(values['max-ops'], 8);
  if (ttlSec < 30 || ttlSec > 7200) {
    throw new CliError('PL_BAD_TTL', 'ttl 需在 30..7200 秒之间。');
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const engine = getCombatEngine(cfg);
  const rawText = values.json
    ? values.json
    : fs.readFileSync(path.resolve(values.file), 'utf8').replace(/^\uFEFF/, '');

  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(rawText);
  } catch (err) {
    throw new CliError('PL_REC_INVALID', `推荐 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!rawParsed || typeof rawParsed !== 'object' || Array.isArray(rawParsed)) {
    throw new CliError('PL_REC_INVALID', '顶层必须是 JSON 对象。');
  }
  const raw = rawParsed as Record<string, unknown>;
  if (!('options' in raw) || !Array.isArray(raw.options)) {
    throw new CliError('PL_REC_INVALID', '缺少 options 数组。');
  }
  const rawOptions = raw.options;
  if (rawOptions.length < 1 || rawOptions.length > maxOptions) {
    throw new CliError('PL_REC_INVALID', `options 数量需在 1..${maxOptions}`);
  }

  const session = new CdpSession(cfg);
  try {
    const live = await runPlSnippet<LiveSnapshot>(session, 'live');
    if (live?.ready !== true) {
      throw new CliError('FOUNDRY_NOT_READY', 'Foundry 页面尚未 ready；请确认浏览器里的游戏页已就绪。');
    }
    if (!live.battleId || live.started !== true) {
      throw new CliError('PL_NO_ACTIVE_COMBAT', '当前没有进行中的战斗。');
    }
    if (live.activeIsMine !== true) {
      throw new CliError('PL_NOT_MY_TURN', '现在不是您的回合；等 fvtt-pl watch 唤醒后再推荐。');
    }
    if (live.round == null || live.turnIndex == null || !live.activeTokenId) {
      throw new CliError('PL_BAD_TURN_STATE', '缺少 round/turn/activeTokenId。');
    }

    const turn = await engine.getPlTurnContext(cfg, undefined, session);
    if (turn.ended || !turn.battleId) {
      throw new CliError('PL_NO_ACTIVE_COMBAT', 'turn-context 显示战斗已结束。');
    }
    if (
      String(turn.battleId) !== String(live.battleId) ||
      String(turn.turn?.tokenId ?? '') !== String(live.activeTokenId) ||
      Number(turn.turn?.round) !== Number(live.round) ||
      Number(turn.turn?.index) !== Number(live.turnIndex)
    ) {
      throw new CliError('PL_TURN_CHANGED', '实时回合已变化，请重读 fvtt-pl status 后再推荐。');
    }

    const availSet = new Set((turn.actor?.availableActionIds ?? []).map(String));

    const loadImmediateMap = async (forceRefresh: boolean) => {
      const bc = await getBattleActionsCached(cfg, live.battleId!, [live.activeTokenId!], forceRefresh, undefined, session);
      const myCb = bc.combatants.find((c) => String(c.tokenId) === String(live.activeTokenId));
      const map = new Map<string, CombatAction>();
      if (myCb) {
        for (const a of myCb.actions ?? []) {
          if (a.input?.supported === true && a.input?.execution === 'immediate') {
            map.set(String(a.id), a);
          }
        }
      }
      return { map, fromCache: bc.fromCache };
    };

    let immRes = await loadImmediateMap(values['refresh-actions']);
    let immediate = immRes.map;

    if (immRes.fromCache) {
      let needRefresh = false;
      for (const ro of rawOptions) {
        if (ro && typeof ro === 'object' && !Array.isArray(ro)) {
          const recOpt = ro as Record<string, unknown>;
          if (recOpt.executable === true && Array.isArray(recOpt.ops)) {
            for (const rop of recOpt.ops) {
              const aid =
                rop && typeof rop === 'object' && !Array.isArray(rop) && typeof (rop as Record<string, unknown>).actionId === 'string'
                  ? String((rop as Record<string, unknown>).actionId)
                  : '';
              if (aid && availSet.has(aid) && !immediate.has(aid)) {
                needRefresh = true;
                break;
              }
            }
          }
        }
        if (needRefresh) break;
      }
      if (needRefresh) {
        immediate = (await loadImmediateMap(true)).map;
      }
    }

    const sceneIdSet = new Set((live.sceneTokens ?? []).map((t) => String(t.tokenId)));
    const options: PlRecommendationOption[] = [];
    const seenIds = new Set<string>();

    for (const o of rawOptions) {
      if (!o || typeof o !== 'object' || Array.isArray(o)) {
        throw new CliError('PL_REC_INVALID', 'option 必须是对象。');
      }
      const obj = o as Record<string, unknown>;
      for (const k of Object.keys(obj)) {
        if (!OPT_KEYS.has(k)) throw new CliError('PL_REC_INVALID', `option 含未知键: ${k}`);
      }
      const oid = typeof obj.id === 'string' ? obj.id : '';
      if (!/^[A-Za-z][A-Za-z0-9_-]{0,15}$/.test(oid)) {
        throw new CliError('PL_REC_INVALID', `option.id 非法: '${oid}'（字母开头，最长16，仅字母数字_-）`);
      }
      if (seenIds.has(oid)) throw new CliError('PL_REC_INVALID', `option.id 重复: ${oid}`);
      seenIds.add(oid);

      const label = typeof obj.label === 'string' ? obj.label.trim() : '';
      if (!label || label.length > 200) {
        throw new CliError('PL_REC_INVALID', `option ${oid} 缺少 label 或过长。`);
      }

      const opt: PlRecommendationOption = { id: oid, label, executable: obj.executable === true };
      if ('rationale' in obj && obj.rationale !== undefined) {
        const r = String(obj.rationale);
        if (r.length > 1500) throw new CliError('PL_REC_INVALID', `option ${oid} rationale 过长`);
        opt.rationale = r;
      }
      if ('risk' in obj && obj.risk !== undefined) {
        const r = String(obj.risk);
        if (r.length > 1500) throw new CliError('PL_REC_INVALID', `option ${oid} risk 过长`);
        opt.risk = r;
      }

      if (!opt.executable) {
        if ('manual' in obj && obj.manual !== undefined) opt.manual = String(obj.manual);
        options.push(opt);
        continue;
      }

      if (!Array.isArray(obj.ops)) {
        throw new CliError('PL_REC_INVALID', `option ${oid} executable=true 但缺少 ops。`);
      }
      if (obj.ops.length < 1 || obj.ops.length > maxOps) {
        throw new CliError('PL_REC_INVALID', `option ${oid} ops 数量需在 1..${maxOps}`);
      }

      const opsNorm: PlRecommendationOp[] = [];
      let opIdx = 0;
      for (const rawOp of obj.ops) {
        opIdx += 1;
        if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) {
          throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} 必须是对象。`);
        }
        const opObj = rawOp as Record<string, unknown>;
        for (const k of Object.keys(opObj)) {
          if (!OP_KEYS.has(k)) {
            throw new CliError(
              'PL_REC_INVALID',
              `option ${oid} op#${opIdx} 含未知键: ${k}（只支持 actionId/targetTokenIds/input）`
            );
          }
        }
        const aid = typeof opObj.actionId === 'string' ? opObj.actionId : '';
        if (!aid) throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} 缺少 actionId。`);
        if (!availSet.has(aid)) {
          throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} actionId 不属于当前行动者或不可执行: ${aid}`);
        }
        if (!immediate.has(aid)) {
          throw new CliError(
            'PL_REC_INVALID',
            `option ${oid} op#${opIdx} actionId 不是 execution=immediate（模板/等待人类类不能一键执行）: ${aid}`
          );
        }

        let tids: string[] = [];
        if ('targetTokenIds' in opObj && opObj.targetTokenIds !== undefined) {
          if (!Array.isArray(opObj.targetTokenIds)) {
            throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} targetTokenIds 必须是字符串数组。`);
          }
          tids = opObj.targetTokenIds.map(String);
          if (tids.length > 30) throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} 目标过多。`);
        }
        for (const t of tids) {
          if (!t || !sceneIdSet.has(t)) {
            throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} 目标 token 不在当前场景: ${t}`);
          }
        }

        const spec: PlRecommendationOp = { actionId: aid, targetTokenIds: tids };
        if ('input' in opObj && opObj.input !== undefined && opObj.input !== null) {
          if (typeof opObj.input !== 'object' || Array.isArray(opObj.input)) {
            throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} input 必须是对象。`);
          }
          const inpObj = opObj.input as Record<string, unknown>;
          const inputClean: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(inpObj)) {
            if (!INPUT_KEYS.has(k)) {
              throw new CliError(
                'PL_REC_INVALID',
                `option ${oid} op#${opIdx} input 含不支持的键: ${k}（允许: ${Array.from(INPUT_KEYS).join(',')}）`
              );
            }
            inputClean[k] = v;
          }
          spec.input = inputClean;
        }
        if (JSON.stringify(spec).length > 20000) {
          throw new CliError('PL_REC_INVALID', `option ${oid} op#${opIdx} 过于庞大。`);
        }
        opsNorm.push(spec);
      }

      opt.ops = opsNorm;
      options.push(opt);
    }

    const now = new Date();
    const recId = generateRecId();
    const rec: PlRecommendationRecord = {
      schema: 'pl.recommend.v1',
      recId,
      status: 'issued',
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + ttlSec * 1000).toISOString(),
      userId: String(live.userId),
      userName: String(live.userName),
      battleId: String(live.battleId),
      round: Number(live.round),
      turnIndex: Number(live.turnIndex),
      tokenId: String(live.activeTokenId),
      activeName: String(live.activeName ?? ''),
      actorId: String(live.activeActorId ?? ''),
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      options
    };

    const recPath = saveRecommendation(cfg, rec, true);

    console.log(
      `PL_REC id=${recId} battle=${rec.battleId} R${rec.round} i${rec.turnIndex} token=${rec.tokenId} name="${rec.activeName}" expires=${rec.expiresAt}`
    );
    if (live.activeHp && live.activeHp.value != null && Number(live.activeHp.value) <= 0) {
      console.log(
        `PL_WARN_ZERO_HP 当前角色 HP=${live.activeHp.value}，若为玩家角色请优先核对死亡豁免，不要直接一键执行普通动作。`
      );
    }
    if ((live.openDialogs ?? []).length > 0) {
      console.log(`PL_WARN_DIALOGS 页面存在待处理弹窗: ${live.openDialogs.join(', ')}`);
    }
    for (const o of options) {
      if (o.executable) {
        const names = (o.ops ?? []).map((op) => immediate.get(op.actionId)?.name ?? op.actionId);
        console.log(`  OPTION ${o.id} exec=1 label="${o.label}" ops=${o.ops?.length ?? 0} :: ${names.join(' ; ')}`);
      } else {
        console.log(`  OPTION ${o.id} exec=0 label="${o.label}" manual="${truncateOneLine(o.manual, 120)}"`);
      }
    }
    console.log(`STORE ${recPath}`);
    console.log(
      `NEXT 向玩家展示后等待：玩家说「执行 <选项>」（或等价的一次确认）才运行 fvtt-pl execute --rec-id ${recId} --option <选项> --confirm`
    );
    return 0;
  } finally {
    session.close();
  }
}
