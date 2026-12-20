import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { loadConfig, type FvttConfig } from '../core/config.ts';
import { CliError, extractErrorMessage, isCliError } from '../core/errors.ts';
import { runActorsCommand as runDmActorsCommand } from '../dm/actors.ts';
import { loadJsonObjectFromFileOrInline } from '../dm/guards.ts';
import { runActorCommand as runPlActorCommand } from '../pl/actor.ts';
import { runTranslateCommand } from '../translate/index.ts';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const ACTOR_OPS_JS = path.join(THIS_DIR, 'browser', 'actor-ops.js');
const MAKE_TOKEN_PY = path.resolve(THIS_DIR, '..', 'helpers', 'make-token.py');

let cachedActorOpsScript: string | null = null;
function getActorOpsScript(): string {
  if (!cachedActorOpsScript) {
    cachedActorOpsScript = fs.readFileSync(ACTOR_OPS_JS, 'utf8');
  }
  return cachedActorOpsScript;
}

async function runActorOp<T>(session: CdpSession, arg: Record<string, unknown>, timeoutMs = 45000): Promise<T> {
  return await session.evaluateAuditedAsync<T>(getActorOpsScript(), arg, timeoutMs);
}

function readPngValidated(filePath: string, label: string): { path: string; bytes: number; sha256: string; base64: string; filename: string } {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new CliError('ACTOR_PNG_NOT_FOUND', `${label} 不存在: ${filePath}`, 2);
  }
  if (path.extname(resolved).toLowerCase() !== '.png') {
    throw new CliError('ACTOR_PNG_INVALID', `${label} 必须是 PNG: ${resolved}`, 2);
  }
  const buf = fs.readFileSync(resolved);
  if (buf.length <= 0) throw new CliError('ACTOR_PNG_EMPTY', `${label} 是空文件: ${resolved}`, 2);
  if (buf.length > 10 * 1024 * 1024) {
    throw new CliError('ACTOR_PNG_TOO_LARGE', `${label} 超过 10 MiB (${buf.length} bytes)`, 2);
  }
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  return {
    path: resolved,
    bytes: buf.length,
    sha256,
    base64: buf.toString('base64'),
    filename: `${sha256}.png`
  };
}

function parseSetPairs(setList: string[], patchFile?: string): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  if (patchFile) {
    const resolved = path.resolve(patchFile);
    if (!fs.existsSync(resolved)) throw new CliError('ACTOR_PATCH_NOT_FOUND', `补丁文件不存在: ${patchFile}`, 2);
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CliError('ACTOR_PATCH_INVALID', '补丁文件顶层必须是 JSON 对象', 2);
    }
    Object.assign(patch, parsed);
  }
  for (const entry of setList) {
    const idx = entry.indexOf('=');
    if (idx <= 0) {
      throw new CliError('ACTOR_BAD_SET', `--set 格式应为 path=value，收到: ${entry}`, 2);
    }
    const key = entry.slice(0, idx).trim();
    const rawVal = entry.slice(idx + 1);
    // 尝试解析 JSON 字面量（数字/布尔/null/数组/对象），否则保留字符串
    if (rawVal === 'true') patch[key] = true;
    else if (rawVal === 'false') patch[key] = false;
    else if (rawVal === 'null') patch[key] = null;
    else if (/^-?\d+(\.\d+)?$/.test(rawVal)) patch[key] = Number(rawVal);
    else if ((rawVal.startsWith('{') && rawVal.endsWith('}')) || (rawVal.startsWith('[') && rawVal.endsWith(']'))) {
      try {
        patch[key] = JSON.parse(rawVal);
      } catch {
        patch[key] = rawVal;
      }
    } else {
      patch[key] = rawVal;
    }
  }
  return patch;
}

function assertGmMode(cfg: FvttConfig, actionName: string): void {
  if (cfg.mode !== 'gm') {
    throw new CliError(
      'PL_MODE_BLOCKED',
      `当前处于 PL（玩家）模式，禁止执行 GM 专属角色操作 "${actionName}"！请先运行 fvtt mode dm 切回 DM 模式。`
    );
  }
}

function extractConfigFlag(argv: string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--config' && argv[i + 1]) return argv[i + 1];
    if (argv[i].startsWith('--config=')) return argv[i].slice('--config='.length);
  }
  return undefined;
}

function printHelp(): void {
  console.log(
    [
      'FVTT Assistant · 公用角色卡命令组（按 mode 自动执行 DM/PL 权限门禁，原生 CDP 直连）',
      '用法: fvtt actor <subcommand> [options]',
      '',
      'DM & PL 共用（PL 模式自动收紧至仅本人 isOwner + 叙事白名单）:',
      '  list         查看角色目录（DM: 全世界 + 异常标记；PL: 仅自己拥有的卡）',
      '  show         查看角色详情（DM: 精简战力卡；PL: 自己角色卡资料与物品）',
      '  set          修改角色/物品字段（默认预演；PL 严守叙事白名单，禁改数值）',
      '  item         内嵌物品管理（list | show | backup | copy | create | update | delete；PL 仅限查与改描述）',
      '  make-token   离线裁切 512×512 圆环头像 PNG（依赖 Python Pillow，强制显式取景参数）',
      '  translate    离线 fvtt-Actor-*.json 汉化工具箱（等价于 fvtt translate）',
      '',
      'DM 专属（PL 模式硬拦截 PL_MODE_BLOCKED）:',
      '  create       构建建卡请求 JSON（默认 npc 模板；默认仅预演/落盘，加 --apply 原生 CDP 创建）',
      '  set-token    原生上传 token/portrait PNG 并更新 Actor 头像与原型 Token（支持 --dry-run）',
      '',
      '运行 fvtt actor <subcommand> --help 查看详细参数。'
    ].join('\n')
  );
}

async function runDmActorSet(cfg: FvttConfig, argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      actor: { type: 'string', default: '' },
      item: { type: 'string', default: '' },
      set: { type: 'string', multiple: true, default: [] },
      'patch-file': { type: 'string', default: '' },
      apply: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: true
  });
  if (values.help) {
    console.log(
      '用法: fvtt actor set --actor <id|name> [--item <id|name>] (--set k=v ... | --patch-file <json>) [--apply] [--json]'
    );
    return 0;
  }
  const actorRef = (values.actor || positionals[0] || '').trim();
  if (!actorRef) throw new CliError('ACTOR_BAD_ARGS', '需要 --actor <id|name>', 2);
  const patch = parseSetPairs(values.set, values['patch-file'] || undefined);
  if (Object.keys(patch).length === 0) throw new CliError('ACTOR_EMPTY_PATCH', '至少需要一个 --set k=v 或 --patch-file', 2);

  const session = new CdpSession(cfg);
  try {
    const res = await runActorOp<{
      dryRun: boolean;
      actorId: string;
      actorName: string;
      itemId: string | null;
      itemName: string | null;
      before: Record<string, unknown>;
      planned?: Record<string, unknown>;
      after?: Record<string, unknown>;
    }>(session, { op: 'set', actor: actorRef, item: values.item || null, patch, apply: values.apply });

    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    const targetLabel = res.itemId ? `${res.actorName}(${res.actorId}) / ${res.itemName}(${res.itemId})` : `${res.actorName}(${res.actorId})`;
    if (res.dryRun) {
      console.log(`ACTOR_SET_DRYRUN ${targetLabel}（未写入，加 --apply 执行）`);
      for (const [k, v] of Object.entries(res.planned ?? {})) {
        console.log(`  DIFF ${k}: ${JSON.stringify(res.before[k])} -> ${JSON.stringify(v)}`);
      }
      return 0;
    }
    console.log(`ACTOR_SET_OK ${targetLabel}`);
    for (const [k, v] of Object.entries(res.after ?? {})) {
      console.log(`  ${k}: ${JSON.stringify(res.before[k])} -> ${JSON.stringify(v)}`);
    }
    return 0;
  } finally {
    session.close();
  }
}

async function runItemCommand(cfg: FvttConfig, argv: string[]): Promise<number> {
  const [subRaw, ...rest] = argv;
  if (!subRaw || subRaw === '-h' || subRaw === '--help' || subRaw === 'help') {
    console.log(
      [
        '用法: fvtt actor item <subcommand> [options]',
        '  list    --actor <id|name> [--type <t>] [--search <q>] [--json]',
        '  show    --actor <id|name> --item <id|name> [--out <backup.json>] [--json]',
        '  backup  --actor <id|name> --item <id|name> [--out <file.json>]   （等价于 show --out，DM 专属）',
        '  copy    --actor <id|name> (--pack <packId> (--entry-id <id> | --entry-name <name>) | --from-item <id|name>) [--name <newName>] [--dry-run]',
        '  create  --actor <id|name> (--file <item.json> | --json-data <str>) [--dry-run]',
        '  update  --actor <id|name> --item <id|name> (--set k=v ... | --patch-file <json>) [--apply]',
        '  delete  --actor <id|name> --item <id|name> [--backup-out <file.json>] [--dry-run]'
      ].join('\n')
    );
    return 0;
  }
  const sub = subRaw.toLowerCase();

  // PL Policy Gate: 仅允许 list / show / update（全部委托给经过严格防越权审计的 PL actor 模块）
  if (cfg.mode === 'pl') {
    if (sub === 'list') {
      const cfgFlag = extractConfigFlag(rest);
      const actorIdx = rest.indexOf('--actor');
      const actorVal = actorIdx >= 0 ? rest[actorIdx + 1] : rest.find((x) => !x.startsWith('-'));
      const forward = ['show'];
      if (actorVal) forward.push('--actor', actorVal);
      if (rest.includes('--json')) forward.push('--json');
      if (cfgFlag) forward.push('--config', cfgFlag);
      return await runPlActorCommand(forward);
    }
    if (sub === 'show') {
      return await runPlActorCommand(['show', ...rest]);
    }
    if (sub === 'update' || sub === 'set') {
      return await runPlActorCommand(['set', ...rest]);
    }
    throw new CliError(
      'PL_MODE_BLOCKED',
      `PL 模式下仅允许 item list / show / update（叙事描述白名单），禁止执行 item ${sub}！`
    );
  }

  // DM mode
  if (sub === 'update' || sub === 'set') {
    return await runDmActorSet(cfg, rest);
  }

  const { values, positionals } = parseArgs({
    args: rest,
    options: {
      actor: { type: 'string', default: '' },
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

  const actorRef = (values.actor || positionals[0] || '').trim();
  if (!actorRef) throw new CliError('ACTOR_BAD_ARGS', '需要 --actor <id|name>', 2);

  const session = new CdpSession(cfg);
  try {
    if (sub === 'list') {
      const res = await runActorOp<{
        actorId: string;
        actorName: string;
        count: number;
        items: Array<{ id: string; name: string; type: string; level: number | null; activities: Array<{ id: string; type: string }> }>;
      }>(session, { op: 'item-list', actor: actorRef, type: values.type, search: values.search });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`ACTOR_ITEMS ${res.actorName} (${res.actorId}) count=${res.count}`);
      for (const it of res.items) {
        const lvl = it.level !== null ? ` L${it.level}` : '';
        const acts = it.activities.length > 0 ? ` acts=[${it.activities.map((a) => `${a.type}:${a.id}`).join(',')}]` : '';
        console.log(`  ${it.id} | [${it.type}${lvl}] ${it.name}${acts}`);
      }
      return 0;
    }

    if (sub === 'show' || sub === 'backup') {
      const itemRef = (values.item || positionals[1] || '').trim();
      if (!itemRef) throw new CliError('ACTOR_BAD_ARGS', '需要 --item <id|name>', 2);
      const res = await runActorOp<{
        actorId: string;
        actorName: string;
        itemId: string;
        itemName: string;
        itemType: string;
        data: Record<string, unknown>;
      }>(session, { op: 'item-show', actor: actorRef, item: itemRef });

      const outFile = values.out || (sub === 'backup' ? path.join(cfg.stateDir, `item-backup-${res.actorId}-${res.itemId}.json`) : '');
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
      const res = await runActorOp<{
        dryRun: boolean;
        actorId: string;
        actorName: string;
        planned?: { name: string; type: string; activities: number };
        created?: { id: string; name: string; type: string; activities: number };
      }>(session, {
        op: 'item-copy',
        actor: actorRef,
        packId: values.pack || null,
        entryId: values['entry-id'] || null,
        entryName: values['entry-name'] || null,
        entryType: values['entry-type'] || null,
        fromItem: values['from-item'] || null,
        newName: values.name || null,
        dryRun: values['dry-run']
      });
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
      const itemData = loadJsonObjectFromFileOrInline(values.file, values['json-data'], 'item');
      if (!itemData) throw new CliError('ACTOR_BAD_ARGS', 'item create 需要 --file <item.json> 或 --json-data <str>', 2);
      const res = await runActorOp<{
        dryRun: boolean;
        actorId: string;
        actorName: string;
        planned?: { name: string; type: string };
        created?: { id: string; name: string; type: string; activities: number };
      }>(session, { op: 'item-create', actor: actorRef, itemData, dryRun: values['dry-run'] });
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
      if (!itemRef) throw new CliError('ACTOR_BAD_ARGS', 'item delete 需要 --item <id|name>', 2);
      const res = await runActorOp<{
        dryRun: boolean;
        actorId: string;
        actorName: string;
        plannedDelete?: { id: string; name: string; type: string };
        deleted?: { id: string; name: string; type: string };
        verifiedGone?: boolean;
        backup: Record<string, unknown>;
      }>(session, { op: 'item-delete', actor: actorRef, item: itemRef, dryRun: values['dry-run'] });

      const backupPath = path.resolve(
        values['backup-out'] ||
          path.join(cfg.stateDir, `item-deleted-${res.actorId}-${(res.deleted?.id || res.plannedDelete?.id || 'item')}.json`)
      );
      if (!res.dryRun) {
        fs.mkdirSync(path.dirname(backupPath), { recursive: true });
        fs.writeFileSync(backupPath, `${JSON.stringify(res.backup, null, 2)}\n`, 'utf8');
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

    throw new CliError('ACTOR_ITEM_UNKNOWN_SUB', `未知 item 子命令: ${subRaw}（可用: list, show, backup, copy, create, update, delete）`, 2);
  } finally {
    session.close();
  }
}

async function runActorCreate(cfg: FvttConfig, argv: string[]): Promise<number> {
  assertGmMode(cfg, 'create');
  const { values } = parseArgs({
    args: argv,
    options: {
      name: { type: 'string', default: '' },
      'actor-type': { type: 'string', default: 'npc' },
      'pack-id': { type: 'string', default: '' },
      'entry-id': { type: 'string', default: '' },
      'token-path': { type: 'string', default: '' },
      'folder-id': { type: 'string', default: '' },
      'prototype-name': { type: 'string', default: '' },
      'request-id': { type: 'string', default: '' },
      out: { type: 'string', default: '' },
      'target-dir': { type: 'string', default: 'fvtt-assistant/assets' },
      'allow-duplicate': { type: 'boolean', default: false },
      apply: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) {
    console.log(
      [
        '用法: fvtt actor create --name <名> [options]',
        '  默认仅生成请求文件并打印摘要（不写世界）；确认后加 --apply 通过原生 CDP 创建 Actor。',
        '',
        '选项:',
        '  --name <name>           Actor 名称（必填）',
        '  --actor-type <npc|character>  空白模板类型（默认 npc；仅玩家角色传 character）',
        '  --pack-id / --entry-id  从合集条目复制（需成对提供）',
        '  --token-path <png>      可选 512×512 圆环 token PNG（原生上传并绑定 img/prototypeToken）',
        '  --folder-id <id>        可选 Actor 文件夹 ID',
        '  --prototype-name <name> 可选 prototypeToken.name',
        '  --request-id <id>       幂等请求 ID（默认自动生成）',
        '  --out <path>            请求 JSON 落盘路径（默认 <stateDir>/actor-create-<slug>.json）',
        '  --apply                 实际写入 Foundry 世界（原生 CDP Actor.create + FilePicker.upload）',
        '  --force                 允许覆盖已有 out 文件',
        '  --allow-duplicate       允许与已有 Actor 重名'
      ].join('\n')
    );
    return 0;
  }

  const name = values.name.trim();
  if (!name) throw new CliError('ACTOR_BAD_ARGS', '--name 不能为空', 2);
  const actorType = values['actor-type'].trim().toLowerCase();
  if (actorType !== 'npc' && actorType !== 'character') {
    throw new CliError('ACTOR_BAD_ARGS', `--actor-type 只能是 npc 或 character: ${values['actor-type']}`, 2);
  }
  if ((values['pack-id'] && !values['entry-id']) || (values['entry-id'] && !values['pack-id'])) {
    throw new CliError('ACTOR_BAD_ARGS', '合集来源需要同时提供 --pack-id 和 --entry-id', 2);
  }

  const requestId =
    values['request-id'].trim() ||
    `fvtt-actor-${new Date().toISOString().replace(/[-:.Z]/g, '').slice(0, 17)}-${crypto.randomBytes(4).toString('hex')}`;
  if (!/^[A-Za-z0-9._-]{8,128}$/.test(requestId)) {
    throw new CliError('ACTOR_BAD_REQUEST_ID', `requestId 不合法: ${requestId}`, 2);
  }

  const png = values['token-path'] ? readPngValidated(values['token-path'], 'Token 图') : null;
  const source = values['pack-id']
    ? { kind: 'compendium', packId: values['pack-id'], entryId: values['entry-id'] }
    : { kind: 'blank', actorType };

  const safeSlug = name.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^[._]+|[._]+$/g, '') || 'actor';
  const outPath = path.resolve(values.out || path.join(cfg.stateDir, `actor-create-${safeSlug}.json`));

  if (!values.apply) {
    if (fs.existsSync(outPath) && !values.force) {
      throw new CliError('ACTOR_PAYLOAD_EXISTS', `请求文件已存在: ${outPath}（换 --out 或加 --force 覆盖）`, 2);
    }
    const payload = {
      requestId,
      name,
      source,
      folderId: values['folder-id'] || null,
      prototypeName: values['prototype-name'] || null,
      image: png ? { path: png.path, bytes: png.bytes, sha256: png.sha256, targetDir: values['target-dir'], filename: png.filename } : null
    };
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    if (values.json) {
      console.log(JSON.stringify({ dryRun: true, outPath, payload }, null, 2));
      return 0;
    }
    console.log(`PAYLOAD  ${outPath}`);
    console.log(`REQUEST  ${requestId}`);
    console.log(`ACTOR    ${name} (${source.kind === 'compendium' ? `compendium ${source.packId}/${source.entryId}` : `blank ${actorType}`})`);
    console.log(`IMAGE    ${png ? `${png.path} (${png.bytes} bytes, sha256=${png.sha256})` : 'none（系统默认头像）'}`);
    console.log('');
    console.log('下一步（向用户展示以上摘要并取得当次确认后执行）：');
    console.log(`  fvtt actor create --name "${name}" --actor-type ${actorType} --request-id "${requestId}"${png ? ` --token-path "${png.path}"` : ''} --apply`);
    return 0;
  }

  // --apply: 原生 CDP 创建
  const session = new CdpSession(cfg);
  try {
    const res = await runActorOp<{
      status: string;
      uploadedImgPath: string | null;
      actor: { id: string; name: string; type: string; img: string; tokenImg: string | null; items: number };
    }>(
      session,
      {
        op: 'create-actor',
        name,
        requestId,
        source,
        folderId: values['folder-id'] || null,
        prototypeName: values['prototype-name'] || null,
        allowDuplicate: values['allow-duplicate'],
        image: png
          ? { targetDir: values['target-dir'], filename: png.filename, base64: png.base64 }
          : null
      },
      60000
    );
    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    console.log(
      `ACTOR_CREATE_${res.status.toUpperCase()} id=${res.actor.id} name="${res.actor.name}" type=${res.actor.type} img=${res.actor.img} tokenImg=${res.actor.tokenImg ?? 'none'} items=${res.actor.items}`
    );
    return 0;
  } finally {
    session.close();
  }
}

async function runActorSetToken(cfg: FvttConfig, argv: string[]): Promise<number> {
  assertGmMode(cfg, 'set-token');
  const { values } = parseArgs({
    args: argv,
    options: {
      actor: { type: 'string', default: '' },
      'token-path': { type: 'string', default: '' },
      'portrait-path': { type: 'string', default: '' },
      'target-dir': { type: 'string', default: 'fvtt-assistant/assets' },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      config: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false }
    },
    strict: true,
    allowPositionals: false
  });
  if (values.help) {
    console.log(
      '用法: fvtt actor set-token --actor <id|name> --token-path <token.png> [--portrait-path <portrait.png>] [--dry-run] [--json]'
    );
    return 0;
  }
  const actorRef = values.actor.trim();
  if (!actorRef) throw new CliError('ACTOR_BAD_ARGS', '需要 --actor <id|name>', 2);
  if (!values['token-path']) throw new CliError('ACTOR_BAD_ARGS', '需要 --token-path <token.png>', 2);

  const tok = readPngValidated(values['token-path'], 'Token 图');
  const por = values['portrait-path'] ? readPngValidated(values['portrait-path'], 'Portrait 图') : null;
  const targetDir = values['target-dir'].trim() || 'fvtt-assistant/assets';
  const tokDest = `${targetDir.replace(/\/+$/, '')}/${tok.filename}`;
  const imgDest = por ? `${targetDir.replace(/\/+$/, '')}/${por.filename}` : tokDest;

  if (values['dry-run']) {
    if (values.json) {
      console.log(
        JSON.stringify(
          {
            dryRun: true,
            actor: actorRef,
            targetDir,
            token: { path: tok.path, bytes: tok.bytes, sha256: tok.sha256, dest: tokDest },
            portrait: por ? { path: por.path, bytes: por.bytes, sha256: por.sha256, dest: imgDest } : null
          },
          null,
          2
        )
      );
      return 0;
    }
    console.log('PLAN（--dry-run：未上传、未写入 Foundry）');
    console.log(`  actor    = ${actorRef}`);
    console.log(`  token    = ${tok.path} (${tok.bytes} bytes) -> ${tokDest}`);
    console.log(`  portrait = ${por ? `${por.path} (${por.bytes} bytes) -> ${imgDest}` : '(未给，img 同步用 token 图)'}`);
    return 0;
  }

  const session = new CdpSession(cfg);
  try {
    const res = await runActorOp<{
      ok: boolean;
      actorId: string;
      actorName: string;
      uploaded: { token: string; portrait: string | null };
      img: string;
      prototypeTokenSrc: string;
    }>(
      session,
      {
        op: 'set-token',
        actor: actorRef,
        targetDir,
        token: { filename: tok.filename, base64: tok.base64 },
        portrait: por ? { filename: por.filename, base64: por.base64 } : null
      },
      60000
    );
    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return res.ok ? 0 : 1;
    }
    console.log(`ACTOR    ${res.actorName} (${res.actorId})`);
    console.log(`  img                        = ${res.img}`);
    console.log(`  prototypeToken.texture.src = ${res.prototypeTokenSrc}`);
    if (res.ok) {
      console.log('SET OK — Actor 头像与原型 Token 图已原生上传并回读确认一致。');
      return 0;
    }
    console.log('[FAIL] 回读路径与预期不一致，请用 fvtt actor show 核对。');
    return 1;
  } finally {
    session.close();
  }
}

export async function runActorDomainCommand(argv: string[]): Promise<number> {
  try {
    const [first, ...rest] = argv;
    if (!first || first === '-h' || first === '--help' || first === 'help') {
      printHelp();
      return 0;
    }
    const sub = first.toLowerCase();

    // 1) 纯离线子命令（不要求 .fvtt-assistant.json，DM/PL 通用）
    if (sub === 'make-token') {
      const pyExe = process.env.FVTT_PYTHON || 'python';
      const res = spawnSync(pyExe, [MAKE_TOKEN_PY, ...rest], { stdio: 'inherit', windowsHide: true });
      if (res.error) {
        throw new CliError('MAKE_TOKEN_EXEC_ERROR', `调用 Python make-token 失败: ${res.error.message}`);
      }
      return res.status ?? 1;
    }
    if (sub === 'translate') {
      return await runTranslateCommand(rest);
    }

    // 2) 在线子命令：先读配置识别当前模式（PL / DM），执行统一策略门禁
    const configPath = extractConfigFlag(rest);
    if (rest.includes('-h') || rest.includes('--help')) {
      if (sub === 'list' || sub === 'show') {
        printHelp();
        return 0;
      }
    }
    const cfg = loadConfig({ configPath });

    if (sub === 'list') {
      return cfg.mode === 'pl' ? await runPlActorCommand(['list', ...rest]) : await runDmActorsCommand(['list', ...rest]);
    }
    if (sub === 'show') {
      return cfg.mode === 'pl' ? await runPlActorCommand(['show', ...rest]) : await runDmActorsCommand(['show', ...rest]);
    }
    if (sub === 'set') {
      return cfg.mode === 'pl' ? await runPlActorCommand(['set', ...rest]) : await runDmActorSet(cfg, rest);
    }
    if (sub === 'item' || sub === 'items') {
      return await runItemCommand(cfg, rest);
    }
    if (sub === 'create' || sub === 'build-create') {
      return await runActorCreate(cfg, rest);
    }
    if (sub === 'set-token') {
      return await runActorSetToken(cfg, rest);
    }

    throw new CliError(
      'ACTOR_UNKNOWN_SUB',
      `未知 fvtt actor 子命令: ${first}（可用: list, show, set, item, make-token, translate, create, set-token）`,
      2
    );
  } catch (err) {
    if (isCliError(err)) {
      console.error(err.message);
      return err.exitCode;
    }
    console.error(extractErrorMessage(err));
    return 1;
  }
}
