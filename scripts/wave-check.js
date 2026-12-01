// Measures the learned opponent's wave decisions against the scripted rules it imitates: the net plays one side
// (alternating) against the scripted bot of the same tier, every round and both maps, and at every think its attack
// and retreat decisions are compared with the scripted rules' labels (teacherIntents in bot.js). Prints how many of
// its launches and pull-backs the rules agree with, how many thinks late it launches and pulls back, how often it
// never pulls back when the rules would, and the soldiers lost meanwhile. Measurement, not a test.
//   node scripts/wave-check.js [matches=60] [model=src/ai/learned/model.js]
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { pathToFileURL } from 'node:url';
import { simulateMatch } from '../src/tournament/sim.js';
import { createBot } from '../src/ai/bot.js';
import { createLearnedPolicy } from '../src/ai/learned/policy.js';
import { loadModel } from '../src/ai/learned/mlp.js';
import { goalSettings } from '../src/ai/learned/goals.js';
import { FEATURE_NAMES } from '../src/ai/learned/features.js';

const ROUNDS = ['conquest', 'deathmatch', 'regicide', 'wonder', 'relics'], TIERS = ['easy', 'medium', 'hard'];
const KEYS = ['matches', 'netWins', 'launches', 'launchAgreed', 'launchSmall', 'onsets', 'launchLate', 'pullbacks',
  'pullbackAgreed', 'retreatCalls', 'retreatLate', 'retreatNever', 'lostWhileLate'];

// Match `seed`: its round, tier, map and the net's side follow from the seed.
function audit(seed, model, tally) {
  const round = ROUNDS[seed % ROUNDS.length], tier = TIERS[Math.floor(seed / ROUNDS.length) % TIERS.length];
  const mapType = seed % 2 ? 'islands' : 'rivers', learnedPid = Math.floor(seed / 2) % 2;
  let last = null, onset = null, call = null;
  const makeBot = (game, pid, botTier) => {
    const settings = goalSettings(botTier, 1);
    if (pid !== learnedPid) return createBot(game, pid, botTier, { settings });
    const inner = createLearnedPolicy({ model });
    const policy = { model, plan(obs) {
      const macro = inner.plan(obs), sit = obs.situation;
      last = { macro, teacher: obs.intents(), army: obs.ctx.army.length, need: sit.needWave, out: sit.out.length };
      return macro;
    } };
    const bot = createBot(game, pid, botTier, { policy, settings }), think = bot.think;
    bot.think = () => {
      const was = bot.waveActive;
      think();
      if (!last) return;
      const { macro, teacher, army, need, out } = last;
      last = null;
      // A launch: did the rules agree, and how many thinks after they first would have launched.
      if (!was && teacher.attack && onset === null) onset = 0;
      if (!was && bot.waveActive) {
        tally.launches++;
        if (teacher.attack) tally.launchAgreed++;
        if (army < 0.8 * need) tally.launchSmall++;
        if (onset !== null) { tally.onsets++; tally.launchLate += onset; }
        onset = null;
      } else if (onset !== null && !bot.waveActive) onset++;
      // A pull-back: did the rules agree; and once the rules call a retreat, how many thinks until the net pulls back
      // (or the wave ends without it), and the soldiers lost meanwhile.
      if (was && teacher.retreat && call === null) call = { thinks: 0, out };
      if (was && !bot.waveActive) {
        if (macro.retreat) { tally.pullbacks++; if (teacher.retreat) tally.pullbackAgreed++; }
        if (call) {
          tally.retreatCalls++;
          if (macro.retreat) tally.retreatLate += call.thinks; else tally.retreatNever++;
          tally.lostWhileLate += Math.max(0, call.out - out);
        }
        call = null;
      } else if (call) call.thinks++;
    };
    return bot;
  };
  const match = simulateMatch(round, seed, [tier, tier], { mapType, makeBot });
  tally.matches++;
  if (match.winner === learnedPid) tally.netWins++;
}

if (isMainThread) {
  const count = +(process.argv[2] || 60), modelPath = process.argv[3] || 'src/ai/learned/model.js';
  const threads = Math.max(1, Math.min(availableParallelism(), count)), tally = Object.fromEntries(KEYS.map(k => [k, 0]));
  const parts = await Promise.all(Array.from({ length: threads }, (_, i) => new Promise((resolve, reject) => {
    const seeds = [];
    for (let seed = 1 + i; seed <= count; seed += threads) seeds.push(seed);
    const worker = new Worker(new URL(import.meta.url), { workerData: { seeds, modelPath } });
    worker.once('message', resolve);
    worker.once('error', reject);
  })));
  for (const part of parts) for (const key of KEYS) tally[key] += part[key];
  const pct = (a, b) => `${(100 * a / Math.max(1, b)).toFixed(0)}%`, per = (a, b) => (a / Math.max(1, b)).toFixed(1);
  console.log(`${tally.matches} matches, the net won ${tally.netWins}`);
  console.log(`launches ${tally.launches}: the rules agreed with ${pct(tally.launchAgreed, tally.launches)}, `
    + `${pct(tally.launchSmall, tally.launches)} under 80% of the wave goal; ${per(tally.launchLate, tally.onsets)} thinks `
    + `after the rules would have launched`);
  console.log(`pull-backs ${tally.pullbacks}: the rules agreed with ${pct(tally.pullbackAgreed, tally.pullbacks)}`);
  console.log(`retreats the rules called ${tally.retreatCalls}: pulled back ${per(tally.retreatLate,
    tally.retreatCalls - tally.retreatNever)} thinks late, never ${tally.retreatNever}, ${tally.lostWhileLate} soldiers lost meanwhile`);
} else {
  const { MODEL } = await import(pathToFileURL(workerData.modelPath).href);
  const model = loadModel(MODEL), tally = Object.fromEntries(KEYS.map(k => [k, 0]));
  if (model.features.join() !== FEATURE_NAMES.join()) throw new Error(`${workerData.modelPath} was trained on other features`);
  for (const seed of workerData.seeds) audit(seed, model, tally);
  parentPort.postMessage(tally);
}
