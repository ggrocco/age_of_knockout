import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createGame } from '../src/sim/game.js';
import { createElevation } from '../src/render/elevation.js';
import { createGrass } from '../src/render/grass.js';

test('seeded hills respect map symmetry, level starting towns, water and walkable fords', () => {
  for (const mapType of ['rivers', 'islands']) {
    const { map, seed } = createGame({ seed: 1, mapType });
    const { tiles, size } = map, side = size + 1;
    const { heights, foundation } = createElevation(map, seed);
    assert.deepEqual(heights, createElevation(map, seed).heights);
    assert.notDeepEqual(heights, createElevation(map, seed + 1).heights);
    const peak = Math.max(...heights);
    assert.ok(peak > 1 && peak < 1.36);
    for (const start of map.starts) {
      assert.deepEqual(foundation(start.x - 1, start.y - 1, 3), { high: 0, depth: 0 });
    }
    for (let i = 0; i < heights.length; i++) {
      const x = i % side, z = Math.floor(i / side);
      assert.ok(Math.abs(heights[i] - heights[heights.length - 1 - i]) < 1e-6);
      if (x === size || z === size) continue;
      assert.ok(Math.abs(heights[i] - heights[i + 1]) < 0.209);
      assert.ok(Math.abs(heights[i] - heights[i + side]) < 0.209);
      const tile = tiles[z * size + x];
      if (tile === 1 || tile === 4) assert.equal(foundation(x, z, 1).high, 0);
    }
    // Changing ore tiles to land never changes the relief.
    const depleted = tiles.map(tile => tile === 2 || tile === 3 ? 0 : tile);
    assert.deepEqual(heights, createElevation({ ...map, tiles: depleted }, seed).heights);
  }
});

test('ground picks and unit heights agree with the rendered triangles on both sides of a ridge', () => {
  const { map, seed } = createGame({ seed: 4 }), { size } = map;
  const { heightAt, heights, pick } = createElevation(map, seed);
  const geometry = new THREE.PlaneGeometry(size, size, size, size);
  for (let i = 0; i < heights.length; i++) geometry.attributes.position.setZ(i, heights[i]);
  geometry.rotateX(-Math.PI / 2).translate(size / 2, 0, size / 2);
  const ground = new THREE.Mesh(geometry);
  const direction = new THREE.Vector3(-1, -1.05, -1).normalize();
  const peak = heights.indexOf(Math.max(...heights));
  for (const [dx, dz] of [[0.15, 0.37], [0.7, 0.91], [-1.33, -0.12], [-0.1, 1.4]]) {
    const x = peak % (size + 1) + dx, z = Math.floor(peak / (size + 1)) + dz;
    const origin = new THREE.Vector3(x, heightAt(x, z), z).addScaledVector(direction, -120);
    const raycaster = new THREE.Raycaster(origin, direction);
    const hit = raycaster.intersectObject(ground)[0].point;
    const point = pick(raycaster.ray);
    assert.ok(Math.hypot(hit.x - x, hit.z - z) < 1e-5);
    assert.ok(Math.hypot(point.x - hit.x, point.y - hit.z) < 0.0001);
  }
  assert.equal(pick(new THREE.Ray(new THREE.Vector3(-1, 1, -1), direction)), null);
  geometry.dispose(); ground.material.dispose();
});

test('grass follows the hills and a level foundation supports the full footprint', () => {
  const game = createGame({ seed: 1 });
  const { foundation, heightAt } = createElevation(game.map, game.seed);
  const { mesh } = createGrass(game, null, 2500, heightAt), matrix = new THREE.Matrix4();
  let raised = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    const [x, y, z] = matrix.elements.slice(12, 15);
    assert.ok(Math.abs(y - heightAt(x, z)) < 0.013);
    if (y > 0.4) raised++;
  }
  assert.ok(raised > 0);
  mesh.dispose(); mesh.geometry.dispose(); mesh.material.dispose();
  const { high, depth } = foundation(24, 19, 3);
  assert.ok(depth > 0.5);
  for (let x = 24; x <= 27; x += 0.25) for (let z = 19; z <= 22; z += 0.25) {
    assert.ok(heightAt(x, z) <= high && heightAt(x, z) >= high - depth - 1e-6);
  }
});
