import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { extractErrorMessage } from '../core/errors.ts';
import { sendDesktopPopup } from '../core/notify.ts';
import { runPlSnippet } from './snippets.ts';
import { printStatusWithSession } from './status.ts';

interface WatchResult {
  ready?: boolean;
  event?: string;
  eventSource?: string;
  battleId?: string | null;
  round?: number | null;
  index?: number | null;
  tokenId?: string | null;
  name?: string | null;
  nextTokenId?: string | null;
  nextName?: string | null;
  onDeckKey?: string;
  skipTurnKey?: string;
  mine?: boolean;
  rawMine?: boolean;
  rewound?: boolean;
  prevRound?: number | null;
  prevTurn?: number | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseIntArg(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

function parseIdList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function runWatchCommand(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      'battle-id': { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      actor: { type: 'string', default: '' },
      'skip-turn-key': { type: 'string', default: '' },
      'skip-on-deck-key': { type: 'string', default: '' },
      'last-round': { type: 'string', default: '' },
      'last-turn': { type: 'string', default: '' },
      'high-density': { type: 'boolean', default: false },
      'no-on-deck': { type: 'boolean', default: false },
      'standby': { type: 'boolean', default: false },
      'no-toast': { type: 'boolean', default: false },
      'no-popup': { type: 'boolean', default: false },
      'popup-ms': { type: 'string', default: '30000' },
      'no-status': { type: 'boolean', default: false },
      timeout: { type: 'string', default: '3600' },
      'interval-ms': { type: 'string', default: '1500' },
      'chunk-ms': { type: 'string', default: '45000' },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });

  if (values.help) {
    console.log(
      '用法: fvtt-pl watch [--battle-id <id>] [--token <id[,id...]>] [--actor <id[,id...]>] [--standby] [--skip-turn-key <b:r:i:tok>] [--skip-on-deck-key <key>] [--last-round <n>] [--last-turn <n>] [--high-density] [--no-on-deck] [--no-toast] [--no-popup] [--popup-ms 30000] [--timeout 3600] [--chunk-ms 45000]'
    );
    return 0;
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const battleId = values['battle-id'];
  const filterTokenIds = parseIdList(values.token);
  const filterActorIds = parseIdList(values.actor);
  const timeoutSec = parseIntArg(values.timeout, 3600);
  const popupMs = Math.max(1500, parseIntArg(values['popup-ms'], 30000));
  const intervalMs = Math.max(100, parseIntArg(values['interval-ms'], 1500));
  const rawChunkMs = parseIntArg(values['chunk-ms'], 45000);
  const effectiveChunkMs = Math.max(500, values['high-density'] ? Math.min(rawChunkMs, 5000) : rawChunkMs);

  const hasDeadline = timeoutSec > 0;
  const deadlineMs = hasDeadline ? Date.now() + timeoutSec * 1000 : Number.POSITIVE_INFINITY;

  let errCount = 0;
  let pendingSkip = values['skip-turn-key'];
  const pendingOnDeckSkip = values['skip-on-deck-key'];
  let lastRound: number | null = values['last-round'] ? parseIntArg(values['last-round'], NaN) : null;
  let lastTurn: number | null = values['last-turn'] ? parseIntArg(values['last-turn'], NaN) : null;
  if (lastRound !== null && !Number.isFinite(lastRound)) lastRound = null;
  if (lastTurn !== null && !Number.isFinite(lastTurn)) lastTurn = null;

  const session = new CdpSession(cfg);
  try {
    while (Date.now() < deadlineMs) {
      const remainMs = hasDeadline ? Math.floor(deadlineMs - Date.now()) : effectiveChunkMs;
      if (hasDeadline && remainMs <= 0) break;
      const waitThis = Math.min(effectiveChunkMs, Math.max(300, remainMs));
      const evalTimeout = Math.max(20000, waitThis + 25000);

      try {
        const d = await runPlSnippet<WatchResult>(
          session,
          'watch',
          {
            battleId,
            filterTokenIds,
            filterActorIds,
            skipTurnKey: pendingSkip,
            skipOnDeckKey: pendingOnDeckSkip,
            lastRound,
            lastTurn,
            waitMs: waitThis,
            enableOnDeck: !values['no-on-deck'],
            notifyToast: !values['no-toast'],
            standby: values.standby
          },
          evalTimeout
        );

        if (typeof d?.skipTurnKey === 'string') {
          pendingSkip = d.skipTurnKey;
        }
        if (typeof d?.round === 'number' && Number.isFinite(d.round)) {
          lastRound = d.round;
        }
        if (typeof d?.index === 'number' && Number.isFinite(d.index)) {
          lastTurn = d.index;
        }
        const rewindTag = d?.rewound
          ? ` rewound=true prev=R${d?.prevRound ?? '?'}:i${d?.prevTurn ?? '?'}`
          : '';

        switch (String(d?.event ?? '')) {
          case 'not_ready': {
            errCount = 0;
            await sleep(Math.min(intervalMs, 2000));
            continue;
          }
          case 'ended': {
            console.log(`PL_ENDED battle=${battleId}`);
            return 0;
          }
          case 'battle_started': {
            console.log(
              `PL_BATTLE_STARTED battle=${d?.battleId ?? ''} round=${d?.round ?? ''} index=${d?.index ?? ''} token=${d?.tokenId ?? ''} name=${d?.name ?? ''} mine=${(d?.rawMine ?? d?.mine) ? 'yes' : 'no'}`
            );
            return 0;
          }
          case 'battle_changed': {
            console.log(`PL_BATTLE_CHANGED active=${d?.battleId ?? ''} expected=${battleId}`);
            return 0;
          }
          case 'my_turn': {
            const who = d?.name || '你的角色';
            sendDesktopPopup({
              kind: 'my_turn',
              tag: 'FVTT 助手 · 你的回合',
              title: `到你的回合了！`,
              body: `轮到 ${who} 行动（点击卡片可关闭）`,
              matchTitle: session.targetInfo?.title,
              durationMs: popupMs,
              disabled: values['no-popup']
            });
            console.log(`PL_MY_TURN round=${d?.round ?? ''} index=${d?.index ?? ''} token=${d?.tokenId ?? ''} name=${d?.name ?? ''}${rewindTag}`);
            // 复用已打开的同一条 CDP WS 顺手输出实时状态+缓存动作表，省去 Agent 醒来后额外一轮 status 往返
            if (!values['no-status']) {
              try {
                await printStatusWithSession(cfg, session, {
                  actions: true,
                  refreshActions: false,
                  full: false,
                  json: false
                });
              } catch {
                // 状态抓取失败不影响 PL_MY_TURN 主事件
              }
            }
            return 0;
          }
          case 'on_deck': {
            const who = d?.nextName || '你的角色';
            sendDesktopPopup({
              kind: 'on_deck',
              tag: 'FVTT 助手 · 预备提醒',
              title: `快轮到你的回合了`,
              body: `下一位轮到 ${who} 行动（点击卡片可关闭）`,
              matchTitle: session.targetInfo?.title,
              durationMs: popupMs,
              disabled: values['no-popup']
            });
            console.log(
              `PL_ON_DECK round=${d?.round ?? ''} index=${d?.index ?? ''} current=${d?.name ?? ''} nextToken=${d?.nextTokenId ?? ''} nextName=${d?.nextName ?? ''} onDeckKey=${d?.onDeckKey ?? ''}${rewindTag}`
            );
            // 复用同一条 CDP WS 在 t-1 回合顺手输出状态/偏好/战术简报/动作表，方便助手提前完成战术主体评估
            if (!values['no-status']) {
              try {
                await printStatusWithSession(cfg, session, {
                  actions: true,
                  refreshActions: false,
                  full: false,
                  json: false
                });
              } catch {
                // 状态抓取失败不影响 PL_ON_DECK 主事件
              }
            }
            return 0;
          }
          case 'keepalive': {
            // 单 WebSocket 复用：无须 sleep 或重启进程，直接进入下一段 Hooks.on 事件窗口
            errCount = 0;
            continue;
          }
          default: {
            errCount = 0;
            await sleep(Math.min(intervalMs, Math.max(50, Math.floor(deadlineMs - Date.now()))));
            continue;
          }
        }
      } catch (err) {
        const msg = extractErrorMessage(err);
        if (msg.includes('PL_REQUIRES_NON_GM')) {
          console.log(`PL_WATCH_REFUSED ${msg}`);
          return 1;
        }
        // 页面重载或连接中断：释放旧 WS，下次迭代自动重新发现页签并重连，不误报 PL_ENDED
        session.close();
        errCount += 1;
        if (errCount >= 15) {
          console.log(`PL_WATCH_ERROR ${msg}`);
          return 1;
        }
        const backoff = Math.min(Math.max(intervalMs, 500), 3000);
        const rem = Math.floor(deadlineMs - Date.now());
        if (rem <= 0) break;
        await sleep(Math.min(backoff, rem));
      }
    }

    console.log('PL_TIMEOUT');
    return 0;
  } finally {
    session.close();
  }
}
