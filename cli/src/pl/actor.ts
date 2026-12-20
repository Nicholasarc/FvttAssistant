import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';
import {
  assertPlWritePatch,
  canonicalStringify,
  COMMON_SHOW_FIELDS,
  formatFullValue,
  formatPreviewValue,
  parsePlSetValue,
  truncateOneLine
} from './guards.ts';
import { runPlSnippet } from './snippets.ts';
import { generateActorReceiptFilename, saveReceipt } from './state.ts';

interface ActorListItem {
  actorId: string;
  name: string;
  type: string;
  hp: { value: number | null; max: number | null; temp: number };
  ac: number | null;
  level: number | null;
  items: number | null;
}

interface SyntheticTokenItem extends ActorListItem {
  tokenId: string;
}

interface ActorListResponse {
  userId: string;
  userName: string;
  isGM: boolean;
  actors: ActorListItem[];
  syntheticTokens: SyntheticTokenItem[];
}

interface ActorShowResponse {
  userId?: string;
  userName?: string;
  isGM?: boolean;
  actorId: string;
  tokenId: string | null;
  uuid: string | null;
  name: string;
  type: string;
  img: string | null;
  isOwner: boolean;
  hp: { value?: number | null; max?: number | null; temp?: number | null } | null;
  ac: number | null;
  level: number | null;
  items: Array<{ id: string; name: string; type: string }>;
  item: { id: string; name: string; type: string } | null;
  values: Record<string, unknown>;
}

interface ActorSetResponse {
  ok: boolean;
  userId?: string;
  userName?: string;
  isGM?: boolean;
  actorId: string;
  tokenId: string | null;
  itemId?: string;
  itemName?: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

function printUsage(): void {
  console.log(
    [
      '用法（PL 模式仅限本人拥有 isOwner 的角色卡；严禁修改权限/系统元数据；默认预演加 --apply 写入）:',
      '  fvtt-pl actor list [--json]',
      '  fvtt-pl actor show (--actor <id|名> | --token <tokenId>) [--item <id|名>] [--field <path>] [--json]',
      '  fvtt-pl actor set (--actor <id|名> | --token <tokenId>) [--item <id|名>] (--set k=v ... | --patch-file <json>) [--apply]',
      '  fvtt-pl actor item <packs|list|show|backup|copy|create|update|delete> [options]'
    ].join('\n')
  );
}

async function resolveOwnedTarget(
  session: CdpSession,
  rawActor: string,
  rawToken: string
): Promise<{ listR: ActorListResponse; actorId: string; tokenId: string; fallbackName: string }> {
  if (!rawActor && !rawToken) {
    throw new CliError(
      'PL_ACTOR_REQUIRED',
      '请用 --actor 指定 Actor id/精确名，或用 --token 指定场景中的未链接棋子 tokenId（先 fvtt-pl actor list 查看）。'
    );
  }
  let resolvedTokenId = rawToken;
  let resolvedActorId = rawActor;
  const synMatch = /Scene\.[^.]+\.Token\.([A-Za-z0-9_-]+)\.Actor\./.exec(resolvedActorId);
  const actorUuidMatch = /^Actor\.([A-Za-z0-9_-]+)$/.exec(resolvedActorId);
  if (!resolvedTokenId && synMatch) {
    resolvedTokenId = synMatch[1]!;
  } else if (actorUuidMatch) {
    resolvedActorId = actorUuidMatch[1]!;
  }

  const listR = await runPlSnippet<ActorListResponse>(session, 'actor', { op: 'list' });
  let actorId = '';
  let tokenId = '';
  let fallbackName = resolvedTokenId || rawActor;

  if (resolvedTokenId) {
    const synCand = (listR.syntheticTokens ?? []).filter((t) => t.tokenId === resolvedTokenId);
    if (synCand.length > 0) {
      tokenId = synCand[0]!.tokenId;
      actorId = synCand[0]!.actorId ?? '';
      fallbackName = synCand[0]!.name;
    } else {
      tokenId = resolvedTokenId;
    }
  } else {
    const cand = (listR.actors ?? []).filter((a) => a.actorId === resolvedActorId || a.name === rawActor);
    if (cand.length === 0) {
      throw new CliError(
        'PL_ACTOR_NOT_FOUND_OR_NOT_OWNED',
        `找不到您账号可拥有的 Actor: ${rawActor}（用 fvtt-pl actor list 查看）`
      );
    }
    if (cand.length > 1) {
      throw new CliError(
        'PL_ACTOR_AMBIGUOUS',
        `名字匹配到多个: ${cand.map((c) => c.actorId).join(', ')}；请用 actorId`
      );
    }
    actorId = cand[0]!.actorId;
    fallbackName = cand[0]!.name;
  }
  return { listR, actorId, tokenId, fallbackName };
}

export async function runPlActorItemCommand(argv: string[]): Promise<number> {
  const [subRaw, ...rest] = argv;
  if (!subRaw || subRaw === '-h' || subRaw === '--help' || subRaw === 'help') {
    console.log(
      [
        '用法: fvtt actor item <subcommand> [options]（PL 模式：严格限定本人拥有 isOwner 的角色卡与玩家可见 Item 合集）',
        '  packs                                                                          列出玩家可见的 Item 合集（法术/特性/物品）',
        '  list    (--actor <id|名> | --token <id>) [--type <t>] [--search <q>] [--json]  列出角色内嵌物品/法术',
        '  show    (--actor <id|名> | --token <id>) --item <id|名> [--out <file.json>]    查看完整物品 JSON（可选导出备份）',
        '  backup  (--actor <id|名> | --token <id>) --item <id|名> [--out <file.json>]    导出物品 toObject() 备份',
        '  copy    (--actor <id|名> | --token <id>) (--pack <packId> (--entry-id <id> | --entry-name <name>) | --from-item <id|名>) [--name <newName>] [--set k=v ...] [--dry-run]',
        '  create  (--actor <id|名> | --token <id>) (--file <item.json> | --json-data <str>) [--dry-run]',
        '  update  (--actor <id|名> | --token <id>) --item <id|名> (--set k=v ... | --patch-file <json>) [--apply]',
        '  delete  (--actor <id|名> | --token <id>) --item <id|名> [--backup-out <file.json>] [--dry-run]'
      ].join('\n')
    );
    return 0;
  }

  const sub = subRaw.toLowerCase();
  if (sub === 'update' || sub === 'set') {
    return await runActorCommand(['set', ...rest]);
  }

  const { values, positionals } = parseArgs({
    args: rest,
    options: {
      actor: { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      type: { type: 'string', default: '' },
      search: { type: 'string', default: '' },
      out: { type: 'string', default: '' },
      'backup-out': { type: 'string', default: '' },
      pack: { type: 'string', default: '' },
      'entry-id': { type: 'string', default: '' },
      'entry-name': { type: 'string', default: '' },
      'entry-type': { type: 'string', default: '' },
      'from-item': { type: 'string', default: '' },
      name: { type: 'string', default: '' },
      set: { type: 'string', multiple: true, default: [] },
      file: { type: 'string', default: '' },
      'json-data': { type: 'string', default: '' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const session = new CdpSession(cfg);
  try {
    if (sub === 'packs') {
      const res = await runPlSnippet<{
        userName: string;
        packs: Array<{ id: string; label: string; packageName: string; count: number | null }>;
      }>(session, 'actor', { op: 'item-packs' });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`PL ITEM PACKS ${res.packs.length} user=${res.userName}`);
      for (const p of res.packs) {
        console.log(`  ${p.id} | ${p.label}${p.count != null ? ` (count=${p.count})` : ''}`);
      }
      return 0;
    }

    const rawActor = (values.actor || positionals[0] || '').trim();
    const rawToken = values.token.trim();
    const { actorId, tokenId } = await resolveOwnedTarget(session, rawActor, rawToken);
    const baseTarget: Record<string, unknown> = { actorId };
    if (tokenId) baseTarget.tokenId = tokenId;

    if (sub === 'list') {
      const res = await runPlSnippet<{
        actorId: string;
        actorName: string;
        count: number;
        items: Array<{
          id: string;
          name: string;
          type: string;
          level: number | null;
          prepared: unknown;
          activities: Array<{ id: string; type: string }>;
        }>;
      }>(session, 'actor', { ...baseTarget, op: 'item-list', type: values.type, search: values.search });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`ACTOR_ITEMS ${res.actorName} (${res.actorId}) count=${res.count}`);
      for (const it of res.items) {
        const lvl = it.level !== null ? ` L${it.level}` : '';
        const prep = it.type === 'spell' && it.prepared !== null ? ` prep=${String(it.prepared)}` : '';
        const acts = it.activities.length > 0 ? ` acts=[${it.activities.map((a) => `${a.type}:${a.id}`).join(',')}]` : '';
        console.log(`  ${it.id} | [${it.type}${lvl}${prep}] ${it.name}${acts}`);
      }
      return 0;
    }

    if (sub === 'show' || sub === 'backup') {
      const itemRef = (values.item || positionals[1] || '').trim();
      if (!itemRef) throw new CliError('PL_BAD_ARGS', '需要 --item <id|名>', 2);
      const res = await runPlSnippet<{
        actorId: string;
        actorName: string;
        itemId: string;
        itemName: string;
        itemType: string;
        data: Record<string, unknown>;
      }>(session, 'actor', { ...baseTarget, op: 'item-show', itemId: itemRef, itemName: itemRef });
      const outFile = values.out || (sub === 'backup' ? path.join(cfg.plStateDir, `item-backup-${res.actorId}-${res.itemId}.json`) : '');
      if (outFile) {
        const resolved = path.resolve(outFile);
        fs.mkdirSync(path.dirname(resolved), { recursive: true });
        fs.writeFileSync(resolved, `${JSON.stringify(res.data, null, 2)}\n`, 'utf8');
        console.log(`ITEM_BACKUP_SAVED ${resolved} (${res.itemType} "${res.itemName}" on ${res.actorName})`);
        return 0;
      }
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }

    if (sub === 'copy') {
      let extraPatch: Record<string, unknown> | undefined;
      if ((values.set ?? []).length > 0) {
        const rawPatch: Record<string, unknown> = {};
        for (const kv of values.set ?? []) {
          const idx = kv.indexOf('=');
          if (idx < 1) throw new CliError('PL_BAD_SET', `需要 path=value 形式: ${kv}`, 2);
          rawPatch[kv.slice(0, idx).trim()] = parsePlSetValue(kv.slice(idx + 1));
        }
        extraPatch = assertPlWritePatch(rawPatch);
      }
      const res = await runPlSnippet<{
        dryRun: boolean;
        actorId: string;
        actorName: string;
        planned?: { name: string; type: string; activities: number };
        created?: { id: string; name: string; type: string; activities: number };
      }>(session, 'actor', {
        ...baseTarget,
        op: 'item-copy',
        packId: values.pack || null,
        entryId: values['entry-id'] || null,
        entryName: values['entry-name'] || null,
        entryType: values['entry-type'] || null,
        fromItem: values['from-item'] || null,
        newName: values.name || null,
        patch: extraPatch,
        dryRun: values['dry-run']
      }, 60000);
      if (!res.dryRun) {
        saveReceipt(cfg, generateActorReceiptFilename(), {
          kind: 'pl-item-copy',
          at: new Date().toISOString(),
          actorId: res.actorId,
          actorName: res.actorName,
          packId: values.pack || null,
          entryName: values['entry-name'] || values['entry-id'] || values['from-item'] || null,
          created: res.created
        });
      }
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      if (res.dryRun) {
        console.log(`ITEM_COPY_DRYRUN actor=${res.actorName}(${res.actorId}) name="${res.planned?.name}" type=${res.planned?.type} acts=${res.planned?.activities}`);
      } else {
        console.log(`ITEM_COPIED actor=${res.actorName}(${res.actorId}) id=${res.created?.id} name="${res.created?.name}" type=${res.created?.type} acts=${res.created?.activities}`);
      }
      return 0;
    }

    if (sub === 'create') {
      let itemData: Record<string, unknown> | null = null;
      if (values.file) {
        const parsed: unknown = JSON.parse(fs.readFileSync(path.resolve(values.file), 'utf8').replace(/^\uFEFF/, ''));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new CliError('PL_BAD_PATCH', 'item JSON 顶层必须是对象', 2);
        }
        itemData = parsed as Record<string, unknown>;
      } else if (values['json-data']) {
        const parsed: unknown = JSON.parse(values['json-data']);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new CliError('PL_BAD_PATCH', 'item JSON 顶层必须是对象', 2);
        }
        itemData = parsed as Record<string, unknown>;
      } else {
        throw new CliError('PL_BAD_ARGS', 'item create 需要 --file <item.json> 或 --json-data <str>', 2);
      }
      const res = await runPlSnippet<{
        dryRun: boolean;
        actorId: string;
        actorName: string;
        planned?: { name: string; type: string };
        created?: { id: string; name: string; type: string; activities: number };
      }>(session, 'actor', { ...baseTarget, op: 'item-create', itemData, dryRun: values['dry-run'] }, 60000);
      if (!res.dryRun) {
        saveReceipt(cfg, generateActorReceiptFilename(), {
          kind: 'pl-item-create',
          at: new Date().toISOString(),
          actorId: res.actorId,
          actorName: res.actorName,
          created: res.created
        });
      }
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      if (res.dryRun) {
        console.log(`ITEM_CREATE_DRYRUN actor=${res.actorName}(${res.actorId}) name="${res.planned?.name}" type=${res.planned?.type}`);
      } else {
        console.log(`ITEM_CREATED actor=${res.actorName}(${res.actorId}) id=${res.created?.id} name="${res.created?.name}" type=${res.created?.type}`);
      }
      return 0;
    }

    if (sub === 'delete') {
      const itemRef = (values.item || positionals[1] || '').trim();
      if (!itemRef) throw new CliError('PL_BAD_ARGS', 'item delete 需要 --item <id|名>', 2);
      const res = await runPlSnippet<{
        dryRun: boolean;
        actorId: string;
        actorName: string;
        plannedDelete?: { id: string; name: string; type: string };
        deleted?: { id: string; name: string; type: string };
        verifiedGone?: boolean;
        backup: Record<string, unknown>;
      }>(session, 'actor', { ...baseTarget, op: 'item-delete', itemId: itemRef, itemName: itemRef, dryRun: values['dry-run'] }, 60000);
      const backupPath = path.resolve(
        values['backup-out'] ||
          path.join(cfg.plStateDir, `item-deleted-${res.actorId}-${res.deleted?.id || res.plannedDelete?.id || 'item'}.json`)
      );
      if (!res.dryRun) {
        fs.mkdirSync(path.dirname(backupPath), { recursive: true });
        fs.writeFileSync(backupPath, `${JSON.stringify(res.backup, null, 2)}\n`, 'utf8');
        saveReceipt(cfg, generateActorReceiptFilename(), {
          kind: 'pl-item-delete',
          at: new Date().toISOString(),
          actorId: res.actorId,
          actorName: res.actorName,
          deleted: res.deleted,
          backupPath
        });
      }
      if (values.json) {
        console.log(JSON.stringify({ ...res, backupPath: res.dryRun ? null : backupPath }, null, 2));
        return 0;
      }
      if (res.dryRun) {
        console.log(`ITEM_DELETE_DRYRUN actor=${res.actorName}(${res.actorId}) item=${res.plannedDelete?.id} "${res.plannedDelete?.name}" (${res.plannedDelete?.type})`);
      } else {
        console.log(`ITEM_DELETED actor=${res.actorName}(${res.actorId}) item=${res.deleted?.id} "${res.deleted?.name}" verifiedGone=${String(res.verifiedGone)} backup=${backupPath}`);
      }
      return 0;
    }

    throw new CliError('PL_ITEM_UNKNOWN_SUB', `未知 item 子命令: ${subRaw}（可用: packs, list, show, backup, copy, create, update, delete）`, 2);
  } finally {
    session.close();
  }
}

export async function runActorCommand(argv: string[]): Promise<number> {
  if (argv[0] && (argv[0].toLowerCase() === 'item' || argv[0].toLowerCase() === 'items')) {
    return await runPlActorItemCommand(argv.slice(1));
  }

  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      action: { type: 'string' },
      actor: { type: 'string', default: '' },
      token: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      set: { type: 'string', multiple: true, default: [] },
      'patch-file': { type: 'string', default: '' },
      field: { type: 'string', default: '' },
      apply: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });

  if (values.help) {
    printUsage();
    return 0;
  }

  const action = (positionals[0] || values.action || 'list').trim().toLowerCase();
  if (action !== 'list' && action !== 'show' && action !== 'set') {
    throw new CliError('PL_BAD_ACTION', `未知 actor 子动作: ${action}（支持 list | show | set | item）`);
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const hasItem = Boolean(values.item && values.item.trim());

  // set 动作先在本地校验受保护系统/权限路径（连 CDP 都不用碰即可拦截越权路径）
  let validatedPatch: Record<string, unknown> | null = null;
  let allKeys: string[] = [];
  if (action === 'set') {
    const rawPatch: Record<string, unknown> = {};
    if (values['patch-file']) {
      if ((values.set ?? []).length > 0) {
        throw new CliError('PL_INPUT_CONFLICT', '不能同时用 --set 与 --patch-file。');
      }
      const txt = fs.readFileSync(values['patch-file'], 'utf8').replace(/^\uFEFF/, '');
      const parsed: unknown = JSON.parse(txt);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new CliError('PL_BAD_PATCH', 'PatchFile 顶层必须是 JSON 对象。');
      }
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (!k.trim()) throw new CliError('PL_BAD_PATCH', '字段路径不能为空。');
        rawPatch[k] = v;
      }
    } else {
      for (const kv of values.set ?? []) {
        const idx = kv.indexOf('=');
        if (idx < 1) throw new CliError('PL_BAD_SET', `需要 path=value 形式: ${kv}`);
        const k = kv.slice(0, idx).trim();
        const v = kv.slice(idx + 1);
        if (!k) throw new CliError('PL_BAD_SET', '字段路径不能为空。');
        rawPatch[k] = parsePlSetValue(v);
      }
    }
    validatedPatch = assertPlWritePatch(rawPatch);
    allKeys = Object.keys(validatedPatch);
  }

  const session = new CdpSession(cfg);
  try {
    if (action === 'list') {
      const r = await runPlSnippet<ActorListResponse>(session, 'actor', { op: 'list' });
      if (values.json) {
        console.log(JSON.stringify(r, null, 2));
        return 0;
      }
      const list = r.actors ?? [];
      const synList = r.syntheticTokens ?? [];
      if (list.length === 0 && synList.length === 0) {
        console.log(`PL ACTORS none user=${r.userName} gm=${r.isGM ? 'yes' : 'no'}（当前账号没有可访问的 Actor）`);
        return 0;
      }
      console.log(`PL ACTORS ${list.length} user=${r.userName} gm=${r.isGM ? 'yes' : 'no'}`);
      for (const a of list) {
        const tmp = Number(a.hp?.temp ?? 0) > 0 ? `+${a.hp.temp}` : '';
        console.log(
          `  ACTOR [${a.actorId}] ${a.name} | type=${a.type} hp=${a.hp?.value ?? ''}/${a.hp?.max ?? ''}${tmp} ac=${a.ac ?? ''} lvl=${a.level ?? ''} items=${a.items ?? ''}`
        );
      }
      if (synList.length > 0) {
        console.log(`PL SYNTHETIC TOKENS ${synList.length} (use --token <tokenId>):`);
        for (const t of synList) {
          const tmp = Number(t.hp?.temp ?? 0) > 0 ? `+${t.hp.temp}` : '';
          console.log(
            `  TOKEN [${t.tokenId}] ${t.name} | actor=${t.actorId ?? ''} type=${t.type} hp=${t.hp?.value ?? ''}/${t.hp?.max ?? ''}${tmp} ac=${t.ac ?? ''} items=${t.items ?? ''}`
          );
        }
      }
      return 0;
    }

    const rawActor = values.actor.trim();
    const rawToken = values.token.trim();
    let { listR, actorId, tokenId, fallbackName } = await resolveOwnedTarget(session, rawActor, rawToken);

    if (action === 'show') {
      const paths = values.field
        ? [values.field]
        : hasItem
          ? ['name', 'system.description.value']
          : [...COMMON_SHOW_FIELDS];
      const arg: Record<string, unknown> = { op: 'show', actorId, paths };
      if (tokenId) arg.tokenId = tokenId;
      if (hasItem) {
        arg.itemId = values.item;
        arg.itemName = values.item;
      }
      const r = await runPlSnippet<ActorShowResponse>(session, 'actor', arg);
      if (values.json) {
        console.log(JSON.stringify(r, null, 2));
        return 0;
      }
      const tmp = Number(r.hp?.temp ?? 0) > 0 ? `+${r.hp?.temp}` : '';
      const tokPart = r.tokenId ? ` token=${r.tokenId}` : '';
      console.log(
        `PL ACTOR [${r.actorId}] ${r.name}${tokPart} | type=${r.type} hp=${r.hp?.value ?? ''}/${r.hp?.max ?? ''}${tmp} ac=${r.ac ?? ''} lvl=${r.level ?? ''}`
      );
      if (r.item) {
        console.log(`PL ITEM [${r.item.id}] ${r.item.name} | type=${r.item.type} (on ${r.name})`);
        for (const p of paths) {
          const rawVal = r.values?.[p];
          if (values.field) {
            console.log(`FIELD ${p}:\n${formatFullValue(rawVal)}`);
          } else {
            console.log(`  FIELD ${p} = "${formatPreviewValue(rawVal, 240)}"`);
          }
        }
      } else {
        if (hasItem) throw new CliError('PL_ITEM_NOT_FOUND', values.item);
        for (const p of paths) {
          const rawVal = r.values?.[p];
          if (values.field) {
            console.log(`FIELD ${p}:\n${formatFullValue(rawVal)}`);
          } else {
            console.log(`  FIELD ${p} = "${formatPreviewValue(rawVal, 240)}"`);
          }
        }
        if (!values.field) {
          const items = r.items ?? [];
          console.log(`PL ITEMS ${items.length}:`);
          for (const it of items.slice(0, 400)) {
            console.log(`  ITEM [${it.id}] ${it.name} (${it.type})`);
          }
          if (items.length > 400) {
            console.log(`  ... 还有 ${items.length - 400} 件未列出`);
          }
        }
      }
      return 0;
    }

    // ---- action === 'set' ----
    const patch = validatedPatch!;
    const showArg: Record<string, unknown> = { op: 'show', actorId, paths: allKeys };
    if (tokenId) showArg.tokenId = tokenId;
    if (hasItem) {
      showArg.itemId = values.item;
      showArg.itemName = values.item;
    }
    const beforeR = await runPlSnippet<ActorShowResponse>(session, 'actor', showArg);
    if (hasItem && !beforeR.item) {
      throw new CliError('PL_ITEM_NOT_FOUND', values.item);
    }
    if (!actorId && beforeR.actorId) actorId = beforeR.actorId;
    const displayName = beforeR.name || fallbackName;

    const tokTxt = tokenId ? ` token=${tokenId}` : '';
    const targetTxt = beforeR.item ? ` item=[${beforeR.item.id}] ${beforeR.item.name}` : '';
    console.log(`PL SET-TARGET actor=[${actorId}] ${displayName}${tokTxt}${targetTxt}`);
    for (const k of allKeys) {
      const oldVal = formatPreviewValue(beforeR.values?.[k], 200);
      const newVal = formatPreviewValue(patch[k], 200);
      console.log(`  DIFF ${k}: "${oldVal}" -> "${newVal}"`);
    }

    if (!values.apply) {
      console.log('PL SET-DRYRUN 尚未写入。向用户展示以上变更并取得当次确认后，加 --apply 重跑同一条命令。');
      return 0;
    }

    const setArg: Record<string, unknown> = { op: 'set', actorId, patch };
    if (tokenId) setArg.tokenId = tokenId;
    if (hasItem) {
      setArg.itemId = values.item;
      setArg.itemName = values.item;
    }
    const setR = await runPlSnippet<ActorSetResponse>(session, 'actor', setArg, 60000);
    if (setR?.ok !== true) {
      throw new CliError('PL_SET_FAILED', '写入返回非 ok');
    }

    const showAfterArg: Record<string, unknown> = { op: 'show', actorId, paths: allKeys };
    if (tokenId) showAfterArg.tokenId = tokenId;
    if (hasItem) {
      showAfterArg.itemId = setR.itemId ?? beforeR.item?.id;
      showAfterArg.itemName = beforeR.item?.name;
    }
    const afterR = await runPlSnippet<ActorShowResponse>(session, 'actor', showAfterArg);

    const mismatch: string[] = [];
    for (const k of allKeys) {
      const wantJ = canonicalStringify(patch[k]);
      const gotJ = canonicalStringify(afterR.values?.[k]);
      if (wantJ !== gotJ) {
        mismatch.push(`${k}: want=${truncateOneLine(wantJ, 100)} got=${truncateOneLine(gotJ, 100)}`);
      }
    }

    const receipt = {
      kind: 'pl-actor-set',
      at: new Date().toISOString(),
      userId: listR.userId,
      userName: listR.userName,
      userIsGM: listR.isGM === true,
      actorId,
      tokenId: tokenId || null,
      actorName: displayName,
      itemId: beforeR.item?.id ?? null,
      itemName: beforeR.item?.name ?? null,
      before: beforeR.values,
      patch,
      after: afterR.values,
      verified: mismatch.length === 0
    };
    const receiptPath = saveReceipt(cfg, generateActorReceiptFilename(), receipt);

    if (mismatch.length > 0) {
      console.log(`PL SET-UNVERIFIED 写入后回读不一致（可能被 Foundry 数据模型规整或拒绝）: ${mismatch.join('; ')}`);
      console.log(`RECEIPT ${receiptPath}`);
      return 4;
    }
    console.log(`PL SET-OK 已写入并回读一致 (${allKeys.length} 个字段)`);
    console.log(`RECEIPT ${receiptPath}`);
    return 0;
  } finally {
    session.close();
  }
}
