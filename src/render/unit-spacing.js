// The sim lets units share a point (training, gathering, fighting and following the same path).
// Keep a small, view-only offset for each visible unit. Nearby models push apart, then ease
// back to their actual positions as the crowd clears.
import { passable } from '../sim/util.js';

const MAX_OFFSET = 1.8, MAX_RADIUS = 0.8;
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
    if (last && (last.dx || last.dy)) {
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

  // Sweep along x to avoid comparing distant units. A few passes let neighbours make room.
  for (let pass = 0; pass < 6; pass++) {
    spots.sort((a, b) => a.x - b.x);
    let crowded = false;
    for (let i = 0; i < spots.length; i++) {
      const a = spots[i];
      for (let j = i + 1; j < spots.length; j++) {
        const b = spots[j], dx = b.x - a.x, dy = b.y - a.y;
        if (dx > a.radius + MAX_RADIUS) break;
        const gap = a.radius + b.radius, distance = Math.sqrt(dx * dx + dy * dy);
        if (distance >= gap - 0.001) continue;
        const push = (gap - distance) / 2;
        const px = distance ? dx * push / distance : push, py = distance ? dy * push / distance : 0;
        shift(game, a, -px, -py);
        shift(game, b, px, py);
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
