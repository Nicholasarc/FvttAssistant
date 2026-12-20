import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { extractErrorMessage, isCliError } from '../core/errors.ts';
import { sendDesktopPopup } from '../core/notify.ts';
import { loadDmConfig, parseIntArg, splitListArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

interface WatchHit {
  id: string;
  ts: number;
  type: string;
  speaker: string | null;
  targets: string[];
  isHit: boolean | null;
  itemCardId: string | null;
}

interface DmWatchResult {
  ready?: boolean;
  event?: string;
  eventSource?: string;
  battleId?: string | null;
  ended?: boolean;
  round?: number | null;
  index?: number | null;
  tokenId?: string | null;
  name?: string | null;
  turnKey?: string;
  skipTurnKey?: string;
  rewound?: boolean;
  prevRound?: number | null;
  prevTurn?: number | null;
  lastRound?: number | null;
  lastTurn?: number | null;
  lastTs?: number;
  hits?: WatchHit[];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm watch [options]',
      '',
      '事件驱动监听（单条 CDP WS + Hooks.on，支持回合唤醒、反应窗口、常态待机与断连自动重连）:',
      '  --battle-id <id>          绑定战斗 ID（省略则在非 standby 下监听当前活动战斗）',
      '  --my-tokens <id1,id2>     我方/托管 token ID 列表（可重复传入或逗号分隔）',
      '  --any-turn                任意角色回合变更均唤醒',
      '  --no-triggers             关闭 midi-qol 攻击/伤害命中我方（反应窗口）触发',
      '  --standby                 无战斗时安静待机，新战斗开启立即输出 WATCH_BATTLE_STARTED',
      '  --skip-turn-key <key>     跳过已处理回合（<battleId>:<round>:<turn>:<tokenId>）',
      '  --last-round <n>          上一轮游标（用于检测倒序回退）',
      '  --last-turn <n>           上一回合索引游标',
      '  --popup                   命中回合/触发时弹桌面提醒卡',
      '  --popup-ms <ms>           弹窗时长（默认 15000）',
      '  --timeout <sec>           总超时秒数（默认 1800；0 表示不超时）',
      '  --chunk-ms <ms>           单次 Hooks 等待心跳窗口（默认 45000）',
      '  --interval-ms <ms>        异常重试退避（默认 1500）',
      '  --config <path>           指定配置文件路径'
    ].join('\n')
  );
}

export async function runWatchCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'battle-id': { type: 'string', default: '' },
      'my-tokens': { type: 'string', multiple: true },
      'any-turn': { type: 'boolean', default: false },
      'no-triggers': { type: 'boolean', default: false },
      standby: { type: 'boolean', default: false },
      'skip-turn-key': { type: 'string', default: '' },
      'last-round': { type: 'string', default: '' },
      'last-turn': { type: 'string', default: '' },
      popup: { type: 'boolean', default: false },
      'popup-ms': { type: 'string', default: '15000' },
      timeout: { type: 'string', default: '1800' },
      'chunk-ms': { type: 'string', default: '45000' },
      'interval-ms': { type: 'string', default: '1500' },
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
  const battleId = values['battle-id'].trim();
  const myTokenIds = splitListArg(values['my-tokens']);
  const timeoutSec = parseIntArg(values.timeout, 1800);
  const chunkMs = Math.max(300, parseIntArg(values['chunk-ms'], 45000));
  const intervalMs = Math.max(100, parseIntArg(values['interval-ms'], 1500));
  const popupMs = Math.max(1500, parseIntArg(values['popup-ms'], 15000));

  const hasDeadline = timeoutSec > 0;
  const deadlineMs = hasDeadline ? Date.now() + timeoutSec * 1000 : Number.POSITIVE_INFINITY;

  let errCount = 0;
  let lastTs = Date.now();
  let pendingSkip = values['skip-turn-key'];
  let lastRound: number | null = values['last-round'] ? parseIntArg(values['last-round'], NaN) : null;
  let lastTurn: number | null = values['last-turn'] ? parseIntArg(values['last-turn'], NaN) : null;
  if (lastRound !== null && !Number.isFinite(lastRound)) lastRound = null;
  if (lastTurn !== null && !Number.isFinite(lastTurn)) lastTurn = null;

  const session = new CdpSession(cfg);
  try {
    while (Date.now() < deadlineMs) {
      const remainMs = hasDeadline ? Math.floor(deadlineMs - Date.now()) : chunkMs;
      if (hasDeadline && remainMs <= 0) break;
      const waitThis = Math.min(chunkMs, Math.max(200, remainMs));
      const evalTimeout = Math.max(20000, waitThis + 25000);

      try {
        const d = await runDmSnippet<DmWatchResult>(
          session,
          'watch',
          {
            battleId,
            myTokenIds,
            anyTurn: values['any-turn'],
            watchTriggers: !values['no-triggers'],
            standby: values.standby,
            skipTurnKey: pendingSkip,
            lastRound,
            lastTurn,
            lastTs,
            waitMs: waitThis
          },
          { skipGmCheck: true, timeoutMs: evalTimeout }
        );

        errCount = 0;
        if (typeof d?.lastTs === 'number' && d.lastTs > lastTs) {
          lastTs = d.lastTs;
        }
        if (d?.skipTurnKey !== undefined && d.skipTurnKey !== pendingSkip) {
          pendingSkip = d.skipTurnKey;
        }

        if (d?.ready === false || d?.event === 'not_ready') {
          await sleep(Math.min(intervalMs, 1000));
          continue;
        }

        if (d?.event === 'heartbeat') {
          if (typeof d.lastRound === 'number') lastRound = d.lastRound;
          if (typeof d.lastTurn === 'number') lastTurn = d.lastTurn;
          continue;
        }

        if (d?.event === 'battle_started') {
          console.log(
            `WATCH_BATTLE_STARTED battle=${d.battleId ?? ''} round=${d.round ?? ''} index=${d.index ?? ''} token=${d.tokenId ?? ''} name=${d.name ?? ''} via=${d.eventSource ?? ''}`
          );
          if (values.popup) {
            sendDesktopPopup({
              kind: 'info',
              tag: 'FVTT DM · 新战斗',
              title: 'FVTT DM · 新战斗开启',
              body: `${d.name ?? '战斗已开始'} (R${d.round ?? 1})`,
              matchTitle: session.targetInfo?.title,
              durationMs: popupMs
            });
          }
          return 0;
        }

        if (d?.event === 'battle_changed') {
          console.log(`WATCH_BATTLE_CHANGED active=${d.battleId ?? ''} ended=${String(!!d.ended)}`);
          return 0;
        }

        if (d?.event === 'ended') {
          console.log(`WATCH_ENDED battle=${battleId || d.battleId || ''}`);
          return 0;
        }

        if (d?.event === 'my_turn') {
          const rewindPart = d.rewound ? ` rewound=true prev=R${d.prevRound ?? '?'}:i${d.prevTurn ?? '?'}` : '';
          console.log(
            `WATCH_MY_TURN battle=${d.battleId ?? ''} round=${d.round ?? ''} index=${d.index ?? ''} token=${d.tokenId ?? ''} name=${d.name ?? ''} via=${d.eventSource ?? ''}${rewindPart}`
          );
          if (values.popup) {
            sendDesktopPopup({
              kind: 'my_turn',
              tag: 'FVTT DM · 托管回合',
              title: 'FVTT DM · 托管回合',
              body: `轮到 ${d.name ?? d.tokenId ?? ''} (R${d.round ?? ''})`,
              matchTitle: session.targetInfo?.title,
              durationMs: popupMs
            });
          }
          return 0;
        }

        if (d?.event === 'trigger') {
          for (const h of d.hits ?? []) {
            console.log(
              `WATCH_TRIGGER type=${h.type} speaker=${h.speaker ?? ''} targets=${(h.targets ?? []).join(',')} isHit=${String(h.isHit)} msg=${h.id}`
            );
          }
          console.log(
            `WATCH_TRIGGER round=${d.round ?? ''} index=${d.index ?? ''} active=${d.tokenId ?? ''} via=${d.eventSource ?? ''}`
          );
          if (values.popup) {
            const first = d.hits?.[0];
            sendDesktopPopup({
              kind: 'on_deck',
              tag: 'FVTT DM · 反应触发',
              title: 'FVTT DM · 反应触发窗口',
              body: `${first?.speaker ?? '敌方'} ${first?.type ?? 'action'} 命中我方目标`,
              matchTitle: session.targetInfo?.title,
              durationMs: popupMs
            });
          }
          return 0;
        }
      } catch (err) {
        if (isCliError(err) && err.code === 'DM_REQUIRES_GM') {
          console.error(err.message);
          return 1;
        }
        errCount++;
        session.close();
        if (errCount >= 10) {
          console.log(`WATCH_ERROR ${extractErrorMessage(err)}`);
          return 1;
        }
        await sleep(Math.min(intervalMs, 1500));
      }
    }
    console.log('WATCH_TIMEOUT');
    return 0;
  } finally {
    session.close();
  }
}
