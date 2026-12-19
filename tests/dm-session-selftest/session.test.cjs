const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const dir = path.join(__dirname, "../../skills/fvtt-combat-dm/scripts");
const read = n => fs.readFileSync(path.join(dir, n), "utf8");
const session = new Function(read("session.js") + ";return session")();

const list = Array.from({ length: 23 }, (_, i) => ({
  id: "t" + i, name: "test" + i, actorId: "a" + i,
  x: i * 100, y: 0, width: 1, height: 1, elevation: 0,
  actorLink: false, disposition: i < 3 ? 1 : -1,
  actor: {
    id: "a" + i,
    system: { attributes: { hp: { value: 10, max: 10 }, movement: { walk: 30 } } },
    type: i < 3 ? "character" : "npc",
    statuses: new Set(),
    items: { contents: [] }
  }
}));

const scene = {
  id: "S", name: "TestScene",
  grid: { type: 1 },
  dimensions: { sceneRect: { x: 0, y: 0, width: 3000, height: 3000 } },
  tokens: { contents: list, get: id => list.find(t => t.id === id) }
};

let reads = 0;
let ledger = null;
global.canvas = {
  scene,
  grid: {
    size: 100,
    measurePath: ([a, b]) => {
      reads++;
      return { distance: Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) / 20 };
    }
  },
  tokens: { placeables: list.map(t => ({ ...t, document: t })) }
};

const dialogs = new Map();
const hooks = new Map();
global.foundry = { applications: { instances: dialogs }, utils: { randomID: () => "run1" } };
global.Hooks = { on: (k, fn) => { hooks.set(k, fn); return 1; }, off: k => hooks.delete(k) };

const all = [];
global.game = {
  world: { id: "W" },
  user: { isGM: true },
  system: { id: "dnd5e" },
  ready: true,
  combats: {
    get size() { return all.length; },
    contents: all,
    get: id => all.find(c => c.id === id)
  }
};
global.ui = { combat: { initialize: async ({ combat }) => { game.combat = combat; } } };
global.Combat = {
  create: async d => {
    const r = d.combatants;
    const c = {
      scene, id: "B",
      combatants: { size: r.length, contents: r, map: fn => r.map(fn) },
      turns: r, combatant: r[0], round: 0, turn: 0, active: true,
      getFlag: () => ledger,
      rollInitiative: async () => r.forEach(x => { x.initiative = 7; }),
      startCombat: async () => { c.round = 1; },
      delete: async () => { all.pop(); game.combat = null; }
    };
    all.push(c);
    return c;
  }
};

async function test() {
  const call = (mode, opts = {}) => session({ world: "W", scene: "S", battle: "B", mode, ...opts });
  const start = { ids: list.map(t => t.id), battle: null, apply: true };
  const guard = o => call("Guard", { token: "t0", round: 1, turn: 0, phase: "op", ...o });

  // 1. Start validation: consent, world/scene, duplicates, linked PC allowed by default vs requireUnlinked
  await assert.rejects(call("Start", { ...start, apply: false }), /CHECK_EXISTING/);
  await assert.rejects(call("Start", { ...start, scene: "bad" }), /WORLD_SCENE/);
  await assert.rejects(call("Start", { ...start, ids: ["t0", "t0"] }), /INVALID/);

  list[0].actorLink = true;
  await assert.rejects(call("Start", { ...start, requireUnlinked: true }), /CHECK_EXISTING/);
  const started = await call("Start", start);
  assert.equal(started.count, 23);
  assert.deepEqual(started.linkedTokens, ["t0"]);

  // 2. Options & duplicate Start rejection & Reset rejection during combat
  assert.equal((await call("Options")).choices.length, 20);
  await assert.rejects(call("Reset", { ...start, ids: ["t0"] }), /RESET_REQUIRES/);
  await assert.rejects(call("Start", start), /CHECK_EXISTING/);

  // 3. fvtt-battle-state.ps1 measurePath call count (22 vs 253)
  const code = read("fvtt-battle-state.ps1").split("$js = @'")[1].split("'@")[0];
  for (const [full, n] of [[false, 22], [true, 253]]) {
    reads = 0;
    const d = new Function(code.replace("__ALL__", String(full)))();
    assert.equal(reads, n);
    assert.equal(d.dist.length, n);
    console.log("23 tokens, all=" + full + ", measurePath calls=" + reads);
  }

  // 4. Guard checks: valid move, turn mismatch, occupied, elevation separation, flying speed, forceMove, bounds, targets, dialog, budget, 0HP PC
  assert.equal((await guard({ move: [0, 600] })).ok, true);
  await assert.rejects(guard({ round: 2 }), /TURN_CHANGED/);
  await assert.rejects(guard({ move: [100, 0] }), /OCCUPIED/);

  // Elevation separation: flying token at elevation 20 does not collide with ground token at elevation 0
  list[0].elevation = 20;
  assert.equal((await guard({ move: [100, 0] })).ok, true);
  list[0].elevation = 0;

  // Movement limit vs flying speed vs forceMove
  await assert.rejects(guard({ move: [0, 700] }), /MOVEMENT_LIMIT/);
  assert.equal((await guard({ move: [0, 700], forceMove: true })).ok, true);
  list[0].actor.system.attributes.movement = { walk: 0, fly: 60 };
  assert.equal((await guard({ move: [0, 1000] })).ok, true);
  list[0].actor.system.attributes.movement = { walk: 30 };

  await assert.rejects(guard({ move: [0, -100] }), /BOUNDS/);
  await assert.rejects(guard({ targets: ["outsider"] }), /TARGET/);

  dialogs.set("x", { rendered: true, title: "Attack Roll" });
  await assert.rejects(guard({}), /DIALOG/);
  assert.equal((await guard({ ignoreDialogs: true })).ok, true);
  dialogs.clear();

  ledger = { combatants: { t0: { state: { turnKey: "1:0", actionUsed: 1 }, max: { action: 1 } } } };
  await assert.rejects(guard({ cost: "action" }), /BUDGET/);
  assert.equal((await guard({ cost: "action", forceCost: true })).ok, true);

  list[0].actor.system.attributes.hp.value = 0;
  await assert.rejects(guard({ phase: "skip" }), /CHECK_DEATH/);
  list[0].actor.system.attributes.hp.value = 10;

  // 5. Audit: missing damage formula, missing damage type, Pack Tactics, LINKED
  list[3].actor.items.contents.push(
    { name: "Chromatic Bolt", system: { activities: { contents: [{ type: "attack", damage: { parts: [] } }] } } },
    { name: "Pack Tactics", system: { activities: { contents: [] } } },
    { name: "Typeless Bite", system: { activities: { contents: [{ type: "attack", damage: { parts: [{ number: 1, types: new Set() }] } }] } } }
  );
  const auditRes = await call("Audit");
  assert.ok(auditRes.checks[0][2].includes("LINKED"));
  assert.ok(auditRes.checks[3][2].includes("CHECK_DAMAGE Chromatic Bolt"));
  assert.ok(auditRes.checks[3][2].includes("CHECK_ADVANTAGE Pack Tactics"));
  assert.ok(auditRes.checks[3][2].includes("CHECK_TYPE Typeless Bite"));

  // 6. Watch: workflow + unlinked token + linked actor updateActor sampling (a.token is null for linked actors!)
  const w = await call("Watch");
  await assert.rejects(call("Watch"), /CHECK_TRACKER/);
  list[3].actor.system.attributes.hp.value = 2;
  hooks.get("midi-qol.RollComplete")({ token: list[0], targets: [list[3]], item: { name: "Fireball" } });
  // Linked PC hp changes outside turn with updateActor(a) where a.token is null & a.isToken is false
  list[0].actor.system.attributes.hp.value = 6;
  hooks.get("updateActor")({ id: "a0", isToken: false, token: null });
  const batch = await call("Collect", { cursor: 0, run: w.run });
  assert.deepEqual(batch.events.map(e => e.type), ["workflow", "change", "change"]);
  assert.deepEqual(batch.events[1].delta.hp, [10, 2]);
  assert.deepEqual(batch.events[2].delta.hp, [10, 6]);
  assert.equal((await call("Collect", { cursor: 3, run: w.run })).events.length, 0);
  await assert.rejects(call("Stop", { cursor: 2, run: w.run }), /COLLECT/);
  await call("Stop", { cursor: 3, run: w.run });
  assert.equal(hooks.size, 0);

  // 7. Finish & Reset
  const end = { apply: true, members: start.ids.slice().sort().join(","), round: 1, turn: 0 };
  await assert.rejects(call("Finish", { ...end, turn: 4 }), /SNAPSHOT/);
  assert.equal((await call("Finish", end)).remaining, 0);
  assert.equal(scene.tokens.contents.length, 23);

  let restored = [];
  list[0].actorLink = false;
  list[0].baseActor = {};
  list[0].delta = { restore: async () => restored.push(0) };
  await assert.rejects(call("Reset", { ...start, ids: ["t0", "t3"] }), /RESET_REQUIRES/);
  assert.equal(restored.length, 0);
  await call("Reset", { ...start, ids: ["t0"] });
  assert.deepEqual(restored, [0]);

  console.log("PASS: lifecycle, linked PC start/watch, distance counts, safeguards, audit, observer and drain");

  // 8. PL watch.js event-driven Hooks.on('updateCombat') + on-deck toast + cleanup
  const watchSrc = fs.readFileSync(path.join(__dirname, "../../skills/fvtt-pl-mode/scripts/js/watch.js"), "utf8");
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const runWatch = new AsyncFunction("arg", watchSrc);
  const plHooks = new Map();
  let nextHookId = 1;
  global.Hooks = {
    on: (name, fn) => { const id = nextHookId++; if (!plHooks.has(name)) plHooks.set(name, new Map()); plHooks.get(name).set(id, fn); return id; },
    off: (name, id) => { plHooks.get(name)?.delete(id); },
    fire: name => { for (const fn of (plHooks.get(name)?.values() ?? [])) fn(); }
  };
  const toasts = [];
  global.ui = { notifications: { info: msg => toasts.push(msg) } };
  const plTokens = [
    { id: "tok-e1", name: "地精甲", hidden: false, actor: { isOwner: false } },
    { id: "tok-e2", name: "地精乙", hidden: false, actor: { isOwner: false } },
    { id: "tok-pc", name: "艾拉", hidden: false, actor: { isOwner: true } }
  ];
  const plTurns = plTokens.map(t => ({ tokenId: t.id, name: t.name, defeated: false }));
  const plCombat = { id: "cb-3", active: true, started: true, round: 1, turn: 0, scene: { id: "S" }, turns: plTurns, combatants: plTurns, get combatant() { return plTurns[this.turn]; } };
  global.game = { ready: true, user: { id: "u-pl", name: "玩家甲", isGM: false }, combat: plCombat };
  global.canvas = { scene: { id: "S", tokens: { contents: plTokens } } };

  const pOnDeck = runWatch({ battleId: "cb-3", waitMs: 5000, enableOnDeck: true, notifyToast: true });
  setTimeout(() => { plCombat.turn = 1; global.Hooks.fire("updateCombat"); }, 25);
  const rOnDeck = await pOnDeck;
  assert.equal(rOnDeck.event, "on_deck");
  assert.equal(rOnDeck.eventSource, "hook:updateCombat");
  assert.equal(rOnDeck.nextTokenId, "tok-pc");
  assert.equal(toasts.length, 1);
  assert.equal(plHooks.get("updateCombat").size, 0);

  const pMyTurn = runWatch({ battleId: "cb-3", waitMs: 5000, enableOnDeck: true, skipOnDeckKey: rOnDeck.onDeckKey });
  setTimeout(() => { plCombat.turn = 2; global.Hooks.fire("updateCombat"); }, 25);
  const rMyTurn = await pMyTurn;
  assert.equal(rMyTurn.event, "my_turn");
  assert.equal(rMyTurn.eventSource, "hook:updateCombat");
  assert.equal(rMyTurn.tokenId, "tok-pc");
  assert.equal(plHooks.get("updateCombat").size, 0);
  console.log("PASS: PL watch.js event-driven Hooks.on wakeup, on_deck toast, and hook cleanup");
}

test().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
