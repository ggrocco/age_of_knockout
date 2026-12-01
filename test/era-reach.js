// Usage: node test/era-reach.js [seeds=12] [round=deathmatch] [minutes] [map=rivers]
// Measurement, not a test: how far bots climb the eras by the end of a match (2 player-games per match). minutes: a time
// limit in place of the round's own (a human may set up to 120), e.g. `node test/era-reach.js 6 conquest 60 islands`.
import { simulateMatch } from '../src/tournament/sim.js';
import { AGES, ageIndex } from '../src/data/ages.js';
const seeds = +(process.argv[2] || 12), round = process.argv[3] || 'deathmatch';
const minutes = process.argv[4] ? +process.argv[4] : undefined, mapType = process.argv[5] || 'rivers';
if (minutes !== undefined && !(minutes > 0)) throw new Error('minutes: a time limit above 0 (with none a match may never end)');
for (const diffs of [['medium', 'medium'], ['hard', 'hard']]) {
  const eras = [], ticks = [];
  let ended = 0;
  for (let s = 1; s <= seeds; s++) {
    const m = simulateMatch(round, s, diffs, { timeLimit: minutes, mapType });
    ticks.push(m.ticks);
    if (m.reason !== 'time cap') ended++;
    for (const p of m.final) eras.push(ageIndex(p.age));
  }
  eras.sort((a, b) => a - b); ticks.sort((a, b) => a - b);
  const tally = {}; for (const i of eras) tally[AGES[i]] = (tally[AGES[i]] || 0) + 1;
  const modern = Math.round(100 * eras.filter(i => i >= ageIndex('modern')).length / eras.length);
  console.log(`${round} ${mapType}${minutes ? ` ${minutes} min` : ''}  ${diffs.join(',')}  eras=${JSON.stringify(tally)}`
    + `  median=${AGES[eras[eras.length >> 1]]}  modern+=${modern}%  median ticks=${ticks[ticks.length >> 1]}`
    + `  decided before the cap=${ended}/${seeds}`);
}
