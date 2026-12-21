import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { CdpSession } from '../core/cdp.ts';
import { CliError } from '../core/errors.ts';
import { resolvePythonExecutable } from '../core/python.ts';
import { loadDmConfig, parseFloatArg } from './guards.ts';
import { runDmSnippet } from './snippets.ts';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
const GRID_PREVIEW_PY = path.resolve(THIS_DIR, '..', 'helpers', 'grid-preview.py');

interface SceneTokenSummary {
  id: string;
  name: string;
  actorId: string | null;
  actorName: string | null;
  actorType: string | null;
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  disposition: number;
  actorLink: boolean;
  hidden: boolean;
  elevation: number;
  hp: { value: number | null; max: number | null } | null;
  ac: number | null;
}

interface SceneShowResult {
  scene: {
    id: string;
    name: string;
    active: boolean;
    viewed: boolean;
    background: string | null;
  };
  dimensions: {
    gridSize: number;
    gridDistance: number;
    gridUnits: string;
    canvasWidth: number;
    canvasHeight: number;
    sceneRect: { x: number; y: number; width: number; height: number };
    playable: {
      minCol: number;
      maxCol: number;
      minRow: number;
      maxRow: number;
      cols: number;
      rows: number;
    };
  };
  walls: { total: number; blocking: number };
  templatesCount: number;
  combat: { id: string; active: boolean; started: boolean; round: number } | null;
  tokens: SceneTokenSummary[];
  asciiMap: {
    stepCol: number;
    stepRow: number;
    colRange: [number, number];
    rowRange: [number, number];
    legend: string;
    lines: string[];
  } | null;
}

interface SceneListResult {
  activeId: string | null;
  viewedId: string | null;
  scenes: Array<{
    id: string;
    name: string;
    active: boolean;
    viewed: boolean;
    gridSize: number;
    playable: { minCol: number; maxCol: number; minRow: number; maxRow: number; cols: number; rows: number };
    tokenCount: number;
  }>;
}

function printHelp(): void {
  console.log(
    [
      '用法:',
      '  fvtt-dm scene [show] [options]                       查看当前场景尺寸/0-based 可玩格网/已有 Token/墙体',
      '  fvtt-dm scene list [options]                         列出世界内所有场景',
      '  fvtt-dm scene capture --out <file.png> [options]     直连 CDP 截屏（可选先 pan 到指定格与缩放）',
      '  fvtt-dm scene grid-preview <src> <out> [options]     离线给地图底图叠加编号格网（依赖 Python Pillow）',
      '',
      '选项:',
      '  --scene-id <id>     指定场景 ID（默认当前画布/激活场景）',
      '  --ascii             在 show 中附加紧凑 ASCII 格网图（.空地 #墙 F友 H敌 N中立）',
      '  --out <path>        capture 输出 PNG 路径',
      '  --pan-col <n>       capture 前居中到 0-based 列',
      '  --pan-row <n>       capture 前居中到 0-based 行',
      '  --scale <n>         capture 前缩放倍率（如 0.6）',
      '  --grid/--cols/--rows/--width/--crop/--every/--font   grid-preview 参数',
      '  --json              输出 JSON',
      '  --config <path>     指定配置文件路径'
    ].join('\n')
  );
}

function dispLabel(d: number): string {
  if (d > 0) return 'F';
  if (d < 0) return 'H';
  return 'N';
}

export async function runSceneCommand(argv: string[]): Promise<number> {
  let sub = 'show';
  let rest = argv;
  if (argv[0] && !argv[0].startsWith('-')) {
    if (argv[0] === 'show' || argv[0] === 'list' || argv[0] === 'capture' || argv[0] === 'grid-preview') {
      sub = argv[0];
      rest = argv.slice(1);
    } else {
      throw new CliError('SCENE_UNKNOWN_SUB', `未知 scene 子命令: ${argv[0]}（可用: show, list, capture, grid-preview）`, 2);
    }
  }

  if (sub === 'grid-preview') {
    if (rest.includes('-h') || rest.includes('--help')) {
      printHelp();
      return 0;
    }
    const pyExe = resolvePythonExecutable();
    const res = spawnSync(pyExe, [GRID_PREVIEW_PY, ...rest], { stdio: 'inherit', windowsHide: true });
    if (res.error) {
      throw new CliError('GRID_PREVIEW_EXEC_ERROR', `调用 Python grid-preview 失败: ${res.error.message}`);
    }
    return res.status ?? 1;
  }

  const { values } = parseArgs({
    args: rest,
    options: {
      'scene-id': { type: 'string', default: '' },
      ascii: { type: 'boolean', default: false },
      out: { type: 'string', default: '' },
      'pan-col': { type: 'string', default: '' },
      'pan-row': { type: 'string', default: '' },
      scale: { type: 'string', default: '' },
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
      const res = await runDmSnippet<SceneListResult>(session, 'scene', { op: 'list' });
      if (values.json) {
        console.log(JSON.stringify(res, null, 2));
        return 0;
      }
      console.log(`SCENES count=${res.scenes.length} active=${res.activeId ?? 'none'} viewed=${res.viewedId ?? 'none'}`);
      for (const s of res.scenes) {
        const flags = [s.active ? 'ACTIVE' : '', s.viewed ? 'VIEWED' : ''].filter(Boolean).join(',');
        console.log(
          `  ${s.id} | ${s.name} | grid=${s.gridSize}px | cols=${s.playable.minCol}..${s.playable.maxCol} rows=${s.playable.minRow}..${s.playable.maxRow} | tokens=${s.tokenCount}${flags ? ` [${flags}]` : ''}`
        );
      }
      return 0;
    }

    if (sub === 'capture') {
      const outPath = values.out.trim();
      if (!outPath) throw new CliError('SCENE_BAD_ARGS', 'scene capture 需要 --out <file.png>', 2);
      await session.bringToFront();
      let panInfo: unknown = null;
      if (values['pan-col'] !== '' || values['pan-row'] !== '' || values.scale !== '') {
        if (values['pan-col'] === '' || values['pan-row'] === '') {
          throw new CliError('SCENE_BAD_ARGS', '平移需要同时提供 --pan-col 与 --pan-row', 2);
        }
        const col = parseFloatArg(values['pan-col'], Number.NaN);
        const row = parseFloatArg(values['pan-row'], Number.NaN);
        const scale = values.scale !== '' ? parseFloatArg(values.scale, Number.NaN) : null;
        if (Number.isNaN(col) || Number.isNaN(row) || (scale !== null && Number.isNaN(scale))) {
          throw new CliError('SCENE_BAD_ARGS', 'pan-col / pan-row / scale 必须是数字', 2);
        }
        panInfo = await runDmSnippet(session, 'scene', {
          op: 'pan',
          sceneId: values['scene-id'] || null,
          col,
          row,
          scale
        });
      }
      const shot = await session.send<{ data?: string }>('Page.captureScreenshot', { format: 'png' }, 15000);
      if (!shot?.data) throw new CliError('SCENE_CAPTURE_FAILED', 'CDP Page.captureScreenshot 未返回图片数据');
      const resolved = path.resolve(outPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const buf = Buffer.from(shot.data, 'base64');
      fs.writeFileSync(resolved, buf);
      if (values.json) {
        console.log(JSON.stringify({ ok: true, out: resolved, bytes: buf.length, pan: panInfo }, null, 2));
      } else {
        console.log(`SCENE_CAPTURED out=${resolved} bytes=${buf.length}`);
      }
      return 0;
    }

    // show
    const res = await runDmSnippet<SceneShowResult>(session, 'scene', {
      op: 'show',
      sceneId: values['scene-id'] || null,
      ascii: values.ascii
    });

    if (values.json) {
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }

    const p = res.dimensions.playable;
    console.log(
      `SCENE "${res.scene.name}" (${res.scene.id}) grid=${res.dimensions.gridSize}px (${res.dimensions.gridDistance}${res.dimensions.gridUnits}) playable=cols:${p.minCol}..${p.maxCol}(${p.cols}) rows:${p.minRow}..${p.maxRow}(${p.rows}) walls=${res.walls.blocking}/${res.walls.total} templates=${res.templatesCount} combat=${res.combat ? `${res.combat.id}(R${res.combat.round})` : 'none'}`
    );
    if (res.tokens.length === 0) {
      console.log('TOKENS (0)');
    } else {
      console.log(`TOKENS (${res.tokens.length}):`);
      for (const t of res.tokens) {
        const hpStr = t.hp ? `HP ${t.hp.value ?? '?'}/${t.hp.max ?? '?'}` : 'HP ?';
        const hid = t.hidden ? ' HIDDEN' : '';
        const link = t.actorLink ? 'linked' : 'unlinked';
        const unbound = !t.actorId ? ' [!UNBOUND]' : '';
        console.log(
          `  [${dispLabel(t.disposition)}] ${t.id} | ${t.name} | (${t.col},${t.row}) ${t.width}x${t.height} | ${hpStr} AC ${t.ac ?? '?'} | ${link} actor=${t.actorId ?? 'NONE'}${hid}${unbound}`
        );
      }
    }
    if (res.asciiMap) {
      console.log(
        `ASCII_MAP cols=${res.asciiMap.colRange[0]}..${res.asciiMap.colRange[1]} rows=${res.asciiMap.rowRange[0]}..${res.asciiMap.rowRange[1]} step=${res.asciiMap.stepCol}x${res.asciiMap.stepRow} (${res.asciiMap.legend})`
      );
      for (const line of res.asciiMap.lines) {
        console.log(line);
      }
    }
    return 0;
  } finally {
    session.close();
  }
}
