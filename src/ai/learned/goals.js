// The bot's size goals: how many villagers it keeps, how big its army gets and how big a wave must be before it attacks.
// The learned policy sees them as inputs (features.js), so the same net plays a bigger or a smaller empire when they are
// scaled: training scales the scripted teacher's goals at random, the adaptive pacer scales the opponent's during play.
import { DIFF } from '../bot.js';

export const GOALS = ['villagers', 'army', 'dmArmy', 'wave', 'dmWave'];

// The tier's goals times `scale`, as createBot settings overrides.
export function goalSettings(tier, scale) {
  const base = DIFF[tier];
  return Object.fromEntries(GOALS.map(key => [key, Math.max(1, Math.round(base[key] * scale))]));
}
