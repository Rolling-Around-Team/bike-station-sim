// Snapshot ownership before component cleanup removes objects from the scene.
// Observe dispose events so shared geometry/textures are released only once.
export function resourceLedger(roots = []) {
  const resources = new Set(), released = new Set(), handlers = new Map();
  const add = value => {if (value?.dispose) resources.add(value);};
  const material = m => {if (!m) return; add(m); for (const value of Object.values(m)) if (value?.isTexture) add(value);};
  for (const root of roots.filter(Boolean)) root.traverse?.(object => {
    add(object.geometry);
    for (const key of ['originalGeometry', 'portalSourceGeometry', 'cutGeometry']) add(object.userData?.[key]);
    for (const m of Array.isArray(object.material) ? object.material : [object.material]) material(m);
    if (object.isInstancedMesh) add(object);
    if (object.skeleton) add(object.skeleton.boneTexture);
    if (object.shadow) {add(object.shadow.map); add(object.shadow.mapPass);}
    if (object.background?.isTexture) add(object.background);
    if (object.environment?.isTexture) add(object.environment);
  });
  for (const resource of resources) {
    const listener = () => released.add(resource);
    resource.addEventListener?.('dispose', listener); handlers.set(resource, listener);
  }
  return {
    disposeRemaining({closeImages = false} = {}) {
      const errors = [], images = new Set();
      for (const resource of resources) {
        if (closeImages && resource.isTexture && resource.source?.data?.close) images.add(resource.source.data);
        if (released.has(resource)) continue;
        try {resource.dispose(); released.add(resource);} catch (error) {errors.push(String(error?.message ?? error));}
      }
      if (closeImages) for (const image of images) try {image.close();} catch (error) {errors.push(String(error?.message ?? error));}
      for (const [resource, listener] of handlers) resource.removeEventListener?.('dispose', listener);
      const report = {resources: resources.size, released: released.size, errors};
      resources.clear(); released.clear(); handlers.clear();
      return report;
    }
  };
}

export function disposeGltf(gltf) {
  return resourceLedger(gltf?.scenes ?? [gltf?.scene]).disposeRemaining({closeImages: true});
}
