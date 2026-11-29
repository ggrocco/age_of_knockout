// The learned policy: a trained net (a loaded model, see mlp.js loadModel) that makes the bot's macro decisions each
// think from the features of the moment. createBot(game, pid, tier, { policy }) carries them out. The shipped model is
// in model.js (written by scripts/train-bot.js); opponent.js loads it.
import { COUNTERS } from '../bot.js';
import { features } from './features.js';
import { predict } from './mlp.js';
import { BINARY, SHARE_KINDS } from './train.js';

// The macro decisions for these outputs: yes/no intents past their thresholds, the counter-pick with the highest
// score and the villager split as a softmax.
export function decide(model, logits) {
  const macro = {};
  for (let j = 0; j < BINARY.length; j++) macro[BINARY[j]] = logits[j] > model.thresholds[j];
  let best = 0;
  for (let k = 1; k < COUNTERS.length; k++) if (logits[BINARY.length + k] > logits[BINARY.length + best]) best = k;
  macro.counter = COUNTERS[best];
  const s0 = BINARY.length + COUNTERS.length;
  let top = -Infinity, sum = 0;
  for (let k = 0; k < SHARE_KINDS.length; k++) top = Math.max(top, logits[s0 + k]);
  const shares = {};
  for (let k = 0; k < SHARE_KINDS.length; k++) sum += shares[SHARE_KINDS[k]] = Math.exp(logits[s0 + k] - top);
  for (const kind of SHARE_KINDS) shares[kind] /= sum;
  macro.shares = shares;
  return macro;
}

// options.model: a loaded model. options.record(x, intents): also hands every think's
// features and the scripted rules' labels to a recorder (DAgger: the net plays, the scripted rules say what they would
// have done). options.teacherShare with options.rng: that share of thinks is left to the scripted rules.
export function createLearnedPolicy({ model, record = null, teacherShare = 0, rng = null } = {}) {
  return {
    model,
    plan(obs) {
      const x = features(obs);
      if (record) record(x, obs.intents());
      if (teacherShare && rng && rng.next() < teacherShare) return null;
      return decide(model, predict(model, x));
    },
  };
}

// A policy that never decides: the scripted rules play, and each think is recorded for training.
export function createRecorder(record) {
  return { plan(obs) { record(features(obs), obs.intents()); return null; } };
}
