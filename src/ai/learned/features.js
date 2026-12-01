// What the learned policy sees at the start of each bot think: a fixed-length vector of numbers, roughly 0..1, built
// only from what the scripted bot itself knows (its own state, its memory and the enemies it can see). Deterministic and
// DOM-free, like the sim. Adding, removing or reordering a feature changes the input layout: retrain the model
// (scripts/train-bot.js), which checks FEATURE_NAMES against the model it loads.
import { BUILDINGS } from '../../data/buildings.js';
import { AGES, AGE_COST, ageIndex, popLimit } from '../../data/ages.js';
import { ageUpProblem, ageUpNeed, ageBuildings } from '../../sim/commands.js';
import { STRATEGIES, EXPEDITION_KINDS } from '../bot.js';

const ROUNDS = ['conquest', 'deathmatch', 'regicide', 'wonder', 'relics', 'kingdoms', 'race'];
const TIERS = ['relaxed', 'easy', 'medium', 'hard'];
const PROBLEMS = ['ok', 'resources', 'needs buildings', 'needs town center', 'already researching', 'max age'];
const CLASSES = ['inf', 'archer', 'cav', 'siege', 'armor'];
const RESOURCES = ['food', 'wood', 'gold', 'stone'];
const JOBS = ['food', 'wood', 'gold', 'stone', 'build', 'repair', 'idle', 'other'];
const TYPES = Object.keys(BUILDINGS);
const PLANS = Object.keys(STRATEGIES);

const clip = (value, lo, hi) => Math.min(hi, Math.max(lo, value));
const scaled = (value, span) => clip(value / span, -1, 1); // a signed gap, saturating at +-span
const logScale = (value, top) => Math.log1p(Math.max(0, value)) / Math.log1p(top);
const power = units => units.reduce((sum, u) => sum + u.hp * Math.max(1, u.atk || 0), 0);
const flags = (names, value) => names.map(name => name === value ? 1 : 0);

// The feature names, in vector order (one-hot groups expanded). features() fills exactly these.
export const FEATURE_NAMES = [
  'time', 'islands', 'over_sea', 'many_players',
  ...ROUNDS.map(r => 'round_' + r), ...TIERS.map(t => 'tier_' + t), ...AGES.map(a => 'age_' + a), 'age_up_running',
  ...PROBLEMS.map(p => 'problem_' + p.replace(/ /g, '_')), ...RESOURCES.map(r => 'res_' + r),
  ...RESOURCES.map(r => 'age_cost_cover_' + r), 'saving', 'gate_gap', 'age_villager_gap',
  'villagers', 'villager_goal', 'villager_gap', 'villagers_queued', 'tc_queue', 'has_tc', ...JOBS.map(j => 'job_' + j),
  'pop', 'pop_room', 'pop_at_limit', 'houses_building',
  ...TYPES.map(t => 'n_' + t), 'n_foundations', 'tower_goal_gap', 'tower_leaves_age_up',
  'army', 'army_goal', 'army_gap', 'army_queued', ...CLASSES.map(c => 'army_' + c), 'army_power',
  'fishers', 'warships', 'transports', 'aboard',
  'enemy_soldiers', ...CLASSES.map(c => 'enemy_' + c), 'enemy_villagers', 'enemy_buildings', 'enemy_towers', 'enemy_ships',
  'enemy_power', 'threats', 'threat_power',
  'wave_goal', 'wave_gap', 'wave_time_gap', 'rest_left', 'attack_age_ok', 'grace_left',
  'wave_active', 'marching', 'raid_party', 'flank', ...PLANS.map(p => 'plan_' + p), 'plan_retreats',
  'wave_age', 'since_kill', 'wave_left', 'foes_near', 'ours_near', 'fight_odds', 'foes_vs_out',
  'wave_ready', 'wave_full', 'home_threatened', 'wave_losing', 'wave_stalled', 'wave_halved',
  'kills', 'losses', 'razed', 'relics_mine', 'relics_theirs', 'king_hp',
  ...EXPEDITION_KINDS.map(k => 'dry_' + k), ...EXPEDITION_KINDS.map(k => 'piles_abroad_' + k), 'land_unexplored',
  'villagers_abroad', 'expedition_underway',
];
export const FEATURE_COUNT = FEATURE_NAMES.length;

// obs: the observation createBot hands its policy (game, pid, me, bot, settings, difficulty, ctx, overSea, situation).
export function features(obs, out = new Float64Array(FEATURE_COUNT)) {
  const { game, pid, me, bot, settings, difficulty, ctx, overSea } = obs, sit = obs.situation;
  const { buildings, tc, vills, army, ships, roundId, enemies } = ctx;
  const age = ageIndex(me.age), next = AGES[age + 1], ageCost = next ? AGE_COST[next].cost : null;
  const values = [];
  const push = (...items) => { for (const item of items) values.push(item); };

  push(clip(game.time / 36000, 0, 2), game.map.type === 'islands' ? 1 : 0, overSea ? 1 : 0, game.players.length > 2 ? 1 : 0);
  push(...flags(ROUNDS, roundId), ...flags(TIERS, difficulty), ...flags(AGES, me.age), me.ageUp ? 1 : 0);
  push(...flags(PROBLEMS, ageUpProblem(game, pid) ?? 'ok'));
  push(...RESOURCES.map(r => logScale(me.res[r], 20000)));
  push(...RESOURCES.map(r => !ageCost || !ageCost[r] ? 1 : clip(me.res[r] / ageCost[r], 0, 2) / 2));
  const required = ageBuildings(me.age), have = required.filter(type => sit.count[type]).length;
  const ageVillagers = roundId === 'wonder' ? 5 : Math.min(9, settings.villagers * 0.5);
  push(bot.saving ? 1 : 0, next ? scaled(ageUpNeed(me.age) - have, 3) : 0, scaled(vills.length - ageVillagers, 5));

  const jobs = Object.fromEntries(JOBS.map(j => [j, 0]));
  for (const v of vills) {
    const type = v.order.type;
    const job = type === 'gather' ? v.order.kind : type === 'build' || type === 'repair' || type === 'idle' ? type : 'other';
    jobs[job in jobs ? job : 'other']++;
  }
  push(vills.length / 60, sit.villagerTarget / 60, scaled(sit.villagerTarget - vills.length - sit.villagersQueued, 5),
    sit.villagersQueued / 4, sit.tcQueue / 2, tc ? 1 : 0, ...JOBS.map(j => clip(jobs[j] / 20, 0, 2)));
  const limit = popLimit(me.age);
  push(me.pop / 200, clip((me.popCap - me.pop) / 10, 0, 1), me.popCap >= limit ? 1 : 0, sit.housesBuilding / 3);

  push(...TYPES.map(type => clip((sit.count[type] || 0) / 4, 0, 2)), clip(buildings.filter(b => !b.constructed).length / 5, 0, 2));
  push(scaled(settings.towers - (sit.count.tower || 0), 3), sit.leavesTower ? 1 : 0);

  const ownClass = Object.fromEntries(CLASSES.map(c => [c, 0]));
  for (const u of army) if (u.cls in ownClass) ownClass[u.cls]++;
  push(army.length / 60, sit.armyCap === Infinity ? 1 : sit.armyCap / 80, scaled(sit.armyCap - sit.armyCount, 10),
    clip(sit.armyQueued / 10, 0, 3), ...CLASSES.map(c => clip(ownClass[c] / 20, 0, 2)), logScale(power(army), 1e5));
  push(ships.filter(u => u.type === 'fishing_ship').length / 5, ships.filter(u => u.cls === 'ship').length / 6,
    ships.filter(u => u.cargo).length / 3, clip(sit.aboard / 10, 0, 2));

  const soldiers = enemies.filter(e => e.kind === 'unit' && e.cls !== 'civ' && !e.naval);
  const enemyClass = Object.fromEntries(CLASSES.map(c => [c, 0]));
  for (const e of soldiers) if (e.cls in enemyClass) enemyClass[e.cls]++;
  const enemyBuildings = enemies.filter(e => e.kind === 'building');
  push(clip(soldiers.length / 30, 0, 2), ...CLASSES.map(c => clip(enemyClass[c] / 20, 0, 2)),
    clip(enemies.filter(e => e.type === 'villager').length / 20, 0, 2), clip(enemyBuildings.length / 20, 0, 2),
    clip(enemyBuildings.filter(e => e.type === 'tower' && e.constructed).length / 5, 0, 2),
    clip(enemies.filter(e => e.kind === 'unit' && e.naval).length / 5, 0, 2), logScale(power(soldiers), 1e5),
    clip(sit.threats.length / 10, 0, 2), logScale(power(sit.threats), 1e5));

  const plan = STRATEGIES[bot.strategy];
  push(sit.needWave / 60, scaled(army.length - sit.needWave, 10), scaled(game.time - sit.needTime, 3600),
    clip((bot.restUntil - game.time) / 1200, 0, 1), age >= ageIndex(settings.attackAge) ? 1 : 0,
    clip((settings.grace - game.time) / 36000, 0, 1));
  push(bot.waveActive ? 1 : 0, bot.march ? 1 : 0, bot.party ? 1 : 0, bot.flank ? 1 : 0, ...flags(PLANS, bot.strategy),
    plan.retreat ? 1 : 0);
  const waveAge = bot.waveActive ? game.time - bot.waveAt : 0;
  push(clip(waveAge / 3600, 0, 2), clip((game.time - sit.killAt) / 1200, 0, 3) / 3,
    bot.waveActive && bot.waveSize ? clip(sit.out.length / bot.waveSize, 0, 2) / 2 : 0,
    clip(sit.foes.length / 20, 0, 2), clip(sit.near.length / 20, 0, 2),
    clip(Math.log((power(sit.foes) + 1) / (power(sit.near) + 1)) / 3, -2, 2), scaled(sit.foes.length - sit.out.length, 10));
  // The attack and retreat rules' own yes/no parts (bot.js situation): with only the measures above, the net had to
  // find each threshold from the few thinks a wave starts or ends in, and launched and pulled back late or wrongly.
  push(sit.ready ? 1 : 0, army.length >= sit.needWave ? 1 : 0, sit.threats.length ? 1 : 0, sit.losing ? 1 : 0,
    sit.stalled ? 1 : 0, sit.halved ? 1 : 0);

  let mine = 0, theirs = 0;
  for (const relic of game.relics.values()) {
    const owner = game.relicOwner(relic);
    if (owner === pid) mine++;
    else if (owner !== null) theirs++;
  }
  const relics = game.relics.size || 1, kingId = game.roundState?.kings?.[pid], king = kingId && game.entities.get(kingId);
  push(clip(me.kills / 100, 0, 3), clip(me.losses / 100, 0, 3), clip(me.bdestroyed / 20, 0, 3), mine / relics,
    theirs / relics, king ? king.hp / king.maxHp : 0);

  const trip = sit.trip; // what the home island still gives and what lies across the sea (bot.js expeditionState)
  push(...EXPEDITION_KINDS.map(k => trip.dry[k] ? 1 : 0), ...EXPEDITION_KINDS.map(k => trip.piles[k] ? 1 : 0),
    trip.unexplored ? 1 : 0, clip(trip.out / 10, 0, 2), trip.underway ? 1 : 0);

  if (values.length !== FEATURE_COUNT) throw new Error(`features: ${values.length} values for ${FEATURE_COUNT} names`);
  for (let i = 0; i < FEATURE_COUNT; i++) out[i] = Number.isFinite(values[i]) ? values[i] : 0;
  return out;
}

