import * as T from '../vendor/three/three.module.js';
import {installChunkRaycast} from './chunk-raycast.js';
import {PortalShellGeometryOwner} from './portal-shell-geometry.js';
import {raiseUnknownBuildingShells} from './modeled-shell-heights.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';
import {box,material} from './life-props.js';
export const project=([lng,lat])=>[(lng-126.83)*88160,(37.565-lat)*111320];
export const polygonRings=f=>f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[];
export function extrude(poly,height){const shape=new T.Shape(poly[0].map(p=>{const[x,z]=project(p);return new T.Vector2(x,-z)}));for(const r of poly.slice(1))shape.holes.push(new T.Path(r.map(p=>{const[x,z]=project(p);return new T.Vector2(x,-z)})));const geo=new T.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false,steps:1,curveSegments:1});geo.rotateX(-Math.PI/2);return geo;}
const wallColors=['#e8d6b6','#c6d5cb','#d8c0a8','#d5dce0','#ecdcc5'];
const roofColors=['#8c6958','#728b8b','#927d67','#6f8293','#ac8770'];
function paintBuilding(geo,index){const normal=geo.attributes.normal,c=new Float32Array(normal.count*3),wall=new T.Color(wallColors[index%5]),roof=new T.Color(roofColors[index%5]);for(let i=0;i<normal.count;i++){const p=normal.getY(i)>.5?roof:wall;c.set([p.r,p.g,p.b],i*3)}geo.setAttribute('color',new T.BufferAttribute(c,3));}
function inside(point,ring){let result=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])result=!result;}return result;}
function mergeBuffers(buffers,mat){if(!buffers.length)return null;const geometry=mergeGeometries(buffers,false);if(!geometry)return null;geometry.computeBoundingBox();geometry.computeBoundingSphere();const mesh=new T.Mesh(geometry,mat);mesh.receiveShadow=true;return mesh;}
// Build the original layer without attaching it. GeoJSON is only read.
function buildLegacyRoadLayer(roads){
 const chunks=[],coarse=[],segments=[],geometries=new Set(),overviews=[];
 try{
 const roadBuckets=new Map();
 for(const f of roads.features){const kind=f.properties.highway,walk=['footway','pedestrian','path','steps','cycleway'].includes(kind),half=({motorway:8,trunk:7,primary:6.5,secondary:5,tertiary:4,residential:2.8,service:1.9,footway:.75,pedestrian:1.5,path:.65,steps:.75,cycleway:.85}[kind]??1.8),shade=walk?new T.Color('#d5cdb7'):new T.Color('#858d88');
 for(const chain of f.geometry.type==='MultiLineString'?f.geometry.coordinates:[f.geometry.coordinates])for(let j=1;j<chain.length;j++){const a=project(chain[j-1]),b=project(chain[j]),length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(!length)continue;const key=Math.floor(a[0]/400)+':'+Math.floor(a[1]/400);if(!roadBuckets.has(key))roadBuckets.set(key,{positions:[],colors:[]});const out=roadBuckets.get(key),dx=-(b[1]-a[1])/length*half,dz=(b[0]-a[0])/length*half,q=[[a[0]+dx,.003,a[1]+dz],[b[0]+dx,.003,b[1]+dz],[b[0]-dx,.003,b[1]-dz],[a[0]-dx,.003,a[1]-dz]];for(const index of [0,1,2,0,2,3]){out.positions.push(...q[index]);out.colors.push(shade.r,shade.g,shade.b);}segments.push({a,b,length,half,kind,walk});}}
 const roadMat=material('#ffffff',.91);roadMat.vertexColors=true;
 for(const {positions,colors}of roadBuckets.values()){const g=new T.BufferGeometry();geometries.add(g);g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setAttribute('color',new T.Float32BufferAttribute(colors,3));g.computeVertexNormals();g.computeBoundingSphere();const m=new T.Mesh(g,roadMat);m.name='OSM road spatial chunk';m.receiveShadow=true;chunks.push(m);}
 const roadOverview=mergeBuffers(chunks.map(m=>m.geometry),roadMat);if(roadOverview){geometries.add(roadOverview.geometry);overviews.push(roadOverview);installChunkRaycast(roadOverview,chunks);roadOverview.visible=false;coarse.push(roadOverview);}
 return {chunks,coarse,segments};
 }catch(error){for(const mesh of overviews)mesh.userData.disposeChunkRaycast?.();for(const geometry of geometries)geometry.dispose();throw error;}
}
export class CityScenery{
 constructor(scene){this.scene=scene;this.group=new T.Group();scene.add(this.group);this.buildings=[];this.chunks=[];this.coarse=[];this.roadChunks=[];this.roadCoarse=[];this.roadSegments=[];this.legacyRoadState='unloaded';this.legacyRoadSource=null;this.cutPlanes=[new T.Plane(new T.Vector3(-1,0,0),1e8),new T.Plane(new T.Vector3(1,0,0),1e8),new T.Plane(new T.Vector3(0,0,-1),1e8),new T.Plane(new T.Vector3(0,0,1),1e8)];this.decor=new T.Group();scene.add(this.decor);this.details=[];this.matrix=new T.Matrix4();this.q=new T.Quaternion();this.v=new T.Vector3();this.scale=new T.Vector3();
 this.windows=this.instances('glass window',6000,material('#709eac',.28));
 this.frames=this.instances('window frame and sill',20000,material('#efe3cd'));
 this.cornices=this.instances('roof edge and floor belt',4000,material('#e8d9bd'));
 this.doors=this.instances('illustrative entrance',500,material('#736a56'));
 this.glazing=this.instances('door glazing',500,material('#87b1b7',.25));
 this.markings=this.instances('illustrative road marking',3000,material('#f4e9c9'),false);
 this.windowMaterial=this.windows.material;this.windowGeometry=this.windows.geometry;
 }
 instances(name,count,mat,clip=true){const m=new T.InstancedMesh(new T.BoxGeometry(1,1,1),mat,count);m.name=name;m.count=0;m.frustumCulled=false;m.castShadow=false;m.receiveShadow=true;if(clip){mat.clippingPlanes=this.cutPlanes;mat.clipIntersection=true;}this.decor.add(m);this.details.push(m);return m;}
 put(mesh,x,y,z,w,h,d,angle=0,color=null){const i=mesh.count;if(i>=mesh.instanceMatrix.count)return;this.v.set(x,y,z);this.q.setFromAxisAngle(new T.Vector3(0,1,0),angle);this.scale.set(w,h,d);this.matrix.compose(this.v,this.q,this.scale);mesh.setMatrixAt(i,this.matrix);mesh.setColorAt(i,new T.Color(color??'#ffffff'));mesh.count++;}
 async load(data,onProgress=()=>{},{legacyRoads='eager'}={}){if(!['eager','deferred'].includes(legacyRoads))throw Error('Unknown legacy road mode');if(this.disposed||this.legacyRoadState==='disposed')throw Error('Scenery disposed');this.buildingMetadata=new Map();const buckets=new Map(),wallMaterial=material('#ffffff');wallMaterial.vertexColors=true;wallMaterial.clippingPlanes=this.cutPlanes;wallMaterial.clipIntersection=true;let i=0;
 for(const f of data.buildings.features){const h=Math.min(200,Math.max(3,Number(f.properties.render_height_m??f.properties.height_m??6)));this.buildingMetadata.set(f.properties.source_id,{height:h,sourceHeightKnown:Number.isFinite(f.properties.height_m)&&f.properties.height_m>0});for(const poly of polygonRings(f)){const coords=poly[0].map(project),center=coords.reduce((s,c)=>[s[0]+c[0]/coords.length,s[1]+c[1]/coords.length],[0,0]),key=Math.floor(center[0]/220)+':'+Math.floor(center[1]/220);try{const g=extrude(poly,h);paintBuilding(g,i);if(!buckets.has(key))buckets.set(key,[]);g.userData.buildingId=f.properties.source_id;buckets.get(key).push(g);this.buildings.push({coords,center,height:h,index:i,name:f.properties.name??'',id:f.properties.source_id});}catch{} }if(++i%300===0){onProgress(i/data.buildings.features.length);await new Promise(r=>setTimeout(r,0));if(this.disposed||this.legacyRoadState==='disposed')throw Error('Scenery disposed during load');}}
 for(const gs of buckets.values()){const mesh=mergeBuffers(gs,wallMaterial);if(mesh){mesh.name='OSM building spatial chunk';let start=0;mesh.userData.buildingRanges=gs.map(g=>{const part={id:g.userData.buildingId,start,count:g.attributes.position.count};start+=part.count;return part});mesh.userData.originalGeometry=mesh.geometry;this.group.add(mesh);this.chunks.push(mesh);}gs.forEach(g=>g.dispose());}
 const coarse=mergeBuffers(this.chunks.map(m=>m.geometry),wallMaterial);if(coarse){installChunkRaycast(coarse,this.chunks);coarse.name='OSM building overview';coarse.visible=false;this.coarse.push(coarse);this.group.add(coarse);}
 const ground=box(26000,.04,26000,material('#bbc79c'),0,-.04,0);ground.castShadow=false;ground.name='ground';this.group.add(ground);
 // Only the canonical source-grounded World opts out of eager construction.
 this.legacyRoadSource=data.roads;this.legacyRoadState='deferred';
 if(legacyRoads==='eager')this.ensureLegacyRoads();
 for(const[collection,c,h]of [[data.greenspaces,'#8cae71',.001],[data.water,'#74adb9',.002]]){const gs=[];for(const f of collection?.features??[])for(const poly of polygonRings(f)){try{gs.push(extrude(poly,h))}catch{}}const mesh=mergeBuffers(gs,material(c));if(mesh)this.group.add(mesh);gs.forEach(g=>g.dispose());}
 for(const f of data.boundary?.features??[])for(const poly of polygonRings(f)){const pts=poly[0].map(p=>{const[x,z]=project(p);return new T.Vector3(x,.03,z)});this.group.add(new T.Line(new T.BufferGeometry().setFromPoints(pts),new T.LineBasicMaterial({color:'#466b65'})));}
 // Administrative boundary comes from data.boundary; no synthetic study rectangle.
 this.addTrees(data.greenspaces);this.buildingCount=data.buildings.features.length;onProgress(1);
 }
 // A disposed/unloaded owner never allocates late resources. Once constructed,
 // the fallback stays owned for this World lifetime even if replacement returns.
 ensureLegacyRoads(){
  if(this.disposed||this.legacyRoadState==='disposed'||this.legacyRoadState==='unloaded')return false;
  if(this.legacyRoadState==='ready')return true;
  if(this.legacyRoadState==='building')throw Error('Legacy road construction reentered');
  this.legacyRoadState='building';
  try{
   const layer=buildLegacyRoadLayer(this.legacyRoadSource);
   this.roadChunks=layer.chunks;this.roadCoarse=layer.coarse;this.roadSegments=layer.segments;
   for(const mesh of [...layer.chunks,...layer.coarse])this.group.add(mesh);
   this.legacyRoadSource=null;this.legacyRoadState='ready';this.detailKey=null;
   return true;
  }catch(error){this.legacyRoadState='deferred';throw error;}
 }
 addTrees(greens){const points=[];for(const f of greens?.features??[])for(const poly of polygonRings(f)){const rings=poly.map(r=>r.map(project)),outer=rings[0],xs=outer.map(p=>p[0]),zs=outer.map(p=>p[1]),minX=Math.min(...xs),maxX=Math.max(...xs),minZ=Math.min(...zs),maxZ=Math.max(...zs),step=Math.max(8,Math.sqrt((maxX-minX)*(maxZ-minZ)/36));for(let x=minX+step/2;x<maxX;x+=step)for(let z=minZ+step/2;z<maxZ;z+=step)if(inside([x,z],outer)&&!rings.slice(1).some(r=>inside([x,z],r)))points.push([x,z]);}
 this.treePoints=points;this.treeFar=new T.InstancedMesh(new T.IcosahedronGeometry(1.5,0),material('#73995e'),points.length);this.treeFar.name='distant trees inside mapped greenspace';const matrix=new T.Matrix4();points.forEach(([x,z],i)=>{matrix.makeTranslation(x,2.8,z);this.treeFar.setMatrixAt(i,matrix);});this.treeFar.computeBoundingSphere();this.group.add(this.treeFar);
 this.treeNear=new T.InstancedMesh(new T.IcosahedronGeometry(1.3,2),material('#8eb36d'),1600);this.treeTrunks=new T.InstancedMesh(new T.CylinderGeometry(.12,.19,2.2,7),material('#9b785a'),1600);this.treeNear.name='near tree canopy in mapped greenspace';this.treeTrunks.name='near tree trunk';for(const m of [this.treeNear,this.treeTrunks]){m.count=0;m.frustumCulled=false;this.decor.add(m);}
 }

 updateLOD(camera,target){const distance=camera.distanceTo(target),overview=distance>1400;for(const m of [...this.coarse,...this.roadCoarse])m.visible=overview;for(const m of [...this.chunks,...this.roadChunks]){const c=m.geometry.boundingSphere.center;m.visible=!overview&&Math.hypot(c.x-target.x,c.z-target.z)<Math.max(350,distance*2.2)+m.geometry.boundingSphere.radius;}this.decor.visible=distance<450;if(this.treeFar)this.treeFar.visible=distance>=450;}

 setPortalOpenings(compiled=null,renderIdentity=null,modeledHeights=null){
 const requirements=new Map(modeledHeights instanceof Map?modeledHeights:Object.entries(modeledHeights??{}));const key=compiled||requirements.size?JSON.stringify([renderIdentity,[...requirements].sort(([a],[b])=>a.localeCompare(b)),compiled?.openings.map(x=>x.key)??[],compiled?.explicitBindings??[]]):null;if(key===(this.portalOpeningKey??null))return;
 // Build before swapping: a malformed descriptor never leaves a half-patched city.
 const owner=compiled?new PortalShellGeometryOwner(compiled):null,patches=[],heightResults=[];let overview=null;
 try{for(const mesh of this.chunks){const source=mesh.userData.portalSourceGeometry??mesh.userData.originalGeometry,ranges=mesh.userData.portalSourceRanges??mesh.userData.buildingRanges;const raised=requirements.size?raiseUnknownBuildingShells(source,ranges,this.buildingMetadata,requirements):null;if(raised?.changed)heightResults.push(raised);if(raised?.stats.diagnostics.some(d=>d.conflict||d.code==='source_geometry_height_mismatch'))throw Error('실내 모형 높이와 원건물 외피가 일치하지 않습니다');const visualSource=raised?.geometry??source;patches.push(owner?owner.patch(visualSource,ranges):{geometry:visualSource,buildingRanges:ranges});}if(this.coarse.length){overview=mergeGeometries(patches.map(p=>p.geometry),false);if(!overview)throw Error('Portal overview geometry could not be merged');overview.computeBoundingBox();overview.computeBoundingSphere();}}
 catch(error){owner?.dispose();heightResults.forEach(p=>p.dispose());overview?.dispose();throw error;}
 const selected=this.cutawayBuilding,height=this.selectedShell?.material.clippingPlanes?.[0]?.constant??.9;this.setBuildingCutaway(null,false);
 this.chunks.forEach((mesh,i)=>{mesh.userData.portalSourceGeometry??=mesh.userData.originalGeometry;mesh.userData.portalSourceRanges??=mesh.userData.buildingRanges;mesh.geometry=patches[i].geometry;mesh.userData.originalGeometry=patches[i].geometry;mesh.userData.buildingRanges=patches[i].buildingRanges;});
 for(const mesh of this.coarse){mesh.userData.disposeChunkRaycast?.();mesh.geometry.dispose();mesh.geometry=overview;installChunkRaycast(mesh,this.chunks);}
 this.portalGeometryOwner?.dispose();this.modeledHeightResults?.forEach(p=>p.dispose());this.portalGeometryOwner=owner;this.modeledHeightResults=heightResults;this.modeledHeightRequirements=requirements;this.portalOpeningKey=key;this.portalOpenings=compiled?.openings??[];this.portalBuildings=new Set(Object.keys(compiled?.byBuilding??{}));this.portalCutawayGroups=new Map();for(const binding of compiled?.explicitBindings??[]){const ids=new Set([binding.primaryBuildingId,binding.additionalBuildingId,...(this.portalCutawayGroups.get(binding.primaryBuildingId)??[]),...(this.portalCutawayGroups.get(binding.additionalBuildingId)??[])]);for(const id of ids)this.portalCutawayGroups.set(id,ids);}this.detailKey=null;
 if(selected)this.setBuildingCutaway(selected,true,height);
 }
 setBuildingCutaway(id,enabled,height=.9){const wanted=enabled?id:null;if(this.cutawayBuilding===wanted){if(this.selectedShell)this.selectedShell.material.clippingPlanes[0].constant=height;return;}this.cutawayBuilding=wanted;for(const m of this.chunks){if(m.userData.cutGeometry){m.geometry=m.userData.originalGeometry;m.userData.cutGeometry.dispose();delete m.userData.cutGeometry;}}if(this.selectedShell){this.selectedShell.removeFromParent();this.selectedShell.geometry.dispose();this.selectedShell.material.dispose();this.selectedShell=null;}this.detailKey=null;this.cutawayBuildingIds=wanted?(this.portalCutawayGroups?.get(wanted)??new Set([wanted])):new Set();if(!wanted)return;
 const selectedIds=this.cutawayBuildingIds,pieces=[];for(const mesh of this.chunks){const ranges=mesh.userData.buildingRanges??[],matches=ranges.filter(r=>selectedIds.has(r.id));if(!matches.length)continue;const original=mesh.userData.originalGeometry,split=keep=>{const g=new T.BufferGeometry();for(const[name,a]of Object.entries(original.attributes)){const values=[];for(const r of ranges)if(keep(r))for(let i=r.start*a.itemSize;i<(r.start+r.count)*a.itemSize;i++)values.push(a.array[i]);g.setAttribute(name,new T.BufferAttribute(new a.array.constructor(values),a.itemSize,a.normalized));}g.computeBoundingBox();g.computeBoundingSphere();return g;};const remaining=split(r=>!selectedIds.has(r.id));mesh.userData.cutGeometry=remaining;mesh.geometry=remaining;pieces.push(split(r=>selectedIds.has(r.id)));}
 if(pieces.length){const geometry=mergeGeometries(pieces,false);pieces.forEach(g=>g.dispose());const mat=material('#ffffff').clone();mat.vertexColors=true;mat.side=T.DoubleSide;mat.clippingPlanes=[new T.Plane(new T.Vector3(0,-1,0),height)];const shell=new T.Mesh(geometry,mat);shell.name='Selected actual building modeled-floor cutaway';shell.userData.buildingId=wanted;shell.userData.envelopeBuildingIds=[...selectedIds];shell.receiveShadow=true;this.group.add(shell);this.selectedShell=shell;}
 }
 setCutaway(x,z,enabled,radius=12){const r=enabled?radius:-1e8;this.cutPlanes[0].constant=x-r;this.cutPlanes[1].constant=-x-r;this.cutPlanes[2].constant=z-r;this.cutPlanes[3].constant=-z-r;}
 updateDetails(x,z,distance){const key=Math.floor(x/25)+':'+Math.floor(z/25)+':'+(distance<450);if(this.detailKey===key)return;this.detailKey=key;for(const m of this.details)m.count=0;if(this.treeNear){this.treeNear.count=0;this.treeTrunks.count=0;}if(distance>=450)return;for(const [tx,tz]of this.treePoints??[]){if(Math.hypot(tx-x,tz-z)>140||this.treeNear.count>=1600)continue;const i=this.treeNear.count++;this.treeTrunks.count++;this.matrix.compose(new T.Vector3(tx,2.8,tz),new T.Quaternion(),new T.Vector3(1+(i%3)*.15,1.2,1));this.treeNear.setMatrixAt(i,this.matrix);this.treeNear.setColorAt(i,new T.Color(['#ffffff','#bad89b','#d7e9c7'][i%3]));this.matrix.makeTranslation(tx,1.1,tz);this.treeTrunks.setMatrixAt(i,this.matrix);}if(this.treeNear){this.treeNear.instanceMatrix.needsUpdate=true;this.treeTrunks.instanceMatrix.needsUpdate=true;if(this.treeNear.instanceColor)this.treeNear.instanceColor.needsUpdate=true;}
 for(const rawBuilding of this.buildings.filter(b=>b.id!==this.cutawayBuilding&&!this.portalBuildings?.has(b.id)&&Math.hypot(b.center[0]-x,b.center[1]-z)<=120).sort((a,b)=>Math.hypot(a.center[0]-x,a.center[1]-z)-Math.hypot(b.center[0]-x,b.center[1]-z))){const b={...rawBuilding,height:Math.max(rawBuilding.height,this.modeledHeightRequirements?.get(rawBuilding.id)??0)},floors=Math.min(40,Math.max(1,Math.floor(b.height/3))),floorHeight=b.height/floors;let longest=null;
 for(let i=1;i<b.coords.length;i++){const a=b.coords[i-1],c=b.coords[i],dx=c[0]-a[0],dz=c[1]-a[1],len=Math.hypot(dx,dz);if(len<1)continue;const angle=Math.atan2(-dz,dx),nx=dz/len,nz=-dx/len,mx=(a[0]+c[0])/2,mz=(a[1]+c[1])/2;
 this.put(this.cornices,mx,b.height+.08,mz,len+.16,.18,.28,angle);this.put(this.cornices,mx,.24,mz,len,.48,.11,angle,'#b6a58a');for(let floor=1;floor<floors;floor++)this.put(this.cornices,mx,floor*floorHeight,mz,len,.12,.12,angle);
 if(!longest||len>longest.len)longest={mx,mz,nx,nz,angle,len};const columns=Math.min(20,Math.floor(len/3.2));
 for(let floor=0;floor<floors;floor++)for(let col=0;col<columns;col++){const t=(col+.5)/columns,px=a[0]+dx*t+nx*.06,pz=a[1]+dz*t+nz*.06,y=floor*floorHeight+floorHeight*.56,w=Math.min(1.35,len/columns*.53),h=Math.min(1.45,floorHeight*.49);this.put(this.windows,px,y,pz,w,h,.075,angle);this.put(this.frames,px,y-h/2-.06,pz,w+.22,.12,.22,angle);for(const side of [-1,1]){this.put(this.frames,px+dx/len*side*(w/2+.035),y,pz+dz/len*side*(w/2+.035),.075,h+.12,.12,angle);this.put(this.frames,px,y+side*(h/2+.035),pz,w+.14,.075,.12,angle);}this.put(this.frames,px,y,pz,.045,h,.10,angle);}
 }
 if(longest&&longest.len>4){const f=longest;this.put(this.doors,f.mx+f.nx*.08,1.12,f.mz+f.nz*.08,1.35,2.24,.12,f.angle);this.put(this.glazing,f.mx+f.nx*.16,1.32,f.mz+f.nz*.16,.9,1.5,.04,f.angle);this.put(this.cornices,f.mx+f.nx*.35,2.42,f.mz+f.nz*.35,1.9,.15,.9,f.angle,'#a28e73');}
 }
 // Authored synthetic doorway frames replace decorative guessed entrances.
 for(const p of this.portalOpenings??[]){if(p.buildingId===this.cutawayBuilding||Math.hypot(p.center[0]-x,p.center[2]-z)>120)continue;const angle=Math.atan2(-p.tangent[2],p.tangent[0]),[px,py,pz]=p.center;for(const side of [-1,1])this.put(this.frames,px+p.tangent[0]*side*(p.width/2+.04),py+p.height/2,pz+p.tangent[2]*side*(p.width/2+.04),.08,p.height,.10,angle);this.put(this.frames,px,py+p.height+.04,pz,p.width+.16,.08,.10,angle);}
 for(const r of this.roadSegments){if(r.walk||!['primary','secondary','tertiary','residential'].includes(r.kind))continue;const mx=(r.a[0]+r.b[0])/2,mz=(r.a[1]+r.b[1])/2;if(Math.hypot(mx-x,mz-z)>120)continue;const angle=Math.atan2(-(r.b[1]-r.a[1]),r.b[0]-r.a[0]);for(let d=4;d<r.length;d+=10){const f=d/r.length;this.put(this.markings,r.a[0]+(r.b[0]-r.a[0])*f,.008,r.a[1]+(r.b[1]-r.a[1])*f,3.5,.004,.11,angle);}}
 for(const m of this.details){m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;}
 }
 dispose(){if(this.legacyRoadState==='disposed')return;this.legacyRoadState='disposed';this.legacyRoadSource=null;this.setBuildingCutaway(null,false);this.setPortalOpenings(null);const geos=new Set(),mats=new Set();for(const g of [this.group,this.decor]){g.traverse(o=>{o.userData.disposeChunkRaycast?.();if(o.geometry)geos.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[])mats.add(m)});this.scene.remove(g);}geos.forEach(g=>g.dispose());mats.forEach(m=>m.dispose());for(const mesh of [...this.roadChunks,...this.roadCoarse])mesh.removeFromParent();this.roadChunks=[];this.roadCoarse=[];this.roadSegments=[];}
}
