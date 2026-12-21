import { ANIMAL_FOOD } from '../data/food.js';
import { makeRng } from './rng.js';
import { rotations } from './map-four.js';
import { secs } from './util.js';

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

export function startButchering(game, animal) {
  if (animal.carcass) return;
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
