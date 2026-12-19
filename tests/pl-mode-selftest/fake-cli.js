// 离线测试用假 arcanedesk-cli：在 Node vm 里用模拟的 Foundry 页面对象执行 fvtt-pl-mode 的页面端 JS。
// 仅用于 .tmp/pl-selftest；不属于分发包。
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const STATE = process.env.PL_TEST_STATE;
if (!STATE) { console.error("PL_TEST_STATE not set"); process.exit(9); }
let state = JSON.parse(fs.readFileSync(STATE, "utf8"));
const save = () => fs.writeFileSync(STATE, JSON.stringify(state, null, 2));
const argv = process.argv.slice(2);
let i = 0;
while (i < argv.length && argv[i].startsWith("--")) {
  if (argv[i] === "--port" || argv[i] === "--profile" || argv[i] === "--target-url" || argv[i] === "--target-id" || argv[i] === "--timeout") { i += 2; } else { i++; }
}
const cmd = argv[i++];
const rest = argv.slice(i);
if (!cmd || argv.includes("--version")) { process.stdout.write("0.3.1\n"); process.exit(0); }
function opt(name) { const k = rest.indexOf(name); return k >= 0 ? rest[k + 1] : null; }
function optAll(name) { const out = []; for (let k = 0; k < rest.length; k++) if (rest[k] === name) out.push(rest[k + 1]); return out; }
function out(obj) { process.stdout.write(JSON.stringify(obj) + "\n"); }
function setPath(target, p, value) {
  const parts = p.split(".");
  let cur = target;
  for (let k = 0; k < parts.length - 1; k++) { if (cur[parts[k]] == null || typeof cur[parts[k]] !== "object") cur[parts[k]] = {}; cur = cur[parts[k]]; }
  cur[parts[parts.length - 1]] = value;
}
function getPath(target, p) { let cur = target; for (const k of p.split(".")) { if (cur == null) return undefined; cur = cur[k]; } return cur; }

function makeCollection(arr) { const c = arr.slice(); c.get = id => arr.find(x => x.id === id); c.contents = arr; Object.defineProperty(c, "size", { get: () => arr.length }); return c; }
function makeItem(raw, actor) {
  const item = {
    id: raw.id, name: raw.name, type: raw.type, system: JSON.parse(JSON.stringify(raw.system || {})),
    async update(patch) { for (const [k, v] of Object.entries(patch)) { setPath(raw, k, v); setPath(item, k, v); } save(); }
  };
  Object.defineProperty(item, "name", { get: () => raw.name, set: v => { raw.name = v; } });
  item.system = raw.system;
  if (raw.system) raw.system = raw.system;
  // 让 item.name 读取走 raw
  return new Proxy(item, { get(t, k) { if (k in t) return t[k]; return raw[k]; } });
}
function makeActor(raw, opts = {}) {
  const items = (raw.items || []).map(it => makeItem(it, raw));
  const owner = opts.isOwner ?? raw.isOwner ?? false;
  const actor = {
    id: raw.id, name: raw.name, type: raw.type, img: raw.img || null, uuid: raw.uuid || ("Actor." + raw.id),
    isOwner: owner,
    permission: owner ? 3 : (raw.permission ?? 0),
    system: raw.system || {}, items: makeCollection(items), effects: makeCollection([]), statuses: new Set(raw.statuses || []),
    async update(patch) { for (const [k, v] of Object.entries(patch)) { setPath(raw, k, v); setPath(actor, k, v); } save(); }
  };
  return actor;
}

function buildContext(arg) {
  const isGM = state.user && state.user.isGM === true;
  const actors = (state.actors || []).map(a => makeActor(a, { isOwner: isGM ? true : (a.isOwner ?? false) }));
  const npcs = (state.npcs || []).map(n => makeActor(n, { isOwner: isGM ? true : false }));
  const allActors = actors.concat(npcs);
  const actorById = new Map(allActors.map(a => [a.id, a]));
  const docs = (state.tokens || []).map(t => {
    const a = t.syntheticActor
      ? makeActor(t.syntheticActor, { isOwner: isGM ? true : (t.syntheticActor.isOwner ?? false) })
      : (actorById.get(t.actorId) || makeActor({ id: t.actorId, name: t.name, type: "npc", isOwner: false }));
    const doc = {
      id: t.id, name: t.name, x: t.x || 0, y: t.y || 0, actor: a, width: 1, height: 1,
      hidden: !!t.hidden,
      displayBars: t.displayBars ?? 0,
      actorLink: t.syntheticActor ? false : (t.actorLink !== false),
      combatant: t.inCombat ? { id: "cb-" + t.id, tokenId: t.id, initiative: t.initiative || 0, defeated: !!t.defeated } : null
    };
    return doc;
  });
  const combatants = docs.filter(d => d.combatant);
  const activeTokenId = state.combat ? state.combat.activeTokenId : null;
  const activeDoc = docs.find(d => d.id === activeTokenId) || null;
  const combat = state.combat ? {
    id: state.combat.id, round: state.combat.round, turn: state.combat.turn, started: state.combat.started,
    combatant: activeDoc ? { tokenId: activeDoc.id, name: activeDoc.name, actorId: activeDoc.actor.id, initiative: activeDoc.combatant?.initiative ?? 0 } : null,
    combatants: combatants.map(d => ({ tokenId: d.id, actorId: d.actor.id, name: d.name, defeated: !!d.combatant.defeated })),
    turns: combatants.map(d => ({ tokenId: d.id, actorId: d.actor.id, name: d.name, defeated: !!d.combatant.defeated }))
  } : null;
  const sceneTokens = makeCollection(docs);
  const game = {
    ready: state.ready !== false, user: state.user, world: state.world || { id: "w1", title: "测试世界" }, system: state.system || { id: "dnd5e", version: "5.3.3" },
    actors: makeCollection(allActors), combat, messages: makeCollection([]), modules: new Map()
  };
  const placeables = docs.map(d => ({ document: d, actor: d.actor, id: d.id, name: d.name, x: d.x, y: d.y, center: { x: d.x + 50, y: d.y + 50 }, w: 100, h: 100 }));
  const tokenCollection = makeCollection(placeables); tokenCollection.placeables = placeables;
  const canvas = {
    grid: { size: 100, measurePath: pts => ({ distance: 5 * Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y) / 100 }) },
    scene: { id: "scene-1", tokens: sceneTokens }, tokens: tokenCollection
  };
  const dialogMap = new Map((state.openDialogs || []).map((title, idx) => ["d" + idx, { id: "d" + idx, rendered: true, title }]));
  const foundry = { utils: { getProperty: getPath, setProperty: setPath }, applications: { instances: dialogMap } };
  return { game, canvas, foundry, arg, console };
}

async function runDebugEval() {
  const scriptArg = opt("--script");
  const argJson = opt("--arg") || "{}";
  const body = scriptArg && scriptArg.startsWith("@") ? fs.readFileSync(scriptArg.slice(1), "utf8") : scriptArg;
  const ctx = buildContext(JSON.parse(argJson));
  try {
    const fn = vm.runInNewContext("(async function(arg) {\n" + body + "\n})", ctx, { filename: "page-snippet.js" });
    const data = await fn(JSON.parse(argJson));
    out({ ok: true, data: data === undefined ? null : JSON.parse(JSON.stringify(data)), meta: { action: "debugEval", directCdp: true, unsafe: true } });
  } catch (e) {
    out({ ok: false, error: { code: "ERR_TEST_RUNTIME", message: String(e && e.message || e) } });
    process.exit(1);
  }
}

function turnContext() {
  const tc = JSON.parse(JSON.stringify(state.turnContext));
  tc.battleId = state.combat ? state.combat.id : null;
  if (state.combat) { tc.turn.round = state.combat.round; tc.turn.index = state.combat.turn; tc.turn.tokenId = state.combat.activeTokenId; }
  return tc;
}

async function main() {
  if (cmd === "debug-eval") return runDebugEval();
  if (cmd === "turn-context") return out(turnContext());
  if (cmd === "battle-context") return out(state.battleContext);
  if (cmd === "world-info") return out({ ok: true, data: { ready: state.user.name !== "未就绪", foundryVersion: "13.351", user: state.user, world: state.world || { id: "w1", title: "测试世界" }, system: Object.assign({ title: "Dungeons & Dragons" }, state.system || { id: "dnd5e", version: "5.3.3" }), modules: { "midi-qol": state.midiQol !== false }, moduleVersions: { "midi-qol": "13.0.63" } } });
  if (cmd === "tabs") return out({ ok: true, data: [{ type: "page", title: "PL 测试世界", url: (state.world && state.world.targetUrl) || "http://127.0.0.1:30000/game", foundryCandidate: true, foundryLoginCandidate: false }] });
  if (cmd === "execute-turn") {
    const f = opt("--json"); const j = JSON.parse(fs.readFileSync(f.slice(1), "utf8"));
    state.executeCalls = state.executeCalls || [];
    state.executeCalls.push({ args: j, ts: Date.now(), opts: rest.slice() });
    const callIdx = state.executeCalls.length - 1;
    const status = Array.isArray(state.executeSequence) ? (state.executeSequence[callIdx] || "completed") : (state.executeStatus || "completed");
    if (status === "completed") {
      for (const eff of (state.executeEffects || [])) {
        const hit = (j.actions || []).find(a => a.actionId === eff.actionId);
        if (hit && (eff.targetTokenId === undefined || (hit.targetTokenIds || []).includes(eff.targetTokenId))) {
          const tok = (state.tokens || []).find(t => t.id === eff.targetTokenId);
          if (tok) {
            const actorRaw = (state.actors || []).concat(state.npcs || []).find(a => a.id === tok.actorId);
            if (actorRaw && actorRaw.system && actorRaw.system.attributes && actorRaw.system.attributes.hp) {
              const hp = actorRaw.system.attributes.hp;
              hp.value = Math.max(0, Math.min(hp.max ?? 9999, Number(hp.value ?? 0) + (eff.hpDelta ?? 0)));
            }
          }
        }
      }
    }
    save();
    return out(status === "completed" ? { status: "completed" } : (state.executeResponse || { status, retry: false, message: "simulated" }));
  }
  out({ ok: false, error: { code: "ERR_TEST_UNSUPPORTED", message: "fake-cli: unsupported command " + cmd } });
  process.exit(2);
}
main();
