import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, loadJsonObjectFromFileOrInline, parseFloatArg, splitListArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

interface TokenItemSummary {
  id: string;
  name: string;
  actorId: string | null;
  actorName: string | null;
  actorType: string | null;
  x: number;
  y: number;
  col: number;
  row: number;
  width: number;
  height: number;
  disposition: number;
  actorLink: boolean;
  hidden: boolean;
  elevation: number;
  hp: string | null;
  ac: number | null;
}

interface TokenSpawnSpec {
  actorId?: string;
  actor?: string;
  name?: string;
  col?: number;
  row?: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  disposition?: number;
  hidden?: boolean;
  actorLink?: boolean;
  elevation?: number;
}

interface SpawnResult {
  dryRun: boolean;
  scene: { id: string; name: string; gridSize: number; playable?: { minCol: number; maxCol: number; minRow: number; maxRow: number } };
  plannedCount?: number;
  planned?: Array<{
    actorId: string;
    actorName: string;
    name: string;
    col: number;
    row: number;
    width: number;
    height: number;
    disposition: number;
    actorLink: boolean;
    hidden: boolean;
  }>;
  createdCount?: number;
  createdIds?: string[];
  created?: TokenItemSummary[];
  broken?: string[];
  wallWarnings: string[];
  postValidation?: {
    ok: boolean;
    totalTokens: number;
    overlaps: Array<[string, string]>;
    outOfBounds: string[];
    unbound: string[];
    combat: { id: string; active: boolean; started: boolean; round: number } | null;
  };
}

interface ValidateResult {
  scene: { id: string; name: string; gridSize: number; playable: { minCol: number; maxCol: number; minRow: number; maxRow: number } };
  tokenCount: number;
  tokens: TokenItemSummary[];
  overlaps: Array<[string, string]>;
  outOfBounds: string[];
  unbound: string[];
  wallWarnings: string[];
  actors: Array<{ id: string; name?: string; type?: string; cr?: number | null; hpValue?: number | null; hpMax?: number | null; ac?: number | null; items?: number; activities?: number; missing?: boolean }>;
  journal: { id: string; name?: string; pages?: Array<{ id: string; name: string; chars: number }>; missing?: boolean } | null;
  combat: { id: string; active: boolean; started: boolean; round: number } | null;
  ok: boolean;
}

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm token list [--scene-id <id>] [--json]',
      '  fvtt-dm token spawn --file <spec.json> [--dry-run] [--allow-overlap] [--allow-oob] [--json]',
      '  fvtt-dm token spawn --actor <id|name> --col <c> --row <r> [--name <n>] [--disposition <-1|0|1>] [--width <w>] [--height <h>] [--hidden] [--actor-link <true|false>] [--dry-run]',
      '  fvtt-dm token update --id <tokenId> [--col <c> --row <r>] [--name <n>] [--disposition <-1|0|1>] [--hidden <true|false>] [--elevation <n>] [--dry-run]',
      '  fvtt-dm token remove --ids <id1,id2,...> [--ignore-missing] [--dry-run]',
      '  fvtt-dm token validate [--scene-id <id>] [--journal-id <id>] [--json]',
      '',
      '说明:',
      '  - 所有格坐标均为 0-based (col, row)，与 fvtt-dm scene / move / state 完全一致。',
      '  - spawn 内部使用 actor.getTokenDocument() 并强制写入 actorId，彻底避免未绑定空壳 Token。',
      '  - 写入前自动校验越界与重叠，写入后自动回读验证并打印一键回滚命令。',
      '  - 批量 spec JSON 格式: [ { "actor": "伊芙", "col": 10, "row": 12 }, ... ] 或 { "sceneId": "...", "tokens": [...] }'
    ].join('\n')
  );
}

function parseBoolOpt(raw: string): boolean | undefined {
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  throw new CliError('TOKEN_BAD_ARGS', `布尔参数非法: ${raw}（请传 true 或 false）`, 2);
}

function dispChar(d: number): string {
  return d > 0 ? 'F' : d < 0 ? 'H' : 'N';
}

export async function runTokenCommand(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '-h' || sub === '--help' || sub === 'help') {
    printHelp();
    return 0;
  }
  if (!['list', 'spawn', 'update', 'remove', 'validate'].includes(sub)) {
    throw new CliError('TOKEN_UNKNOWN_SUB', `未知 token 子命令: ${sub}（可用: list, spawn, update, remove, validate）`, 2);
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      'scene-id': { type: 'string', default: '' },
      'journal-id': { type: 'string', default: '' },
      file: { type: 'string', default: '' },
      spec: { type: 'string', default: '' },
      actor: { type: 'string', default: '' },
      id: { type: 'string', default: '' },
      ids: { type: 'string', multiple: true },
      name: { type: 'string', default: '' },
      col: { type: 'string', default: '' },
      row: { type: 'string', default: '' },
      x: { type: 'string', default: '' },
      y: { type: 'string', default: '' },
      width: { type: 'string', default: '' },
      height: { type: 'string', default: '' },
      disposition: { type: 'string', default: '' },
      hidden: { type: 'string', default: '' },
      'actor-link': { type: 'string', default: '' },
      elevation: { type: 'string', default: '' },
      'allow-overlap': { type: 'boolean', default: false },
      'allow-oob': { type: 'boolean', default: false },
      'ignore-missing': { type: 'boolean', default: false },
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

  const cfg = loadDmConfig(values.config);
  const session = new CdpSession(cfg);
  try {
    if (sub === 'list') {
      const res = await runDmSnippet<{ scene: { id: string; name: string; gridSize: number }; count: number; tokens: TokenItemSummary[] }>(
        session,
        'token',
        { op: 'list', sceneId: values['scene-id'] || null }
      );
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`TOKENS scene="${res.scene.name}" (${res.scene.id}) count=${res.count}`);
      for (const t of res.tokens) {
        console.log(
          `  [${dispChar(t.disposition)}] ${t.id} | ${t.name} | (${t.col},${t.row}) ${t.width}x${t.height} | HP ${t.hp ?? '?'} AC ${t.ac ?? '?'} | actor=${t.actorId ?? 'NONE'}${t.hidden ? ' HIDDEN' : ''}`
        );
      }
      return 0;
    }

    if (sub === 'validate') {
      const res = await runDmSnippet<ValidateResult>(session, 'token', {
        op: 'validate',
        sceneId: values['scene-id'] || null,
        journalId: values['journal-id'] || null
      });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return res.ok ? 0 : 1;
      }
      console.log(
        `TOKEN_VALIDATE ${res.ok ? 'OK' : 'FAIL'} scene="${res.scene.name}" tokens=${res.tokenCount} overlaps=${res.overlaps.length} oob=${res.outOfBounds.length} unbound=${res.unbound.length} wallWarn=${res.wallWarnings.length} combat=${res.combat ? res.combat.id : 'null'}`
      );
      if (res.overlaps.length) console.log(`  OVERLAPS: ${res.overlaps.map((p) => p.join(' <-> ')).join(' ; ')}`);
      if (res.outOfBounds.length) console.log(`  OUT_OF_BOUNDS: ${res.outOfBounds.join(', ')}`);
      if (res.unbound.length) console.log(`  UNBOUND: ${res.unbound.join(', ')}`);
      if (res.wallWarnings.length) console.log(`  WALL_WARNINGS: ${res.wallWarnings.join(', ')}`);
      if (res.journal) {
        console.log(
          res.journal.missing
            ? `  JOURNAL MISSING: ${res.journal.id}`
            : `  JOURNAL OK: ${res.journal.name} (${res.journal.id}) pages=${res.journal.pages?.length ?? 0}`
        );
      }
      return res.ok ? 0 : 1;
    }

    if (sub === 'remove') {
      const ids = splitListArg(values.ids);
      if (values.id.trim()) ids.push(values.id.trim());
      if (ids.length === 0) throw new CliError('TOKEN_BAD_ARGS', 'token remove 需要 --ids <id1,id2,...>', 2);
      const res = await runDmSnippet<{
        dryRun: boolean;
        sceneId: string;
        toRemove?: Array<{ id: string; name: string }>;
        removed?: Array<{ id: string; name: string }>;
        missing: string[];
        remainingCount?: number;
      }>(session, 'token', {
        op: 'remove',
        sceneId: values['scene-id'] || null,
        ids,
        ignoreMissing: values['ignore-missing'],
        dryRun: values['dry-run']
      });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      const list = res.dryRun ? res.toRemove || [] : res.removed || [];
      console.log(
        `${res.dryRun ? 'TOKEN_REMOVE_DRY_RUN' : 'TOKEN_REMOVED'} count=${list.length}${res.remainingCount != null ? ` remaining=${res.remainingCount}` : ''}${res.missing.length ? ` missing=${res.missing.join(',')}` : ''}`
      );
      for (const item of list) {
        console.log(`  - ${item.id} (${item.name})`);
      }
      return 0;
    }

    if (sub === 'update') {
      const id = values.id.trim();
      if (!id) throw new CliError('TOKEN_BAD_ARGS', 'token update 需要 --id <tokenId>', 2);
      const arg: Record<string, unknown> = {
        op: 'update',
        sceneId: values['scene-id'] || null,
        id,
        allowOverlap: values['allow-overlap'],
        allowOob: values['allow-oob'],
        dryRun: values['dry-run']
      };
      if (values.col !== '') arg.col = parseFloatArg(values.col, Number.NaN);
      if (values.row !== '') arg.row = parseFloatArg(values.row, Number.NaN);
      if (values.x !== '') arg.x = parseFloatArg(values.x, Number.NaN);
      if (values.y !== '') arg.y = parseFloatArg(values.y, Number.NaN);
      if (values.width !== '') arg.width = parseFloatArg(values.width, Number.NaN);
      if (values.height !== '') arg.height = parseFloatArg(values.height, Number.NaN);
      if (values.disposition !== '') arg.disposition = parseFloatArg(values.disposition, Number.NaN);
      if (values.elevation !== '') arg.elevation = parseFloatArg(values.elevation, Number.NaN);
      if (values.name !== '') arg.name = values.name;
      const hiddenVal = parseBoolOpt(values.hidden);
      if (hiddenVal !== undefined) arg.hidden = hiddenVal;

      const res = await runDmSnippet<{
        dryRun: boolean;
        token?: TokenItemSummary;
        before?: TokenItemSummary;
        patch?: Record<string, unknown>;
        wallWarnings: string[];
      }>(session, 'token', arg);
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      if (res.dryRun) {
        console.log(`TOKEN_UPDATE_DRY_RUN id=${id} patch=${JSON.stringify(res.patch)}`);
      } else if (res.token) {
        console.log(
          `TOKEN_UPDATED ${res.token.id} | ${res.token.name} | (${res.token.col},${res.token.row}) ${res.token.width}x${res.token.height} disp=${res.token.disposition} hidden=${res.token.hidden}`
        );
      }
      if (res.wallWarnings.length) console.log(`  WALL_WARNINGS: ${res.wallWarnings.join(', ')}`);
      return 0;
    }

    // spawn
    let sceneId = values['scene-id'] || null;
    let specs: TokenSpawnSpec[] = [];

    if (values.file || values.spec) {
      const parsed = loadJsonObjectFromFileOrInline<unknown>(values.file, values.spec, 'token spec');
      if (Array.isArray(parsed)) {
        specs = parsed as TokenSpawnSpec[];
      } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { tokens?: unknown }).tokens)) {
        const obj = parsed as { sceneId?: string; tokens: TokenSpawnSpec[] };
        if (!sceneId && obj.sceneId) sceneId = obj.sceneId;
        specs = obj.tokens;
      } else {
        throw new CliError('TOKEN_BAD_SPEC', 'spec JSON 必须是数组或含 tokens 数组的对象', 2);
      }
    } else if (values.actor.trim()) {
      const item: TokenSpawnSpec = { actor: values.actor.trim() };
      if (values.name !== '') item.name = values.name;
      if (values.col !== '') item.col = parseFloatArg(values.col, Number.NaN);
      if (values.row !== '') item.row = parseFloatArg(values.row, Number.NaN);
      if (values.x !== '') item.x = parseFloatArg(values.x, Number.NaN);
      if (values.y !== '') item.y = parseFloatArg(values.y, Number.NaN);
      if (values.width !== '') item.width = parseFloatArg(values.width, Number.NaN);
      if (values.height !== '') item.height = parseFloatArg(values.height, Number.NaN);
      if (values.disposition !== '') item.disposition = parseFloatArg(values.disposition, Number.NaN);
      if (values.elevation !== '') item.elevation = parseFloatArg(values.elevation, Number.NaN);
      const hiddenVal = parseBoolOpt(values.hidden);
      if (hiddenVal !== undefined) item.hidden = hiddenVal;
      const linkVal = parseBoolOpt(values['actor-link']);
      if (linkVal !== undefined) item.actorLink = linkVal;
      specs = [item];
    } else {
      throw new CliError('TOKEN_BAD_ARGS', 'token spawn 需要 --file <spec.json> / --spec <json> 或 --actor <id|name> --col <c> --row <r>', 2);
    }

    const res = await runDmSnippet<SpawnResult>(session, 'token', {
      op: 'spawn',
      sceneId,
      tokens: specs,
      allowOverlap: values['allow-overlap'],
      allowOob: values['allow-oob'],
      dryRun: values['dry-run']
    });

    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return res.postValidation && !res.postValidation.ok ? 1 : 0;
    }

    if (res.dryRun) {
      console.log(`TOKEN_SPAWN_DRY_RUN OK scene="${res.scene.name}" planned=${res.plannedCount}`);
      for (const p of res.planned || []) {
        console.log(
          `  [${dispChar(p.disposition)}] ${p.name} <- ${p.actorName}(${p.actorId}) @ (${p.col},${p.row}) ${p.width}x${p.height} ${p.actorLink ? 'linked' : 'unlinked'}`
        );
      }
      if (res.wallWarnings.length) console.log(`  WALL_WARNINGS: ${res.wallWarnings.join(', ')}`);
      return 0;
    }

    const ok = res.postValidation?.ok ?? true;
    console.log(
      `TOKEN_SPAWNED ${ok ? 'OK' : 'WARN'} scene="${res.scene.name}" created=${res.createdCount} totalTokens=${res.postValidation?.totalTokens ?? '?'} overlaps=${res.postValidation?.overlaps.length ?? 0} oob=${res.postValidation?.outOfBounds.length ?? 0} unbound=${res.postValidation?.unbound.length ?? 0} combat=${res.postValidation?.combat ? res.postValidation.combat.id : 'null'}`
    );
    for (const t of res.created || []) {
      console.log(
        `  [${dispChar(t.disposition)}] ${t.id} | ${t.name} <- ${t.actorName}(${t.actorId}) | (${t.col},${t.row}) ${t.width}x${t.height} | HP ${t.hp ?? '?'} AC ${t.ac ?? '?'}`
      );
    }
    if (res.wallWarnings.length) console.log(`  WALL_WARNINGS: ${res.wallWarnings.join(', ')}`);
    if (res.broken && res.broken.length) console.log(`  BROKEN: ${res.broken.join(', ')}`);
    if (res.createdIds && res.createdIds.length) {
      console.log(`ROLLBACK: fvtt-dm token remove --ids ${res.createdIds.join(',')}`);
    }
    return ok ? 0 : 1;
  } finally {
    session.close();
  }
}
