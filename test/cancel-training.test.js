// Taking units out of a building's training queue: the `cancel` command refunds them in full and frees their population
// places, and the bot cancels the queue of a building that is about to fall rather than lose what it paid for.
import test from 'node:test'; import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { createBot, THINK_EVERY, FALLING_HP } from '../src/ai/bot.js';
import { createOpponent } from '../src/ai/learned/opponent.js';
import { roundById } from '../src/rounds/index.js';
import { UNITS } from '../src/data/units.js';
import { centerOf } from '../src/sim/util.js';

const tc = (g, p) => [...g.buildings.values()].find(b => b.owner === p && b.type === 'town_center');
const RICH = { food: 5000, wood: 5000, gold: 5000, stone: 5000 };
const train = (g, b, unit, pid = 0) => g.command(pid, { type: 'train', buildingId: b.id, unit });

// A Stone Age game with player 0 rich and a Barracks finished by its Town Center.
function base() {
  const g = createGame({ seed: 1 }), p = g.players[0], t = tc(g, 0);
  p.res = { ...RICH };
  const barracks = g.addBuilding('barracks', 0, t.x + 5, t.y, true);
  g.recount();
  return { g, p, t, barracks };
}

test('cancel takes out the last queued unit by default, refunds its full cost and frees its population place', () => {
  const { g, p, t } = base();
  for (let i = 0; i < 3; i++) assert.equal(train(g, t, 'villager').ok, true);
  const res = { ...p.res }, pop = p.pop;
  assert.deepEqual(g.command(0, { type: 'cancel', buildingId: t.id }), { ok: true });
  assert.equal(t.queue.length, 2);
  assert.equal(p.res.food, res.food + UNITS.villager.cost.food, 'the villager is paid back');
  assert.equal(p.pop, pop - 1, 'its population place is free again');
  const counted = p.pop;
  g.recount();
  assert.equal(p.pop, counted, 'the population count agrees with a full recount');
});

test('cancel by index: the unit in training comes out and the next one starts from the beginning', () => {
  const { g, p, barracks } = base();
  assert.equal(train(g, barracks, 'clubman').ok, true);
  assert.equal(train(g, barracks, 'slinger').ok, true);
  for (let i = 0; i < 40; i++) g.tick(); // two seconds into the Clubman
  const res = { ...p.res };
  assert.equal(g.command(0, { type: 'cancel', buildingId: barracks.id, index: 0, unit: 'clubman' }).ok, true);
  assert.deepEqual(barracks.queue.map(entry => entry.unit), ['slinger']);
  for (const kind of Object.keys(UNITS.clubman.cost)) {
    assert.equal(p.res[kind], res[kind] + UNITS.clubman.cost[kind], `${kind} of the Clubman back, progress or not`);
  }
  assert.equal(barracks.queue[0].remaining, UNITS.slinger.trainTime * 20, 'the Slinger has not been worked on yet');
});

test('cancel is refused, changing nothing, for a wrong unit, an empty or out-of-range place, or a building not yours', () => {
  const { g, p, t, barracks } = base();
  assert.equal(train(g, t, 'villager').ok, true);
  const before = JSON.stringify({ res: p.res, pop: p.pop, queue: t.queue });
  const refused = command => assert.equal(g.command(0, { type: 'cancel', ...command }).ok, false, JSON.stringify(command));
  refused({ buildingId: t.id, index: 0, unit: 'clubman' }); // the queue moved on since the player looked
  refused({ buildingId: t.id, index: 1 });
  refused({ buildingId: t.id, index: -1 });
  refused({ buildingId: t.id, index: 0.5 });
  refused({ buildingId: barracks.id }); // nothing queued there
  refused({ buildingId: tc(g, 1).id }); // the enemy's Town Center
  refused({ buildingId: 999999 });
  g.players[1].res = { ...RICH };
  assert.equal(train(g, tc(g, 1), 'villager', 1).ok, true);
  assert.equal(g.command(0, { type: 'cancel', buildingId: tc(g, 1).id }).ok, false, 'not the enemy\'s queue');
  assert.equal(tc(g, 1).queue.length, 1);
  assert.equal(JSON.stringify({ res: p.res, pop: p.pop, queue: t.queue }), before);
});

test('a training queue can be emptied and refilled up to five again', () => {
  const { g, p, barracks } = base();
  while (train(g, barracks, 'clubman').ok);
  assert.equal(barracks.queue.length, 5);
  const res = { ...p.res };
  while (g.command(0, { type: 'cancel', buildingId: barracks.id }).ok);
  assert.equal(barracks.queue.length, 0);
  for (const kind of Object.keys(res)) assert.equal(p.res[kind], res[kind] + 5 * (UNITS.clubman.cost[kind] || 0), kind);
  assert.equal(train(g, barracks, 'clubman').ok, true);
});

// A bot (player 0) a minute into a match, against an idle player 1, its Town Center training villagers.
function botGame(makeBot) {
  const g = createGame({ seed: 4, rules: { ...roundById('conquest'), check: () => null }, capTicks: Infinity });
  const bot = makeBot(g), p = g.players[0], t = tc(g, 0);
  for (let i = 0; i < 1200; i++) { g.tick(); if (g.time % THINK_EVERY.hard === 0) bot.think(); }
  p.res = { ...RICH };
  bot.think();
  return { g, bot, p, t };
}

for (const [name, makeBot] of [['scripted', g => createBot(g, 0, 'hard')],
  ['learned', g => createOpponent(g, 0, 'hard', { adaptive: false })]]) {
  test(`the ${name} bot cancels the queue of a building about to fall and trains nothing there until it is safe`, () => {
    const { g, bot, p, t } = botGame(makeBot);
    if (!t.queue.length) bot.think();
    assert.ok(t.queue.length > 0, 'the Town Center is training villagers');
    t.hp = t.maxHp * (FALLING_HP - 0.05);
    bot.think();
    assert.ok(t.queue.length > 0, 'badly damaged with no enemy about: the queue stays');

    const centre = centerOf(t), raiders = [0, 1, 2].map(k => g.spawnUnit('axeman', 1, centre.x + 3 + k * 0.4, centre.y + 3));
    const queued = t.queue.length, food = p.res.food, pop = p.pop;
    bot.think();
    assert.equal(t.queue.length, 0, 'the queue is cancelled');
    assert.equal(p.res.food, food + queued * UNITS.villager.cost.food, 'and the villagers paid back');
    assert.equal(p.pop, pop - queued);
    bot.think();
    assert.equal(t.queue.length, 0, 'nothing is queued again while the raiders are there');

    for (const raider of raiders) g.remove(raider);
    t.hp = t.maxHp;
    bot.think();
    assert.ok(t.queue.length > 0, 'safe again, the Town Center trains villagers');
  });
}
