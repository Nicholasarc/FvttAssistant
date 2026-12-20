import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { loadDmConfig, parseIntArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm journal list [--search <q>] [--json]',
      '  fvtt-dm journal create --name <title> (--text <content> | --file <path>) [--page-name <p>] [--html] [--public] [--json]',
      '  fvtt-dm journal update --id <journalId> (--text <content> | --file <path>) [--page-index <0>] [--page-name <p>] [--html] [--json]',
      '  fvtt-dm journal delete --id <journalId> [--json]',
      '',
      '说明:',
      '  - create 默认仅 GM 可见（ownership.default=0）；不传 --html 时自动把纯文本/简单 Markdown 转 HTML。'
    ].join('\n')
  );
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function markdownToSimpleHtml(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  let inList = false;
  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };
  const inline = (s: string) =>
    escapeHtml(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    const h = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (h) {
      closeList();
      const lvl = h[1]!.length;
      out.push(`<h${lvl}>${inline(h[2]!)}</h${lvl}>`);
      continue;
    }
    const li = /^[-*]\s+(.+)$/.exec(trimmed);
    if (li) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${inline(li[1]!)}</li>`);
      continue;
    }
    closeList();
    out.push(`<p>${inline(trimmed)}</p>`);
  }
  closeList();
  return out.join('\n');
}

function readContent(fileArg: string, textArg: string, isHtml: boolean): string {
  let raw = '';
  if (fileArg.trim()) {
    const resolved = path.resolve(fileArg.trim());
    if (!fs.existsSync(resolved)) {
      throw new CliError('JOURNAL_FILE_NOT_FOUND', `文件不存在: ${fileArg}`, 2);
    }
    raw = fs.readFileSync(resolved, 'utf8').replace(/^\uFEFF/, '');
  } else if (textArg) {
    raw = textArg;
  } else {
    throw new CliError('JOURNAL_BAD_ARGS', '需要 --text <content> 或 --file <path>', 2);
  }
  return isHtml ? raw : markdownToSimpleHtml(raw);
}

export async function runJournalCommand(argv: string[]): Promise<number> {
  const [sub, ...rest] = argv;
  if (!sub || sub === '-h' || sub === '--help' || sub === 'help') {
    printHelp();
    return 0;
  }
  if (!['list', 'create', 'update', 'delete'].includes(sub)) {
    throw new CliError('JOURNAL_UNKNOWN_SUB', `未知 journal 子命令: ${sub}（可用: list, create, update, delete）`, 2);
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      id: { type: 'string', default: '' },
      name: { type: 'string', default: '' },
      'page-name': { type: 'string', default: '总览' },
      'page-index': { type: 'string', default: '0' },
      text: { type: 'string', default: '' },
      file: { type: 'string', default: '' },
      search: { type: 'string', default: '' },
      html: { type: 'boolean', default: false },
      public: { type: 'boolean', default: false },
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
      const res = await runDmSnippet<{
        count: number;
        journals: Array<{ id: string; name: string; pages: Array<{ id: string; name: string; chars: number }>; ownershipDefault: number }>;
      }>(session, 'journal', { op: 'list', search: values.search || null });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`JOURNALS count=${res.count}`);
      for (const j of res.journals) {
        const vis = j.ownershipDefault === 0 ? 'GM-only' : `default=${j.ownershipDefault}`;
        console.log(`  ${j.id} | ${j.name} | pages=${j.pages.length} | ${vis}`);
      }
      return 0;
    }

    if (sub === 'create') {
      const name = values.name.trim();
      if (!name) throw new CliError('JOURNAL_BAD_ARGS', 'journal create 需要 --name <title>', 2);
      const html = readContent(values.file, values.text, values.html);
      const res = await runDmSnippet<{ id: string; name: string; pages: Array<{ id: string; name: string; chars: number }> }>(
        session,
        'journal',
        { op: 'create', name, pageName: values['page-name'], html, public: values.public }
      );
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(
        `JOURNAL_CREATED id=${res.id} name="${res.name}" pages=${res.pages.length} vis=${values.public ? 'public' : 'GM-only'}`
      );
      return 0;
    }

    if (sub === 'update') {
      const id = values.id.trim();
      if (!id) throw new CliError('JOURNAL_BAD_ARGS', 'journal update 需要 --id <journalId>', 2);
      const html = readContent(values.file, values.text, values.html);
      const res = await runDmSnippet<{ id: string; name: string; pageId: string; pageName: string; chars: number }>(
        session,
        'journal',
        {
          op: 'update',
          id,
          pageIndex: parseIntArg(values['page-index'], 0),
          pageName: values['page-name'] !== '总览' ? values['page-name'] : null,
          html
        }
      );
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`JOURNAL_UPDATED id=${res.id} page="${res.pageName}" chars=${res.chars}`);
      return 0;
    }

    // delete
    const id = values.id.trim();
    if (!id) throw new CliError('JOURNAL_BAD_ARGS', 'journal delete 需要 --id <journalId>', 2);
    const res = await runDmSnippet<{ deleted: boolean; id: string; name: string }>(session, 'journal', { op: 'delete', id });
    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    console.log(`JOURNAL_DELETED id=${res.id} name="${res.name}"`);
    return 0;
  } finally {
    session.close();
  }
}
