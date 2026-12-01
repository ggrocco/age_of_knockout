// Worker thread for scripts/train-bot.js: plays the matches it is sent headlessly and returns the recorded thinks.
// A job: { id, round, seed, mapType, tiers, goals (scale per side), workRate (per side, or null), timeLimit (minutes,
// or undefined for the round's own cap), learned (per side:
// the net plays it), teacherShare, record (keep thinks: the net's sides, and with recordTeacher the scripted sides too),
// keep (share of ordinary thinks recorded), model (stored form) and modelKey }.
import { parentPort } from 'node:worker_threads';
import { simulateMatch } from '../src/tournament/sim.js';
import { createBot } from '../src/ai/bot.js';
import { createLearnedPolicy, createRecorder } from '../src/ai/learned/policy.js';
import { createDataset, addRow } from '../src/ai/learned/train.js';
import { goalSettings } from '../src/ai/learned/goals.js';
import { loadModel } from '../src/ai/learned/mlp.js';
import { makeRng } from '../src/sim/rng.js';

// Thinks with one of these intents are always kept: they are rare, and they are the decisions that shape a match.
const RARE = ['attack', 'retreat', 'castle', 'wonder', 'town_center', 'expedition'];
let model = null, modelKey = null;

parentPort.on('message', job => {
  try {
    parentPort.postMessage(run(job));
  } catch (error) {
    parentPort.postMessage({ id: job.id, error: String(error.stack || error) });
  }
});

function run(job) {
  if (job.model && job.modelKey !== modelKey) { model = loadModel(job.model); modelKey = job.modelKey; }
  const data = createDataset(4096), rng = makeRng(job.seed * 7919 + 13);
  const record = !job.record ? null : (x, intents) => {
    const rare = RARE.some(name => intents[name]);
    if (rare) addRow(data, x, intents, 1);
    else if (rng.next() < job.keep) addRow(data, x, intents, 1 / job.keep);
  };
  const makeBot = (game, pid, tier) => {
    const settings = goalSettings(tier, job.goals[pid] ?? 1);
    const policy = job.learned[pid]
      ? createLearnedPolicy({ model, record, teacherShare: job.teacherShare, rng: makeRng(job.seed * 31 + pid) })
      : record && job.recordTeacher ? createRecorder(record) : null;
    return createBot(game, pid, tier, { policy, settings });
  };
  const started = Date.now();
  const match = simulateMatch(job.round, job.seed, job.tiers,
    { mapType: job.mapType, makeBot, workRate: job.workRate, timeLimit: job.timeLimit });
  const n = data.n;
  return {
    id: job.id, ms: Date.now() - started, n,
    X: data.X.slice(0, n * (data.X.length / data.capacity)), B: data.B.slice(0, n * (data.B.length / data.capacity)),
    C: data.C.slice(0, n), S: data.S.slice(0, n * 4), W: data.W.slice(0, n),
    match: { ended: match.ended, winner: match.winner, reason: match.reason, ticks: match.ticks, cap: match.cap,
      errors: match.errors, maxRejects: match.maxRejects, final: match.final },
  };
}
