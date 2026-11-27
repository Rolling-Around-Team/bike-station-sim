import * as T from '../vendor/three/three.module.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';
import {commuterBicycle} from './life-props.js';

// Parked bicycles use the exact existing resting pose. The animated bicycle
// owned by each resident is never passed through this static display module.
let pool = null;

function acquire() {
  if (!pool) {
    const bicycle = commuterBicycle(), buckets = new Map();
    bicycle.updateMatrixWorld(true);
    let triangles = 0, sourceMeshes = 0;
    bicycle.traverseVisible(mesh => {
      if (!mesh.isMesh) return;
      if (Array.isArray(mesh.material)) throw Error('Unsupported parked-bicycle material array');
      const state = {castShadow: mesh.castShadow, receiveShadow: mesh.receiveShadow, renderOrder: mesh.renderOrder, layerMask: mesh.layers.mask};
      const key = mesh.material.uuid + '|' + JSON.stringify(state);
      const bucket = buckets.get(key) ?? {material: mesh.material, state, geometries: []};
      bucket.geometries.push(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
      buckets.set(key, bucket);
      triangles += (mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count) / 3;
      sourceMeshes++;
    });
    const batches = [];
    for (const bucket of buckets.values()) {
      const geometry = mergeGeometries(bucket.geometries, false);
      bucket.geometries.forEach(g => g.dispose());
      if (!geometry) throw Error('Parked-bicycle geometry could not be merged');
      geometry.computeBoundingBox(); geometry.computeBoundingSphere();
      // The pool, not generic station cleanup, owns these shared GPU buffers.
      geometry.userData.sharedProp = true;
      batches.push({geometry, material: bucket.material, state: bucket.state});
    }
    pool = {batches, references: 0, triangles, sourceMeshes};
  }
  pool.references++;
  return pool;
}

export function parkedBicycleResources() {
  return {racks: pool?.references ?? 0, sharedGeometries: pool?.batches.length ?? 0};
}

export function createParkedBicycleRack(capacity = 8) {
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 128) throw Error('Invalid rack display capacity');
  const resources = acquire(), group = new T.Group(), meshes = [], matrix = new T.Matrix4();
  group.name = 'Existing parked bicycle poses, material instances';
  group.userData = {visualAssumption: true, displayCapacity: capacity, sourceMeshesPerBicycle: resources.sourceMeshes, trianglesPerBicycle: resources.triangles};
  for (const {geometry, material, state} of resources.batches) {
    const mesh = new T.InstancedMesh(geometry, material, capacity);
    Object.assign(mesh, {castShadow: state.castShadow, receiveShadow: state.receiveShadow, renderOrder: state.renderOrder});
    mesh.layers.mask = state.layerMask;
    mesh.name = 'Parked bicycle material batch';
    for (let i = 0; i < capacity; i++) mesh.setMatrixAt(i, matrix.makeTranslation(-1.8 + i * .48, .025, 0));
    mesh.instanceMatrix.needsUpdate = true;
    // Preserve full-rack bounds when inventory later changes from zero to N.
    mesh.computeBoundingBox(); mesh.computeBoundingSphere();
    mesh.count = 0;
    group.add(mesh); meshes.push(mesh);
  }
  let disposed = false, displayCount = 0;
  return {
    group, meshes,
    setInventory(number) {
      if (disposed) return;
      displayCount = Math.max(0, Math.min(capacity, Number.isFinite(number) ? Math.ceil(number) : 0));
      for (const mesh of meshes) mesh.count = displayCount;
      group.userData.displayCount = displayCount;
    },
    dispose() {
      if (disposed) return;
      disposed = true; group.removeFromParent();
      // InstancedMesh owns its per-rack instance buffer; shared materials and
      // template geometry have separate lifetimes.
      for (const mesh of meshes) mesh.dispose();
      group.clear();
      if (--resources.references === 0) {
        for (const batch of resources.batches) batch.geometry.dispose();
        if (pool === resources) pool = null;
      }
    }
  };
}

export function parkedBicycleStationFromHit(hit) {
  let object = hit?.object;
  while (object && object.userData.kind !== 'station') object = object.parent;
  return object ? {stationId: object.userData.id, displaySlot: hit.instanceId ?? null} : null;
}
