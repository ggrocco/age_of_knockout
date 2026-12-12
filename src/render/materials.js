import * as THREE from 'three';

// One material/draw call per merged model, with per-vertex surface categories.
// The procedural detail is anchored in model space so it does not slide as units move.
const WOOD = new Set([0x7a5230, 0x4e3320, 0x685038, 0x6b4423, 0xa8823f, 0xb5854f]);
const STONE = new Set([0x9a9a92, 0x6f6f68, 0xefe9dc, 0xd9cfb0, 0xa6977b, 0xb3a487, 0xc9baa0, 0xa99a7f]);
const WALL = new Set([0xe6d8b4, 0xd7c7a4, 0xbda77f, 0xcbb890]);
const METAL = new Set([0xb9c0c8, 0xb5803a, 0xf2c230, 0x697678, 0x303a3c]);
// Light sources: fire and embers, lamp lenses and beams, muzzle-flash cores, and the AI Future cyan and magenta neon.
// They emit, so they stay bright in shadow, and on Ultra the bloom pass (lighting.js) haloes them.
const GLOW = new Set([0xff8a2a, 0xffc04a, 0xfff3c2, 0xfff3c0, 0xffe17a, 0xffe9a0, 0x39f3ff, 0xff3df2]);
// With bloom (Ultra) a light mostly emits, 1.9x its colour over a dimmed lit colour: enough to clear the bloom
// threshold, which then draws the halo. Without bloom (Balanced, High, the design pages) stronger emission only tone-maps
// towards white, so a light keeps its lit colour with a little emission on top, staying bright in shadow.
const glow = { emit: { value: 0.35 }, lit: { value: 1 } };
export function setGlowBloom(on) { glow.emit.value = on ? 1.9 : 0.35; glow.lit.value = on ? 0.35 : 1; }
export function surfaceKind(color) {
  return WOOD.has(color) ? 1 : STONE.has(color) ? 2 : WALL.has(color) ? 3 : METAL.has(color) ? 4 : GLOW.has(color) ? 5 : 0;
}

// A shared 32 KiB volume before mipmaps. Hardware interpolates the grain and filters it
// as the camera pulls back, in place of hashing eight corners for every noise sample.
const NOISE_SIDE = 32;
function noiseVolume() {
  const data = new Uint8Array(NOISE_SIDE ** 3);
  let seed = 9127;
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[i] = seed >>> 24;
  }
  const texture = new THREE.Data3DTexture(data, NOISE_SIDE, NOISE_SIDE, NOISE_SIDE);
  texture.format = THREE.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}
const grainMap = noiseVolume();

export function createModelMaterial() {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 });
  material.userData.shared = true;
  material.onBeforeCompile = shader => {
    shader.uniforms.glowEmit = glow.emit; shader.uniforms.glowLit = glow.lit;
    shader.uniforms.grainMap = { value: grainMap };
    shader.vertexShader = `attribute float surface; varying float vSurface; varying vec3 vSurfacePosition;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = surface; vSurfacePosition = position;');
    shader.fragmentShader = `varying float vSurface; varying vec3 vSurfacePosition; uniform float glowEmit, glowLit;
      uniform highp sampler3D grainMap;
      float surfaceNoise(vec3 p) { return texture(grainMap, p / ${NOISE_SIDE.toFixed(1)}).r; }
      ${shader.fragmentShader}`;
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      float patina = surfaceNoise(vSurfacePosition * 15.0);
      float relief = 0.0;
      if (vSurface < 0.5) {
        diffuseColor.rgb *= 0.82 + 0.36 * patina;
      } else if (vSurface < 1.5) {
        float grain = surfaceNoise(vSurfacePosition * vec3(36.0, 2.2, 36.0));
        diffuseColor.rgb *= 0.52 + 0.22 * patina + 0.68 * grain;
        relief = grain * 0.003;
      } else if (vSurface < 3.5) {
        diffuseColor.rgb *= 0.78 + 0.42 * patina;
        relief = patina * 0.012;
        if (vSurface < 2.5) {
          float row = vSurfacePosition.y * 5.0;
          float col = (vSurfacePosition.x + vSurfacePosition.z) * 2.6 + floor(row) * 0.5;
          vec2 seams = abs(fract(vec2(col, row)) - 0.5);
          float joint = smoothstep(0.43, 0.49, max(seams.x, seams.y));
          diffuseColor.rgb *= 1.0 - joint * 0.32;
          relief -= joint * 0.008;
        }
      } else if (vSurface > 3.5 && vSurface < 4.5) { diffuseColor.rgb *= 0.93 + 0.10 * patina; }
      vec3 glowColor = vSurface > 4.5 ? diffuseColor.rgb : vec3(0.0);
      if (vSurface > 4.5) diffuseColor.rgb *= glowLit;
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      if (vSurface > 3.5 && vSurface < 4.5) roughnessFactor = 0.32 + patina * 0.17;
    `).replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
      if (vSurface > 3.5 && vSurface < 4.5) metalnessFactor = 0.7;
    `).replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      totalEmissiveRadiance += glowColor * glowEmit;
    `).replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 qx = dFdx(-vViewPosition), qy = dFdy(-vViewPosition);
      vec3 rx = cross(qy, normal), ry = cross(normal, qx);
      float determinant = dot(qx, rx);
      normal = normalize(abs(determinant) * normal - sign(determinant) * (dFdx(relief) * rx + dFdy(relief) * ry));
    `);
  };
  material.customProgramCacheKey = () => 'ancient-surfaces-v3';
  return material;
}
