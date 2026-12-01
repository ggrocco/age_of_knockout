// Training for the learned policy: behaviour cloning of the scripted bot. A dataset holds one row per bot think: the
// feature vector (features.js) and the scripted rules' intents for that state (teacherIntents in bot.js) as labels.
// The net (mlp.js) has one output per yes/no intent (sigmoid, weighted cross-entropy), a 6-way counter-pick (softmax)
// and the 4-way villager split (softmax against the scripted shares). Mini-batch Adam; seeded, so a run repeats, and
// on any number of threads (SHARD below). DOM-free: scripts and tests run it under Node; the worker threads are in
// scripts/train-pool.js.
import { INTENTS, BUILD_INTENTS, COUNTERS } from '../bot.js';
import { FEATURE_COUNT } from './features.js';
import { forward } from './mlp.js';
import { makeRng } from '../../sim/rng.js';

export const BINARY = [...INTENTS, ...BUILD_INTENTS];
export const SHARE_KINDS = ['food', 'wood', 'gold', 'stone'];
export const OUTPUTS = BINARY.length + COUNTERS.length + SHARE_KINDS.length;
const NB = BINARY.length, NC = COUNTERS.length, NS = SHARE_KINDS.length;
const C0 = NB, S0 = NB + NC;

// A growable dataset of think rows.
export function createDataset(capacity = 1024) {
  const data = { n: 0, capacity, X: new Float32Array(capacity * FEATURE_COUNT), B: new Uint8Array(capacity * NB),
    C: new Uint8Array(capacity), S: new Float32Array(capacity * NS), W: new Float32Array(capacity) };
  return data;
}
function grow(data, need) {
  if (need <= data.capacity) return;
  const capacity = Math.max(need, data.capacity * 2);
  const copy = (Type, old, width) => { const next = new Type(capacity * width); next.set(old); return next; };
  data.X = copy(Float32Array, data.X, FEATURE_COUNT);
  data.B = copy(Uint8Array, data.B, NB);
  data.C = copy(Uint8Array, data.C, 1);
  data.S = copy(Float32Array, data.S, NS);
  data.W = copy(Float32Array, data.W, 1);
  data.capacity = capacity;
}
// Appends one think: x its features, intents the scripted rules' decisions (teacherIntents), weight how many thinks
// it stands for (a think kept with probability p stands for 1/p).
export function addRow(data, x, intents, weight = 1) {
  grow(data, data.n + 1);
  const i = data.n++;
  data.W[i] = weight;
  data.X.set(x, i * FEATURE_COUNT);
  for (let j = 0; j < NB; j++) data.B[i * NB + j] = intents[BINARY[j]] ? 1 : 0;
  data.C[i] = Math.max(0, COUNTERS.indexOf(intents.counter));
  const shares = intents.shares, total = SHARE_KINDS.reduce((sum, k) => sum + (shares[k] || 0), 0) || 1;
  for (let k = 0; k < NS; k++) data.S[i * NS + k] = (shares[SHARE_KINDS[k]] || 0) / total;
}
// The rows of `list` (datasets) in one dataset, trimmed to size.
export function mergeDatasets(list) {
  const out = createDataset(Math.max(1, list.reduce((sum, d) => sum + d.n, 0)));
  for (const d of list) {
    out.X.set(d.X.subarray(0, d.n * FEATURE_COUNT), out.n * FEATURE_COUNT);
    out.B.set(d.B.subarray(0, d.n * NB), out.n * NB);
    out.C.set(d.C.subarray(0, d.n), out.n);
    out.S.set(d.S.subarray(0, d.n * NS), out.n * NS);
    out.W.set(d.W.subarray(0, d.n), out.n);
    out.n += d.n;
  }
  return out;
}
// The rows whose index passes `keep`, as a new dataset.
export function subset(data, keep) {
  const out = createDataset(Math.max(1, data.n));
  for (let i = 0; i < data.n; i++) {
    if (!keep(i)) continue;
    const j = out.n++;
    out.X.set(data.X.subarray(i * FEATURE_COUNT, (i + 1) * FEATURE_COUNT), j * FEATURE_COUNT);
    out.B.set(data.B.subarray(i * NB, (i + 1) * NB), j * NB);
    out.C[j] = data.C[i];
    out.W[j] = data.W[i];
    out.S.set(data.S.subarray(i * NS, (i + 1) * NS), j * NS);
  }
  return out;
}

const sigmoid = z => 1 / (1 + Math.exp(-z));
function softmaxInto(z, offset, count, out) {
  let top = -Infinity, sum = 0;
  for (let k = 0; k < count; k++) top = Math.max(top, z[offset + k]);
  for (let k = 0; k < count; k++) sum += out[k] = Math.exp(z[offset + k] - top);
  for (let k = 0; k < count; k++) out[k] /= sum;
  return out;
}

// He-initialised net for `sizes` ([inputs, ...hidden, outputs]), seeded.
export function createNet(sizes, seed = 1) {
  const rng = makeRng(seed), gauss = () => Math.sqrt(-2 * Math.log(1 - rng.next())) * Math.cos(2 * Math.PI * rng.next());
  const layers = [];
  for (let l = 0; l + 1 < sizes.length; l++) {
    const inSize = sizes[l], outSize = sizes[l + 1], w = new Float64Array(inSize * outSize), sd = Math.sqrt(2 / inSize);
    for (let i = 0; i < w.length; i++) w[i] = gauss() * sd * (l + 2 === sizes.length ? 0.5 : 1);
    layers.push({ inSize, outSize, w, b: new Float64Array(outSize) });
  }
  return { layers, mean: new Float64Array(sizes[0]), scale: new Float64Array(sizes[0]).fill(1),
    thresholds: new Float64Array(NB) };
}

// Feature mean and 1/spread over the dataset (constant features get scale 1).
function normaliser(data) {
  const F = FEATURE_COUNT, mean = new Float64Array(F), sq = new Float64Array(F);
  for (let i = 0; i < data.n; i++) for (let f = 0; f < F; f++) {
    const v = data.X[i * F + f];
    mean[f] += v;
    sq[f] += v * v;
  }
  const scale = new Float64Array(F);
  for (let f = 0; f < F; f++) {
    mean[f] /= data.n || 1;
    const sd = Math.sqrt(Math.max(0, sq[f] / (data.n || 1) - mean[f] * mean[f]));
    scale[f] = sd > 1e-6 ? 1 / sd : 1;
  }
  return { mean, scale };
}

// Positive-class weight per yes/no head: rare intents (a retreat, a Castle) count for more, up to 8x.
function positiveWeights(data) {
  const pos = new Float64Array(NB);
  let total = 0;
  for (let i = 0; i < data.n; i++) {
    total += data.W[i];
    for (let j = 0; j < NB; j++) pos[j] += data.B[i * NB + j] * data.W[i];
  }
  return Array.from(pos, p => Math.min(8, Math.max(1, Math.sqrt((total - p) / Math.max(1, p)))));
}

// Trains a net on `data`. Options: hidden layer sizes, epochs, batch, lr (Adam, cosine decay), decay (AdamW),
// seed, valid (a held-out dataset for the thresholds and the report), log (called with each epoch's summary), pool
// (worker threads from scripts/train-pool.js to share the work; the net comes out the same with or without).
export function train(data, { hidden = [96, 96], epochs = 12, batch = 256, lr = 2e-3, decay = 1e-4, seed = 1,
  valid = null, log = null, net = null, pool = null } = {}) {
  const F = FEATURE_COUNT, sizes = [F, ...hidden, OUTPUTS];
  // A net passed in is trained on (DAgger rounds): it keeps the input scaling it learned with.
  if (!net) net = Object.assign(createNet(sizes, seed), normaliser(data));
  const rng = makeRng(seed + 7);
  let meanWeight = 0;
  for (let i = 0; i < data.n; i++) meanWeight += data.W[i] / data.n;
  const state = trainingState(net, data, valid, batch, positiveWeights(data), meanWeight, !!pool);
  const engine = pool ? pool.attach(state) : { run: (task, count) => { for (let k = 0; k < count; k++) runTask(state, task, k); } };
  const validLogits = () => { engine.run(TASKS.logits, Math.ceil(valid.n / LOGIT_ROWS)); return state.logits; };
  const order = Uint32Array.from({ length: data.n }, (_, i) => i), updates = Math.ceil(state.P / CHUNK);
  const steps = Math.max(1, Math.ceil(data.n / batch) * epochs), job = state.job;
  let step = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = data.n - 1; i > 0; i--) { const j = rng.int(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    let loss = 0;
    for (let start = 0; start < data.n; start += batch) {
      const count = Math.min(data.n, start + batch) - start, shards = Math.ceil(count / SHARD);
      state.rows.set(order.subarray(start, start + count));
      job[JOB.count] = count;
      engine.run(TASKS.gradient, shards);
      for (let k = 0; k < shards; k++) loss += state.losses[k];
      job[JOB.rate] = lr * 0.5 * (1 + Math.cos(Math.PI * step / steps));
      job[JOB.decay] = decay;
      job[JOB.t] = ++step;
      job[JOB.shards] = shards;
      engine.run(TASKS.update, updates);
    }
    const summary = { epoch: epoch + 1, loss: loss / data.n };
    if (valid && (epoch + 1 === epochs || log)) summary.valid = evaluate(net, valid, validLogits()).overall;
    log?.(summary);
  }
  const trained = layersOf(state);
  net.layers.forEach((layer, l) => { layer.w.set(trained[l].w); layer.b.set(trained[l].b); });
  if (valid) tuneThresholds(net, valid, validLogits());
  return net;
}

// How the work is split. A batch's rows go in shards of SHARD rows; each shard's gradient is summed into a slot of its
// own, then the parameters are updated CHUNK at a time: each one's shard gradients added in shard order, then its Adam
// step. The rounding depends on the batch alone, never on which thread ran what, so one thread or many give the same
// net. Changing SHARD changes the rounding, so a retrain then gives a slightly different (not a worse) net.
export const SHARD = 16;
const CHUNK = 2048, LOGIT_ROWS = 128; // parameters per update item; held-out rows per logits item
export const TASKS = { gradient: 0, update: 1, logits: 2 };
const JOB = { count: 0, rate: 1, decay: 2, t: 3, shards: 4 }; // the batch's scalars in state.job

// What every thread works on: the net's parameters as one flat array (each layer's weights, then its biases), which of
// them are weights (AdamW decays those), the Adam moments, a gradient slot and a loss per shard, the batch's rows and
// scalars, the input scaling and the datasets. With `shared` it is all on SharedArrayBuffers (the datasets copied there
// once), so it can be posted to worker threads and they work on the same memory.
function trainingState(net, data, valid, batch, posWeight, meanWeight, shared) {
  const Store = shared ? SharedArrayBuffer : ArrayBuffer;
  const make = (Type, n) => new Type(new Store(Math.max(1, n) * Type.BYTES_PER_ELEMENT));
  const copy = (Type, from) => { const out = make(Type, from.length); out.set(from); return out; };
  const table = d => !d ? null : !shared || d.X.buffer instanceof SharedArrayBuffer ? { n: d.n, X: d.X, B: d.B, C: d.C, S: d.S, W: d.W }
    : { n: d.n, X: copy(Float32Array, d.X.subarray(0, d.n * FEATURE_COUNT)), B: copy(Uint8Array, d.B.subarray(0, d.n * NB)),
      C: copy(Uint8Array, d.C.subarray(0, d.n)), S: copy(Float32Array, d.S.subarray(0, d.n * NS)),
      W: copy(Float32Array, d.W.subarray(0, d.n)) };
  const sizes = [net.layers[0].inSize, ...net.layers.map(l => l.outSize)];
  const P = net.layers.reduce((sum, l) => sum + l.w.length + l.b.length, 0);
  const params = make(Float64Array, P), weights = make(Uint8Array, P);
  let at = 0;
  for (const { w, b } of net.layers) {
    params.set(w, at);
    weights.fill(1, at, at += w.length);
    params.set(b, at);
    at += b.length;
  }
  const shards = Math.ceil(batch / SHARD);
  return { sizes, P, params, weights, m: make(Float64Array, P), v: make(Float64Array, P),
    grads: make(Float64Array, shards * P), losses: make(Float64Array, shards), rows: make(Uint32Array, batch),
    job: make(Float64Array, 8), mean: copy(Float64Array, net.mean), scale: copy(Float64Array, net.scale),
    posWeight: copy(Float64Array, posWeight), meanWeight, data: table(data), valid: table(valid),
    logits: make(Float64Array, valid ? valid.n * OUTPUTS : 0) };
}
// The layers as views on the flat parameters.
function layersOf(state) {
  const layers = [];
  for (let l = 0, at = 0; l + 1 < state.sizes.length; l++) {
    const inSize = state.sizes[l], outSize = state.sizes[l + 1];
    layers.push({ inSize, outSize, at, w: state.params.subarray(at, at += inSize * outSize),
      b: state.params.subarray(at, at += outSize) });
  }
  return layers;
}
// Each thread's own working arrays for a state.
const scratches = new WeakMap();
function scratchOf(state) {
  let scratch = scratches.get(state);
  if (!scratch) {
    scratch = { layers: layersOf(state), acts: state.sizes.map(n => new Float64Array(SHARD * n)),
      deltas: state.sizes.map(n => new Float64Array(SHARD * n)), probs: new Float64Array(Math.max(NC, NS)),
      sum: new Float64Array(CHUNK), outs: new Int32Array(Math.max(...state.sizes)) };
    scratches.set(state, scratch);
  }
  return scratch;
}

// Runs item k of a task on the state: shard k's gradient, parameter chunk k's update or held-out rows chunk k's logits.
// scripts/train-pool-worker.js calls it on worker threads.
export function runTask(state, task, k) {
  if (task === TASKS.gradient) shardGradient(state, k);
  else if (task === TASKS.update) updateChunk(state, k);
  else logitsChunk(state, k);
}

// Forward and backward over shard k's rows of the batch, into its gradient slot (the batch mean, so the shards add up
// to the batch's gradient) and loss.
function shardGradient(state, k) {
  const { data, rows, job, P, posWeight, meanWeight, mean, scale } = state, count = job[JOB.count];
  const { layers, acts, deltas, probs, outs } = scratchOf(state);
  const F = FEATURE_COUNT, L = layers.length, from = k * SHARD, bs = Math.min(count, from + SHARD) - from;
  for (let s = 0; s < bs; s++) {
    const r = rows[from + s];
    for (let f = 0; f < F; f++) acts[0][s * F + f] = (data.X[r * F + f] - mean[f]) * scale[f];
  }
  forwardRows(layers, acts, bs);
  // Output gradients.
  const out = acts[L], grad = deltas[L];
  let loss = 0;
  for (let s = 0; s < bs; s++) {
    const r = rows[from + s], o = s * OUTPUTS, rowWeight = data.W[r] / meanWeight;
    for (let j = 0; j < NB; j++) {
      const y = data.B[r * NB + j], p = sigmoid(out[o + j]), weight = rowWeight * (y ? posWeight[j] : 1);
      loss -= weight * Math.log(Math.max(1e-7, y ? p : 1 - p));
      grad[o + j] = weight * (p - y) / count;
    }
    softmaxInto(out, o + C0, NC, probs);
    const c = data.C[r];
    loss -= rowWeight * Math.log(Math.max(1e-7, probs[c]));
    for (let n = 0; n < NC; n++) grad[o + C0 + n] = rowWeight * (probs[n] - (n === c ? 1 : 0)) / count;
    softmaxInto(out, o + S0, NS, probs);
    for (let n = 0; n < NS; n++) {
      const target = data.S[r * NS + n];
      if (target > 0) loss -= 2 * rowWeight * target * Math.log(Math.max(1e-7, probs[n]));
      grad[o + S0 + n] = 2 * rowWeight * (probs[n] - target) / count;
    }
  }
  state.losses[k] = loss;
  // Backpropagation.
  const slot = state.grads.subarray(k * P, (k + 1) * P);
  slot.fill(0);
  for (let l = L - 1; l >= 0; l--) {
    const { inSize, outSize, at, w } = layers[l], a = acts[l], delta = deltas[l + 1];
    const gw = slot.subarray(at, at + w.length), gb = slot.subarray(at + w.length, at + w.length + outSize);
    const da = l ? deltas[l] : null;
    if (da) da.fill(0, 0, bs * inSize);
    for (let s = 0; s < bs; s++) {
      // The outputs with a gradient, four at a time: each input loaded once for the four (the sums still add in
      // output order).
      const ar = s * inSize;
      let live = 0;
      for (let o = 0; o < outSize; o++) if (delta[s * outSize + o] !== 0) outs[live++] = o;
      let n = 0;
      for (; n + 4 <= live; n += 4) {
        const o0 = outs[n], o1 = outs[n + 1], o2 = outs[n + 2], o3 = outs[n + 3];
        const g0 = delta[s * outSize + o0], g1 = delta[s * outSize + o1], g2 = delta[s * outSize + o2], g3 = delta[s * outSize + o3];
        gb[o0] += g0; gb[o1] += g1; gb[o2] += g2; gb[o3] += g3;
        const w0 = o0 * inSize, w1 = o1 * inSize, w2 = o2 * inSize, w3 = o3 * inSize;
        for (let i = 0; i < inSize; i++) {
          const ai = a[ar + i];
          gw[w0 + i] += g0 * ai;
          gw[w1 + i] += g1 * ai;
          gw[w2 + i] += g2 * ai;
          gw[w3 + i] += g3 * ai;
        }
        if (da) {
          for (let i = 0; i < inSize; i++) da[ar + i] = da[ar + i] + g0 * w[w0 + i] + g1 * w[w1 + i] + g2 * w[w2 + i] + g3 * w[w3 + i];
        }
      }
      for (; n < live; n++) {
        const o = outs[n], g = delta[s * outSize + o], wr = o * inSize;
        gb[o] += g;
        if (da) for (let i = 0; i < inSize; i++) { gw[wr + i] += g * a[ar + i]; da[ar + i] += g * w[wr + i]; }
        else for (let i = 0; i < inSize; i++) gw[wr + i] += g * a[ar + i];
      }
    }
    if (da) for (let n = 0; n < bs * inSize; n++) if (a[n] <= 0) da[n] = 0; // ReLU
  }
}

// The layers on the first `bs` rows of acts[0] (inputs, already scaled), into acts[1..]: ReLU between layers, raw
// outputs at the end. Each sum adds the bias, then the inputs in order, as mlp.js forward does, so the outputs are the
// same bit for bit.
function forwardRows(layers, acts, bs) {
  // Four rows at a time, each weight loaded once for the four (every sum still adds in input order).
  for (let l = 0; l < layers.length; l++) {
    const { inSize, outSize, w, b } = layers[l], a = acts[l], z = acts[l + 1], relu = l < layers.length - 1;
    let s = 0;
    for (; s + 4 <= bs; s += 4) {
      const a0 = s * inSize, a1 = a0 + inSize, a2 = a1 + inSize, a3 = a2 + inSize, z0 = s * outSize;
      for (let o = 0; o < outSize; o++) {
        let s0 = b[o], s1 = s0, s2 = s0, s3 = s0;
        for (let i = 0, wr = o * inSize; i < inSize; i++) {
          const wi = w[wr + i];
          s0 += wi * a[a0 + i];
          s1 += wi * a[a1 + i];
          s2 += wi * a[a2 + i];
          s3 += wi * a[a3 + i];
        }
        z[z0 + o] = relu && s0 < 0 ? 0 : s0;
        z[z0 + outSize + o] = relu && s1 < 0 ? 0 : s1;
        z[z0 + 2 * outSize + o] = relu && s2 < 0 ? 0 : s2;
        z[z0 + 3 * outSize + o] = relu && s3 < 0 ? 0 : s3;
      }
    }
    for (; s < bs; s++) for (let o = 0; o < outSize; o++) {
      let sum = b[o];
      for (let i = 0, wr = o * inSize, ar = s * inSize; i < inSize; i++) sum += w[wr + i] * a[ar + i];
      z[s * outSize + o] = relu && sum < 0 ? 0 : sum;
    }
  }
}

// Adds up parameter chunk k's shard gradients in shard order and takes its Adam step (decay on weights only).
function updateChunk(state, k, beta1 = 0.9, beta2 = 0.999) {
  const { P, params, weights, grads, m, v, job } = state, { sum } = scratchOf(state);
  const rate = job[JOB.rate], decay = job[JOB.decay], t = job[JOB.t], shards = job[JOB.shards];
  const from = k * CHUNK, size = Math.min(P, from + CHUNK) - from, c1 = 1 - beta1 ** t, c2 = 1 - beta2 ** t;
  sum.set(grads.subarray(from, from + size));
  for (let shard = 1; shard < shards; shard++) {
    for (let n = 0, g = shard * P + from; n < size; n++) sum[n] += grads[g + n];
  }
  for (let n = 0; n < size; n++) {
    const i = from + n, g = sum[n];
    m[i] = beta1 * m[i] + (1 - beta1) * g;
    v[i] = beta2 * v[i] + (1 - beta2) * g * g;
    params[i] -= rate * ((m[i] / c1) / (Math.sqrt(v[i] / c2) + 1e-8) + (weights[i] ? decay * params[i] : 0));
  }
}

// The net's raw outputs for held-out rows chunk k, SHARD rows at a time.
function logitsChunk(state, k) {
  const { valid, logits, mean, scale } = state, { layers, acts } = scratchOf(state), F = FEATURE_COUNT;
  for (let from = k * LOGIT_ROWS, end = Math.min(valid.n, from + LOGIT_ROWS); from < end; from += SHARD) {
    const bs = Math.min(end, from + SHARD) - from;
    for (let s = 0; s < bs; s++) {
      for (let f = 0, r = (from + s) * F; f < F; f++) acts[0][s * F + f] = (valid.X[r + f] - mean[f]) * scale[f];
    }
    forwardRows(layers, acts, bs);
    logits.set(acts[layers.length].subarray(0, bs * OUTPUTS), from * OUTPUTS);
  }
}

// The net's raw outputs for every row.
function logitsOf(net, data) {
  const F = FEATURE_COUNT, out = new Float64Array(data.n * OUTPUTS), x = new Float64Array(F);
  for (let i = 0; i < data.n; i++) {
    for (let f = 0; f < F; f++) x[f] = (data.X[i * F + f] - net.mean[f]) * net.scale[f];
    out.set(forward(net, x), i * OUTPUTS);
  }
  return out;
}

// Each yes/no head's decision threshold (on the logit): the one with the best F0.5 on the held-out rows (precision
// counts double: a wrong "build it" wastes resources at once, a missed one is caught on the next think). logits: the
// net's outputs for those rows.
function tuneThresholds(net, valid, logits) {
  for (let j = 0; j < NB; j++) {
    const scored = [];
    for (let i = 0; i < valid.n; i++) scored.push([logits[i * OUTPUTS + j], valid.B[i * NB + j], valid.W[i]]);
    const positives = scored.reduce((sum, [, y, w]) => sum + y * w, 0);
    if (!positives) { net.thresholds[j] = 0; continue; }
    scored.sort((a, b) => b[0] - a[0]);
    let tp = 0, fp = 0, best = -1, bestThreshold = 0;
    for (let k = 0; k < scored.length; k++) {
      if (scored[k][1]) tp += scored[k][2]; else fp += scored[k][2];
      if (k + 1 < scored.length && scored[k + 1][0] === scored[k][0]) continue;
      const precision = tp / (tp + fp), recall = tp / positives;
      const f = precision + recall ? 1.25 * precision * recall / (0.25 * precision + recall) : 0;
      if (f > best) {
        best = f;
        bestThreshold = k + 1 < scored.length ? (scored[k][0] + scored[k + 1][0]) / 2 : scored[k][0] - 1e-6;
      }
    }
    // Stay near the plain 0.5 cut unless the data clearly says otherwise.
    net.thresholds[j] = Math.max(-2, Math.min(2, bestThreshold));
  }
}

// Agreement with the scripted labels on `data`: per yes/no head accuracy, precision and recall at the net's thresholds,
// counter-pick accuracy, mean absolute share error, and the overall mean per-head accuracy. logits: the net's outputs
// for the rows, when already worked out.
export function evaluate(net, data, logits = logitsOf(net, data)) {
  const heads = {}, probs = new Float64Array(NS);
  for (let j = 0; j < NB; j++) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (let i = 0; i < data.n; i++) {
      const yes = logits[i * OUTPUTS + j] > net.thresholds[j], y = data.B[i * NB + j], w = data.W[i];
      if (yes && y) tp += w; else if (yes) fp += w; else if (y) fn += w; else tn += w;
    }
    heads[BINARY[j]] = { accuracy: (tp + tn) / (tp + tn + fp + fn || 1), precision: tp / (tp + fp || 1),
      recall: tp / (tp + fn || 1), positives: Math.round(tp + fn) };
  }
  let counterRight = 0, shareError = 0, total = 0;
  for (let i = 0; i < data.n; i++) {
    let best = 0;
    const w = data.W[i];
    total += w;
    for (let k = 1; k < NC; k++) if (logits[i * OUTPUTS + C0 + k] > logits[i * OUTPUTS + C0 + best]) best = k;
    if (best === data.C[i]) counterRight += w;
    softmaxInto(logits, i * OUTPUTS + S0, NS, probs);
    for (let k = 0; k < NS; k++) shareError += w * Math.abs(probs[k] - data.S[i * NS + k]) / NS;
  }
  const counter = counterRight / (total || 1), shares = shareError / (total || 1);
  const accuracies = Object.values(heads).map(h => h.accuracy);
  const overall = (accuracies.reduce((a, b) => a + b, 0) + counter) / (accuracies.length + 1);
  return { heads, counter, shares, overall, rows: data.n };
}
