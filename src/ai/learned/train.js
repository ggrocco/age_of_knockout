// Training for the learned policy: behaviour cloning of the scripted bot. A dataset holds one row per bot think: the
// feature vector (features.js) and the scripted rules' intents for that state (teacherIntents in bot.js) as labels.
// The net (mlp.js) has one output per yes/no intent (sigmoid, weighted cross-entropy), a 6-way counter-pick (softmax)
// and the 4-way villager split (softmax against the scripted shares). Mini-batch Adam; seeded, so a run repeats.
// DOM-free: scripts and tests run it under Node.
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
// seed, valid (a held-out dataset for the thresholds and the report), log (called with each epoch's summary).
export function train(data, { hidden = [96, 96], epochs = 12, batch = 256, lr = 2e-3, decay = 1e-4, seed = 1,
  valid = null, log = null, net = null } = {}) {
  const F = FEATURE_COUNT, sizes = [F, ...hidden, OUTPUTS];
  // A net passed in is trained on (DAgger rounds): it keeps the input scaling it learned with.
  if (!net) net = Object.assign(createNet(sizes, seed), normaliser(data));
  const posWeight = positiveWeights(data), rng = makeRng(seed + 7);
  let meanWeight = 0;
  for (let i = 0; i < data.n; i++) meanWeight += data.W[i] / data.n;
  const adam = net.layers.map(l => ({ mw: new Float64Array(l.w.length), vw: new Float64Array(l.w.length),
    mb: new Float64Array(l.b.length), vb: new Float64Array(l.b.length) }));
  const order = Uint32Array.from({ length: data.n }, (_, i) => i);
  const steps = Math.max(1, Math.ceil(data.n / batch) * epochs);
  let step = 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    for (let i = data.n - 1; i > 0; i--) { const j = rng.int(i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    let loss = 0;
    for (let start = 0; start < data.n; start += batch) {
      const rows = order.subarray(start, Math.min(data.n, start + batch));
      const rate = lr * 0.5 * (1 + Math.cos(Math.PI * step / steps));
      loss += trainBatch(net, data, rows, posWeight, meanWeight, adam, rate, decay, ++step);
    }
    const summary = { epoch: epoch + 1, loss: loss / data.n };
    if (valid && (epoch + 1 === epochs || log)) summary.valid = evaluate(net, valid).overall;
    log?.(summary);
  }
  if (valid) tuneThresholds(net, valid);
  return net;
}

// One Adam step on the rows; returns the summed loss.
function trainBatch(net, data, rows, posWeight, meanWeight, adam, rate, decay, t) {
  const F = FEATURE_COUNT, L = net.layers.length, bs = rows.length;
  const acts = [new Float64Array(bs * F)];
  for (let s = 0; s < bs; s++) {
    const r = rows[s];
    for (let f = 0; f < F; f++) acts[0][s * F + f] = (data.X[r * F + f] - net.mean[f]) * net.scale[f];
  }
  for (let l = 0; l < L; l++) {
    const { inSize, outSize, w, b } = net.layers[l], a = acts[l], z = new Float64Array(bs * outSize);
    for (let s = 0; s < bs; s++) for (let o = 0; o < outSize; o++) {
      let sum = b[o];
      for (let i = 0, wr = o * inSize, ar = s * inSize; i < inSize; i++) sum += w[wr + i] * a[ar + i];
      z[s * outSize + o] = l < L - 1 && sum < 0 ? 0 : sum;
    }
    acts.push(z);
  }
  // Output gradients.
  const out = acts[L], grad = new Float64Array(bs * OUTPUTS), probs = new Float64Array(Math.max(NC, NS));
  let loss = 0;
  for (let s = 0; s < bs; s++) {
    const r = rows[s], o = s * OUTPUTS, rowWeight = data.W[r] / meanWeight;
    for (let j = 0; j < NB; j++) {
      const y = data.B[r * NB + j], p = sigmoid(out[o + j]), weight = rowWeight * (y ? posWeight[j] : 1);
      loss -= weight * Math.log(Math.max(1e-7, y ? p : 1 - p));
      grad[o + j] = weight * (p - y) / bs;
    }
    softmaxInto(out, o + C0, NC, probs);
    const c = data.C[r];
    loss -= rowWeight * Math.log(Math.max(1e-7, probs[c]));
    for (let k = 0; k < NC; k++) grad[o + C0 + k] = rowWeight * (probs[k] - (k === c ? 1 : 0)) / bs;
    softmaxInto(out, o + S0, NS, probs);
    for (let k = 0; k < NS; k++) {
      const target = data.S[r * NS + k];
      if (target > 0) loss -= 2 * rowWeight * target * Math.log(Math.max(1e-7, probs[k]));
      grad[o + S0 + k] = 2 * rowWeight * (probs[k] - target) / bs;
    }
  }
  // Backpropagation and the Adam update.
  let delta = grad;
  for (let l = L - 1; l >= 0; l--) {
    const { inSize, outSize, w, b } = net.layers[l], a = acts[l];
    const gw = new Float64Array(w.length), gb = new Float64Array(outSize), da = l ? new Float64Array(bs * inSize) : null;
    for (let s = 0; s < bs; s++) for (let o = 0; o < outSize; o++) {
      const g = delta[s * outSize + o];
      if (g === 0) continue;
      gb[o] += g;
      const wr = o * inSize, ar = s * inSize;
      if (da) for (let i = 0; i < inSize; i++) { gw[wr + i] += g * a[ar + i]; da[ar + i] += g * w[wr + i]; }
      else for (let i = 0; i < inSize; i++) gw[wr + i] += g * a[ar + i];
    }
    if (da) for (let k = 0; k < da.length; k++) if (a[k] <= 0) da[k] = 0; // ReLU
    adamStep(w, gw, adam[l].mw, adam[l].vw, rate, decay, t);
    adamStep(b, gb, adam[l].mb, adam[l].vb, rate, 0, t);
    delta = da;
  }
  return loss;
}
function adamStep(param, grad, m, v, rate, decay, t, beta1 = 0.9, beta2 = 0.999) {
  const c1 = 1 - beta1 ** t, c2 = 1 - beta2 ** t;
  for (let i = 0; i < param.length; i++) {
    m[i] = beta1 * m[i] + (1 - beta1) * grad[i];
    v[i] = beta2 * v[i] + (1 - beta2) * grad[i] * grad[i];
    param[i] -= rate * ((m[i] / c1) / (Math.sqrt(v[i] / c2) + 1e-8) + decay * param[i]);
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
// counts double: a wrong "build it" wastes resources at once, a missed one is caught on the next think).
function tuneThresholds(net, valid) {
  const logits = logitsOf(net, valid);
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
// counter-pick accuracy, mean absolute share error, and the overall mean per-head accuracy.
export function evaluate(net, data) {
  const logits = logitsOf(net, data), heads = {}, probs = new Float64Array(NS);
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
