// Expeditions and searching (src/ai/bot.js, EXPEDITION_KINDS and SEARCH_STEP): a bot whose home island has run out of
// gold or stone sends villagers across the sea for it; a wave with nothing in sight searches the fog, on its land and
// on the next island, until the match is won.
import test from 'node:test'; import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { canPlace } from '../src/sim/commands.js';
import { createBot, THINK_EVERY } from '../src/ai/bot.js';
import { createRecorder } from '../src/ai/learned/policy.js';
import { roundById } from '../src/rounds/index.js';
import { landMasses, RES_KIND } from '../src/sim/util.js';

const noEnd = { ...roundById('conquest'), check: () => null };
// The Dock spot nearest (x, y) for player pid.
function dockSpot(g, pid, at) {
  const n = g.map.size;
  let spot = null, best = Infinity;
  for (let y = 1; y < n - 4; y++) for (let x = 1; x < n - 4; x++) {
    const d = Math.hypot(x - at.x, y - at.y);
    if (d < best && canPlace(g, pid, 'dock', x, y)) { best = d; spot = { x, y }; }
  }
  return spot;
}
function spotFor(g, pid, type, x, y) {
  for (let ring = 2; ring < 30; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) === ring && canPlace(g, pid, type, x + dx, y + dy)) return { x: x + dx, y: y + dy };
  }
  throw new Error(`no spot for ${type}`);
}

// A hard bot (player 0) in the Iron Age on island map seed 1 whose home island has no gold left: no piles, no patch.
// It knows the map, and has a Dock, a Transport Ship, a Storage Pit, 16 villagers and `soldiers` Swordsmen at home.
function dryIsland(soldiers = 3) {
  const g = createGame({ seed: 1, mapType: 'islands', rules: noEnd, capTicks: Infinity }), p = g.players[0];
  const mass = landMasses(g.map), n = g.map.size, s = g.map.starts[0], home = mass[s.y * n + s.x];
  const on = (e, land) => mass[Math.floor(e.y) * n + Math.floor(e.x)] === land;
  for (const r of [...g.resources.values()]) if (RES_KIND[r.type] === 'gold' && on(r, home)) g.remove(r);
  for (const patch of g.patches.values()) if (patch.kind === 'gold' && mass[patch.tiles[0]] === home) patch.reserve = 0;
  p.age = 'iron';
  p.explored.fill(1);
  p.res = { food: 3000, wood: 2000, gold: 0, stone: 600 };
  const dock = dockSpot(g, 0, s), pit = spotFor(g, 0, 'storage_pit', s.x, s.y);
  const d = g.addBuilding('dock', 0, dock.x, dock.y, true);
  g.addBuilding('storage_pit', 0, pit.x, pit.y, true);
  for (let k = 0; k < 4; k++) { const at = spotFor(g, 0, 'house', s.x + 6, s.y + 6); g.addBuilding('house', 0, at.x, at.y, true); }
  const launch = g.findSpawn(d, true);
  g.spawnUnit('transport_ship', 0, launch.x, launch.y);
  for (let k = 0; k < 13; k++) g.spawnUnit('villager', 0, s.x - 4 + (k % 5), s.y + 4 + Math.floor(k / 5));
  for (let k = 0; k < soldiers; k++) g.spawnUnit('swordsman', 0, s.x + 6 + k, s.y - 4);
  g.recount();
  return { g, p, mass, n, home, on };
}

test('a bot whose home island has no gold left wants an expedition and sends a crew to the central island for it', () => {
  const { g, p, mass, home, on } = dryIsland();
  let intents = null;
  const b = createBot(g, 0, 'hard', { policy: createRecorder((x, it) => { intents = it; }) });
  g.tick();
  b.think();
  assert.equal(intents.expedition, true, 'the scripted rules want an expedition');
  const villagers = () => [...g.units.values()].filter(u => u.owner === 0 && u.type === 'villager' && !u.aboard);
  const abroad = () => villagers().filter(u => !on(u, home));
  for (let t = 0; t < 20 * 240 && !abroad().some(u => u.order.type === 'gather' && u.order.kind === 'gold'); t++) {
    g.tick();
    if (g.time % THINK_EVERY.hard === 0) b.think();
  }
  assert.ok(abroad().length >= 3, `a crew landed: ${abroad().length} abroad`);
  assert.ok(abroad().every(u => mass[Math.floor(u.y) * g.map.size + Math.floor(u.x)] !== home), 'on another island');
  assert.ok(abroad().some(u => u.order.type === 'gather' && u.order.kind === 'gold'), 'gathering gold there');
  const gold = p.res.gold;
  for (let t = 0; t < 20 * 120; t++) { g.tick(); if (g.time % THINK_EVERY.hard === 0) b.think(); }
  assert.ok([...g.buildings.values()].some(x => x.owner === 0 && x.type === 'storage_pit' && !on(x, home)), 'a Storage Pit abroad');
  assert.ok(p.res.gold > gold, `gold comes home: ${gold} -> ${p.res.gold}`);
  const home0 = villagers().filter(u => on(u, home));
  assert.ok(!home0.some(u => u.order.type === 'gather' && u.order.kind === 'gold'), 'nobody at home is sent to the gold that is not there');
  assert.ok(b.maxRejects < 20, JSON.stringify(b.why));
});

test('with nothing in sight a wave fans out over the fog and finds a hidden enemy', () => {
  // Rivers seed 1: player 1 is down to one villager in the corner farthest from both bases, never seen.
  const g = createGame({ seed: 1, rules: roundById('conquest'), capTicks: Infinity }), n = g.map.size;
  for (const e of [...g.units.values(), ...g.buildings.values()]) if (e.owner === 1) g.remove(e);
  const [a, c] = g.map.starts;
  const corners = [[3, 3], [n - 4, 3], [3, n - 4], [n - 4, n - 4]].map(([x, y]) => ({ x, y }))
    .filter(p => g.map.tiles[p.y * n + p.x] === 0 && !g.occAt(p.x, p.y))
    .sort((p, q) => Math.min(Math.hypot(q.x - a.x, q.y - a.y), Math.hypot(q.x - c.x, q.y - c.y))
      - Math.min(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(p.x - c.x, p.y - c.y)));
  const hidden = g.spawnUnit('villager', 1, corners[0].x + 0.5, corners[0].y + 0.5);
  const b = createBot(g, 0, 'hard', { settings: { attackAt: 0, wave: 6 } }), s = a;
  for (let k = 0; k < 12; k++) g.spawnUnit('axeman', 0, s.x + 4 + (k % 4), s.y + 4 + Math.floor(k / 4));
  let spread = 0;
  for (let t = 0; t < 20 * 60 * 8 && !g.result; t++) {
    g.tick();
    if (g.time % THINK_EVERY.hard !== 0) continue;
    b.think();
    const goals = [...g.units.values()].filter(u => u.owner === 0 && u.type === 'axeman' && u.order.type === 'move' && !b.march)
      .map(u => `${Math.round(u.order.x / 8)},${Math.round(u.order.y / 8)}`);
    spread = Math.max(spread, new Set(goals).size);
  }
  assert.ok(spread >= 3, `the soldiers searched ${spread} different places at once`);
  assert.ok(hidden.dead, 'the hidden villager was found');
  assert.deepEqual(g.result && { winner: g.result.winner, reason: g.result.reason }, { winner: 0, reason: 'conquest' });
});

test('over the sea, once the enemy island is searched out, the wave sails on to the island where the enemy is left', () => {
  // Islands seed 1: player 1 is down to a Storage Pit and three villagers on the central island, which player 0 saw
  // once; player 0 has searched player 1's island (seen it all just now) and is in the middle of a wave.
  const g = createGame({ seed: 1, mapType: 'islands', rules: roundById('conquest'), capTicks: Infinity });
  const mass = landMasses(g.map), n = g.map.size, [s, e] = g.map.starts;
  const land = p => mass[Math.floor(p.y) * n + Math.floor(p.x)];
  for (const x of [...g.units.values(), ...g.buildings.values()]) if (x.owner === 1) g.remove(x);
  g.players[1].explored.fill(1);
  const centre = { x: n / 2, y: n / 2 }, pitAt = spotFor(g, 1, 'storage_pit', Math.round(centre.x), Math.round(centre.y));
  assert.ok(land(pitAt) !== land(s) && land(pitAt) !== land(e), 'the central island');
  const pit = g.addBuilding('storage_pit', 1, pitAt.x, pitAt.y, true);
  for (let k = 0; k < 3; k++) g.spawnUnit('villager', 1, pitAt.x + 3 + k, pitAt.y);
  const p = g.players[0];
  p.age = 'iron';
  p.res = { food: 3000, wood: 3000, gold: 3000, stone: 3000 };
  p.explored.fill(1); // a map it knows (explored is not in sight: what it remembers it still had to see)
  const dock = dockSpot(g, 0, s), d = g.addBuilding('dock', 0, dock.x, dock.y, true);
  for (let k = 0; k < 2; k++) { const at = g.findSpawn(d, true); g.spawnUnit('transport_ship', 0, at.x, at.y); }
  for (let k = 0; k < 10; k++) g.spawnUnit('swordsman', 0, s.x + 4 + (k % 4), s.y + 4 + Math.floor(k / 4));
  const b = createBot(g, 0, 'hard', { settings: { attackAt: 0, wave: 6 } });
  const searched = () => { for (let i = 0; i < n * n; i++) if (mass[i] === land(e)) b.seenAt[i] = g.time; }; // all seen, empty
  const scout = g.spawnUnit('scout', 0, pitAt.x + 1.5, pitAt.y + 4);
  for (let k = 0; k < 4; k++) g.tick();
  searched();
  b.think();
  assert.ok(b.seenBuildings.has(pit.id), 'the Storage Pit was seen');
  g.remove(scout);
  const step = () => {
    g.tick();
    searched();
    if (g.time % THINK_EVERY.hard === 0) b.think();
  };
  let dest = null;
  for (let t = 0; t < 20 * 120 && !dest; t++) {
    step();
    dest = [...b.ferry.values()].find(job => job.wave)?.dest ?? null;
  }
  assert.ok(dest, 'a wave ferry set out');
  assert.equal(land(dest), land(pitAt), 'to the central island, where the enemy is left');
  for (let t = 0; t < 20 * 60 * 6 && !g.result; t++) step();
  assert.deepEqual(g.result && { winner: g.result.winner, reason: g.result.reason }, { winner: 0, reason: 'conquest' });
});

test('a crew sails with an escort that fights off an enemy soldier, and the crew keeps working', () => {
  const { g, home, on } = dryIsland(4);
  const b = createBot(g, 0, 'hard');
  const mine = type => [...g.units.values()].filter(u => u.owner === 0 && u.type === type && !u.aboard);
  const step = () => { g.tick(); if (g.time % THINK_EVERY.hard === 0) b.think(); };
  for (let t = 0; t < 20 * 240 && !mine('villager').some(u => !on(u, home) && u.order.type === 'gather'); t++) step();
  const guards = mine('swordsman').filter(u => !on(u, home));
  assert.ok(guards.length >= 1 && guards.every(u => b.escorts.has(u.id)), `an escort landed with the crew: ${guards.length}`);
  const crew = mine('villager').filter(u => !on(u, home)), centre = { x: crew[0].x, y: crew[0].y };
  const raider = g.spawnUnit('clubman', 1, centre.x + 4, centre.y + 4);
  for (let t = 0; t < 20 * 40 && !raider.dead; t++) step();
  assert.ok(raider.dead, 'the escort killed the raider');
  assert.ok(mine('villager').filter(u => !on(u, home)).length >= crew.length - 1, 'the crew stayed');
  assert.ok(mine('swordsman').filter(u => !on(u, home)).length >= 1, 'and so did its escort');
});

test('a crew never sails alone: with one soldier free it waits until at least two can go with it', () => {
  const { g } = dryIsland(1);
  const b = createBot(g, 0, 'hard');
  let waited = false, sailed = null;
  for (let t = 0; t < 20 * 300 && !sailed; t++) {
    g.tick();
    if (g.time % THINK_EVERY.hard === 0) b.think();
    waited ||= b.escortShort === true;
    const job = [...b.ferry.values()].find(j => j.expedition);
    if (job) sailed = job.ids.map(id => g.entities.get(id)).filter(Boolean);
  }
  assert.ok(waited, 'with one soldier free the crew waited for its escort');
  assert.ok(sailed, 'then it set out (the bot trains soldiers meanwhile)');
  const guards = sailed.filter(u => u.type !== 'villager');
  assert.ok(guards.length >= 2 && guards.every(u => b.escorts.has(u.id)), `with ${guards.length} soldiers as its escort`);
});
