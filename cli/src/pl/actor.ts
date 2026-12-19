import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig } from '../core/config.ts';
import { CliError } from '../core/errors.ts';
import {
  assertWriteAllowlist,
  canonicalStringify,
  COMMON_SHOW_FIELDS,
  formatFullValue,
  formatPreviewValue,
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
      '用法:',
      '  fvtt-pl actor list [--json]',
      '  fvtt-pl actor show (--actor <id|名> | --token <tokenId>) [--item <id|名>] [--field <path>] [--json]',
      '  fvtt-pl actor set (--actor <id|名> | --token <tokenId>) [--item <id|名>] (--set k=v ... | --patch-file <json>) [--apply]'
    ].join('\n')
  );
}

export async function runActorCommand(argv: string[]): Promise<number> {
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
    throw new CliError('PL_BAD_ACTION', `未知 actor 子动作: ${action}（支持 list | show | set）`);
  }

  const cfg = loadConfig({ configPath: values.config, requireMode: 'pl', ensurePlDirs: true });
  const hasItem = Boolean(values.item && values.item.trim());

  // set 动作先在本地做白名单预校验（连 CDP 都不用碰即可拦截越权字段）
  let validatedPatch: Record<string, string> | null = null;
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
        rawPatch[k] = v;
      }
    }
    validatedPatch = assertWriteAllowlist(hasItem, rawPatch);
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
