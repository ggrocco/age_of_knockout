import * as THREE from 'three';

// The baking pass: a full-screen quad whose fragment shader paints the terrain from the tile grid.
function createBakeMaterial(input, { size, starts }, seed, side) {
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      terrainGrid: { value: input }, terrainSeed: { value: seed >>> 0 },
      terrainSize: { value: size }, textureSide: { value: side },
      camps: { value: starts.map(start => new THREE.Vector2(start.x + 0.5, start.y + 0.5)) },
    },
    vertexShader: 'in vec3 position; void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    defines: { CAMP_COUNT: starts.length }, fragmentShader: FRAGMENT,
    depthTest: false, depthWrite: false,
  });
}

// Renders `scene` into `target`, then restores the renderer's own target, viewport and scissor.
function renderInto(renderer, target, side, scene, beforeRender) {
  const previous = renderer.getRenderTarget(), viewport = renderer.getViewport(new THREE.Vector4());
  const scissor = renderer.getScissor(new THREE.Vector4()), scissorTest = renderer.getScissorTest();
  try {
    beforeRender();
    renderer.setRenderTarget(target); renderer.setViewport(0, 0, side, side); renderer.setScissorTest(false);
    renderer.render(scene, new THREE.Camera());
  } finally {
    renderer.setRenderTarget(previous); renderer.setViewport(viewport);
    renderer.setScissor(scissor); renderer.setScissorTest(scissorTest);
  }
}

// The small simulation grid stays on the CPU. The millions of decorative pixels
// are generated into a mipmapped GPU texture, never read back during play.
export function bakeTerrain(renderer, map, seed, shore, scale = 24, elevation) {
  const { size, tiles } = map;
  // Per tile: red = tile type, green = signed shore distance (positive in water).
  const grid = new Float32Array(size * size * 4);
  // Blue and alpha hold altitude and slope. Only the tile type can change during play.
  if (elevation) for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const i = (z * size + x) * 4, at = elevation.heightAt;
    grid[i + 2] = at(x + 0.5, z + 0.5);
    grid[i + 3] = Math.hypot(at(x + 1, z + 0.5) - at(x, z + 0.5), at(x + 0.5, z + 1) - at(x + 0.5, z));
  }
  const updateGrid = () => {
    for (let i = 0; i < size * size; i++) { grid[i * 4] = tiles[i]; grid[i * 4 + 1] = shore[i]; }
    input.needsUpdate = true;
  };
  const input = new THREE.DataTexture(grid, size, size, THREE.RGBAFormat, THREE.FloatType);
  const side = Math.min(size * scale, renderer.capabilities.maxTextureSize);
  const target = new THREE.WebGLRenderTarget(side, side, {
    type: THREE.UnsignedByteType, colorSpace: THREE.SRGBColorSpace,
    minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: false,
  });
  target.texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const material = createBakeMaterial(input, map, seed, side);
  const geometry = new THREE.PlaneGeometry(2, 2), scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));
  const render = () => renderInto(renderer, target, side, scene, updateGrid);
  const disposeTarget = target.dispose.bind(target);
  target.dispose = () => { input.dispose(); geometry.dispose(); material.dispose(); disposeTarget(); };
  let stamp;
  target.refresh = version => {
    if (version === stamp) return;
    render();
    stamp = version;
  };
  try { render(); } catch (error) { target.dispose(); throw error; }
  return target;
}

const FRAGMENT = `
precision highp float;
precision highp int;
uniform highp sampler2D terrainGrid;
uniform uint terrainSeed;
uniform float terrainSize;
uniform float textureSide;
uniform vec2 camps[CAMP_COUNT];
out vec4 bakedColor;
float hash(ivec2 p, uint seed) {
  uint n = uint(p.x) * 374761393u ^ uint(p.y) * 668265263u ^ seed;
  n = (n ^ (n >> 13u)) * 1274126177u;
  return float(n ^ (n >> 16u)) / 4294967295.0;
}
float noise(vec2 p, uint seed) {
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i,seed),hash(i+ivec2(1,0),seed),f.x),
    mix(hash(i+ivec2(0,1),seed),hash(i+ivec2(1,1),seed),f.x),f.y);
}
vec4 cell(ivec2 p) { return texelFetch(terrainGrid, clamp(p,ivec2(0),ivec2(int(terrainSize)-1)),0); }
float oreAt(ivec2 p) {
  if (any(lessThan(p,ivec2(0))) || any(greaterThanEqual(p,ivec2(int(terrainSize))))) return 0.0;
  return cell(p).r;
}
float oreWeight(vec2 p, float kind) {
  ivec2 tile = ivec2(floor(p)); vec2 f = fract(p); float d = 1.0;
  if (oreAt(tile+ivec2(-1,0)) != kind) d = min(d,f.x);
  if (oreAt(tile+ivec2(1,0)) != kind) d = min(d,1.0-f.x);
  if (oreAt(tile+ivec2(0,-1)) != kind) d = min(d,f.y);
  if (oreAt(tile+ivec2(0,1)) != kind) d = min(d,1.0-f.y);
  if (oreAt(tile+ivec2(-1,-1)) != kind) d = min(d,length(f));
  if (oreAt(tile+ivec2(1,-1)) != kind) d = min(d,length(vec2(1.0-f.x,f.y)));
  if (oreAt(tile+ivec2(-1,1)) != kind) d = min(d,length(vec2(f.x,1.0-f.y)));
  if (oreAt(tile+ivec2(1,1)) != kind) d = min(d,length(1.0-f));
  return clamp((d+(noise(p*3.1,terrainSeed+57u)-0.5)*0.2)/0.25,0.0,1.0);
}
vec3 oreColor(vec2 p, ivec2 pixel, float kind) {
  float rough = noise(p*1.7,terrainSeed+41u), fine = noise(p*6.0,terrainSeed+43u)-0.5;
  if (kind == 2.0) {
    if (hash(pixel >> 1,terrainSeed+71u) > 0.965 && fine > -0.1) return vec3(224.0,186.0,66.0);
    return vec3(114.0,102.0,82.0)+rough*vec3(28.0,24.0,16.0)+fine*vec3(22.0,20.0,14.0);
  }
  float crack = abs(noise(p*2.3,terrainSeed+83u)-0.5) < 0.022 ? 0.62 : 1.0;
  return (vec3(124.0,122.0,116.0)+rough*vec3(26.0,25.0,22.0)+fine*vec3(20.0,20.0,18.0))*crack;
}
vec3 landscape(vec2 p) {
  vec2 q = p - 0.5; ivec2 i = ivec2(floor(q)); vec2 f = fract(q);
  return mix(mix(cell(i).gba,cell(i+ivec2(1,0)).gba,f.x),
    mix(cell(i+ivec2(0,1)).gba,cell(i+ivec2(1,1)).gba,f.x),f.y);
}
vec3 linearColor(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
// A worn yard with forked paths that dwindle into the grass. Decorative only, independent of orders.
float pathWear(vec2 p, float rough) {
  float wear = 0.0;
  for (int i = 0; i < CAMP_COUNT; ++i) {
    vec2 q = p - camps[i];
    float d = length(q);
    if (d > 9.0) continue;
    float yard = 1.0 - smoothstep(1.45, 2.55, d + rough);
    float bend = 0.52 * sin(q.y * 0.87) - 0.16 * q.y;
    float track = abs(q.x + bend);
    float fork = abs(q.y - 0.37 * q.x - 0.54 * sin(q.x * 0.92));
    float edge = min(track, fork + 0.1) + rough * 0.57 + d * 0.045;
    float trail = (1.0 - smoothstep(0.32, 0.88, edge)) * (1.0 - smoothstep(4.0, 9.0, d));
    wear = max(wear, max(yard, trail));
  }
  return wear;
}
// Tiny stones with a light-facing bevel and a cast shadow, baked once into sandy and worn ground.
vec3 gravel(vec3 color, vec2 p, float amount) {
  vec2 grid = p * 2.7;
  ivec2 i = ivec2(floor(grid));
  float roll = hash(i, terrainSeed + 42u);
  if (roll > amount) return color;
  vec2 center = vec2(hash(i, terrainSeed + 44u), hash(i, terrainSeed + 45u));
  vec2 v = (fract(grid) - 0.24 - center * 0.52) * vec2(0.85, 1.24);
  float r = 0.07 + center.x * 0.135;
  color *= 1.0 - 0.37 * (1.0 - smoothstep(r, r + 0.09, length(v - vec2(0.07, -0.04))));
  vec3 pebble = mix(vec3(99.,80.,58.), vec3(213.,193.,152.), smoothstep(-r,r,v.y-v.x));
  return mix(color, pebble, 1.0 - smoothstep(r - 0.06,r + 0.03,length(v)));
}
void main() {
  // CanvasTexture flipped the original image vertically. Match that world orientation
  // and the old integer pixel coordinates, including the half-pixel offset.
  vec2 pixel = vec2(gl_FragCoord.x - 0.5, textureSide - gl_FragCoord.y - 0.5);
  vec2 p = pixel * terrainSize / textureSide;
  float broad = noise(p * 0.22, terrainSeed), detail = noise(p * 2.7, terrainSeed + 9u);
  float grain = hash(ivec2(pixel), terrainSeed + 31u) - 0.5;
  vec3 land = landscape(p);
  float shore = land.x + (detail - 0.5) * 0.13;
  vec3 color;
  float wear = 0.0;
  float kind = cell(ivec2(floor(p))).r;
  if (shore > 0.0) {
    color = mix(vec3(100.0,142.0,122.0), vec3(19.0,49.0,71.0), smoothstep(0.0, 2.8, shore));
  } else {
    float meadow = noise(p * 0.86, terrainSeed + 11u);
    float tufts = noise(p * vec2(7.8,5.4), terrainSeed + 33u);
    float rough = (detail - 0.5) * 0.48 + (meadow - 0.5) * 0.58 + (tufts - 0.5) * 0.26;
    wear = pathWear(p, rough);
    float sun = smoothstep(0.24,0.85,broad + rough * 0.2);
    color = mix(vec3(71.,100.,55.),vec3(132.,140.,69.),sun);
    color += (meadow - 0.5) * vec3(22.,21.,12.) + (tufts - 0.5) * vec3(28.,28.,12.);
    // Drier hilltops and broken seams of exposed earth on the steeper slopes.
    float high = smoothstep(0.36, 1.95, land.y + rough * 0.42);
    color += high * vec3(32., 14., -5.);
    float bank = smoothstep(0.24, 0.36, land.z + rough * 0.15);
    float seam = noise(p * vec2(1.9, 3.8) + land.y * 5.0, terrainSeed + 67u);
    vec3 shale = mix(vec3(83., 71., 59.), vec3(175., 152., 109.), seam);
    color = mix(color, shale, bank * smoothstep(0.25, 0.67, meadow + rough) * 0.8);
    float soil = max(0.55 * smoothstep(0.76,0.95,broad + rough * 0.24), wear);
    color = mix(color, vec3(159.,124.,84.) + (meadow - 0.5) * 28.0, soil);
  }
  float sand = smoothstep(-1.0, -0.25, shore + (detail - 0.5) * 0.42);
  vec3 beach = mix(vec3(196.0,169.0,112.0),vec3(150.0,129.0,90.0),smoothstep(-0.24, 0.0, shore));
  color = mix(color, beach, sand * (1.0 - smoothstep(0.0, 0.4, shore)));
  if (shore < 0.15) color = gravel(color, p, 0.013 + 0.28 * sand + 0.25 * wear);
  if (kind == 2.0 || kind == 3.0) color = mix(color,oreColor(p,ivec2(pixel),kind),oreWeight(p,kind));
  color = clamp(color+(detail-0.5)*17.0+grain*13.0,0.0,255.0);
  // The sRGB render attachment encodes linear output. Subsequent terrain sampling
  // therefore has exactly the same color-space contract as the old canvas texture.
  // The ground is opaque. Reuse its linear alpha channel for the water shader's bank contours.
  bakedColor = vec4(linearColor(color/255.0), 0.5 + shore / 8.0);
}
`;
