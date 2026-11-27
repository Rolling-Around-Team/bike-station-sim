import {resolveBuildingFacadeFloors} from './building-source-floor-cadence-v1.js';
import * as T from '../vendor/three/three.module.js';

// A neighborhood diorama treatment, not surveyed façade, roof or road imagery.
// Existing positions, footprint rings, heights and road widths are immutable.
const walls = ['#ded6c6','#cbb9a4','#b9c5b7','#bdcbd0','#e3d7c3','#cdbda9'];
const roofs = ['#62777a','#7a8277','#747d73','#647980','#8b7f70','#737e78'];
const hash = value => {let h=2166136261;for(const c of String(value))h=Math.imul(h^c.charCodeAt(0),16777619);return h>>>0;};

function texture(name,size,paint) {
  const pixels=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const rgb=paint(x/size,y/size,x,y);
    pixels.set([...rgb.map(v=>Math.round(Math.max(0,Math.min(255,v)))),255],(y*size+x)*4);
  }
  const out=new T.DataTexture(pixels,size,size,T.RGBAFormat);
  out.colorSpace=T.SRGBColorSpace;out.wrapS=out.wrapT=T.RepeatWrapping;
  out.magFilter=T.LinearFilter;out.minFilter=T.LinearMipmapLinearFilter;
  out.generateMipmaps=true;out.needsUpdate=true;out.name=name;return out;
}
const noise=(x,y,seed=1)=>((Math.imul(x+seed,374761393)^Math.imul(y+seed,668265263))>>>0)%17-8;

// A 3.2m bay / one-floor tile. Window aperture, recess, sill and floor band
// remain legible when instanced near details stop, without another draw call.
function facadeTexture(){return texture('Illustrative facade bay: recessed glazing, sill and floor band',128,(u,v,x,y)=>{
  const grain=noise(x,y)*.22;let c=[247+grain,245+grain,239+grain];
  if(v<.032)c=[205,204,194];else if(v<.066)c=[255,254,246];
  if(u>.252&&u<.763&&v>.28&&v<.84)c=[196,199,191];
  if(u>.277&&u<.73&&v>.3&&v<.815)c=[243,242,229];
  if(u>.301&&u<.704&&v>.325&&v<.79){
    const reflection=(v-.325)/.465,shade=8*reflection;
    c=[76+shade,103+shade,111+shade];
    if(u>.319&&u<.342)c=[109,137,142];
    if(Math.abs(u-.503)<.009)c=[204,213,208];
    if(v>.58&&v<.591)c=[150,170,170];
  }
  if(u>.268&&u<.741&&v>.268&&v<.296)c=[255,252,236];
  if(u>.268&&u<.741&&v>.25&&v<.268)c=[173,179,174];
  return c;
});}
function roofTexture(){return texture('Illustrative matte roof: quiet panel joints',128,(u,v,x,y)=>{
  const n=noise(x,y,37)*.28,joint=u<.014||v<.014;
  return joint?[205,213,207]:[246+n,249+n,243+n];
});}
function mineralTexture(name,amplitude,seed){return texture(name,128,(u,v,x,y)=>{const broad=2*Math.sin(u*Math.PI*6+Math.sin(v*Math.PI*4))+1.5*Math.sin(v*Math.PI*8),aggregate=noise(Math.floor(x/2),Math.floor(y/2),seed)*amplitude,n=broad+aggregate;return [244+n,244+n,241+n];});}

function groundUV(geometry,metres=3) {
  const p=geometry.attributes.position,uv=new Float32Array(p.count*2);
  for(let i=0;i<p.count;i++){uv[i*2]=p.getX(i)/metres;uv[i*2+1]=p.getZ(i)/metres;}
  geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
}

// Extruded source shells are non-indexed: each wall edge is two triangles.
// Author UVs only, matching the existing detail layer's bay/floor dimensions.
export function assignFacadeUVs(geometry,ranges,metadata){
  const p=geometry.attributes.position,n=geometry.attributes.normal,uv=new Float32Array(p.count*2);
  for(const range of ranges){
    const height=metadata.get(range.id)?.height??6,floors=resolveBuildingFacadeFloors(height,range.id,metadata.get(range.id)),floorHeight=height/floors;
    for(let i=range.start;i<range.start+range.count;){
      if(Math.abs(n.getY(i))>.5){for(let j=i;j<Math.min(i+3,range.start+range.count);j++){uv[j*2]=p.getX(j)/6;uv[j*2+1]=p.getZ(j)/6;}i+=3;continue;}
      const end=Math.min(i+6,range.start+range.count),tx=n.getZ(i),tz=-n.getX(i);let low=Infinity,high=-Infinity;
      for(let j=i;j<end;j++){const s=p.getX(j)*tx+p.getZ(j)*tz;low=Math.min(low,s);high=Math.max(high,s);}
      // Atlas repetition has no per-window geometry allocation; the legacy
      // 20-instance cap stretched wide facades instead of preserving bay scale.
      const length=high-low,columns=Math.floor(length/3.2);
      for(let j=i;j<end;j++){
        uv[j*2]=columns?(p.getX(j)*tx+p.getZ(j)*tz-low)/Math.max(.001,length)*columns:.05;
        uv[j*2+1]=p.getY(j)/floorHeight;
      }
      i=end;
    }
  }
  geometry.setAttribute('uv',new T.BufferAttribute(uv,2));
}

// Unknown source shells can be raised to the already-computed model floor count.
// Portal subtraction interpolates all UVs; adjust only their vertical scale after
// that patch so each modeled storey retains its bay rhythm without moving a face.
export function refreshModeledFacadeFloors(city){
 // Preflight the complete canonical/display/coarse partition before any write.
 // Source replacement may already have reapplied a cutaway: mesh.geometry is
 // then filtered, while buildingRanges still belong to originalGeometry.
 let plans,overviews;const finite=Number.isFinite,identical=Object.is,abs=Math.abs;
 try{
  if(!Array.isArray(city.chunks)||!city.chunks.length||!Array.isArray(city.coarse)||!(city.buildingMetadata instanceof Map))return false;
  plans=[];overviews=[];const uvBuffers=new Set(),readBuffers=new Set();let total=0;
  const attribute=(g,name,size,count)=>{const a=g?.attributes?.[name];if(!a?.isBufferAttribute||a.isInterleavedBufferAttribute||a.itemSize!==size||a.count!==count||a.normalized!==false||!(a.array instanceof Float32Array)||!(a.array.buffer instanceof ArrayBuffer)||a.array.length!==count*size)return null;const array=a.array,owned=Object.getOwnPropertyDescriptor(a,'array');if(!owned||!('value'in owned)||owned.value!==array)return null;for(let i=0;i<array.length;i++)if(!finite(array[i]))return null;return a;};
  const record=value=>value!==null&&typeof value==='object'&&(Object.getPrototypeOf(value)===Object.prototype||Object.getPrototypeOf(value)===null);
  const geometry=g=>{
   // This refresh supports only the pinned City layout. Extra ordinary or morph
   // attributes could alias UV storage and would otherwise escape preservation.
   const ownAttributes=Object.getOwnPropertyDescriptor(g,'attributes'),ownMorph=Object.getOwnPropertyDescriptor(g,'morphAttributes');
   if(!ownAttributes||!('value'in ownAttributes)||!ownMorph||!('value'in ownMorph))return null;
   const attributes=ownAttributes.value,morph=ownMorph.value;
   if(!record(attributes)||!record(morph)||Reflect.ownKeys(morph).length!==0)return null;
   const keys=Reflect.ownKeys(attributes);if(keys.length!==4)return null;
   for(const key of keys){if(key!=='position'&&key!=='normal'&&key!=='color'&&key!=='uv')return null;const entry=Object.getOwnPropertyDescriptor(attributes,key);if(!entry||!('value'in entry))return null;}
   const count=attributes.position?.count;
   if(!g?.isBufferGeometry||g.index||!Number.isSafeInteger(count)||count<0||count%3)return null;
   const p=attribute(g,'position',3,count),n=attribute(g,'normal',3,count),c=attribute(g,'color',3,count),uv=attribute(g,'uv',2,count);
   if(!p||!n||!c||!uv||!Number.isSafeInteger(uv.version)||uv.version<0||uv.version>=Number.MAX_SAFE_INTEGER)return null;
   const version=Object.getOwnPropertyDescriptor(uv,'version');if(!version||!('value'in version)||version.writable!==true)return null;
   let owner=uv,update;while(owner&&!update){update=Object.getOwnPropertyDescriptor(owner,'needsUpdate');owner=Object.getPrototypeOf(owner);}if(update?.set!==Object.getOwnPropertyDescriptor(T.BufferAttribute.prototype,'needsUpdate').set)return null;
   if(uvBuffers.has(uv.array.buffer))return null;uvBuffers.add(uv.array.buffer);readBuffers.add(p.array.buffer);readBuffers.add(n.array.buffer);readBuffers.add(c.array.buffer);
   return {g,count,p,n,c,uv};
  };
  const matches=(left,leftStart,right,rightStart,count)=>{const lp=left.p.array,ln=left.n.array,lc=left.c.array,rp=right.p.array,rn=right.n.array,rc=right.c.array,a=leftStart*3,b=rightStart*3;for(let i=0;i<count*3;i++)if(!identical(lp[a+i],rp[b+i])||!identical(ln[a+i],rn[b+i])||!identical(lc[a+i],rc[b+i]))return false;return true;};
  for(const mesh of city.chunks){
   const source=geometry(mesh?.userData?.originalGeometry),ranges=mesh?.userData?.buildingRanges;
   if(!source||!Array.isArray(ranges))return false;
   const rows=[];let cursor=0,kept=0,removed=0;
   const filtered=mesh.geometry!==source.g,ids=city.cutawayBuildingIds;
   if((ids!==undefined&&!(ids instanceof Set))||(!city.cutawayBuilding&&(ids?.size??0)!==0)||(city.cutawayBuilding&&!(ids?.size>0))||(!filtered&&mesh.userData.cutGeometry))return false;
   if(filtered&&(!city.cutawayBuilding||!(ids instanceof Set)||mesh.geometry!==mesh.userData.cutGeometry))return false;
   const display=filtered?geometry(mesh.geometry):null;if(filtered&&!display)return false;
   for(const range of ranges){
    if(typeof range?.id!=='string'||!range.id||!Number.isSafeInteger(range.start)||range.start!==cursor||!Number.isSafeInteger(range.count)||range.count<1||range.count%3||cursor+range.count>source.count)return false;
    const sourceHeight=city.buildingMetadata.get(range.id)?.height??6,modeledHeight=city.modeledHeightRequirements?.get(range.id)??0;
    if(typeof sourceHeight!=='number'||!finite(sourceHeight)||typeof modeledHeight!=='number'||!finite(modeledHeight))return false;
    const height=Math.max(sourceHeight,modeledHeight),floors=resolveBuildingFacadeFloors(height,range.id,city.buildingMetadata.get(range.id)),floorHeight=height/floors;if(!(floorHeight>0)||!finite(floorHeight))return false;
    for(let i=cursor;i<cursor+range.count;i++)if(abs(source.n.array[i*3+1])<.5&&!finite(Math.fround(source.p.array[i*3+1]/floorHeight)))return false;
    const selected=ids?.has(range.id)??false;if(selected&&!filtered)return false;if(selected)removed+=range.count;const keep=filtered&&!selected;
    if(keep){if(kept+range.count>display.count||!matches(source,cursor,display,kept,range.count))return false;for(let i=0;i<range.count;i++)if(!identical(source.uv.array[(cursor+i)*2],display.uv.array[(kept+i)*2]))return false;kept+=range.count;}
    rows.push({start:cursor,count:range.count,floorHeight,keep});cursor+=range.count;
   }
   if(cursor!==source.count||(filtered&&(kept!==display.count||removed===0)))return false;
   plans.push({source,display,rows});total+=source.count;if(!Number.isSafeInteger(total))return false;
  }
  for(const mesh of city.coarse){const overview=geometry(mesh?.geometry);if(!overview||overview.count!==total)return false;let offset=0;for(const plan of plans){if(!matches(plan.source,0,overview,offset,plan.source.count))return false;offset+=plan.source.count;}overviews.push(overview);}
  for(const buffer of uvBuffers)if(readBuffers.has(buffer))return false;
 }catch{return false;}
 // Numeric writes use preflighted owners; no new rendering resources are made.
 // Existing attributes/arrays, all non-UV data, and source selection stay owned
 // by their original geometries. In particular, portalSourceGeometry is never
 // used in place of the current initialized canonical originalGeometry.
 for(const plan of plans){const source=plan.source;for(const row of plan.rows)for(let i=row.start;i<row.start+row.count;i++)if(abs(source.n.array[i*3+1])<.5)source.uv.array[i*2+1]=source.p.array[i*3+1]/row.floorHeight;source.uv.needsUpdate=true;
  if(plan.display){let offset=0;for(const row of plan.rows)if(row.keep){for(let i=0;i<row.count*2;i++)plan.display.uv.array[offset+i]=source.uv.array[row.start*2+i];offset+=row.count*2;}plan.display.uv.needsUpdate=true;}
 }
 for(const overview of overviews){let offset=0;for(const plan of plans){for(let i=0;i<plan.source.uv.array.length;i++)overview.uv.array[offset+i]=plan.source.uv.array[i];offset+=plan.source.uv.array.length;}overview.uv.needsUpdate=true;}
 return true;
}

function articulatedFacade(source,facadeMap,roofMap){
  const mat=source.clone();mat.map=facadeMap;mat.roughness=.88;
  mat.name='Neighborhood mineral walls / slate roof / recessed window atlas';
  mat.onBeforeCompile=shader=>{
    shader.uniforms.neighborhoodRoofMap={value:roofMap};
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying float vNeighborhoodRoof;').replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\nvNeighborhoodRoof = step(0.5, abs(normal.y));');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D neighborhoodRoofMap;\nvarying float vNeighborhoodRoof;').replace('#include <map_fragment>',`#ifdef USE_MAP
      vec4 facadeSample = texture2D(map, vMapUv);
      vec4 roofSample = texture2D(neighborhoodRoofMap, vMapUv);
      diffuseColor *= mix(facadeSample, roofSample, vNeighborhoodRoof);
    #endif`);
  };
  mat.customProgramCacheKey=()=> 'neighborhood-facade-atlas-v1';
  return mat;
}

// Called once for either eager or late-built roads, without restyling buildings.
export function styleCityRoadSurfaces(city){
  if(city.legacyRoadSurfacesStyled)return true;
  if(!city.roadChunks.length)return false;
  const asphalt=city.surfaceTextures?.[2];
  if(!asphalt)return false;
  const roadMaterial=city.roadChunks[0]?.material.clone(),walkColor=new T.Color('#d3cbb7'),roadColor=new T.Color('#596765');
  if(roadMaterial){roadMaterial.roughness=.97;roadMaterial.map=asphalt;roadMaterial.polygonOffset=true;roadMaterial.polygonOffsetFactor=-1;roadMaterial.polygonOffsetUnits=-4;}
  for(const mesh of [...city.roadChunks,...city.roadCoarse]){
    const c=mesh.geometry.attributes.color;
    for(let i=0;i<c.count;i++){const walk=c.getX(i)>.5,color=walk?walkColor:roadColor;c.setXYZ(i,color.r,color.g,color.b);}
    c.needsUpdate=true;groundUV(mesh.geometry,5);mesh.material=roadMaterial;
  }
  city.legacyRoadSurfacesStyled=true;
  return true;
}

export function styleCitySurfaces(city) {
  const facadeMap=facadeTexture(),roofMap=roofTexture(),asphalt=mineralTexture('Fine asphalt aggregate; illustrative',1.6,31),groundMap=mineralTexture('Quiet mineral ground; illustrative',.7,71);
  city.surfaceTextures=[facadeMap,roofMap,asphalt,groundMap];
  const facade=city.chunks[0]?articulatedFacade(city.chunks[0].material,facadeMap,roofMap):null;
  for(const mesh of city.chunks){
    const geometry=mesh.geometry,p=geometry.attributes.position,n=geometry.attributes.normal,c=geometry.attributes.color;
    assignFacadeUVs(geometry,mesh.userData.buildingRanges??[],city.buildingMetadata);
    for(const range of mesh.userData.buildingRanges??[]){
      const palette=hash(range.id)%walls.length,wall=new T.Color(walls[palette]),roof=new T.Color(roofs[palette]);
      const height=city.buildingMetadata.get(range.id)?.height??6;
      for(let i=range.start;i<range.start+range.count;i++){
        const roofFace=n.getY(i)>.5,base=roofFace?roof:wall;
        const shade=roofFace?1:.86+.14*Math.min(1,Math.max(0,p.getY(i))/Math.max(6,height));
        c.setXYZ(i,base.r*shade,base.g*shade,base.b*shade);
      }
    }
    c.needsUpdate=true;mesh.material=facade;
  }
  // Same vertex order, same positions. Only UVs/colors cross the LOD boundary.
  for(const mesh of city.coarse){
    for(const key of ['color','uv']){const target=mesh.geometry.attributes[key];let offset=0;
      for(const chunk of city.chunks){target.array.set(chunk.geometry.attributes[key].array,offset);offset+=chunk.geometry.attributes[key].array.length;}target.needsUpdate=true;
    }
    mesh.material=facade;
  }
  styleCityRoadSurfaces(city);
  for(const mesh of city.group.children){
    if(mesh.name==='ground'){
      const previous=mesh.geometry;
      mesh.geometry=new T.PlaneGeometry(26000,26000,16,16);mesh.geometry.rotateX(-Math.PI/2);mesh.position.y=-.02;groundUV(mesh.geometry,6);previous.dispose();
      mesh.material=mesh.material.clone();mesh.material.color.set('#bac0b7');mesh.material.map=groundMap;mesh.material.roughness=1;mesh.material.polygonOffset=true;mesh.material.polygonOffsetFactor=1;mesh.material.polygonOffsetUnits=4;
    }else if(mesh.isMesh&&mesh.material?.color?.getHexString()==='8cae71'){
      mesh.material=mesh.material.clone();mesh.material.color.set('#7f9b6b');
    }else if(mesh.isMesh&&mesh.material?.color?.getHexString()==='74adb9'){
      mesh.material=mesh.material.clone();mesh.material.color.set('#739ca4');mesh.material.roughness=.45;
    }
  }
  for(const [mesh,color,roughness]of [[city.windows,'#41616c',.42],[city.frames,'#ece5d4',.84],[city.cornices,'#ded6c3',.9],[city.doors,'#6b7868',.8],[city.glazing,'#587780',.38]]){
    mesh.material=mesh.material.clone();mesh.material.color.set(color);mesh.material.roughness=roughness;
  }
  city.group.userData.surfaceBasis='Source geography; illustrative facade atlas, roof joints, material colors and lighting';
  city.group.userData.surfaceDesign={version:'neighborhood-diorama-v1',addedBuildingMeshes:0,facadeTexturePixels:128*128,roofTexturePixels:128*128,sourcePositionsUnchanged:true};
}
