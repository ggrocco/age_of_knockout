import test from 'node:test';
import assert from 'node:assert/strict';
import { orderCue } from '../src/ui/audio.js';
import { createGame } from '../src/sim/game.js';

test('gather cues distinguish materials, including farms and mines', () => {
  const gather = (type, gatherType) => orderCue({ type: 'gather' }, { type, gatherType });
  assert.equal(gather('tree'), 'wood');
  assert.equal(gather('berry'), 'food');
  assert.equal(gather('fish'), 'water');
  assert.equal(gather('farm', 'food'), 'food');
  assert.equal(gather('stone'), 'ore');
  assert.equal(gather('mine', 'gold'), 'ore');
});

test('match notifications identify the owner and only report training when it finishes', () => {
  const game = createGame(), events = [];
  game.notify = (event, owner) => events.push([event, owner]);
  const town = [...game.buildings.values()].find(b => b.owner === 1 && b.type === 'town_center');
  assert.ok(game.command(1, { type: 'train', buildingId: town.id, unit: 'villager' }).ok);
  const ticks = town.queue[0].remaining;
  for (let i = 1; i < ticks; i++) game.tick();
  assert.deepEqual(events, []);
  game.tick();
  game.damage(town, 5);
  game.players[0].ageUp = { to: 'tool', remaining: 1 };
  game.tick();
  assert.deepEqual(events, [['trained', 1], ['damage', 1], ['advance', 0]]);
});
