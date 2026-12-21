// Scripted build-order AI. Issues only game.command calls and reads game.visibleEntities/knownResources.
import { UNITS } from '../data/units.js';
import { BUILDINGS } from '../data/buildings.js';
import { AGES, AGE_COST, ageIndex, popLimit } from '../data/ages.js';
import { TECHS } from '../data/techs.js';
import { ANIMAL_FOOD, MARKET_FOOD } from '../data/food.js';
import { canPlace, canAfford, canRepair, ageUpProblem, ageUpNeed, ageBuildings } from '../sim/commands.js';
import { RES_KIND, WATER, centerOf, distPoint, flood4, landMasses, passable } from '../sim/util.js';
import { canHit } from '../sim/orders.js';
import { nearestOpen } from '../sim/formation.js';
import { parseTimeLimit } from '../time-limit.js';
import { makeRng } from '../sim/rng.js';

// attackAge: the bot sends no wave before reaching this age. grace: no wave before this tick in any round
// (overrides the early Wonder rush and Death Match timings), so a relaxed match starts peacefully like AoE1.
// towers: how many Towers it keeps near its Town Center from the Tool Age on.
// fleet: warships it keeps from the Bronze Age on (two more once it has seen enemy ships); fishers: Fishing Ships from
// the Stone Age; transports: Transport Ships it keeps when the enemy (or, in the relics round, a relic) is across the sea.
// ageFirst: from the Stone Age on, research, the second half of the army and the ships only spend what leaves the next
// age-up affordable (every tier does this from CLIMB_FIRST on).
// work: the bot's sim workRate handicap (half-speed economy and production). cap: the match's time limit in ticks.
// vary: each attack wave follows one of the STRATEGIES below, a different one from the wave before (else always an
// assault).
export const DIFF = {
  relaxed: { every: 40, villagers: 14, wave: 10, attackAt: 36000, army: 12, attackAge: 'bronze', grace: 36000,
    dmWave: 20, dmArmy: 24, work: 0.5, cap: 48000, towers: 1, fleet: 1, fishers: 2, transports: 1 },
  easy:    { every: 20, villagers: 18, wave: 12, attackAt: 10000, army: 16, attackAge: 'tool', grace: 0,
    dmWave: 24, dmArmy: 44, towers: 1, ageFirst: true, fleet: 2, fishers: 2, transports: 1 },
  medium:  { every: 15, villagers: 20, wave: 14, attackAt: 8000, army: 28, attackAge: 'stone', grace: 0,
    dmWave: 32, dmArmy: 44, towers: 2, fleet: 3, fishers: 3, transports: 2, vary: true },
  hard:    { every: 10, villagers: 26, wave: 18, attackAt: 8000, army: 36, attackAge: 'stone', grace: 0,
    dmWave: 38, dmArmy: 44, towers: 3, fleet: 4, fishers: 4, transports: 2, vary: true },
};
// Attack plans. size: the army a wave waits for, as a share of the tier's `wave` (or `dmWave`); first: what the wave
// goes for once the round's objective (King, Wonder, relic vault) is out of sight; flank: half the army first swings
// round the side of the enemy base and comes in from there. Pincer needs the enemy on our land.
export const STRATEGIES = {
  assault: { size: 1, first: 'army' }, // the enemy's soldiers, then its buildings
  // a smaller, earlier party at the villagers and the buildings they work from (soldiers trained meanwhile stay home on
  // guard); it pulls back home once half of it is lost, or when, `retreat` ticks after setting out (about two minutes at
  // the enemy base), it has killed nothing for a minute
  raid: { size: 0.6, first: 'economy', retreat: 3600, party: true },
  siege: { size: 1.25, first: 'defences' }, // a bigger, later wave at the towers, then whatever trains units
  pincer: { size: 1, first: 'army', flank: true },
};
const ECONOMY = new Set(['granary', 'storage_pit', 'farm', 'mine', 'house', 'dock']);
// From this Age on every tier plays `ageFirst`: at war, soldiers lost and replaced (each costs gold from the Bronze Age
// on) and ships sunk and rebuilt used to take every coin and plank the next age-up needed, so bots stopped in Bronze or
// Iron for the rest of the match.
export const CLIMB_FIRST = 'bronze';
// Over the sea a wave can't walk home, so it ends where it stands: when two in three of the soldiers that set out are
// lost, when none of them is across or at sea and no ferry has sailed with them for OVERSEA_LAND ticks (the transports
// are sunk, or there are none), or when those ashore have killed nothing for OVERSEA_STALL ticks. Without this an island
// wave never ended: the ferries kept feeding it soldiers trained at home, one boatload at a time, and the next plan was
// never drawn. No wave sets out over the sea without a Transport Ship.
const OVERSEA_LAND = 4800, OVERSEA_STALL = 2400;
// Expeditions. An island map's home island holds what about four Ages need; after that its gold or stone runs out, and
// loose piles come back only on the islands nobody starts on (the central one, rich and untouched). When the next age-up
// needs a kind (less than its cost plus EXPEDITION_MARGIN) that the home island can no longer give (no pile, no Mine, no
// Mine we can place and pay for), a crew of villagers sails to the nearest known pile of it on such an island, or to
// look round one still unexplored. Abroad they put up a Storage Pit and gather what the island has, and sail home when
// it has nothing left for them or enemy soldiers turn up. One crew at a time, EXPEDITION_REST ticks apart; islands
// smaller than NEUTRAL_LAND tiles are not worth the trip, and a bot with fewer than EXPEDITION_MIN villagers stays home.
export const EXPEDITION_KINDS = ['gold', 'stone'];
const EXPEDITION_MARGIN = 300, EXPEDITION_REST = 2400, EXPEDITION_MIN = 10;
// Each crew sails with up to ESCORT soldiers from the home army (never from a wave on its way), and never with fewer than
// ESCORT_MIN: until that many are at home and free (idle, or only walking), the crew waits. Abroad they stay by the crew
// and take on enemy soldiers that come within ESCORT_RANGE of it, and sail home with it. Villagers only leave because
// of enemy soldiers stronger than their escort.
const ESCORT = 3, ESCORT_MIN = 2, ESCORT_RANGE = 12;
const NEUTRAL_LAND = 60, DRY_EXPLORED = 0.9;
// Searching. A wave with nothing in sight and no remembered building to go to searches: each idle soldier goes to the
// spot on its land (every SEARCH_STEP-th tile each way) we have not seen for longest, a little out of its way at most,
// and not where others were just sent, so the army fans out over the fog. A spot seen within SEARCH_FRESH ticks has
// nothing to find. Over the sea, once the enemy's island has no building we remember and was all seen within
// SEARCH_FRESH, the wave sails on to the next island instead (waveDest): matches end in a win, not a stand-off.
const SEARCH_STEP = 4, SEARCH_FRESH = 2400;
// Over the sea a wave too big to cross in one trip (more soldiers than its Transport Ships carry at once) lands at a
// beachhead and gathers there before it attacks: a free coastal tile of the enemy island BEACH_RANGE tiles from its start
// (BEACH_BEST preferred), BEACH_CLEAR from every Tower we know of (out of a Tower's reach, 9 at most), and near our own
// base. Those ashore wait there until the whole party is across, until STAGE_WAIT ticks after the first boatload, or
// until enemy soldiers come within 10 tiles, then all attack together. Before, each boatload landed by the enemy base,
// under its Towers, and fought its whole army alone. A wave that crosses in one trip still lands by the enemy base:
// gathering it gained nothing and cost the walk (12 seeds, medium vs medium, 45 min: 8 matches decided, not 11).
const BEACH_RANGE = [12, 22], BEACH_BEST = 15, BEACH_CLEAR = 13, STAGE_WAIT = 1800;
// Out of a wave, soldiers keep within LEASH tiles of home unless they are on our ground (near our buildings or
// villagers) or fighting something that is: defenders who chased a raid running home used to follow it into the
// enemy's base and fight there, an attack neither the wave rules nor the adaptive pacer's hold-fire had decided on.
const LEASH = 25;
// Most of each building a policy may put up (Towers: the tier's count plus one), above anything the scripted rules
// build, so a wrong decision can't fill the base with copies. Dropsites built by the resources come on top.
const BUILD_CAP = { barracks: 4, storage_pit: 2, granary: 2, archery_range: 2, stable: 2 };
// Below this share of its HP, with enemy fighters at hand, a building is about to fall: the bot cancels its queue.
export const FALLING_HP = 0.25;
// When a policy's building decisions are carried out in a think: before the age-up (the scripted castle and buildBase
// steps) and after it (buildGateBuildings, buildEraBuildings); the Wonder comes after research, as in buildWonder.
const BASE_BUILDS = ['castle', 'town_center', 'barracks', 'storage_pit', 'granary'];
const ERA_BUILDS = ['gate', 'archery_range', 'stable', 'market', 'government_center', 'tower'];
// Bot think interval in ticks for each difficulty.
export const THINK_EVERY = Object.fromEntries(Object.entries(DIFF).map(([tier, settings]) => [tier, settings.every]));
// createGame options for a match between these bot difficulties (null = a human player): each bot's handicap,
// and the chosen time limit, otherwise the longest bot cap (undefined keeps the round's own).
export const matchOptions = (diffs, { noTimeLimit = false, timeLimit } = {}) => ({
  workRate: diffs.map(tier => DIFF[tier]?.work ?? 1),
  capTicks: matchCapTicks(diffs, noTimeLimit, timeLimit),
});
function matchCapTicks(diffs, noTimeLimit, timeLimit) {
  if (parseTimeLimit(timeLimit) !== null) return Number(timeLimit) === 0 ? Infinity : Number(timeLimit) * 1200;
  if (noTimeLimit) return Infinity;
  return Math.max(0, ...diffs.map(tier => DIFF[tier]?.cap ?? 0)) || undefined;
}

const RESOURCES = ['food', 'wood', 'gold', 'stone'];
// Share of the villagers each resource should get; before 12 villagers (or in the Stone Age) only food and wood.
const SHARE = { food: 0.35, wood: 0.35, gold: 0.2, stone: 0.1 };
const EARLY_SHARE = { food: 0.5, wood: 0.5, gold: 0, stone: 0 };
// Age-up shortfalls are filled in this order, from surpluses checked in the second order.
const SHORTFALL_ORDER = ['gold', 'food', 'stone', 'wood'];
const SURPLUS_ORDER = ['food', 'wood', 'stone', 'gold'];
// Sweep waypoints for a wave with nothing in sight, laid out for a 64-tile map (scaled to the real size).
const SWEEP_POINTS = [[16, 16], [48, 16], [16, 48], [48, 48], [32, 32], [32, 10], [32, 54], [10, 32], [54, 32]];
const WALL_SCREEN = 6; // tiles in the wall line in front of each tower
const SHIPS = ['destroyer', 'frigate', 'war_galley']; // newest first
const SIEGE = ['railgun', 'field_artillery', 'cannon', 'trebuchet', 'catapult'];
const RESEARCH_PREF = ['woodworking', 'gold_mining', 'sacred_harvest', 'colonial_trade', 'electrification', 'masonry',
  'bronze_weapons', 'bronze_shields', 'iron_weapons', 'ballistics', 'hide_armor', 'scale_barding', 'phalanx_drill',
  'torsion_engines', 'steel_weapons', 'plate_armor', 'paper_cartridges', 'bayonets', 'railways', 'rifled_barrels',
  'composite_armor', 'air_support', 'nanoweave_plating'];
// Counter-pick preference lists (openage damage.md classes). Same units, reordered; the era units sit right after the
// AI Future ones (newest first at each building), and armor (Tanks, Armored Trains) is answered with siege and Tanks:
// vs archers -> tanky melee / pierce-armoured closers; vs cavalry -> spearman (bonus) first;
// vs infantry -> pierce archers (infantry has no pierce armour); vs siege -> fast closers.
const PREF = {
  default: ['mech', 'railgun', 'tank', 'armored_train', 'machine_gunner', 'field_artillery', 'rifleman', 'cannon',
    'musketeer', 'knight', 'trebuchet', 'swordsman', 'hoplite', 'catapult', 'drone', 'crossbowman', 'horse_archer',
    'scout', 'axeman', 'bowman', 'spearman', 'clubman', 'slinger'],
  archer: ['mech', 'railgun', 'tank', 'armored_train', 'machine_gunner', 'field_artillery', 'rifleman', 'cannon',
    'musketeer', 'knight', 'trebuchet', 'catapult', 'swordsman', 'hoplite', 'horse_archer', 'scout', 'drone',
    'crossbowman', 'axeman', 'spearman', 'clubman', 'bowman', 'slinger'],
  cav: ['mech', 'railgun', 'tank', 'armored_train', 'machine_gunner', 'field_artillery', 'rifleman', 'cannon',
    'musketeer', 'knight', 'trebuchet', 'catapult', 'spearman', 'swordsman', 'hoplite', 'drone', 'crossbowman',
    'bowman', 'horse_archer', 'axeman', 'scout', 'clubman', 'slinger'],
  inf: ['mech', 'railgun', 'tank', 'armored_train', 'machine_gunner', 'field_artillery', 'rifleman', 'cannon',
    'musketeer', 'knight', 'trebuchet', 'catapult', 'drone', 'crossbowman', 'bowman', 'horse_archer', 'scout',
    'slinger', 'hoplite', 'swordsman', 'axeman', 'spearman', 'clubman'],
  siege: ['mech', 'railgun', 'tank', 'armored_train', 'machine_gunner', 'field_artillery', 'rifleman', 'cannon',
    'musketeer', 'knight', 'trebuchet', 'catapult', 'horse_archer', 'scout', 'drone', 'crossbowman', 'hoplite',
    'swordsman', 'axeman', 'bowman', 'spearman', 'clubman', 'slinger'],
  armor: ['railgun', 'mech', 'field_artillery', 'tank', 'armored_train', 'cannon', 'trebuchet', 'machine_gunner',
    'rifleman', 'knight', 'musketeer', 'catapult', 'drone', 'crossbowman', 'swordsman', 'hoplite', 'horse_archer',
    'scout', 'axeman', 'bowman', 'spearman', 'clubman', 'slinger'],
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
// Sorts `list` in place, nearest `point` first, and returns it.
const nearestFirst = (list, point) => list.sort((a, b) => dist(a, point) - dist(b, point));
const notBuildingOrRepairing = villager => villager.order.type !== 'build' && villager.order.type !== 'repair';

// How many units the buildings have queued whose type passes `test`.
function queuedUnits(buildings, test) {
  let total = 0;
  for (const building of buildings) for (const entry of building.queue) if (test(entry.unit)) total++;
  return total;
}
function queuedOfType(buildings, unitType) {
  let total = 0;
  for (const building of buildings) for (const entry of building.queue) if (entry.unit === unitType) total++;
  return total;
}

// Tiles reachable on foot from start on the bare map: water and the map's starting resources block, buildings don't.
function reachableFrom(map, start) {
  const n = map.size, blocked = new Uint8Array(n * n), seen = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) blocked[i] = map.tiles[i] === WATER ? 1 : 0;
  for (const resource of map.resources) blocked[Math.floor(resource.y) * n + Math.floor(resource.x)] = 1;
  const startIndex = start.y * n + start.x;
  seen[startIndex] = 1;
  flood4(n, startIndex, j => {
    if (seen[j] || blocked[j]) return false;
    seen[j] = 1;
    return true;
  });
  return seen;
}
// Water a Dock is worth building on: per tile, 1 when it is part of a body of navigable water (deep water and shallows,
// 4-neighbour) of at least OPEN_WATER tiles. The river, the home bays and the sea all qualify; a pond (a few dozen tiles)
// has no fish, nowhere to sail and nothing to defend, so a Dock there is wasted wood.
export const OPEN_WATER = 200;
export function bigWater(map) {
  const n = map.size, body = new Int32Array(n * n).fill(-1), sizes = [];
  for (let start = 0; start < n * n; start++) {
    if (body[start] >= 0 || !passable(map.tiles[start], true)) continue;
    const id = sizes.length;
    let count = 1;
    body[start] = id;
    flood4(n, start, j => {
      if (body[j] >= 0 || !passable(map.tiles[j], true)) return false;
      body[j] = id;
      count++;
      return true;
    });
    sizes.push(count);
  }
  return Uint8Array.from(body, id => id >= 0 && sizes[id] >= OPEN_WATER ? 1 : 0);
}
// Nearest tile (by square rings) in the reachable set.
function nearestReachable(map, reach, point) {
  const n = map.size;
  for (let ring = 0; ring < n; ring++) for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
    const x = point.x + dx, y = point.y + dy;
    if (x >= 0 && y >= 0 && x < n && y < n && reach[y * n + x]) return { x, y };
  }
  return point;
}

// The macro decisions a policy can make each think, in place of the scripted rules (see teacherIntents): yes/no
// intents, one per building the bot puts up, the unit counter-pick and the villagers' split between the resources.
export const INTENTS = ['villager', 'house', 'save', 'age', 'army', 'attack', 'retreat', 'expedition'];
export const BUILD_INTENTS = ['town_center', 'barracks', 'storage_pit', 'granary', 'archery_range', 'stable', 'market',
  'government_center', 'tower', 'gate', 'castle', 'wonder'];
export const COUNTERS = Object.keys(PREF);

// policy: null plays the scripted rules. Otherwise policy.plan(observation) is asked at the start of every think and
// returns null (the scripted rules decide) or a macro decision object; the bot carries it out with the same placement,
// targeting, ferrying and defence code the scripted rules use. settings: overrides of the tier's DIFF entry (the copy
// is bot.settings, which may also be changed during play, e.g. by the adaptive pacer).
export function createBot(game, pid, difficulty = 'medium', { policy = null, settings: overrides = null } = {}) {
  const settings = { ...DIFF[difficulty], ...overrides }, me = game.players[pid];
  const map = game.map, mapSize = map.size;
  const nearestOpponent = () => game.players.filter(p => p.id !== pid && !p.defeated)
    .sort((a, b) => dist(map.starts[pid], map.starts[a.id]) - dist(map.starts[pid], map.starts[b.id]) || a.id - b.id)[0]?.id;
  let enemyPid = game.players.length === 2 ? 1 - pid : nearestOpponent();
  let enemyStart = map.starts[enemyPid];
  // Fixed sweep points can fall in a lake; every unit sent there would search the whole map for a path, so snap them
  // to reachable land.
  const reach = reachableFrom(map, map.starts[pid]), sweepScale = mapSize / 64;
  // Which land mass a point is on; soldiers only get orders for targets on their own (a transport ferries the rest).
  const mass = landMasses(map), massOf = point => mass[Math.floor(point.y) * mapSize + Math.floor(point.x)];
  const homeMass = massOf(map.starts[pid]);
  let enemyMass = massOf(enemyStart), overSea = enemyMass !== homeMass;
  const sameLand = (a, b) => massOf(a) === massOf(b);
  // The land masses soldiers can reach a building from: the one it stands on, or for a Dock (out on the water) the ones
  // along its shore. Buildings don't move, so worked out once each.
  const reachedFrom = new Map();
  function landsOf(building) {
    let lands = reachedFrom.get(building.id);
    if (lands) return lands;
    lands = new Set();
    const { x: x0, y: y0, size } = building, naval = !!BUILDINGS[building.type]?.naval;
    for (let y = y0 - 1; y <= y0 + size; y++) for (let x = x0 - 1; x <= x0 + size; x++) {
      const inside = x >= x0 && y >= y0 && x < x0 + size && y < y0 + size;
      if (x < 0 || y < 0 || x >= mapSize || y >= mapSize || (!inside && !naval)) continue;
      if (mass[y * mapSize + x] >= 0) lands.add(mass[y * mapSize + x]);
    }
    reachedFrom.set(building.id, lands);
    return lands;
  }
  const sweep = [enemyStart, ...SWEEP_POINTS.map(([x, y]) =>
    nearestReachable(map, reach, { x: Math.round(x * sweepScale), y: Math.round(y * sweepScale) }))];
  const sentTo = new Map(); // unit id -> sweepIdx of the waypoint it was last sent to
  const bot = {
    saving: false, why: {}, rejects: 0, maxRejects: 0, issued: 0, waveActive: false, sweep, sweepIdx: 0, scout: 0, think,
    // Attack plans: the current (or next) wave's, every wave's so far, a pincer's flank group, a raid's party (only they
    // go out), when the wave set out and how big it was, no new wave before restUntil, our kill count and when it last rose.
    strategy: 'assault', waves: [], flank: null, party: null, waveAt: 0, waveSize: 0, restUntil: 0, kills: 0, killAt: 0,
    pid, difficulty, settings, policy, macro: null,
  };
  // The bot's own seeded stream for its attack plans: never the game's, so the sim draws the same numbers as before.
  const plans = makeRng((Math.imul(game.seed | 0, 0x9E3779B1) ^ Math.imul(pid + 1, 0x85EBCA6B)) >>> 0);
  // A plan for the next wave, never the last one again.
  function nextStrategy(previous) {
    if (!settings.vary) return 'assault';
    const options = Object.keys(STRATEGIES).filter(s => s !== previous && !(STRATEGIES[s].flank && overSea));
    return options[plans.int(options.length)];
  }
  bot.strategy = nextStrategy(null);

  // In the Wonder round, keep the wonder's cost untouched until it is placed.
  const wonderPlaced = () => ownEntities('buildings').some(b => b.type === 'wonder');
  const wonderReserve = () => (game.rules && game.rules.id === 'wonder' && !wonderPlaced()) ? BUILDINGS.wonder.cost : null;
  // With the Town Center lost (none standing or going up, set each think) and villagers left to build one, keep a new
  // one's cost untouched too: else every 100 wood went into a Dock sunk as fast as it went up, or a Farm, and the Town
  // Center (and every later age-up) never came back. keepTc: false for the Town Center itself.
  let rebuildingTc = false;
  // The centre of the base and the land mass it stands on, set each think.
  let homePoint = map.starts[pid], homeLand = homeMass;
  const canPay = (cost, keepTc = rebuildingTc) => {
    const reserves = [wonderReserve(), keepTc ? BUILDINGS.town_center.cost : null].filter(Boolean);
    if (!reserves.length) return canAfford(me, cost);
    return canAfford(me, Object.fromEntries(RESOURCES.map(kind =>
      [kind, reserves.reduce((sum, reserve) => sum + (reserve[kind] || 0), cost[kind] || 0)])));
  };

  // Issues one command, keeping count of rejections (by type, item and reason) for the tests and for debugging.
  function cmd(command) {
    const result = game.command(pid, command);
    bot.issued++;
    if (result.ok) bot.rejects = 0;
    else noteRejection(command, result.reason);
    return result.ok;
  }
  function noteRejection(command, reason) {
    const key = command.type + ':' + (command.building || command.unit || '') + ':' + reason;
    bot.why[key] = (bot.why[key] || 0) + 1;
    bot.rejects++;
    bot.maxRejects = Math.max(bot.maxRejects, bot.rejects);
  }
  const ownEntities = kind => [...game[kind].values()].filter(e => e.owner === pid && !e.aboard && !e.garrisonedIn);
  const buildingCount = type => ownEntities('buildings').filter(b => b.type === type).length;
  // True when paying `cost` still leaves, of each resource it spends, what the next age-up costs (from the Age of Sail
  // on that includes stone). No reserve while an age-up is already paid for and running, or at the last age.
  const leavesAgeUp = cost => {
    const nextAge = AGES[ageIndex(me.age) + 1], ageUpCost = !me.ageUp && nextAge ? AGE_COST[nextAge].cost : {};
    return Object.keys(cost).every(kind => !cost[kind] || me.res[kind] - cost[kind] >= (ageUpCost[kind] || 0));
  };
  // Whether research, the second half of the army and the ships keep the next age-up's resources (see CLIMB_FIRST).
  const ageFirst = () => !!settings.ageFirst || ageIndex(me.age) >= ageIndex(CLIMB_FIRST);

  // More villagers as the eras go on (the age-ups and buildings cost more): +2 a era from the Iron Age, +12 in AI Future.
  const villagerTarget = () => settings.villagers + 2 * Math.max(0, ageIndex(me.age) - ageIndex('bronze'));

  // Top-left of the nearest spot (square rings 3 to 15 tiles out from `around`) where `type` can go. With `margin`,
  // a spot closer than 12 tiles also needs a free tile all round it, so buildings don't box each other in.
  function spotNear(type, around, margin = true) {
    const size = BUILDINGS[type].size, cx = Math.floor(around.x), cy = Math.floor(around.y);
    for (let ring = 3; ring < 16; ring++) for (let dy = -ring; dy <= ring; dy += 1) for (let dx = -ring; dx <= ring; dx += 1) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      const x = cx + dx, y = cy + dy;
      if (!canPlace(game, pid, type, x, y)) continue;
      if (margin && ring < 12 && !clearAround(x, y, size)) continue;
      return { x, y };
    }
    return null;
  }
  // True when a `size` footprint at (x, y) and the one-tile border round it hold nothing.
  function clearAround(x, y, size) {
    for (let j = y - 1; j <= y + size; j++) for (let i = x - 1; i <= x + size; i++) if (game.occAt(i, j)) return false;
    return true;
  }
  function tryBuild(type, vills, around, builderCount = 1) {
    const def = BUILDINGS[type];
    if (ageIndex(def.age) > ageIndex(me.age)) return false;
    // The Wonder itself is what the reserve is kept for.
    if (!(type === 'wonder' ? canAfford(me, def.cost) : canPay(def.cost, rebuildingTc && type !== 'town_center'))) return false;
    const spot = spotNear(type, around);
    if (!spot) return false;
    const builders = nearestFirst(vills.filter(v => v.order.type !== 'build' && !ferried.has(v.id) && sameLand(v, spot)), spot)
      .slice(0, builderCount);
    if (!builders.length) return false;
    return cmd({ type: 'build', ids: builders.map(v => v.id), building: type, x: spot.x, y: spot.y });
  }

  // A wall screen in front of each finished tower: a straight line of WALL_SCREEN tiles, one open row out from the tower
  // on the side facing the enemy start, so attackers walk round it under the tower's fire or stop to break it. Lost
  // segments are put back. Walls have no gates and our own units never break our own walls, so a tile next to one of our
  // other buildings is left out, and the whole line is dropped if it would cut off any ground we can walk on now.
  const wallSkip = new Map(); // tower id -> tick its screen was last found to cut off ground
  function screenTiles(tower) {
    const centre = centerOf(tower), dx = enemyStart.x + 0.5 - centre.x, dy = enemyStart.y + 0.5 - centre.y, tiles = [];
    if (Math.abs(dx) >= Math.abs(dy)) { // the enemy lies more east or west: a north-south line
      const x = dx > 0 ? tower.x + tower.size + 1 : tower.x - 2;
      for (let k = 0; k < WALL_SCREEN; k++) tiles.push({ x, y: tower.y - 2 + k });
    } else {
      const y = dy > 0 ? tower.y + tower.size + 1 : tower.y - 2;
      for (let k = 0; k < WALL_SCREEN; k++) tiles.push({ x: tower.x - 2 + k, y });
    }
    return tiles;
  }
  const nextToBuilding = (x, y) => {
    for (let j = y - 1; j <= y + 1; j++) for (let i = x - 1; i <= x + 1; i++) {
      const e = game.entities.get(game.occAt(i, j));
      if (e && e.kind === 'building' && e.type !== 'wall') return true;
    }
    return false;
  };
  // An open tile: on the map, not deep water, unoccupied, not reserved (wall foundations count as walls already) and
  // not one of the `walled` tile indices.
  function isOpenTile(i, walled) {
    return map.tiles[i] !== WATER && !game.occAt(i % mapSize, (i / mapSize) | 0) && !game.reserved.has(i) && !walled.has(i);
  }
  // Tiles reachable on foot from the open tile `from`, with the `walled` tile indices also blocked.
  function openArea(from, walled) {
    const seen = new Uint8Array(mapSize * mapSize), start = from.y * mapSize + from.x;
    if (!isOpenTile(start, walled)) return seen;
    seen[start] = 1;
    flood4(mapSize, start, j => {
      if (seen[j] || !isOpenTile(j, walled)) return false;
      seen[j] = 1;
      return true;
    });
    return seen;
  }
  const tilesMarked = marks => marks.reduce((sum, mark) => sum + mark, 0);
  // True when walling `tiles` leaves every tile we can reach from beside the Town Center still reachable.
  function keepsGroundOpen(tc, tiles) {
    const walled = new Set(tiles.map(t => t.y * mapSize + t.x)), from = openTileBeside(tc, walled);
    if (!from) return false;
    const before = openArea(from, new Set()), after = tilesMarked(openArea(from, walled));
    return after === tilesMarked(before) - [...walled].filter(i => before[i]).length;
  }
  // The first open tile, row by row, of the ring just outside the Town Center.
  function openTileBeside(tc, walled) {
    const x0 = tc.x - 1, y0 = tc.y - 1, x1 = tc.x + tc.size, y1 = tc.y + tc.size;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (x !== x0 && x !== x1 && y !== y0 && y !== y1) continue;
      if (x >= 0 && y >= 0 && x < mapSize && y < mapSize && isOpenTile(y * mapSize + x, walled)) return { x, y };
    }
    return null;
  }
  function wallTowers(tc, free) {
    if (ageIndex(me.age) < ageIndex(BUILDINGS.wall.age)) return;
    for (const tower of ownEntities('buildings')) {
      if (tower.type !== 'tower' || !tower.constructed) continue;
      if (game.time - (wallSkip.get(tower.id) ?? -Infinity) < 1200) continue;
      const tiles = screenTiles(tower).filter(t => canPlace(game, pid, 'wall', t.x, t.y) && !nextToBuilding(t.x, t.y));
      if (!tiles.length) continue;
      const cost = { stone: BUILDINGS.wall.cost.stone * tiles.length };
      if (!canPay(cost) || !leavesAgeUp(cost)) return;
      if (!keepsGroundOpen(tc, tiles)) { wallSkip.set(tower.id, game.time); continue; }
      const builder = nearestFirst(free.filter(v => v.order.type !== 'repair'), tiles[0])[0];
      if (builder) cmd({ type: 'wall', ids: [builder.id], tiles });
      return; // one screen per think
    }
  }

  // Foundations nobody is working on (the builder died, was pulled away, or gave up on the way) get the nearest free
  // villager again: buildingCount() includes foundations, so an abandoned House or gate building would otherwise block
  // every later one (and the age-up). One that has made no progress after three such calls, and none for 2 minutes, is
  // unreachable: delete it (buildingCount() then lets a new one go somewhere else).
  const stall = new Map(); // foundation id -> { progress, since, sends }
  function finishFoundations(buildings, vills) {
    for (const id of stall.keys()) {
      const foundation = game.entities.get(id);
      if (!foundation || foundation.constructed) stall.delete(id);
    }
    const working = foundationsBeingWorked(vills);
    let sent = 0;
    for (const foundation of buildings) {
      if (foundation.constructed || foundation.type === 'wonder') continue; // the Wonder round staffs its Wonder itself
      let record = stall.get(foundation.id);
      if (!record || foundation.progress > record.progress) {
        stall.set(foundation.id, record = { progress: foundation.progress, since: game.time, sends: 0 });
      } else if (record.sends >= 3 && game.time - record.since > 2400) {
        if (cmd({ type: 'delete', id: foundation.id })) stall.delete(foundation.id);
        continue;
      }
      // Three calls with no progress: wait to delete it.
      if (working.has(foundation.id) || sent >= 2 || record.sends >= 3) continue;
      const lands = landsOf(foundation);
      const builder = nearestFirst(vills.filter(v => notBuildingOrRepairing(v) && !ferried.has(v.id) && lands.has(massOf(v))),
        foundation)[0];
      if (builder && cmd({ type: 'construct', ids: [builder.id], targetId: foundation.id })) {
        record.sends++;
        sent++;
        working.add(foundation.id);
      }
    }
  }
  // Ids of the buildings some villager is building or repairing, now, queued, or to resume after the current job.
  function foundationsBeingWorked(vills) {
    const working = new Set();
    for (const villager of vills) {
      for (let order = villager.order; order && (order.type === 'build' || order.type === 'repair'); order = order.resume) {
        working.add(order.target);
        if (order.queue) for (const id of order.queue) working.add(id);
      }
    }
    return working;
  }

  // The most damaged finished building under 70% HP with no enemy soldier within 8 tiles of it gets the nearest free
  // villager (two for a Town Center or Castle), one building at a time, while we can pay for it. They go back to work after.
  function repairDamaged(done, vills, enemies) {
    if (vills.some(v => v.order.type === 'repair')) return;
    const danger = enemies.filter(e => e.kind === 'unit' && e.cls !== 'civ');
    const damaged = done.filter(b => b.hp < b.maxHp * 0.7 && canRepair(me, b.type)
      && !danger.some(e => distPoint(e.x, e.y, b) < 8));
    const target = damaged.sort((a, c) => a.hp / a.maxHp - c.hp / c.maxHp)[0];
    if (!target) return;
    const crew = target.type === 'town_center' || target.type === 'castle' ? 2 : 1;
    const lands = landsOf(target);
    const ids = nearestFirst(vills.filter(v => notBuildingOrRepairing(v) && !ferried.has(v.id) && lands.has(massOf(v))), target)
      .slice(0, crew).map(v => v.id);
    if (ids.length) cmd({ type: 'repair', ids, targetId: target.id });
  }

  function think() {
    if (game.result || me.defeated) return;
    if (game.players.length > 2 && game.players[enemyPid].defeated) {
      const next = nearestOpponent();
      if (next === undefined) return;
      enemyPid = next;
      enemyStart = map.starts[enemyPid];
      enemyMass = massOf(enemyStart);
      overSea = enemyMass !== homeMass;
      sweep[0] = enemyStart;
      bot.sweepIdx = 0;
      bot.flank = null;
      sentTo.clear();
      bot.beach = null;
      bot.staging = false;
      for (const [id, job] of ferry) if (job.wave) {
        job.dest = { ...enemyStart };
        if (job.stage === 'sail') cmd({ type: 'unload', transportId: id, x: job.dest.x, y: job.dest.y });
      }
    }
    const buildings = ownEntities('buildings'), done = buildings.filter(b => b.constructed);
    const tc = buildings.find(b => b.type === 'town_center' && b.constructed), anyBase = tc || done[0];
    const units = ownEntities('units'), vills = units.filter(u => u.type === 'villager');
    const army = units.filter(u => u.cls !== 'civ' && u.type !== 'king' && !u.naval), ships = units.filter(u => u.naval);
    const roundId = game.rules ? game.rules.id : 'conquest';
    if (!anyBase && !vills.length && !army.length) return;
    rebuildingTc = vills.length > 0 && !buildings.some(b => b.type === 'town_center');
    const home = homePoint = anyBase ? centerOf(anyBase) : (units[0] || map.starts[pid]);
    homeLand = massOf(home);
    // The home workforce (on the home island, not in a ferry job) and the villagers on another island.
    const workers = vills.filter(v => massOf(v) === homeLand && !ferried.has(v.id));
    const abroad = vills.filter(v => massOf(v) !== homeLand);
    const visible = game.visibleEntities(pid);
    const enemies = visible.filter(e => (game.players.length === 2 ? e.owner === enemyPid
      : e.owner != null && e.owner !== pid && !game.players[e.owner].defeated) && (e.kind === 'unit' || e.kind === 'building'));
    dangers = enemies.filter(e => e.kind === 'unit' && e.cls !== 'civ' && !e.naval);
    rememberBuildings(enemies);
    for (let i = 0; i < seenAt.length; i++) if (me.visible[i]) seenAt[i] = game.time;

    manageFoodStock(tc, done, vills, roundId);
    const ctx = { buildings, done, tc, units, vills, workers, abroad, army, ships, roundId, home, enemies };
    const macro = bot.macro = policy ? policy.plan(observation(ctx)) : null;
    flee(workers, home);
    saveQueues(done, enemies);
    if (macro) { learnedThink(macro, ctx); return; }
    trainVillagers(tc, vills, done);
    buildHouses(buildings, vills, home, roundId);
    const free = workers.filter(v => v.order.type !== 'build');
    if (roundId === 'kingdoms' && !buildings.some(b => b.type === 'castle') && ageIndex(me.age) >= ageIndex('medieval')) {
      tryBuild('castle', free, home);
    }
    buildBase(tc, buildings, vills, free, home, roundId);
    advanceAge(vills, roundId);
    buildGateBuildings(free, home, roundId);
    buildEraBuildings(tc, free, home, roundId);
    finishFoundations(buildings, vills);
    if (!bot.saving) repairDamaged(done, vills, enemies);
    if (!bot.saving) research(done);
    buildWonder(buildings, vills, free, home, roundId);

    const idle = workers.filter(v => v.order.type === 'idle' && !hiding(v));
    if (idle.length) assign(idle, workers, home, done);
    rebalanceForAgeUp(workers, home, done);
    bot.expeditionWanted = !!expeditionPlan(ctx);
    workAbroad(abroad, done);

    trainArmy(army, ships, vills, tc, done, enemies, roundId);
    orderArmy(army, enemies, home, roundId, buildings, vills);
    navy(ships, done, buildings, free, enemies, home, roundId, army);
  }

  // ---- a policy's macro decisions ----
  // The same steps as the scripted think, with the macro decisions taken from `macro`. Only sanity limits stay: what the
  // sim would refuse anyway, at most BUILD_CAP of a building, the tier's own peace rules (grace, attackAge) for waves.
  function learnedThink(macro, ctx) {
    const { buildings, done, tc, vills, workers, abroad, army, ships, roundId, home, enemies } = ctx;
    if (macro.villager && tc && tc.queue.length < 2) trainVillager(tc);
    const housesBuilding = buildings.filter(b => b.type === 'house' && !b.constructed).length;
    if (macro.house && vills.length && me.popCap < popLimit(me.age) && housesBuilding < (roundId === 'deathmatch' ? 3 : 1)) {
      tryBuild('house', vills, home);
    }
    const free = workers.filter(v => v.order.type !== 'build');
    // In the scripted order: the base, then the age-up (it gets the resources first), then the era's buildings.
    for (const type of BASE_BUILDS) if (macro[type]) learnedBuild(type, tc, buildings, vills, free, home);
    bot.saving = !!macro.save && ageIndex(me.age) < AGES.length - 1;
    if (macro.age && !ageUpProblem(game, pid)) cmd({ type: 'age' });
    for (const type of ERA_BUILDS) if (macro[type]) learnedBuild(type, tc, buildings, vills, free, home);
    if (tc) wallTowers(tc, free);
    finishFoundations(buildings, vills);
    if (!bot.saving) repairDamaged(done, vills, enemies);
    if (!bot.saving) research(done);
    if (macro.wonder) learnedBuild('wonder', tc, buildings, vills, free, home);
    staffWonder(buildings, free);
    learnedShares = macro.shares || null;
    const idle = workers.filter(v => v.order.type === 'idle' && !hiding(v));
    if (idle.length) assign(idle, workers, home, done);
    rebalanceForAgeUp(workers, home, done);
    bot.expeditionWanted = !!macro.expedition;
    workAbroad(abroad, done);
    if (macro.army) produceArmy(army, ships, vills, tc, done, macro.counter, roundId);
    orderArmy(army, enemies, home, roundId, buildings, vills, macro);
    navy(ships, done, buildings, free, enemies, home, roundId, army);
  }
  // Puts up one building of `type` where the scripted rules would; `gate` is the first missing building of the era.
  function learnedBuild(type, tc, buildings, vills, free, home) {
    if (type === 'gate') {
      const missing = ageBuildings(me.age).filter(t => buildingCount(t) < 1);
      if (missing.length) tryBuild(missing[0], free, home, Math.min(3, Math.floor(free.length / 4) || 1));
      return;
    }
    if (buildingCount(type) >= buildCap(type)) return;
    if (type === 'town_center') { if (!tc && vills.length) tryBuild(type, vills, home, Math.min(4, vills.length)); }
    else if (type === 'granary') placeGranary(free, home);
    else if (type === 'wonder') tryBuild(type, free, home, Math.min(10, free.length));
    else if (type !== 'tower' || tc) tryBuild(type, free, home);
  }
  const buildCap = type => type === 'tower' ? settings.towers + 1 : BUILD_CAP[type] ?? 1;

  // What the policy is shown each think: the bot's own lists and memory, and (for imitation) the scripted rules' intents.
  function observation(ctx) {
    let situationCache = null, intentsCache = null;
    const situationOf = () => situationCache ??= situation(ctx);
    return {
      game, pid, me, bot, settings, difficulty, ctx, overSea,
      get situation() { return situationOf(); },
      intents: () => intentsCache ??= teacherIntents(ctx, situationOf()),
    };
  }
  // Quantities the scripted rules and the policy's features both use, from the state at the start of the think.
  function situation(ctx) {
    const { buildings, done, tc, army, ships, vills, roundId, home } = ctx;
    const count = {};
    for (const b of buildings) count[b.type] = (count[b.type] || 0) + 1;
    const dm = roundId === 'deathmatch', rush = roundId === 'wonder';
    const roundCap = dm ? settings.dmArmy : settings.army;
    const armyCap = Math.min(roundCap, overSea && !ships.some(u => u.cargo) ? 6 : Infinity);
    const armyQueued = queuedUnits(done, unit => UNITS[unit].cls !== 'civ' && !UNITS[unit].naval);
    const ours = [...buildings.map(centerOf), ...vills];
    const threats = dangers.filter(e => sameLand(e, home) && (dist(e, home) < 14 || ours.some(o => dist(e, o) < 7)));
    const base = dm ? settings.dmWave : settings.wave, most = Math.floor(0.9 * roundCap);
    const sized = Math.min(Math.round(base * STRATEGIES[bot.strategy].size), Math.max(most, base));
    const needWave = rush ? 5 : Math.max(5, sized);
    const needTime = Math.max(settings.grace, rush ? 3600 : dm ? 9000 : settings.attackAt);
    const ready = game.time >= Math.max(needTime, bot.restUntil) && ageIndex(me.age) >= ageIndex(settings.attackAge)
      && (!overSea || hasFerry()) && !game.rules?.peaceful;
    const out = bot.party ? army.filter(u => bot.party.has(u.id)) : army, centre = out.length ? centreOf(out) : home;
    const foes = dangers.filter(e => dist(e, centre) < 12), near = out.filter(u => dist(u, centre) < 12);
    const killAt = me.kills !== bot.kills ? game.time : bot.killAt;
    // The wave's state, as updateWave judges it: half of it lost, losing the fight at hand, a raid that has stopped
    // getting kills.
    const halved = bot.waveActive && out.length * 2 < bot.waveSize;
    const losing = bot.waveActive && !bot.march && foes.length > 0
      && (power(foes) > 1.3 * power(near) || (halved && foes.length >= out.length));
    const stalled = bot.waveActive && game.time - bot.waveAt >= STRATEGIES[bot.strategy].retreat
      && game.time - killAt >= 1200;
    return {
      count, armyCap, roundCap, armyQueued, armyCount: army.length + armyQueued, threats, needWave, needTime, ready,
      out, centre, foes, near, halved, losing, stalled,
      aboard: unitsAboard(), killAt, villagerTarget: villagerTarget(),
      villagersQueued: queuedOfType(done, 'villager'), housesBuilding: buildings.filter(b => b.type === 'house' && !b.constructed).length,
      leavesTower: leavesAgeUp(BUILDINGS.tower.cost), tcQueue: tc ? tc.queue.length : 0,
      expedition: expeditionPlan(ctx), trip: expeditionState(),
    };
  }
  // The scripted rules' macro decisions for the state at the start of this think: the labels a learned policy imitates.
  // Each mirrors the condition at its place in think() (trainVillagers, buildHouses, buildBase, advanceAge, ...), with
  // the age a building needs added (tryBuild refuses it earlier). test/learned-bot.test.js checks they agree.
  function teacherIntents(ctx, sit) {
    const { tc, vills, army, roundId, enemies } = ctx;
    const age = ageIndex(me.age), n = type => sit.count[type] || 0, dm = roundId === 'deathmatch';
    const pre = !me.ageUp && age < AGES.length - 1
      && vills.length >= (roundId === 'wonder' ? 5 : Math.min(9, settings.villagers * 0.5));
    const problem = pre ? ageUpProblem(game, pid) : 'not now';
    // advanceAge runs before the era's buildings: an age-up it starts this think already counts for the Market.
    const save = pre && age === 0 && problem === 'resources', agingNow = !!me.ageUp || (pre && !problem);
    const required = ageBuildings(me.age), missing = required.filter(type => n(type) < 1);
    const dmProduction = dm && vills.length >= 5, plan = STRATEGIES[bot.strategy];
    const shares = vills.length < 12 || age === 0 ? EARLY_SHARE : SHARE;
    const builds = {
      town_center: !tc && !n('town_center') && vills.length > 0,
      barracks: (vills.length >= 5 && n('barracks') < 1) || (dmProduction && n('barracks') < 4)
        || (difficulty === 'hard' && vills.length >= 14 && n('barracks') < 2),
      storage_pit: vills.length >= 7 && n('storage_pit') < 1,
      granary: ((me.ageUp && age >= 1) || age >= 2) && n('granary') < 1 && roundId !== 'wonder',
      archery_range: age >= 1 && (n('archery_range') < 1 || (dmProduction && n('barracks') >= 4 && n('archery_range') < 2)),
      stable: age >= 1 && (n('stable') < 1
        || (dmProduction && n('barracks') >= 4 && n('archery_range') >= 2 && n('stable') < 2)),
      market: age >= 1 && n('market') < 1 && (agingNow || age >= 2),
      government_center: age >= 2 && n('government_center') < 1 && roundId !== 'wonder',
      tower: !!tc && n('tower') < settings.towers && sit.leavesTower,
      gate: (age >= ageIndex('iron') || (me.age === 'bronze' && roundId !== 'wonder')) && missing.length > 0
        && required.length - missing.length < ageUpNeed(me.age),
      castle: roundId === 'kingdoms' && age >= ageIndex('medieval') && !n('castle'),
      wonder: roundId === 'wonder' && age >= 2 && n('wonder') < 1 && vills.length >= 8,
    };
    for (const type of BUILD_INTENTS) {
      if (type !== 'gate' && ageIndex(BUILDINGS[type].age) > age) builds[type] = false;
    }
    return {
      villager: !!tc && !(bot.saving && vills.length >= 14) && vills.length + sit.villagersQueued < sit.villagerTarget
        && tc.queue.length < 2,
      house: me.popCap < popLimit(me.age) && me.pop + 3 >= me.popCap && sit.housesBuilding < (dm ? 3 : 1) && vills.length > 0,
      save,
      age: pre,
      army: !save && sit.armyCount < sit.armyCap && (vills.length >= settings.villagers * 0.6 || dm || roundId === 'wonder'),
      attack: army.length > 0 && !bot.waveActive && sit.ready && !sit.threats.length && army.length >= sit.needWave,
      retreat: army.length > 0 && bot.waveActive && !sit.aboard && !overSea && roundId !== 'wonder'
        && !!(sit.losing || (plan.retreat && (sit.stalled || sit.halved))),
      expedition: !!sit.expedition,
      ...builds,
      counter: dominantEnemyClass(enemies) || 'default',
      shares: dm ? { food: 0.5, wood: 0.5, gold: 0, stone: 0 } : { ...shares },
    };
  }

  // Enemy buildings (and Kings) we have seen, by id: where they stood, until we see the spot empty (or their side is out). A wave with
  // nothing in sight goes there before it sweeps the map blind, so a beaten side's last Dock or House is found in a
  // minute, not half an hour.
  const seenBuildings = bot.seenBuildings = new Map();
  function rememberBuildings(enemies) {
    const visible = me.visible;
    for (const e of enemies) {
      if (e.kind === 'building') {
        seenBuildings.set(e.id, { x: e.x, y: e.y, size: e.size, owner: e.owner, lands: landsOf(e), type: e.type });
      }
      // A King is the round's target (Regicide, Kingdom Conquest): where it was last seen, kept like a building.
      else if (e.type === 'king') {
        seenBuildings.set(e.id, { x: Math.floor(e.x), y: Math.floor(e.y), size: 1, owner: e.owner, lands: new Set([massOf(e)]), key: true });
      }
    }
    const inSight = new Set(enemies.map(e => e.id));
    for (const [id, seen] of seenBuildings) {
      const centre = Math.floor(seen.y + seen.size / 2) * mapSize + Math.floor(seen.x + seen.size / 2);
      if (game.players[seen.owner].defeated || (visible[centre] && !inSight.has(id))) {
        seenBuildings.delete(id);
        reachedFrom.delete(id);
      }
    }
  }

  // ---- staying alive ----
  // Enemy soldiers we can see (not ships, not the King): what villagers run from and the army turns on. Set every think.
  let dangers = [];
  const fled = new Map(); // villager id -> tick it last ran from an enemy soldier
  const dangerNear = (point, range) => dangers.some(e => dist(e, point) < range && sameLand(e, point));
  // Villagers flee nearby soldiers and abandon unsafe gather targets, including targets picked after a source runs out.
  // Builders of a tower stay. While the soldier is still about, villagers who fled stay out of the work rota (hiding).
  function flee(vills, home) {
    if (!dangers.length) return;
    const ids = [];
    for (const villager of vills) {
      const resource = villager.order.type === 'gather' && game.entities.get(villager.order.res);
      const unsafeJob = resource && dangerNear(centerOf(resource), 7);
      const threatened = dist(villager, home) > 6 && dangerNear(villager, 5);
      if (!unsafeJob && !threatened) continue;
      if (villager.order.type === 'move' && game.time - (fled.get(villager.id) ?? -Infinity) < 200) continue;
      const job = villager.order.type === 'build' ? game.entities.get(villager.order.target) : null;
      if (job?.type === 'tower') continue;
      fled.set(villager.id, game.time);
      ids.push(villager.id);
    }
    if (ids.length) cmd({ type: 'move', ids, x: home.x, y: home.y });
  }
  // A villager that ran in the last 30 s and still has an enemy soldier within 10 tiles waits before going back to work.
  const hiding = villager => game.time - (fled.get(villager.id) ?? -Infinity) < 600 && dangerNear(villager, 10);
  // A building under FALLING_HP of its HP with an enemy fighter (soldier, siege or warship) within 8 tiles of its edge
  // is about to fall, and what it is training would go down with it: the bot cancels its queue for the money back and
  // trains nothing there (`falling`, set every think) until it is repaired or the attackers are gone.
  const falling = new Set();
  function saveQueues(done, enemies) {
    falling.clear();
    const fighters = enemies.filter(e => e.kind === 'unit' && e.cls !== 'civ' && e.atk > 0);
    for (const building of done) {
      if (building.hp >= building.maxHp * FALLING_HP) continue;
      const centre = centerOf(building), reach = BUILDINGS[building.type].size / 2 + 8;
      if (!fighters.some(e => dist(e, centre) < reach)) continue;
      falling.add(building.id);
      for (let i = building.queue.length - 1; i >= 0; i--) cmd({ type: 'cancel', buildingId: building.id, index: i });
    }
  }

  // ---- economy and buildings ----
  function manageFoodStock(tc, done, vills, roundId) {
    const farm = done.find(b => b.type === 'farm');
    const woodSpare = { wood: BUILDINGS.farm.cost.wood * 3 };
    const reseed = canPay(woodSpare) && leavesAgeUp(woodSpare);
    if (farm && me.reseedFarms !== reseed) cmd({ type: 'reseedFarms', buildingId: farm.id, enabled: reseed });

    const market = done.find(b => b.type === 'market');
    if (!market || !tc || !canPay(MARKET_FOOD.cost) || !leavesAgeUp(MARKET_FOOD.cost)) return;
    const needsVillager = me.res.food < UNITS.villager.cost.food && me.pop < me.popCap
      && tc.queue.length < 2 && vills.length + queuedOfType(done, 'villager') < villagerTarget();
    const next = AGES[ageIndex(me.age) + 1], ageCost = next && !me.ageUp ? AGE_COST[next].cost : null;
    const foodShort = ageCost && ageCost.food - me.res.food;
    const needsAgeFood = foodShort > 0 && foodShort <= MARKET_FOOD.amount && ageUpProblem(game, pid) === 'resources'
      && vills.length >= (roundId === 'wonder' ? 5 : Math.min(9, settings.villagers * 0.5))
      && canAfford(me, { ...ageCost, food: 0, gold: ageCost.gold + MARKET_FOOD.cost.gold });
    if (needsVillager || needsAgeFood) cmd({ type: 'buyFood', buildingId: market.id });
  }

  function trainVillagers(tc, vills, done) {
    if (!tc || (bot.saving && vills.length >= 14)) return;
    const queued = queuedOfType(done, 'villager');
    if (vills.length + queued >= villagerTarget() || tc.queue.length >= 2) return;
    trainVillager(tc);
  }
  function trainVillager(tc) {
    if (falling.has(tc.id)) return;
    if (canAfford(me, UNITS.villager.cost) && me.pop < me.popCap) cmd({ type: 'train', buildingId: tc.id, unit: 'villager' });
  }
  function buildHouses(buildings, vills, home, roundId) {
    const housesBuilding = buildings.filter(b => b.type === 'house' && !b.constructed).length;
    const maxAtOnce = roundId === 'deathmatch' ? 3 : 1;
    if (me.popCap < popLimit(me.age) && me.pop + 3 >= me.popCap && housesBuilding < maxAtOnce && vills.length) {
      tryBuild('house', vills, home);
    }
  }
  function buildBase(tc, buildings, vills, free, home, roundId) {
    // A lost Town Center is rebuilt: it trains the villagers and no age-up happens without one.
    if (!tc && !buildings.some(b => b.type === 'town_center') && vills.length) {
      tryBuild('town_center', vills, home, Math.min(4, vills.length));
    }
    if (vills.length >= 5 && buildingCount('barracks') < 1) tryBuild('barracks', free, home);
    if (vills.length >= 7 && buildingCount('storage_pit') < 1) tryBuild('storage_pit', free, home);
    buildGranary(free, home, roundId);
    if (roundId === 'deathmatch' && vills.length >= 5) buildDeathMatchProduction(free, home);
    if (difficulty === 'hard' && vills.length >= 14 && buildingCount('barracks') < 2) tryBuild('barracks', free, home);
  }
  // A Granary by the nearest berries (within 12 tiles of home, else at home, where the Farms go) shortens food trips.
  // Not before the Bronze age-up is paid for: earlier it slows the climb by a minute or more.
  function buildGranary(free, home, roundId) {
    const bronzePaidFor = (me.ageUp && ageIndex(me.age) >= 1) || ageIndex(me.age) >= 2;
    if (!bronzePaidFor || buildingCount('granary') >= 1 || roundId === 'wonder') return;
    placeGranary(free, home);
  }
  function placeGranary(free, home) {
    const berries = game.knownResources(pid).filter(r => r.type === 'berry' && r.amount > 0 && dist(r, home) <= 12);
    const berry = nearestFirst(berries, home)[0];
    tryBuild('granary', free, berry || home);
  }
  // Death Match's rich start: mass production buildings instead of a slow economy.
  function buildDeathMatchProduction(free, home) {
    if (buildingCount('barracks') < 4) tryBuild('barracks', free, home);
    else if (ageIndex(me.age) >= 1 && buildingCount('archery_range') < 2) tryBuild('archery_range', free, home);
    else if (ageIndex(me.age) >= 1 && buildingCount('stable') < 2) tryBuild('stable', free, home);
  }
  // Starts the next age-up once there are enough villagers; in the Stone Age, short of resources, it saves for it.
  function advanceAge(vills, roundId) {
    bot.saving = false;
    if (me.ageUp || ageIndex(me.age) >= AGES.length - 1) return;
    if (vills.length < (roundId === 'wonder' ? 5 : Math.min(9, settings.villagers * 0.5))) return;
    const problem = ageUpProblem(game, pid);
    if (!problem) cmd({ type: 'age' });
    else if (problem === 'resources' && ageIndex(me.age) === 0) bot.saving = true;
  }
  // From Bronze on, build what the current era's gate needs (e.g. the Temple in Bronze, the Academy and Siege Workshop in
  // Iron); buildingCount() includes foundations, so no duplicates. The Wonder round stays in Bronze and saves for its Wonder.
  function buildGateBuildings(free, home, roundId) {
    if (ageIndex(me.age) < ageIndex('iron') && !(me.age === 'bronze' && roundId !== 'wonder')) return;
    const required = ageBuildings(me.age), missing = required.filter(type => buildingCount(type) < 1);
    if (!missing.length || required.length - missing.length >= ageUpNeed(me.age)) return;
    tryBuild(missing[0], free, home, Math.min(3, Math.floor(free.length / 4) || 1));
  }
  function buildEraBuildings(tc, free, home, roundId) {
    if (ageIndex(me.age) >= 1) {
      if (buildingCount('archery_range') < 1) tryBuild('archery_range', free, home);
      if (buildingCount('stable') < 1) tryBuild('stable', free, home);
      // The Market (Woodworking, Gold Mining) waits until the Bronze age-up is paid for, so it never slows that age-up.
      if (buildingCount('market') < 1 && (me.ageUp || ageIndex(me.age) >= 2)) tryBuild('market', free, home);
    }
    if (ageIndex(me.age) >= 2 && buildingCount('government_center') < 1 && roundId !== 'wonder') {
      tryBuild('government_center', free, home);
    }
    // Towers near the Town Center (tryBuild refuses before the Tool Age). buildingCount() includes foundations, so a lost
    // tower is rebuilt and a slow one is not doubled. After the age-up and the era's buildings above, and never out of
    // the next age-up.
    if (tc && buildingCount('tower') < settings.towers && leavesAgeUp(BUILDINGS.tower.cost)) tryBuild('tower', free, home);
    if (tc) wallTowers(tc, free);
  }
  // Research upgrades, economy first, then military (canPay respects the Wonder reserve).
  function research(done) {
    for (const building of done) {
      if (building.research) continue;
      for (const techId of RESEARCH_PREF) {
        if (!canResearch(techId, building, done)) continue;
        if (cmd({ type: 'research', buildingId: building.id, tech: techId })) break;
      }
    }
  }
  function canResearch(techId, building, done) {
    const tech = TECHS[techId];
    if (tech.building !== building.type || me.techs.has(techId) || ageIndex(me.age) < ageIndex(tech.age)) return false;
    if (tech.requires && !me.techs.has(tech.requires)) return false;
    if (done.some(b => b.research && b.research.tech === techId)) return false; // another building already on it
    return canPay(tech.cost) && !(ageFirst() && !leavesAgeUp(tech.cost));
  }
  function buildWonder(buildings, vills, free, home, roundId) {
    if (roundId !== 'wonder') return;
    if (ageIndex(me.age) >= 2 && buildingCount('wonder') < 1 && vills.length >= 8) {
      tryBuild('wonder', free, home, Math.min(10, free.length));
    }
    staffWonder(buildings, free);
  }
  // Everyone helps build the Wonder.
  function staffWonder(buildings, free) {
    const wonder = buildings.find(b => b.type === 'wonder' && !b.constructed);
    if (!wonder) return;
    const helpers = free.filter(v => v.order.type !== 'build').slice(0, 12).map(v => v.id);
    if (helpers.length) cmd({ type: 'construct', ids: helpers, targetId: wonder.id });
  }
  // A resource piling up while the next age-up waits on another -> every 10 s move one of its gatherers to the shortfall
  // (gold first, then food, stone, wood), keeping a fifth of the villagers on wood. A pile is 400 over what the age-up
  // takes of it. Without this a bot sits on thousands of food in the late eras while the gold for the age-up never comes.
  // With the Town Center lost (rebuildingTc) the age-up waits for a new one, so its cost comes first: else villagers
  // left on gold sat on thousands of it with no wood for the new Town Center, for the rest of the match.
  function rebalanceForAgeUp(vills, home, done) {
    const nextAge = AGES[ageIndex(me.age) + 1];
    const ageCost = rebuildingTc ? BUILDINGS.town_center.cost : nextAge && !me.ageUp ? AGE_COST[nextAge].cost : null;
    if (!ageCost || game.time - (bot.shiftedAt ?? -Infinity) < 200) return;
    const gatherersOf = kind => vills.filter(v => v.order.type === 'gather' && v.order.kind === kind);
    const dry = expeditionState().dry; // nothing at home to send them to: that kind comes by expedition
    const short = SHORTFALL_ORDER.find(kind => me.res[kind] < ageCost[kind] && !dry[kind]);
    if (!short) return;
    const surplus = SURPLUS_ORDER.find(kind => kind !== short && me.res[kind] - (ageCost[kind] || 0) > 400
      && gatherersOf(kind).length > (kind === 'wood' ? vills.length * 0.2 : 0));
    if (!surplus) return;
    bot.shiftedAt = game.time;
    assign([gatherersOf(surplus)[0]], vills, home, done, short);
  }

  // ---- military production ----
  function trainArmy(army, ships, vills, tc, done, enemies, roundId) {
    // Across the sea nobody can land before they have a Transport Ship: until ours is out, keep a small home guard and
    // put the rest into reaching the Dock's age (a full army would only wait on the beach).
    const { armyCap, armyCount } = armyLimits(army, ships, done, roundId);
    if (bot.saving || armyCount >= armyCap) return;
    if (!(vills.length >= settings.villagers * 0.6 || roundId === 'deathmatch' || roundId === 'wonder')) return;
    produceArmy(army, ships, vills, tc, done, dominantEnemyClass(enemies), roundId); // counter-pick against what we can see
  }
  function armyLimits(army, ships, done, roundId) {
    const roundCap = roundId === 'deathmatch' ? settings.dmArmy : settings.army;
    const armyCap = Math.min(roundCap, overSea && !ships.some(u => u.cargo) ? 6 : Infinity);
    return { armyCap, armyCount: army.length + queuedUnits(done, unit => UNITS[unit].cls !== 'civ' && !UNITS[unit].naval) };
  }
  // Trains soldiers at every production building with room, the best unit against enemyClass first.
  function produceArmy(army, ships, vills, tc, done, enemyClass, roundId) {
    const { armyCap, armyCount } = armyLimits(army, ships, done, roundId);
    // Villagers lost (killed, or never trained for want of room): soldiers leave the last few places for their
    // replacements (every place they need once Houses can add no more), so a full army never stops the Town Center
    // putting the economy back.
    const missing = Math.max(0, tc ? villagerTarget() - vills.length - queuedOfType(done, 'villager') : 0);
    const room = me.popCap - (me.popCap >= popLimit(me.age) ? missing : Math.min(3, missing));
    for (const { building, unit } of productionPicks(done, enemyClass, roundId)) {
      if (me.pop >= room) break;
      if (shouldTrain(unit, army, done, armyCount, armyCap)) cmd({ type: 'train', buildingId: building.id, unit });
    }
  }
  // Each production building with room in its queue and its best unit to train. Buildings whose pick ranks higher go
  // first, so the best siege takes the two siege places (a Castle's Trebuchet before a Government Center's Catapult) and
  // the best unit gets the resources when they run short.
  function productionPicks(done, enemyClass, roundId) {
    const pref = PREF[enemyClass] || PREF.default, maxQueue = roundId === 'deathmatch' ? 4 : 2;
    return done.filter(b => b.type !== 'town_center' && b.type !== 'dock' && b.queue.length < maxQueue && !falling.has(b.id))
      .map(b => ({ building: b, unit: bestUnit(BUILDINGS[b.type].trains || [], enemyClass) }))
      .filter(pick => pick.unit)
      .sort((a, c) => pref.indexOf(a.unit) - pref.indexOf(c.unit));
  }
  function shouldTrain(unit, army, done, armyCount, armyCap) {
    const spec = UNITS[unit];
    if (!canPay(spec.cost) || me.pop >= me.popCap) return false;
    if (ageFirst() && armyCount >= armyCap / 2 && !leavesAgeUp(spec.cost)) return false;
    // A pair of scouts is plenty, and so are two siege units.
    if (unit === 'scout' && army.filter(a => a.type === 'scout').length + queuedOfType(done, 'scout') >= 2) return false;
    if (spec.cls === 'siege'
      && army.filter(a => a.cls === 'siege').length + queuedUnits(done, type => UNITS[type].cls === 'siege') >= 2) return false;
    return true;
  }
  function dominantEnemyClass(enemies) {
    const counts = {};
    for (const e of enemies) {
      if (e.kind === 'unit' && e.cls && e.cls !== 'civ' && !e.naval) counts[e.cls] = (counts[e.cls] || 0) + 1;
    }
    let best = null, bestCount = 0;
    for (const cls in counts) if (counts[cls] > bestCount) { bestCount = counts[cls]; best = cls; }
    return best;
  }
  function bestUnit(trains, enemyClass) {
    const pref = PREF[enemyClass] || PREF.default;
    const known = pref.filter(unit => trains.includes(unit) && ageIndex(UNITS[unit].age) <= ageIndex(me.age));
    if (!known.length) return null;
    const affordable = known.filter(unit => canPay(UNITS[unit].cost)); // prefer the best unit we can actually pay for right now
    const choices = affordable.length ? affordable : known; // none affordable: the caller's canPay check skips this building
    const siege = choices.find(unit => SIEGE.includes(unit));
    if (siege && game.time % 3 === 0) return siege;
    return choices.find(unit => !SIEGE.includes(unit)) || siege;
  }

  // ---- the navy: a Dock in the home bay, Fishing Ships, and a small fleet that patrols to the enemy's bay ----
  // Dock spots, nearest home first: every 3x3 block of deep water against the shore, beside ground we can walk to from our
  // start, on our side of the map and within 30 tiles of it, on open water (not a pond: see bigWater). Fixed terrain, so
  // worked out once; canPlace is checked when used.
  let dockSpots = null;
  const isWater = (x, y) => map.tiles[y * mapSize + x] === WATER;
  const isReachable = (x, y) => !!reach[y * mapSize + x];
  function findDockSpots() {
    const own = map.starts[pid], spots = [], open = bigWater(map);
    for (let y = 1; y < mapSize - 4; y++) for (let x = 1; x < mapSize - 4; x++) {
      const centre = { x: x + 1.5, y: y + 1.5 }, d = dist(centre, own);
      if (d > 30 || d >= dist(centre, enemyStart) || !open[(y + 1) * mapSize + x + 1]) continue;
      if (isWaterBlock(x, y) && isShore(x, y)) spots.push({ x, y, d });
    }
    return spots.sort((a, b) => a.d - b.d);
  }
  function isWaterBlock(x, y) {
    for (let j = y; j < y + 3; j++) for (let i = x; i < x + 3; i++) if (!isWater(i, j)) return false;
    return true;
  }
  // True when the tiles touching the 3x3 block at (x, y) include ground we can walk to and open water.
  function isShore(x, y) {
    let land = false, sea = false;
    for (let k = 0; k < 3; k++) {
      land ||= isReachable(x + k, y - 1) || isReachable(x + k, y + 3) || isReachable(x - 1, y + k) || isReachable(x + 3, y + k);
      sea ||= isWater(x + k, y - 1) || isWater(x + k, y + 3) || isWater(x - 1, y + k) || isWater(x + 3, y + k);
    }
    return land && sea;
  }
  function navy(ships, done, buildings, free, enemies, home, roundId, army) {
    if (ageIndex(me.age) < ageIndex(BUILDINGS.dock.age) || roundId === 'wonder') return; // the Wonder round saves for its Wonder
    const docks = done.filter(b => b.type === 'dock');
    if (!buildings.some(b => b.type === 'dock')) buildDock(free);
    if (!docks.length) return;
    const dock = docks[0];
    const fishers = ships.filter(u => u.type === 'fishing_ship'), fleet = ships.filter(u => u.cls === 'ship');
    const transports = ships.filter(u => u.cargo);
    // Transport Ships, first in the Dock's queue, when there is somewhere to go that soldiers can't walk to.
    const relicsAcross = roundId === 'relics' && [...game.relics.values()].some(r => massOf(r) !== homeMass);
    const needFerries = overSea || relicsAcross || bot.expeditionWanted;
    if (needFerries && transports.length + queuedOfType(done, 'transport_ship') < settings.transports) {
      trainAtDock(dock, 'transport_ship', transports.length > 0); // the first is never held back: no wave goes without
    }
    ferryWork(transports, army, home, roundId);
    fish(dock, done, fishers);
    trainWarships(dock, done, fleet, transports, enemies, needFerries);
    commandFleet(dock, fleet, enemies);
  }
  // Trains `unit` at the Dock when its queue has room and we can pay and house it (with `reserve`, climbing first: out of
  // what the next age-up leaves, so ships sunk and rebuilt again and again can't eat the wood it and its buildings need).
  function trainAtDock(dock, unit, reserve = true) {
    if (dock.queue.length >= 2 || falling.has(dock.id) || ageIndex(me.age) < ageIndex(UNITS[unit].age)) return;
    const cost = UNITS[unit].cost;
    if (canPay(cost) && (!reserve || !ageFirst() || leavesAgeUp(cost)) && me.pop < me.popCap) {
      cmd({ type: 'train', buildingId: dock.id, unit });
    }
  }
  // Across the sea the Dock comes first; otherwise it waits for spare villagers and never comes out of the next age-up.
  function buildDock(free) {
    const cost = BUILDINGS.dock.cost;
    if (!(overSea || (!bot.saving && free.length >= 6 && leavesAgeUp(cost))) || !canPay(cost)) return;
    dockSpots ??= findDockSpots();
    const spot = dockSpots.find(p => canPlace(game, pid, 'dock', p.x, p.y));
    const builder = spot && nearestFirst(free.filter(u => u.order.type !== 'repair'), spot)[0];
    if (builder) cmd({ type: 'build', ids: [builder.id], building: 'dock', x: spot.x, y: spot.y });
    else if (!spot && dockSpots.length && game.time - (bot.dockScout ?? -Infinity) > 1200) scoutBay(free);
  }
  // The bay is still unexplored: walk a villager over.
  function scoutBay(free) {
    const bay = dockSpots[0], scout = nearestFirst(free, bay)[0];
    if (!scout || game.players[pid].explored[(bay.y + 1) * mapSize + bay.x + 1]) return;
    bot.dockScout = game.time;
    cmd({ type: 'move', ids: [scout.id], x: bay.x + 1.5, y: bay.y + 1.5 });
  }
  // Fishing Ships: train up to `fishers`, and send idle ones to the nearest fish we know of.
  function fish(dock, done, fishers) {
    const shoals = game.knownResources(pid).filter(r => r.type === 'fish' && r.amount > 0);
    if (ageIndex(me.age) >= ageIndex(UNITS.fishing_ship.age) && shoals.length
      && fishers.length + queuedOfType(done, 'fishing_ship') < settings.fishers) trainAtDock(dock, 'fishing_ship');
    for (const ship of fishers) {
      if (ship.order.type !== 'idle') continue;
      const shoal = nearestFirst(shoals, ship)[0];
      if (shoal) cmd({ type: 'gather', ids: [ship.id], resourceId: shoal.id });
    }
  }
  // Warships: the newest we can build, up to `fleet` (two more once enemy ships show up), never out of the next age-up
  // (climbing first), and only once the ferries we need are out, unless enemy ships are about: they sink every ferry
  // that sails without an escort.
  function trainWarships(dock, done, fleet, transports, enemies, needFerries) {
    const enemyShips = enemies.filter(e => e.kind === 'unit' && e.naval), want = settings.fleet + (enemyShips.length ? 2 : 0);
    const newest = SHIPS.find(type => ageIndex(UNITS[type].age) <= ageIndex(me.age));
    if (!newest || bot.saving || transports.length < (needFerries && !enemyShips.length ? settings.transports : 0)) return;
    if (fleet.length + SHIPS.reduce((sum, type) => sum + queuedOfType(done, type), 0) >= want || dock.queue.length >= 2) return;
    if (falling.has(dock.id)) return;
    trainAtDock(dock, newest);
  }
  // Idle warships take the nearest target they can reach (enemy ships first), else, while a land wave is on, sail to the
  // enemy's bay (the mirror of our Dock) and back to our Dock in turn.
  function commandFleet(dock, fleet, enemies) {
    const targets = enemies.filter(e => (e.kind === 'unit' || e.constructed) && fleet.length && canHit(game, fleet[0], e));
    for (const ship of fleet) {
      if (ship.order.type !== 'idle') continue;
      const target = nearestFirst(targets.filter(e => e.naval), ship)[0] || nearestFirst(targets, ship)[0];
      if (target && dist(target, ship) < 30) { cmd({ type: 'attack', ids: [ship.id], targetId: target.id }); continue; }
      if (bot.waveActive) patrol(ship, dock);
    }
  }
  // Ship id -> the leg (0 to the enemy's bay, 1 home) it is on, and the leg it was last sent on.
  const fleetLeg = new Map(), sentLeg = new Map();
  function patrol(ship, dock) {
    const centre = centerOf(dock);
    const legs = [nearestOpen(game, mapSize - centre.x, mapSize - centre.y, true), nearestOpen(game, centre.x, centre.y, true)];
    const leg = fleetLeg.get(ship.id) ?? 0, to = legs[leg];
    if (!to) return;
    // There (or stuck short of it): turn round.
    const nextLeg = dist(ship, to) < 5 || sentLeg.get(ship.id) === leg ? 1 - leg : leg;
    fleetLeg.set(ship.id, nextLeg);
    const next = legs[nextLeg];
    if (cmd({ type: 'move', ids: [ship.id], x: next.x, y: next.y })) sentLeg.set(ship.id, nextLeg);
  }

  // Ferries. Each Transport Ship takes one job at a time: bring relic carriers stranded on another island home; take a
  // squad to an island with loose relics nobody of ours is on; or, while a land wave is on and the enemy is across the
  // sea, take the soldiers waiting at home to the enemy's shore. A job loads (the passengers board; the transport comes to
  // the shore nearest them), sails (unloads at the shore nearest the destination) and ends once the hold is empty. It is
  // dropped if nobody ends up aboard, and a hold that won't unload where it was sent is unloaded at home.
  // Transport id -> its job; the ids of the units in a job (orderArmy leaves them be).
  const ferry = bot.ferry = new Map(), ferried = new Set();
  function ferryWork(transports, army, home, roundId) {
    for (const id of ferry.keys()) if (!transports.some(t => t.id === id)) ferry.delete(id);
    ferried.clear();
    for (const job of ferry.values()) for (const id of job.ids) ferried.add(id);
    for (const transport of transports) {
      const job = ferry.get(transport.id);
      if (!job && transport.cargo.length) takeStrays(transport, home);
      else if (!job) startFerryJob(transport, army, home, roundId);
      else if (job.stage === 'load') loadFerry(transport, job);
      else sailFerry(transport, job, home);
    }
  }
  // Passengers with no job (a stray who boarded late): take them where the soldiers are going.
  function takeStrays(transport, home) {
    const target = bot.waveActive && overSea ? waveDest() : null;
    const dest = !target ? { x: home.x, y: home.y } : { ...(target === enemyStart && bot.beach ? bot.beach : target) };
    const job = { stage: 'sail', ids: [...transport.cargo], dest, since: game.time, tries: 0 };
    ferry.set(transport.id, job);
    cmd({ type: 'unload', transportId: transport.id, x: job.dest.x, y: job.dest.y });
  }
  function startFerryJob(transport, army, home, roundId) {
    const plan = planFerryJob(transport, army, home, roundId);
    if (!plan?.units.length) return;
    const units = plan.units.slice(0, UNITS.transport_ship.carries - transport.cargo.length);
    const job = { stage: 'load', ids: units.map(u => u.id), dest: { x: plan.dest.x, y: plan.dest.y }, relic: plan.relic,
      wave: plan.wave, expedition: !!plan.expedition, since: game.time, tries: 0 };
    ferry.set(transport.id, job);
    for (const id of job.ids) ferried.add(id);
    cmd({ type: 'board', ids: job.ids, transportId: transport.id });
  }
  // Who an idle transport should carry where: relic carriers home, else a squad to a loose relic across the sea, else
  // (during a wave) the soldiers waiting at home to the enemy. Null when there is nothing to do.
  function planFerryJob(transport, army, home, roundId) {
    const capacity = UNITS.transport_ship.carries;
    const free = army.filter(u => !ferried.has(u.id) && !escorts.has(u.id) && u.order.type === 'idle');
    const carriers = free.filter(u => u.relic !== null && massOf(u) !== homeMass);
    const loose = roundId === 'relics' && looseRelicAcross(army);
    let waiting = free.filter(u => u.relic === null && massOf(u) === homeMass);
    if (roundId === 'kingdoms') {
      // Inherited armies can be on any conquered island. Pick one shore at a time so passengers don't call
      // their transport back and forth between different islands while it loads.
      const stranded = free.filter(u => u.relic === null && massOf(u) !== enemyMass);
      const pickup = nearestFirst(stranded, transport)[0];
      waiting = pickup ? stranded.filter(u => sameLand(u, pickup)) : [];
    }
    if (carriers.length) return { units: carriers.slice(0, capacity), dest: home, relic: null, wave: false };
    // Villagers abroad with nothing left to do there, or in danger, come home with their escort; then a new crew may set
    // out.
    const homeward = ownEntities('units').filter(u => !u.naval && homebound.has(u.id) && !ferried.has(u.id)
      && massOf(u) >= 0 && massOf(u) !== homeLand);
    if (homeward.length) {
      const first = nearestFirst(homeward, transport)[0];
      return { units: homeward.filter(u => sameLand(u, first)).slice(0, capacity), dest: home, relic: null, wave: false };
    }
    const crew = bot.expeditionWanted && expeditionCrew(transport);
    if (crew) return crew;
    if (loose && waiting.length) {
      const squad = nearestFirst(waiting.filter(u => u.cls !== 'siege'), transport).slice(0, Math.min(capacity, 5));
      return { units: squad, dest: loose, relic: loose.id, wave: false };
    }
    // Capture the Relics is won with relics: while our soldiers across the sea fetch or hold one, the transports stay
    // for them instead of carrying a wave.
    const relicWork = roundId === 'relics' && army.some(u => massOf(u) !== homeLand && (u.relic !== null || u.order.type === 'relic'));
    if (bot.waveActive && overSea && !relicWork) {
      // Only the wave's own soldiers sail (bot.party), from wherever they wait, one land at a time (the nearest), to
      // waveDest; a boatload at a time, or the last few of them left on that land.
      // Hunting on another island (dest not the enemy's start), they are fetched from any land but that one.
      const target = waveDest(), hunting = target !== enemyStart, dest = hunting ? target : bot.beach || enemyStart;
      const destLand = massOf(dest);
      const pool = (hunting ? free.filter(u => u.relic === null && massOf(u) !== destLand) : waiting)
        .filter(u => !bot.party || bot.party.has(u.id));
      const first = nearestFirst(pool, transport)[0], goers = first ? pool.filter(u => sameLand(u, first)) : [];
      const left = bot.party
        ? army.filter(u => bot.party.has(u.id) && !ferried.has(u.id) && sameLand(u, goers[0] || home)).length : Infinity;
      if (goers.length && goers.length >= Math.min(4, capacity, left)) {
        return { units: nearestFirst(goers, transport).slice(0, capacity), dest, relic: null, wave: true };
      }
    }
    return null;
  }
  // A loose relic on another land mass with no free-handed soldier of ours on it and no ferry job already going for it.
  function looseRelicAcross(army) {
    return [...game.relics.values()].find(r => r.holder === null && r.stored === null && massOf(r) !== homeMass
      && !army.some(u => sameLand(u, r) && u.relic === null) && ![...ferry.values()].some(job => job.relic === r.id));
  }
  function loadFerry(transport, job) {
    const alive = job.ids.map(id => game.entities.get(id)).filter(u => u && !u.dead);
    const aboard = alive.filter(u => u.aboard === transport.id);
    const coming = alive.filter(u => !u.aboard && u.order.type === 'board' && u.order.target === transport.id);
    // 45 s from the first one aboard, not from the job's start: a transport sailing in from across the map used to leave
    // with the one passenger who had made it aboard by then.
    if (aboard.length) job.boardedAt ??= game.time;
    const tookTooLong = aboard.length && game.time - job.boardedAt > 900;
    if (aboard.length && ((!coming.length && !convoyStillLoading(transport, job)) || tookTooLong)) {
      setSail(transport, job, aboard, coming);
    } else if (!coming.length || game.time - job.since > 2400) ferry.delete(transport.id);
  }
  // A wave sails as one convoy: a loaded transport waits for the others still taking on soldiers.
  function convoyStillLoading(transport, job) {
    if (!job.wave) return false;
    for (const [id, other] of ferry) {
      if (id !== transport.id && other.wave && other.stage === 'load' && other.ids.some(isBoarding)) return true;
    }
    return false;
  }
  const isBoarding = id => {
    const unit = game.entities.get(id);
    return unit && !unit.dead && !unit.aboard && unit.order.type === 'board';
  };
  // Everyone who is coming is aboard (or they took too long): sail; the late ones stay behind for the next trip.
  function setSail(transport, job, aboard, coming) {
    job.ids = aboard.map(u => u.id);
    job.stage = 'sail';
    job.since = game.time;
    if (job.wave) bot.sailedAt = game.time;
    cmd({ type: 'unload', transportId: transport.id, x: job.dest.x, y: job.dest.y });
    for (const u of coming) cmd({ type: 'move', ids: [u.id], x: u.x, y: u.y });
  }
  function sailFerry(transport, job, home) {
    if (!transport.cargo.length) { ferry.delete(transport.id); return; } // all ashore
    if (transport.order.type !== 'idle') return;
    // The unload stopped short: try again, then bring them home.
    if (++job.tries > 3) job.dest = { x: home.x, y: home.y };
    cmd({ type: 'unload', transportId: transport.id, x: job.dest.x, y: job.dest.y });
  }

  // ---- expeditions (see EXPEDITION_KINDS) ----
  // The land masses no player starts on and big enough to be worth the trip, each with its tiles and the tile nearest
  // its middle. Fixed terrain, worked out once.
  const neutralLands = (() => {
    const starts = new Set(map.starts.map(massOf)), byId = new Map();
    for (let i = 0; i < mass.length; i++) {
      if (mass[i] < 0 || starts.has(mass[i])) continue;
      if (!byId.has(mass[i])) byId.set(mass[i], []);
      byId.get(mass[i]).push(i);
    }
    return [...byId].filter(([, tiles]) => tiles.length >= NEUTRAL_LAND).map(([id, tiles]) => {
      const tile = i => ({ x: i % mapSize + 0.5, y: Math.floor(i / mapSize) + 0.5 });
      const mid = tiles.reduce((sum, i) => ({ x: sum.x + tile(i).x / tiles.length, y: sum.y + tile(i).y / tiles.length }),
        { x: 0, y: 0 });
      return { id, tiles, centre: nearestFirst(tiles.map(tile), mid)[0] };
    });
  })();
  const neutralLand = id => neutralLands.find(land => land.id === id);
  // Share of a land mass's tiles explored, worked out at most every 10 s.
  const landTiles = new Map(), explorations = new Map();
  for (let i = 0; i < mass.length; i++) if (mass[i] >= 0) (landTiles.get(mass[i]) || landTiles.set(mass[i], []).get(mass[i])).push(i);
  function exploredShare(land) {
    const cached = explorations.get(land);
    if (cached && game.time - cached.at < 200) return cached.share;
    const tiles = landTiles.get(land) || [];
    const share = tiles.length ? tiles.reduce((sum, i) => sum + me.explored[i], 0) / tiles.length : 1;
    explorations.set(land, { at: game.time, share });
    return share;
  }
  const homebound = new Set(); // villagers abroad who are to be ferried home
  // What the home island still gives and what lies across the sea, once per think: dry (kind -> the home island can no
  // longer give it), piles (kind -> the nearest known pile of it on a neutral island, out of danger), unexplored (the
  // nearest neutral island still mostly unexplored), out (villagers abroad) and underway (a crew of three or more abroad,
  // or one on its way).
  let tripState = null;
  function expeditionState() {
    if (tripState && tripState.at === game.time) return tripState;
    const known = game.knownResources(pid), state = { at: game.time, dry: {}, piles: {}, unexplored: null, out: 0, underway: false };
    for (const kind of EXPEDITION_KINDS) {
      state.dry[kind] = homeDry(kind, known);
      state.piles[kind] = neutralLands.length ? nearestFirst(known.filter(r => RES_KIND[r.type] === kind && r.amount > 0
        && neutralLand(massOf(r)) && !dangerNear(r, 8)), homePoint)[0] || null : null;
    }
    state.unexplored = nearestFirst(neutralLands.filter(land => exploredShare(land.id) < 0.5).map(land => land.centre),
      homePoint)[0] || null;
    state.out = ownEntities('units').filter(u => u.type === 'villager' && massOf(u) !== homeLand).length;
    state.underway = state.out >= 3 || [...ferry.values()].some(job => job.expedition); // fewer: a crew tops them up
    return tripState = state;
  }
  // The home island can no longer give `kind`: it is explored (DRY_EXPLORED of it; before that its villagers go and
  // look), no known pile of it is on our land, no Mine of it is going up or has ore left, and none could be placed and
  // paid for now. On a Rivers map the home land is the whole map and is never that explored.
  function homeDry(kind, known) {
    if (exploredShare(homeLand) < DRY_EXPLORED) return false;
    if (known.some(r => RES_KIND[r.type] === kind && r.type !== 'fish' && r.amount > 0 && massOf(r) === homeLand)) return false;
    for (const b of ownEntities('buildings')) {
      if (b.type === 'mine' && b.gatherType === kind && (!b.constructed || b.amount > 0)) return false;
    }
    return !(ageIndex(me.age) >= ageIndex(BUILDINGS.mine.age) && canAfford(me, BUILDINGS.mine.cost) && mineSpot(kind, homePoint));
  }
  // Where a crew would go now: the first dry kind with a known pile abroad, else any dry kind to an unexplored island.
  // `needed` keeps to the kinds the next age-up is short of (the scripted rule); null when there is nowhere to go.
  function expeditionTarget(needed) {
    if (!neutralLands.length || ageIndex(me.age) < ageIndex(UNITS.transport_ship.age)) return null;
    const state = expeditionState(), next = AGES[ageIndex(me.age) + 1], ageCost = next ? AGE_COST[next].cost : {};
    const kinds = EXPEDITION_KINDS.filter(kind => state.dry[kind]
      && (!needed || me.res[kind] < (ageCost[kind] || 0) + EXPEDITION_MARGIN));
    const kind = kinds.find(k => state.piles[k]);
    if (kind) return { kind, target: state.piles[kind] };
    return kinds.length && state.unexplored ? { kind: kinds[0], target: state.unexplored } : null;
  }
  // The scripted rules' decision: an expedition is wanted (the `expedition` intent) when there are villagers to spare
  // and the next age-up is short of a kind the home island can no longer give and some island across the sea may have.
  function expeditionPlan(ctx) {
    if (ctx.roundId === 'wonder' || ctx.vills.length < EXPEDITION_MIN) return null;
    return expeditionTarget(true);
  }
  // A ferry job for a new crew, when fewer than three villagers are abroad, none is on its way and the last crew set out
  // EXPEDITION_REST ago: three to six of the home villagers at work (not building) nearest the transport, to the target. They take the Storage Pit's wood
  // with them in the stockpile, so none sets out without it.
  function expeditionCrew(transport) {
    const state = expeditionState();
    if (state.underway || game.time - (bot.expeditionAt ?? -Infinity) < EXPEDITION_REST) return null;
    const plan = expeditionTarget(false);
    if (!plan || !canAfford(me, BUILDINGS.storage_pit.cost)) return null;
    const vills = ownEntities('units').filter(u => u.type === 'villager');
    const guards = nearestFirst(ownArmy().filter(u => massOf(u) === homeLand && !ferried.has(u.id) && !escorts.has(u.id)
      && u.relic === null && u.cls !== 'siege' && (u.order.type === 'idle' || u.order.type === 'move')
      && !(bot.waveActive && (!bot.party || bot.party.has(u.id)))), transport).slice(0, ESCORT);
    bot.escortShort = guards.length < ESCORT_MIN; // the crew waits for its escort
    if (bot.escortShort) return null;
    const size = Math.min(6, UNITS.transport_ship.carries - guards.length, Math.max(3, Math.round(vills.length / 6)));
    const crew = nearestFirst(vills.filter(v => massOf(v) === homeLand && !ferried.has(v.id) && !hiding(v)
      && (v.order.type === 'gather' || v.order.type === 'idle' || v.order.type === 'move')), transport).slice(0, size);
    if (crew.length < 3) return null;
    for (const guard of guards) escorts.add(guard.id);
    bot.expeditionAt = game.time;
    bot.expeditionKind = plan.kind;
    bot.expeditions = (bot.expeditions || 0) + 1;
    return { units: [...crew, ...guards], dest: plan.target, relic: null, wave: false, expedition: true };
  }
  // The soldiers escorting a crew (see ESCORT): out of the waves while they are on it.
  const escorts = bot.escorts = new Set();
  // Abroad, each escort soldier goes for the nearest enemy soldier within ESCORT_RANGE of the crew on its island, else
  // stays within a few tiles of the crew; with no crew left there it is homebound, and once home it is back in the army.
  function guardCrews(abroad) {
    for (const id of escorts) {
      const soldier = game.entities.get(id);
      if (!soldier || soldier.dead) { escorts.delete(id); homebound.delete(id); continue; }
      if (soldier.aboard || ferried.has(id)) continue;
      const land = massOf(soldier);
      if (land === homeLand) { escorts.delete(id); homebound.delete(id); continue; }
      const crew = abroad.filter(v => massOf(v) === land && !homebound.has(v.id));
      if (!crew.length) { homebound.add(id); continue; }
      const centre = centreOf(crew);
      const threat = nearestFirst(dangers.filter(e => massOf(e) === land && dist(e, centre) < ESCORT_RANGE), soldier)[0];
      if (threat) {
        if (soldier.order.type !== 'attack' || soldier.order.target !== threat.id) {
          cmd({ type: 'attack', ids: [id], targetId: threat.id });
        }
      } else if (soldier.order.type === 'idle' && dist(soldier, centre) > 5) cmd({ type: 'move', ids: [id], x: centre.x, y: centre.y });
    }
  }
  // Whether the escort on a villager's island outguns the enemy soldiers near it (then it keeps working).
  function guarded(villager) {
    const land = massOf(villager), near = dangers.filter(e => massOf(e) === land && dist(e, villager) < ESCORT_RANGE);
    const guards = [...escorts].map(id => game.entities.get(id)).filter(u => u && !u.dead && !u.aboard && massOf(u) === land);
    return guards.length > 0 && power(guards) >= power(near);
  }
  // Villagers on another island (an expedition's crew, or inherited in Kingdom Conquest): idle ones gather the island's
  // gold, stone or wood (the expedition's kind first), putting up a Storage Pit by it first; with nothing known there they
  // look round the island's unexplored ground; with nothing left at all, or enemy soldiers at hand that outgun their
  // escort, they are homebound and a ferry takes them home (planFerryJob), with their escort.
  function workAbroad(abroad, done) {
    for (const id of homebound) {
      const unit = game.entities.get(id);
      if (!unit || unit.dead || (!unit.aboard && massOf(unit) === homeLand)) homebound.delete(id);
    }
    for (const villager of abroad) if (dangerNear(villager, 6) && !guarded(villager)) homebound.add(villager.id);
    guardCrews(abroad);
    if (!abroad.length) return;
    const known = game.knownResources(pid).filter(r => r.type !== 'fish' && r.amount > 0 && !dangerNear(r, 7));
    const kinds = [...new Set([bot.expeditionKind, 'gold', 'stone', 'wood'].filter(Boolean))];
    for (const villager of abroad) {
      if (homebound.has(villager.id) || ferried.has(villager.id) || villager.order.type !== 'idle') continue;
      const here = known.filter(r => sameLand(r, villager));
      let kind = null, target = null;
      for (const k of kinds) {
        target = nearestFirst(here.filter(r => RES_KIND[r.type] === k), villager)[0];
        if (target) { kind = k; break; }
      }
      if (target) {
        if (!buildDropsiteBy(villager, kind, target, done)) cmd({ type: 'gather', ids: [villager.id], resourceId: target.id });
        continue;
      }
      const spot = unexploredSpot(neutralLand(massOf(villager)), villager);
      if (spot) cmd({ type: 'move', ids: [villager.id], x: spot.x, y: spot.y });
      else homebound.add(villager.id);
    }
  }
  // The unexplored tile of `land` nearest `from`, or null (land is null off the neutral islands).
  function unexploredSpot(land, from) {
    if (!land) return null;
    let best = null, bestDistance = Infinity;
    for (const i of land.tiles) {
      if (me.explored[i]) continue;
      const x = i % mapSize + 0.5, y = Math.floor(i / mapSize) + 0.5, d = Math.hypot(x - from.x, y - from.y);
      if (d < bestDistance) { best = { x, y }; bestDistance = d; }
    }
    return best;
  }

  // ---- gathering ----
  // Distance from `point` to the nearest finished building that takes `kind` (Infinity when there is none).
  function dropsiteDistance(kind, point, done) {
    let best = Infinity;
    for (const building of done) {
      const drops = BUILDINGS[building.type].drops;
      if (drops && drops.includes(kind)) best = Math.min(best, distPoint(point.x, point.y, building));
    }
    return best;
  }
  // Top-left of the first 2x2 Mine spot on an ore patch of this kind, trying patches nearest `home` first. Only patches
  // in our own half (nearer our start than the enemy's), and only spots with a tile on or around them we can walk to:
  // a foundation nobody can reach would block every later Mine of that kind.
  function mineSpot(kind, home) {
    const own = map.starts[pid];
    const patches = [...game.patches.values()].filter(p => p.kind === kind && p.reserve > 0)
      .map(patch => ({ patch, centre: patchCentre(patch) }))
      .filter(({ centre }) => dist(centre, own) < dist(centre, enemyStart))
      .map(({ patch, centre }) => ({ patch, distance: dist(centre, home) }))
      .sort((a, b) => a.distance - b.distance);
    for (const { patch } of patches) {
      for (const i of patch.tiles) {
        const x = i % mapSize, y = (i / mapSize) | 0;
        if (touchesReachable(x, y) && canPlace(game, pid, 'mine', x, y)) return { x, y };
      }
    }
    return null;
  }
  function patchCentre(patch) {
    const count = patch.tiles.length;
    let x = 0, y = 0;
    for (const i of patch.tiles) {
      x += (i % mapSize + 0.5) / count;
      y += (((i / mapSize) | 0) + 0.5) / count;
    }
    return { x, y };
  }
  // True when a 2x2 spot at (x, y) or a tile round it is ground we can walk to.
  function touchesReachable(x, y) {
    for (let j = y - 1; j <= y + 2; j++) for (let i = x - 1; i <= x + 2; i++) {
      if (i >= 0 && j >= 0 && i < mapSize && j < mapSize && reach[j * mapSize + i]) return true;
    }
    return false;
  }
  // The policy's split of the villagers between the resources this think (null: the scripted SHARE / EARLY_SHARE).
  let learnedShares = null;
  // Sends idle villagers to work. force: the resource kind to send them to instead of the one furthest below its share.
  function assign(idle, vills, home, done, force) {
    const gatherers = { food: 0, wood: 0, gold: 0, stone: 0 };
    for (const v of vills) if (v.order.type === 'gather') gatherers[v.order.kind]++;
    // nothing across the sea, nor where enemy soldiers are
    const known = game.knownResources(pid).filter(r => sameLand(r, home) && !dangerNear(r, 7));
    const shares = learnedShares || (vills.length < 12 || ageIndex(me.age) === 0 ? EARLY_SHARE : SHARE);
    const total = vills.length || 1, dry = expeditionState().dry;
    for (const villager of idle) {
      const kind = force || neediestKind(gatherers, shares, total, dry);
      putToWork(villager, kind, gatherers, known, vills, home, done);
    }
  }
  // The resource kind furthest below its share of the villagers (no gold or stone in Death Match), leaving out the kinds
  // the home island can no longer give (`dry`): a villager sent to one only walked about looking for it.
  function neediestKind(gatherers, shares, total, dry = {}) {
    let kind = 'wood', bestDeficit = -Infinity;
    for (const k of RESOURCES) {
      if (game.rules && game.rules.id === 'deathmatch' && (k === 'gold' || k === 'stone')) continue;
      if (dry[k]) continue;
      const deficit = shares[k] * total - gatherers[k];
      if (deficit > bestDeficit) { bestDeficit = deficit; kind = k; }
    }
    return kind;
  }
  function putToWork(villager, kind, gatherers, known, vills, home, done) {
    let target = closestResource(kind, villager, known, done);
    if (kind === 'food' && (!target || dist(target, home) > 12)) { // prefer farms once natural food is far away
      const farms = done.filter(b => b.gatherType === 'food' && b.amount > 0);
      const nearestFarm = nearestFirst(farms, villager)[0];
      if (nearestFarm && farms.length * 2 > gatherers.food) target = nearestFarm;
      else if (me.res.wood >= 60 && tryBuild('farm', [villager], home)) { gatherers.food++; return; }
    }
    if ((kind === 'gold' || kind === 'stone') && (!target || dist(target, home) > 16)) { // piles gone or far: dig a Mine
      const mines = done.filter(b => b.type === 'mine' && b.gatherType === kind && b.amount > 0);
      if (mines.length) target = leastWorkedMine(mines, vills);
      else if (startMine(villager, kind, home)) { gatherers[kind]++; return; }
    }
    if (!target) { exploreFor(villager, kind, gatherers, home); return; }
    if (buildDropsiteBy(villager, kind, target, done)) return;
    if (cmd({ type: 'gather', ids: [villager.id], resourceId: target.id })) gatherers[kind]++;
  }
  // Count the trip to the dropsite and the relative time to gather a load of food. Finish active carcasses when close.
  function closestResource(kind, villager, known, done) {
    let best = null, bestScore = Infinity;
    for (const resource of known) {
      if (RES_KIND[resource.type] === kind && resource.type !== 'fish' && resource.amount > 0) {
        const animal = ANIMAL_FOOD[resource.type];
        const work = kind === 'food' ? 14 / (animal?.rate ?? 1) - (resource.carcass ? 2 : 0) : 0;
        const score = dist(resource, villager) + 1.5 * Math.min(dropsiteDistance(kind, resource, done), 25) + work;
        if (score < bestScore) { bestScore = score; best = resource; }
      }
    }
    return best;
  }
  // Spread out: the first Mine with fewer than 4 gatherers, else the least worked.
  function leastWorkedMine(mines, vills) {
    const load = m => vills.filter(u => u.order.type === 'gather' && u.order.res === m.id).length;
    return mines.find(m => load(m) < 4) || mines.reduce((a, b) => load(b) < load(a) ? b : a);
  }
  // A new Mine of this kind, when the age allows one, none is already going up and we can pay for it.
  function startMine(villager, kind, home) {
    if (ageIndex(me.age) < ageIndex(BUILDINGS.mine.age)) return false;
    if (ownEntities('buildings').some(b => b.type === 'mine' && !b.constructed && b.gatherType === kind)) return false;
    if (!canPay(BUILDINGS.mine.cost)) return false;
    const spot = mineSpot(kind, home);
    return !!spot && cmd({ type: 'build', ids: [villager.id], building: 'mine', x: spot.x, y: spot.y });
  }
  // None of this kind explored yet (trees can start just outside the explored radius): walk out and look, each trip a
  // step further round a widening spiral.
  function exploreFor(villager, kind, gatherers, home) {
    if (kind !== 'wood') gatherers[kind] = 99; // the rest of this batch picks another kind
    const angle = bot.scout * 2.4, radius = Math.min(30, 12 + 2 * Math.floor(bot.scout++ / 6));
    const clamp = v => Math.min(mapSize - 1, Math.max(0, v));
    const goal = {
      x: Math.round(clamp(home.x + radius * Math.cos(angle))),
      y: Math.round(clamp(home.y + radius * Math.sin(angle))),
    };
    const waypoint = nearestReachable(map, reach, goal);
    cmd({ type: 'move', ids: [villager.id], x: waypoint.x + 0.5, y: waypoint.y + 0.5 });
  }
  // Far from any dropsite: build one by the resource first (true when the villager went to build it).
  function buildDropsiteBy(villager, kind, target, done) {
    if (!((target.kind === 'resource' || target.type === 'mine') && dropsiteDistance(kind, target, done) > 10)) return false;
    const type = kind === 'food' ? 'granary' : 'storage_pit', spot = spotNear(type, target, false);
    if (!spot || ownEntities('buildings').some(b => !b.constructed && b.type === type)) return false;
    if (!canAfford(me, BUILDINGS[type].cost)) return false;
    return cmd({ type: 'build', ids: [villager.id], building: type, x: spot.x, y: spot.y });
  }

  // ---- military orders ----
  function orderArmy(army, enemies, home, roundId, buildings, vills, macro = null) {
    army = army.filter(u => !escorts.has(u.id)); // an expedition's escort answers to guardCrews
    if (!army.length) return;
    let idle = army.filter(u => u.order.type === 'idle'); // taken before the relic runners get their orders
    if (roundId === 'relics') sendRelicRunners(army);
    const defending = defendHome(army, idle, home, buildings, vills);
    leash(army, home, buildings, vills);
    if (defending) idle = idle.filter(u => !defending.has(u.id));
    if (!updateWave(army, roundId, home, !!defending, macro)) return;
    const party = bot.party ? army.filter(u => bot.party.has(u.id)) : army, out = party.length ? party : army;
    const centre = centreOf(out);
    if (bot.march && marching(out, enemies, centre)) return;
    if (bot.staging && stageAshore(out)) return;
    const targetFor = waveTargets(enemies, roundId, centre);
    const onTower = siegeOnTowers(out, enemies);
    const flanking = flankMoves(idle);
    let advanced = false;
    const hunts = new Map(), lost = new Set(); // remembered building id -> the soldiers sent to look for it; ids given up
    const searches = { groups: new Map(), picked: [] }; // search spot -> the soldiers sent there; the spots picked
    const searchLand = overSea ? massOf(waveDest()) : null; // over the sea only the wave's island is searched
    for (const soldier of idle) {
      if (soldier.relic !== null || onTower.has(soldier.id) || ferried.has(soldier.id) || flanking.has(soldier.id)) continue;
      if (bot.party && !bot.party.has(soldier.id)) continue; // the home guard
      const target = targetFor(soldier);
      if (target) cmd({ type: 'attack', ids: [soldier.id], targetId: target.id });
      else if (hunt(soldier, hunts, lost)) continue;
      else if (!overSea || massOf(soldier) === searchLand) {
        if (!search(soldier, searches) && massOf(soldier) === enemyMass) advanced = sweepOn(soldier, advanced);
      }
      // else over the sea, off the wave's island: wait for a transport
    }
    for (const [i, ids] of searches.groups) {
      const x = i % mapSize + 0.5, y = Math.floor(i / mapSize) + 0.5;
      if (cmd({ type: 'move', ids, x, y })) for (const id of ids) searchedBy.set(id, i);
      else seenAt[i] = game.time; // no way there: count it as looked at
    }
    for (const id of lost) seenBuildings.delete(id);
    for (const [id, ids] of hunts) {
      const seen = seenBuildings.get(id);
      const spot = seen && nearestOpen(game, seen.x + seen.size / 2, seen.y + seen.size / 2, false);
      if (spot && cmd({ type: 'move', ids, x: spot.x, y: spot.y })) for (const unitId of ids) huntedBy.set(unitId, id);
      else seenBuildings.delete(id);
    }
  }
  // ---- searching (see SEARCH_STEP) ----
  // The tick each tile was last in sight (-1: never), and per land mass the spots a search may go to: every SEARCH_STEP-th
  // tile each way that is not deep water.
  const seenAt = bot.seenAt = new Int32Array(mapSize * mapSize).fill(-1), searchSpots = new Map();
  for (let y = SEARCH_STEP >> 1; y < mapSize; y += SEARCH_STEP) for (let x = SEARCH_STEP >> 1; x < mapSize; x += SEARCH_STEP) {
    const i = y * mapSize + x;
    if (mass[i] < 0) continue;
    if (!searchSpots.has(mass[i])) searchSpots.set(mass[i], []);
    searchSpots.get(mass[i]).push(i);
  }
  const staleness = i => seenAt[i] < 0 ? game.time + 36000 : game.time - seenAt[i];
  const searchedBy = new Map(); // soldier id -> the spot it was last sent to search
  // Sends an idle soldier to search (see SEARCH_STEP): the spot on its land seen longest ago, less 40 ticks a tile of
  // the way there, and kept apart from the spots already picked this think unless three soldiers share one (they go
  // together). The enemy's base comes first while it is unseen (it is where a wave is going anyway). A soldier idle again short of its spot, with the spot still unseen, could not get there: that spot counts
  // as looked at. False when everything on its land was seen lately.
  function search(soldier, searches) {
    const last = searchedBy.get(soldier.id);
    if (last !== undefined && staleness(last) >= SEARCH_FRESH) seenAt[last] = game.time;
    let best = -1, bestScore = -Infinity;
    for (const i of searchSpots.get(massOf(soldier)) || []) {
      const stale = staleness(i);
      if (stale < SEARCH_FRESH) continue;
      const x = i % mapSize + 0.5, y = Math.floor(i / mapSize) + 0.5;
      let score = stale - 40 * Math.hypot(x - soldier.x, y - soldier.y);
      if (Math.hypot(x - enemyStart.x, y - enemyStart.y) < 10) score += 30000;
      for (const p of searches.picked) {
        if (p.i !== i && Math.hypot(p.x - x, p.y - y) < 10) score -= 6000;
        else if (p.i === i && searches.groups.get(i).length >= 3) score -= 6000;
      }
      if (score > bestScore) { bestScore = score; best = i; }
    }
    if (best < 0) return false;
    if (!searches.groups.has(best)) {
      searches.groups.set(best, []);
      searches.picked.push({ i: best, x: best % mapSize + 0.5, y: Math.floor(best / mapSize) + 0.5 });
    }
    searches.groups.get(best).push(soldier.id);
    return true;
  }
  // ---- landing over the sea (see BEACH_RANGE) ----
  // Per land mass, its coastal tiles: land beside deep water, where a transport can put soldiers ashore.
  const coasts = new Map();
  for (let i = 0; i < mass.length; i++) {
    if (mass[i] < 0) continue;
    const x = i % mapSize, y = Math.floor(i / mapSize);
    const wet = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < mapSize && ny < mapSize && map.tiles[ny * mapSize + nx] === WATER;
    });
    if (wet) (coasts.get(mass[i]) || coasts.set(mass[i], []).get(mass[i])).push(i);
  }
  // The beachhead for a wave over the sea, or null when the enemy island has no coast that fits.
  function findBeach() {
    const towers = [...seenBuildings.values()].filter(b => b.type === 'tower');
    let best = null, bestScore = Infinity;
    for (const i of coasts.get(enemyMass) || []) {
      const x = i % mapSize, y = Math.floor(i / mapSize), d = Math.hypot(x + 0.5 - enemyStart.x, y + 0.5 - enemyStart.y);
      if (d < BEACH_RANGE[0] || d > BEACH_RANGE[1] || game.occAt(x, y)) continue;
      if (towers.some(t => Math.hypot(t.x + t.size / 2 - x - 0.5, t.y + t.size / 2 - y - 0.5) < BEACH_CLEAR)) continue;
      const score = 3 * Math.abs(d - BEACH_BEST) + Math.hypot(x - homePoint.x, y - homePoint.y);
      if (score < bestScore) { bestScore = score; best = { x, y }; }
    }
    return best;
  }
  // While the wave gathers at its beachhead: idle soldiers ashore walk to it, and true is returned (no attack orders).
  // It ends (false, and bot.stormAt is set) once none of the party is still to come, STAGE_WAIT after the first landed,
  // or when enemy soldiers come at those ashore; or at once when the wave is hunting on another island instead.
  function stageAshore(out) {
    const beachLand = massOf(bot.beach);
    if (waveDest() !== enemyStart || beachLand !== enemyMass) { bot.staging = false; return false; }
    let sailing = 0;
    for (const unit of game.units.values()) if (unit.owner === pid && unit.aboard && bot.party?.has(unit.id)) sailing++;
    const ashore = out.filter(u => massOf(u) === beachLand), behind = out.length - ashore.length + sailing;
    if (ashore.length) bot.stageFrom ??= game.time;
    const centre = ashore.length ? centreOf(ashore) : bot.beach;
    const contact = ashore.length > 0 && dangers.some(e => massOf(e) === beachLand && dist(e, centre) < 10);
    if (contact || (ashore.length && !behind) || (bot.stageFrom !== null && game.time - bot.stageFrom > STAGE_WAIT)) {
      bot.staging = false;
      bot.stormAt = game.time;
      return false;
    }
    const strays = ashore.filter(u => u.order.type === 'idle' && dist(u, bot.beach) > 4);
    if (strays.length) cmd({ type: 'move', ids: strays.map(u => u.id), x: bot.beach.x + 0.5, y: bot.beach.y + 0.5 });
    return true;
  }

  // Where an over-sea wave sails (see SEARCH_FRESH): the enemy's start while its island may still hold something; else
  // the nearest island (not ours) with an enemy building we remember, or the one with the spot unseen longest.
  function waveDest() {
    const remembered = [...seenBuildings.values()];
    const oldest = land => Math.max(0, ...(searchSpots.get(land) || []).map(staleness));
    if (!overSea || remembered.some(b => b.lands.has(enemyMass)) || oldest(enemyMass) >= SEARCH_FRESH) return enemyStart;
    const there = remembered.filter(b => [...b.lands].some(land => land !== homeLand && land !== enemyMass));
    if (there.length) {
      const seen = nearestFirst(there.map(b => ({ x: b.x + b.size / 2, y: b.y + b.size / 2 })), homePoint)[0];
      return { x: Math.floor(seen.x), y: Math.floor(seen.y) };
    }
    let best = null, bestStale = SEARCH_FRESH - 1;
    for (const [land, spots] of searchSpots) {
      if (land === homeLand || land === enemyMass) continue;
      for (const i of spots) if (staleness(i) > bestStale) { bestStale = staleness(i); best = i; }
    }
    return best === null ? enemyStart : { x: best % mapSize, y: Math.floor(best / mapSize) };
  }

  // Nothing in sight on a soldier's land: the remembered enemy building nearest it that it can reach. A soldier idle again
  // after being sent to one that is still unseen did not get there: that one is given up (`lost`; the sweep finds it).
  const huntedBy = new Map(); // soldier id -> the remembered building it was last sent to
  function hunt(soldier, hunts, lost) {
    const land = massOf(soldier);
    let best = null, bestDistance = Infinity;
    for (const [id, seen] of seenBuildings) {
      if (!seen.lands.has(land) || lost.has(id)) continue;
      if (huntedBy.get(soldier.id) === id) { lost.add(id); continue; }
      // The enemy King's last place comes before any building.
      const d = Math.hypot(seen.x + seen.size / 2 - soldier.x, seen.y + seen.size / 2 - soldier.y) - (seen.key ? 1000 : 0);
      if (d < bestDistance) { best = id; bestDistance = d; }
    }
    if (best === null) return false;
    if (!hunts.has(best)) hunts.set(best, []);
    hunts.get(best).push(soldier.id);
    return true;
  }
  // Relics: send the nearest free soldier to each loose relic (idle or mid-wave), one per relic.
  function sendRelicRunners(army) {
    const assigned = new Set(army.filter(a => a.order.type === 'relic').map(a => a.order.relic));
    for (const relic of game.relics.values()) {
      if (relic.holder !== null || relic.stored !== null || assigned.has(relic.id)) continue;
      const candidates = army.filter(a => a.relic === null && a.cls !== 'siege' && a.order.type !== 'relic'
        && sameLand(a, relic));
      const runner = nearestFirst(candidates, relic)[0];
      if (runner && dist(runner, relic) < 40) {
        cmd({ type: 'relic', ids: [runner.id], relicId: relic.id });
        assigned.add(relic.id);
      }
    }
  }
  const centreOf = units => ({
    x: units.reduce((sum, u) => sum + u.x, 0) / units.length,
    y: units.reduce((sum, u) => sum + u.y, 0) / units.length,
  });
  // Enemy soldiers on our land within 14 tiles of home, or within 7 of one of our buildings or villagers (ships are the
  // towers' and the fleet's). The soldiers who are home (idle ones not out on a wave, within 25 tiles of home) take on
  // the threat nearest each of them. A big attack (as many soldiers as our wave has left, and at least 4) calls the wave
  // home to fight: we keep the base before we take theirs. Returns the ids sent, or null when nothing threatens us.
  function defendHome(army, idle, home, buildings, vills) {
    const ours = [...buildings.map(centerOf), ...vills];
    const threats = dangers.filter(e => sameLand(e, home)
      && (dist(e, home) < 14 || ours.some(o => dist(e, o) < 7)));
    if (!threats.length) return null;
    const out = bot.waveActive ? (bot.party ? army.filter(u => bot.party.has(u.id)) : army) : [];
    const away = out.filter(u => dist(u, home) >= 25);
    const recall = bot.waveActive && !overSea && away.length && threats.length >= Math.max(4, away.length);
    if (recall) endWave(home, 1200, false);
    const defenders = (recall ? army : idle).filter(u => sameLand(u, home) && u.relic === null && u.order.type !== 'relic'
      && !ferried.has(u.id) && (recall || !bot.waveActive || !out.includes(u) || dist(u, home) < 25));
    const sent = new Set();
    for (const soldier of defenders) {
      const threat = nearestFirst(threats, soldier)[0];
      if (cmd({ type: 'attack', ids: [soldier.id], targetId: threat.id })) sent.add(soldier.id);
    }
    return sent;
  }
  // Soldiers not on a wave who are past LEASH tiles from home walk back when they are idle off our ground, or chasing
  // something that is off it (see LEASH). retreat() leaves relic carriers, ferried soldiers and other islands alone.
  function leash(army, home, buildings, vills) {
    const ours = [...buildings.map(centerOf), ...vills];
    const ourGround = p => dist(p, home) < 14 || ours.some(o => dist(p, o) < 7);
    const back = army.filter(u => {
      if (bot.waveActive && (!bot.party || bot.party.has(u.id))) return false; // the wave's own soldiers
      if (dist(u, home) <= LEASH) return false;
      if (u.order.type === 'idle') return !ourGround(u);
      const target = u.order.type === 'attack' ? game.entities.get(u.order.target) : null;
      return !!target && !ourGround(target);
    });
    retreat(back, home);
  }
  // Ends the wave: the soldiers out on it walk home (when `walk`), no new wave for `rest` ticks, and the next plan is drawn.
  function endWave(home, rest, walk = true) {
    if (walk) retreat(bot.party ? [...game.units.values()].filter(u => bot.party.has(u.id) && !u.dead) : ownArmy(), home);
    if (rest) bot.restUntil = Math.max(bot.restUntil, game.time + rest);
    bot.waveActive = false;
    bot.flank = null;
    bot.party = null;
    bot.march = null;
    huntedBy.clear();
    searchedBy.clear();
    bot.beach = null;
    bot.staging = false;
    bot.strategy = nextStrategy(bot.strategy);
  }
  const ownArmy = () => ownEntities('units').filter(u => u.cls !== 'civ' && u.type !== 'king' && !u.naval);
  // Before a wave attacks it forms up: first at a rally point a few tiles out from home towards the enemy, then at a
  // staging point short of the enemy base, each time as one group move, going on when four in five are there (or after a
  // minute). Running into enemy soldiers or a tower on the way ends the march there and then: they fight.
  function startMarch(home) {
    const dx = enemyStart.x - home.x, dy = enemyStart.y - home.y, len = Math.hypot(dx, dy) || 1;
    const along = k => nearestReachable(map, reach, { x: Math.round(home.x + dx * k / len), y: Math.round(home.y + dy * k / len) });
    const points = [along(9)];
    if (len > 40) points.push(along(len - 22));
    bot.march = { points, stage: -1, since: game.time };
  }
  // True while the wave is still forming up (orderArmy gives no attack orders meanwhile).
  function marching(out, enemies, centre) {
    const march = bot.march;
    const contact = enemies.some(e => (e.kind === 'unit' && e.cls !== 'civ' && !e.naval && dist(e, centre) < 10)
      || (e.type === 'tower' && e.constructed && distPoint(centre.x, centre.y, e) < 11));
    if (contact) { bot.march = null; return false; }
    const walkers = out.filter(u => u.relic === null && u.order.type !== 'relic' && !ferried.has(u.id) && massOf(u) === homeMass);
    const point = march.points[march.stage];
    const near = Math.max(5, Math.sqrt(walkers.length) + 3);
    const formed = point && walkers.filter(u => dist(u, point) < near).length >= walkers.length * 0.8;
    if (march.stage < 0 || formed || game.time - march.since > 1200) {
      march.stage++;
      march.since = game.time;
      const next = march.points[march.stage];
      if (!next) {
        bot.march = null;
        bot.waveSize = out.length; // the army that actually goes in
        if (STRATEGIES[bot.strategy].flank) startFlank(out);
        return false;
      }
      if (walkers.length) cmd({ type: 'move', ids: walkers.map(u => u.id), x: next.x + 0.5, y: next.y + 0.5 });
      return true;
    }
    // Soldiers who fell idle short of the point (a blocked tile, or a fight they finished) catch up.
    const late = walkers.filter(u => u.order.type === 'idle' && dist(u, point) >= near);
    if (late.length) cmd({ type: 'move', ids: late.map(u => u.id), x: point.x + 0.5, y: point.y + 0.5 });
    return true;
  }
  // Rough fighting strength of a group: hit points times attack, summed.
  const power = units => units.reduce((sum, u) => sum + u.hp * Math.max(1, u.atk || 0), 0);
  // Starts a wave once the army is big enough for the plan (and the round's time and our age allow it, and nobody is
  // attacking us), ends it when the army is nearly gone, when it is losing (the enemy soldiers around it clearly
  // stronger, or half of it lost and they at least as many) or a raid pulls back, and then picks the next wave's plan.
  // Returns whether a wave is on.
  // macro: a policy's decisions (attack, retreat) in place of the scripted ones; it keeps the tier's peace rules, and
  // starts no wave while bot.holdFire is set (the adaptive pacer sets it when the bot is well ahead of its band).
  function updateWave(army, roundId, home, defending, macro = null) {
    const rush = roundId === 'wonder'; // contest the Wonder while it is being built
    // Death Match: whoever attacks piecemeal loses to defenders, so wait for a big army (bigger for harder bots)
    const base = roundId === 'deathmatch' ? settings.dmWave : settings.wave;
    const most = Math.floor(0.9 * (roundId === 'deathmatch' ? settings.dmArmy : settings.army)); // a size it can reach
    const sized = Math.min(Math.round(base * STRATEGIES[bot.strategy].size), Math.max(most, base));
    const needWave = rush ? 5 : Math.max(5, sized);
    const needTime = Math.max(settings.grace, rush ? 3600 : roundId === 'deathmatch' ? 9000 : settings.attackAt);
    const ready = game.time >= Math.max(needTime, bot.restUntil) && ageIndex(me.age) >= ageIndex(settings.attackAge)
      && (!overSea || hasFerry()) && !game.rules?.peaceful;
    const start = macro
      ? macro.attack && !bot.holdFire && army.length >= 5 && game.time >= Math.max(settings.grace, bot.restUntil)
        && ageIndex(me.age) >= ageIndex(settings.attackAge) && (!overSea || hasFerry()) && !game.rules?.peaceful
      : ready && !defending && army.length >= needWave;
    if (!bot.waveActive && start) {
      bot.waveActive = true;
      bot.waveAt = game.time;
      bot.waveSize = army.length;
      bot.landedAt = bot.sailedAt = bot.stageFrom = bot.stormAt = null;
      // Gathering ashore only pays when the wave needs more than one trip.
      const lift = UNITS.transport_ship.carries * ownEntities('units').filter(u => u.cargo).length;
      bot.beach = overSea && !rush && army.length > lift ? findBeach() : null;
      bot.staging = !!bot.beach;
      bot.waves.push(bot.strategy);
      // A raid's party, and over the sea every wave: only the soldiers that set out go (the ferries carry only them);
      // soldiers trained meanwhile stay home for the next wave.
      if (STRATEGIES[bot.strategy].party || overSea) bot.party = new Set(army.map(u => u.id));
      if (!overSea && !rush) startMarch(home); // a pincer's flank splits off once the march is over
      else if (STRATEGIES[bot.strategy].flank && !overSea) startFlank(army);
    }
    if (me.kills !== bot.kills) { bot.kills = me.kills; bot.killAt = game.time; }
    if (!bot.waveActive) return false;
    const plan = STRATEGIES[bot.strategy], aboard = unitsAboard();
    const out = bot.party ? army.filter(u => bot.party.has(u.id)) : army;
    const stalled = game.time - bot.waveAt >= plan.retreat && game.time - bot.killAt >= 1200;
    const centre = out.length ? centreOf(out) : home;
    const foes = dangers.filter(e => dist(e, centre) < 12), ours = out.filter(u => dist(u, centre) < 12);
    const losing = !bot.march && foes.length
      && (power(foes) > 1.3 * power(ours) || (out.length * 2 < bot.waveSize && foes.length >= out.length));
    const pullBack = !aboard && !overSea && !rush
      && (macro ? !!macro.retreat : losing || (plan.retreat && (stalled || out.length * 2 < bot.waveSize)));
    if (pullBack) endWave(home, 1200); // a minute to regroup
    else if (overSea && overSeaWaveOver(out)) endWave(home, 1200, false); // those ashore fight on where they are
    else if (army.length + aboard < 3) endWave(home, 0, false); // a wave at sea is still a wave
    return bot.waveActive;
  }
  // An over-sea wave is over (see OVERSEA_LAND): out is the soldiers that set out, not aboard.
  function overSeaWaveOver(out) {
    let sailing = 0;
    for (const unit of game.units.values()) if (unit.owner === pid && unit.aboard && bot.party?.has(unit.id)) sailing++;
    const ashore = out.some(u => massOf(u) !== homeLand);
    if (ashore && bot.landedAt === null) bot.landedAt = game.time;
    if (3 * (out.length + sailing) < bot.waveSize) return true;
    if (!ashore && !sailing) return game.time - Math.max(bot.waveAt, bot.sailedAt ?? -Infinity) > OVERSEA_LAND;
    // Counted from the attack, not the landing, when the wave gathered at a beachhead first.
    return ashore && game.time - Math.max(bot.landedAt, bot.stormAt ?? 0) >= OVERSEA_STALL && game.time - bot.killAt >= OVERSEA_STALL;
  }
  // Whether we have a Transport Ship: over the sea no wave sets out without one.
  function hasFerry() {
    for (const unit of game.units.values()) if (unit.owner === pid && unit.cargo && !unit.dead) return true;
    return false;
  }
  // Everyone on the home land walks back home in one group move (relic carriers keep going).
  function retreat(army, home) {
    if (!army.length) return;
    const ids = army.filter(u => u.relic === null && u.order.type !== 'relic' && !ferried.has(u.id) && sameLand(u, home)
      && dist(u, home) > 8).map(u => u.id);
    if (ids.length) cmd({ type: 'move', ids, x: home.x, y: home.y });
  }
  // Pincer: every other soldier (siege stays with the main body) is told off to a point beside the enemy base, on a
  // side picked at random, and joins the fight from there.
  function startFlank(army) {
    const from = map.starts[pid], dx = enemyStart.x - from.x, dy = enemyStart.y - from.y, len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len, side = plans.int(2) ? 1 : -1;
    const clamp = v => Math.min(mapSize - 2, Math.max(1, Math.round(v)));
    const goal = { x: clamp(enemyStart.x - 10 * ux - 16 * side * uy), y: clamp(enemyStart.y - 10 * uy + 16 * side * ux) };
    const point = nearestReachable(map, reach, goal);
    const ids = new Set(army.filter(u => u.cls !== 'siege').filter((u, i) => i % 2 === 1).map(u => u.id));
    bot.flank = { x: point.x, y: point.y, ids, sent: new Set() };
  }
  // Moves the idle flank soldiers still on their way to the flank point there, as one group. A flank soldier idle at
  // the point, or idle again after being sent (arrived, or the move failed), joins the wave. Returns the ids sent.
  function flankMoves(idle) {
    const flank = bot.flank, sent = new Set();
    if (!flank) return sent;
    for (const soldier of idle) {
      if (!flank.ids.has(soldier.id)) continue;
      if (flank.sent.has(soldier.id) || dist(soldier, flank) < 4 || massOf(soldier) !== massOf(flank)) flank.ids.delete(soldier.id);
      else sent.add(soldier.id);
    }
    if (!sent.size) return sent;
    if (cmd({ type: 'move', ids: [...sent], x: flank.x + 0.5, y: flank.y + 0.5 })) for (const id of sent) flank.sent.add(id);
    else { for (const id of sent) flank.ids.delete(id); sent.clear(); }
    return sent;
  }
  function unitsAboard() {
    let count = 0;
    for (const unit of game.units.values()) if (unit.owner === pid && unit.aboard) count++;
    return count;
  }
  // The wave's target for a soldier, chosen among the enemies on its land mass (the King, Wonder or relic vault first,
  // then the soldier, building or anyone nearest the army's centre), worked out once per land mass.
  function waveTargets(enemies, roundId, centre) {
    const vaults = roundId === 'relics'
      ? new Set([...game.relics.values()].filter(r => r.stored !== null && game.relicOwner(r) === enemyPid).map(r => r.stored))
      : new Set();
    const targets = new Map();
    return unit => {
      const landMass = massOf(unit);
      if (!targets.has(landMass)) targets.set(landMass, waveTargetOn(landMass, enemies, roundId, vaults, centre));
      return targets.get(landMass);
    };
  }
  function waveTargetOn(landMass, enemies, roundId, vaults, centre) {
    const here = enemies.filter(e => e.kind === 'building' ? landsOf(e).has(landMass) : massOf(e) === landMass);
    const key = here.find(e => ((roundId === 'regicide' || roundId === 'kingdoms') && e.type === 'king')
      || (roundId === 'kingdoms' && e.type === 'castle' && e.king) || (roundId === 'wonder' && e.type === 'wonder')
      || vaults.has(e.id));
    if (key) return key;
    const soldiers = here.filter(e => e.kind === 'unit' && e.cls !== 'civ' && !e.naval);
    const buildings = here.filter(e => e.kind === 'building'), anyone = here.filter(e => e.kind === 'unit' && !e.naval);
    const first = STRATEGIES[bot.strategy].first;
    const order = first === 'economy' // raiders still fight the soldiers that come at them
      ? [soldiers.filter(e => dist(e, centre) < 7), here.filter(e => e.kind === 'unit' && e.type === 'villager'),
        buildings.filter(e => ECONOMY.has(e.type)), soldiers]
      : first === 'defences'
        ? [buildings.filter(e => e.type === 'tower' && e.constructed), buildings.filter(e => BUILDINGS[e.type]?.trains), soldiers]
        : [soldiers];
    for (const list of [...order, buildings, anyone]) if (list.length) return nearestFirst(list, centre)[0];
    return undefined;
  }
  // Siege goes for the defences first: a siege unit with no attack order of its own takes the finished enemy tower
  // nearest it on its land that we can see. Returns the ids of the siege units sent.
  function siegeOnTowers(army, enemies) {
    const towers = enemies.filter(e => e.type === 'tower' && e.constructed), onTower = new Set();
    if (!towers.length) return onTower;
    for (const unit of army) {
      if (unit.cls !== 'siege' || !freeToRetarget(unit.order)) continue;
      const near = towers.filter(e => sameLand(unit, centerOf(e)));
      if (!near.length) continue;
      const tower = near.reduce((best, e) => distPoint(unit.x, unit.y, e) < distPoint(unit.x, unit.y, best) ? e : best);
      if (cmd({ type: 'attack', ids: [unit.id], targetId: tower.id })) onTower.add(unit.id);
    }
    return onTower;
  }
  // Idle, on a sweep move, or only auto-aggro on something other than a tower. A commanded attack, a breach (an attack
  // with `resume`) and an attack already on a tower are kept.
  function freeToRetarget(order) {
    if (order.type === 'idle' || order.type === 'move') return true;
    if (!order.auto) return false;
    const attacked = order.type === 'attack' ? game.entities.get(order.target) : null;
    return attacked?.type !== 'tower';
  }
  // Sends a soldier to the current sweep waypoint. Returns whether the sweep has moved on a waypoint this think.
  function sweepOn(soldier, advanced) {
    let waypoint = sweep[bot.sweepIdx % sweep.length];
    // Idle short of the waypoint it was sent to means the move failed: go on to the next one rather than
    // re-sending it (each re-send costs a whole-map path search per unit). Skip at most one waypoint per think.
    if (dist(soldier, waypoint) < 4 || (sentTo.get(soldier.id) === bot.sweepIdx && !advanced)) {
      bot.sweepIdx++;
      advanced = true;
      waypoint = sweep[bot.sweepIdx % sweep.length];
    }
    if (cmd({ type: 'move', ids: [soldier.id], x: waypoint.x + 0.5, y: waypoint.y + 0.5 })) sentTo.set(soldier.id, bot.sweepIdx);
    return advanced;
  }
  return bot;
}
