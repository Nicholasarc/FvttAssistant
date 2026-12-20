import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { assertSafeId, loadDmConfig, splitListArg } from './guards.ts';
import { runDmSessionOp } from './snippets.ts';

type SessionMode =
  | 'Audit'
  | 'Options'
  | 'Reset'
  | 'Snapshot'
  | 'Start'
  | 'Watch'
  | 'Collect'
  | 'Stop'
  | 'Report'
  | 'Finish';

const MODE_MAP: Record<string, SessionMode> = {
  audit: 'Audit',
  options: 'Options',
  reset: 'Reset',
  snapshot: 'Snapshot',
  start: 'Start',
  watch: 'Watch',
  collect: 'Collect',
  stop: 'Stop',
  report: 'Report',
  finish: 'Finish'
};

interface SessionEventRow {
  seq: number;
  at?: number;
  round?: number;
  turn?: number;
  type?: string;
  token?: string;
  delta?: { hp?: [number, number]; [key: string]: unknown };
  run?: string;
  lost?: number;
  dirty?: boolean;
  [key: string]: unknown;
}

interface CollectChunk {
  battle: string;
  world: string;
  sceneId: string;
  run: string;
  latest: number;
  lost: number;
  dirty: boolean;
  events: SessionEventRow[];
}

interface SnapshotResult {
  world: string;
  sceneId: string;
  battle: string | null;
  round: number | null;
  turn: number | null;
  watching: string | null;
  roster: Array<{ id: string; name?: string }>;
  [key: string]: unknown;
}

function printHelp(): void {
  console.log(
    [
      '用法: fvtt-dm session <mode> [options]',
      '',
      '子模式 (<mode>):',
      '  audit      只读体检：world/sceneId/encounters/dialogs/checks（只报不改）',
      '  snapshot   保存当前场次/参战名单摘要到 <ledgerDir>/<battleId|preflight>/Snapshot-*.json',
      '  options    只读目标初筛（按中心距离排序敌人、倒地队友、集群战术候选）',
      '  start      新建并启动 Combat（需 --world --scene --tokens --apply；遇旧遭遇停下）',
      '  watch      挂载页面端 Hooks 观察器（每场一次，缓存最多 1500 条）',
      '  collect    分页采集事件到 <ledgerDir>/<battleId>/events.jsonl（幂等去重）',
      '  stop       采集剩余事件并卸载观察器（不删除 Combat）',
      '  finish     采集剩余事件、保存终局摘要并删除指定 Combat（需 --apply；保留棋子与聊天）',
      '  report     离线从 events.jsonl 生成 summary.json',
      '  reset      无遭遇时将指定独立玩家棋子还原为原卡（需 --apply）',
      '',
      '常用选项:',
      '  --battle-id <id>      战斗 ID',
      '  --tokens <id1,id2>    逗号分隔（或重复传入）的 tokenId 列表',
      '  --world <id>          world ID（来自 audit）',
      '  --scene <id>          scene ID（来自 audit）',
      '  --apply               写入确认开关（start / finish / reset 必需）',
      '  --require-unlinked    仅用于 start：沙盒模式强制所有参战棋子为 unlinked',
      '  --config <path>       指定配置文件路径'
    ].join('\n')
  );
}

function acquireSessionLock(lockPath: string): number {
  const start = Date.now();
  while (true) {
    try {
      return fs.openSync(lockPath, 'wx');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EEXIST') throw err;
      // 清理明显陈旧锁（超过 120s）
      try {
        const stat = fs.statSync(lockPath);
        if (Date.now() - stat.mtimeMs > 120000) {
          fs.unlinkSync(lockPath);
          continue;
        }
      } catch { /* ignore */ }
      if (Date.now() - start > 10000) {
        throw new CliError('SESSION_LOCKED', `会话锁被占用: ${lockPath}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function releaseSessionLock(fd: number, lockPath: string): void {
  try { fs.closeSync(fd); } catch { /* ignore */ }
  try { fs.unlinkSync(lockPath); } catch { /* ignore */ }
}

function readJsonlRows(journalPath: string): SessionEventRow[] {
  if (!fs.existsSync(journalPath)) return [];
  const text = fs.readFileSync(journalPath, 'utf8').replace(/^\uFEFF/, '');
  const rows: SessionEventRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    rows.push(JSON.parse(t) as SessionEventRow);
  }
  return rows;
}

export async function runSessionCommand(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      mode: { type: 'string', default: '' },
      'battle-id': { type: 'string', default: '' },
      tokens: { type: 'string', multiple: true },
      world: { type: 'string', default: '' },
      scene: { type: 'string', default: '' },
      apply: { type: 'boolean', default: false },
      'require-unlinked': { type: 'boolean', default: false },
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

  const rawMode = (positionals[0] || values.mode || 'audit').trim().toLowerCase();
  const mode = MODE_MAP[rawMode];
  if (!mode) {
    throw new CliError(
      'SESSION_UNKNOWN_MODE',
      `未知 session 模式: ${rawMode}（可用: audit, snapshot, options, start, watch, collect, stop, finish, report, reset）`,
      2
    );
  }

  const battleId = values['battle-id'].trim();
  const worldId = values.world.trim();
  const sceneId = values.scene.trim();
  const tokenIds = splitListArg(values.tokens);
  const apply = values.apply;
  const requireUnlinked = values['require-unlinked'];

  if (battleId) assertSafeId(battleId, 'battle-id');
  if (!['Audit', 'Snapshot', 'Start', 'Reset'].includes(mode) && !battleId) {
    throw new CliError('SESSION_BAD_ARGS', 'Specify --battle-id', 2);
  }
  if (['Start', 'Finish', 'Reset'].includes(mode) && !apply) {
    throw new CliError('SESSION_CONFIRM_REQUIRED', 'Review Audit and confirm before --apply', 2);
  }
  if (tokenIds.length > 0 && !['Start', 'Audit', 'Snapshot', 'Reset'].includes(mode)) {
    throw new CliError('SESSION_BAD_ARGS', 'Unexpected token selection', 2);
  }
  if (['Start', 'Reset'].includes(mode) && battleId) {
    throw new CliError('SESSION_BAD_ARGS', 'Start and Reset use --tokens only', 2);
  }
  if (requireUnlinked && mode !== 'Start') {
    throw new CliError('SESSION_BAD_ARGS', '--require-unlinked is only valid with start', 2);
  }

  const cfg = loadDmConfig(values.config);
  const query: Record<string, unknown> = {
    mode,
    battle: battleId || undefined,
    ids: tokenIds,
    world: worldId || undefined,
    scene: sceneId || undefined,
    apply,
    requireUnlinked
  };

  // Report 是纯离线模式，无需连 CDP
  if (mode === 'Report') {
    const dir = path.join(cfg.ledgerDir, battleId);
    fs.mkdirSync(dir, { recursive: true });
    const lockPath = path.join(dir, 'session.lock');
    const fd = acquireSessionLock(lockPath);
    try {
      const journalPath = path.join(dir, 'events.jsonl');
      const rows = readJsonlRows(journalPath);
      const stats = new Map<
        string,
        { token: string; name: string | null; workflows: number; hpLost: number; hpGained: number; changes: number }
      >();

      for (const e of rows) {
        if (!e.token) continue;
        const tk = String(e.token);
        let v = stats.get(tk);
        if (!v) {
          v = { token: tk, name: null, workflows: 0, hpLost: 0, hpGained: 0, changes: 0 };
          stats.set(tk, v);
        }
        if (e.type === 'workflow') v.workflows++;
        if (e.type === 'change') {
          v.changes++;
          const hpDelta = e.delta?.hp;
          if (Array.isArray(hpDelta) && hpDelta.length >= 2) {
            const diff = Number(hpDelta[1]) - Number(hpDelta[0]);
            if (Number.isFinite(diff)) {
              if (diff < 0) v.hpLost -= diff;
              else v.hpGained += diff;
            }
          }
        }
      }

      const ledgerPath = path.join(dir, 'ledger.json');
      let legacy = 0;
      if (fs.existsSync(ledgerPath)) {
        try {
          const legacyDoc = JSON.parse(fs.readFileSync(ledgerPath, 'utf8').replace(/^\uFEFF/, '')) as {
            events?: unknown[];
          };
          legacy = Array.isArray(legacyDoc.events) ? legacyDoc.events.length : 0;
        } catch { /* ignore */ }
      }

      const names = new Map<string, string>();
      if (fs.existsSync(dir)) {
        for (const fname of fs.readdirSync(dir)) {
          if (!/^(Watch|Snapshot|final)-.*\.json$/i.test(fname)) continue;
          try {
            const doc = JSON.parse(fs.readFileSync(path.join(dir, fname), 'utf8').replace(/^\uFEFF/, '')) as {
              roster?: Array<{ id?: string; name?: string }>;
            };
            for (const t of Array.isArray(doc.roster) ? doc.roster : []) {
              if (t.id && t.name) names.set(String(t.id), String(t.name));
            }
          } catch { /* ignore */ }
        }
      }

      for (const v of stats.values()) {
        v.name = names.get(v.token) ?? null;
      }

      const seenWarnings = new Set<string>();
      const warnings: Array<{ run: string | undefined; lost: number | undefined; dirty: boolean | undefined }> = [];
      for (const r of rows) {
        if (r.dirty || r.lost) {
          const sig = `${r.run ?? ''}|${r.lost ?? ''}|${r.dirty ?? ''}`;
          if (!seenWarnings.has(sig)) {
            seenWarnings.add(sig);
            warnings.push({ run: r.run, lost: r.lost, dirty: r.dirty });
          }
        }
      }

      const report = {
        battle: battleId,
        observedEvents: rows.length,
        legacyLedgerEntries: legacy,
        warnings,
        tokens: Array.from(stats.values()),
        note: '观察期内的净生命变化。旧账本另列，未归因的变动不计为输出。'
      };
      const jsonOut = JSON.stringify(report, null, 2);
      fs.writeFileSync(path.join(dir, 'summary.json'), `${jsonOut}\n`, 'utf8');
      console.log(jsonOut);
      return 0;
    } finally {
      releaseSessionLock(fd, lockPath);
    }
  }

  const session = new CdpSession(cfg);
  try {
    if (['Audit', 'Options', 'Reset', 'Snapshot', 'Start', 'Watch'].includes(mode)) {
      const r = await runDmSessionOp<Record<string, unknown>>(session, query);
      if (mode === 'Snapshot' || mode === 'Watch') {
        const key = r.battle ? String(r.battle) : 'preflight';
        assertSafeId(key, 'key');
        const dir = path.join(cfg.ledgerDir, key);
        fs.mkdirSync(dir, { recursive: true });
        const outPath = path.join(dir, `${mode}-${crypto.randomBytes(16).toString('hex')}.json`);
        fs.writeFileSync(outPath, `${JSON.stringify(r, null, 2)}\n`, 'utf8');
      }
      console.log(JSON.stringify(r, null, 2));
      return 0;
    }

    // Collect / Stop / Finish
    if (!worldId || !sceneId) {
      throw new CliError('SESSION_BAD_ARGS', 'Specify --world and --scene from Audit', 2);
    }

    const dir = path.join(cfg.ledgerDir, battleId);
    fs.mkdirSync(dir, { recursive: true });
    const journalPath = path.join(dir, 'events.jsonl');
    const lockPath = path.join(dir, 'session.lock');
    const fd = acquireSessionLock(lockPath);
    try {
      const rows = readJsonlRows(journalPath);
      let watching = true;
      let snapshot: SnapshotResult | null = null;

      if (mode === 'Finish') {
        snapshot = await runDmSessionOp<SnapshotResult>(session, { mode: 'Snapshot', battle: battleId });
        if (snapshot.world !== worldId || snapshot.sceneId !== sceneId) {
          throw new CliError('WORLD_SCENE_CHANGED', 'World or scene mismatch');
        }
        watching = snapshot.watching === battleId;
      }

      if (watching) {
        let curRun: string | null = rows.length > 0 ? String(rows[rows.length - 1]!.run ?? '') || null : null;
        let cursor = rows.length > 0 ? Number(rows[rows.length - 1]!.seq ?? 0) : 0;
        let chunk: CollectChunk | null = null;

        for (let page = 0; page < 40; page++) {
          chunk = await runDmSessionOp<CollectChunk>(session, {
            ...query,
            mode: 'Collect',
            run: curRun,
            cursor,
            pageSize: 60
          });
          if (chunk.run !== curRun) {
            cursor = 0;
            curRun = chunk.run;
          }
          for (const e of Array.isArray(chunk.events) ? chunk.events : []) {
            if (Number(e.seq) <= cursor) {
              throw new CliError('SESSION_INVALID_CURSOR', 'Invalid cursor');
            }
            const enriched = { ...e, run: chunk.run, lost: chunk.lost, dirty: chunk.dirty };
            fs.appendFileSync(journalPath, `${JSON.stringify(enriched)}\n`, 'utf8');
            cursor = Number(e.seq);
          }
          if (cursor === Number(chunk.latest)) break;
        }

        if (!chunk || cursor !== Number(chunk.latest)) {
          throw new CliError('SESSION_PENDING_EVENTS', 'Pending events, collect again');
        }
        if (chunk.dirty || chunk.lost) {
          console.error('WARN Observation gap. Check roster and chat.');
        }

        if (mode === 'Collect') {
          console.log(
            JSON.stringify(
              {
                battle: chunk.battle,
                run: chunk.run,
                latest: chunk.latest,
                lost: chunk.lost,
                dirty: chunk.dirty
              },
              null,
              2
            )
          );
          return 0;
        }

        const stopped = await runDmSessionOp<{ stopped?: string }>(session, {
          ...query,
          mode: 'Stop',
          run: curRun,
          cursor
        });
        if (!stopped?.stopped) {
          throw new CliError('SESSION_STOP_FAILED', 'Observer not stopped');
        }
        if (mode === 'Stop') {
          console.log(JSON.stringify(stopped, null, 2));
          return 0;
        }
      }

      if (!snapshot) {
        throw new CliError('SESSION_NO_SNAPSHOT', 'Missing Finish snapshot');
      }
      fs.writeFileSync(
        path.join(dir, `final-${crypto.randomBytes(16).toString('hex')}.json`),
        `${JSON.stringify(snapshot, null, 2)}\n`,
        'utf8'
      );
      const members = (snapshot.roster ?? []).map((x) => String(x.id)).sort();
      const finished = await runDmSessionOp<Record<string, unknown>>(session, {
        ...query,
        mode: 'Finish',
        members: members.join(','),
        round: snapshot.round,
        turn: snapshot.turn
      });
      console.log(JSON.stringify(finished, null, 2));
      return 0;
    } finally {
      releaseSessionLock(fd, lockPath);
    }
  } finally {
    session.close();
  }
}
