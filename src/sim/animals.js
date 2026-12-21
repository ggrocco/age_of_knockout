import { ANIMAL_FOOD } from '../data/food.js';
import { makeRng } from './rng.js';
import { rotations } from './map-four.js';
import { DT, secs } from './util.js';

// Add whole orbits on open land near the starts. A separate stream preserves the terrain and other resource rolls.
export function placeAnimals(map, seed) {
  const { size, starts, tiles, resources, relicSpots } = map;
  const index = (x, y) => y * size + x;
  const taken = new Set([...resources, ...relicSpots].map(p => index(Math.floor(p.x), Math.floor(p.y))));
  const rng = makeRng(seed ^ 0x45e89a33), start = starts[0];
  for (const [type, spec] of Object.entries(ANIMAL_FOOD)) {
    for (let placed = 0, tries = 0; placed < spec.count && tries < 200; tries++) {
      const angle = rng.next() * 2 * Math.PI;
      const distance = spec.minDistance + rng.next() * (spec.maxDistance - spec.minDistance);
      const x = Math.round(start.x + Math.cos(angle) * distance), y = Math.round(start.y + Math.sin(angle) * distance);
      const orbit = rotations(size, x, y).filter((_, turn) => starts.length === 4 || turn % 2 === 0);
      if (new Set(orbit.map(p => index(p.x, p.y))).size !== orbit.length) continue;
      if (!orbit.every(p => p.x > 0 && p.y > 0 && p.x < size - 1 && p.y < size - 1
        && tiles[index(p.x, p.y)] === 0 && !taken.has(index(p.x, p.y))
        && starts.every(s => Math.max(Math.abs(s.x - p.x), Math.abs(s.y - p.y)) > 2))) continue;
      for (const p of orbit) {
        taken.add(index(p.x, p.y));
        resources.push({ id: `animal-${p.x}-${p.y}`, type, x: p.x + 0.5, y: p.y + 0.5, amount: spec.amount });
      }
      placed++;
    }
  }
}

const ROAM = {
  sheep: { radius: 2, speed: 0.65, steps: 2 },
  deer: { radius: 3.5, speed: 1.05, steps: 3 },
};
const DIRECTIONS = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]];

export function trackAnimal(game, animal) {
  if (!ROAM[animal.type]) return;
  // Mirrored starts get mirrored walks until something obstructs one of the animals.
  const { x, y } = animal, n = game.map.size;
  const orbit = rotations(n, Math.floor(x), Math.floor(y)).map(p => p.y * n + p.x);
  const key = Math.min(...orbit), turn = 2 * orbit.indexOf(key);
  const rng = makeRng(game.seed ^ 0xa1c53e79 ^ key);
  game.animals.set(animal, rng);
  animal.walk = { homeX: x, homeY: y, x, y, turn, heading: (rng.int(8) + turn) % 8, distance: 0,
    moving: false, steps: 0, wait: rng.int(secs(2)) };
}

function open(game, x, y) {
  const i = y * game.map.size + x;
  return !game.occAt(x, y) && game.map.tiles[i] === 0 && !game.reserved.has(i);
}

// Recheck at the tile boundary. A new building, another animal or a passing unit can interrupt a walk.
function canEnter(game, fromX, fromY, x, y) {
  if (!open(game, x, y)) return false;
  // Keep the same clear ring around starting Town Centers as the map generator.
  if (game.map.starts.some(s => Math.max(Math.abs(s.x - x), Math.abs(s.y - y)) <= 2)) return false;
  if (x !== fromX && y !== fromY && (!open(game, fromX, y) || !open(game, x, fromY))) return false;
  for (const u of game.units.values()) {
    if (Math.floor(u.x) === x && Math.floor(u.y) === y) return false;
  }
  for (const relic of game.relics.values()) {
    if (Math.floor(relic.x) === x && Math.floor(relic.y) === y) return false;
  }
  return true;
}

// Walk a few tiles in one direction, then stop to graze. Turn towards a new course before stepping off.
function nextStep(game, w, spec, rng) {
  const fresh = !w.steps, first = fresh ? rng.int(8) + w.turn : w.heading;
  for (let i = 0; i < (fresh ? 8 : 1); i++) {
    const heading = (first + i) % 8, [dx, dy] = DIRECTIONS[heading];
    const x = w.x + dx, y = w.y + dy;
    if (Math.hypot(x - w.homeX, y - w.homeY) > spec.radius
      || !canEnter(game, Math.floor(w.x), Math.floor(w.y), Math.floor(x), Math.floor(y))) continue;
    if (fresh) {
      w.steps = 1 + rng.int(spec.steps);
      w.wait = secs(0.35);
    }
    w.steps--;
    w.heading = heading;
    w.x = x;
    w.y = y;
    return;
  }
  w.steps = 0;
  w.moving = false;
  w.wait = secs(1);
}

export function updateAnimals(game, occupancy) {
  const n = game.map.size;
  for (const [animal, rng] of game.animals) {
    const w = animal.walk, spec = ROAM[animal.type];
    if (w.wait > 0) { w.wait--; continue; }
    if (animal.x === w.x && animal.y === w.y) {
      nextStep(game, w, spec, rng);
      if (w.wait) continue;
    }
    const dx = w.x - animal.x, dy = w.y - animal.y, left = Math.hypot(dx, dy), step = spec.speed * DT;
    const x = left <= step ? w.x : animal.x + dx * step / left;
    const y = left <= step ? w.y : animal.y + dy * step / left;
    const fromX = Math.floor(animal.x), fromY = Math.floor(animal.y), tx = Math.floor(x), ty = Math.floor(y);
    if (fromX !== tx || fromY !== ty) {
      if (!canEnter(game, fromX, fromY, tx, ty)) {
        w.x = fromX + 0.5;
        w.y = fromY + 0.5;
        w.heading = (w.heading + 4) % 8;
        w.steps = 0;
        continue;
      }
      occupancy[fromY * n + fromX] = 0;
      occupancy[ty * n + tx] = animal.id;
    }
    animal.x = x;
    animal.y = y;
    w.distance += Math.min(step, left);
    w.moving = left > step || w.steps > 0;
    if (!w.moving) w.wait = secs(1.5 + rng.next() * 3);
  }
}

export function startButchering(game, animal) {
  if (animal.carcass) return;
  game.animals.delete(animal);
  animal.walk.moving = false;
  animal.carcass = true;
  game.carcasses.set(animal, game.time + secs(20));
}

export function updateCarcasses(game) {
  for (const [animal, next] of game.carcasses) {
    if (game.time < next) continue;
    animal.amount = Math.max(0, animal.amount - ANIMAL_FOOD[animal.type].decay);
    if (!animal.amount) game.depleted(animal);
    else game.carcasses.set(animal, next + secs(1));
  }
}
