import test from 'node:test';
import assert from 'node:assert/strict';
import { createBot, THINK_EVERY } from '../src/ai/bot.js';
import { createOpponent } from '../src/ai/learned/opponent.js';
import { BUILDINGS } from '../src/data/buildings.js';
import { ANIMAL_FOOD, MARKET_FOOD } from '../src/data/food.js';
import { canPlace } from '../src/sim/commands.js';
import { createGame } from '../src/sim/game.js';
import { generateMap } from '../src/sim/map.js';
import { secs } from '../src/sim/util.js';

function place(game, type, owner, constructed = true) {
  const start = game.map.starts[owner];
  for (let y = start.y - 10; y <= start.y + 10; y++) {
    for (let x = start.x - 10; x <= start.x + 10; x++) {
      if (canPlace(game, owner, type, x, y)) return game.addBuilding(type, owner, x, y, constructed);
    }
  }
  throw new Error(`No room for ${type}`);
}

test('both map types give each start matching sheep and deer in two- and four-player modes', () => {
  for (const type of ['rivers', 'islands']) for (const players of [2, 4]) {
    const map = generateMap(1, 112, type, players);
    for (const start of map.starts) for (const [animal, spec] of Object.entries(ANIMAL_FOOD)) {
      const nearStart = map.resources.filter(r => r.type === animal
        && Math.hypot(r.x - 0.5 - start.x, r.y - 0.5 - start.y) <= spec.maxDistance + 1);
      assert.equal(nearStart.length, spec.count);
      assert.ok(nearStart.every(r => r.amount === spec.amount));
    }
  }
});

test('animals gather faster than berries and decay only after harvesting starts', () => {
  const game = createGame(), unit = [...game.units.values()].find(u => u.owner === 0);
  const speeds = {};
  for (const type of ['berry', 'sheep', 'deer']) {
    const source = [...game.resources.values()].find(r => r.type === type);
    const oldAmount = source.amount;
    assert.ok(game.command(0, { type: 'gather', resourceId: source.id, ids: [unit.id] }).ok);
    unit.order.phase = 'work';
    game.tick();
    speeds[type] = oldAmount - source.amount;
  }
  assert.ok(speeds.deer > speeds.sheep && speeds.sheep > speeds.berry);
  assert.ok(game.command(0, { type: 'move', x: unit.x, y: unit.y, ids: [unit.id] }).ok);
  const [sheep, deer] = game.carcasses.keys(), sheepLeft = sheep.amount, deerLeft = deer.amount;
  const untouched = [...game.resources.values()].find(r => r.type === 'deer' && !r.carcass);
  while (game.time < secs(20)) game.tick();
  assert.equal(sheep.amount, sheepLeft);
  assert.equal(deer.amount, deerLeft);
  for (let i = 0; i < 3; i++) game.tick();
  assert.equal(sheep.amount, sheepLeft - ANIMAL_FOOD.sheep.decay);
  assert.equal(deer.amount, deerLeft - ANIMAL_FOOD.deer.decay);
  assert.equal(untouched.amount, ANIMAL_FOOD.deer.amount);
});

test('Market purchases require a finished owned Market and enough gold', () => {
  const game = createGame(), market = place(game, 'market', 0), enemy = place(game, 'market', 1);
  const unfinished = place(game, 'market', 0, false), player = game.players[0], food = player.res.food;
  const buy = site => game.command(0, { type: 'buyFood', buildingId: site.id }).ok;
  assert.equal(buy(market), false);
  player.res.gold = MARKET_FOOD.cost.gold;
  assert.equal(buy(enemy), false);
  assert.equal(buy(unfinished), false);
  assert.equal(buy(market), true);
  assert.equal(player.res.gold, 0);
  assert.equal(player.res.food, food + MARKET_FOOD.amount);
  assert.equal(player.gathered, 0);
  assert.equal(buy(market), false);
});

test('auto-reseed applies to all owned Farms, charges once per refill and preserves the gather order', () => {
  const game = createGame(), player = game.players[0];
  player.age = 'iron';
  const toggle = place(game, 'farm', 0), farm = place(game, 'farm', 0), enemy = place(game, 'farm', 1);
  const unit = [...game.units.values()].find(u => u.owner === 0);
  assert.equal(game.command(0, { type: 'reseedFarms', buildingId: enemy.id, enabled: true }).ok, false);
  assert.ok(game.command(0, { type: 'reseedFarms', buildingId: toggle.id, enabled: true }).ok);
  assert.ok(game.command(0, { type: 'gather', resourceId: farm.id, ids: [unit.id] }).ok);
  unit.order.phase = 'work';
  player.res.wood = BUILDINGS.farm.cost.wood;
  farm.amount = 0.01;
  game.tick();
  assert.equal(player.res.wood, 0);
  assert.equal(farm.amount, farm.maxAmount);
  assert.equal(unit.order.res, farm.id);
  farm.amount = 0.01;
  game.tick();
  assert.equal(game.buildings.has(farm.id), false);
  assert.equal(game.players[1].reseedFarms, false);
});

for (const [name, makeBot] of [['scripted', createBot], ['learned', createOpponent]]) {
  test(`${name} opponent gathers animal food, buys food and enables reseeding`, () => {
    checkOpponentFoodEconomy(makeBot);
  });
}

function checkOpponentFoodEconomy(makeBot) {
  const opening = createGame(), openingBot = makeBot(opening, 0, 'hard');
  while (!opening.carcasses.size && opening.time < secs(90)) {
    if (opening.time % THINK_EVERY.hard === 0) openingBot.think();
    opening.tick();
  }
  assert.ok(opening.carcasses.size, 'workers harvested animal food in the opening');

  const game = createGame(), bot = makeBot(game, 0, 'hard'), player = game.players[0];
  player.age = 'tool';
  place(game, 'market', 0);
  place(game, 'farm', 0);
  const cost = MARKET_FOOD.cost.gold;
  Object.assign(player.res, { food: 0, gold: 400 + cost, wood: 300, stone: 0 });
  const command = game.command, issued = [];
  game.command = (pid, cmd) => {
    const result = command(pid, cmd);
    if (result.ok) issued.push(cmd.type);
    return result;
  };
  bot.think();
  assert.ok(issued.includes('buyFood'));
  assert.ok(player.reseedFarms);
}
