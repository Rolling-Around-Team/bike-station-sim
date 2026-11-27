/** Licensed continuous humans, refined surfaces and original transport props. Scientific state stays upstream. */
import * as T from '../vendor/three/three.module.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';
import {HeroCharacter,CharacterAssets as OriginalCharacterAssets} from './hero-character.js';
import {disposeGltf} from './render-resources-v3.js';
import {clone as cloneSkeleton} from '../vendor/three/SkeletonUtils.js';

export const ACTOR_MODEL_VERSION='licensed-humans-cc0-sedan-original-transit-v5';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z);
const hash=s=>[...String(s)].reduce((h,c)=>(Math.imul(h,31)+c.charCodeAt(0))>>>0,2166136261);
const paintColors=['#678e94','#d5d8d3','#bd795e','#515d76','#829c79','#c9ac6b'];

/** One owner per world. Shared immutable geometries are never freed by individual residents. */
class ActorResources {
 constructor(){this.geometries=new Map();this.materials=new Map();this.textures=new Map();this.vehicleSources=new Map();this.busSeatFits=new Map();this.busSeatFitLimit=100;this.busSeatGeometrySignatures=new WeakMap();this.busSeatFitStats={keyTotalMs:0,keyMaxMs:0,geometrySignatureScans:0,geometrySignatures:0,evictions:0,calibrations:0,cacheHits:0,skinPasses:0,skinVertices:0,workspaces:0,totalMs:0,maxMs:0};this.disposed=false;}
 geo(key,make){if(this.disposed)throw Error('Actor resources disposed');if(!this.geometries.has(key)){const g=make();g.userData.sharedProp=true;this.geometries.set(key,g);}return this.geometries.get(key);}
 mat(color,name='detail',roughness=.7,metalness=0){const key=[color,name,roughness,metalness].join('|');if(!this.materials.has(key)){const m=new T.MeshStandardMaterial({color,roughness,metalness});m.name=name;this.materials.set(key,m);}return this.materials.get(key);}
 texture(key,make){if(!this.textures.has(key))this.textures.set(key,make());return this.textures.get(key);}
 dispose(){if(this.disposed)return;this.disposed=true;for(const g of this.geometries.values())g.dispose();for(const m of this.materials.values())m.dispose();for(const t of this.textures.values())t.dispose();this.geometries.clear();this.materials.clear();this.textures.clear();this.vehicleSources.clear();this.busSeatFits.clear();this.busSeatGeometrySignatures=new WeakMap();}
}
const standaloneResources=new ActorResources();
function mesh(g,m,p=[0,0,0],scale=[1,1,1],name='',detail=false){const o=new T.Mesh(g,m);o.position.fromArray(p);o.scale.fromArray(scale);o.name=name;o.castShadow=true;o.receiveShadow=true;o.userData.actorDetail=detail;return o;}
function cube(r,m,size,p,name='',detail=false){return mesh(r.geo('unit-box',()=>new T.BoxGeometry(1,1,1)),m,p,size,name,detail);}
function oval(r,m,size,p,name='',detail=false){return mesh(r.geo('unit-oval',()=>new T.SphereGeometry(1,12,8)),m,p,size,name,detail);}
function tube(r,m,a,b,radius,name='',detail=false){const d=V(...b).sub(V(...a)),o=mesh(r.geo('unit-tube',()=>new T.CylinderGeometry(1,1,1,10)),m,V(...a).add(V(...b)).multiplyScalar(.5).toArray(),[radius,d.length(),radius],name,detail);o.quaternion.setFromUnitVectors(V(0,1,0),d.normalize());return o;}
function ring(r,m,radius,thickness,p,axis='x',name='',detail=false){const o=mesh(r.geo('ring:'+radius+':'+thickness,()=>new T.TorusGeometry(radius,thickness,6,24)),m,p,[1,1,1],name,detail);if(axis==='x')o.rotation.y=Math.PI/2;return o;}
/** Rounded-edge cross-section extrusion; all arrays use local metres, +Z front. */
function loftGeometry(sections){const vertices=[],indices=[];for(const [z,w,b,t,bevel=.06] of sections){const d=Math.min(bevel,w*.2,(t-b)*.25);for(const [x,y] of [[-w/2+d,b],[w/2-d,b],[w/2,b+d],[w/2,t-d],[w/2-d,t],[-w/2+d,t],[-w/2,t-d],[-w/2,b+d]])vertices.push(x,y,z);}for(let j=0;j<sections.length-1;j++)for(let i=0;i<8;i++){const a=j*8+i,b=j*8+(i+1)%8,c=b+8,d=a+8;indices.push(a,b,d,b,c,d);}for(let i=1;i<7;i++){indices.push(0,i+1,i);const a=(sections.length-1)*8;indices.push(a,a+i,a+i+1);}const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));g.setIndex(indices);g.setAttribute('uv',new T.Float32BufferAttribute(new Array(vertices.length/3*2).fill(0),2));g.computeVertexNormals();return g;}
function loft(r,m,sections,name,detail=false){return mesh(r.geo('loft:'+JSON.stringify(sections),()=>loftGeometry(sections)),m,[0,0,0],[1,1,1],name,detail);}
/** Merge only direct static children; bone and wheel articulation is never flattened. */
function batch(group,r,key){const buckets=new Map();for(const o of [...group.children]){if(!o.isMesh||o.userData.actorDynamic)continue;const k=o.material.uuid+'|'+Boolean(o.userData.actorDetail),b=buckets.get(k)??{material:o.material,detail:Boolean(o.userData.actorDetail),objects:[]};b.objects.push(o);buckets.set(k,b);}let index=0;for(const b of buckets.values()){if(b.objects.length===1)continue;const geo=r.geo('batch:'+key+':'+index++,()=>{const parts=b.objects.map(o=>{o.updateMatrix();return o.geometry.index?o.geometry.clone().applyMatrix4(o.matrix).toNonIndexed():o.geometry.clone().applyMatrix4(o.matrix)});const g=mergeGeometries(parts,false);parts.forEach(g=>g.dispose());return g;});b.objects.forEach(o=>group.remove(o));group.add(mesh(geo,b.material,[0,0,0],[1,1,1],key,b.detail));}}

/** Vertex colors combine original static prop parts without flattening moving wheels/pedals. */
function batchColors(group,r,key,{roughness=.62,metalness=.16}={}){
 for(const detail of [false,true]){const objects=group.children.filter(o=>o.isMesh&&!o.userData.actorDynamic&&Boolean(o.userData.actorDetail)===detail);if(!objects.length)continue;const geometry=r.geo('colored:'+key+':'+detail,()=>{const parts=objects.map(o=>{o.updateMatrix();const indexed=o.geometry.clone().applyMatrix4(o.matrix),g=indexed.index?indexed.toNonIndexed():indexed;if(g!==indexed)indexed.dispose();const count=g.attributes.position.count,colors=[];for(let i=0;i<count;i++)colors.push(o.material.color.r,o.material.color.g,o.material.color.b);g.setAttribute('color',new T.Float32BufferAttribute(colors,3));return g;});const g=mergeGeometries(parts,false);parts.forEach(p=>p.dispose());return g;});const m=r.mat('#ffffff','vertex color '+roughness+':'+metalness,roughness,metalness);m.vertexColors=true;objects.forEach(o=>group.remove(o));group.add(mesh(geometry,m,[0,0,0],[1,1,1],key,detail));}
}

function wheel(r,{radius=.33,width=.19,x=0,y=radius,z=0,name='wheel',detailed=true}={}){
 const g=new T.Group();g.name=name;g.position.set(x,y,z);const rubber=r.mat('#263138','rubber',.94),metal=r.mat('#a9b5b5','alloy',.32,.72),hub=r.mat('#4f626c','hub',.4,.6);
 const tyre=mesh(r.geo('tyre:'+radius+':'+width,()=>new T.CylinderGeometry(radius,radius,width,20)),rubber);tyre.rotation.z=Math.PI/2;g.add(tyre);
 for(const side of [-1,1]){const rim=mesh(r.geo('rim:'+radius,()=>new T.CylinderGeometry(radius*.71,radius*.71,.008,16)),hub,[side*(width*.5+.005),0,0]);rim.rotation.z=Math.PI/2;g.add(rim);if(detailed){for(let i=0;i<5;i++){const a=i*Math.PI*2/5;const spoke=cube(r,metal,[.022,radius*.62,.040],[side*(width*.5+.011),Math.cos(a)*radius*.31,Math.sin(a)*radius*.31],'Alloy spoke',true);spoke.rotation.x=a;g.add(spoke);}const cap=mesh(r.geo('alloy-cap:'+radius,()=>new T.CylinderGeometry(radius*.19,radius*.19,.025,8)),metal,[side*(width*.5+.013),0,0],[1,1,1],'Hub cap',true);cap.rotation.z=Math.PI/2;g.add(cap);}}
 batch(g,r,`wheel:${radius}:${width}:${detailed}`);return g;
}

/** Bicycle connection points intentionally match the existing tested limb IK contract. */
export function createBicycle(r=standaloneResources){
 const g=new T.Group();g.name='Detailed city bicycle';const paint=r.mat('#308978','bicycle paint',.42,.2),steel=r.mat('#a8babc','cycle metal',.3,.7),rubber=r.mat('#263138','rubber',.94),cream=r.mat('#e8eee4','bicycle decals'),wheels=[];
 for(const [i,z] of [-.54,.54].entries()){
  const w=new T.Group();w.name='wheel-'+i;w.position.set(0,.33,z);w.add(ring(r,rubber,.31,.025,[0,0,0]),ring(r,steel,.283,.009,[0,0,0]));
  for(let j=0;j<12;j++){const a=j*Math.PI/6;w.add(tube(r,steel,[0,0,0],[0,Math.cos(a)*.28,Math.sin(a)*.28],.002,'Spoke',true));}w.add(tube(r,steel,[-.05,0,0],[.05,0,0],.019));batchColors(w,r,'bicycle-wheel');g.add(w);wheels.push(w);
 }
 const joints=[[[0,.33,-.54],[0,.74,-.18]],[[0,.74,-.18],[0,.34,0]],[[0,.34,0],[0,.33,-.54]],[[0,.34,0],[0,.87,.36]],[[0,.87,.36],[0,.33,.54]],[[0,.74,-.18],[0,.87,.36]]];
 for(const [a,b] of joints)g.add(tube(r,paint,a,b,.026,'City bicycle frame'));
 const seatpost=tube(r,steel,[0,.74,-.18],[0,.87,-.18],.018,'seatpost');seatpost.userData.actorDynamic=true;const seat=oval(r,rubber,[.109,.031,.139],[0,.88,-.2],'seat');seat.userData.actorDynamic=true;g.add(seatpost,seat,tube(r,steel,[0,.87,.36],[0,1.08,.34],.02));
 g.add(tube(r,steel,[0,1.08,.34],[0,1.1,.26],.018),tube(r,steel,[-.3,1.1,.26],[.3,1.1,.26],.015));for(const x of [-.3,.3])g.add(tube(r,rubber,[x,1.1,.20],[x,1.1,.34],.022));
 const crank=new T.Group();crank.name='crank';crank.position.set(0,.34,0);crank.add(ring(r,steel,.089,.009,[-.059,0,0]));const pedals=[];
 for(const [i,side] of [-1,1].entries()){crank.add(tube(r,steel,[side*.07,0,0],[side*.09,0,side*.16],.014));const pedal=cube(r,rubber,[.115,.022,.085],[side*.13,0,side*.16],'pedal-'+i);pedal.userData.actorDynamic=true;crank.add(pedal);pedals.push(pedal);}batch(crank,r,'bicycle-crank');g.add(crank);
 for(const z of [-.54,.54]){const guard=mesh(r.geo('cycle-mudguard',()=>new T.TorusGeometry(.346,.018,5,18,Math.PI)),cream,[0,.33,z]);guard.rotation.y=Math.PI/2;g.add(guard);}
 g.add(cube(r,paint,[.32,.025,.36],[0,.71,-.51],'Rear luggage rack'),tube(r,steel,[-.12,.71,-.67],[-.035,.33,-.54],.008),tube(r,steel,[.12,.71,-.67],[.035,.33,-.54],.008));
 g.add(oval(r,cream,[.037,.039,.027],[0,.98,.39],'Front cycle lamp',true),cube(r,r.mat('#d87965','rear reflector'),[.067,.035,.017],[0,.71,-.702],'Rear reflector',true));
 const basket=new T.Group();basket.position.set(0,.95,.53);for(const x of [-.19,.19])for(const z of [-.12,.12])basket.add(tube(r,steel,[x,-.12,z],[x,.12,z],.005));for(let i=0;i<4;i++){const y=-.12+i*.08;for(const z of [-.12,.12])basket.add(tube(r,steel,[-.19,y,z],[.19,y,z],.004));for(const x of [-.19,.19])basket.add(tube(r,steel,[x,y,-.12],[x,y,.12],.004));}for(const child of [...basket.children]){child.position.add(basket.position);g.add(child);}batchColors(g,r,'bicycle-frame');
 g.userData={wheels,wheelRadius:.335,crank,pedals,seat,seatpost,grips:[V(.3,1.1,.26),V(-.3,1.1,.26)],saddle:V(0,.91,-.2),visualAssumption:true,visualOnly:true,artVersion:ACTOR_MODEL_VERSION};return g;
}

/** Shared ordinary shallow cushion; coordinates are local metres, not occupant-specific. */
const BUS_SEAT={width:.46,depth:.46,bottom:.65,rearTop:.7735,frontTop:.75,breakZ:.01,centerX:-.70,centerZ:-.30,floorY:.37,margin:.0005};
function busCushionGeometry(){
 const section=[[BUS_SEAT.bottom,-.23],[BUS_SEAT.bottom,.23],[BUS_SEAT.frontTop,.23],[BUS_SEAT.rearTop,BUS_SEAT.breakZ],[BUS_SEAT.rearTop,-.23]],positions=[],indices=[];
 for(const x of [-.23,.23])for(const [y,z]of section)positions.push(x,y,z);
 for(let i=0;i<5;i++){const j=(i+1)%5;indices.push(i,j,i+5,j,j+5,i+5);}for(let i=1;i<4;i++)indices.push(0,i+1,i,5,5+i,6+i);
 for(let i=0;i<indices.length;i+=3){const b=indices[i+1];indices[i+1]=indices[i+2];indices[i+2]=b;}
 const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(indices);g.setAttribute('uv',new T.Float32BufferAttribute(new Array(20).fill(0),2));g.computeVertexNormals();return g;
}
/** Bus-only fit. A bounded first-inspection search is cached by actual immutable rig/display
 * inputs. The scientific root, pelvis rotation, source rig and shared IK implementation stay intact.
 * The 10 mm rear band is visual proximity only, not physical support certification. */
/** Collision-free canonical bytes, memoized only for immutable geometry/version inputs.
 * No resident ID, random UUID, rounded limb length or scientific world transform is a key. */
function busGeometrySignature(g,owner){
 const names=['position','skinIndex','skinWeight'],attributes=names.map(n=>[n,g.attributes[n]]);if(g.index)attributes.push(['index',g.index]);for(const n of Object.keys(g.morphAttributes).sort())for(const [i,a]of g.morphAttributes[n].entries())attributes.push(['morph:'+n+':'+i,a]);
 const previous=owner.busSeatGeometrySignatures.get(g);owner.busSeatFitStats.geometrySignatureScans++;
 const encode=a=>{if(!a||a.isInterleavedBufferAttribute||!ArrayBuffer.isView(a.array))throw Error('Bus fit requires immutable direct geometry attributes');const bytes=new Uint8Array(a.array.buffer,a.array.byteOffset,a.array.byteLength);let binary='';for(let i=0;i<bytes.length;i++)binary+=String.fromCharCode(bytes[i]);return[a.array.constructor.name,a.itemSize,a.normalized,btoa(binary)];};
 let key=JSON.stringify([Boolean(g.morphTargetsRelative),attributes.map(([n,a])=>[n,...encode(a)])]);if(previous?.key===key)key=previous.key;else owner.busSeatFitStats.geometrySignatures++;
 owner.busSeatGeometrySignatures.set(g,{key,relative:g.morphTargetsRelative,attributes:attributes.map(([name,attribute])=>{const morph=name.startsWith('morph:')?name.split(':'):null;return{name,morphName:morph?.[1],morphIndex:morph?Number(morph[2]):null,attribute,array:attribute.array,version:attribute.version,count:attribute.count,itemSize:attribute.itemSize,normalized:attribute.normalized};})});return key;
}
function busLocalRestMatrices(c){
 const matrices=new Map([[c.model,new T.Matrix4().makeScale(c.model.scale.x,c.model.scale.y,c.model.scale.z)]]);
 const get=o=>{if(matrices.has(o))return matrices.get(o);if(!o||o===c.root)throw Error('Bus rig must belong to its model-local hierarchy');const r=o.isBone?c.rest.get(o.name):null;if(o.isBone&&!r)throw Error('Bus rig requires complete local rest transforms');const local=new T.Matrix4().compose(r?.p??o.position,r?.q??o.quaternion,r?.s??o.scale),matrix=get(o.parent).clone().multiply(local);matrices.set(o,matrix);return matrix;};return get;
}
/** Skin indices address this ordered binding, not a sorted set of bone names. */
function busBindingInputs(c,m){
 const paths=new Map([[c.model,'model']]),nodes=new Set();
 const path=o=>{if(paths.has(o))return paths.get(o);if(!o||o===c.root)throw Error('Bus binding leaves model-local hierarchy');const value=path(o.parent)+'/'+JSON.stringify([o.name,o.type,o.parent.children.indexOf(o)]);paths.set(o,value);nodes.add(o);return value;};
 const ordered=m.skeleton.bones.map(b=>{if(!b?.isBone||c.bones.get(b.name)!==b||!c.rest.has(b.name))throw Error('Bus binding requires unique reviewed bone identities');return path(b);});path(m);
 const topology=[...nodes].map(o=>{const r=o.isBone?c.rest.get(o.name):null;return[path(o),path(o.parent),(r?.p??o.position).toArray(),(r?.q??o.quaternion).toArray(),(r?.s??o.scale).toArray()];}).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 return{canonical:{ordered,topology},skeleton:m.skeleton,bones:m.skeleton.bones.slice(),inverses:m.skeleton.boneInverses.slice(),nodes:[...nodes].map(node=>({node,parent:node.parent,index:node.parent.children.indexOf(node)}))};
}
function busFitWorkspace(c){
 const keyStart=performance.now(),meshes=[];c.model.traverse(o=>{if(o.isSkinnedMesh&&/trouser/i.test(o.name))meshes.push(o);});
 if(meshes.length!==1)throw Error('Bus support requires one reviewed trouser surface');
 const m=meshes[0],g=m.geometry,pa=g.attributes.position,si=g.attributes.skinIndex,sw=g.attributes.skinWeight;
 if(!pa||!si||!sw||pa.count>20000||(g.index?.count??pa.count)>120000)throw Error('Bus support surface exceeds bounded fit contract');
 // A time-independent fit is only valid when every contributing seated ancestor is constant.
 const influences=new Set();for(let i=0;i<si.count;i++)for(let j=0;j<4;j++)if(sw.array[i*4+j]>0){let b=m.skeleton.bones[si.array[i*4+j]];while(b){if(b.isBone)influences.add(b.name);b=b.parent;}}
 const clip=c.clips.get('Sitting_Idle_Loop');if(!clip)throw Error('Bus support requires seated clip');
 for(const t of clip.tracks)if(influences.has(t.name)){const a=t.evaluate.sampleValues;for(let i=4;i<a.length;i++)if(a[i]!==a[i%4])throw Error('Animated bus support requires separately reviewed calibration');}
 const inverse=new T.Matrix4(),hip=V(),knee=V(),ankle=V(),target=V(),pole=V(),q=new T.Quaternion(),parentQ=new T.Quaternion();
 c.root.updateMatrixWorld(true);inverse.copy(c.root.matrixWorld).invert();
 const localRest=busLocalRestMatrices(c),legs=['l','r'].map(side=>{hip.setFromMatrixPosition(localRest(c.bone('thigh_'+side)));knee.setFromMatrixPosition(localRest(c.bone('calf_'+side)));ankle.setFromMatrixPosition(localRest(c.bone('foot_'+side)));return{side,thigh:hip.distanceTo(knee),shin:knee.distanceTo(ankle),sole:c.soles[side]};});
 const chain=[];for(let o=m;o&&o!==c.model;o=o.parent)chain.push([o.position.toArray(),o.quaternion.toArray(),o.scale.toArray()]);
 const rest=[...influences].sort().map(n=>{const r=c.rest.get(n);return[n,r.p.toArray(),r.q.toArray(),r.s.toArray()];});
 const binding=busBindingInputs(c,m),supportClip=clip.tracks.filter(t=>influences.has(t.name)).map(t=>[t.name,Array.from(t.evaluate.sampleValues)]);
 const key=['bus-rig-fit-v3-binding-safe',busGeometrySignature(g,c.resources),binding.canonical,c.model.scale.toArray(),chain,rest,supportClip,m.morphTargetInfluences??[],m.bindMatrix.elements,m.skeleton.boneInverses.map(b=>b.elements),legs.map(r=>[r.thigh,r.shin,r.sole,c.footRest[r.side].toArray()]),BUS_SEAT].map(v=>JSON.stringify(v)).join('|');
 const contract=c.resources.busSeatGeometrySignatures.get(g),scale=c.model.scale.toArray(),sole=[c.soles.l,c.soles.r],footRest=[c.footRest.l.toArray(),c.footRest.r.toArray()],morphWeights=(m.morphTargetInfluences??[]).slice();
 const keyMs=performance.now()-keyStart;c.resources.busSeatFitStats.keyTotalMs+=keyMs;c.resources.busSeatFitStats.keyMaxMs=Math.max(c.resources.busSeatFitStats.keyMaxMs,keyMs);c.resources.busSeatFitStats.workspaces++;return{m,geometry:g,contract,scale,sole,footRest,morphWeights,binding,legs,key,inverse,hip,knee,ankle,target,pole,q,parentQ};
}
function applyBusFit(c,w,delta){
 c.model.position.y+=delta;c.root.updateMatrixWorld(true);w.inverse.copy(c.root.matrixWorld).invert();
 for(const r of w.legs){c.bone('thigh_'+r.side).getWorldPosition(w.hip).applyMatrix4(w.inverse);const ankleY=BUS_SEAT.floorY+r.sole,kneeY=ankleY+r.shin,d=kneeY-w.hip.y;
  if(!Number.isFinite(d)||Math.abs(d)>=r.thigh)throw Error('Bus seated target is outside actual limb reach');
  const z=w.hip.z+Math.sqrt(r.thigh*r.thigh-d*d);w.target.set(w.hip.x,ankleY,z);w.pole.set(w.hip.x,kneeY,z);c.root.localToWorld(w.target);c.root.localToWorld(w.pole);c.solve('thigh_'+r.side,'calf_'+r.side,'foot_'+r.side,w.target,w.pole);
  const foot=c.bone('foot_'+r.side);c.root.getWorldQuaternion(w.q).multiply(c.footRest[r.side]);foot.parent.getWorldQuaternion(w.parentQ).invert();foot.quaternion.copy(w.parentQ.multiply(w.q));foot.updateWorldMatrix(false,true);
 }
 c.root.updateMatrixWorld(true);
}
function calibrateBusFit(c,w){
 const stats=c.resources.busSeatFitStats,start=performance.now(),baseY=c.model.position.y,snapshot=[...c.bones.values()].map(b=>[b,b.quaternion.clone()]),g=w.m.geometry,count=g.attributes.position.count,vertices=Array.from({length:count},()=>V()),indices=g.index?.array;
 const restore=()=>{c.model.position.y=baseY;for(const[b,q]of snapshot)b.quaternion.copy(q);c.root.updateMatrixWorld(true);};
 const clip=(poly,axis,value,positive)=>{const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=(positive?1:-1)*(a[axis]-value),db=(positive?1:-1)*(b[axis]-value);if(da>=0)out.push(a);if((da>=0)!==(db>=0))out.push(a.clone().lerp(b,da/(da-db)));}return out;};
 const slope=(BUS_SEAT.frontTop-BUS_SEAT.rearTop)/(.23-BUS_SEAT.breakZ),segments=[[-.53,-.29,0,BUS_SEAT.rearTop],[-.29,-.07,slope,BUS_SEAT.rearTop-slope*(-.29)]];
 const measure=delta=>{restore();applyBusFit(c,w,delta);w.m.skeleton.update();w.inverse.copy(c.root.matrixWorld).invert();for(let i=0;i<count;i++)w.m.getVertexPosition(i,vertices[i]).applyMatrix4(w.m.matrixWorld).applyMatrix4(w.inverse);stats.skinPasses++;stats.skinVertices+=count;let minimum=Infinity,left=Infinity,right=Infinity;
  for(let i=0;i<(indices?.length??count);i+=3){const tri=[vertices[indices?indices[i]:i],vertices[indices?indices[i+1]:i+1],vertices[indices?indices[i+2]:i+2]];if(tri.every(p=>p.x<-.93)||tri.every(p=>p.x>-.47)||tri.every(p=>p.z<-.53)||tri.every(p=>p.z>-.07))continue;
   for(const [lo,hi,m,b]of segments){let poly=tri;for(const [axis,v,pos]of [['x',-.93,true],['x',-.47,false],['z',lo,true],['z',hi,false]]){poly=clip(poly,axis,v,pos);if(poly.length<3)break;}if(poly.length<3)continue;for(const p of poly)minimum=Math.min(minimum,p.y-m*p.z-b);
    for(const [side,x0,x1]of [[0,-.93,-.70],[1,-.70,-.47]]){let rear=poly;for(const[axis,v,pos]of [['x',x0,true],['x',x1,false],['z',-.4,true],['z',-.2,false]]){rear=clip(rear,axis,v,pos);if(rear.length<3)break;}for(const p of rear){const gap=p.y-m*p.z-b;if(side===0)left=Math.min(left,gap);else right=Math.min(right,gap);}}
   }
  }return{minimum,left,right};
 };
 try{let lo=-.08,hi=.02;const low=measure(lo),high=measure(hi);if(!(low.minimum<BUS_SEAT.margin&&high.minimum>BUS_SEAT.margin))throw Error('Bus support fit is outside bounded vertical bracket');for(let i=0;i<12;i++){const mid=(lo+hi)/2;if(measure(mid).minimum<BUS_SEAT.margin)lo=mid;else hi=mid;}const measured=measure(hi);if(!(measured.minimum>=BUS_SEAT.margin&&measured.left<=.01&&measured.right<=.01))throw Error('Bus support cannot meet bilateral rear proximity with one translation');const fit=Object.freeze({deltaY:hi,minimumGap:measured.minimum,leftGap:measured.left,rightGap:measured.right,evaluations:15});stats.calibrations++;return fit;
 }finally{restore();const ms=performance.now()-start;stats.totalMs+=ms;stats.maxMs=Math.max(stats.maxMs,ms);}
}
/** Bound geometry is immutable until disposal/recreation. Cheap warm guards detect announced
 * attribute/layout/version and display-input changes, not arbitrary unversioned live raw writes.
 * New workspaces always re-read exact bytes before lookup, even without needsUpdate. */
function assertBusFitInputs(c,w){
 const binding=w.binding;if(w.m.skeleton!==binding.skeleton||w.m.skeleton.bones.length!==binding.bones.length||w.m.skeleton.boneInverses.length!==binding.inverses.length)throw Error('Bound bus skeleton identity changed');for(let i=0;i<binding.bones.length;i++)if(w.m.skeleton.bones[i]!==binding.bones[i]||w.m.skeleton.boneInverses[i]!==binding.inverses[i])throw Error('Bound bus ordered skin binding changed');for(const r of binding.nodes)if(r.node.parent!==r.parent||r.parent.children.indexOf(r.node)!==r.index)throw Error('Bound bus skeleton topology changed');
 const g=w.m.geometry;if(g!==w.geometry||g.morphTargetsRelative!==w.contract.relative||c.model.scale.x!==w.scale[0]||c.model.scale.y!==w.scale[1]||c.model.scale.z!==w.scale[2]||c.soles.l!==w.sole[0]||c.soles.r!==w.sole[1])throw Error('Bound bus fit inputs changed; dispose/recreate or invalidate workspace');
 let morphCount=0,expectedMorphCount=0;for(const n in g.morphAttributes)morphCount+=g.morphAttributes[n].length;
 for(const r of w.contract.attributes){const a=r.name==='index'?g.index:r.morphName?g.morphAttributes[r.morphName]?.[r.morphIndex]:g.attributes[r.name];if(r.morphName)expectedMorphCount++;if(a!==r.attribute||a.array!==r.array||a.version!==r.version||a.count!==r.count||a.itemSize!==r.itemSize||a.normalized!==r.normalized)throw Error('Bound bus geometry changed; dispose/recreate or invalidate workspace');}
 if(morphCount!==expectedMorphCount)throw Error('Bound bus morph layout changed');const weights=w.m.morphTargetInfluences;if((weights?.length??0)!==w.morphWeights.length)throw Error('Bound bus morph inputs changed');for(let i=0;i<w.morphWeights.length;i++)if(weights[i]!==w.morphWeights[i])throw Error('Bound bus morph inputs changed');for(let i=0;i<2;i++){const q=i===0?c.footRest.l:c.footRest.r,r=w.footRest[i];if(q.x!==r[0]||q.y!==r[1]||q.z!==r[2]||q.w!==r[3])throw Error('Bound bus foot-rest inputs changed');}
}
function blockBusFit(c,error){
 c._busFitState='BLOCKED';c._busFitReason=String(error?.message??error);c.inspectPassenger=false;applyPassengerPresentation(c);return false;
}
function ensureBusFit(c){
 if(c._busFitState==='BLOCKED'||c._busFitState==='DISPOSED'){c.inspectPassenger=false;applyPassengerPresentation(c);return false;}
 try{if(c._busFitWorkspace)assertBusFitInputs(c,c._busFitWorkspace);if(c._busFitApplied)return true;if(!c._busFitWorkspace)c._busFitWorkspace=busFitWorkspace(c);const w=c._busFitWorkspace;
  if(!c._busSeatFit){let fit=c.resources.busSeatFits.get(w.key);if(fit)c.resources.busSeatFitStats.cacheHits++;else{fit=calibrateBusFit(c,w);if(c.resources.busSeatFits.size>=c.resources.busSeatFitLimit){c.resources.busSeatFits.delete(c.resources.busSeatFits.keys().next().value);c.resources.busSeatFitStats.evictions++;}c.resources.busSeatFits.set(w.key,fit);}c._busSeatFit=fit;}
  applyBusFit(c,w,c._busSeatFit.deltaY);c._busFitApplied=true;c._busFitState='VALID';c._busFitReason=null;return true;
 }catch(error){return blockBusFit(c,error);}
}

const BUS_DOOR_BANDS=Object.freeze([Object.freeze([2.98,3.78]),Object.freeze([-1.51,-.36])]);

/** Compact generic furniture only: no capacity, occupancy or recorded vehicle semantics. */
function createBusInspection(r,{paint,dark,white}){
 const interior=new T.Group(),retained=new T.Group();interior.name='Generic bus inspection furniture';retained.name='Hollow bus inspection perimeter';interior.visible=retained.visible=false;
 const cushion=r.mat('#4c657c','bus matte upholstery',.93),rail=r.mat('#d4b65d','bus handrail paint',.6,.12);
 const seats=[...[-2.70,-1.90,-1.10,-.30,.50,1.30].map(z=>[-.70,z]),...[-3.00,-2.20,.10,.90].map(z=>[.70,z])];
 const seat=(x,z,driver=false)=>{
  interior.add(driver?cube(r,cushion,[.46,.12,.46],[x,.71,z],'Empty driver cushion'):mesh(r.geo('bus-ordinary-cushion-v1',busCushionGeometry),cushion,[x,0,z],[1,1,1],'Generic passenger cushion'));
  interior.add(cube(r,cushion,[.46,.52,.075],[x,1.03,z-.2475],driver?'Empty driver back':'Generic passenger back'));
  // Preserve the approved connected forward-neighbor pan/pedestal relief.
  const forwardNeighbor=!driver&&x===-.70&&z===.50;
  interior.add(cube(r,white,forwardNeighbor?[.44,.01,.44]:[.46,.04,.46],[x,forwardNeighbor?.655:.63,z],'Pale seat shell'),cube(r,dark,forwardNeighbor?[.13,.28,.08]:[.13,.24,.17],[x,forwardNeighbor?.51:.49,z+(forwardNeighbor?.18:0)],'Seat pedestal'));
 };
 for(const [x,z] of seats)seat(x,z);seat(-.70,2.8,true);
 interior.add(cube(r,dark,[.78,.20,.34],[-.70,1.03,3.35],'Generic driver dashboard'),cube(r,white,[.69,1.0,.055],[-.71,.87,2.38],'Driver partition'));
 const columnStart=[-.70,.86,3.35],columnEnd=[-.70,1.19,3.12];interior.add(tube(r,dark,columnStart,columnEnd,.025,'Steering column'));
 const steering=ring(r,dark,.15,.018,columnEnd,'z','Empty driver steering wheel');steering.quaternion.setFromUnitVectors(V(0,0,1),V(...columnEnd).sub(V(...columnStart)).normalize());interior.add(steering);
 const stanchions=[],overhead=[];
 for(const side of [-1,1]){
  const frontRailZ=side===1?3.815:3.10,x=side*1.02,a=[x,2.14,-3.40],b=[x,2.14,frontRailZ];overhead.push([a,b]);interior.add(tube(r,rail,a,b,.024,'Connected overhead rail'));
  for(const z of [-3.40,-1.63,.99,frontRailZ]){const low=[x,.37,z],high=[x,2.14,z];stanchions.push([low,high]);interior.add(tube(r,rail,low,high,.024,'Floor-supported stanchion'));}
  for(const z of [-2.50,.25]){interior.add(tube(r,rail,[x,2.14,z],[x,1.99,z],.012,'Grab loop hanger',true),ring(r,rail,.07,.012,[x,1.92,z],'x','Near-only grab loop',true));}
 }
 // Two adjacent entrance support rectangles extend the original floor without coplanar overlap.
 interior.add(cube(r,dark,[.11,.08,.80],[1.12,.33,3.38],'Right entrance outer floor'),cube(r,dark,[1.065,.08,.18],[.5325,.33,3.69],'Right entrance forward floor'));
 // Separate hollow strips keep the closed solid lower-body loft untouched.
 retained.add(cube(r,paint,[.06,.58,7.74],[-1.145,.66,0],'Left low body sill'));
 for(const [a,b] of [[-3.87,-1.51],[-.36,BUS_DOOR_BANDS[0][0]],[BUS_DOOR_BANDS[0][1],3.87]])retained.add(cube(r,paint,[.06,.58,b-a],[1.145,.66,(a+b)/2],'Notched right low body sill'));
 for(const z of [-3.87,3.87])retained.add(cube(r,paint,[2.23,.58,.06],[0,.66,z],'Low bus end panel'));
 for(const side of [-1,1])for(const z of [-3.84,3.84])retained.add(cube(r,white,[.065,.73,.065],[side*1.115,.735,z],'Retained corner frame'));
 // Covers are hollow toward the unchanged external tyres. Inner faces stay beyond seat edges.
 // Front opening is ahead of the unchanged wheel tub. This generic display makes
 // no measured fleet, accessibility or simulated boarding claim.
 const wheelTubs=[];
 for(const side of [-1,1])for(const z of [-2.418,2.418]){
  const x=side*1.063;wheelTubs.push({side,z,innerFace:.951,outerFace:.955,topBottom:.89,top:.95,halfLength:.50});
  retained.add(cube(r,dark,[.224,.06,1.0],[x,.92,z],'Wheel tub crown'),cube(r,dark,[.004,.52,1.0],[side*.953,.63,z],'Wheel tub inner face'));
  for(const end of [-1,1])retained.add(cube(r,dark,[.224,.52,.04],[x,.63,z+end*.48],'Wheel tub end'));
 }
 batch(interior,r,'bus-inspection-interior-v3-ordinary-seat');batch(retained,r,'bus-inspection-perimeter-v2-furniture');
 interior.userData={visualOnly:true,seats:seats.map(([x,z])=>({x,z,width:.46,depth:.46,top:BUS_SEAT.rearTop,frontTop:BUS_SEAT.frontTop,breakZ:BUS_SEAT.breakZ,bottom:BUS_SEAT.bottom})),driver:{x:-.70,z:2.8,empty:true},stanchions,overhead,aisleWidth:.94,doorBands:BUS_DOOR_BANDS.map(b=>[...b])};retained.userData={visualOnly:true,wheelTubs};
 return {inspectionInterior:interior,inspectionShell:retained,busSeatAnchor:{x:-.70,z:-.30,modelZ:-.25,deltaX:-.28}};
}

export function createRailInspectionTrial(r){
 const furniture=new T.Group(),perimeter=new T.Group();furniture.name='Generic rail longitudinal benches';perimeter.name='Generic rail open roof cutaway';
 const upholstery=r.mat('#647b88','rail trial matte upholstery',.91),panel=r.mat('#dddcd3','rail trial pale panels',.85),steel=r.mat('#a9b8bd','rail trial grab rails',.4,.55),dark=r.mat('#45545c','rail trial floor trim',.9);
 const runs=[[-5.70,-4.005],[-2.595,-.575],[.835,2.785],[4.195,5.70]],boxes=[],segments=[];
 const box=(group,material,size,pos,name)=>{group.add(cube(r,material,size,pos,name));boxes.push({name,size:[...size],position:[...pos]});};
 for(const s of [-1,1]){
  for(const [lo,hi]of runs){const z=(lo+hi)/2,len=hi-lo;
   box(furniture,upholstery,[.46,.10,len-.04],[s*1.02,1.13,z],'Longitudinal bench cushion');
   box(furniture,upholstery,[.065,.47,len-.04],[s*1.2575,1.445,z],'Bench back');
   box(furniture,panel,[.29,.29,len-.12],[s*1.095,.935,z],'Under bench plinth');
  }
  for(const [lo,hi]of [[-5.75,-4.005],[-2.595,-.575],[.835,2.785],[4.195,5.75]])box(perimeter,panel,[.055,.15,hi-lo],[s*1.2625,.815,(lo+hi)/2],'Segmented cutaway sill outside door bands');
  for(const z of [-3.30,.13,3.49])for(const dz of [-.665,.665])box(perimeter,steel,[.045,1.80,.045],[s*1.27,1.64,z+Math.sign(dz)*.735],'Door jamb outside clear band');
  const supports=[-5.64,-2.54,2.73,5.64];
  for(const z of supports){const a=[s*.77,.74,z],b=[s*.77,2.72,z];furniture.add(tube(r,steel,a,b,.022,'Bench end support'));segments.push({a,b,radius:.022});}
  const a=[s*.77,2.72,-5.64],b=[s*.77,2.72,5.64];furniture.add(tube(r,steel,a,b,.022,'Connected longitudinal grab rail'));segments.push({a,b,radius:.022});
  for(const z of [-4.95,-1.585,1.81,4.95]){furniture.add(tube(r,steel,[s*.77,2.72,z],[s*.77,2.52,z],.012,'Grab hanger',true),ring(r,steel,.075,.012,[s*.77,2.445,z],'x','Near only rail loop',true));}
  for(const z of [-4.97,-1.50,1.86,5.02])box(perimeter,dark,[.045,.045,1.34],[s*1.27,1.76,z],'Cutaway window lower frame');
 }
 for(const z of [-5.75,5.75]){box(perimeter,panel,[.68,1.02,.055],[-.94,1.25,z],'Cutaway end partition left');box(perimeter,panel,[.68,1.02,.055],[.94,1.25,z],'Cutaway end partition right');box(perimeter,steel,[1.20,.045,.055],[0,1.76,z],'End passage lintel');}
 batch(furniture,r,'rail-trial-furniture-v2-headroom');batch(perimeter,r,'rail-trial-perimeter-v2-door-clear');
 furniture.userData={visualOnly:true,runs,boxes,segments,floorY:.74,seatTop:1.18,seatAnchor:{x:-1.02,z:-1.585},aisleWidth:1.58};perimeter.userData={visualOnly:true};return {furniture,perimeter};
}


/** Independent source-only relaxed-standing display. No holding/contact claim and no runtime caller. */
export function applyRailRelaxedStandingTrial(c,seconds=0){
 if(c.kind!=='seated'||!/subway|train|rail/.test(c.cabinKind)||!Number.isFinite(seconds))throw Error('Rail relaxed trial requires current rail state');
 const scientific=c.root.matrixWorld.clone(),floor=.74;c.reset('Idle_Loop',seconds);c.model.position.y=floor;c.root.updateMatrixWorld(true);
 for(const side of ['l','r']){const ankle=V(side==='l'?.10:-.10,floor+c.soles[side],0),knee=V(side==='l'?.10:-.10,floor+.5,.25);c.root.localToWorld(ankle);c.root.localToWorld(knee);c.solve('thigh_'+side,'calf_'+side,'foot_'+side,ankle,knee);const foot=c.bone('foot_'+side),desired=c.root.getWorldQuaternion(new T.Quaternion()).multiply(c.footRest[side]);foot.quaternion.copy(foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(desired));foot.updateWorldMatrix(false,true);}
 c.model.position.z=-1.585;c.root.updateMatrixWorld(true);if(!c.root.matrixWorld.equals(scientific))throw Error('Relaxed display changed scientific root');return {posture:'illustrative_relaxed_standing',body:[0,.74,-1.585],handContact:'none',source:'display_only_not_recorded_posture'};
}


/** Rail-only display transaction. Fixed transform slots; no runtime skin search. */
function captureRailPose(c) {
 let snap=c._railOriginalPose;
 if(!snap){const objects=[c.model,...c.bones.values()];snap=c._railOriginalPose=objects.map(object=>({object,position:new T.Vector3(),quaternion:new T.Quaternion(),scale:new T.Vector3()}));}
 for(const x of snap){x.position.copy(x.object.position);x.quaternion.copy(x.object.quaternion);x.scale.copy(x.object.scale);}
 c._railStandingApplied=false;
}
function restoreRailPose(c){if(!c._railStandingApplied)return;for(const x of c._railOriginalPose??[]){x.object.position.copy(x.position);x.object.quaternion.copy(x.quaternion);x.object.scale.copy(x.scale);}c._railStandingApplied=false;c.root.updateMatrixWorld(true);}
function restoreRailFurniture(c){const state=c.cabin?.userData.railInspection;if(!state)return;for(const x of state.original)x.object.visible=x.visible;state.furniture.visible=false;state.perimeter.visible=false;}
function railPresentation(c){
 const rail=c.kind==='seated'&&/subway|train|rail/.test(c.cabinKind)&&Boolean(c.cabin?.visible);
 const wanted=rail&&c.selected&&c.inspectPassenger&&!c._disposedV5;
 if(!wanted||c._railBlocked){restoreRailPose(c);restoreRailFurniture(c);return;}
 let created=null;
 try {
  if(!Number.isFinite(c._railSeconds)||!c._railOriginalPose||!c.root.matrixWorld.elements.every(Number.isFinite)||![c.root.scale.x,c.root.scale.y,c.root.scale.z].every(n=>Number.isFinite(n)&&n>0))throw Error('Invalid rail display pose input');
  let state=c.cabin.userData.railInspection;
  if(!state){const original=c.cabin.children.filter(o=>o.isMesh&&!o.userData.actorDynamic).map(object=>({object,visible:object.visible}));const built=createRailInspectionTrial(c.resources);state={...built,original};state.furniture.visible=false;state.perimeter.visible=false;created=state;c.cabin.userData.railInspection=state;c.cabin.add(state.furniture,state.perimeter);for(const group of[state.furniture,state.perimeter])group.traverse(o=>{if(o.userData.actorDetail)o.visible=c.lod==='near';});}
  if(!c._railStandingApplied){applyRailRelaxedStandingTrial(c,c._railSeconds);c._railStandingApplied=true;}
  for(const x of state.original)x.object.visible=false;state.furniture.visible=true;state.perimeter.visible=true;c._railStatus='ILLUSTRATIVE_RELAXED_STANDING';
 }catch(error){c._railStandingApplied=true;restoreRailPose(c);restoreRailFurniture(c);if(created){created.furniture.removeFromParent();created.perimeter.removeFromParent();delete c.cabin.userData.railInspection;}c._railBlocked=true;c._railStatus='ORIGINAL_V71_FALLBACK';c._railReason=String(error?.message??error);}
}

/** One presentation gate keeps hidden cabins, furniture, shell and the original human coherent. */
function applyPassengerPresentation(character){
 const cabin=character.cabin,seated=character.kind==='seated'&&Boolean(cabin?.visible),inspect=seated&&character.selected&&character.inspectPassenger&&!(cabin?.userData.busSeatAnchor&&character._busFitState==='BLOCKED');
 if(cabin){cabin.userData.shell.visible=!inspect;if(cabin.userData.inspectionInterior)cabin.userData.inspectionInterior.visible=inspect;if(cabin.userData.inspectionShell)cabin.userData.inspectionShell.visible=inspect;}
 if(seated)character.model.visible=inspect;
 railPresentation(character);
}

/** Transport proxy for one recorded resident. Not an observed fleet or service vehicle. */
export function createTransportVehicle(kind='car',seed=0,r=standaloneResources){
 const rail=/subway|train|rail/.test(kind),bus=!rail&&kind!=='car',g=new T.Group(),shell=new T.Group();g.name=rail?'Illustrative rail carriage':bus?'Illustrative urban bus':'Illustrative compact sedan';shell.name='Vehicle exterior shell';
 if(bus&&r.vehicleSources.has(kind))throw Error('Authored bus requires reviewed inspection geometry and anchors');
 const color=rail?'#a9bec3':bus?'#4f9389':paintColors[(Number(seed)>>>0)%paintColors.length],paint=r.mat(color,'vehicle paint',.3,.3),glass=r.mat('#203d4b','vehicle glazing',.19,.32),metal=r.mat('#9caeb3','vehicle trim',.3,.7),dark=r.mat('#2f3c46','interior',.9),light=r.mat('#eee9ca','headlamp',.26),red=r.mat('#b74d49','tail lamp',.32),white=r.mat('#ecebdf','roof',.58),width=rail?2.8:bus?2.35:1.8,length=rail?12.4:bus?7.8:4.35,wheels=[];
 const add=(o,roof=false)=>(roof?shell:g).add(o);
 if(rail){
  const stainless=r.mat('#bdcacd','rail stainless steel',.4,.62),stripe=r.mat('#536f91','illustrative rail stripe',.48,.25),bogie=r.mat('#354047','rail running gear',.7,.4);
  add(loft(r,stainless,[[-6.2,2.58,.76,3.05,.19],[-5.88,2.8,.72,3.13,.18],[5.88,2.8,.72,3.13,.18],[6.2,2.58,.76,3.05,.19]],'Elongated rail carriage'),true);
  for(const side of [-1,1]){
   add(cube(r,stripe,[.025,.17,11.85],[side*1.405,1.26,0],'Rail waist band'),true);
   for(const z of [-4.97,-1.50,1.86,5.02])add(cube(r,glass,[.027,.88,1.34],[side*1.414,2.21,z],'Rail passenger window'),true);
   for(const z of [-3.30,.13,3.49]){
    add(cube(r,white,[.028,1.93,1.21],[side*1.413,1.805,z],'Paired sliding rail doors'),true);
    add(cube(r,dark,[.034,1.95,.025],[side*1.434,1.805,z],'Rail door centre seam'),true);
    for(const d of [-.29,.29])add(cube(r,glass,[.035,.79,.43],[side*1.433,2.19,z+d],'Rail door glazing'),true);
    add(cube(r,metal,[.13,.06,1.24],[side*1.41,.78,z],'Rail door threshold'));
   }
  }
  for(const end of [-1,1]){
   add(cube(r,glass,[2.12,.94,.03],[0,2.19,end*6.213],'Rail cab windscreen'),true);
   add(cube(r,stripe,[2.35,.17,.033],[0,1.26,end*6.216],'Rail cab stripe'),true);
   for(const x of [-.94,.94])add(cube(r,end===1?light:red,[.15,.095,.043],[x,1.40,end*6.229],'Rail marker lamps'),true);
   add(cube(r,bogie,[.43,.22,.55],[0,.55,end*6.32],'Central rail coupler'));
  }
  for(const z of [-3.9,3.9]){
   add(cube(r,bogie,[2.17,.28,1.62],[0,.42,z],'Rail bogie frame'));
   for(const axle of [-.51,.51])for(const side of [-1,1]){const w=new T.Group();w.name='Steel rail wheel';w.position.set(side*1.05,.335,z+axle);const disc=mesh(r.geo('rail-wheel-disc',()=>new T.CylinderGeometry(.30,.30,.13,16)),metal);disc.rotation.z=Math.PI/2;w.add(disc,ring(r,metal,.312,.017,[side*.07,0,0]));batch(w,r,'steel-rail-wheel');g.add(w);wheels.push(w);}
   for(const side of [-1,1])for(const axle of [-.51,.51])add(cube(r,bogie,[.10,.17,.22],[side*1.23,.46,z+axle],'Rail axle box'));
  }
  add(cube(r,white,[1.3,.15,2.5],[0,3.21,-1.0],'Rail roof equipment'),true);
 }else if(!bus){
  add(loft(r,paint,[[-2.175,1.63,.40,.70],[-1.89,1.8,.35,.89],[1.38,1.8,.35,.88],[2.175,1.57,.40,.70]],'Sculpted sedan body'),true);
  add(loft(r,glass,[[-1.30,1.50,.85,.90],[-.72,1.43,.86,1.47],[.45,1.43,.86,1.47],[1.12,1.54,.84,.90]],'Panoramic glazing'),true);
  add(loft(r,paint,[[-.74,1.45,1.455,1.515],[.47,1.45,1.455,1.515]],'Sedan roof'),true);
  for(const side of [-1,1]){
   add(tube(r,paint,[side*.76,.86,-1.28],[side*.70,1.49,-.72],.035,'Rear pillar'),true);add(tube(r,paint,[side*.76,.86,1.10],[side*.70,1.49,.45],.035,'Front pillar'),true);add(cube(r,dark,[.035,.60,.045],[side*.728,1.18,-.18],'Central door pillar'),true);
   add(cube(r,metal,[.009,.028,2.71],[side*.906,.85,-.05],'Window sill',true),true);add(cube(r,dark,[.01,.018,3.13],[side*.909,.485,-.08],'Lower door trim',true),true);for(const z of [-.75,.47])add(cube(r,metal,[.025,.033,.16],[side*.913,.79,z],'Door handle',true),true);
   add(cube(r,paint,[.17,.095,.17],[side*.98,1.06,.69],'Side mirror'),true);add(cube(r,glass,[.125,.065,.009],[side*.99,1.06,.606],'Mirror glass',true),true);
  }
  add(cube(r,dark,[.80,.15,.029],[0,.52,2.192],'Front grille'),true);add(cube(r,dark,[1.40,.06,.035],[0,.425,2.182],'Lower bumper air intake'),true);add(cube(r,white,[.26,.065,.032],[0,.52,2.211],'Unmarked registration panel',true),true);for(const x of [-.60,.60]){add(cube(r,dark,[.43,.145,.032],[x,.66,2.183],'Headlamp surround'),true);add(cube(r,light,[.36,.078,.041],[x,.67,2.205],'LED headlights'),true);add(cube(r,red,[.36,.10,.043],[x,.64,-2.192],'Rear lamps'),true);}
  for(const side of [-1,1])for(const z of [-1.35,1.32]){const w=wheel(r,{radius:.33,width:.19,x:side*.88,y:.34,z});g.add(w);wheels.push(w);}
  add(cube(r,dark,[1.4,.12,.44],[0,.79,.76],'Dashboard'));const steering=ring(r,dark,.15,.017,[-.42,.86,.18],'z','Steering wheel',true);steering.rotation.x=-.5;add(steering);
 }else{
  add(loft(r,paint,[[-length/2,width-.10,.41,1.3],[-length/2+.28,width,.38,1.3],[length/2-.30,width,.38,1.3],[length/2,width-.10,.41,1.3]],'Transit lower body'),true);
  add(cube(r,glass,[width-.04,1.03,length-.18],[0,1.795,0],'Continuous transit glazing'),true);add(cube(r,white,[width,.17,length-.05],[0,2.40,0],'Transit roof'),true);
  add(cube(r,white,[width+.012,.09,length-.02],[0,1.27,0],'Window belt'),true);
  for(const side of [-1,1]){
   for(let z=-length/2+.28;z<length/2;z+=1.05)add(cube(r,white,[.06,1.05,.075],[side*(width/2-.01),1.805,z],'Window pillar'),true);
   if(side===1)for(const [z,stepWidth] of [[(BUS_DOOR_BANDS[0][0]+BUS_DOOR_BANDS[0][1])/2,BUS_DOOR_BANDS[0][1]-BUS_DOOR_BANDS[0][0]],[-length*.12,.95]]){add(cube(r,dark,[.02,1.94,.047],[side*(width/2+.012),1.36,z],'Passenger door centre',true),true);add(cube(r,metal,[.027,.047,stepWidth],[side*(width/2+.016),.38,z],'Passenger step',true),true);}
   add(cube(r,white,[.013,.10,length*.76],[side*(width/2+.018),.86,0],'Transit livery stripe'),true);
   for(const z of [-length*.31,length*.31]){const w=wheel(r,{radius:.43,width:.24,x:side*(width/2-.07),y:.44,z});g.add(w);wheels.push(w);}
  }
  add(cube(r,dark,[width*.72,.25,.031],[0,2.08,length/2+.005],'Illustrative route display'),true);for(const x of [-width*.31,width*.31]){add(cube(r,light,[.28,.13,.03],[x,.72,length/2+.02],'Transit headlights'),true);add(cube(r,red,[.19,.20,.03],[x,.81,-length/2-.02],'Transit tail lamps'),true);}
  add(cube(r,white,[1.1,.17,1.7],[0,2.57,-.5],'Roof air conditioner'),true);
  if(rail){add(cube(r,paint,[width-.14,.23,.2],[0,.27,length/2+.1],'Rail coupler'));for(const z of [-length*.31,length*.31])add(cube(r,dark,[width*.8,.3,1.15],[0,.37,z],'Rail bogie'));}
 }
 const floorY=rail?.74:bus?.37:.20,seatLift=rail?.47:bus?.10:-.24,floor=new T.Group();floor.name='Supported passenger floor';floor.add(cube(r,dark,[width-.22,.08,length-.60],[0,floorY-.04,0],'Passenger floor surface'));g.add(floor);
 if(!bus)for(const x of [-.42,.42]){add(cube(r,dark,[.49,.14,.49],[x,.60+seatLift,-.30+(kind==='car'?.24:0)],'Passenger seat'));add(cube(r,dark,[.49,.53,.12],[x,.87+seatLift,-.56+(kind==='car'?.24:0)],'Seat back'));add(oval(r,dark,[.19,.115,.067],[x,1.16+seatLift,-.55+(kind==='car'?.24:0)],'Head restraint'));}
 batchColors(g,r,'vehicle:'+kind+':'+color,{roughness:.48,metalness:.2});batch(shell,r,'vehicle-shell:'+kind+':'+color);g.add(shell);
 g.userData={wheels,shell,floor,floorY,seatLift,kind,wheelRadius:rail?.30:bus?.43:.33,visualAssumption:true,visualOnly:true,representation:'individual resident transport proxy; not observed fleet',artVersion:ACTOR_MODEL_VERSION,dimensions:{width,length,height:rail?3.29:bus?2.66:1.515}};if(bus){Object.assign(g.userData,createBusInspection(r,{paint,dark,white}));g.add(g.userData.inspectionInterior,g.userData.inspectionShell);}const source=r.vehicleSources.get(kind);if(source)applyAuthoredExterior(g,source);return g;
}

/** Authored exterior shares immutable GLB resources. Floors and seated IK stay ours. */
function applyAuthoredExterior(group,{gltf,spec}){
 const exterior=gltf.scene.clone(true);exterior.scale.multiplyScalar(spec.uniform_scale??1);exterior.name='Verified CC0 authored vehicle exterior';group.add(exterior);group.updateMatrixWorld(true);
 const wheels=spec.wheels.map(w=>{const object=exterior.getObjectByName(w.node);if(!object)throw Error('Missing authored wheel '+w.node);return object;});
 for(const wheel of wheels){group.attach(wheel);wheel.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});}
 for(const wheel of group.userData.wheels)wheel.removeFromParent();group.userData.shell.removeFromParent();
 exterior.traverse(o=>{if(o.isMesh){o.castShadow=true;o.receiveShadow=true;}});
 group.userData.shell=exterior;group.userData.wheels=wheels;group.userData.wheelRadius=spec.wheel_radius_m;group.userData.dimensions=spec.dimensions;group.userData.exteriorSource={id:spec.id,creator:spec.creator,license:spec.license,sha256:spec.sha256};
}

export async function verifyVehicleAsset(bytes,record){
 if(bytes.byteLength!==record.bytes)throw Error('Vehicle asset byte length mismatch');
 const digest=[...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',bytes))].map(n=>n.toString(16).padStart(2,'0')).join('');if(digest!==record.sha256)throw Error('Vehicle asset checksum mismatch');
 const view=new DataView(bytes);if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||view.getUint32(8,true)!==bytes.byteLength||view.getUint32(16,true)!==0x4e4f534a)throw Error('Vehicle asset must be glTF2 binary');
 const json=JSON.parse(new TextDecoder().decode(new Uint8Array(bytes,20,view.getUint32(12,true))));for(const entry of [...json.buffers??[],...json.images??[]])if(entry.uri&&!entry.uri.startsWith('data:'))throw Error('Vehicle asset must embed all external resources');return {sha256:digest,json};
}

/** Preserve the licensed continuous anatomy and clips; improve surface treatment only. */
function tailorMaterials(character,resources){
 const fabric=resources.texture('woven-fabric',()=>{const size=64,data=new Uint8Array(size*size*4);for(let y=0;y<size;y++)for(let x=0;x<size;x++){const i=(y*size+x)*4,v=124+((x%4<2)=== (y%4<2)?18:-18);data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;}const t=new T.DataTexture(data,size,size,T.RGBAFormat);t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(9,9);t.magFilter=T.LinearFilter;t.minFilter=T.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;t.name='Original subtle cloth weave';return t;});
 const tuned=new Set();character.model.traverse(o=>{if(!o.isMesh)return;if(/shirt|trouser|collar/i.test(o.name)&&!o.geometry.attributes.uv)o.geometry=resources.geo('cloth-uv:'+o.geometry.uuid,()=>{const g=o.geometry.clone(),positions=g.attributes.position,uv=[];for(let i=0;i<positions.count;i++)uv.push(positions.getX(i)*2,positions.getY(i)*2);g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));return g;});for(const m of Array.isArray(o.material)?o.material:[o.material]){if(tuned.has(m))continue;tuned.add(m);const name=(m.name+' '+o.name).toLowerCase();if(/shirt|trouser/.test(name)){m.roughness=.94;m.metalness=0;m.bumpMap=fabric;m.bumpScale=.0011;m.color.multiplyScalar(.94);}else if(/skin/.test(name)){m.roughness=.83;m.metalness=0;}else if(/hair|eyebrow/.test(name)){m.roughness=.86;m.metalness=0;}else if(/shoe/.test(name)){m.roughness=.74;m.metalness=0;}else if(/glass|eyewear/.test(name)){m.roughness=.31;m.metalness=.15;}}
  if(o.name==='Collar'||o.name==='Shirt_Hem'){const m=o.material.clone();character.materials.push(m);m.color.lerp(new T.Color(o.name==='Collar'?'#e9e4d8':'#273946'),o.name==='Collar'?.24:.13);o.material=m;}
  if(o.name==='Shoes'&&!Array.isArray(o.material)){const color=o.material.color.clone(),key='tailored-shoes:'+o.geometry.uuid+':'+color.getHexString();o.geometry=resources.geo(key,()=>{const g=o.geometry.clone();g.computeBoundingBox();const min=g.boundingBox.min.y,range=g.boundingBox.max.y-min,position=g.attributes.position,colors=[];for(let i=0;i<position.count;i++){const c=position.getY(i)<min+range*.15?new T.Color('#d7d5cb'):color;colors.push(c.r,c.g,c.b);}g.setAttribute('color',new T.Float32BufferAttribute(colors,3));return g;});o.material.color.set('#ffffff');o.material.vertexColors=true;}
 });
}

export class CityCharacter extends HeroCharacter {
 constructor(model,clips,profile,resources){
  super(model,clips,profile);this.resources=resources;tailorMaterials(this,resources);this.bike.removeFromParent();this.bike.traverse(o=>{if(o.geometry&&!o.geometry.userData.sharedProp)o.geometry.dispose()});this.bike=createBicycle(resources);this.root.add(this.bike);this.root.userData.artVersion=ACTOR_MODEL_VERSION;this.root.userData.uuid=profile.uuid;this.root.userData.visualOnly=true;this.vehicleSeed=hash(profile.uuid??profile.resident_id);this.lod='near';this.selected=false;this.inspectPassenger=false;this._busFitState='UNFITTED';this._busFitReason=null;this._busInspectionStatus={applicable:false,state:'UNFITTED',reason:null};this._busPoseOptions=null;this._busPoseStop=null;this._disposedV5=false;this.setPose('idle',0);
 }
 applyProfile(profile){const constructed=Boolean(this.soles&&this.footRest);restoreRailPose(this);restoreRailFurniture(this);this._railOriginalPose=null;this._railSeconds=null;if(constructed){this._railBlocked=true;this._railStatus='ORIGINAL_V71_FALLBACK';this._railReason='profile_changed_requires_actor_recreation';}super.applyProfile(profile);this._busSeatFit=null;this._busFitWorkspace=null;this._busFitApplied=false;}
 reset(name,seconds){super.reset(name,seconds);this.model.visible=true;this._busFitApplied=false;}
 setPose(kind,seconds,options={}){
  restoreRailPose(this);restoreRailFurniture(this);if(kind==='seated'&&/subway|train|rail/.test(options.vehicleKind??'car')&&!Number.isFinite(seconds)){this._railBlocked=true;this._railStatus='ORIGINAL_V71_FALLBACK';this._railReason='Non-finite rail animation time';seconds=Number.isFinite(this._railSeconds)?this._railSeconds:0;}
  if(kind==='seated'){
   const vehicleKind=options.vehicleKind??'car';
   if(!this.cabin||this.cabinKind!==vehicleKind){if(this.cabin)this.cabin.removeFromParent();this.cabin=createTransportVehicle(vehicleKind,this.vehicleSeed,this.resources);this.cabinKind=vehicleKind;this.root.add(this.cabin);this.applyDetail();}
  }
  super.setPose(kind,seconds,options);
  if(kind==='seated'){
   const {floorY,seatLift,busSeatAnchor}=this.cabin.userData,seatDeltaX=busSeatAnchor?.deltaX??0;this.model.position.y+=seatLift;if(this.cabinKind==='car'){this.model.position.z+=.24;this.root.updateMatrixWorld(true);const spine=this.bone('spine_01'),world=spine.getWorldQuaternion(new T.Quaternion()),axis=V(1,0,0).applyQuaternion(this.root.getWorldQuaternion(new T.Quaternion())),turn=new T.Quaternion().setFromAxisAngle(axis,-.94);spine.quaternion.copy(spine.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(turn.multiply(world)));}this.root.updateMatrixWorld(true);
   for(const side of ['l','r'])this.foot(side,V(-.42+(side==='l'?.11:-.11),floorY+this.soles[side],.34));
   if(this.cabinKind==='car')this.arms(V(-.28,.86,.17),V(-.56,.86,.17));else this.arms(V(-.26,.86+seatLift,-.02),V(-.58,.86+seatLift,-.02));
   // Translate the complete solved pose: both foot/hand contacts and bend poles move together.
   this.model.position.x+=seatDeltaX;
   if(busSeatAnchor){this._busPoseSeconds=seconds;const saved=this._busPoseOptions??(this._busPoseOptions={});for(const key in saved)if(!(key in options))delete saved[key];for(const key in options)saved[key]=options[key];if(options.stopTransition&&typeof options.stopTransition==='object'){const stop=this._busPoseStop??(this._busPoseStop={});for(const key in stop)if(!(key in options.stopTransition))delete stop[key];for(const key in options.stopTransition)stop[key]=options.stopTransition[key];saved.stopTransition=stop;}}
   if(busSeatAnchor&&(this._busSeatFit||(this.selected&&this.inspectPassenger)))ensureBusFit(this);
   for(const w of this.cabin.userData.wheels)w.rotation.x=(Number.isFinite(options.wheelDistance_m)?options.wheelDistance_m:seconds*(options.speed??0))/this.cabin.userData.wheelRadius;
  }
  if(kind==='seated'&&/subway|train|rail/.test(this.cabinKind)){this._railSeconds=seconds;captureRailPose(this);}
  applyPassengerPresentation(this);this.root.updateMatrixWorld(true);return this;
 }
 applyDetail(){const near=this.lod==='near';this.root.traverse(o=>{if(o.userData.actorDetail)o.visible=near;});}
 setLOD(lod='near'){if(this.lod===lod)return;const rail=this.cabin?.userData.railInspection;if(rail)restoreRailFurniture(this);this.lod=lod;this.applyDetail();if(rail){for(const x of rail.original)x.visible=x.object.visible;railPresentation(this);}}
 getRailInspectionStatus(){return {applicable:!this._disposedV5&&this.kind==='seated'&&/subway|train|rail/.test(this.cabinKind),state:this._disposedV5?'DISPOSED':this._railBlocked?'ORIGINAL_V71_FALLBACK':this._railStandingApplied?'ILLUSTRATIVE_RELAXED_STANDING':'ORIGINAL_V71',reason:this._railReason??null,handContact:'none'};}
 getBusInspectionStatus(){const status=this._busInspectionStatus;status.applicable=!this._disposedV5&&this.kind==='seated'&&Boolean(this.cabin?.visible&&this.cabin.userData.busSeatAnchor);status.state=this._busFitState;status.reason=this._busFitReason;return status;}
 revalidateBusInspection(){
  if(this._disposedV5)return{ok:false,state:'DISPOSED',reason:'disposed'};if(!this.getBusInspectionStatus().applicable||!this._busPoseOptions)return{ok:false,state:this._busFitState,reason:'not_bus_pose'};
  this.inspectPassenger=false;applyPassengerPresentation(this);this._busSeatFit=null;this._busFitWorkspace=null;this._busFitApplied=false;this._busFitState='UNFITTED';this._busFitReason=null;
  try{this.setPose('seated',this._busPoseSeconds,this._busPoseOptions);ensureBusFit(this);}catch(error){blockBusFit(this,error);}this.inspectPassenger=false;applyPassengerPresentation(this);return{ok:this._busFitState==='VALID',state:this._busFitState,reason:this._busFitReason};
 }
 setPresentation({selected=false,inspectPassenger=false}={}){const bus=this.kind==='seated'&&Boolean(this.cabin?.visible&&this.cabin.userData.busSeatAnchor);if(selected&&inspectPassenger&&bus)ensureBusFit(this);this.selected=selected;this.inspectPassenger=Boolean(inspectPassenger&&!(bus&&this._busFitState==='BLOCKED'));applyPassengerPresentation(this);}
 dispose(){if(this._disposedV5)return;restoreRailPose(this);restoreRailFurniture(this);this._railOriginalPose=null;this._disposedV5=true;this._busFitState='DISPOSED';this._busFitReason='disposed';this._busPoseOptions=null;this._busPoseStop=null;this._busSeatFit=null;this._busFitWorkspace=null;super.dispose();this.root.removeFromParent();this.root.clear();}
}

export class CharacterAssets extends OriginalCharacterAssets {
 constructor(){super();this.resources=new ActorResources();this.characters=new Set();this._disposedV5=false;this.transportAbort=new AbortController();this.transportStatus={state:'not_loaded'};}
 async load(manifest){await super.load(manifest);await this.loadTransportAssets();return this;}
 async loadTransportAssets({manifestURL=new URL('./vehicle-assets-v5.json',import.meta.url),fetchImpl=globalThis.fetch}={}){
  try{if(this.disposed)throw Error('Character assets disposed');if(this.transportStatus.state==='ready')return true;const response=await fetchImpl(manifestURL,{signal:this.transportAbort.signal});if(!response.ok)throw Error('Vehicle asset manifest unavailable ('+response.status+')');if(this.disposed)throw Error('Character assets disposed');const registry=await response.json();if(registry.schema_version!=='visual_transport_assets_v1'||!Array.isArray(registry.assets)||registry.assets.length>3)throw Error('Invalid vehicle asset manifest');if(new Set(registry.assets.map(s=>s.kind)).size!==registry.assets.length)throw Error('Duplicate vehicle asset kind');
   for(const spec of registry.assets){if(!spec.id||!['car'].includes(spec.kind)||!Number.isInteger(spec.bytes)||spec.bytes<28||spec.bytes>2_000_000||!/^[a-f0-9]{64}$/.test(spec.sha256)||!Array.isArray(spec.wheels)||spec.wheels.length>8)throw Error('Invalid vehicle asset entry');const url=new URL(spec.url,manifestURL);if(url.origin!==new URL(manifestURL).origin)throw Error('Vehicle asset must use same-origin local bytes');const file=await fetchImpl(url,{signal:this.transportAbort.signal});if(!file.ok)throw Error('Vehicle asset unavailable ('+file.status+')');const bytes=await file.arrayBuffer();await verifyVehicleAsset(bytes,spec);const gltf=await this.loader.parseAsync(bytes,new URL('.',url).href);if(this.disposed){disposeGltf(gltf);throw Error('Character assets disposed during vehicle load');}try{this.installTransportSource(gltf,spec);}catch(error){disposeGltf(gltf);throw error;}}
   this.transportStatus={state:'ready',assets:registry.assets.map(a=>({id:a.id,sha256:a.sha256,bytes:a.bytes,license:a.license}))};return true;
  }catch(error){if(this.disposed)throw error;this.transportStatus={state:'procedural_fallback',reason:String(error?.message??error)};return false;}
 }
 installTransportSource(gltf,spec){if(spec.kind!=='car'&&!/subway|train|rail/.test(spec.kind))throw Error('Authored bus requires reviewed inspection geometry and anchors');if(!gltf?.scene||!Number.isFinite(spec.wheel_radius_m)||spec.wheel_radius_m<=0||!Number.isFinite(spec.dimensions?.height))throw Error('Invalid vehicle geometry contract');for(const wheel of spec.wheels)if(!gltf.scene.getObjectByName(wheel.node))throw Error('Missing vehicle wheel pivot '+wheel.node);this.models.set('vehicle:'+spec.id,gltf);this.resources.vehicleSources.set(spec.kind,{gltf,spec});}

 create(profile){if(this.disposed)throw Error('Character assets disposed');if(!profile?.resident_id||!profile?.uuid)throw Error('Actor profile requires original resident ID and UUID');const source=this.models.get(profile.visual?.model_key);if(!source)throw Error('Unknown avatar model: '+profile.visual?.model_key);const c=new CityCharacter(cloneSkeleton(source.scene),source.animations.length?source.animations:this.clips,profile,this.resources);this.characters.add(c);const dispose=c.dispose.bind(c);c.dispose=()=>{dispose();this.characters.delete(c);};return c;}
 dispose(){if(this._disposedV5)return;this._disposedV5=true;this.transportAbort.abort();for(const c of [...this.characters])c.dispose();this.resources.dispose();super.dispose();}
}
