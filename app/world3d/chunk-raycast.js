import {Box3,Matrix4,Ray,Vector3,Mesh} from '../vendor/three/three.module.js';
// The overview is a merge of these exact source geometries. Reject source
// chunks by AABB before testing triangles. If that equivalence stops holding,
// use the native raycast of the actually rendered overview, never stale proxies.
export function installChunkRaycast(overview,chunks){
 const records=new Map(),localRay=new Ray(),hit=new Vector3(),worldHit=new Vector3(),inverse=new Matrix4(),matrix=new Float64Array(16).fill(NaN);
 const version=g=>({geometry:g,position:g.attributes.position,positionVersion:g.attributes.position?.version,index:g.index,indexVersion:g.index?.version,start:g.drawRange.start,count:g.drawRange.count});
 const unchanged=(g,v)=>g===v.geometry&&g.attributes.position===v.position&&g.attributes.position?.version===v.positionVersion&&g.index===v.index&&g.index?.version===v.indexVersion&&g.drawRange.start===v.start&&g.drawRange.count===v.count;
 const original=version(overview.geometry);
 for(const source of chunks){const geometry=source.geometry;if(!geometry?.attributes.position)continue;if(!geometry.boundingBox)geometry.computeBoundingBox();if(!geometry.boundingSphere)geometry.computeBoundingSphere();records.set(source,{...version(geometry),bounds:new Box3().copy(geometry.boundingBox).expandByScalar(1e-7)})}
 const stats=overview.userData.chunkRaycastStats={chunks:chunks.length,candidates:0,cacheEntries:records.size,fallback:false};
 overview.userData.disposeChunkRaycast=()=>{records.clear();overview.raycast=Mesh.prototype.raycast;stats.cacheEntries=0;delete overview.userData.disposeChunkRaycast};
 overview.raycast=function(raycaster,intersections){
  const elements=overview.matrixWorld.elements;
  const invalid=!unchanged(overview.geometry,original)||chunks.length!==records.size||chunks.some(source=>{const record=records.get(source);return !record||!unchanged(source.geometry,record)||source.material!==overview.material||source.raycast!==Mesh.prototype.raycast||source.matrixWorld.elements.some((value,i)=>value!==elements[i])});
  stats.fallback=invalid;stats.candidates=0;
  if(invalid){Mesh.prototype.raycast.call(overview,raycaster,intersections);return;}
  if(elements.some((value,i)=>value!==matrix[i])){matrix.set(elements);inverse.copy(overview.matrixWorld).invert()}
  localRay.copy(raycaster.ray).applyMatrix4(inverse);
  for(const source of chunks){
   const bounds=records.get(source).bounds;
   if(!bounds.containsPoint(localRay.origin)){
    if(!localRay.intersectBox(bounds,hit))continue;
    worldHit.copy(hit).applyMatrix4(overview.matrixWorld);
    if(worldHit.distanceTo(raycaster.ray.origin)>raycaster.far+1e-7)continue;
   }
   stats.candidates++;const start=intersections.length;source.raycast(raycaster,intersections);
   // Preserve the overview's material/clipping identity for the existing HUD.
   for(let i=start;i<intersections.length;i++)intersections[i].object=overview;
  }
 };
 return overview;
}
