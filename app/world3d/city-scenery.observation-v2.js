import {attachSourceFloorCadence,resolveBuildingFacadeFloors} from './building-source-floor-cadence-v1.js';
import * as T from '../vendor/three/three.module.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';
import {material} from './life-props.js';
import {styleCitySurfaces,styleCityRoadSurfaces,refreshModeledFacadeFloors} from './city-surfaces-v3.js';
import {createCutawayFootprint,disposeCutawayFootprint} from './cutaway-footprint-v4.js';
import {createCutawayDisplay} from './cutaway-display-v3.js';
import {buildingDetailWithinRadius} from './display-quality-v3.js';
import {loadRegisterHeightReview,prepareRegisterHeightDisplay,attachRegisterHeightMetadata} from './register-height-display-review-v1.js';
import {CityScenery as BaseCityScenery} from './city-scenery.0f1be6924c38.js';
export {project,extrude,polygonRings} from './city-scenery.0f1be6924c38.js';
export class CityScenery extends BaseCityScenery {
 async load(data,onProgress,options={}){
  if(this.disposed)throw Error('Scenery disposed');
  const reviewDisabled=options.registerHeightReview===false||(globalThis.location&&new URLSearchParams(globalThis.location.search).get('registerHeightReview')==='off');
  const loaded=reviewDisabled?{manifest:null,status:'disabled'}:
   options.registerHeightManifest!==undefined?{manifest:options.registerHeightManifest,status:'provided'}:await loadRegisterHeightReview();
  const prepared=await prepareRegisterHeightDisplay(data,loaded.manifest);
  if(this.disposed)throw Error('Scenery disposed during height review');
  await super.load(prepared.data,f=>{if(this.disposed)throw Error('Scenery disposed during load');onProgress?.(f);},options);
  if(this.disposed)throw Error('Scenery disposed during load');
  attachRegisterHeightMetadata(this,prepared);this.registerHeightReviewLoad=loaded.status;await attachSourceFloorCadence(this,data);if(this.disposed)throw Error('Scenery disposed during source floor evidence review');styleCitySurfaces(this);
 }
 ensureLegacyRoads(){const ready=super.ensureLegacyRoads();if(ready)styleCityRoadSurfaces(this);return ready;}
 dispose(){if(this.disposed)return;this.disposed=true;for(const group of [this.group,this.decor])group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});super.dispose();for(const texture of this.surfaceTextures??[])texture.dispose();this.surfaceTextures=[];}
 // The source geometry stays untouched. Only nearby source chunks enter the
 // single shadow pass; the full-district merged mesh never casts shadows.
 setShadowFocus(target,radius){
  const enabled=radius>0,candidates=[];
  for(const mesh of this.chunks){
   mesh.castShadow=false;
   if(!enabled||!mesh.visible)continue;
   const bounds=mesh.geometry.boundingSphere;
   if(bounds&&Math.hypot(bounds.center.x-target.x,bounds.center.z-target.z)<radius+bounds.radius)
    candidates.push({mesh,distance:Math.hypot(bounds.center.x-target.x,bounds.center.z-target.z)});
  }
  candidates.sort((a,b)=>a.distance-b.distance);
  for(const {mesh}of candidates.slice(0,12))mesh.castShadow=true;
  for(const mesh of this.coarse)mesh.castShadow=false;
  this.shadowChunkCount=Math.min(12,candidates.length);
 }
 setPortalOpenings(...args){
  const previous=this.portalOpeningKey;
  super.setPortalOpenings(...args);
  if(this.portalOpeningKey!==previous){refreshModeledFacadeFloors(this);this.blockerCache=null;this.occlusionRevision=(this.occlusionRevision??0)+1;}
 }
 findViewBlockers(camera,target,exclude){
 const now=performance.now(),key=[camera.x,camera.y,camera.z,target.x,target.y,target.z].map(x=>Math.round(x*2)).join(':')+':'+exclude;
 if(this.blockerCache?.key===key)return this.blockerCache.ids;
 if(!this.viewBuildingIndex){this.viewBuildingIndex=new Map();for(const b of this.buildings){const xs=b.coords.map(p=>p[0]),zs=b.coords.map(p=>p[1]);for(let i=Math.floor(Math.min(...xs)/220);i<=Math.floor(Math.max(...xs)/220);i++)for(let j=Math.floor(Math.min(...zs)/220);j<=Math.floor(Math.max(...zs)/220);j++){const k=i+':'+j,list=this.viewBuildingIndex.get(k)??[];list.push(b);this.viewBuildingIndex.set(k,list);}}}const candidates=new Set();for(let i=Math.floor(Math.min(camera.x,target.x)/220);i<=Math.floor(Math.max(camera.x,target.x)/220);i++)for(let j=Math.floor(Math.min(camera.z,target.z)/220);j<=Math.floor(Math.max(camera.z,target.z)/220);j++)for(const b of this.viewBuildingIndex.get(i+':'+j)??[])candidates.add(b);
 const dx=target.x-camera.x,dz=target.z-camera.z,cross=(a,b,c,d)=>a*d-b*c,hits=[];
 if(Math.hypot(dx,dz)<250)for(const b of candidates){if(b.id===exclude||Math.hypot(b.center[0]-target.x,b.center[1]-target.z)>300)continue;let nearest=Infinity;for(let i=1;i<b.coords.length;i++){const a=b.coords[i-1],z=b.coords[i],ex=z[0]-a[0],ez=z[1]-a[1],den=cross(dx,dz,ex,ez);if(Math.abs(den)<1e-8)continue;const ax=a[0]-camera.x,az=a[1]-camera.z,t=cross(ax,az,ex,ez)/den,u=cross(ax,az,dx,dz)/den,y=camera.y+(target.y-camera.y)*t;if(t>.01&&t<.98&&u>=0&&u<=1&&y>=0&&y<=Math.max(b.height,this.modeledHeightRequirements?.get(b.id)??0))nearest=Math.min(nearest,t);}if(Number.isFinite(nearest))hits.push({id:b.id,t:nearest});}
 const ids=[...new Set(hits.sort((a,b)=>a.t-b.t).map(x=>x.id))].slice(0,4);this.blockerCache={key,ids,time:now};return ids;
 }
 setBuildingCutaway(id,enabled,height=.9,blockers=[]){const wanted=enabled?id:null,viewKey=wanted?String(wanted)+'|'+[...blockers].sort().join('|'):null;if(this.cutawayKey===viewKey){if(this.selectedShell&&this.selectedShell.material.clippingPlanes[0].constant!==height){this.selectedShell.material.clippingPlanes[0].constant=height;this.occlusionRevision=(this.occlusionRevision??0)+1;}return;}this.cutawayKey=viewKey;this.occlusionRevision=(this.occlusionRevision??0)+1;this.cutawayBuilding=wanted;disposeCutawayFootprint(this);for(const m of this.chunks){if(m.userData.cutGeometry){m.geometry=m.userData.originalGeometry;m.userData.cutGeometry.dispose();delete m.userData.cutGeometry;}}if(this.ghostShell){this.ghostShell.removeFromParent();if(this.ghostShell.userData.ownsGeometry)this.ghostShell.geometry.dispose();this.ghostShell.material.dispose();this.ghostShell=null;}if(this.selectedShell){this.selectedShell.removeFromParent();this.selectedShell.geometry.dispose();this.selectedShell.material.dispose();this.selectedShell=null;}this.detailKey=null;this.cutawayBuildingIds=wanted?new Set([...(this.portalCutawayGroups?.get(wanted)??[wanted]),...blockers]):new Set();if(!wanted)return;
 const selectedIds=this.cutawayBuildingIds,pieces=[];for(const mesh of this.chunks){const ranges=mesh.userData.buildingRanges??[],matches=ranges.filter(r=>selectedIds.has(r.id));if(!matches.length)continue;const original=mesh.userData.originalGeometry,split=keep=>{const g=new T.BufferGeometry();for(const[name,a]of Object.entries(original.attributes)){const values=[];for(const r of ranges)if(keep(r))for(let i=r.start*a.itemSize;i<(r.start+r.count)*a.itemSize;i++)values.push(a.array[i]);g.setAttribute(name,new T.BufferAttribute(new a.array.constructor(values),a.itemSize,a.normalized));}g.computeBoundingBox();g.computeBoundingSphere();return g;};const remaining=split(r=>!selectedIds.has(r.id));mesh.userData.cutGeometry=remaining;mesh.geometry=remaining;pieces.push(split(r=>selectedIds.has(r.id)));}
 if(pieces.length){const source=mergeGeometries(pieces,false);pieces.forEach(g=>g.dispose());const display=createCutawayDisplay(source),geometry=display.geometry;this.cutawayFootprint=createCutawayFootprint(source,this.surfaceTextures?.[3]);if(this.cutawayFootprint)this.group.add(this.cutawayFootprint);source.dispose();const mat=material('#ffffff').clone();mat.vertexColors=true;mat.side=T.DoubleSide;mat.clippingPlanes=[new T.Plane(new T.Vector3(0,-1,0),height)];const shell=new T.Mesh(geometry,mat);shell.name='Selected actual building modeled-floor cutaway';shell.userData.buildingId=wanted;shell.userData.envelopeBuildingIds=[...selectedIds];shell.receiveShadow=true;this.group.add(shell);this.selectedShell=shell;const ghostMaterial=new T.LineBasicMaterial({color:'#536b69',transparent:true,opacity:.3,depthWrite:false});const ghost=new T.LineSegments(display.envelope,ghostMaterial);ghost.name='Actual building cutaway envelope';ghost.renderOrder=2;ghost.userData={buildingId:wanted,ownsGeometry:true,displayReport:display.report};this.group.add(ghost);this.ghostShell=ghost;}
 }
 updateDetails(x,z,distance){const key=Math.floor(x/25)+':'+Math.floor(z/25)+':'+(distance<450);if(this.detailKey===key)return;this.detailKey=key;for(const m of this.details)m.count=0;if(this.treeNear){this.treeNear.count=0;this.treeTrunks.count=0;}if(distance>=450)return;for(const [tx,tz]of this.treePoints??[]){if(Math.hypot(tx-x,tz-z)>(this.quality?.treeDetailRadius??140)||this.treeNear.count>=1600)continue;const i=this.treeNear.count++;this.treeTrunks.count++;this.matrix.compose(new T.Vector3(tx,2.8,tz),new T.Quaternion(),new T.Vector3(1+(i%3)*.15,1.2,1));this.treeNear.setMatrixAt(i,this.matrix);this.treeNear.setColorAt(i,new T.Color(['#ffffff','#bad89b','#d7e9c7'][i%3]));this.matrix.makeTranslation(tx,1.1,tz);this.treeTrunks.setMatrixAt(i,this.matrix);}if(this.treeNear){this.treeNear.instanceMatrix.needsUpdate=true;this.treeTrunks.instanceMatrix.needsUpdate=true;if(this.treeNear.instanceColor)this.treeNear.instanceColor.needsUpdate=true;}
 for(const rawBuilding of this.buildings.filter(b=>!this.exteriorLandmarkIds?.has(b.id)&&!this.cutawayBuildingIds?.has(b.id)&&!this.portalBuildings?.has(b.id)&&buildingDetailWithinRadius(b,x,z,this.quality?.buildingDetailRadius??120)).sort((a,b)=>Math.hypot(a.center[0]-x,a.center[1]-z)-Math.hypot(b.center[0]-x,b.center[1]-z))){const b={...rawBuilding,height:Math.max(rawBuilding.height,this.modeledHeightRequirements?.get(rawBuilding.id)??0)},floors=resolveBuildingFacadeFloors(b.height,b.id,b),floorHeight=b.height/floors;let longest=null;
 for(let i=1;i<b.coords.length;i++){const a=b.coords[i-1],c=b.coords[i],dx=c[0]-a[0],dz=c[1]-a[1],len=Math.hypot(dx,dz);if(len<1)continue;const angle=Math.atan2(-dz,dx),nx=dz/len,nz=-dx/len,mx=(a[0]+c[0])/2,mz=(a[1]+c[1])/2;
 this.put(this.cornices,mx,b.height+.08,mz,len+.16,.18,.28,angle);this.put(this.cornices,mx,.24,mz,len,.48,.11,angle,'#b6a58a');for(let floor=1;floor<floors;floor++)this.put(this.cornices,mx,floor*floorHeight,mz,len,.12,.12,angle);
 if(!longest||len>longest.len)longest={mx,mz,nx,nz,angle,len};
 // One physical-scale facade atlas owns the windows at every distance.
 // The former near-window/frame instances duplicated this rhythm and popped
 // at their 120m boundary. Keep only cornices and explicitly modeled portals.
 }
 if(longest&&longest.len>4){const f=longest;this.put(this.doors,f.mx+f.nx*.08,1.12,f.mz+f.nz*.08,1.35,2.24,.12,f.angle);this.put(this.glazing,f.mx+f.nx*.16,1.32,f.mz+f.nz*.16,.9,1.5,.04,f.angle);this.put(this.cornices,f.mx+f.nx*.35,2.42,f.mz+f.nz*.35,1.9,.15,.9,f.angle,'#a28e73');}
 }
 // Authored synthetic doorway frames replace decorative guessed entrances.
 for(const p of this.portalOpenings??[]){if(this.cutawayBuildingIds?.has(p.buildingId)||Math.hypot(p.center[0]-x,p.center[2]-z)>120)continue;const angle=Math.atan2(-p.tangent[2],p.tangent[0]),[px,py,pz]=p.center;for(const side of [-1,1])this.put(this.frames,px+p.tangent[0]*side*(p.width/2+.04),py+p.height/2,pz+p.tangent[2]*side*(p.width/2+.04),.08,p.height,.10,angle);this.put(this.frames,px,py+p.height+.04,pz,p.width+.16,.08,.10,angle);}
 for(const r of this.roadSegments){if(r.walk||!['primary','secondary','tertiary','residential'].includes(r.kind))continue;const mx=(r.a[0]+r.b[0])/2,mz=(r.a[1]+r.b[1])/2;if(Math.hypot(mx-x,mz-z)>120)continue;const angle=Math.atan2(-(r.b[1]-r.a[1]),r.b[0]-r.a[0]);for(let d=4;d<r.length;d+=10){const f=d/r.length;this.put(this.markings,r.a[0]+(r.b[0]-r.a[0])*f,.008,r.a[1]+(r.b[1]-r.a[1])*f,3.5,.004,.11,angle);}}
 for(const m of this.details){m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;}
 }
}
