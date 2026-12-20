import type { FvttConfig } from './config.ts';
import { CliError } from './errors.ts';

export interface CdpTargetInfo {
  id: string;
  type: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

interface CdpPending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface CdpExceptionDetails {
  text?: string;
  exception?: {
    description?: string;
    value?: unknown;
  };
}

interface CdpEvaluateResponse {
  result?: {
    type?: string;
    subtype?: string;
    value?: unknown;
    description?: string;
  };
  exceptionDetails?: CdpExceptionDetails;
}

function normalizeUrlBase(rawUrl: string): { origin: string; pathname: string; port: string } | null {
  try {
    const u = new URL(rawUrl);
    return {
      origin: u.origin.toLowerCase(),
      pathname: u.pathname.replace(/\/+$/, '') || '/',
      port: u.port || (u.protocol === 'https:' ? '443' : '80')
    };
  } catch {
    return null;
  }
}

function isSameLocalHost(a: string, b: string): boolean {
  const local = new Set(['localhost', '127.0.0.1', '[::1]']);
  return local.has(a.toLowerCase()) && local.has(b.toLowerCase());
}

function matchesOrigin(targetUrl: string, wantOrigin: string): boolean {
  try {
    const a = new URL(targetUrl);
    const b = new URL(wantOrigin);
    if (a.origin.toLowerCase() === b.origin.toLowerCase()) return true;
    const portA = a.port || (a.protocol === 'https:' ? '443' : '80');
    const portB = b.port || (b.protocol === 'https:' ? '443' : '80');
    return a.protocol === b.protocol && portA === portB && isSameLocalHost(a.hostname, b.hostname);
  } catch {
    return false;
  }
}

export async function discoverPageTarget(cfg: FvttConfig, timeoutMs = 5000): Promise<CdpTargetInfo> {
  const endpoint = `http://${cfg.cdpHost}:${cfg.cdpPort}/json/list`;
  let res: Response;
  const roleHint = cfg.mode === 'pl' ? '专用 PL 调试 Chrome' : '专用调试 Chrome';
  try {
    res = await fetch(endpoint, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new CliError(
      'CDP_UNREACHABLE',
      `无法连接浏览器调试端口 ${endpoint}（${err instanceof Error ? err.message : String(err)}）；请确认${roleHint}已启动并登录。`
    );
  }
  if (!res.ok) {
    throw new CliError('CDP_HTTP_ERROR', `CDP ${endpoint} 返回 HTTP ${res.status}`);
  }
  const list = (await res.json()) as unknown;
  if (!Array.isArray(list)) {
    throw new CliError('CDP_BAD_RESPONSE', `CDP ${endpoint} 返回格式非数组`);
  }

  const pages = (list as CdpTargetInfo[]).filter(
    (t) => t && t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string' && t.webSocketDebuggerUrl.length > 0
  );

  if (cfg.targetId) {
    const exact = pages.find((p) => p.id === cfg.targetId);
    if (exact) return exact;
    throw new CliError('CDP_TARGET_NOT_FOUND', `未找到指定 targetId=${cfg.targetId} 的调试页签。`);
  }

  const want = normalizeUrlBase(cfg.targetUrl);
  if (want) {
    // 1. 精确匹配 origin + pathname
    const exactPath = pages.find((p) => {
      if (!p.url || !matchesOrigin(p.url, want.origin)) return false;
      const got = normalizeUrlBase(p.url);
      return got !== null && got.pathname === want.pathname;
    });
    if (exactPath) return exactPath;
  }

  // 2. 同源 /game 页签优先
  const sameOriginGame = pages.find((p) => {
    if (!p.url || !matchesOrigin(p.url, cfg.origin)) return false;
    const got = normalizeUrlBase(p.url);
    return got !== null && (got.pathname === '/game' || got.pathname.endsWith('/game'));
  });
  if (sameOriginGame) return sameOriginGame;

  // 3. 同源非 /join 页签
  const sameOriginNonJoin = pages.find((p) => {
    if (!p.url || !matchesOrigin(p.url, cfg.origin)) return false;
    const got = normalizeUrlBase(p.url);
    return got !== null && !got.pathname.endsWith('/join');
  });
  if (sameOriginNonJoin) return sameOriginNonJoin;

  // 4. 若只找到 /join，明确提示先登录
  const loginTab = pages.find((p) => {
    if (!p.url || !matchesOrigin(p.url, cfg.origin)) return false;
    const got = normalizeUrlBase(p.url);
    return got !== null && got.pathname.endsWith('/join');
  });
  if (loginTab) {
    const acctHint = cfg.mode === 'pl' ? '玩家账号' : 'GM 账号';
    throw new CliError(
      'FOUNDRY_LOGIN_REQUIRED',
      `浏览器当前停在 Foundry 登录页 (${loginTab.url})，请先用${acctHint}登录进入游戏画面。`
    );
  }

  throw new CliError(
    'CDP_TARGET_NOT_FOUND',
    `在 127.0.0.1:${cfg.cdpPort} 未找到匹配 ${cfg.targetUrl} 的 Foundry 页面页签（共检测到 ${pages.length} 个页签）。`
  );
}

function extractExceptionMessage(details: CdpExceptionDetails): string {
  const desc = details.exception?.description;
  if (typeof desc === 'string' && desc.trim()) {
    const firstLine = desc.split(/\r?\n/, 1)[0]?.trim() ?? desc.trim();
    return firstLine.replace(/^(?:Uncaught\s+)?(?:[A-Za-z]*Error:\s*)/, '');
  }
  if (typeof details.exception?.value === 'string' && details.exception.value.trim()) {
    return details.exception.value.trim();
  }
  return (details.text || 'Runtime.evaluate exception').trim();
}

export class CdpSession {
  private readonly cfg: FvttConfig;
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<number, CdpPending>();
  private target: CdpTargetInfo | null = null;

  constructor(cfg: FvttConfig) {
    this.cfg = cfg;
  }

  get config(): FvttConfig {
    return this.cfg;
  }

  get targetInfo(): CdpTargetInfo | null {
    return this.target;
  }

  isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  async connect(timeoutMs = 5000): Promise<void> {
    if (this.isOpen()) return;
    this.close();
    const target = await discoverPageTarget(this.cfg, timeoutMs);
    this.target = target;
    const wsUrl = target.webSocketDebuggerUrl!;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch { /* ignore */ }
        reject(new CliError('CDP_CONNECT_TIMEOUT', `连接 CDP WebSocket 超时 (${timeoutMs}ms)`));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.ws = ws;
        resolve();
      });

      ws.addEventListener('message', (event) => {
        this.handleMessage(typeof event.data === 'string' ? event.data : String(event.data));
      });

      ws.addEventListener('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new CliError('CDP_WS_ERROR', `无法打开 CDP WebSocket: ${wsUrl}`));
          return;
        }
        this.rejectAllPending(new CliError('CDP_WS_CLOSED', 'CDP WebSocket 连接异常中断'));
      });

      ws.addEventListener('close', () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new CliError('CDP_WS_CLOSED', 'CDP WebSocket 在握手完成前关闭'));
          return;
        }
        if (this.ws === ws) this.ws = null;
        this.rejectAllPending(new CliError('CDP_WS_CLOSED', 'CDP WebSocket 已关闭（页面可能已重载或关闭）'));
      });
    });
  }

  async reconnect(timeoutMs = 5000): Promise<void> {
    this.close();
    await this.connect(timeoutMs);
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    this.rejectAllPending(new CliError('CDP_CLOSED', 'CDP 会话已关闭'));
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      try { ws.close(); } catch { /* ignore */ }
    }
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(err);
    }
  }

  private handleMessage(raw: string): void {
    let msg: { id?: number; result?: unknown; error?: { code?: number; message?: string } };
    try {
      msg = JSON.parse(raw) as typeof msg;
    } catch {
      return;
    }
    if (typeof msg.id !== 'number') return;
    const entry = this.pending.get(msg.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(msg.id);
    if (msg.error) {
      entry.reject(new CliError('CDP_RPC_ERROR', `${msg.error.code ?? ''}: ${msg.error.message ?? 'unknown'}`));
      return;
    }
    entry.resolve(msg.result);
  }

  async send<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = 30000): Promise<T> {
    if (!this.isOpen() || !this.ws) {
      await this.connect(Math.min(5000, timeoutMs));
    }
    const ws = this.ws!;
    const id = this.nextId++;

    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CliError('CDP_TIMEOUT', `CDP ${method} 超时 (${timeoutMs}ms)`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer
      });

      try {
        ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new CliError('CDP_SEND_ERROR', err instanceof Error ? err.message : String(err)));
      }
    });
  }

  async bringToFront(timeoutMs = 5000): Promise<void> {
    await this.send('Page.bringToFront', {}, timeoutMs);
  }

  /**
   * 仅供内部审计过的固定浏览器脚本调用；不对外暴露自由 debug-eval。
   */
  async evaluateAuditedAsync<T = unknown>(
    body: string,
    arg: unknown = {},
    timeoutMs = 30000
  ): Promise<T> {
    const serializedArg = JSON.stringify(arg ?? {});
    const expression = `(async (arg) => {\n${body}\n})(${serializedArg})`;
    const resp = await this.send<CdpEvaluateResponse>(
      'Runtime.evaluate',
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
        userGesture: false
      },
      timeoutMs
    );

    if (resp?.exceptionDetails) {
      const msg = extractExceptionMessage(resp.exceptionDetails);
      const match = /^([A-Z][A-Z0-9_]{2,})\b(?:\s+(.*))?$/.exec(msg);
      if (match) {
        throw new CliError(match[1]!, (match[2] ?? '').trim());
      }
      throw new CliError(this.cfg.mode === 'pl' ? 'PL_EVAL_ERROR' : 'DM_EVAL_ERROR', msg);
    }

    return (resp?.result?.value ?? null) as T;
  }
}
