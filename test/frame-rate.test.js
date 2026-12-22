import test from 'node:test';
import assert from 'node:assert/strict';
import { frameInterval, readBatterySaver, saveBatterySaver } from '../src/frame-rate.js';

test('battery saver is off by default and survives a round trip through storage', () => {
  const values = new Map(), storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(readBatterySaver(), false);
  assert.equal(readBatterySaver(storage), false);
  saveBatterySaver(true, storage);
  assert.equal(readBatterySaver(storage), true);
  saveBatterySaver(false, storage);
  assert.equal(readBatterySaver(storage), false);
});

test('battery saver tolerates blocked storage', () => {
  const blocked = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readBatterySaver(blocked), false);
  assert.doesNotThrow(() => saveBatterySaver(true, blocked));
});

test('battery saver draws at 30 FPS instead of 60, and a valid ?fps= wins', () => {
  assert.equal(frameInterval('', false), 1000 / 60);
  assert.equal(frameInterval('', true), 1000 / 30);
  assert.equal(frameInterval('?fps=45', true), 1000 / 45);
  assert.equal(frameInterval('?fps=45', false), 1000 / 45);
  for (const invalid of ['0', '-5', 'bad', '']) assert.equal(frameInterval(`?fps=${invalid}`, true), 1000 / 30);
});
