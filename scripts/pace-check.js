// Measures the adaptive opponent: a scripted bot stands in for the human (its tier and work rate set how strong a
// "human" it is) and plays the learned opponent of each tier; prints how much of the match, after the first five
// minutes, the opponent's status spent inside its band, and the typical ratio.
//   node scripts/pace-check.js [seeds=3] [round=conquest] [map=rivers] [tiers=easy,medium,hard]
import { createGame } from '../src/sim/game.js';
import { createBot, matchOptions, THINK_EVERY } from '../src/ai/bot.js';
import { roundById } from '../src/rounds/index.js';
import { createOpponent } from '../src/ai/learned/opponent.js';
import { BANDS } from '../src/ai/learned/pacer.js';

const seeds = +(process.argv[2] || 3), roundId = process.argv[3] || 'conquest', mapType = process.argv[4] || 'rivers';
const HUMANS = [['easy', 0.6], ['medium', 1], ['hard', 1], ['hard', 1.5]];

export function paceMatch(roundId, seed, human, tier, mapType = 'rivers', limit = Infinity) {
  const rules = roundById(roundId), diffs = [human[0], tier];
  const game = createGame({ seed, rules, mapType, ...matchOptions(diffs) });
  game.players[0].workRate = human[1];
  const stand = createBot(game, 0, human[0]), opponent = createOpponent(game, 1, tier, { rival: 0 });
  while (!game.result && game.time < Math.min(limit, game.capTicks)) {
    game.tick();
    if (game.time % THINK_EVERY[diffs[0]] === 0) stand.think();
    if (game.time % THINK_EVERY[tier] === 3 % THINK_EVERY[tier]) opponent.think();
  }
  const [lo, hi] = BANDS[tier], late = opponent.pacer.history.filter(([t]) => t >= 6000);
  const inside = late.filter(([, r]) => r >= lo && r <= hi).length, near = late.filter(([, r]) => r >= lo - 0.05 && r <= hi + 0.05).length;
  const mean = late.length ? Math.exp(late.reduce((s, [, r]) => s + Math.log(r), 0) / late.length) : NaN;
  return { inBand: late.length ? inside / late.length : NaN, nearBand: late.length ? near / late.length : NaN, mean,
    samples: late.length, ticks: game.time, result: game.result, history: opponent.pacer.history };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const tiers = (process.argv[5] || Object.keys(BANDS).join()).split(',');
  for (const tier of tiers) for (const human of HUMANS) {
    const rows = [];
    for (let seed = 1; seed <= seeds; seed++) rows.push(paceMatch(roundId, seed, human, tier, mapType));
    const avg = key => rows.reduce((s, r) => s + (Number.isFinite(r[key]) ? r[key] : 0), 0) / rows.length;
    console.log(`${tier.padEnd(6)} band ${BANDS[tier].join('-')}  vs ${human[0]}@${human[1]}: in band ${(100 * avg('inBand')).toFixed(0)}%`
      + `  within 5 points ${(100 * avg('nearBand')).toFixed(0)}%  mean ratio ${avg('mean').toFixed(3)}  `
      + rows.map(r => `[${r.ticks} ${r.result ? (r.result.winner === 1 ? 'opp' : 'hum') + ':' + r.result.reason : 'running'} p=${r.history.at(-1)?.[2]}]`).join(' '));
  }
}
