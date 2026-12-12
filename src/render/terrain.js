import * as THREE from 'three';
import { createElevation, groundOverlays } from './elevation.js';
import { createGrass } from './grass.js';
import { bakeTerrain } from './terrain-bake.js';

const TEXTURE_SIDE = 128; // the tiling bump and water textures

// Visual noise has its own seed; it never consumes the simulation's RNG.
function hash(x, y, seed) {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

// Signed distance from tile centres to the bank, positive in the water (including walkable fords).
// Interpolation puts the waterline halfway between neighbouring land and water centres.
export function shoreDistances(size, tiles) {
  const shore = new Float32Array(size * size);
  const wet = i => tiles[i] === 1 || tiles[i] === 4;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x, water = wet(i);
    let d = 4;
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      if (x + dx < 0 || y + dy < 0 || x + dx >= size || y + dy >= size) continue;
      if (water !== wet(i + dy * size + dx)) d = Math.min(d, Math.hypot(dx, dy) - 0.5);
    }
    shore[i] = water ? d : -d;
  }
  return shore;
}

function repeatingTexture(data) {
  const texture = new THREE.DataTexture(data, TEXTURE_SIDE, TEXTURE_SIDE);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

// Fine grey noise that roughens the ground's lighting, repeated every 4 tiles.
function createBumpTexture(seed, size) {
  const micro = new Uint8Array(TEXTURE_SIDE * TEXTURE_SIDE * 4);
  for (let i = 0; i < TEXTURE_SIDE * TEXTURE_SIDE; i++) {
    const value = 115 + hash(i % TEXTURE_SIDE, i / TEXTURE_SIDE | 0, seed) * 110;
    micro.set([value, value, value, 255], i * 4);
  }
  const texture = repeatingTexture(micro);
  texture.repeat.set(size / 4, size / 4); texture.needsUpdate = true;
  return texture;
}

// Include one tile of dry margin for the rounded, moving waterline. Picking stays on the ground.
function createWaterGeometry(size, tiles, shore) {
  const positions = [], uvs = [], fords = [];
  // Give shared corners the same tint on both sides of a crossing. Dry neighbours don't
  // dilute the tint where the path meets the bank.
  const corners = new Float32Array((size + 1) ** 2);
  for (let y = 0; y <= size; y++) for (let x = 0; x <= size; x++) {
    let wet = 0, ford = 0;
    for (let j = y - 1; j <= y; j++) for (let i = x - 1; i <= x; i++) {
      if (i < 0 || j < 0 || i >= size || j >= size) continue;
      const tile = tiles[j * size + i];
      if (tile === 1 || tile === 4) wet++;
      if (tile === 4) ford++;
    }
    if (wet) corners[y * (size + 1) + x] = ford / wet;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (shore[y * size + x] < -1) continue;
    for (const [px, py] of [[x,y], [x,y+1], [x+1,y], [x+1,y], [x,y+1], [x+1,y+1]]) {
      positions.push(px, 0.025, py); uvs.push(px / 4, py / 4); fords.push(corners[py * (size + 1) + px]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('ford', new THREE.Float32BufferAttribute(fords, 1));
  geometry.computeVertexNormals();
  return geometry;
}

// Store two slopes, wave height and a network of focused light in one repeating texture.
// The last channel measures proximity to a boundary between adjacent Voronoi cells.
function createWaveTexture(seed) {
  const data = new Uint8Array(TEXTURE_SIDE * TEXTURE_SIDE * 4), tau = Math.PI * 2;
  const cells = 8, jitter = (x, y, salt) => 0.16 + 0.68 * hash((x + cells) % cells, (y + cells) % cells, seed + salt);
  for (let y = 0; y < TEXTURE_SIDE; y++) for (let x = 0; x < TEXTURE_SIDE; x++) {
    const u = x / TEXTURE_SIDE * tau, v = y / TEXTURE_SIDE * tau;
    const a = u * 4 + v * 3 + 1.6 * Math.sin(u - v * 2) + Math.sin(v * 3);
    const b = u * 9 - v * 5 + 2.3 * Math.sin(v * 3 + u) + Math.sin(u * 4);
    const c = u * 16 + v * 13 + 2.8 * Math.sin(u * 2 - v * 3);
    const dx = Math.cos(a) * 0.31 + Math.cos(b) * 0.25 + Math.cos(c) * 0.14;
    const dy = Math.cos(a) * 0.23 - Math.cos(b) * 0.15 + Math.cos(c) * 0.12;
    const height = Math.sin(a) * 0.55 + Math.sin(b) * 0.3 + Math.sin(c) * 0.15;
    const px = cells * x / TEXTURE_SIDE, py = cells * y / TEXTURE_SIDE;
    let first = Infinity, second = Infinity;
    for (let j = Math.floor(py) - 1; j <= Math.floor(py) + 1; j++) {
      for (let i = Math.floor(px) - 1; i <= Math.floor(px) + 1; i++) {
        const d = (px - i - jitter(i, j, 3)) ** 2 + (py - j - jitter(i, j, 7)) ** 2;
        if (d < first) { second = first; first = d; }
        else if (d < second) second = d;
      }
    }
    const light = Math.max(0, 1 - 6 * (Math.sqrt(second) - Math.sqrt(first)));
    data.set([(1 + dx) * 127, (1 + dy) * 127, (1 + height) * 127, light * 255], (y * TEXTURE_SIDE + x) * 4);
  }
  const texture = repeatingTexture(data);
  texture.needsUpdate = true;
  return texture;
}

// With a fixed orthographic view the sky reflection and sun glints depend only on wave slope.
// Shade the surface directly, including the bank, in the same transparent draw on all presets.
function createWaterMaterial(waves, waterTime, shoreMap, size) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { waterTime, waves: { value: waves }, shoreMap: { value: shoreMap }, mapSize: { value: size } },
    vertexShader: `
      attribute float ford;
      varying float waterFord;
      varying vec2 waterWorld;
      void main() {
        waterFord = ford;
        waterWorld = position.xz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform float waterTime, mapSize;
      uniform sampler2D shoreMap, waves;
      varying float waterFord;
      varying vec2 waterWorld;
      void main() {
        vec2 p = waterWorld;
        float depth = (texture2D(shoreMap, vec2(p.x, mapSize - p.y) / mapSize).a - 0.5) * 8.0;
        vec4 swell = texture2D(waves, p * 0.115 + vec2(-0.012, 0.019) * waterTime);
        vec4 ripple = texture2D(waves, p.yx * 0.21 + vec2(0.025, -0.015) * waterTime + 0.053 * swell.xy);
        vec2 slope = (swell.xy - 0.5) + (ripple.yx - 0.5) * 0.75;
        float lift = swell.z - 0.5 + 0.48 * (ripple.z - 0.5);
        float edge = depth + 0.2 * lift + 0.14 * slope.x;
        float ford = smoothstep(0.26, 0.67, waterFord + 0.18 * slope.y);
        float shallow = 1.0 - smoothstep(0.0, 2.7, depth + 0.24 * lift);
        vec3 sea = mix(vec3(0.012, 0.105, 0.22), vec3(0.035, 0.52, 0.44), shallow);
        sea = mix(sea, vec3(0.31, 0.52, 0.37), ford);
        sea *= 1.0 + 0.24 * lift;
        float caustic = texture2D(waves, p * 0.18 - 0.048 * slope + waterTime * 0.006).a;
        sea += vec3(0.1,0.16,0.11) * (caustic + 0.48 * ripple.a) * max(shallow, ford);
        float sky = smoothstep(0.04, 0.44, slope.x + slope.y);
        float sun = smoothstep(0.42, 0.58, slope.x + slope.y * 0.47);
        sea += vec3(0.055,0.115,0.15) * sky + vec3(1.22,1.08,0.76) * sun;
        float foam = 1.0 - smoothstep(0.02, 0.15, abs(edge - 0.07));
        float crest = 1.0 - smoothstep(0.0, 0.055, abs(edge - 0.3 - 0.15 * swell.z));
        float froth = foam * (0.46 + ripple.z * 0.48) + crest * smoothstep(0.35, 0.8, swell.z) * 0.5;
        sea = mix(sea, vec3(0.89, 1.0, 0.95), froth);
        gl_FragColor = vec4(sea, 0.87 * smoothstep(-0.09, 0.08, edge));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// Red = knowledge/visibility, green = occupancy. Decorative grass never reveals
// unseen terrain or pokes through completed or newly placed buildings.
function updateGrassMask(maskData, game, size, tiles) {
  const player = game.players[0];
  for (let i = 0; i < size * size; i++) {
    maskData[i * 4] = player.visible[i] ? 255 : player.explored[i] ? 100 : 0;
    maskData[i * 4 + 1] = game.occAt(i % size, i / size | 0) || tiles[i] >= 2 ? 255 : 0; // no grass on ore or shallows either
    maskData[i * 4 + 3] = 255;
  }
}

export function createTerrain(game, renderer, preset) {
  const { size, tiles } = game.map;
  const shore = shoreDistances(size, tiles);
  const elevation = createElevation(game.map, game.seed), overlays = groundOverlays(elevation, size);
  const geometry = new THREE.PlaneGeometry(size, size, size, size);
  const { position } = geometry.attributes;
  for (let i = 0; i < position.count; i++) position.setZ(i, elevation.heights[i]);
  geometry.computeVertexNormals();
  const baked = bakeTerrain(renderer, game.map, game.seed, shore, 24, elevation), texture = baked.texture;
  const bumpTexture = createBumpTexture(game.seed, size);
  const material = new THREE.MeshLambertMaterial({ map: texture, bumpMap: bumpTexture, bumpScale: 0.075 });
  const ground = new THREE.Mesh(geometry, material);
  ground.rotation.x = -Math.PI / 2; ground.position.set(size / 2, 0, size / 2); ground.receiveShadow = true;

  const waterGeometry = createWaterGeometry(size, tiles, shore);
  const waves = createWaveTexture(game.seed);
  const waterTime = { value: 0 };
  const water = new THREE.Mesh(waterGeometry, createWaterMaterial(waves, waterTime, texture, size));
  water.raycast = () => {};

  const maskData = new Uint8Array(size * size * 4), mask = new THREE.DataTexture(maskData, size, size);
  mask.magFilter = mask.minFilter = THREE.NearestFilter;
  const grass = createGrass(game, mask, undefined, elevation.heightAt);
  grass.setCount(preset.grass);
  let maskStamp = -1, terrainStamp = game.terrainVersion;
  return {
    ground, water, grass: grass.mesh, elevation, drape: overlays.drape,
    setQuality(next) { grass.setCount(next.grass); },
    // The small grid is uploaded only when ore patches change; pixels are repainted on the GPU.
    refresh() {
      if (terrainStamp === game.terrainVersion) return;
      baked.refresh(game.terrainVersion);
      terrainStamp = game.terrainVersion;
    },
    update(t, fogEnabled = true) {
      waterTime.value = t;
      grass.update(t, fogEnabled);
      // Vision only changes every 4 ticks.
      if (maskStamp !== game.time && (game.time % 4 === 0 || maskStamp < 0)) {
        maskStamp = game.time;
        updateGrassMask(maskData, game, size, tiles);
        mask.needsUpdate = true;
      }
    },
    dispose() { overlays.dispose(); baked.dispose(); bumpTexture.dispose(); waves.dispose(); mask.dispose(); },
  };
}
