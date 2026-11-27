import * as T from '../vendor/three/three.module.js';

// Two source-bound junction patches add at most 27 source vertices: +243 semantic bytes.
export const SIDEWALK_CONCRETE_LIMITS=Object.freeze({semanticBytes:1271970,sceneNodes:32768,materialSlots:32768,innerRadius:140,outerRadius:180});
export const SIDEWALK_CONCRETE_VERSION='same-draw-mapped-concrete-v2-chain-frame';
const states=new WeakMap(),NAMES=['position','normal','color','uv','paint','asphaltRole'];
const TEXTURES=['map','alphaMap','aoMap','bumpMap','displacementMap','emissiveMap','envMap','lightMap','metalnessMap','normalMap','roughnessMap'];
const FLAGS=['visible','precision','normalMapType','combine','reflectivity','refractionRatio','transparent','opacity','side','shadowSide','depthTest','depthWrite','depthFunc','colorWrite','alphaTest','alphaHash','alphaToCoverage','blending','blendSrc','blendDst','blendEquation','blendSrcAlpha','blendDstAlpha','blendEquationAlpha','premultipliedAlpha','polygonOffset','polygonOffsetFactor','polygonOffsetUnits','stencilWrite','stencilWriteMask','stencilFunc','stencilRef','stencilFuncMask','stencilFail','stencilZFail','stencilZPass','vertexColors','fog','toneMapped','dithering','wireframe','wireframeLinewidth','roughness','metalness','bumpScale','displacementScale','displacementBias','emissiveIntensity','envMapIntensity','aoMapIntensity','lightMapIntensity','flatShading','clipIntersection','clipShadows','forceSinglePass'];
const fail=message=>{throw Error('Sidewalk concrete: '+message);};
const scalarState=m=>JSON.stringify([FLAGS.map(k=>m[k]),m.color?.toArray(),m.emissive?.toArray(),m.normalScale?.toArray(),m.blendColor?.toArray(),m.blendAlpha,m.defines]);
const textureState=t=>t?JSON.stringify([t.version,t.colorSpace,t.wrapS,t.wrapT,t.magFilter,t.minFilter,t.generateMipmaps,t.flipY,t.premultiplyAlpha,t.unpackAlignment,t.mapping,t.channel,t.offset?.toArray(),t.repeat?.toArray(),t.center?.toArray(),t.rotation,t.matrix?.elements]):null;
function materialStamp(m){return {material:m,version:m.version,compile:m.onBeforeCompile,key:m.customProgramCacheKey,before:m.onBeforeRender,clipping:m.clippingPlanes,scalar:scalarState(m),textures:TEXTURES.map(k=>[k,m[k],m[k]?.image,m[k]?.source,textureState(m[k])])};}
function materialSame(stamp){const m=stamp.material;return m.version===stamp.version&&m.onBeforeCompile===stamp.compile&&m.customProgramCacheKey===stamp.key&&m.onBeforeRender===stamp.before&&m.clippingPlanes===stamp.clipping&&scalarState(m)===stamp.scalar&&stamp.textures.every(([k,t,image,source,value])=>m[k]===t&&m[k]?.image===image&&m[k]?.source===source&&textureState(m[k])===value);}
function attributeStamp(g){return NAMES.map(name=>{const a=g.attributes[name];if(!a||a.isInterleavedBufferAttribute)fail('unsupported source attribute');return {name,attribute:a,array:a.array,version:a.version,itemSize:a.itemSize,normalized:a.normalized,count:a.count,gpuType:a.gpuType};});}
function arrayBytes(s){const arrays=new Set([s.uv,s.role]);for(const record of s.geometryAttributes?.values()??[])for(const a of record)arrays.add(a.array);let bytes=0;for(const a of arrays)bytes+=a?.byteLength??0;return bytes;}
function clearStack(s){if(s.stack)for(let i=0;i<s.stackOccupied;i++)s.stack[i]=null;s.stackOccupied=0;}
function scanScene(s){
  const begin=performance.now();let top=0,nodes=0,slots=0,sourceVisits=0;
  if(!s.stack)s.stack=new Array(SIDEWALK_CONCRETE_LIMITS.sceneNodes).fill(null);
  const inspect=m=>{if(++slots>SIDEWALK_CONCRETE_LIMITS.materialSlots)fail('material-reference scan cap');if((m===s.sourceMaterial||m===s.material)&&s.currentNode!==s.mesh)fail('source or owned material has another scene user');};
  try{
    s.stack[top++]=s.scene;s.stackOccupied=top;
    while(top){const node=s.stack[--top];s.stack[top]=null;s.stackOccupied=top;if(!node||++nodes>SIDEWALK_CONCRETE_LIMITS.sceneNodes||!Array.isArray(node.children))fail('scene scan cap or malformed graph');
      s.currentNode=node;if(node===s.mesh)sourceVisits++;const material=node.material;if(Array.isArray(material)){if(material.length>SIDEWALK_CONCRETE_LIMITS.materialSlots-slots)fail('material-reference scan cap');for(let i=0;i<material.length;i++)inspect(material[i]);}else if(material!==undefined&&material!==null)inspect(material);
      if(node.children.length>SIDEWALK_CONCRETE_LIMITS.sceneNodes-top)fail('traversal stack capacity');
      for(let i=node.children.length-1;i>=0;i--){s.stack[top++]=node.children[i];s.stackOccupied=top;}
    }
    if(sourceVisits!==1)fail('source mesh is not uniquely reachable');
  }finally{s.currentNode=null;clearStack(s);s.scanCount++;s.lastScan={nodes,materialSlots:slots,ms:performance.now()-begin};s.maxScanMs=Math.max(s.maxScanMs,s.lastScan.ms);}
}
function validate(s,preLOD=false){
  const streets=s.streets,g=s.geometry,m=s.mesh;
  if(!streets||streets.disposed||streets.scene!==s.scene||streets.surfaceBatch?.mesh!==m||streets.surfaceMaterial!==s.sourceMaterial||s.sourceMaterial.id+1!==s.material?.id)fail('source identity or material adjacency changed');
  if(m.geometry!==(s.proxy??g)||m.material!==(s.proxy?s.material:s.sourceMaterial))fail('owned mesh slots changed');
  if(g.index!==s.index||g.index.array!==s.indexArray||g.index.itemSize!==1||g.index.normalized||g.drawRange!==s.drawRange||g.drawRange.start!==0||(!(preLOD&&g.drawRange.count===Infinity)&&(!Number.isFinite(g.drawRange.count)||g.drawRange.count<0||g.drawRange.count>g.index.count||g.drawRange.count%3)))fail('source native index/range schema changed');
  if(g.boundingSphere!==s.sphere||s.sphere.center!==s.sphereCenter||[s.sphere.center.x,s.sphere.center.y,s.sphere.center.z,s.sphere.radius].some((v,i)=>v!==s.sphereValues[i])||g.groups.length||Object.keys(g.morphAttributes).length)fail('source geometry bounds/schema changed');
  if(Object.keys(g.attributes).sort().join(',')!==NAMES.slice().sort().join(',')||s.attributes.some(a=>g.attributes[a.name]!==a.attribute||a.attribute.array!==a.array||a.attribute.version!==a.version||a.attribute.itemSize!==a.itemSize||a.attribute.normalized!==a.normalized||a.attribute.count!==a.count||a.attribute.gpuType!==a.gpuType))fail('source static attribute identity/version changed');
  if(!materialSame(s.sourceStamp)||!materialSame(s.ownedStamp))fail('material state or hook changed');
  if(s.proxy&&(s.proxy.index!==s.index||s.proxy.drawRange!==s.drawRange||s.proxy.boundingSphere!==s.sphere||s.proxy.groups.length||Object.keys(s.proxy.morphAttributes).length||Object.keys(s.proxy.attributes).length!==8||s.attributes.some(a=>s.proxy.attributes[a.name]!==a.attribute)||s.proxy.attributes.concreteUV!==s.uvAttribute||s.proxy.attributes.concreteRole!==s.roleAttribute||s.uvAttribute.array!==s.uv||s.roleAttribute.array!==s.role||s.uvAttribute.version!==0||s.roleAttribute.version!==0||s.uvAttribute.itemSize!==2||s.roleAttribute.itemSize!==1||s.uvAttribute.count!==s.sourceVertices||s.roleAttribute.count!==s.sourceVertices||s.uvAttribute.normalized||s.roleAttribute.normalized||s.uvAttribute.gpuType!==T.FloatType||s.roleAttribute.gpuType!==T.FloatType))fail('proxy semantic identity/version/schema changed');
}
function detach(s){
  const proxy=s.proxy;
  if(s.mesh){if(proxy&&s.mesh.geometry===proxy)s.mesh.geometry=s.geometry;if(s.material&&s.mesh.material===s.material)s.mesh.material=s.sourceMaterial;}
  s.proxy=null;s.uvAttribute=null;s.roleAttribute=null;s.active=false;
  let firstError=null;
  for(const g of s.geometries){try{for(const name of Object.keys(g.attributes))T.BufferGeometry.prototype.deleteAttribute.call(g,name);T.BufferGeometry.prototype.setIndex.call(g,null);g.morphAttributes={};g.groups=[];g.drawRange={start:0,count:0};g.boundingSphere=null;g.boundingBox=null;for(const a of s.geometryAttributes.get(g)??[]){a.attribute.array=a.array;T.BufferGeometry.prototype.setAttribute.call(g,a.name,a.attribute);}g.dispose();for(const name of Object.keys(g.attributes))T.BufferGeometry.prototype.deleteAttribute.call(g,name);s.geometryAttributes.delete(g);s.geometries.delete(g);}catch(error){firstError??=error;}}
  if(firstError)throw firstError;
}
function retire(s,reason){
  s.requested=false;s.active=false;s.retired=true;s.reason??=String(reason?.message??reason);let error=null;
  try{detach(s);}catch(e){error=e;}
  s.material=null;s.ownedStamp=null;
  for(const m of s.materials){try{m.dispose();m.onBeforeCompile=T.Material.prototype.onBeforeCompile;m.customProgramCacheKey=T.Material.prototype.customProgramCacheKey;for(const name of TEXTURES)m[name]=null;s.materials.delete(m);}catch(e){error??=e;}}
  if(error)s.cleanupError=String(error.message??error);else s.cleanupError=null;clearStack(s);s.uv=null;s.role=null;s.uniforms=null;
}
function finishTransition(s){s.busy=false;const owner=s.sourceDisposeRequested;s.sourceDisposeRequested=null;if(owner){owner.dispose();return;}if(s.releaseRequested&&s.streets&&!s.released){s.releaseRequested=false;releaseSidewalkConcretePresentation(s.streets);}}
function ownedShader(s){
  const baseline=s.sourceMaterial.onBeforeCompile,baseKey=s.sourceMaterial.customProgramCacheKey();
  s.material.defaultAttributeValues={...(s.sourceMaterial.defaultAttributeValues??{}),asphaltRole:[0]};
  const uniforms={sidewalkConcreteFocus:{value:new T.Vector2()},sidewalkConcreteStrength:{value:1},sidewalkConcreteRadii:{value:new T.Vector2(140,180)},sidewalkConcreteColor:{value:new T.Color('#c9c6ba')}};
  s.uniforms=uniforms;
  s.material.onBeforeCompile=(shader,renderer)=>{
    baseline.call(s.sourceMaterial,shader,renderer);
    for(const marker of ['#include <common>','#include <begin_vertex>'])if(!shader.vertexShader.includes(marker))fail('vertex shader marker missing');
    for(const marker of ['#include <common>','#include <color_fragment>','#include <roughnessmap_fragment>'])if(!shader.fragmentShader.includes(marker))fail('fragment shader marker missing');
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 concreteUV; attribute float concreteRole; varying vec2 vConcreteUV; varying float vConcreteRole;').replace('#include <begin_vertex>','#include <begin_vertex>\nvConcreteUV=concreteUV; vConcreteRole=concreteRole;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
varying vec2 vConcreteUV; varying float vConcreteRole;
uniform vec2 sidewalkConcreteFocus; uniform float sidewalkConcreteStrength;
uniform vec2 sidewalkConcreteRadii; uniform vec3 sidewalkConcreteColor;`).replace('#include <color_fragment>','vec3 sidewalkPreColor=diffuseColor.rgb;\n#include <color_fragment>').replace('#include <roughnessmap_fragment>',`
if(sidewalkConcreteStrength>0.0){
 vec2 concreteQ=vec2(vConcreteUV.x/.9,(vConcreteUV.y+.75)/.75);
 vec2 concreteFw=max(fwidth(concreteQ),vec2(.0001));
 vec2 concreteEdge=min(fract(concreteQ),1.-fract(concreteQ));
 vec2 concreteLine=1.-smoothstep(vec2(.008)-concreteFw*.45,vec2(.008)+concreteFw*.55,concreteEdge);
 float concreteFade=1.-smoothstep(.13,.65,max(concreteFw.x,concreteFw.y));
 float concreteJoint=max(concreteLine.x,concreteLine.y)*concreteFade;
 vec2 concreteCell=floor(concreteQ);float concreteTone=(mod(concreteCell.x+concreteCell.y*3.,4.)-1.5)*.025*concreteFade;
 float concreteWeight=step(.5,vConcreteRole)*sidewalkConcreteStrength*(1.-smoothstep(sidewalkConcreteRadii.x,sidewalkConcreteRadii.y,length(vSourceWalkWorld-sidewalkConcreteFocus)));
 if(concreteWeight>0.0)diffuseColor.rgb=mix(diffuseColor.rgb,sidewalkPreColor*sidewalkConcreteColor*(1.+concreteTone-.19*concreteJoint),concreteWeight);
}
#include <roughnessmap_fragment>`);
  };
  s.material.customProgramCacheKey=()=>baseKey+':'+SIDEWALK_CONCRETE_VERSION;s.material.needsUpdate=true;
}
export function reserveSidewalkConcreteMaterial(streets){
  if(states.has(streets))return !states.get(streets).retired;
  const s={streets,scene:streets.scene,sourceMaterial:streets.surfaceMaterial,material:null,materials:new Set(),geometries:new Set(),geometryAttributes:new Map(),busy:true,ready:false,retired:false,released:false,requested:false,active:false,reason:null,cleanupError:null,uv:null,role:null,proxy:null,stack:null,stackOccupied:0,lastScan:null,maxScanMs:0,scanCount:0,proxyGeneration:0,nativeGeneration:0,hasFocus:false,focus:[0,0],strength:1,nativeTransition:false};states.set(streets,s);
  try{s.material=new T.MeshStandardMaterial();s.materials.add(s.material);if(s.material.id!==s.sourceMaterial.id+1)fail('constructor material IDs are not adjacent');s.material.copy(s.sourceMaterial);ownedShader(s);s.sourceStamp=materialStamp(s.sourceMaterial);s.ownedStamp=materialStamp(s.material);}catch(error){retire(s,error);}finally{finishTransition(s);}return !s.retired;
}
export function prepareSidewalkConcreteSemantics(streets){
  const s=states.get(streets);if(!s||s.retired||s.ready||s.busy)return false;s.busy=true;
  try{
    const table=streets.streetEmissionMetadata,g=streets.surfaceBatch?.mesh.geometry,p=g?.attributes.position;if(table?.status!=='ready'||!p||p.count*9>SIDEWALK_CONCRETE_LIMITS.semanticBytes)fail('semantic source or fixed byte cap unavailable');
    s.mesh=streets.surfaceBatch.mesh;s.geometry=g;s.index=g.index;s.indexArray=g.index.array;s.drawRange=g.drawRange;s.sphere=g.boundingSphere;s.sphereCenter=s.sphere.center;s.sphereValues=[s.sphere.center.x,s.sphere.center.y,s.sphere.center.z,s.sphere.radius];s.attributes=attributeStamp(g);
    s.uv=new Float32Array(p.count*2);s.role=new Uint8Array(p.count);s.sourceVertices=p.count;let primitives=0,vertices=0;const features=new Set();
    for(let i=0;i<table.count;i++){const row=table.get(i);if(row.kind!=='sidewalk')continue;const road=streets.roads[row.roadIndex],profile=road?.profile;
      if(!road||road.id!==row.sourceId||road.chainIndex!==row.chainIndex||profile.kind!=='footway'||profile.tags.footway!=='sidewalk'||profile.surface||profile.crossing||!profile.surfaceVisible||Number(profile.layer)!==0||(profile.tags.bridge&&profile.tags.bridge!=='no')||(profile.tags.tunnel&&profile.tags.tunnel!=='no')||(profile.tags.level!==undefined&&Number(profile.tags.level)!==0)||row.batch!=='surface'||row.start%3||row.count%3||row.start<0||row.start+row.count>p.count||row.base!==.01||row.top!==.01)fail('semantic emission provenance invalid');
      primitives++;features.add(road.id);
      // One rigid source-chain frame: no nearest-segment branches or bend seams.
      // First source-order segment wins an exact longest-length tie.
      let segment=null;for(const candidate of road.segments)if(!segment||candidate.length>segment.length)segment=candidate;
      const origin=road.points?.[0];if(!segment||!Number.isFinite(segment.length)||!(segment.length>0)||!Number.isFinite(segment.dx)||!Number.isFinite(segment.dz)||Math.abs(Math.hypot(segment.dx,segment.dz)-1)>1e-9||!Array.isArray(origin)||origin.length!==2||!origin.every(Number.isFinite))fail('source panel frame invalid');
      for(let v=row.start;v<row.start+row.count;v++){
        if(s.role[v])fail('duplicate semantic source vertex');const x=p.getX(v)-origin[0],z=p.getZ(v)-origin[1];s.uv[v*2]=x*segment.dx+z*segment.dz;s.uv[v*2+1]=-x*segment.dz+z*segment.dx;if(!Number.isFinite(s.uv[v*2])||!Number.isFinite(s.uv[v*2+1]))fail('nonfinite semantic coordinates');s.role[v]=1;vertices++;
      }
    }
    s.primitives=primitives;s.eligibleVertices=vertices;s.eligibleFeatures=features.size;s.ready=true;return true;
  }catch(error){s.uv=null;s.role=null;retire(s,error);return false;}finally{finishTransition(s);}
}
function attach(s){
  if(!s.ready||s.retired||s.released||!s.hasFocus||!s.streets.sidewalkPresentationEnabled)return false;
  validate(s);scanScene(s);
  if(!s.proxy){const g=new T.BufferGeometry();s.geometries.add(g);const owned=[];s.geometryAttributes.set(g,owned);s.proxy=g;s.proxyGeneration++;try{for(const a of s.attributes)g.setAttribute(a.name,a.attribute);g.setIndex(s.index);g.drawRange=s.drawRange;g.boundingSphere=s.sphere;g.boundingBox=s.geometry.boundingBox;s.uvAttribute=new T.BufferAttribute(s.uv,2,false);owned.push({name:'concreteUV',attribute:s.uvAttribute,array:s.uv});s.roleAttribute=new T.BufferAttribute(s.role,1,false);owned.push({name:'concreteRole',attribute:s.roleAttribute,array:s.role});g.setAttribute('concreteUV',s.uvAttribute);g.setAttribute('concreteRole',s.roleAttribute);s.mesh.geometry=g;s.mesh.material=s.material;}catch(error){detach(s);throw error;}}
  s.uniforms.sidewalkConcreteFocus.value.set(...s.focus);s.uniforms.sidewalkConcreteStrength.value=s.strength;s.active=true;return true;
}
export function setSidewalkConcretePresentation(streets,enabled,strength=1){
  const s=states.get(streets);if(!s||s.released||s.retired||s.busy||s.nativeTransition)return false;if(typeof enabled!=='boolean'||!Number.isFinite(strength)||strength<0||strength>1)return false;
  s.busy=true;s.requested=Boolean(enabled);s.strength=strength;let result=false;try{if(!s.requested){detach(s);result=true;}else result=attach(s);}catch(error){retire(s,error);}finally{finishTransition(s);}return result&&!s.retired&&!s.released;
}
export function updateSidewalkConcretePresentation(streets,target){
  const s=states.get(streets);if(!s||s.released||s.retired||s.busy||s.nativeTransition)return false;if(Number.isFinite(target?.x)&&Number.isFinite(target?.z)){s.focus[0]=target.x;s.focus[1]=target.z;s.hasFocus=true;}
  s.busy=true;let result=false;try{if(s.ready&&s.hasFocus)validate(s);if(s.requested){if(!streets.sidewalkPresentationEnabled)detach(s);else result=attach(s);}}catch(error){retire(s,error);}finally{finishTransition(s);}return result&&!s.retired&&!s.released;
}
export function beforeNativeSidewalkPresentation(streets){
  const s=states.get(streets);if(!s)return true;if(s.busy||s.nativeTransition)return false;if(s.retired||s.released)return true;s.busy=true;try{if(s.ready)validate(s,true);detach(s);s.nativeTransition=true;}catch(error){retire(s,error);}finally{finishTransition(s);}return !s.released;
}
export function abortNativeSidewalkPresentation(streets,error){const s=states.get(streets);if(!s||s.busy||s.retired||s.released)return;s.busy=true;try{s.nativeTransition=false;retire(s,error);}finally{finishTransition(s);}}
export function preflightSidewalkConcretePresentation(streets){const s=states.get(streets);if(!s||s.released||s.retired)return true;if(s.busy||s.nativeTransition)return false;s.busy=true;try{if(s.ready)validate(s,true);}catch(error){retire(s,error);}finally{finishTransition(s);}return !s.released;}
export function beforeSidewalkConcreteSourceDispose(streets){const s=states.get(streets);if(s?.busy){s.sourceDisposeRequested=streets;return false;}if(!s?.released)releaseSidewalkConcretePresentation(streets);return !streets.disposed;}
export function afterNativeSidewalkPresentation(streets){
  const s=states.get(streets);if(!s||s.retired||s.released||s.busy)return;s.busy=true;try{if(!s.nativeTransition){retire(s,'native transition boundary missing');return;}s.nativeTransition=false;s.nativeGeneration++;
    s.sourceStamp=materialStamp(s.sourceMaterial);for(const a of s.attributes??[])if(a.name==='color')a.version=a.attribute.version;if(s.requested)attach(s);
  }catch(error){retire(s,error);}finally{finishTransition(s);}
}
export function releaseSidewalkConcretePresentation(streets){
  const s=states.get(streets);if(!s)return;if(s.busy){if(!s.released)s.releaseRequested=true;return;}if(s.released&&!s.geometries.size&&!s.materials.size)return;s.busy=true;s.released=true;try{retire(s,'source disposal');s.ready=false;s.uniforms=null;s.stack=null;s.streets=null;s.scene=null;s.mesh=null;s.geometry=null;s.index=null;s.indexArray=null;s.drawRange=null;s.sphere=null;s.sphereCenter=null;s.sphereValues=null;s.attributes=null;s.sourceStamp=null;s.sourceMaterial=null;s.focus=null;}finally{finishTransition(s);}
}
export function sidewalkConcreteReport(streets){
  const s=states.get(streets);if(!s)return Object.freeze({status:'absent',retainedTypedBytes:0});return Object.freeze({version:SIDEWALK_CONCRETE_VERSION,status:s.released?(s.geometries.size||s.materials.size?'release-failed':'released'):s.retired?'retired':s.active?'active':s.requested?'suspended':s.ready?'ready':'unprepared',requested:s.requested,active:s.active,transitioning:s.busy,strength:s.strength,focus:s.focus?Object.freeze([...s.focus]):null,nativeEnabled:s.streets?.sidewalkPresentationEnabled??null,nativeGeneration:s.nativeGeneration,proxyGeneration:s.proxyGeneration,sourceSlotsRestored:s.mesh?Boolean(s.mesh.geometry===s.geometry&&s.mesh.material===s.sourceMaterial):null,sourceMaterialId:s.sourceMaterial?.id??null,ownedMaterialId:s.material?.id??null,materialAdjacent:Boolean(s.material&&s.sourceMaterial&&s.material.id===s.sourceMaterial.id+1),reason:s.reason,cleanupError:s.cleanupError,sourceVertices:s.sourceVertices??0,eligibleFeatures:s.eligibleFeatures??0,eligiblePrimitives:s.primitives??0,eligibleVertices:s.eligibleVertices??0,retainedTypedBytes:arrayBytes(s),logicalSemanticGPUBytes:s.geometries.size?arrayBytes(s):0,ownedGeometries:s.geometries.size,pooledMaterials:s.materials.size,ownedTextures:0,addedDrawCalls:0,addedTriangles:0,stackCapacity:s.stack?.length??0,stackOccupied:s.stackOccupied,scanCount:s.scanCount,lastScan:s.lastScan?Object.freeze({...s.lastScan}):null,maxScanMs:s.maxScanMs,programRetention:'Owned material program variants remain pooled until retirement/source disposal; actual renderer program count is separate.',automaticDetectionLimit:'No full byte scan; raw unversioned source/semantic edits, between-scan ABA and after-check render-callback mutations are unsupported.'});
}
export function inspectSidewalkConcretePresentation(streets){const s=states.get(streets);if(!s)return null;return Object.freeze({sourceMesh:s.mesh??null,sourceGeometry:s.geometry??null,sourceMaterial:s.sourceMaterial??null,ownedMaterial:s.material??null,proxyGeometry:s.proxy??null,semanticUV:s.uv??null,semanticRole:s.role??null,uvAttribute:s.uvAttribute??null,roleAttribute:s.roleAttribute??null,sourceIndex:s.index??null,sharedDrawRange:s.drawRange??null,uniforms:s.uniforms??null,traversalStack:s.stack??null,retainedGeometries:Object.freeze([...s.geometries]),retainedMaterials:Object.freeze([...s.materials])});}
