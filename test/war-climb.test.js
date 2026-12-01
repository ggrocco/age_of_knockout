// A bot at war still climbs the ages, its waves over the sea end, and its waves finish a beaten side: the age-up reserve
// from CLIMB_FIRST on, the over-sea wave's end (OVERSEA_LAND, OVERSEA_STALL), Docks as targets, remembered buildings
// and the lost Town Center's reserve in src/ai/bot.js, and the pacer's hold-fire in src/ai/learned/pacer.js.
import test from 'node:test'; import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { canPlace } from '../src/sim/commands.js';
import { createBot, THINK_EVERY } from '../src/ai/bot.js';
import { roundById } from '../src/rounds/index.js';
import { UNITS } from '../src/data/units.js';
import { AGE_COST } from '../src/data/ages.js';
import { landMasses } from '../src/sim/util.js';
import { createOpponent } from '../src/ai/learned/opponent.js';
import { PACE_EVERY } from '../src/ai/learned/pacer.js';

const noEnd = { ...roundById('conquest'), check: () => null };
const plenty = () => ({ food: 9999, wood: 9999, gold: 9999, stone: 9999 });
// The free spot for `type` nearest (x, y), in square rings.
function spotFor(g, pid, type, x, y) {
  for (let ring = 2; ring < 30; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) === ring && canPlace(g, pid, type, x + dx, y + dy)) return { x: x + dx, y: y + dy };
  }
  throw new Error(`no spot for ${type}`);
}
const soldiersOf = (g, pid) => [...g.units.values()].filter(u => u.owner === pid && u.cls !== 'civ' && u.type !== 'king' && !u.naval);
// Records the train commands that went through.
function trainLog(g) {
  const trained = [], issue = g.command;
  g.command = (pid, command) => {
    const result = issue(pid, command);
    if (result.ok && command.type === 'train') trained.push(command.unit);
    return result;
  };
  return trained;
}

test('at war from the Bronze Age on, a bot keeps the next age-up\'s gold once it has half its army', () => {
  // Iron Age, 50 gold short of the Medieval age-up: soldiers that cost gold would only push it further away.
  for (const [soldiers, spendsGold] of [[16, false], [4, true]]) {
    const g = createGame({ seed: 1, rules: noEnd, capTicks: Infinity }), b = createBot(g, 0, 'medium'), p = g.players[0];
    const s = g.map.starts[0];
    p.age = 'iron';
    p.res = { food: 5000, wood: 5000, gold: AGE_COST.medieval.cost.gold - 50, stone: 5000 };
    for (const type of ['barracks', 'stable', 'house', 'house', 'house', 'house', 'house', 'house', 'house', 'house']) {
      const at = spotFor(g, 0, type, s.x, s.y);
      g.addBuilding(type, 0, at.x, at.y, true);
    }
    // 12 villagers: the army trains once there are 60% of the villager goal.
    for (let k = 0; k < 12; k++) g.spawnUnit('villager', 0, s.x - 3 + (k % 4), s.y + 4 + Math.floor(k / 4));
    for (let k = 0; k < soldiers; k++) g.spawnUnit('swordsman', 0, s.x + 6 + (k % 4), s.y + 6 + Math.floor(k / 4));
    g.recount();
    const trained = trainLog(g);
    g.tick();
    b.think();
    const gold = trained.filter(unit => UNITS[unit].cost.gold > 0);
    if (spendsGold) assert.ok(gold.length > 0, `${soldiers} soldiers: below half its army (28) it trains (${trained})`);
    else assert.deepEqual(gold, [], `${soldiers} soldiers: no soldier out of the age-up's gold (${trained})`);
  }
});

// A hard bot (player 0) in the Iron Age on an island map with a Dock and two Transport Ships, attacking as soon as it
// has 6 soldiers; sinkFerries: from the time the wave sets out, every Transport Ship it has is sunk at once.
function islandWave(seed, sinkFerries, transports = 2) {
  const g = createGame({ seed, mapType: 'islands', rules: noEnd, capTicks: Infinity });
  const b = createBot(g, 0, 'hard', { settings: { attackAt: 0, wave: 6 } }), s = g.map.starts[0];
  for (const p of g.players) { p.age = 'iron'; p.res = plenty(); p.explored.fill(1); }
  const n = g.map.size;
  let spot = null, best = Infinity;
  for (let y = 1; y < n - 4; y++) for (let x = 1; x < n - 4; x++) {
    const d = Math.hypot(x - s.x, y - s.y);
    if (d < best && canPlace(g, 0, 'dock', x, y)) { best = d; spot = { x, y }; }
  }
  const dock = g.addBuilding('dock', 0, spot.x, spot.y, true);
  for (let k = 0; k < transports; k++) { const at = g.findSpawn(dock, true); g.spawnUnit('transport_ship', 0, at.x, at.y); }
  for (let k = 0; k < 10; k++) g.spawnUnit('swordsman', 0, s.x + 4 + (k % 4), s.y + 4 + Math.floor(k / 4));
  let sinking = false;
  const step = () => {
    g.tick();
    sinking ||= sinkFerries && b.waveActive;
    if (sinking) for (const u of [...g.units.values()]) if (u.owner === 0 && u.type === 'transport_ship') g.remove(u);
    if (g.time % THINK_EVERY.hard === 0) b.think();
  };
  while (!b.waveActive && g.time < 2400) step();
  assert.ok(b.waveActive, 'the wave set out');
  return { g, b, step };
}

test('over the sea, a wave whose ferries never get through ends, and the next wave takes another plan', () => {
  const { g, b, step } = islandWave(4, true), plan = b.strategy, at = b.waveAt;
  assert.ok(b.party && b.party.size >= 6, 'the wave is the soldiers that set out');
  while (b.waveActive && g.time - at < 7200) step();
  assert.equal(b.waveActive, false, 'the wave is over');
  assert.ok(g.time - at > 4000, `not before it had time to cross (${g.time - at} ticks)`);
  assert.ok(b.restUntil > g.time, 'the army rests before the next wave');
  assert.notEqual(b.strategy, plan, 'the next wave has another plan');
  while (g.time < b.restUntil + 2400) step();
  assert.equal(b.waveActive, false, 'and with no Transport Ship left, no new wave sets out');
});

test('over the sea, only the soldiers that set out are ferried; soldiers trained meanwhile stay home', () => {
  const { g, b, step } = islandWave(2, false), party = new Set(b.party), at = b.waveAt;
  let sailed = 0;
  while (b.waveActive && g.time - at < 6000) {
    step();
    for (const u of g.units.values()) {
      if (u.owner !== 0 || !u.aboard) continue;
      assert.ok(party.has(u.id), `soldier ${u.id} (${u.type}) trained after the wave set out went aboard`);
      sailed++;
    }
  }
  assert.ok(sailed > 0, 'the wave sailed');
});

test('a beaten side\'s last Dock is hunted down from memory and the match ends', () => {
  // Player 1 is down to a Dock; player 0 saw it once, then lost sight of it. Land soldiers used to ignore a Dock (it
  // stands on water, on no land mass) and forget what they had seen, so a lone Dock kept the match going for half an hour.
  const g = createGame({ seed: 2, rules: roundById('conquest'), capTicks: Infinity });
  for (const e of [...g.units.values(), ...g.buildings.values()]) if (e.owner === 1) g.remove(e);
  g.players[1].explored.fill(1);
  const n = g.map.size, e1 = g.map.starts[1];
  let spot = null, best = Infinity;
  for (let y = 1; y < n - 4; y++) for (let x = 1; x < n - 4; x++) {
    const d = Math.hypot(x - e1.x, y - e1.y);
    if (d < best && canPlace(g, 1, 'dock', x, y)) { best = d; spot = { x, y }; }
  }
  const dock = g.addBuilding('dock', 1, spot.x, spot.y, true), centre = { x: spot.x + 1.5, y: spot.y + 1.5 };
  const mass = landMasses(g.map), b = createBot(g, 0, 'hard', { settings: { attackAt: 0, wave: 6 } }), s = g.map.starts[0];
  const shore = [...Array(16).keys()].map(k => ({ x: spot.x - 1 + (k % 4) * 5 / 3, y: spot.y - 1 + Math.floor(k / 4) * 5 / 3 }))
    .find(t => mass[Math.floor(t.y) * n + Math.floor(t.x)] >= 0 && !g.occAt(Math.floor(t.x), Math.floor(t.y)));
  const scout = g.spawnUnit('scout', 0, shore.x, shore.y);
  for (let k = 0; k < 4; k++) g.tick(); // sight is worked out every 4 ticks
  b.think();
  assert.ok(b.seenBuildings.has(dock.id), 'the Dock is remembered');
  g.remove(scout);
  for (let k = 0; k < 8; k++) g.spawnUnit('swordsman', 0, s.x + 4 + (k % 4), s.y + 4 + Math.floor(k / 4));
  let sentThere = false;
  for (let t = 0; t < 9000 && !g.result; t++) {
    g.tick();
    if (g.time % THINK_EVERY.hard === 0) b.think();
    sentThere ||= soldiersOf(g, 0).some(u => u.order.type === 'move' && Math.hypot(u.order.x - centre.x, u.order.y - centre.y) < 6);
  }
  assert.ok(sentThere, 'the wave went to where the Dock was seen');
  assert.deepEqual(g.result && { winner: g.result.winner, reason: g.result.reason }, { winner: 0, reason: 'conquest' });
});

test('a bot that lost its Town Center with everyone on gold moves gatherers to wood and builds a new one', () => {
  // Bronze Age, rich in gold and stone, no wood: its villagers used to stay on gold for the rest of the match.
  const g = createGame({ seed: 1, rules: noEnd, capTicks: Infinity }), b = createBot(g, 0, 'hard'), p = g.players[0];
  const s = g.map.starts[0];
  p.age = 'bronze';
  const pit = spotFor(g, 0, 'storage_pit', s.x, s.y);
  g.addBuilding('storage_pit', 0, pit.x, pit.y, true);
  for (let k = 0; k < 6; k++) g.spawnUnit('villager', 0, s.x - 3 + (k % 3), s.y + 4 + Math.floor(k / 3));
  g.remove([...g.buildings.values()].find(x => x.owner === 0 && x.type === 'town_center'));
  p.res = { food: 1500, wood: 0, gold: 2000, stone: 400 };
  const villagers = () => [...g.units.values()].filter(u => u.owner === 0 && u.type === 'villager');
  const golds = [...g.resources.values()].filter(r => r.type === 'gold' && r.amount > 0)
    .sort((a, c) => Math.hypot(a.x - s.x, a.y - s.y) - Math.hypot(c.x - s.x, c.y - s.y));
  for (const v of villagers()) g.command(0, { type: 'gather', ids: [v.id], resourceId: golds[0].id });
  g.recount();
  let wood = 0;
  for (let t = 0; t < 600 && !wood; t++) {
    g.tick();
    if (g.time % THINK_EVERY.hard === 0) b.think();
    wood = villagers().filter(u => u.order.type === 'gather' && u.order.kind === 'wood').length;
  }
  assert.ok(wood > 0, 'a gatherer went to wood for the new Town Center');
  for (let t = 0; t < 12000 && ![...g.buildings.values()].some(x => x.owner === 0 && x.type === 'town_center'); t++) {
    g.tick();
    if (g.time % THINK_EVERY.hard === 0) b.think();
  }
  assert.ok([...g.buildings.values()].some(x => x.owner === 0 && x.type === 'town_center'), 'a new Town Center goes up');
});

test('a paced opponent well ahead holds its fire while the human has a Town Center, not once it is gone', () => {
  const g = createGame({ seed: 1, rules: noEnd, capTicks: Infinity }), opp = createOpponent(g, 1, 'medium', { rival: 0 });
  g.players[1].res = { food: 20000, wood: 20000, gold: 20000, stone: 20000 }; // far above its band
  const run = ticks => { for (let t = 0; t < ticks; t++) { g.tick(); if (g.time % THINK_EVERY.medium === 3) opp.think(); } };
  run(PACE_EVERY + 20);
  assert.equal(opp.holdFire, true, 'it lets the human back into the match');
  g.remove([...g.buildings.values()].find(x => x.owner === 0 && x.type === 'town_center'));
  run(PACE_EVERY + 20);
  assert.equal(opp.holdFire, false, 'a side with no Town Center is finished off');
});

test('over the sea, a wave lands at a beachhead out of the Towers\' reach and gathers there before it attacks', () => {
  // One transport for ten soldiers: two trips. The first boatload waits ashore for the second, then all attack.
  const { g, b, step } = islandWave(2, false, 1), e = g.map.starts[1], mass = landMasses(g.map), n = g.map.size;
  const land = p => mass[Math.floor(p.y) * n + Math.floor(p.x)];
  assert.ok(b.beach, 'a beachhead was found');
  const d = Math.hypot(b.beach.x + 0.5 - e.x, b.beach.y + 0.5 - e.y);
  assert.ok(d >= 14 && d <= 24, `${d.toFixed(1)} tiles from the enemy base`);
  assert.equal(land(b.beach), land(e), 'on the enemy island');
  const party = () => [...g.units.values()].filter(u => b.party?.has(u.id));
  const commanded = u => u.order.type === 'attack' && !u.order.auto;
  let waited = false, stormed = null;
  for (let t = 0; t < 20 * 300 && !stormed; t++) {
    step();
    const ashore = party().filter(u => !u.aboard && land(u) === land(e)), rest = party().length - ashore.length;
    if (b.staging && ashore.length && rest) {
      waited = true;
      assert.ok(!ashore.some(commanded), 'no attack while the rest are still to come');
    }
    if (!b.staging && b.stormAt !== null && party().some(commanded)) stormed = { ashore: ashore.length, rest };
  }
  assert.ok(waited, 'the first boatload waited ashore for the rest');
  assert.ok(stormed, 'then the wave attacked');
  assert.ok(stormed.ashore >= 8, `together: ${stormed.ashore} ashore, ${stormed.rest} still to come`);
});
