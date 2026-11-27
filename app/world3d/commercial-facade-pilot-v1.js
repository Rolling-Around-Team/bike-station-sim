// One illustrative material treatment, not a surveyed facade reconstruction.
// Source type: exact building=commercial entry in building-type-display-metadata-v1.json.
// Existing shell, openings, facade samples, UV floors, roofs and source arrays remain owned by A.
export const COMMERCIAL_PILOT_VERSION='commercial-facade-pilot-v3';
export const COMMERCIAL_PILOT_ID='way/825127385';
const EXPECTED=[[-34.24134399924242,434.0478119997948],[0.15868800060161448,439.0460799996728],[-5.968432000215671,481.2697559995337],[-65.2031360002502,472.65358800008926],[-61.70318400006636,448.51941199964244],[-36.868511999875864,452.13731199999984],[-34.24134399924242,434.0478119997948]];
const A=[-65.20313262939453,472.6535949707031],B=[-5.9684319496154785,481.2697448730469];
const N=[-.14394301176071167,.9895859956741333],DX=B[0]-A[0],DZ=B[1]-A[1],L=Math.hypot(DX,DZ),TX=DX/L,TZ=DZ/L;
const H=30,RANGE_VERTICES=60,MAX_CHUNKS=514,MAX_RANGES=10514;
const CORNER_ORDER=[0,1,2,1,3,2],BOTTOM=[-2.894168601606448e-14,-2.946927234572308e-14];
function targetVertex(p,n,u,j,k){const corner=CORNER_ORDER[k],e=corner%2,point=e?B:A,y=corner>=2?H:BOTTOM[e];return p.getX(j)===point[0]&&p.getY(j)===y&&p.getZ(j)===point[1]&&n.getX(j)===N[0]&&n.getZ(j)===N[1]&&Math.abs(n.getY(j))<1e-10&&u.getX(j)===e*18&&u.getY(j)===Math.fround(y/3);}
export const COMMERCIAL_PILOT_SCOPE=Object.freeze({sourceId:COMMERCIAL_PILOT_ID,runtimeRingEdge:2,width:L,height:H,groups:7,nearExistingBays:14,baseExistingUvColumns:18,modeledUvRows:10,
  addedMeshes:0,addedTriangles:0,addedBuffers:0,addedTextures:0,addedDrawCalls:0,addedMaterials:0,uniformScalars:1,varyingScalars:2,
  basis:'Illustrative recoloring of existing opaque facade surfaces only. Seven paired-bay material groups are authored, not surveyed. Existing near14/base18 opening rhythms remain; source10 levels times3m is the unchanged30m display assumption.'});
function sameRing(b){return b?.id===COMMERCIAL_PILOT_ID&&b.height===H&&Array.isArray(b.coords)&&b.coords.length===EXPECTED.length&&b.coords.every((p,i)=>Array.isArray(p)&&p.length===2&&p[0]===EXPECTED[i][0]&&p[1]===EXPECTED[i][1]);}
function identity(o){return o?.position?.x===0&&o.position.y===0&&o.position.z===0&&o.quaternion?.x===0&&o.quaternion.y===0&&o.quaternion.z===0&&o.quaternion.w===1&&o.scale?.x===1&&o.scale.y===1&&o.scale.z===1&&o.matrixAutoUpdate===true&&o.matrixWorldAutoUpdate===true;}
function hasMorphAttributes(g){const attrs=g.morphAttributes;if(attrs)for(const key in attrs)if(Object.prototype.hasOwnProperty.call(attrs,key))return true;return false;}
// Expanded CPU eligibility is deliberately wider than the shader predicate.
// Runtime admission inspects only the pinned target ranges. Exhaustive exclusion
// of every other face is verified offline against the immutable official source.
export function commercialPilotVertexEligible(x,y,z,nx,ny,nz,expanded=false){
  const e=expanded?.002:.001,t=(x-A[0])*TX+(z-A[1])*TZ;
  return Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(z)&&Number.isFinite(nx)&&Number.isFinite(ny)&&Number.isFinite(nz)&&Math.abs((x-A[0])*N[0]+(z-A[1])*N[1])<=e&&Math.abs(nx*N[0]+nz*N[1]-1)<(expanded?.00002:.00001)&&Math.abs(ny)<.00001&&t>=-e&&t<=L+e&&y>=-e&&y<=H+e;
}
function inspect(city){
  if(!Array.isArray(city.buildings)||city.buildings.length>MAX_RANGES)return {ok:false,reason:'unsupported building catalog'};
  let building=null,buildingIndex=-1;
  for(let i=0;i<city.buildings.length;i++)if(city.buildings[i]?.id===COMMERCIAL_PILOT_ID){if(building)return {ok:false,reason:'ambiguous target metadata'};building=city.buildings[i];buildingIndex=i;}
  if(!sameRing(building))return {ok:false,reason:'exact target metadata mismatch'};
  if(!city.scene?.isScene||!city.group?.isGroup||city.group.parent!==city.scene||!identity(city.scene)||!identity(city.group))return {ok:false,reason:'unsupported source transform'};
  if(!Array.isArray(city.chunks)||city.chunks.length>MAX_CHUNKS||!Array.isArray(city.coarse)||city.coarse.length!==1)return {ok:false,reason:'unsupported near/coarse topology'};
  // Resolve the existing source-key range before touching vertex arrays.
  // The one coarse buffer is the existing ordered merge of source chunks.
  let found=null,offset=0,rangesVisited=0;
  for(let i=0;i<city.chunks.length;i++){
    const mesh=city.chunks[i],ranges=mesh?.userData?.buildingRanges,count=mesh?.geometry?.attributes?.position?.count;
    if(!Array.isArray(ranges)||!Number.isSafeInteger(count)||count<0)return {ok:false,reason:'unsupported source range index'};
    for(let ri=0;ri<ranges.length;ri++){const r=ranges[ri];if(++rangesVisited>MAX_RANGES)return {ok:false,reason:'range lookup budget exceeded'};if(!r||typeof r!=='object')return {ok:false,reason:'unsupported source range entry'};if(r.id===COMMERCIAL_PILOT_ID){if(found)return {ok:false,reason:'ambiguous source-key range'};found={mesh,index:i,r,ranges,rangeIndex:ri,rangesLength:ranges.length,coarseStart:offset+r.start};}}
    offset+=count;
  }
  if(!found||found.r.count!==RANGE_VERTICES||!Number.isSafeInteger(found.r.start)||found.r.start<0||found.r.start%3||city.coarse[0]?.geometry?.attributes?.position?.count!==offset)return {ok:false,reason:'exact target range or coarse merge mismatch'};
  const stamps=[];let vertices=0;
  for(let lod=0;lod<2;lod++){
    const mesh=lod?city.coarse[0]:found.mesh,start=lod?found.coarseStart:found.r.start;
    const g=mesh?.geometry,p=g?.attributes?.position,n=g?.attributes?.normal,u=g?.attributes?.uv;
    if(mesh.parent!==city.group||!identity(mesh)||!mesh.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||!g?.isBufferGeometry||g.index||g.groups.length||hasMorphAttributes(g)||!p||!n||!u||p.itemSize!==3||n.itemSize!==3||u.itemSize!==2||p.count!==n.count||p.count!==u.count||p.count%3||start+RANGE_VERTICES>p.count||g.drawRange.start!==0||(Number.isFinite(g.drawRange.count)&&g.drawRange.count!==p.count))return {ok:false,reason:'unsupported source geometry'};
    for(const attr of [p,n,u])if(attr.isInterleavedBufferAttribute||attr.normalized||!(attr.array instanceof Float32Array))return {ok:false,reason:'unsupported source attribute'};
    const hits=[];stamps.push({mesh,g,p,n,u,pa:p.array,na:n.array,ua:u.array,pv:p.version,nv:n.version,uv:u.version,count:p.count,hits,start});
    for(let j=start;j<start+RANGE_VERTICES;j++){
      vertices++;
      if(lod){const prior=stamps[0],k=prior.start+j-start;for(let c=0;c<3;c++)if(p.array[j*3+c]!==prior.p.array[k*3+c]||n.array[j*3+c]!==prior.n.array[k*3+c])return {ok:false,reason:'target near/coarse values differ'};for(let c=0;c<2;c++)if(u.array[j*2+c]!==prior.u.array[k*2+c])return {ok:false,reason:'target near/coarse UV differ'};}
      if(commercialPilotVertexEligible(p.getX(j),p.getY(j),p.getZ(j),n.getX(j),n.getY(j),n.getZ(j),true))hits.push(j);
    }
    if(hits.length!==6||hits[0]!==start+42||hits.some((j,k)=>j!==hits[0]+k||!targetVertex(p,n,u,j,k)))return {ok:false,reason:'exact target triangle partition mismatch'};
  }
  return {ok:true,reason:'exact target admitted',stamps,building,buildingIndex,buildings:city.buildings,buildingsLength:city.buildings.length,chunks:city.chunks,chunksLength:city.chunks.length,coarse:city.coarse,found,vertices,rangesVisited};
}
function unchanged(city,plan){
  if(!plan?.ok||plan.chunks!==city.chunks||plan.coarse!==city.coarse||plan.buildings!==city.buildings||city.buildings.length!==plan.buildingsLength||city.chunks.length!==plan.chunksLength||city.buildings[plan.buildingIndex]!==plan.building||!sameRing(plan.building)||!identity(city.scene)||!identity(city.group)||city.group.parent!==city.scene||city.chunks[plan.found.index]!==plan.found.mesh||city.coarse.length!==1||city.coarse[0]!==plan.stamps[1].mesh||plan.found.mesh.userData.buildingRanges!==plan.found.ranges||plan.found.ranges.length!==plan.found.rangesLength||plan.found.ranges[plan.found.rangeIndex]!==plan.found.r||plan.found.r.id!==COMMERCIAL_PILOT_ID||plan.found.r.start!==plan.stamps[0].start||plan.found.r.count!==RANGE_VERTICES)return false;
  // O(120) cached target-range checks, no scene walk or metadata-ID rescan.
  // Index IDs elsewhere must remain immutable until explicit invalidation or
  // World recreation. Slot/length stamps do not detect arbitrary same-size edits.
  for(let lod=0;lod<2;lod++){const s=plan.stamps[lod],mesh=s.mesh,g=mesh.geometry;
    if(mesh.parent!==city.group||!identity(mesh)||!mesh.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||g!==s.g||!g.isBufferGeometry||g.attributes.position!==s.p||g.attributes.normal!==s.n||g.attributes.uv!==s.u||s.p.array!==s.pa||s.n.array!==s.na||s.u.array!==s.ua||s.p.version!==s.pv||s.n.version!==s.nv||s.u.version!==s.uv||s.p.count!==s.count||s.n.count!==s.count||s.u.count!==s.count||s.p.itemSize!==3||s.n.itemSize!==3||s.u.itemSize!==2||s.p.isInterleavedBufferAttribute||s.n.isInterleavedBufferAttribute||s.u.isInterleavedBufferAttribute||s.p.normalized||s.n.normalized||s.u.normalized||g.index||g.groups.length||hasMorphAttributes(g)||g.drawRange.start!==0||(Number.isFinite(g.drawRange.count)&&g.drawRange.count!==s.count))return false;
    let hits=0;
    for(let j=s.start;j<s.start+RANGE_VERTICES;j++){
      if(lod){const prior=plan.stamps[0],k=prior.start+j-s.start;for(let c=0;c<3;c++)if(s.pa[j*3+c]!==prior.pa[k*3+c]||s.na[j*3+c]!==prior.na[k*3+c])return false;for(let c=0;c<2;c++)if(s.ua[j*2+c]!==prior.ua[k*2+c])return false;}
      if(commercialPilotVertexEligible(s.p.getX(j),s.p.getY(j),s.p.getZ(j),s.n.getX(j),s.n.getY(j),s.n.getZ(j),true)){
        if(hits>=6||j!==s.start+42+hits||!targetVertex(s.p,s.n,s.u,j,hits))return false;hits++;
      }
    }
    if(hits!==6)return false;
  }return true;
}
export function createCommercialFacadePilot(city){
  const enabled={value:0};let disposed=false,plan=null,reason='not inspected',scans=0;
  const controller={enabled,scope:COMMERCIAL_PILOT_SCOPE,get report(){return {version:COMMERCIAL_PILOT_VERSION,enabled:enabled.value===1,reason,scans,scannedVertices:plan?.vertices??0,indexRangesVisited:plan?.rangesVisited??0,...COMMERCIAL_PILOT_SCOPE};},update(){
    enabled.value=0;if(disposed){reason='disposed';return false;}
    if(city.disposed||city.cutawayBuilding||city.cutawayBuildingIds?.size||city.portalBuildings?.has(COMMERCIAL_PILOT_ID)||(city.modeledHeightRequirements?.get(COMMERCIAL_PILOT_ID)>H)){reason='cutaway/portal/source guard';return false;}
    // A rejected admission remains a cheap no-op until this World is recreated.
    if(plan&&!plan.ok){reason=plan.reason;return false;}
    if(!unchanged(city,plan)){plan=inspect(city);scans++;}
    reason=plan.reason;enabled.value=plan.ok?1:0;return plan.ok;
  },invalidateSourceIndex(){
    // Call before any authorized in-place catalog/range-index edits. The current
    // public load path creates an immutable index; a new World re-admits it.
    if(disposed)return false;enabled.value=0;plan={ok:false,reason:'source index explicitly invalidated'};reason=plan.reason;return true;
  },dispose(){if(disposed)return false;disposed=true;enabled.value=0;plan=null;city=null;reason='disposed';return true;}};
  controller.update();return controller;
}
export const COMMERCIAL_PILOT_VERTEX_DECLARATION=`varying vec2 vCommercialPilot;`;
export const COMMERCIAL_PILOT_VERTEX=`
  vec2 cpDelta=position.xz-vec2(${A[0]},${A[1]});
  float cpX=dot(cpDelta,vec2(${TX},${TZ}));
  float cpEligible=float(abs(dot(cpDelta,vec2(${N[0]},${N[1]})))<=.001 && abs(dot(normal.xz,vec2(${N[0]},${N[1]}))-1.)<.00001 && abs(normal.y)<.00001 && cpX>=-.001 && cpX<=${L+.001} && position.y>=-.001 && position.y<=30.001);
  vCommercialPilot=vec2(cpX,cpEligible);`;
export const COMMERCIAL_PILOT_FRAGMENT=`
uniform float commercialPilotEnabled;
varying vec2 vCommercialPilot;
vec3 commercialPilotOpaque(vec4 originalSample,vec3 sourceTint,vec2 sourceUv){
  // Derivatives use unwrapped physical coordinates before any conditional return.
  float fp=max(fwidth(vCommercialPilot.x),.001),halfPeriod=${L/14},period=halfPeriod*2.;
  float local=abs(mod(vCommercialPilot.x,period)-halfPeriod);
  float panel=1.-smoothstep(halfPeriod-.55-fp*.65,halfPeriod-.55+fp*.65,local);
  panel=mix(panel,1.-1.1/period,smoothstep(period*.35,period,fp));
  float cpActive=commercialPilotEnabled*step(.9999,vCommercialPilot.y)*step(.24,sourceUv.y);
  if(cpActive<=0.)return originalSample.rgb;
  vec3 reference=sRGBTransferEOTF(vec4(vec3(247.,247.,243.)/255.,1.)).rgb;
  vec3 pier=sRGBTransferEOTF(vec4(vec3(221.,222.,214.)/255.,1.)).rgb;
  vec3 infill=sRGBTransferEOTF(vec4(vec3(104.,127.,128.)/255.,1.)).rgb;
  vec3 authored=originalSample.rgb/reference*mix(pier,infill,panel)/max(sourceTint,vec3(.0001));
  // Alpha is the existing opaque-surface mask, never a new opening definition.
  return mix(originalSample.rgb,authored,cpActive*originalSample.a);
}`;
