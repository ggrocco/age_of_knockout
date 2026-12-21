// Both animals face +Z. The neck hinges at the shoulder and the legs at the hips.
import { B, cached, pivot, unit } from './builder.js';
import { ANIMAL_FOOD } from '../data/food.js';

const WOOL = 0xfff5db, CREAM = 0xffe9be, FACE = 0x463d40, BLACK = 0x241c21;
const CHESTNUT = 0xb85d29, FAWN = 0xd9823c, UMBER = 0x69361f;
const SIDES = [-1, 1];
const BEATS = [0, Math.PI, Math.PI * 1.5, Math.PI * 0.5];

function sheepBody() {
  const b = new B().sph(1, 0xe8d6b5, 0, 0, -0.04, 0.29, 0.255, 0.44);
  // Stagger the locks over the shoulders and rump so they break up the silhouette even at game zoom.
  for (let row = 0; row < 4; row++) {
    const z = -0.33 + row * 0.195, width = row === 0 || row === 3 ? 0.135 : 0.17;
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.94 + (row % 2 ? 0.11 : -0.11);
      b.add(unit.foliage, Math.abs(i) === 2 ? 0xf3e4c9 : WOOL, width * Math.sin(a), 0.14 * Math.cos(a), z,
        0.163, 0.165, 0.18, a, row);
    }
  }
  return b.geometry();
}

function deerBody() {
  const b = new B()
    .sph(1, CHESTNUT, 0, 0.03, -0.04, 0.223, 0.215, 0.485)
    .sph(1, FAWN, 0, -0.01, -0.035, 0.226, 0.2, 0.47)
    .sph(1, CREAM, 0, -0.112, -0.03, 0.164, 0.112, 0.345)
    .sph(1, CREAM, 0, 0.025, -0.449, 0.146, 0.151, 0.094);
  for (const side of SIDES) {
    b.sph(1, CHESTNUT, side * 0.088, 0.018, -0.287, 0.135, 0.211, 0.2);
    for (const [x, y, z] of [[0.17, 0.16, -0.247], [0.198, 0.11, -0.318], [0.187, 0.11, -0.17],
      [0.166, 0.161, -0.07], [0.19, 0.104, 0.018], [0.164, 0.14, 0.124]]) {
      b.sph(0.032, CREAM, side * x, y, z, 0.75, 0.8, 1.3);
    }
  }
  return b.geometry();
}

// A tapered antler segment between two points, mirrored across the head.
function branch(b, side, from, to, base, tip) {
  const [x, y, z] = from, dx = to[0] - x, dy = to[1] - y, dz = to[2] - z;
  const length = Math.hypot(dx, dy, dz);
  b.cylT(tip, base, length, tip ? 0xc59965 : 0xffdda0, side * (x + dx / 2), y + (dy - length) / 2,
    z + dz / 2, 7, Math.atan2(dz, dy), 0, -side * Math.asin(dx / length));
}

function head(sheep) {
  const b = new B(), fur = sheep ? FACE : FAWN;
  b.add(unit.sph, fur, 0, 0, 0.025, 0.136, 0.14, 0.175, 0.35)
    .add(unit.sph, sheep ? 0x665359 : CREAM, 0, -0.072, 0.138, 0.096, 0.081, 0.124, 0.29)
    .add(unit.sph, fur, 0, -0.019, 0.135, 0.093, 0.078, 0.125, 0.43)
    .sph(1, BLACK, 0, -0.064, 0.246, 0.074, 0.046, 0.04);
  for (const side of SIDES) {
    const x = side * 0.114;
    b.sph(0.039, sheep ? 0xb69176 : CREAM, x, 0.02, 0.108, 0.61, 0.96, 1.35)
      .sph(0.032, 0x171317, x * 1.06, 0.025, 0.116)
      .sph(0.01, 0xffffff, x * 1.24, 0.04, 0.133);
    const earY = sheep ? 0.061 : 0.128, angle = side * (sheep ? -0.26 : 0.72);
    b.add(unit.foliage, sheep ? FACE : UMBER, side * 0.17, earY, -0.034, 0.139, 0.056, 0.047, 0, side * 0.32, angle)
      .add(unit.foliage, sheep ? 0xe5a899 : CREAM, side * 0.18, earY, -0.009, 0.103, 0.036, 0.03, 0, side * 0.32, angle);
    if (sheep) {
      b.add(unit.foliage, WOOL, side * 0.068, 0.119, 0.016, 0.103, 0.087, 0.135);
    } else {
      const base = [0.068, 0.092, 0], fork = [0.124, 0.252, -0.065], crown = [0.232, 0.373, -0.123];
      branch(b, side, base, fork, 0.037, 0.029);
      branch(b, side, fork, crown, 0.031, 0.022);
      branch(b, side, crown, [0.24, 0.53, -0.066], 0.024, 0);
      branch(b, side, fork, [0.113, 0.388, 0.073], 0.024, 0);
      branch(b, side, crown, [0.32, 0.48, -0.21], 0.022, 0);
    }
  }
  if (sheep) b.add(unit.foliage, WOOL, 0, 0.146, 0.049, 0.107, 0.085, 0.124);
  return b.geometry();
}

function neck(sheep) {
  if (sheep) return new B().sph(1, 0xf1e2c2, 0, 0.066, 0.105, 0.17, 0.173, 0.177).geometry();
  return new B().add(unit.sph, CHESTNUT, 0, 0.137, 0.1, 0.147, 0.353, 0.145, 0.57)
    .add(unit.sph, CREAM, 0, 0.13, 0.169, 0.109, 0.315, 0.095, 0.56)
    .add(unit.sph, FAWN, 0, 0.29, 0.214, 0.106, 0.196, 0.103, 0.56).geometry();
}

function leg(sheep, rear, length) {
  const b = new B(), fur = sheep ? FACE : rear ? CHESTNUT : FAWN;
  const knee = length * 0.53, bend = rear ? -0.055 : 0.015;
  b.add(unit.sph, sheep ? 0xe6d5b6 : fur, 0, -0.084, 0, 0.087, 0.18, rear ? 0.13 : 0.089)
    .cylT(0.073, 0.038, knee, fur, 0, -knee, bend / 2, 8, -bend / knee)
    .sph(0.046, fur, 0, -knee, bend)
    .cylT(0.039, 0.029, length - knee - 0.027, sheep ? FACE : UMBER, 0, -length + 0.027, bend / 2, 8, bend / (length - knee))
    .add(unit.rock, BLACK, 0, -length + 0.038, 0.017, 0.05, 0.044, 0.068);
  return b.geometry();
}

export function animalModel(e) {
  const sheep = e.type === 'sheep', height = sheep ? 0.455 : 0.615;
  const part = (key, build) => cached(e.type + ':' + key, build);
  const root = pivot(0, 0, 0), body = pivot(0, height, 0, part('body', sheep ? sheepBody : deerBody));
  const shoulder = pivot(0, 0.018, 0.234, part('neck', () => neck(sheep)));
  const face = pivot(0, sheep ? 0.15 : 0.405, sheep ? 0.231 : 0.29, part('head', () => head(sheep)));
  const tail = pivot(0, 0.09, -0.455, part('tail', () => new B()
    .add(unit.foliage, sheep ? WOOL : CREAM, 0, -0.045, -0.076, 0.082, 0.071, 0.128, -0.55).geometry()));
  root.add(body);
  body.add(shoulder, tail);
  shoulder.add(face);
  const legs = [];
  for (const rear of [false, true]) for (const side of SIDES) {
    const joint = pivot(side * 0.131, -0.05, rear ? -0.284 : 0.207,
      part(rear ? 'hind' : 'fore', () => leg(sheep, rear, height - 0.05)));
    body.add(joint);
    legs.push(joint);
  }
  return { root, anim: { type: 'animal', root, body, shoulder, face, legs, tail, height, sheep }, shadow: 0.43 };
}

// Drive the gait by distance travelled so the feet keep pace at any match speed.
export function animateAnimal(a, e, t) {
  const { root, body, shoulder, face, legs, tail, height, sheep } = a, w = e.walk;
  const down = !!e.carcass, walking = !down && w?.moving;
  const heading = (w?.heading ?? e.id) * Math.PI / 4;
  const first = a.time === undefined, dt = first ? 1 : Math.max(0, t - a.time);
  a.time = t;
  const delta = heading - root.rotation.y;
  if (!down || first) root.rotation.y += Math.atan2(Math.sin(delta), Math.cos(delta)) * Math.min(1, dt * 10);
  const phase = t * 2.4 + e.id, stride = (w?.distance ?? 0) * Math.PI * 2 / (sheep ? 0.56 : 0.84);
  const grazing = !down && !walking && w?.wait > 0 && w.x === e.x && w.y === e.y;
  a.graze = (a.graze ?? 0) + (Number(grazing) - (a.graze ?? 0)) * Math.min(1, dt * 6);
  const size = down ? 0.55 + 0.45 * e.amount / ANIMAL_FOOD[e.type].amount : 1;
  root.scale.setScalar(size);
  body.rotation.z = down ? Math.PI / 2 : walking ? 0.041 * Math.sin(stride) : 0;
  body.position.y = down ? (sheep ? 0.276 : 0.194)
    : height + (walking ? 0.013 * Math.sin(2 * stride) : 0.006 * Math.sin(phase));
  shoulder.rotation.x = down ? 0.7 : walking ? 0.08 + 0.05 * Math.cos(stride * 2)
    : a.graze * (sheep ? 1.62 : 1.97) + 0.04 * Math.sin(phase * 2);
  face.rotation.y = down ? 0 : 0.14 * Math.sin(phase * 0.52);
  face.rotation.x = down ? 0.15 : -0.35 * a.graze;
  tail.rotation.y = down ? 0 : Math.sin(phase * 4) * (0.12 + 0.35 * Math.max(0, Math.cos(phase)));
  for (let i = 0; i < legs.length; i++) {
    const beat = stride + BEATS[i];
    legs[i].rotation.x = down ? (i < 2 ? -0.72 : 0.53) : walking ? 0.34 * Math.sin(beat) : 0;
    legs[i].position.y = -0.05 + (walking ? 0.058 * Math.max(0, -Math.cos(beat)) : 0);
  }
}
