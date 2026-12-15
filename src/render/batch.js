import * as THREE from 'three';
import { createCosmetics } from './cosmetics.js';

// Picking uses CPU proxies; cameras draw only the resident batch on layer 0.
export const PROXY_LAYER = 1;

// A batched part shows only while it and every ancestor up to its entity's group are visible.
export function shownWithin(part, group) {
  let shown = group.visible;
  for (let node = part; shown && node !== group; node = node.parent) shown = node.visible;
  return shown;
}

// A batch copy of cached model geometry: shares its arrays, adds the cosmetic flag. Never modifies the cached
// geometry or its pinned bounds.
function batchCopy(geometry, variant, vertexCount) {
  const copy = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) copy.setAttribute(name, attribute);
  copy.setIndex(geometry.index);
  copy.setAttribute('cosmetic', new THREE.Float32BufferAttribute(new Float32Array(vertexCount).fill(variant), 1));
  if (variant === 2) {
    // Wind moves foliage by at most 5.2% of its height. Keep forest culling tight.
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    copy.boundingSphere = geometry.boundingSphere.clone();
    copy.boundingSphere.radius += 0.053 * (Math.abs(copy.boundingSphere.center.y) + copy.boundingSphere.radius);
  } else if (variant === 1) {
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    // Rotations are about the part origin. Smoke grows to 1.4x and rises by 0.9;
    // bobbing can add 0.055. This conservative sphere covers every cosmetic mode.
    copy.boundingSphere = new THREE.Sphere(new THREE.Vector3(),
      (geometry.boundingSphere.center.length() + geometry.boundingSphere.radius) * 1.4 + 1);
  } else copy.boundingSphere = geometry.boundingSphere;
  return copy;
}

// Matrix texture ranges to upload: one span per texture row holding dirty instances.
function dirtyRowRanges(dirtyIds, stride) {
  const rows = new Map();
  for (const id of dirtyIds) {
    const start = id * 16, row = Math.floor(start / stride), range = rows.get(row);
    if (range) { range[0] = Math.min(range[0], start); range[1] = Math.max(range[1], start + 16); }
    else rows.set(row, [start, start + 16]);
  }
  return rows.values();
}

export function createModelBatch(material) {
  let instanceCapacity = 512, vertexCapacity = 1 << 18;
  const cosmetics = createCosmetics(instanceCapacity), drawMaterial = material.clone();
  drawMaterial.onBeforeCompile = material.onBeforeCompile;
  drawMaterial.customProgramCacheKey = material.customProgramCacheKey;
  cosmetics.patch(drawMaterial);
  const mesh = new THREE.BatchedMesh(instanceCapacity, vertexCapacity, vertexCapacity, drawMaterial);
  mesh.customDepthMaterial = cosmetics.patch(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  // Solid parts write depth. Skip per-camera distance sorting but keep per-part frustum culling.
  mesh.sortObjects = false;
  const geometryIds = new Map(), entries = new Map(), dirtyIds = new Set();
  let uploadedTexture = null;

  // The shader reads 0 for static parts, 1 for per-instance motion, 2 for wind (no texture fetch).
  function geometryId(geometry, motion) {
    let ids = geometryIds.get(geometry);
    if (!ids) geometryIds.set(geometry, ids = []);
    const variant = motion?.wind ? 2 : motion ? 1 : 0;
    if (ids[variant] !== undefined) return ids[variant];
    const need = geometry.attributes.position.count;
    reserveVertices(need);
    const copy = batchCopy(geometry, variant, need);
    ids[variant] = mesh.addGeometry(copy);
    copy.dispose();
    return ids[variant];
  }
  // Doubles the batch's vertex storage until `need` more vertices fit.
  function reserveVertices(need) {
    if (mesh.unusedVertexCount >= need) return;
    const used = vertexCapacity - mesh.unusedVertexCount;
    while (used + need > vertexCapacity) vertexCapacity *= 2;
    mesh.setGeometrySize(vertexCapacity, vertexCapacity);
  }

  function update(group) {
    const parts = entries.get(group);
    if (!parts) return 0;
    let writes = 0;
    for (const entry of parts) {
      const { part, id } = entry;
      const shown = shownWithin(part, group);
      mesh.setVisibleAt(id, shown);
      if (shown && (!entry.world || !entry.world.equals(part.matrixWorld))) {
        (entry.world ??= new THREE.Matrix4()).copy(part.matrixWorld);
        mesh.setMatrixAt(id, part.matrixWorld);
        dirtyIds.add(id);
        writes++;
      }
    }
    return writes;
  }

  return {
    mesh, cosmetics,
    add(group) {
      const parts = [];
      group.traverse(part => {
        if (!part.isMesh || part.material !== material) return;
        if (mesh.instanceCount >= instanceCapacity) {
          instanceCapacity *= 2; mesh.setInstanceCount(instanceCapacity); cosmetics.resize(instanceCapacity);
        }
        part.layers.set(PROXY_LAYER);
        const id = mesh.addInstance(geometryId(part.geometry, part.userData.cosmetic));
        cosmetics.set(id, part.userData.cosmetic);
        parts.push({ part, id, world: null });
      });
      entries.set(group, parts);
    },
    remove(group) {
      const parts = entries.get(group);
      if (!parts) return;
      for (const { id } of parts) { mesh.deleteInstance(id); dirtyIds.delete(id); }
      entries.delete(group);
    },
    update,
    flush(t) {
      cosmetics.uniforms.cosmeticTime.value = t;
      // Three r186 stores BatchedMesh matrices in a DataTexture. Keep this adapter
      // isolated; if its storage changes, the public setters still upload correctly.
      const texture = mesh._matricesTexture;
      if (texture?.addUpdateRange && uploadedTexture === texture && dirtyIds.size) {
        for (const [start, end] of dirtyRowRanges(dirtyIds, texture.image.width * 4)) texture.addUpdateRange(start, end - start);
      } else texture?.clearUpdateRanges(); // a resized/new texture needs its complete contents
      uploadedTexture = texture;
      dirtyIds.clear();
    },
    dispose() { mesh.dispose(); mesh.customDepthMaterial.dispose(); drawMaterial.dispose(); cosmetics.dispose(); },
  };
}
