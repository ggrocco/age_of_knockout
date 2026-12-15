import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { createInput, HOLD_MS } from '../src/ui/input.js';

// Phone group selection: hold a finger still, then drag a box (no box mode needed); a quick drag still pans.
// Drives the real touch handlers with a real sim; the DOM and picking are stubbed, and the view projects world
// tiles straight to screen pixels so a box in pixels is a box in tiles.
function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const previous = { document: globalThis.document, window: globalThis.window };
  const element = () => {
    const classes = new Set(['hidden']);
    return Object.assign(new EventTarget(), {
      classes, style: {}, contains: () => true,
      classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800 }),
      width: 400, height: 800,
    });
  };
  const elements = Object.fromEntries(['viewport', 'dragbox', 'minimap'].map(id => [id, element()]));
  globalThis.document = Object.assign(new EventTarget(), { getElementById: id => elements[id] });
  globalThis.window = new EventTarget();
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  });
  const game = createGame({ seed: 1 });
  const pans = [];
  const ui = { game, touch: true, sel: new Set(), inspect: null, placing: null, boxMode: false,
    view: { pickEntity: () => null, pickGround: (x, y) => ({ x, y }), project: (x, y) => ({ x, y }), unitPosition: unit => unit,
      pan: (dx, dy) => pans.push([dx, dy]), refreshCamera() {}, zoom: 1, setZoom(zoom) { this.zoom = zoom; } },
    minimap: { toWorld: () => ({ x: 0, y: 0 }) }, marker() {},
    stopPlacing() { ui.placing = null; },
    cmd: command => game.command(0, command),
  };
  createInput(ui);
  const viewport = elements.viewport;
  // Touch events carry the time the finger did it (timeStamp), which is what the hold is measured by.
  let clock = 1000;
  const fire = (type, touches, changed = touches) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      touches: touches.map(([clientX, clientY]) => ({ clientX, clientY })),
      changedTouches: changed.map(([clientX, clientY]) => ({ clientX, clientY })) });
    Object.defineProperty(event, 'timeStamp', { value: clock });
    return viewport.dispatchEvent(event);
  };
  // Time passes for the finger and for the page's timers alike...
  const wait = ms => {
    clock += ms;
    t.mock.timers.tick(ms);
  };
  // ...or only for the finger, while a busy frame holds the page's timers back.
  const busy = ms => { clock += ms; };
  // One finger: down at `from`, hold still `hold` ms, move to `to` in a few 16 ms steps, lift.
  const drag = (from, to, hold = 0) => {
    fire('touchstart', [from]);
    if (hold) wait(hold);
    for (const step of [0.25, 0.5, 1]) {
      wait(16);
      fire('touchmove', [[from[0] + (to[0] - from[0]) * step, from[1] + (to[1] - from[1]) * step]]);
    }
    fire('touchend', [], [to]);
  };
  // Three clubmen in a clear block, away from the start's villagers.
  const soldiers = [[60, 60], [62, 61], [61, 63]].map(([x, y]) => game.spawnUnit('clubman', 0, x, y));
  const villager = [...game.units.values()].find(unit => unit.owner === 0 && unit.type === 'villager');
  return { ui, pans, drag, fire, wait, busy, soldiers, villager, dragBox: elements.dragbox };
}

const ids = units => units.map(unit => unit.id).sort();

test('a quick drag pans the map and leaves the selection alone', t => {
  const { ui, pans, drag, villager } = setup(t);
  ui.sel.add(villager.id);
  drag([55, 55], [70, 70]);
  assert.ok(pans.length > 0, 'the map panned');
  assert.deepEqual([...ui.sel], [villager.id]);
});

test('hold, then drag selects every own unit in the box without box mode', t => {
  const { ui, pans, drag, fire, wait, soldiers, villager, dragBox } = setup(t);
  ui.sel.add(villager.id);
  fire('touchstart', [[55, 55]]);
  wait(HOLD_MS - 1);
  assert.ok(dragBox.classes.has('hidden'), 'no ring before the hold');
  wait(1);
  assert.ok(dragBox.classes.has('arm') && !dragBox.classes.has('hidden'), 'the hold ring shows under the finger');
  fire('touchmove', [[66, 66]]);
  assert.ok(!dragBox.classes.has('arm') && !dragBox.classes.has('hidden'), 'the ring becomes the box');
  fire('touchmove', [[70, 70]]);
  fire('touchend', [], [[70, 70]]);
  assert.deepEqual([...ui.sel].sort(), ids(soldiers));
  assert.equal(pans.length, 0, 'a box drag does not pan');
  assert.ok(dragBox.classes.has('hidden'), 'the box is gone once the finger lifts');
  // and again straight away: no mode to switch off or back on
  drag([50, 50], [61.5, 61.5], HOLD_MS);
  assert.deepEqual([...ui.sel].sort(), ids(soldiers.slice(0, 1)));
});

test('a hold-drag over none of your units keeps the selection', t => {
  const { ui, pans, drag, soldiers } = setup(t);
  for (const soldier of soldiers) ui.sel.add(soldier.id);
  drag([90, 90], [100, 100], HOLD_MS);
  assert.deepEqual([...ui.sel].sort(), ids(soldiers));
  assert.equal(pans.length, 0);
});

test('moving before the hold time pans, even if the finger then rests', t => {
  const { ui, pans, fire, wait, soldiers } = setup(t);
  fire('touchstart', [[55, 55]]);
  wait(16);
  fire('touchmove', [[65, 65]]);
  wait(HOLD_MS * 2);
  fire('touchmove', [[70, 70]]);
  fire('touchend', [], [[70, 70]]);
  assert.equal(ui.sel.size, 0);
  assert.ok(pans.length >= 2);
  assert.ok(soldiers.length);
});

test('a second finger during a hold turns it into a pinch, not a box', t => {
  const { ui, fire, wait, dragBox } = setup(t);
  fire('touchstart', [[55, 55]]);
  wait(HOLD_MS);
  fire('touchstart', [[55, 55], [90, 90]]);
  assert.ok(dragBox.classes.has('hidden'), 'the ring is gone');
  fire('touchmove', [[50, 50], [95, 95]]);
  fire('touchend', [[50, 50]], [[95, 95]]);
  fire('touchmove', [[70, 70]]);
  fire('touchend', [], [[70, 70]]);
  assert.equal(ui.sel.size, 0);
});

test('a still press shorter than a slow tap still taps after the ring shows', t => {
  const { ui, fire, wait, villager } = setup(t);
  ui.view.pickEntity = () => villager;
  fire('touchstart', [[55, 55]]);
  wait(HOLD_MS);
  fire('touchend', [], [[55, 55]]);
  assert.deepEqual([...ui.sel], [villager.id]);
});

// A slow frame on the phone: events and timers are handled late, but the touch events still say when the finger moved.
test('a quick drag handled late after a busy frame still pans, even if the ring timer ran first', t => {
  const { ui, pans, fire, wait, busy, dragBox } = setup(t);
  fire('touchstart', [[55, 55]]);
  busy(30); // the finger moved 30 ms in...
  t.mock.timers.tick(HOLD_MS); // ...but the frame ran long and the ring's timer ran before the move was handled
  assert.ok(dragBox.classes.has('arm'));
  fire('touchmove', [[66, 66]]);
  assert.ok(dragBox.classes.has('hidden'), 'the late ring is taken away');
  wait(16);
  fire('touchmove', [[70, 70]]);
  fire('touchend', [], [[70, 70]]);
  assert.equal(ui.sel.size, 0);
  assert.ok(pans.length >= 2, 'it panned');
});

test('a hold whose ring was held back by a busy frame still draws a box', t => {
  const { ui, pans, fire, busy, soldiers } = setup(t);
  fire('touchstart', [[55, 55]]);
  busy(HOLD_MS + 40); // held long enough, though the timer never got to run
  fire('touchmove', [[66, 66]]);
  fire('touchmove', [[70, 70]]);
  fire('touchend', [], [[70, 70]]);
  assert.deepEqual([...ui.sel].sort(), ids(soldiers));
  assert.equal(pans.length, 0);
});

test('box mode lasts one box, then a drag pans again', t => {
  const { ui, pans, drag, soldiers } = setup(t);
  ui.actions.box();
  assert.equal(ui.boxMode, true);
  drag([55, 55], [70, 70]);
  assert.deepEqual([...ui.sel].sort(), ids(soldiers));
  assert.equal(ui.boxMode, false, 'box mode switched itself off');
  assert.equal(pans.length, 0);
  drag([55, 55], [70, 70]);
  assert.ok(pans.length > 0, 'the next quick drag pans');
});

test('no hold box while placing a building: the drag moves the ghost', t => {
  const { ui, drag, soldiers } = setup(t);
  ui.placing = 'house';
  drag([55, 55], [70, 70], HOLD_MS);
  assert.equal(ui.sel.size, 0);
  assert.ok(ui.placeTile, 'the ghost followed the finger');
  assert.ok(soldiers.length);
});

test('a touch box selects the displayed model when several workers share the same coordinates', t => {
  const { ui, villager, drag } = setup(t);
  ui.view.unitPosition = unit => unit === villager ? { x: 120, y: 120 } : unit;
  drag([110, 110], [130, 130], HOLD_MS);
  assert.deepEqual([...ui.sel], [villager.id]);
});
