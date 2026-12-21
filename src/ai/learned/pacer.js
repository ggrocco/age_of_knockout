// Adaptive difficulty. An opponent's tier sets a band, as a share of the human's status; the pacer keeps the
// opponent's status inside it by turning the opponent's work rate (the sim's speed handicap: gathering, building,
// training, research, age-ups) and its size goals (villagers, army, wave; goals.js) up or down every 10 seconds, and
// holds its attacks while it is well ahead (HOLD_FIRE_ABOVE).
// Deterministic and DOM-free: it reads the sim and changes only the opponent's own handicap and goals.
import { UNITS } from '../../data/units.js';
import { BUILDINGS } from '../../data/buildings.js';
import { TECHS } from '../../data/techs.js';
import { AGES, AGE_COST, ageIndex } from '../../data/ages.js';
import { goalSettings } from './goals.js';

// The opponent's status as a share of the human's, per tier: [lowest, highest].
export const BANDS = { easy: [0.75, 0.85], medium: [0.90, 1.05], hard: [1.05, 1.30] };
export const PACE_EVERY = 200; // ticks between adjustments (10 s)
const WARM_UP = 1200; // the first minute is left alone: there is little to measure yet
const WINDOW = 9; // adjustments the growth rates are measured over (90 s)
const CATCH_UP = 3; // windows over which a gap to the band's middle is closed
const SLOW_DOWN = 1.5; // shorten the correction when the opponent is ahead of the band's middle
const SOFTEN = 300; // added to both sides' growth in the reported ratio, so the first Houses don't swing it
// The pacer's single control, `power`: the work rate is power itself and the size goals follow the square root of its
// recent average, both within the ranges the policy was trained on.
const POWER = [0.25, 2.4], WORK = [0.25, 2], GOALS = [0.6, 1.6];
// Well above its band (usually after beating the human's army) the opponent starts no new attack wave, so it lets the
// human back into the match instead of pressing the lead: waves already out carry on. Not once the human has no Town
// Center standing: with no villagers to train and no age-up to make there is no way back, and holding off only kept a
// beaten side in the game for the rest of the match.
const HOLD_FIRE_ABOVE = 0.1;

const value = cost => cost ? (cost.food || 0) + (cost.wood || 0) + (cost.gold || 0) + (cost.stone || 0) : 0;
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));

// What a side's empire is worth, in resources: its stockpile, plus at their cost its units (also those queued and
// paid for), its buildings (foundations included), the upgrades it has researched or is researching and the age-ups it
// has made or is making. Gathering raises it, spending moves it from the stockpile into the empire, and units and
// buildings lost take it down.
export function statusOf(game, pid) {
  const player = game.players[pid];
  let total = value(player.res);
  for (const unit of game.units.values()) if (unit.owner === pid && !unit.dead) total += value(UNITS[unit.type]?.cost);
  for (const building of game.buildings.values()) {
    if (building.owner !== pid || building.dead) continue;
    total += value(BUILDINGS[building.type]?.cost);
    for (const entry of building.queue) total += value(UNITS[entry.unit]?.cost);
    if (building.research) total += value(TECHS[building.research.tech]?.cost);
  }
  for (const id of player.techs) total += value(TECHS[id]?.cost);
  for (let i = 1; i <= ageIndex(player.age); i++) total += value(AGE_COST[AGES[i]].cost);
  if (player.ageUp) total += value(AGE_COST[AGES[ageIndex(player.age) + 1]]?.cost);
  return total;
}

const hasTownCenter = (game, pid) => {
  for (const building of game.buildings.values()) {
    if (building.owner === pid && building.type === 'town_center' && building.constructed) return true;
  }
  return false;
};

// bot: the opponent (createBot); rival: the human's player id; band: [lo, hi].
// pacer.ratio: the opponent's growth since the start over the human's (what the band is about).
export function createPacer(game, bot, rival, band) {
  const pid = bot.pid, me = game.players[pid], mid = Math.sqrt(band[0] * band[1]);
  const start = [statusOf(game, pid), statusOf(game, rival)], past = [];
  const pacer = {
    band, rival, power: mid, average: mid, ratio: 1, last: -Infinity, history: [],
    update() {
      if (game.time - pacer.last < PACE_EVERY) return;
      pacer.last = game.time;
      const growth = [statusOf(game, pid) - start[0], statusOf(game, rival) - start[1]];
      pacer.ratio = (Math.max(0, growth[0]) + SOFTEN) / (Math.max(0, growth[1]) + SOFTEN);
      past.push(growth);
      if (past.length > WINDOW + 1) past.shift();
      if (game.time >= WARM_UP && past.length > WINDOW) steer(growth, past[0]);
      apply();
      pacer.history.push([game.time, +pacer.ratio.toFixed(4), +pacer.power.toFixed(3)]);
      if (pacer.history.length > 2000) pacer.history.shift();
    },
  };
  // The growth the opponent should make over the next window: the band's middle share of what the human made over the
  // last one, plus a share of the gap between where it is and where the middle would put it. Power moves toward the
  // ratio of that to what it did make (the work rate acts on gathering at once), at most a fifth a step.
  function steer(growth, before) {
    const made = growth[0] - before[0], theirs = growth[1] - before[1];
    const gap = mid * growth[1] - growth[0];
    const want = mid * Math.max(0, theirs) + gap / (gap < 0 ? SLOW_DOWN : CATCH_UP);
    const floor = 60 * WINDOW; // a slow economy's growth, so standing still on both sides changes little
    const step = Math.sqrt((Math.max(0, want) + floor) / (Math.max(0, made) + floor));
    pacer.power = clamp(pacer.power * clamp(step, [0.8, 1.25]), POWER);
  }
  function apply() {
    bot.holdFire = pacer.ratio > band[1] + HOLD_FIRE_ABOVE && hasTownCenter(game, rival);
    me.workRate = clamp(pacer.power, WORK);
    pacer.average += (pacer.power - pacer.average) / 12; // about two minutes
    Object.assign(bot.settings, goalSettings(bot.difficulty, clamp(Math.sqrt(pacer.average), GOALS)));
  }
  apply();
  return pacer;
}
