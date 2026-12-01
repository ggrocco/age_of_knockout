import test from 'node:test'; import assert from 'node:assert/strict';
import { FEATURE_COUNT } from '../src/ai/learned/features.js';
import { createDataset, addRow, train, evaluate, BINARY } from '../src/ai/learned/train.js';
import { COUNTERS } from '../src/ai/bot.js';
import { createPool } from '../scripts/train-pool.js';

// Rows whose labels follow a few of the features, in a size that leaves a part-filled last batch and shard.
function rows(count, seed) {
  const data = createDataset(), x = new Float64Array(FEATURE_COUNT);
  for (let i = 0; i < count; i++) {
    for (let f = 0; f < FEATURE_COUNT; f++) x[f] = ((i + seed) * 7919 * (f + 3) % 1009) / 1009;
    const intents = Object.fromEntries(BINARY.map((name, j) => [name, x[j % FEATURE_COUNT] > 0.6]));
    intents.counter = COUNTERS[Math.floor(x[5] * COUNTERS.length)];
    intents.shares = { food: x[1], wood: x[2], gold: x[3] * x[4], stone: 0 };
    addRow(data, x, intents, 1 + (i % 3));
  }
  return data;
}
const same = (a, b) => a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
// train() trains a net passed in in place: a copy keeps each stage.
const copy = net => ({ ...net, layers: net.layers.map(l => ({ ...l, w: l.w.slice(), b: l.b.slice() })),
  mean: net.mean.slice(), scale: net.scale.slice(), thresholds: net.thresholds.slice() });

test('the training pool gives the same net, bit for bit, as one thread', async () => {
  const data = rows(1525, 1), valid = rows(301, 7);
  const options = { hidden: [24, 16], epochs: 3, batch: 128, lr: 3e-3, seed: 5, valid };
  const report = list => ({ ...options, log: summary => list.push(summary) }), epochs = [];
  // A second train() on the net (as a DAgger round does) shares a new state with the workers.
  const nets = [train(data, report(epochs))];
  nets.push(train(data, { ...options, net: copy(nets[0]), epochs: 2, lr: 1e-3, seed: 6 }));
  for (const workers of [1, 3]) {
    const pool = await createPool(workers);
    try {
      const pooled = [], first = train(data, { ...report(pooled), pool });
      assert.deepEqual(pooled, epochs, `${workers} workers: the epochs' loss and held-out agreement`);
      const second = train(data, { ...options, net: copy(first), epochs: 2, lr: 1e-3, seed: 6, pool });
      for (const [i, net] of [first, second].entries()) {
        nets[i].layers.forEach((layer, l) => {
          assert.ok(same(layer.w, net.layers[l].w) && same(layer.b, net.layers[l].b), `${workers} workers, train ${i + 1}: layer ${l}`);
        });
        assert.ok(same(nets[i].thresholds, net.thresholds), `${workers} workers, train ${i + 1}: thresholds`);
      }
    } finally {
      await pool.close();
    }
  }
  assert.ok(epochs[2].loss < epochs[0].loss && epochs[2].valid > epochs[0].valid, 'it learns');
  // The held-out check during training (its own forward pass, at the untuned thresholds) is the one mlp.js gives.
  const untuned = copy(nets[0]);
  untuned.thresholds.fill(0);
  assert.equal(evaluate(untuned, valid).overall, epochs[2].valid);
});
