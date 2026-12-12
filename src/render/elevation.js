import * as THREE from 'three';

// Heights belong to tile corners. Keep the land gentle enough that the fixed camera can
// always see the ground behind a ridge, and the coast flat across the moving foam line.
const PEAK = 2.4;
const HEIGHT_SCALE = 0.65;
export function createElevation({ size, starts, tiles }, seed) {
  const side = size + 1, heights = new Float32Array(side * side);
  const angle = (Math.imul(seed, 2654435761) >>> 0) * (Math.PI / 2147483648);
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let z = 0; z <= size; z++) for (let x = 0; x <= size; x++) {
    // Cosines about the centre give opposite players matching contours on symmetric maps.
    const u = (x - size / 2) * c - (z - size / 2) * s;
    const v = (z - size / 2) * c + (x - size / 2) * s;
    const ridge = 0.88 + 0.74 * Math.cos(u * 0.34 + 0.86 * Math.sin(v * 0.31))
      + 0.52 * Math.cos(v * 0.42 - u * 0.15) + 0.31 * Math.cos(u * 0.51 + v * 0.32);
    heights[z * side + x] = Math.max(0, Math.min(PEAK, ridge));
  }
  // Keep a level clearing for each starting town, and taper the map down to the border.
  for (let i = 0; i < side; i++) {
    heights[i] = heights[size * side + i] = heights[i * side] = heights[i * side + size] = 0;
  }
  for (const start of starts) {
    for (let z = start.y - 2; z <= start.y + 3; z++) for (let x = start.x - 2; x <= start.x + 3; x++) {
      if (x >= 0 && z >= 0 && x <= size && z <= size) heights[z * side + x] = 0;
    }
  }
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const tile = tiles[z * size + x];
    if (tile !== 1 && tile !== 4) continue;
    const i = z * side + x;
    heights[i] = heights[i + 1] = heights[i + side] = heights[i + side + 1] = 0;
  }
  // A pair of sweeps bounds each step to 0.32 tiles, including beside rivers and level clearings.
  for (const d of [1, -1]) {
    for (let z = d > 0 ? 1 : size - 1; z > 0 && z < size; z += d) {
      for (let x = d > 0 ? 1 : size - 1; x > 0 && x < size; x += d) {
        const i = z * side + x;
        heights[i] = Math.min(heights[i], 0.32 + Math.min(heights[i - d], heights[i - side * d]),
          0.45 + Math.min(heights[i - side * d - 1], heights[i - side * d + 1]));
      }
    }
  }
  // Scale after leaving room for shore ripples so gentler hills keep the same footprint.
  for (let i = 0; i < heights.length; i++) heights[i] = Math.max(0, heights[i] - 0.32) * HEIGHT_SCALE;

  // Match PlaneGeometry's two triangles exactly, including at the outer edge.
  function heightAt(x, z) {
    x = Math.max(0, Math.min(size, x)); z = Math.max(0, Math.min(size, z));
    const left = Math.min(size - 1, Math.floor(x)), top = Math.min(size - 1, Math.floor(z));
    const i = top * side + left, dx = x - left, dz = z - top;
    const a = heights[i], b = heights[i + 1], l = heights[i + side], r = heights[i + side + 1];
    return dx + dz <= 1 ? a + (b - a) * dx + (l - a) * dz : r + (l - r) * (1 - dx) + (b - r) * (1 - dz);
  }
  function foundation(x, z, width) {
    let high = 0, low = PEAK;
    for (let j = z; j <= z + width; j++) for (let i = x; i <= x + width; i++) {
      const y = heightAt(i, j);
      high = Math.max(high, y); low = Math.min(low, y);
    }
    return { high, depth: high - low };
  }
  // Bisection on the camera ray avoids checking all 25,088 triangles on each pointer move.
  // The steepest possible rise along the ray is smaller than the camera's descent.
  function pick({ origin, direction }) {
    let lo = 0, hi = PEAK;
    const dx = direction.x / direction.y, dz = direction.z / direction.y;
    const x = origin.x - origin.y * dx, z = origin.z - origin.y * dz;
    for (let i = 0; i < 18; i++) {
      const y = (lo + hi) / 2;
      if (heightAt(x + dx * y, z + dz * y) > y) lo = y;
      else hi = y;
    }
    const px = x + dx * lo, pz = z + dz * lo;
    return px >= 0 && px <= size && pz >= 0 && pz <= size ? { x: px, y: pz } : null;
  }
  return { heights, heightAt, foundation, pick };
}

// Drape instanced contact shadows, selection and order rings over the same corner grid.
// These overlays have few vertices. A single small texture avoids per-frame CPU geometry edits.
export function groundOverlays({ heights }, size) {
  const texture = new THREE.DataTexture(heights, size + 1, size + 1, THREE.RedFormat, THREE.FloatType);
  texture.needsUpdate = true;
  function drape(material, offset) {
    material.onBeforeCompile = shader => {
      shader.uniforms.elevation = { value: texture };
      shader.vertexShader = 'uniform highp sampler2D elevation;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        vec4 point = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          point = instanceMatrix * point;
        #endif
        point = modelMatrix * point;
        vec2 p = clamp(point.xz, vec2(0.), vec2(textureSize(elevation, 0) - 1));
        ivec2 i = min(ivec2(p), textureSize(elevation, 0) - 2);
        vec2 f = p - vec2(i);
        ivec2 stepXZ = ivec2(1, 0);
        if (f.x + f.y > 1.0) {
          i += ivec2(1); f = 1.0 - f; stepXZ = -stepXZ;
        }
        point.y = dot(vec3(1.0 - f.x - f.y, f),
          vec3(texelFetch(elevation, i, 0).r, texelFetch(elevation, i + stepXZ, 0).r,
               texelFetch(elevation, i + stepXZ.yx, 0).r)) + ${offset.toFixed(3)};
        vec4 mvPosition = viewMatrix * point;
        gl_Position = projectionMatrix * mvPosition;
      `);
    };
    material.customProgramCacheKey = () => 'ground-overlay-' + offset;
    return material;
  }
  return { drape, dispose: () => texture.dispose() };
}
