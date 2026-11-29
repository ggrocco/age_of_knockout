// The opponent the human plays: the scripted bot's executors driven by the learned policy (policy.js, with the shipped
// model.js), and for the Easy, Medium and Hard tiers the adaptive pacer (pacer.js) holding its status at the tier's
// share of the human's. Relaxed keeps its fixed half-speed handicap and its peaceful start.
import { createBot } from '../bot.js';
import { createLearnedPolicy } from './policy.js';
import { loadModel } from './mlp.js';
import { FEATURE_NAMES } from './features.js';
import { BANDS, createPacer } from './pacer.js';
import { MODEL } from './model.js';

let shipped = null;
// The shipped model, decoded once. Throws when it was trained on another feature layout: retrain it.
export function shippedModel() {
  if (shipped) return shipped;
  const model = loadModel(MODEL);
  if (model.features.join() !== FEATURE_NAMES.join()) {
    throw new Error('src/ai/learned/model.js was trained on other features: run node scripts/train-bot.js');
  }
  return shipped = model;
}

// rival: the human's player id (the pacer measures against it); adaptive: false plays the learned policy at the
// tier's fixed goals, with no pacer.
export function createOpponent(game, pid, tier, { rival = 0, adaptive = true, model = shippedModel() } = {}) {
  const bot = createBot(game, pid, tier, { policy: createLearnedPolicy({ model }) });
  const band = adaptive ? BANDS[tier] : null;
  if (!band || rival === pid) return bot;
  const pacer = bot.pacer = createPacer(game, bot, rival, band), think = bot.think;
  bot.think = () => {
    pacer.update();
    think();
  };
  return bot;
}
