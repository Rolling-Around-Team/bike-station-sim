import * as T from '../vendor/three/three.module.js';

export const LANDSCAPE_BASIS=Object.freeze({version:'source-landscape-park-hierarchy-v1',polygons:'unchanged mapped green/water runtime polygons',coverage:'not complete surveyed land use; unmapped ground remains neutral',trees:'illustrative woodland and sparse planting inside mapped parks/gardens, not surveyed tree locations',footprints:'subtle source-footprint contact shading, not parcel or paving boundaries',engineModified:false});
const COLORS={green:'#839875',grass:'#96ae78',grassland:'#a0af7b',wood:'#486b51',park:'#7b976c',garden:'#78946b',water:'#447e8a',mineral:'#a8b0a8'};
const color=Object.fromEntries(Object.entries(COLORS).map(([key,value])=>[key,new T.Color(value)]));
const ringsOf=f=>f.geometry?.type==='Polygon'?[f.geometry.coordinates]:f.geometry?.type==='MultiPolygon'?f.geometry.coordinates:[];
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const hash=value=>{let h=2166136261;for(const c of String(value))h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;};
const area=ring=>ring.reduce((n,p,i)=>{const q=ring[(i+1)%ring.length];return n+p[0]*q[1]-q[0]*p[1];},0)/2;
export function pointInRing(point,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;}return inside;}
export function pointInPolygon(point,rings){return pointInRing(point,rings[0])&&!rings.slice(1).some(r=>pointInRing(point,r));}
export function segmentDistance(point,a,b){const dx=b[0]-a[0],dz=b[1]-a[1],d=dx*dx+dz*dz,t=d?clamp(((point[0]-a[0])*dx+(point[1]-a[1])*dz)/d,0,1):0;return Math.hypot(point[0]-a[0]-t*dx,point[1]-a[1]-t*dz);}
function boundaryDistance(point,rings){let distance=Infinity;for(const ring of rings)for(let i=1;i<ring.length;i++)distance=Math.min(distance,segmentDistance(point,ring[i-1],ring[i]));return distance;}
function bounds(rings){let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;for(const p of rings[0]){minX=Math.min(minX,p[0]);minZ=Math.min(minZ,p[1]);maxX=Math.max(maxX,p[0]);maxZ=Math.max(maxZ,p[1]);}return {minX,minZ,maxX,maxZ};}
export function landscapeClass(tags={},layer='green'){
  if(layer==='water'||tags.natural==='water')return 'water';
  if(tags.landuse==='forest'||tags.natural==='wood')return 'wood';
  if(tags.landuse==='grass')return 'grass';if(tags.natural==='grassland')return 'grassland';
  if(tags.leisure==='garden')return 'garden';if(tags.leisure==='park')return 'park';return 'green';
}
class SpatialIndex {
  constructor(size=100){this.size=size;this.cells=new Map();}
  add(record,b,padding=0){for(let x=Math.floor((b.minX-padding)/this.size);x<=Math.floor((b.maxX+padding)/this.size);x++)for(let z=Math.floor((b.minZ-padding)/this.size);z<=Math.floor((b.maxZ+padding)/this.size);z++){const key=x+':'+z,list=this.cells.get(key)??[];list.push(record);this.cells.set(key,list);}}
  at(point){return this.cells.get(Math.floor(point[0]/this.size)+':'+Math.floor(point[1]/this.size))??[];}
}
function featurePolygons(collection,project,tags={},layer='green'){
  const records=[];for(const f of collection?.features??[]){const id=String(f.properties?.source_id??f.id??'');for(const [part,sourceRings] of ringsOf(f).entries()){
    const rings=sourceRings.map(r=>r.map(project));if(!rings[0]?.length||rings.some(r=>r.some(p=>!Number.isFinite(p[0])||!Number.isFinite(p[1]))))continue;
    records.push({id,part,rings,bounds:bounds(rings),classification:landscapeClass(tags[id],layer),tags:tags[id]??{}});
  }}return records;
}
/** The woodland candidate generator is deterministic and independently testable.
 * Every crown must clear woodland holes/edges, source road display corridors,
 * all building footprints and mapped water. No tree is a surveyed-point claim.
 */
export function makeLandscapeExclusions({buildings=[],water=[],roadCorridors=[]}){
  const buildingIndex=new SpatialIndex(),waterIndex=new SpatialIndex(),roadIndex=new SpatialIndex();
  for(const b of buildings)buildingIndex.add(b,b.bounds,4);for(const w of water)waterIndex.add(w,w.bounds,4);
  for(const road of roadCorridors)for(const segment of road.segments){const record={...segment,half:road.profile.width/2,sourceId:road.id};roadIndex.add(record,{minX:Math.min(segment.a[0],segment.b[0]),maxX:Math.max(segment.a[0],segment.b[0]),minZ:Math.min(segment.a[1],segment.b[1]),maxZ:Math.max(segment.a[1],segment.b[1])},record.half+4);}
  return {buildingIndex,waterIndex,roadIndex,
    clear(point,radius=0){
      if(roadIndex.at(point).some(r=>segmentDistance(point,r.a,r.b)<r.half+radius+.55))return false;
      if(buildingIndex.at(point).some(b=>pointInPolygon(point,b.rings)||boundaryDistance(point,b.rings)<radius+.4))return false;
      if(waterIndex.at(point).some(w=>pointInPolygon(point,w.rings)||boundaryDistance(point,w.rings)<radius+.3))return false;
      return true;
    },
    roadWaterClear(point){return !roadIndex.at(point).some(r=>segmentDistance(point,r.a,r.b)<r.half+.15)&&!waterIndex.at(point).some(w=>pointInPolygon(point,w.rings));}
  };
}
export function generateWoodlandTrees(woodlands,exclusions){
  const points=[];for(const woodland of woodlands){if(woodland.classification!=='wood')continue;
    const b=woodland.bounds,step=Math.max(14,Math.sqrt((b.maxX-b.minX)*(b.maxZ-b.minZ)/700));
    for(let ix=0,x=b.minX+step/2;x<b.maxX;x+=step,ix++)for(let iz=0,z=b.minZ+step/2;z<b.maxZ;z+=step,iz++){
      const seed=hash(woodland.id+':'+woodland.part+':'+ix+':'+iz),radius=2.15+(seed%101)/100*.7;
      const point=[x+(((seed>>>8)%101)/100-.5)*step*.32,z+(((seed>>>16)%101)/100-.5)*step*.32];
      if(!pointInPolygon(point,woodland.rings)||boundaryDistance(point,woodland.rings)<radius+.4||!exclusions.clear(point,radius))continue;
      points.push({point,sourceId:woodland.id,sourcePart:woodland.part,radius,height:5.3+((seed>>>5)%101)/100*2.1,seed,illustrative:true,plantingBasis:'source woodland area, tree point is illustrative'});
    }
  }return points;
}
/** Sparse presentation planting in explicitly mapped parks/gardens. Lawns,
 * woodland, paved/sand areas and all geometric exclusions remain untouched. */
export function generateParkPlanting(parks,exclusions,{excludedAreas=[],roadCorridors=[],existingTrees=[]}={}){
  const excluded=new SpatialIndex(),paths=new SpatialIndex(),placed=new SpatialIndex(),points=[];
  for(const area of excludedAreas)excluded.add(area,area.bounds,4);
  for(const road of roadCorridors)if(road.profile.surfaceVisible&&(road.profile.walk||road.profile.cycle))for(const s of road.segments)paths.add({...s,half:road.profile.width/2},{minX:Math.min(s.a[0],s.b[0]),maxX:Math.max(s.a[0],s.b[0]),minZ:Math.min(s.a[1],s.b[1]),maxZ:Math.max(s.a[1],s.b[1])},18);
  const remember=tree=>placed.add(tree,{minX:tree.point[0],maxX:tree.point[0],minZ:tree.point[1],maxZ:tree.point[1]},12);for(const tree of existingTrees)remember(tree);
  for(const park of parks){
    if(!['park','garden'].includes(park.classification)||['sand','paving_stones','asphalt','concrete','paved'].includes(park.tags?.surface))continue;
    const b=park.bounds,step=Math.max(30,Math.sqrt((b.maxX-b.minX)*(b.maxZ-b.minZ)/500));
    for(let ix=0,x=b.minX+step/2;x<b.maxX;x+=step,ix++)for(let iz=0,z=b.minZ+step/2;z<b.maxZ;z+=step,iz++){
      const seed=hash('park:'+park.id+':'+park.part+':'+ix+':'+iz),radius=1.7+(seed%101)/100*.5,point=[x+(((seed>>>8)%101)/100-.5)*step*.35,z+(((seed>>>16)%101)/100-.5)*step*.35];
      if(!pointInPolygon(point,park.rings))continue;const edge=boundaryDistance(point,park.rings);
      if(edge<radius+.4||!exclusions.clear(point,radius))continue;
      if(excluded.at(point).some(area=>pointInPolygon(point,area.rings)||boundaryDistance(point,area.rings)<radius+.3))continue;
      if(placed.at(point).some(tree=>Math.hypot(tree.point[0]-point[0],tree.point[1]-point[1])<tree.radius+radius+4))continue;
      const besidePath=paths.at(point).some(s=>{const d=segmentDistance(point,s.a,s.b)-s.half;return d>=radius+.55&&d<=12;});
      if(edge>12&&!besidePath&&seed%5!==0)continue;
      const tree={point,sourceId:park.id,sourcePart:park.part,radius,height:4.5+((seed>>>5)%101)/100*1.5,seed,illustrative:true,plantingBasis:'sparse illustrative planting inside a mapped '+park.classification};points.push(tree);remember(tree);
    }
  }return points;
}
function out(){return {position:[],color:[],uv:[],landscapeWater:[]};}
function vertex(output,p,c,water=0){output.position.push(...p);output.color.push(c.r,c.g,c.b);output.uv.push(p[0]/8,p[2]/8);output.landscapeWater.push(water);}
function quad(output,a,b,c,d,shade,water=0){for(const p of [a,b,c,a,c,d])vertex(output,p,shade,water);}
function edgeStrip(output,a,b,width,y,shade,side=1,water=0){const length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length<.03)return;const nx=-(b[1]-a[1])/length*side*width,nz=(b[0]-a[0])/length*side*width;let q=[[a[0],y,a[1]],[b[0],y,b[1]],[b[0]+nx,y,b[1]+nz],[a[0]+nx,y,a[1]+nz]];if(side>0)q.reverse();quad(output,...q,shade,water);}
function noiseTexture(name,size,amplitude){const pixels=new Uint8Array(size*size*4);for(let y=0;y<size;y++)for(let x=0;x<size;x++){const grain=((Math.imul(x+71,374761393)^Math.imul(y+11,668265263))>>>0)%19-9,v=clamp(Math.round(250+grain*.12),0,255);pixels.set([v,v,v,255],(y*size+x)*4);}const t=new T.DataTexture(pixels,size,size,T.RGBAFormat);t.colorSpace=T.SRGBColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;t.generateMipmaps=true;t.minFilter=T.LinearMipmapLinearFilter;t.magFilter=T.LinearFilter;t.needsUpdate=true;t.name=name;return t;}
function shapeGeometry(record,y){const shape=new T.Shape(record.rings[0].map(p=>new T.Vector2(p[0],-p[1])));for(const ring of record.rings.slice(1))shape.holes.push(new T.Path(ring.map(p=>new T.Vector2(p[0],-p[1]))));const g=new T.ShapeGeometry(shape,1);g.rotateX(-Math.PI/2);g.translate(0,y,0);return g;}
function roughMaterial(hex){return new T.MeshStandardMaterial({color:hex,roughness:1});}

export class LandscapeGround {
  constructor(scene,{greenspaces,water,buildings,roadCorridors,landscapeTags,project}={}){
    if(typeof project!=='function'||!Array.isArray(roadCorridors))throw Error('LandscapeGround requires projection and source-derived road corridors');
    this.disposed=false;this.scene=scene;this.group=new T.Group();this.group.name='Source-classified landscape and illustrative planting';this.group.userData.displayBasis=LANDSCAPE_BASIS;scene.add(this.group);
    this.geometries=new Set();this.materials=new Set();this.textures=[];
    const tags=landscapeTags?.tags_by_source_id??{};this.greens=featurePolygons(greenspaces,project,tags);this.waters=featurePolygons(water,project,tags,'water');this.buildings=featurePolygons(buildings,project);
    this.exclusions=makeLandscapeExclusions({buildings:this.buildings,water:this.waters,roadCorridors});
    const woodlandTrees=generateWoodlandTrees(this.greens,this.exclusions);
    this.parkTreePoints=generateParkPlanting(this.greens,this.exclusions,{excludedAreas:this.greens.filter(g=>['grass','grassland','wood'].includes(g.classification)),roadCorridors,existingTrees:woodlandTrees});
    this.treePoints=[...woodlandTrees,...this.parkTreePoints];
    this.counts={sourceGreenFeatures:greenspaces?.features?.length??0,sourceWaterFeatures:water?.features?.length??0,sourceBuildingFeatures:buildings?.features?.length??0,sourceWoodlandPolygons:this.greens.filter(p=>p.classification==='wood').length,illustrativeWoodlandTrees:woodlandTrees.length,illustrativeParkTrees:this.parkTreePoints.length};
    try{this.buildGround();this.buildLandcover();this.buildContacts();this.buildTrees();}catch(error){this.dispose();throw error;}
  }
  ownGeometry(g){this.geometries.add(g);return g;}ownMaterial(m){this.materials.add(m);return m;}
  buildGround(){
    const mineral=noiseTexture('Unclassified neutral mineral grain; illustrative',128,.44),cover=noiseTexture('Mapped landcover fine variation; illustrative',128,.75);this.textures.push(mineral,cover);
    const g=this.ownGeometry(new T.PlaneGeometry(26000,26000,16,16));g.rotateX(-Math.PI/2);const p=g.attributes.position,uv=g.attributes.uv;for(let i=0;i<p.count;i++)uv.setXY(i,p.getX(i)/8,p.getZ(i)/8);
    const m=this.ownMaterial(roughMaterial(COLORS.mineral));m.map=mineral;m.polygonOffset=true;m.polygonOffsetFactor=1;m.polygonOffsetUnits=4;const mesh=new T.Mesh(g,m);mesh.name='Unclassified ground: neutral display, not measured land use';mesh.position.y=-.02;mesh.receiveShadow=true;this.ground=mesh;this.group.add(mesh);
    this.coverMaterial=this.ownMaterial(roughMaterial('#ffffff'));this.coverMaterial.vertexColors=true;this.coverMaterial.map=cover;this.coverMaterial.polygonOffset=true;this.coverMaterial.polygonOffsetFactor=0;this.coverMaterial.polygonOffsetUnits=0;this.coverMaterial.depthWrite=false;
    this.coverMaterial.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float landscapeWater; varying float vLandscapeWater; varying vec2 vLandscapePosition;').replace('#include <begin_vertex>','#include <begin_vertex>\nvLandscapeWater=landscapeWater; vLandscapePosition=position.xz;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying float vLandscapeWater; varying vec2 vLandscapePosition;').replace('#include <color_fragment>','#include <color_fragment>\nfloat waterRipple=sin(vLandscapePosition.x*1.7+sin(vLandscapePosition.y*.51))*sin(vLandscapePosition.y*.83); diffuseColor.rgb*=1.0+vLandscapeWater*waterRipple*.012;').replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor=mix(roughnessFactor,.3,vLandscapeWater);');
    };this.coverMaterial.customProgramCacheKey=()=> 'source-landscape-water-v5';
    this.waterMaterial=this.ownMaterial(this.coverMaterial.clone());this.waterMaterial.onBeforeCompile=this.coverMaterial.onBeforeCompile;this.waterMaterial.customProgramCacheKey=this.coverMaterial.customProgramCacheKey;this.waterMaterial.depthWrite=true;this.waterMaterial.polygonOffsetFactor=-.5;this.waterMaterial.polygonOffsetUnits=-2;
  }
  bucket(map,point){const key=Math.floor(point[0]/250)+':'+Math.floor(point[1]/250);let b=map.get(key);if(!b){b=out();map.set(key,b);}return b;}
  buildLandcover(){
    const buckets=new Map(),waterBuckets=new Map();for(const record of [...this.greens,...this.waters]){
      const water=record.classification==='water',g=shapeGeometry(record,water?.002:.001),position=g.attributes.position,index=g.index,shade=color[record.classification];
      for(let i=0;i<(index?.count??position.count);i+=3){const ids=[0,1,2].map(j=>index?index.getX(i+j):i+j),points=ids.map(j=>[position.getX(j),position.getY(j),position.getZ(j)]),mid=[points.reduce((n,p)=>n+p[0],0)/3,points.reduce((n,p)=>n+p[2],0)/3],output=this.bucket(water?waterBuckets:buckets,mid);for(const p of points)vertex(output,p,shade,water?1:0);}
      g.dispose();
    }
    this.coverBatch=this.makeBatch(buckets,this.coverMaterial,'Mapped grass, park and woodland polygons');
    this.waterBatch=this.makeBatch(waterBuckets,this.waterMaterial,'Source water polygons in a stable depth-separated pass');
  }
  buildContacts(){
    const buckets=new Map(),shade=new T.Color('#344d49');let count=0;
    for(const building of this.buildings){const ring=building.rings[0],side=area(ring)>0?-1:1;
      for(let i=1;i<ring.length;i++){const a=ring[i-1],b=ring[i],mid=[(a[0]+b[0])/2,(a[1]+b[1])/2];if(Math.hypot(a[0]-b[0],a[1]-b[1])<.5||!this.exclusions.roadWaterClear(mid))continue;edgeStrip(this.bucket(buckets,mid),a,b,.34,.003,shade,side);count++;}
    }
    const material=this.ownMaterial(new T.MeshBasicMaterial({color:'#ffffff',vertexColors:true,transparent:true,opacity:.22,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-2}));
    this.contactBatch=this.makeBatch(buckets,material,'Subtle source footprint contact shading, not pavement boundaries');this.counts.contactEdges=count;
  }
  makeBatch(buckets,material,name){
    const records=[],total=[...buckets.values()].reduce((n,b)=>n+b.position.length/3,0);if(!total)return null;
    const g=this.ownGeometry(new T.BufferGeometry()),arrays={position:new Float32Array(total*3),color:new Float32Array(total*3),uv:new Float32Array(total*2),landscapeWater:new Float32Array(total)};let offset=0;
    for(const data of buckets.values()){
      const count=data.position.length/3;for(const [key,size] of [['position',3],['color',3],['uv',2],['landscapeWater',1]])arrays[key].set(data[key],offset*size);
      let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;for(let i=0;i<data.position.length;i+=3){minX=Math.min(minX,data.position[i]);maxX=Math.max(maxX,data.position[i]);minZ=Math.min(minZ,data.position[i+2]);maxZ=Math.max(maxZ,data.position[i+2]);}
      records.push({start:offset,count,center:[(minX+maxX)/2,(minZ+maxZ)/2],radius:Math.hypot(maxX-minX,maxZ-minZ)/2});offset+=count;
    }
    for(const [key,size] of [['position',3],['color',3],['uv',2],['landscapeWater',1]])g.setAttribute(key,new T.BufferAttribute(arrays[key],size));g.computeVertexNormals();g.computeBoundingSphere();
    const indices=new Uint32Array(total);for(let i=0;i<total;i++)indices[i]=i;g.setIndex(new T.BufferAttribute(indices,1).setUsage(T.DynamicDrawUsage));const mesh=new T.Mesh(g,material);mesh.name=name;mesh.receiveShadow=true;mesh.frustumCulled=false;this.group.add(mesh);return {mesh,records,signature:null,total};
  }
  selectBatch(batch,predicate){if(!batch)return;const selected=batch.records.map((r,i)=>predicate(r)?i:-1).filter(i=>i>=0),signature=selected.join(',');if(signature===batch.signature)return;batch.signature=signature;const attribute=batch.mesh.geometry.index;let n=0;for(const i of selected){const r=batch.records[i];for(let j=0;j<r.count;j++)attribute.array[n++]=r.start+j;}attribute.clearUpdateRanges();if(n)attribute.addUpdateRange(0,n);attribute.needsUpdate=true;batch.mesh.geometry.setDrawRange(0,n);batch.mesh.visible=n>0;}
  buildTrees(){
    // Three irregular lobes avoid repeating identical balls. Dimensions are
    // illustrative, while positions remain safely within mapped woodland.
    const pieces=[];for(const [radius,detail,x,y,z,sx,sy,sz] of [[1,1,0,.3,0,1,1.15,.88],[.69,0,-.45,-.2,.18,1,1.04,1],[.64,0,.42,-.13,-.21,1,1.03,1]]){const g=new T.IcosahedronGeometry(radius,detail);g.scale(sx,sy,sz);g.translate(x,y,z);pieces.push(g);}
    const g=this.ownGeometry(new T.BufferGeometry());for(const key of ['position','normal','uv']){const size=key==='uv'?2:3,array=new Float32Array(pieces.reduce((n,p)=>n+p.attributes[key].array.length,0));let offset=0;for(const p of pieces){array.set(p.attributes[key].array,offset);offset+=p.attributes[key].array.length;}g.setAttribute(key,new T.BufferAttribute(array,size));}for(const piece of pieces)piece.dispose();g.computeBoundingSphere();
    const foliage=this.ownMaterial(roughMaterial('#ffffff')),bark=this.ownMaterial(roughMaterial('#6a6851')),trunk=this.ownGeometry(new T.CylinderGeometry(.12,.21,1,6));
    this.crowns=new T.InstancedMesh(g,foliage,384);this.trunks=new T.InstancedMesh(trunk,bark,384);
    this.crowns.name='Illustrative planting inside sourced woodland/parks, not surveyed points';this.trunks.name='Illustrative planting trunks';
    for(const mesh of [this.crowns,this.trunks]){mesh.count=0;mesh.frustumCulled=false;mesh.castShadow=false;mesh.receiveShadow=true;this.group.add(mesh);}
    this.matrix=new T.Matrix4();this.position=new T.Vector3();this.rotation=new T.Quaternion();this.scale=new T.Vector3();this.axis=new T.Vector3(0,1,0);
  }
  updateTrees(target,radius,limit){
    const trees=this.treePoints.map(tree=>({tree,distance:Math.hypot(tree.point[0]-target.x,tree.point[1]-target.z)})).filter(r=>r.distance<radius).sort((a,b)=>a.distance-b.distance||a.tree.seed-b.tree.seed).slice(0,limit);this.crowns.count=this.trunks.count=trees.length;
    for(const [{tree},i] of trees.map((t,i)=>[t,i])){
      const turn=tree.seed/4294967296*Math.PI*2;this.rotation.setFromAxisAngle(this.axis,turn);this.position.set(tree.point[0],tree.height*.58,tree.point[1]);this.scale.set(tree.radius*.72,tree.height*.34,tree.radius*.72);this.matrix.compose(this.position,this.rotation,this.scale);this.crowns.setMatrixAt(i,this.matrix);this.crowns.setColorAt(i,new T.Color(['#638455','#6f8e5d','#557b58','#809668'][tree.seed%4]));
      this.position.set(tree.point[0],tree.height*.24,tree.point[1]);this.scale.set(1,tree.height*.48,1);this.matrix.compose(this.position,this.rotation,this.scale);this.trunks.setMatrixAt(i,this.matrix);
    }
    for(const mesh of [this.crowns,this.trunks]){mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;}
  }
  update({camera,target,quality='balanced'}={}){
    if(this.disposed||!camera||!target)return;const position=camera.position??camera,distance=position.distanceTo(target),key=typeof quality==='string'?quality:quality.key??'balanced',overview=distance>1400,light=key==='light',high=key==='high';
    const near=(r,radius)=>Math.hypot(r.center[0]-target.x,r.center[1]-target.z)<radius+r.radius;
    this.selectBatch(this.coverBatch,r=>overview||near(r,Math.max(350,distance*2.2)));this.selectBatch(this.waterBatch,r=>overview||near(r,Math.max(350,distance*2.2)));this.selectBatch(this.contactBatch,r=>!overview&&distance<650&&near(r,light?110:180));
    // Keep the same source-contained illustrative planting positions across street
    // and neighborhood scales. Distance buckets bound updates and the fixed
    // instance pool; no extra draw pass or new tree is introduced.
    const treeVisible=distance<(light?550:1800),treeBand=Math.floor(Math.min(1800,distance)/80),treeKey=[Math.floor(target.x/20),Math.floor(target.z/20),key,treeVisible,treeBand].join(':');this.crowns.visible=this.trunks.visible=treeVisible;
    if(treeKey!==this.treeKey){this.treeKey=treeKey;if(treeVisible)this.updateTrees(target,light?150:Math.min(1000,Math.max(high?280:220,treeBand*80*1.15)),light?28:high?384:256);}
    this.lastQuality=key;
  }
  get stats(){let drawCalls=0,triangles=0,geometryBytes=0;this.group.traverseVisible(o=>{if(o.isMesh&&(o.count===undefined||o.count>0)){drawCalls++;const vertices=Math.min(o.geometry.index?.count??o.geometry.attributes.position.count,o.geometry.drawRange.count);triangles+=vertices/3*(o.isInstancedMesh?o.count:1);}});for(const g of this.geometries){for(const a of Object.values(g.attributes))geometryBytes+=a.array.byteLength;geometryBytes+=g.index?.array.byteLength??0;}for(const m of [this.crowns,this.trunks])if(m)geometryBytes+=m.instanceMatrix.array.byteLength+(m.instanceColor?.array.byteLength??0);return {...this.counts,drawCalls,triangles,geometryBytes,textureBytes:this.textures.reduce((n,t)=>n+(t.image?.data?.byteLength??0),0),visibleTrees:this.crowns?.visible?this.crowns.count:0,quality:this.lastQuality??'balanced',disposed:this.disposed,displayBasis:LANDSCAPE_BASIS.version};}
  dispose(){if(this.disposed)return;this.disposed=true;this.group.removeFromParent();for(const m of [this.crowns,this.trunks])m?.dispose();for(const g of this.geometries)g.dispose();for(const m of this.materials)m.dispose();for(const t of this.textures)t.dispose();this.group.clear();this.geometries.clear();this.materials.clear();this.textures=[];this.greens=[];this.waters=[];this.buildings=[];this.treePoints=[];this.parkTreePoints=[];this.exclusions=null;}
}
const legacyMeshes=new WeakMap();
export function hideLegacyLandscape(scenery){
  if(!scenery?.group)return;
  let meshes=legacyMeshes.get(scenery);if(!meshes){meshes=scenery.group.children.filter(mesh=>mesh.name==='ground'||mesh.isMesh&&!mesh.material?.vertexColors&&['7f9b6b','739ca4'].includes(mesh.material?.color?.getHexString?.()));legacyMeshes.set(scenery,meshes);}
  for(const mesh of meshes)mesh.visible=false;for(const mesh of [scenery.treeFar,scenery.treeNear,scenery.treeTrunks])if(mesh)mesh.visible=false;
}
