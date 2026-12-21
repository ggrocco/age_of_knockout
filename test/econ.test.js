import test from 'node:test'; import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { distPoint } from '../src/sim/util.js';
const nearest = (g, type, from) => [...g.resources.values()].filter(r => r.type === type).sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0];
const villagers = (g, p) => [...g.units.values()].filter(u => u.owner === p && u.type === 'villager');
test('start state', () => {
  const g = createGame({ seed: 1 });
  assert.equal(villagers(g, 0).length, 3); assert.equal(villagers(g, 1).length, 3);
  assert.equal([...g.buildings.values()].filter(b => b.type === 'town_center').length, 2);
});
test('villagers take separate routes and work spots on repeated gold trips', () => {
  const g = createGame({ seed: 1 }), workers = villagers(g, 0), gold = nearest(g, 'gold', workers[0]);
  const positions = () => workers.map(u => [u.x, u.y]);
  const separate = () => assert.equal(new Set(positions().map(String)).size, workers.length);
  separate();
  const initial = g.players[0].res.gold;
  g.command(0, { type: 'gather', resourceId: gold.id, ids: workers.map(u => u.id) });
  g.tick();
  const paths = workers.map(u => u.path);
  assert.equal(new Set(paths.map(path => JSON.stringify(path.at(-1)))).size, workers.length);
  for (const path of paths) {
    for (const other of paths) {
      if (path !== other) assert.ok(!path.some(t => t.x === other.at(-1).x && t.y === other.at(-1).y));
    }
  }
  const mining = () => workers.every(u => u.order.phase === 'work' && u.order.res === gold.id);
  for (let trip = 0; trip < 2; trip++) {
    for (let i = 0; i < 400 && !mining(); i++) g.tick();
    assert.ok(mining());
    separate();
    for (const u of workers) assert.ok(distPoint(u.x, u.y, gold) <= 1);
    const standing = positions();
    for (let i = 0; i < 80; i++) g.tick();
    assert.deepEqual(positions(), standing);
    for (let i = 0; i < 400 && mining(); i++) g.tick();
    assert.ok(!mining());
  }
  assert.ok(g.players[0].res.gold >= initial + 30);
});

test('a shared access tile still lets every villager gather when there is no room to spread out', () => {
  const g = createGame({ seed: 1 }), workers = villagers(g, 0), gold = nearest(g, 'gold', workers[0]);
  const x = Math.floor(gold.x), y = Math.floor(gold.y);
  for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) {
    if (i !== x || j === y + 1) g.map.tiles[j * g.map.size + i] = 1;
  }
  g.command(0, { type: 'gather', resourceId: gold.id, ids: workers.map(u => u.id) });
  for (let i = 0; i < 250; i++) g.tick();
  for (const u of workers) {
    assert.equal(u.order.phase, 'work');
    assert.ok(u.carry.amount > 0);
    assert.deepEqual([u.x, u.y], [gold.x, gold.y - 1]);
  }
});
test('villager gathers wood and returns it', () => {
  const g = createGame({ seed: 1 }); const v = villagers(g, 0)[0], start = g.players[0].res.wood;
  const tree = nearest(g, 'tree', v);
  assert.equal(g.command(0, { type: 'gather', ids: [v.id], resourceId: tree.id }).ok, true);
  for (let i = 0; i < 1500; i++) g.tick();
  assert.ok(g.players[0].res.wood > start + 20, 'wood ' + g.players[0].res.wood);
});
test('unreachable move ends idle without exception', () => {
  const g = createGame({ seed: 1 }); const v = villagers(g, 0)[0];
  const water = g.map.tiles.findIndex(t => t === 1);
  g.command(0, { type: 'move', ids: [v.id], x: (water % g.map.size) + 0.5, y: Math.floor(water / g.map.size) + 0.5 });
  for (let i = 0; i < 2500; i++) g.tick();
  assert.equal(v.order.type, 'idle');
});
test('deterministic', () => {
  const run = () => { const g = createGame({ seed: 9 }); const v = villagers(g, 0)[0];
    g.command(0, { type: 'gather', ids: [v.id], resourceId: nearest(g, 'tree', v).id });
    for (let i = 0; i < 500; i++) g.tick(); return JSON.stringify(g.snapshot()); };
  assert.equal(run(), run());
});
test('workRate 0.5 halves a player\'s gathering and training speed', () => {
  const g = createGame({ seed: 1, workRate: [1, 0.5] }), tcs = [0, 1].map(p => [...g.buildings.values()].find(b => b.owner === p && b.type === 'town_center'));
  for (const p of [0, 1]) { const v = villagers(g, p)[0]; g.command(p, { type: 'gather', ids: [v.id], resourceId: nearest(g, 'tree', v).id }); g.command(p, { type: 'train', buildingId: tcs[p].id, unit: 'villager' }); }
  const ticks = tcs[0].queue[0].remaining; for (let i = 0; i < ticks; i++) g.tick();
  assert.equal(tcs[0].queue.length, 0); assert.equal(tcs[1].queue.length, 1);
  assert.ok(Math.abs(tcs[1].queue[0].remaining - ticks / 2) <= 1, 'p1 remaining ' + tcs[1].queue[0].remaining);
  assert.ok(g.players[1].gathered > 0 && Math.abs(g.players[1].gathered / g.players[0].gathered - 0.5) < 0.15, `gathered ${g.players[0].gathered} vs ${g.players[1].gathered}`);
});
