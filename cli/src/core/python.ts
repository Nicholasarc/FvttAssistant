import { spawnSync } from 'node:child_process';

export interface PythonProbeResult {
  ok: boolean;
  status: number | null;
  output: string;
  error?: Error;
}

export function getPythonCandidates(): string[] {
  const raw = [
    process.env.FVTT_PYTHON?.trim() || '',
    ...(process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python'])
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

export function probePython(cmd: string, args: string[], timeoutMs = 8000): PythonProbeResult {
  try {
    const res = spawnSync(cmd, args, {
      encoding: 'utf8',
      timeout: timeoutMs,
      windowsHide: true
    });
    const out = `${res.stdout || ''}${res.stderr || ''}`.trim();
    if (res.error) {
      return { ok: false, status: res.status, output: out || res.error.message, error: res.error };
    }
    return { ok: res.status === 0, status: res.status, output: out };
  } catch (err) {
    const error = err instanceof Error ? err : new Error(String(err));
    return { ok: false, status: null, output: error.message, error };
  }
}

export function resolvePythonExecutable(): string {
  const explicit = process.env.FVTT_PYTHON?.trim();
  if (explicit) return explicit;
  for (const cmd of getPythonCandidates()) {
    const res = probePython(cmd, ['-c', 'import sys; print(sys.version_info[0])'], 4000);
    if (res.ok && /^\d+/.test(res.output)) {
      return cmd;
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3';
}

export function probePillow(): { ok: boolean; version: string | null; python: string | null; output: string } {
  let lastOutput = '';
  for (const cmd of getPythonCandidates()) {
    const res = probePython(cmd, ['-c', 'import PIL; print(PIL.__version__)'], 8000);
    if (res.ok && /^\d+/.test(res.output)) {
      return { ok: true, version: res.output, python: cmd, output: res.output };
    }
    if (res.output) lastOutput = res.output;
  }
  return { ok: false, version: null, python: null, output: lastOutput };
}
