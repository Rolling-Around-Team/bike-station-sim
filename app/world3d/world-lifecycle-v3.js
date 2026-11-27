import {resourceLedger} from './render-resources-v3.js';

export function disposeWorld(world) {
  if (world.disposed || world.disposing) return world.disposeReport;
  world.disposing = true;
  const errors = [];
  const run = fn => {try {fn();} catch (error) {errors.push(String(error?.message ?? error));}};
  const roofComposition = world.roofComposition;
  run(() => {const report = world.buildingTypeDisplay?.dispose('world-dispose'); if (report && (!report.sourceReleased || !report.cleanupVerified)) errors.push('Building display cleanup unverified: ' + (report.cleanupErrors ?? []).join('; '));});
  let roofCompositionCleanup = null;
  let roofCleanupVerified = false;
  if (roofComposition) {
    try {
      roofCompositionCleanup = roofComposition.dispose('world-dispose') ?? {cleanupVerified: false, errors: ['Missing cleanup report']};
      const roofErrors = Array.isArray(roofCompositionCleanup.errors) ? roofCompositionCleanup.errors : ['Missing cleanup errors'];
      roofCleanupVerified = roofCompositionCleanup.cleanupVerified === true && roofErrors.length === 0;
      if (!roofCleanupVerified) errors.push('Roof composition cleanup unverified: ' + roofErrors.join('; '));
    } catch (error) {
      let message = 'Unknown roof composition cleanup error';
      try {message = String(error?.message ?? error);} catch {}
      roofCompositionCleanup = {cleanupVerified: false, errors: [message]};
      errors.push('Roof composition cleanup failed: ' + message);
    }
    if (world.roofComposition !== roofComposition) errors.push('Roof composition owner changed during World cleanup');
    if (!roofCleanupVerified) world.roofCompositionUnresolved = roofComposition;
    else if (world.roofComposition === roofComposition) world.roofComposition = null;
  }
  run(() => world.kolonWest?.dispose());
  run(() => world.botanicConservatory?.dispose());
  world.disposed = true;
  world.disposing = false;
  const ledger = resourceLedger([world.scene]);
  run(() => world.lifecycleAbort?.abort());
  run(() => world.sourceAreaLoad?.cancel());
  run(() => world.observer?.disconnect());
  run(() => world.graphicsRecovery?.dispose());
  run(() => world.subwayCutaway?.dispose());
  run(() => world.controls?.dispose());
  run(() => world.clockLighting?.dispose?.());
  run(() => {if (!world.facilityLayer?.disposed) world.facilityLayer?.dispose();});
  run(() => {if (!world.overlay?.disposed) world.overlay?.dispose();});
  for (const room of new Set([world.indoorScene, world.managerIndoorScene])) run(() => room?.dispose());
  for (const character of world.characters?.values() ?? []) run(() => {character.dispose(); character.root.removeFromParent();});
  for (const station of world.stationMeshes?.values() ?? []) run(() => station.userData.parkedBicycles?.dispose());
  run(() => world.buildingSurfaces?.dispose());
  run(() => world.sourceAreaDisplay?.dispose());
  run(() => world.landscapeGround?.dispose());
  run(() => world.transportStreets?.dispose());
  run(() => world.scenery?.dispose());
  // Asset source geometry/textures are shared by clones. Dispose after clones.
  run(() => world.assets?.dispose());
  const resources = ledger.disposeRemaining();
  run(() => world.renderer?.dispose());
  run(() => world.scene?.clear());
  world.characters?.clear(); world.stationMeshes?.clear(); world.profileMap?.clear();
  world.pickables = []; world.actors = [];
  for (const key of ['buildingTypeDisplay', 'kolonWest', 'botanicConservatory', 'frameInput', 'resultSnapshot', 'modelWorld', 'data', 'people', 'policy', 'routePolicy', 'places', 'populationState', 'indoorView', 'assets', 'scenery', 'transportStreets', 'sourceAreaDisplay', 'sourceAreaLoad', 'landscapeGround', 'buildingSurfaces', 'subwayCutaway', 'facilityLayer', 'overlay', 'managerSubject', 'managerObservation', 'placeGroup', 'routeGroup', 'selectedPlace', 'presentationCache', 'presentations', 'actorById']) world[key] = null;
  world.select = null; world.station = null; world.onViewChange = null;
  world.disposeReport = {status: errors.length || resources.errors.length ? 'cleanup_errors' : 'disposed', ...resources, roofComposition: roofCompositionCleanup, errors: [...errors, ...resources.errors]};
  return world.disposeReport;
}
