import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { distPoint } from '../src/sim/util.js';
import { roundById } from '../src/rounds/index.js';
import { unitSpacing } from '../src/render/unit-spacing.js';

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function checkGaps(spots, minimum) {
  for (const a of spots.values()) for (const b of spots.values()) {
    if (a !== b) assert.ok(distance(a, b) >= minimum, 'neighbours have room to stand');
  }
}

test('starting villagers and king stand apart without moving in the simulation or drifting at rest', () => {
  const game = createGame({ seed: 1, rules: roundById('regicide') });
  const units = [...game.units.values()].filter(u => u.owner === 0);
  const before = game.snapshot();
  const spots = unitSpacing(game, units);
  assert.equal(spots.size, 4);
  checkGaps(spots, 0.95);
  assert.deepEqual(unitSpacing(game, units, spots), spots);
  assert.deepEqual(unitSpacing(game, units.reverse()), spots);
  assert.deepEqual(game.snapshot(), before);
});

test('villagers stay separated along a shared path and while working the same berry bush', () => {
  const game = createGame({ seed: 1 });
  const units = [...game.units.values()].filter(u => u.owner === 0);
  const berry = [...game.resources.values()].filter(r => r.type === 'berry')
    .sort((a, b) => distance(a, units[0]) - distance(b, units[0]))[0];
  assert.ok(game.command(0, { type: 'gather', ids: units.map(u => u.id), resourceId: berry.id }).ok);
  let spots = unitSpacing(game, units);
  // The return path after dropping food approaches from beside another bush.
  let dropped = false, returned = false;
  for (let t = 0; t < 450; t++) {
    game.tick();
    spots = unitSpacing(game, units, spots);
    checkGaps(spots, 0.9);
    for (const unit of units) {
      const spot = spots.get(unit.id);
      if (unit.order.phase === 'work') {
        assert.ok(distance(spot, berry) < 0.9, 'basket can reach the bush');
        assert.equal(game.occAt(Math.floor(spot.x), Math.floor(spot.y)), 0);
        if (dropped) returned = true;
      } else {
        if (unit.order.phase === 'drop') dropped = true;
        assert.ok(!spot.work);
      }
    }
  }
  assert.ok(returned);
});

test('nearby units of either team spread apart and return to their positions once alone', () => {
  const game = createGame();
  const a = [...game.units.values()][0], b = game.spawnUnit('scout', 1, a.x + 0.1, a.y);
  let spots = unitSpacing(game, [a, b]);
  checkGaps(spots, 1.1);
  for (let t = 0; t < 40; t++) spots = unitSpacing(game, [a], spots);
  assert.equal(spots.size, 1);
  assert.equal(distance(a, spots.get(a.id)), 0);
});

test('a crowd stays close to its actual tile, out of buildings and on its own side of a shoreline', () => {
  const size = 10, tiles = new Uint8Array(size * size);
  for (let i = 0; i < tiles.length; i++) if (i % size >= 5) tiles[i] = 1;
  const game = { map: { size, tiles }, occAt: (x, y) => y === 4 };
  for (const naval of [true, false]) {
    const units = Array.from({ length: 12 }, (_, id) => ({ id, naval, x: naval ? 5.5 : 4.5, y: 5.5 }));
    const spots = unitSpacing(game, units);
    for (const spot of spots.values()) {
      assert.ok(distance(spot.unit, spot) < 1.81);
      assert.ok(spot.y >= 5);
      assert.equal(spot.x >= 5, naval);
    }
  }
});

test('arrivals and passers-by leave villagers at the edge of their work site', () => {
  const game = createGame();
  const farm = game.addBuilding('farm', 0, 17, 27, true);
  const workers = Array.from({ length: 3 }, () => game.spawnUnit('villager', 0, 16.2, 28));
  for (const u of workers) u.order = { type: 'gather', res: farm.id, phase: 'work', kind: 'food' };
  const first = workers[2];
  const before = unitSpacing(game, [first]), place = before.get(first.id);
  const walker = game.spawnUnit('clubman', 0, place.x, place.y);
  const after = unitSpacing(game, [...workers, walker], before);
  assert.equal(distance(place, after.get(first.id)), 0);
  for (const worker of workers) assert.ok(distPoint(after.get(worker.id).x, after.get(worker.id).y, farm) < 0.5);
  checkGaps(after, 0.9);
});

test('a builder only takes a work position once within reach and releases it when the job ends', () => {
  const game = createGame();
  const house = game.addBuilding('house', 0, 17, 27, false);
  const worker = game.spawnUnit('villager', 0, 14.5, 28);
  worker.order = { type: 'build', target: house.id };
  const spot = () => unitSpacing(game, [worker]).get(worker.id);
  assert.equal(distance(spot(), worker), 0);
  worker.x = 16.1;
  assert.equal(spot().work, house.id);
  worker.order = { type: 'idle' };
  assert.equal(distance(spot(), worker), 0);
});
