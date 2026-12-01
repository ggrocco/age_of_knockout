import test from 'node:test'; import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { createBot, matchOptions, THINK_EVERY, DIFF } from '../src/ai/bot.js';
import { roundById } from '../src/rounds/index.js';
import { simulateMatch } from '../src/tournament/sim.js';
import { FEATURE_NAMES, FEATURE_COUNT } from '../src/ai/learned/features.js';
import { forward, loadModel, storeModel, encodeFloats, decodeFloats } from '../src/ai/learned/mlp.js';
import { createDataset, addRow, train, evaluate, BINARY } from '../src/ai/learned/train.js';
import { createRecorder } from '../src/ai/learned/policy.js';
import { createOpponent, shippedModel } from '../src/ai/learned/opponent.js';
import { BANDS, statusOf } from '../src/ai/learned/pacer.js';
import { goalSettings } from '../src/ai/learned/goals.js';
import { ageBuildings } from '../src/sim/commands.js';
import { ageIndex } from '../src/data/ages.js';

const learned = (game, pid, tier) => createOpponent(game, pid, tier, { adaptive: false });

test('the net runs its layers with ReLU between them, and the model format round-trips exactly in float32', () => {
  const net = { layers: [
    { inSize: 2, outSize: 2, w: Float64Array.from([1, -1, 0.5, 0.5]), b: Float64Array.from([0, -1]) },
    { inSize: 2, outSize: 1, w: Float64Array.from([2, 3]), b: Float64Array.from([0.25]) },
  ], mean: Float64Array.from([0, 0]), scale: Float64Array.from([1, 1]), thresholds: Float64Array.from([0]) };
  // hidden: relu(3 - 1) = 2, relu(1.5 + 0.5 - 1) = 1; output 2*2 + 3*1 + 0.25
  assert.deepEqual([...forward(net, [3, 1])], [7.25]);
  assert.deepEqual([...forward(net, [-3, 1])], [0.25]); // both hidden units cut to 0
  const values = [0, 1.5, -2.25, 1e-3, 123456];
  assert.deepEqual([...decodeFloats(encodeFloats(values))], values.map(v => Math.fround(v)));
  const back = loadModel(storeModel(net, { features: ['a', 'b'] }));
  assert.deepEqual([...forward(back, [3, 1])], [7.25]);
});

test('training learns a yes/no intent from the feature it depends on', () => {
  const data = createDataset(), valid = createDataset(), x = new Float64Array(FEATURE_COUNT);
  const intents = yes => ({ ...Object.fromEntries(BINARY.map(name => [name, false])), villager: yes, counter: 'default',
    shares: { food: 0.5, wood: 0.5, gold: 0, stone: 0 } });
  for (let i = 0; i < 3000; i++) {
    x.fill(0);
    x[3] = (i * 7919 % 1000) / 1000;
    x[9] = (i * 104729 % 997) / 997; // noise
    addRow(i % 5 ? data : valid, x, intents(x[3] > 0.4));
  }
  const net = train(data, { hidden: [16], epochs: 25, batch: 64, lr: 1e-2, valid });
  assert.ok(evaluate(net, valid).heads.villager.accuracy > 0.97, 'villager accuracy');
});

test('the scripted rules\' intents agree with what the scripted bot does', () => {
  // Every think: the intents for its start state, then the macro commands the scripted bot issued in it.
  const macroTypes = new Set(['barracks', 'archery_range', 'stable', 'market', 'government_center', 'tower', 'castle',
    'wonder', 'town_center']);
  for (const [roundId, seed, diffs] of [['conquest', 2, ['hard', 'medium']], ['deathmatch', 1, ['hard', 'easy']],
    ['wonder', 3, ['medium', 'medium']]]) {
    const game = createGame({ seed, rules: roundById(roundId), ...matchOptions(diffs) });
    let intents = null, checked = 0;
    const bots = diffs.map((tier, pid) => createBot(game, pid, tier, { policy: createRecorder((x, it) => { intents = it; }) }));
    const issue = game.command;
    let thinking = -1;
    game.command = (pid, command) => {
      if (pid === thinking) {
        const what = command.type === 'build' ? command.building : command.type === 'train' ? command.unit : command.type;
        const age = game.players[pid].age, gate = ageIndex(age) >= 2 && ageBuildings(age).includes(what);
        if (command.type === 'age') assert.ok(intents.age, `${roundId}: age-up without the age intent at ${game.time}`);
        if (command.type === 'build' && (macroTypes.has(what) || gate)) {
          assert.ok(intents[what] || (gate && intents.gate), `${roundId}: ${what} built without its intent at ${game.time}`);
        }
        if (command.type === 'train' && what === 'villager') assert.ok(intents.villager, `${roundId}: villager at ${game.time}`);
        checked++;
      }
      return issue(pid, command);
    };
    while (!game.result && game.time < 18000) {
      game.tick();
      for (const [pid, bot] of bots.entries()) {
        if (game.time % THINK_EVERY[diffs[pid]] !== (pid * 3) % THINK_EVERY[diffs[pid]]) continue;
        thinking = pid;
        const waved = bot.waveActive;
        bot.think();
        if (!waved && bot.waveActive) assert.ok(intents.attack, `${roundId}: a wave set out without the attack intent`);
        thinking = -1;
      }
    }
    assert.ok(checked > 100, `${roundId}: only ${checked} commands checked`);
  }
});

test('the shipped model was trained on these features and decides every intent', () => {
  const model = shippedModel();
  assert.deepEqual(model.features, FEATURE_NAMES);
  assert.equal(model.thresholds.length, BINARY.length);
  assert.ok(model.summary.heldOutAgreement > 0.95, `held-out agreement ${model.summary.heldOutAgreement}`);
});

test('learned bots play every round to a clean finish', () => {
  for (const [roundId, mapType, diffs] of [['conquest', 'rivers', ['medium', 'hard']], ['regicide', 'islands', ['easy', 'medium']],
    ['wonder', 'rivers', ['hard', 'easy']], ['relics', 'rivers', ['medium', 'medium']], ['deathmatch', 'rivers', ['hard', 'hard']]]) {
    const m = simulateMatch(roundId, 7, diffs, { mapType, makeBot: learned });
    assert.ok(m.ended && !m.errors.length && m.maxRejects <= 20,
      `${roundId}/${mapType}: ${JSON.stringify({ ended: m.ended, errors: m.errors, maxRejects: m.maxRejects, ticks: m.ticks })}`);
  }
});

test('a learned bot climbs the ages and attacks, and keeps the tier\'s peace rules', () => {
  for (const tier of ['relaxed', 'easy', 'hard']) {
    const game = createGame({ seed: 1, rules: roundById('conquest'), ...matchOptions([null, tier]) });
    const bot = learned(game, 1, tier), every = THINK_EVERY[tier], ages = {};
    let wave = null;
    while (!game.result && game.time < 30000 && !(wave && ages.bronze)) {
      game.tick();
      if (game.time % every === 3 % every) bot.think();
      ages[game.players[1].age] ??= game.time;
      if (bot.waveActive && !wave) wave = { at: game.time, age: game.players[1].age };
    }
    if (tier === 'relaxed') assert.ok(wave === null || (wave.at >= DIFF.relaxed.grace && ageIndex(wave.age) >= ageIndex('bronze')));
    else {
      assert.ok(wave, `${tier}: no wave in 25 minutes`);
      assert.ok(ageIndex(wave.age) >= ageIndex(DIFF[tier].attackAge), `${tier}: wave in ${wave.age}`);
      // Conquering the idle opponent first ends the climb early.
      assert.ok(ages.bronze || game.result?.winner === 1, `${tier}: never reached Bronze (${JSON.stringify(ages)})`);
    }
  }
});

test('a learned match replays exactly from its seed', () => {
  const a = simulateMatch('regicide', 11, ['easy', 'hard'], { makeBot: learned, limit: 9000, keepGame: true });
  const b = simulateMatch('regicide', 11, ['easy', 'hard'], { makeBot: learned, limit: 9000, keepGame: true });
  const digest = g => JSON.stringify(g.players.map(p => [p.age, p.res, p.pop, p.kills])) + g.entities.size;
  assert.equal(digest(a.game), digest(b.game));
});

test('status counts the stockpile and everything paid for; losses take it down', () => {
  const game = createGame({ seed: 1, rules: roundById('conquest') });
  const start = statusOf(game, 0);
  assert.equal(start, statusOf(game, 1));
  const tc = [...game.buildings.values()].find(b => b.owner === 0 && b.type === 'town_center');
  assert.ok(game.command(0, { type: 'train', buildingId: tc.id, unit: 'villager' }).ok);
  assert.equal(statusOf(game, 0), start, 'paying for a villager moves 50 food from the stockpile into the queue');
  const villager = [...game.units.values()].find(u => u.owner === 0 && u.type === 'villager');
  game.remove(villager);
  assert.equal(statusOf(game, 0), start - 50);
  assert.deepEqual(goalSettings('medium', 1), { villagers: DIFF.medium.villagers, army: DIFF.medium.army,
    dmArmy: DIFF.medium.dmArmy, wave: DIFF.medium.wave, dmWave: DIFF.medium.dmWave });
  assert.equal(goalSettings('easy', 1.5).villagers, Math.round(DIFF.easy.villagers * 1.5));
});

// A scripted bot stands in for the human; returns the pacer's ratios from minute 5 on.
function paced(tier, standIn, workRate, seed, ticks) {
  const game = createGame({ seed, rules: roundById('conquest'), ...matchOptions([standIn, tier]) });
  game.players[0].workRate = workRate;
  const human = createBot(game, 0, standIn), opponent = createOpponent(game, 1, tier, { rival: 0 });
  while (!game.result && game.time < ticks) {
    game.tick();
    if (game.time % THINK_EVERY[standIn] === 0) human.think();
    if (game.time % THINK_EVERY[tier] === 3 % THINK_EVERY[tier]) opponent.think();
  }
  assert.ok(game.players[1].workRate !== 1 || opponent.pacer.power === 1, 'the pacer sets the work rate');
  return opponent.pacer.history.filter(([t]) => t >= 6000).map(([, ratio]) => ratio);
}

test('the adaptive opponent keeps its status in its tier\'s band of the human\'s', () => {
  // Pooled over four seeds: on any one of them a battle lost early (the opponent wiped out, which the pacer cannot undo)
  // can keep it below its band for the rest of the match.
  for (const [tier, standIn, workRate] of [['easy', 'easy', 0.7], ['medium', 'medium', 1], ['hard', 'medium', 0.8]]) {
    const ratios = [1, 2, 3, 4].flatMap(seed => paced(tier, standIn, workRate, seed, 21600)), [lo, hi] = BANDS[tier];
    const near = ratios.filter(r => r >= lo - 0.05 && r <= hi + 0.05).length / ratios.length;
    const mean = Math.exp(ratios.reduce((s, r) => s + Math.log(r), 0) / ratios.length);
    assert.ok(ratios.length > 50, `${tier}: ${ratios.length} samples`);
    assert.ok(near >= 0.7, `${tier}: only ${(100 * near).toFixed(0)}% of the time within 5 points of ${lo}-${hi}`);
    assert.ok(mean >= lo - 0.04 && mean <= hi + 0.04, `${tier}: mean ratio ${mean.toFixed(3)} for ${lo}-${hi}`);
  }
});
