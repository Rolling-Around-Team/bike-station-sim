import {asphaltPhotoPixels} from './asphalt-photo-r2-pixels.js';
import * as T from '../vendor/three/three.module.js';
// Artistic, display-only aggregate. No measured albedo/grain claim; no edge band.
const DOMAIN = {"version":"road-aggregate-domain-v1","basis":"final Float32 triangle union; exact outer cap recognition","domains":[{"id":"airport_market_t","ring":[[-1775.3787841796875,41.97499084472656],[-1780.4842529296875,44.2757453918457],[-1728.327392578125,160.0159454345703],[-1848.8504638671875,276.044921875],[-1841.9150390625,283.2490234375],[-1724.125244140625,169.8514862060547],[-1716.692626953125,187.8948211669922],[-1711.5147705078125,185.7618865966797],[-1719.823974609375,165.5907440185547],[-1673.9052734375,110.79096984863281],[-1681.570068359375,104.36833190917969],[-1724.2882080078125,155.34861755371094]],"caps":[[[-1780.4842529296875,44.2757453918457],[-1775.3787841796875,41.97499084472656]],[[-1681.570068359375,104.36833190917969],[-1673.9052734375,110.79096984863281]],[[-1848.8504638671875,276.044921875],[-1841.9150390625,283.2490234375]],[[-1711.5147705078125,185.7618865966797],[-1716.692626953125,187.8948211669922]]],"bbox":[-1848.8504638671875,41.97499084472656,-1673.9052734375,283.2490234375],"extent":[174.9451904296875,241.27403259277344],"approaches":[{"key":"way/117940243|0|2","length_m":131.25868274994446,"source_width_m":5.6},{"key":"way/220315371|0|1","length_m":72.03639436230215,"source_width_m":10},{"key":"way/220315371|0|2","length_m":168.4853612695535,"source_width_m":10},{"key":"way/465439257|0|1","length_m":25.99326577560051,"source_width_m":5.6}]},{"id":"gonghang_banghwa_crossing","ring":[[-1924.4613037109375,349.6647033691406],[-1934.196044921875,347.3765869140625],[-1937.427978515625,361.12640380859375],[-1953.713134765625,357.7538146972656],[-1956.28857421875,370.18994140625],[-1939.576416015625,373.65093994140625],[-1940.3486328125,380.9329833984375],[-1930.404296875,381.98748779296875],[-1929.6787109375,375.1441650390625],[-1693.18115234375,399.1546630859375],[-1691.8983154296875,386.5196228027344],[-1927.501708984375,362.59991455078125]],"caps":[[[-1691.8983154296875,386.5196228027344],[-1693.18115234375,399.1546630859375]],[[-1934.196044921875,347.3765869140625],[-1924.4613037109375,349.6647033691406]],[[-1953.713134765625,357.7538146972656],[-1956.28857421875,370.18994140625]],[[-1940.3486328125,380.9329833984375],[-1930.404296875,381.98748779296875]]],"bbox":[-1956.28857421875,347.3765869140625,-1691.8983154296875,399.1546630859375],"extent":[264.3902587890625,51.778076171875],"approaches":[{"key":"way/220309277|0|4","length_m":242.68493029337313,"source_width_m":12.7},{"key":"way/220315371|0|6","length_m":20.343530011701052,"source_width_m":10},{"key":"way/517948104|0|0","length_m":21.46331707917852,"source_width_m":12.7},{"key":"way/517948105|0|0","length_m":13.209407223348094,"source_width_m":10}]}],"edges":24,"caps":8,"sourceModuleSHA256":"2b26d6e993f40c19caf87e4f4dbe6b32d9161a8b79602304290c09fab0cda912"};
export const ROAD_AGGREGATE_VERSION='two-junction-world-aggregate-v1+asphalt-photo-candidate-r2';
export const ROAD_AGGREGATE_STYLE=Object.freeze({tileMetres:2,texels:128,texelMetres:2/128,contrast:.4,footprintFadeStart:.03,footprintFadeEnd:.08,approachFadeMetres:8,edgeDarkening:0,baseColorChange:false,proposedUnusedColor:'#505453'});
const MOTOR=new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link','secondary','secondary_link','tertiary','tertiary_link','residential','living_street','service','unclassified','track','busway']);
export function asphaltRoleForProfile(p){
 const t=p?.tags??{};
 return Number(Boolean(p?.surfaceVisible&&MOTOR.has(p.kind)&&!p.walk&&!p.cycle&&!p.crossing&&!t.railway&&Number(p.layer)===0&&(!t.bridge||t.bridge==='no')&&(!t.tunnel||t.tunnel==='no')&&(t.level===undefined||Number(t.level)===0)&&(!p.surface||p.surface==='asphalt'||p.surface==='paved')));
}
export function markAsphaltRole(out,start,profile){
 const count=out.positions.length/3-start;
 if(!Number.isInteger(start)||!Number.isInteger(count)||start<0||count<0||start%3||count%3)throw Error('Road aggregate: invalid emission span');
 if(asphaltRoleForProfile(profile)&&count)(out.asphaltRoleRanges??=[]).push([start,count]);
}
export function attachAsphaltRole(geometry,out){
 const role=new Uint8Array(geometry.attributes.position.count);
 for(const[start,count]of out.asphaltRoleRanges??[]){if(start+count>role.length)throw Error('Road aggregate: semantic span overflow');role.fill(1,start,start+count);}
 geometry.setAttribute('asphaltRole',new T.BufferAttribute(role,1,false));
 return role;
}
export function aggregatePixels(){
 const size=128,data=new Uint8Array(size*size*4);let seed=91473;
 const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 // Every aligned 4×4 block has exact mean 128. Ideal floating-point box
 // mips at level 2+ are constant; actual RGBA8 mip rounding can leave tiny
 // residuals. The explicit world-pixel fade is exactly zero at 0.08 m.
 for(let by=0;by<size;by+=4)for(let bx=0;bx<size;bx+=4){const values=[];for(let i=0;i<8;i++){const d=1+(next()>>>24)%64;values.push(128-d,128+d);}for(let i=15;i>0;i--){const j=next()%(i+1);[values[i],values[j]]=[values[j],values[i]];}for(let i=0;i<16;i++){const index=((by+(i>>2))*size+bx+(i%4))*4,v=values[i];data.set([v,v,v,255],index);}}
 return data;
}
function texture(){const t=new T.DataTexture(aggregatePixels(),128,128,T.RGBAFormat);t.colorSpace=T.NoColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;t.generateMipmaps=true;t.minFilter=T.LinearMipmapLinearFilter;t.magFilter=T.LinearFilter;t.anisotropy=1;t.needsUpdate=true;t.name='Artistic 2 m asphalt microaggregate, local junction pilot';return t;}
const f=n=>Number(n).toFixed(10),vec=p=>'vec2('+p.map(f).join(',')+')';
function domainShader(){let s=`float aggregateSegmentDistance(vec2 p,vec2 a,vec2 b){vec2 d=b-a;return length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.0,1.0));}\n`;
 for(const[d,p]of DOMAIN.domains.entries()){
  s+=`float aggregateDomain${d}(vec2 p){\nif(p.x<${f(p.bbox[0])}||p.y<${f(p.bbox[1])}||p.x>${f(p.bbox[2])}||p.y>${f(p.bbox[3])})return 0.0;\nbool inside=false;\n`;
  for(let i=0;i<p.ring.length;i++){const a=p.ring[i],b=p.ring[(i+1)%p.ring.length];if(a[1]===b[1])continue;s+=`if((${f(a[1])}>p.y)!=(${f(b[1])}>p.y)){if(p.x<(${f(b[0]-a[0])})*(p.y-${f(a[1])})/(${f(b[1]-a[1])})+${f(a[0])})inside=!inside;}\n`;}
  s+='if(!inside)return 0.0;\nfloat cap=1e10;\n';for(const[a,b]of p.caps)s+=`cap=min(cap,aggregateSegmentDistance(p,${vec(a)},${vec(b)}));\n`;
  s+='return smoothstep(0.0,8.0,cap);\n}\n';
 }
 return s;
}
const GLSL=domainShader();
function photoTexture(){const t=new T.DataTexture(asphaltPhotoPixels(),1024,1024,T.RedFormat);t.colorSpace=T.NoColorSpace;t.wrapS=t.wrapT=T.RepeatWrapping;t.generateMipmaps=true;t.minFilter=T.LinearMipmapLinearFilter;t.magFilter=T.LinearFilter;t.anisotropy=1;t.needsUpdate=true;t.name='CC0 Poly Haven asphalt_01: authored linear luminance display';return t;}
export function createRoadAggregate(streets,{enabled=true,asphaltMatte=true}={}){
 const map=texture(),photo=photoTexture(),s={asphaltMatte:asphaltMatte===true,enabled:enabled!==false,released:false,geometry:null,role:null,roleArray:null,roleVersion:null,roleSchema:null,positionStamp:null,sourceReport:null,hooks:new Map(),reason:null,shaderFallbacks:0,eligibleVertices:0,uniforms:{roadAsphaltPhotoMap:{value:photo},roadAsphaltMatteActive:{value:0},roadAggregateMap:{value:map},roadAggregateActive:{value:new T.Vector2()}}};
 streets.textures.push(map,photo);return s;
}
export function installRoadAggregateMaterial(mat,s){
 if(!s||s.released||s.reason)return;
 const baseline=mat.onBeforeCompile,baseKey=mat.customProgramCacheKey,key=baseKey.call(mat);
 mat.defaultAttributeValues={...(mat.defaultAttributeValues??{}),asphaltRole:[0]};
 mat.onBeforeCompile=(shader,renderer)=>{
  baseline.call(mat,shader,renderer);
  // No partial mutation on a shader-template mismatch.
  if(!['#include <common>','#include <begin_vertex>'].every(k=>shader.vertexShader.includes(k))||!['#include <common>','#include <color_fragment>'].every(k=>shader.fragmentShader.includes(k))){s.shaderFallbacks++;return;}
  Object.assign(shader.uniforms,s.uniforms);
  shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute float asphaltRole; varying vec3 vRoadAggregate;').replace('#include <begin_vertex>','#include <begin_vertex>\nvRoadAggregate=vec3(position.xz,asphaltRole);');
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 vRoadAggregate; uniform sampler2D roadAggregateMap; uniform vec2 roadAggregateActive; uniform float roadAsphaltMatteActive; uniform sampler2D roadAsphaltPhotoMap;\n'+GLSL).replace('#include <color_fragment>',`#include <color_fragment>
// Unconditional derivative/sample evaluation avoids undefined implicit mip
// derivatives at a non-uniform domain/role branch. One extra surface sample.
vec2 aggregateWorld=vRoadAggregate.xy;
float aggregateFootprint=max(length(dFdx(aggregateWorld)),length(dFdy(aggregateWorld)));
float aggregateGrain=texture2D(roadAggregateMap,aggregateWorld/2.0).r-128.0/255.0;
float aggregateFade=1.0-smoothstep(.03,.08,aggregateFootprint);
float aggregateWeight=0.0;
if(vRoadAggregate.z>.5){
 if(roadAggregateActive.x>.5)aggregateWeight=max(aggregateWeight,aggregateDomain0(aggregateWorld));
 if(roadAggregateActive.y>.5)aggregateWeight=max(aggregateWeight,aggregateDomain1(aggregateWorld));
}
diffuseColor.rgb*=1.0+.4*aggregateGrain*aggregateFade*aggregateWeight;
// Photographed CC0 grain, authored neutral display albedo, not a pavement survey.
// Sample unconditionally: implicit mip derivatives remain valid across roles.
// One source-world mapping for every asphalt triangle, including existing joins.
float matteRole=step(.5,vRoadAggregate.z)*roadAsphaltMatteActive;
float asphaltPhoto=texture2D(roadAsphaltPhotoMap,aggregateWorld/2.1).r;
vec3 asphaltDisplay=asphaltPhoto*(.25*1.65)*vec3(.98,1.0,1.01);
// Replace only eligible asphalt diffuse; source vertex colors and other roles
// remain untouched. Roughness stays at the existing fully matte value of 1.
diffuseColor.rgb=mix(diffuseColor.rgb,asphaltDisplay,matteRole);
`);
 };
 mat.customProgramCacheKey=()=>key+':'+ROAD_AGGREGATE_VERSION;s.hooks.set(mat,{baseline,baseKey,wrapped:mat.onBeforeCompile,wrappedKey:mat.customProgramCacheKey});mat.needsUpdate=true;
}
function restoreAggregateMaterials(s){for(const[mat,h]of s.hooks){let changed=false;if(mat.onBeforeCompile===h.wrapped){mat.onBeforeCompile=h.baseline;changed=true;}if(mat.customProgramCacheKey===h.wrappedKey){mat.customProgramCacheKey=h.baseKey;changed=true;}if(changed)mat.needsUpdate=true;}s.hooks.clear();}
function failAggregate(s,reason){s.reason=reason;s.uniforms.roadAsphaltMatteActive.value=0;s.uniforms.roadAggregateActive.value.set(0,0);restoreAggregateMaterials(s);return false;}
const roleSchema=r=>JSON.stringify([r?.itemSize,r?.normalized,r?.count,r?.gpuType,Boolean(r?.isInterleavedBufferAttribute)]);
const positionStamp=p=>({attribute:p,array:p?.array,version:p?.version,schema:JSON.stringify([p?.itemSize,p?.normalized,p?.count,p?.gpuType,Boolean(p?.isInterleavedBufferAttribute)])});
const positionSame=(stamp,p)=>Boolean(stamp&&p===stamp.attribute&&p?.array===stamp.array&&p?.version===stamp.version&&positionStamp(p).schema===stamp.schema);
export function configureRoadAggregate(s,report,geometry){
 s.sourceReport=report;s.geometry=geometry;s.role=geometry?.attributes.asphaltRole;s.roleArray=s.role?.array;s.roleVersion=s.role?.version;s.roleSchema=roleSchema(s.role);s.positionStamp=positionStamp(geometry?.attributes.position);
 const r=s.role;
 if(!r||!(r.array instanceof Uint8Array)||r.itemSize!==1||r.normalized!==false||r.isInterleavedBufferAttribute||r.gpuType!==T.FloatType||r.count%3||r.count!==geometry.attributes.position.count){return failAggregate(s,'missing or invalid semantic attribute');}
 for(let i=0;i<r.count;i+=3)if(![0,1].includes(r.array[i])||r.array[i]!==r.array[i+1]||r.array[i]!==r.array[i+2]){return failAggregate(s,'nonuniform triangle semantics');}
 s.eligibleVertices=r.array.reduce((a,b)=>a+b,0);return updateRoadAggregate(s);
}
export function updateRoadAggregate(s,renderGeometry=s?.geometry){
 if(!s||s.released)return false;
 const r=s.geometry?.attributes.asphaltRole;
 if(r!==s.role||r?.array!==s.roleArray||r?.version!==s.roleVersion||roleSchema(r)!==s.roleSchema||renderGeometry?.attributes.asphaltRole!==r||!positionSame(s.positionStamp,s.geometry?.attributes.position)||!positionSame(s.positionStamp,renderGeometry?.attributes.position)){return failAggregate(s,'semantic source changed');}
 const active=DOMAIN.domains.map(p=>Boolean(s.enabled&&!s.reason&&s.sourceReport?.patches?.some(r=>r.id===p.id&&r.status==='applied')));
 s.uniforms.roadAggregateActive.value.set(...active.map(Number));s.uniforms.roadAsphaltMatteActive.value=Number(s.enabled&&s.asphaltMatte&&!s.reason);return active.some(Boolean)||s.uniforms.roadAsphaltMatteActive.value>0;
}
export function roadAggregateReport(s){return Object.freeze({version:ROAD_AGGREGATE_VERSION,status:s?.released?'released':s?.reason?'unchanged':(s?.uniforms.roadAggregateActive.value.lengthSq()||s?.uniforms.roadAsphaltMatteActive.value>0)?'active':'unchanged',reason:s?.reason??null,enabled:s?.enabled??false,asphaltMatteActive:Boolean(s?.uniforms.roadAsphaltMatteActive.value),asphaltMatteBasis:'CC0 Poly Haven asphalt_01; authored neutral 1.65x luminance albedo, 2.1 m world repeat; not surveyed Magok pavement',activeDomains:s?.uniforms.roadAggregateActive.value.toArray()??[0,0],roleBytes:s?.roleArray?.byteLength??0,eligibleVertices:s?.eligibleVertices??0,textureCPUBytes:(s?.uniforms.roadAggregateMap.value?.image?.data?.byteLength??0)+(s?.uniforms.roadAsphaltPhotoMap.value?.image?.data?.byteLength??0),photoTextureCPUBytes:s?.uniforms.roadAsphaltPhotoMap.value?.image?.data?.byteLength??0,photoTextureGPUBytesWithMips:s?.released?0:1398101,textureGPUBytesWithMips:s?.released?0:1485481,addedDrawCalls:0,addedMaterials:0,shaderFallbacks:s?.shaderFallbacks??0,edgeDarkening:false,baseColorChanged:Boolean(s?.uniforms.roadAsphaltMatteActive.value),surfaceBasis:'Tagged asphalt/paved or existing unspecified motor-asphalt display fallback; no surveyed surface claim.',runtimeCost:'One additional 1K R8 photographic sample versus v85 per source-surface fragment; 1,048,576 CPU pixel bytes and 1,398,101 estimated GPU mip bytes. Existing pilot sample/domain arithmetic retained; no sine bands or new geometry/draws. Module string/decode temporary memory additional; no frame-time/FPS claim.'});}
export function releaseRoadAggregate(s){if(!s||s.released)return;s.released=true;s.uniforms.roadAsphaltMatteActive.value=0;restoreAggregateMaterials(s);s.uniforms.roadAggregateActive.value.set(0,0);s.uniforms.roadAggregateMap.value=null;s.uniforms.roadAsphaltPhotoMap.value=null;s.geometry=null;s.role=null;s.roleArray=null;s.roleSchema=null;s.positionStamp=null;s.sourceReport=null;}
