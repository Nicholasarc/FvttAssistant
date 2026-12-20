import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface DesktopPopupOptions {
  kind: 'my_turn' | 'on_deck' | 'info';
  tag: string;
  title: string;
  body: string;
  matchTitle?: string;
  durationMs?: number;
  disabled?: boolean;
}

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const WIN_NOTIFY_SCRIPT = path.join(THIS_DIR, 'notify-win.ps1');

export function sendDesktopPopup(opts: DesktopPopupOptions): void {
  if (opts.disabled || process.env.FVTT_PL_NO_POPUP === '1') return;
  if (process.platform !== 'win32') return;
  if (!fs.existsSync(WIN_NOTIFY_SCRIPT)) return;

  try {
    const titleStr = String(opts.title ?? '');
    const bodyStr = String(opts.body ?? '');
    const tagStr = String(opts.tag ?? 'FVTT Assistant');
    const kindStr: DesktopPopupOptions['kind'] =
      opts.kind === 'my_turn' || opts.kind === 'on_deck' || opts.kind === 'info' ? opts.kind : 'info';
    const titleB64 = Buffer.from(titleStr, 'utf8').toString('base64');
    const bodyB64 = Buffer.from(bodyStr, 'utf8').toString('base64');
    const tagB64 = Buffer.from(tagStr, 'utf8').toString('base64');
    const matchTitleB64 = opts.matchTitle ? Buffer.from(String(opts.matchTitle), 'utf8').toString('base64') : '';
    const durationMs = String(opts.durationMs ?? 30000);

    const psArgs = [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-STA',
      '-WindowStyle',
      'Hidden',
      '-File',
      WIN_NOTIFY_SCRIPT,
      '-TitleB64',
      titleB64,
      '-BodyB64',
      bodyB64,
      '-TagB64',
      tagB64,
      '-Kind',
      kindStr,
      '-DurationMs',
      durationMs
    ];
    if (matchTitleB64) {
      psArgs.push('-MatchTitleB64', matchTitleB64);
    }

    // 异步 detached 拉起 Windows WPF 提醒卡（加 -ExecutionPolicy Bypass 兼容受限策略，windowsHide:false 确保 WPF 窗口不被 SW_HIDE 吞掉）
    const child = spawn('powershell.exe', psArgs, {
      detached: true,
      stdio: 'ignore',
      windowsHide: false
    });
    child.unref();
  } catch {
    // 桌面提醒为尽力而为的体验增强，失败不影响主流程
  }
}
