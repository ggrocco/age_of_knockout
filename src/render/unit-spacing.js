// The sim lets units share a point (training, gathering, fighting and following the same path).
// Keep a small, view-only offset for each visible unit. Nearby models push apart, then ease
// back to their actual positions as the crowd clears.
import { distPoint, passable } from '../sim/util.js';

// A worker may need to reach the other side of a bush when the near side is crowded.
const MAX_OFFSET = 1.8, WORK_OFFSET = 2.4, MAX_RADIUS = 0.8;
const radius = unit => unit.naval || unit.cls === 'armor' || unit.cls === 'siege' ? MAX_RADIUS
  : unit.cls === 'cav' || unit.type === 'mech' ? 0.64 : 0.49;

// Check the whole offset, including corners, so a push can't put a walker across a wall
// or a ship on shore. Try sliding along an obstacle when the diagonal is blocked.
function tryShift(game, spot, dx, dy) {
  const { unit } = spot, n = game.map.size;
  let x = spot.x + dx, y = spot.y + dy;
  const length = Math.hypot(x - unit.x, y - unit.y);
  if (length > MAX_OFFSET) {
    x = unit.x + (x - unit.x) * MAX_OFFSET / length;
    y = unit.y + (y - unit.y) * MAX_OFFSET / length;
  }
  const sx = Math.floor(unit.x), sy = Math.floor(unit.y), tx = Math.floor(x), ty = Math.floor(y);
  for (let i = Math.min(sx, tx); i <= Math.max(sx, tx); i++) {
    for (let j = Math.min(sy, ty); j <= Math.max(sy, ty); j++) {
      if (game.occAt(i, j) || !passable(game.map.tiles[j * n + i], unit.naval)) return false;
    }
  }
  spot.x = x;
  spot.y = y;
  return true;
}

function shift(game, spot, dx, dy) {
  if (tryShift(game, spot, dx, dy) || !dx || !dy) return;
  tryShift(game, spot, dx, 0);
  tryShift(game, spot, 0, dy);
}

// Start coincident units in a fan, staggered across the isometric camera. Preserve their
// places while they share a destination, so a stationary group doesn't slowly rotate.
function placeStack(game, spots, start, end, previous) {
  const count = end - start;
  for (let i = start; i < end; i++) {
    const spot = spots[i], last = previous.get(spot.unit.id);
    if (last && !last.work && (last.dx || last.dy)) {
      const keep = count > 1 && last.count === count ? 1 : 0.8;
      if (Math.abs(last.dx) + Math.abs(last.dy) > 0.001) shift(game, spot, last.dx * keep, last.dy * keep);
    } else if (count > 1) {
      // Rotate even rings slightly so the back row isn't directly behind the front.
      const step = 2 * Math.PI / count;
      const stagger = count > 2 && count % 2 === 0 ? step / 4 : 0;
      const angle = (i - start - 0.5) * step + stagger;
      const r = Math.min(0.95, spot.radius / Math.sin(step / 2));
      const across = Math.sin(angle) * r * 1.25, depth = Math.cos(angle) * r;
      shift(game, spot, (depth - across) * Math.SQRT1_2, (depth + across) * Math.SQRT1_2);
    }
    spot.count = count;
  }
}

// Work at the object itself, even if the sim stopped the whole group a tile short.
// Sample a circle around loose resources and the four edges of a building.
const directions = Array.from({ length: 32 }, (_, i) => {
  const angle = i * Math.PI / 16;
  return [Math.cos(angle), Math.sin(angle)];
});

function workSite(game, unit) {
  if (unit.type !== 'villager') return null;
  const order = unit.order;
  if (order.type === 'gather' && order.phase === 'work') return game.entities.get(order.res);
  if ((order.type === 'build' || order.type === 'repair') && !unit.path) {
    const building = game.buildings.get(order.target);
    if (building && distPoint(unit.x, unit.y, building) <= 1) return building;
  }
  return null;
}

// A short walk around a corner is fine, but never put a worker through a wall or across water.
function reachable(game, unit, x, y) {
  const sx = Math.floor(unit.x), sy = Math.floor(unit.y), tx = Math.floor(x), ty = Math.floor(y);
  const open = (i, j) => !game.occAt(i, j) && passable(game.map.tiles[j * game.map.size + i], false);
  if (!open(tx, ty)) return false;
  let acrossFirst = true, downFirst = true;
  for (let i = Math.min(sx, tx); i <= Math.max(sx, tx); i++) {
    acrossFirst &&= open(i, sy);
    downFirst &&= open(i, ty);
  }
  for (let j = Math.min(sy, ty); j <= Math.max(sy, ty); j++) {
    acrossFirst &&= open(tx, j);
    downFirst &&= open(sx, j);
  }
  return acrossFirst || downFirst;
}

// Prefer the approach side, with room between neighbours. Squeeze closer when some
// sides are blocked. A site with no free places falls back to ordinary crowd spacing.
function placeWorker(game, spot, site, occupied, prefer = spot.unit) {
  const { unit } = spot;
  let best = Infinity;
  function consider(x, y) {
    const d = (x - unit.x) ** 2 + (y - unit.y) ** 2;
    if (d > WORK_OFFSET ** 2 || !reachable(game, unit, x, y)) return;
    // The camera looks from +x,+y. Prefer the near half of a tree to keep workers
    // visible below the canopy, but allow the far side in a dense forest.
    let score = (x - prefer.x) ** 2 + (y - prefer.y) ** 2;
    if (site.type === 'tree') score += 8 * Math.max(0, site.x - x + site.y - y);
    for (const other of occupied) {
      const gap = (x - other.x) ** 2 + (y - other.y) ** 2;
      if (gap < 0.55 ** 2) return;
      score += 20 * Math.max(0, 0.9 ** 2 - gap);
    }
    if (score >= best) return;
    best = score;
    spot.x = x;
    spot.y = y;
    spot.work = site.id;
  }
  if (site.kind === 'resource') {
    const reach = site.type === 'tree' ? 0.74 : 0.84;
    for (const [dx, dy] of directions) consider(site.x + dx * reach, site.y + dy * reach);
  } else {
    for (let t = 0; t <= site.size; t += 0.5) {
      consider(site.x + t, site.y - 0.4);
      consider(site.x + t, site.y + site.size + 0.4);
      consider(site.x - 0.4, site.y + t);
      consider(site.x + site.size + 0.4, site.y + t);
    }
  }
  if (spot.work) occupied.push(spot);
}

export function unitSpacing(game, units, previous = new Map()) {
  const spots = [], result = new Map();
  for (const unit of units) {
    const spot = { unit, x: unit.x, y: unit.y, radius: radius(unit) };
    spots.push(spot);
    result.set(unit.id, spot);
  }
  spots.sort((a, b) => a.x - b.x || a.y - b.y || a.unit.id - b.unit.id);
  for (let i = 0; i < spots.length;) {
    let end = i + 1;
    while (end < spots.length && spots[end].x === spots[i].x && spots[end].y === spots[i].y) end++;
    placeStack(game, spots, i, end, previous);
    i = end;
  }

  // Reserve existing places before assigning arrivals. Walking units yield to workers.
  let occupied = [];
  const arrivals = [], displaced = [];
  for (const spot of spots) {
    const site = workSite(game, spot.unit);
    if (!site) continue;
    const last = previous.get(spot.unit.id);
    if (last?.work !== site.id) arrivals.push({ spot, site });
    else if (!reachable(game, spot.unit, last.x, last.y)) {
      if (site.kind === 'resource') displaced.push({ spot, site, last });
      else arrivals.push({ spot, site });
    } else {
      spot.x = last.x;
      spot.y = last.y;
      spot.work = site.id;
      occupied.push(spot);
    }
  }
  // When an animal crosses a worker's spot, move along the resource edge, letting neighbours
  // shuffle over in turn. New arrivals still yield to everyone already working there.
  for (const { spot, site, last } of displaced) {
    const nearby = occupied.filter(s => s.work === site.id)
      .sort((a, b) => Math.hypot(a.x - last.x, a.y - last.y) - Math.hypot(b.x - last.x, b.y - last.y));
    occupied = occupied.filter(s => s.work !== site.id);
    placeWorker(game, spot, site, occupied, last);
    for (const s of nearby) {
      s.work = null;
      s.x = s.unit.x;
      s.y = s.unit.y;
      placeWorker(game, s, site, occupied, previous.get(s.unit.id));
    }
  }
  for (const { spot, site } of arrivals) placeWorker(game, spot, site, occupied);
  // Workers arriving together can trade places to avoid walking through one another.
  for (let i = 0; i < arrivals.length; i++) {
    const a = arrivals[i].spot, from = previous.get(a.unit.id);
    if (!a.work || !from) continue;
    for (let j = i + 1; j < arrivals.length; j++) {
      const b = arrivals[j].spot;
      if (a.work !== b.work || a.unit.x !== b.unit.x || a.unit.y !== b.unit.y) continue;
      const other = previous.get(b.unit.id);
      if (other && (from.x - other.x) * (a.x - b.x) + (from.y - other.y) * (a.y - b.y) < 0) {
        [a.x, b.x] = [b.x, a.x];
        [a.y, b.y] = [b.y, a.y];
      }
    }
  }

  // Sweep along x to avoid comparing distant units. A few passes let neighbours make room.
  for (let pass = 0; pass < 6; pass++) {
    spots.sort((a, b) => a.x - b.x);
    let crowded = false;
    for (let i = 0; i < spots.length; i++) {
      const a = spots[i];
      for (let j = i + 1; j < spots.length; j++) {
        const b = spots[j], dx = b.x - a.x, dy = b.y - a.y;
        if (dx > a.radius + MAX_RADIUS) break;
        if (a.work && b.work) continue;
        const gap = a.radius + b.radius, distance = Math.sqrt(dx * dx + dy * dy);
        if (distance >= gap - 0.001) continue;
        if (!distance && (a.work || b.work)) {
          // Exactly on top of a worker, the usual +x tie break may point into the building.
          const walker = a.work ? b : a;
          crowded = true;
          if (!tryShift(game, walker, gap, 0) && !tryShift(game, walker, -gap, 0)
            && !tryShift(game, walker, 0, gap)) tryShift(game, walker, 0, -gap);
          continue;
        }
        const push = (gap - distance) / (a.work || b.work ? 1 : 2);
        const px = distance ? dx * push / distance : push, py = distance ? dy * push / distance : 0;
        if (!a.work) shift(game, a, -px, -py);
        if (!b.work) shift(game, b, px, py);
        crowded = true;
      }
    }
    if (!crowded) break;
  }
  for (const spot of spots) {
    spot.dx = spot.x - spot.unit.x;
    spot.dy = spot.y - spot.unit.y;
  }
  return result;
}
