import * as THREE from 'three';

// Seven blades and three small flower heads. The two triangles per flower collapse on plain grass.
// Even a flowering clump uses fewer triangles than five segmented blades.
function clumpGeometry() {
  const positions = [], colors = [], petals = [];
  for (let blade = 0; blade < 7; blade++) {
    const angle = blade * 2.4, c = Math.cos(angle), s = Math.sin(angle);
    const height = 0.29 - blade * 0.028, reach = 0.035 + blade * 0.04;
    const vertex = (x, y, bend, flower = 0) => {
      positions.push(x * c + bend * s, y, -x * s + bend * c);
      colors.push(0.22 + y * 4.1, 0.38 + y * 3.1, 0.09 + y * 1.2);
      petals.push(flower);
    };
    vertex(-0.037, 0, blade * 0.015); vertex(0.037, 0, blade * 0.015); vertex(0, height, reach);
    if (blade < 3) {
      for (const side of [-1, 1]) {
        vertex(-0.05, height, reach, 1); vertex(0, height + 0.034, reach + side * 0.057, 1);
        vertex(0.05, height, reach, 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('petal', new THREE.Float32BufferAttribute(petals, 1));
  geometry.computeVertexNormals();
  return geometry;
}

// Blades sway in the wind; the ground mask hides them on occupied tiles and in unexplored fog, and dims them in
// explored fog.
function grassMaterial(game, mask, time, fog) {
  const material = new THREE.MeshLambertMaterial({ color: 0xa8b776, vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.uniforms.grassTime = time; shader.uniforms.groundMask = { value: mask }; shader.uniforms.showFog = fog;
    shader.vertexShader = `attribute float petal, bloom; uniform float grassTime; varying vec2 grassWorld;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 root = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
        grassWorld = root.xz;
        if (petal > 0.5) {
          if (bloom == 0.0) transformed = vec3(0.0);
          vColor.rgb = bloom < 0.0 ? vec3(0.61,0.24,0.08)
            : bloom > 0.5 ? vec3(3.0, 1.54, 0.13) : vec3(2.25, 2.04, 4.6);
        }
        transformed.x += sin(grassTime * 1.7 + root.x * 0.8 + root.z * 0.5) * transformed.y * 0.18;
      `);
    shader.fragmentShader = `uniform sampler2D groundMask; uniform float showFog; varying vec2 grassWorld;\n${shader.fragmentShader}`
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 maskUV = grassWorld / ${game.map.size.toFixed(1)};
        vec4 groundState = texture2D(groundMask, maskUV);
        if (groundState.g > 0.5 || (showFog > 0.5 && groundState.r < 0.1)) discard;
        diffuseColor.rgb *= showFog > 0.5 ? mix(0.28, 1.0, groundState.r) : 1.0;
      `);
  };
  material.customProgramCacheKey = () => `grass-${game.map.size}`;
  return material;
}

// Scatters up to `count` clumps over plain land from the map's seed; returns how many were placed.
function scatterClumps(mesh, game, count, heightAt) {
  const blooms = new Float32Array(count);
  const { size, tiles, starts } = game.map, matrix = new THREE.Matrix4(), transform = new THREE.Object3D();
  let seed = game.seed >>> 0, added = 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  // Small stands of taller rushes by deep water. Share the grass draw, fog mask and preset budget.
  for (let z = 1; z < size - 1 && added < count; z++) for (let x = 1; x < size - 1 && added < count; x++) {
    const i = z * size + x;
    if (tiles[i] !== 0 || random() > 0.43) continue;
    const dx = Number(tiles[i + 1] === 1) - Number(tiles[i - 1] === 1);
    const dz = Number(tiles[i + size] === 1) - Number(tiles[i - size] === 1);
    if (!dx && !dz) continue;
    for (let j = -1; j <= 1 && added < count; j++) {
      transform.position.set(x + 0.5 + dx * 0.29 + dz * j * 0.18, 0.012, z + 0.5 + dz * 0.29 - dx * j * 0.18);
      transform.position.y += heightAt(transform.position.x, transform.position.z);
      transform.rotation.y = random() * Math.PI * 2;
      transform.scale.set(0.92, 1.1 + random() * 1.4, 0.92);
      transform.updateMatrix();
      if (j === 0) blooms[added] = -1;
      mesh.setMatrixAt(added++, transform.matrix);
    }
  }
  for (let attempt = 0; added < count && attempt < count * 4; attempt++) {
    const x = random() * size, z = random() * size;
    if (tiles[Math.floor(z) * size + Math.floor(x)] !== 0) continue; // no grass in water or on ore (later patches: the mask)
    // Cluster growth into meadows instead of a uniform scatter of identical blades.
    const meadow = 0.5 + 0.5 * Math.sin(x * 0.68 + Math.sin(z * 0.23) * 2) * Math.sin(z * 0.57);
    if (random() > 0.18 + meadow * 0.8) continue;
    if (starts.some(start => Math.hypot(x - start.x - 0.5, z - start.y - 0.5) < 2.6)) continue; // keep the start clear
    const flowers = Math.sin(x * 1.6 + z * 0.5) * Math.cos(z * 1.7 - x * 0.4);
    if (Math.abs(flowers) > 0.82) blooms[added] = flowers > 0 ? 1 : 0.4;
    transform.position.set(x, heightAt(x, z) + 0.008, z);
    transform.rotation.y = random() * Math.PI * 2;
    transform.scale.setScalar(0.48 + random() * 0.68 + (blooms[added] ? 0.25 : 0));
    transform.updateMatrix();
    matrix.copy(transform.matrix);
    mesh.setMatrixAt(added++, matrix);
  }
  mesh.geometry.setAttribute('bloom', new THREE.InstancedBufferAttribute(blooms, 1));
  return added;
}

export function createGrass(game, mask, count = 14000, heightAt = () => 0) {
  const time = { value: 0 }, fog = { value: 1 };
  const mesh = new THREE.InstancedMesh(clumpGeometry(), grassMaterial(game, mask, time, fog), count);
  mesh.receiveShadow = true; mesh.userData.skipAO = true; mesh.raycast = () => {};
  const added = scatterClumps(mesh, game, count, heightAt);
  mesh.count = added; mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere();
  return {
    mesh,
    setCount(value) { mesh.count = Math.min(added, value); },
    update(t, fogEnabled) { time.value = t; fog.value = fogEnabled ? 1 : 0; },
  };
}
