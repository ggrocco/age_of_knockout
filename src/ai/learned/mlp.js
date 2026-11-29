// A small multilayer perceptron: fully connected layers, ReLU between them, raw outputs (logits) at the end. Pure JS
// and deterministic (no Math.random), so the sim stays reproducible. Training lives in train.js; this file only runs a
// trained network and reads or writes the compact model format (weights as base64 little-endian float32).

// net: { layers: [{ inSize, outSize, w: row-major [out][in], b }] }. Returns the output layer's values.
export function forward(net, input) {
  let activation = input;
  const last = net.layers.length - 1;
  for (let l = 0; l <= last; l++) {
    const { inSize, outSize, w, b } = net.layers[l], z = new Float64Array(outSize);
    for (let o = 0; o < outSize; o++) {
      let sum = b[o];
      for (let i = 0, row = o * inSize; i < inSize; i++) sum += w[row + i] * activation[i];
      z[o] = l < last && sum < 0 ? 0 : sum;
    }
    activation = z;
  }
  return activation;
}

export function encodeFloats(values) {
  const view = new DataView(new ArrayBuffer(values.length * 4));
  for (let i = 0; i < values.length; i++) view.setFloat32(i * 4, values[i], true);
  const bytes = new Uint8Array(view.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export function decodeFloats(base64) {
  const text = atob(base64), view = new DataView(new ArrayBuffer(text.length));
  for (let i = 0; i < text.length; i++) view.setUint8(i, text.charCodeAt(i));
  const out = new Float64Array(text.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

// The stored model ({ sizes, norm: { mean, scale }, layers: [{ w, b }], ... } with base64 arrays) as a runnable net.
export function loadModel(stored) {
  const sizes = stored.sizes;
  const layers = stored.layers.map((layer, l) => ({
    inSize: sizes[l], outSize: sizes[l + 1], w: decodeFloats(layer.w), b: decodeFloats(layer.b),
  }));
  return {
    ...stored, layers, mean: decodeFloats(stored.norm.mean), scale: decodeFloats(stored.norm.scale),
    thresholds: decodeFloats(stored.thresholds),
  };
}
// A runnable net back to the stored form (float32, so a round trip through it is exact from then on).
export function storeModel(net, extra = {}) {
  return {
    ...extra, sizes: net.layers.map(l => l.inSize).concat(net.layers[net.layers.length - 1].outSize),
    norm: { mean: encodeFloats(net.mean), scale: encodeFloats(net.scale) },
    thresholds: encodeFloats(net.thresholds),
    layers: net.layers.map(l => ({ w: encodeFloats(l.w), b: encodeFloats(l.b) })),
  };
}

// Standardises a feature vector with the model's mean and scale, then runs the net.
export function predict(model, x) {
  const input = new Float64Array(x.length);
  for (let i = 0; i < x.length; i++) input[i] = (x[i] - model.mean[i]) * model.scale[i];
  return forward(model, input);
}
