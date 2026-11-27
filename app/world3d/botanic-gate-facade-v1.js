// Photo-informed illustrative material, not a surveyed facade reconstruction.
// Reference: https://realmir.co.kr/item/view/65957 (actual photo visually inspected).
// Road-facing edge derived from shipped road way/952092564; photo orientation unverified.
// Existing shell, openings, facade samples, UV floors, roofs and source arrays remain owned by A.
export const BOTANIC_GATE_VERSION='botanic-gate-facade-v1';
export const BOTANIC_GATE_ID='way/1457074058';
const EXPECTED=[[552.5516160000916,-432.61178400041473],[617.0671039998228,-499.55963200049837],[637.3703519996775,-479.9673120001327],[572.8372319997402,-413.0305960001792],[552.5516160000916,-432.61178400041473]];
const A=[617.0670776367188, -499.55963134765625],B=[552.5516357421875, -432.6117858886719];
const N=[-0.7200667858123779, -0.6939047574996948],DX=B[0]-A[0],DZ=B[1]-A[1],L=Math.hypot(DX,DZ),TX=DX/L,TZ=DZ/L;
const H=48,RANGE_VERTICES=36,MAX_CHUNKS=514,MAX_RANGES=10514;
const CORNER_ORDER=[0,1,2,1,3,2],BOTTOM=[3.058920575605556e-14, 2.6489832259690184e-14];
// Exact source target attribute pin (not a claim of architectural measurements).
const PINNED={"position":{"size":3,"values":[552.5516357421875,2.6489832259690184e-14,-432.6117858886719,617.0670776367188,3.058920575605556e-14,-499.55963134765625,637.370361328125,2.938952249967319e-14,-479.9673156738281,637.370361328125,2.938952249967319e-14,-479.9673156738281,572.8372192382812,2.529083001779741e-14,-413.0306091308594,552.5516357421875,2.6489832259690184e-14,-432.6117858886719,637.370361328125,48,-479.9673156738281,617.0670776367188,48,-499.55963134765625,552.5516357421875,48,-432.6117858886719,552.5516357421875,48,-432.6117858886719,572.8372192382812,48,-413.0306091308594,637.370361328125,48,-479.9673156738281,552.5516357421875,2.6489832259690184e-14,-432.6117858886719,572.8372192382812,2.529083001779741e-14,-413.0306091308594,552.5516357421875,48,-432.6117858886719,572.8372192382812,2.529083001779741e-14,-413.0306091308594,572.8372192382812,48,-413.0306091308594,552.5516357421875,48,-432.6117858886719,572.8372192382812,2.529083001779741e-14,-413.0306091308594,637.370361328125,2.938952249967319e-14,-479.9673156738281,572.8372192382812,48,-413.0306091308594,637.370361328125,2.938952249967319e-14,-479.9673156738281,637.370361328125,48,-479.9673156738281,572.8372192382812,48,-413.0306091308594,637.370361328125,2.938952249967319e-14,-479.9673156738281,617.0670776367188,3.058920575605556e-14,-499.55963134765625,637.370361328125,48,-479.9673156738281,617.0670776367188,3.058920575605556e-14,-499.55963134765625,617.0670776367188,48,-499.55963134765625,637.370361328125,48,-479.9673156738281,617.0670776367188,3.058920575605556e-14,-499.55963134765625,552.5516357421875,2.6489832259690184e-14,-432.6117858886719,617.0670776367188,48,-499.55963134765625,552.5516357421875,2.6489832259690184e-14,-432.6117858886719,552.5516357421875,48,-432.6117858886719,617.0670776367188,48,-499.55963134765625]},"uv":{"size":2,"values":[92.0919418334961,-72.10196685791016,102.84451293945312,-83.25994110107422,106.2283935546875,-79.99455261230469,106.2283935546875,-79.99455261230469,95.47286987304688,-68.83843231201172,92.0919418334961,-72.10196685791016,106.2283935546875,-79.99455261230469,102.84451293945312,-83.25994110107422,92.0919418334961,-72.10196685791016,92.0919418334961,-72.10196685791016,95.47286987304688,-68.83843231201172,106.2283935546875,-79.99455261230469,0,5.5187152658603585e-15,8,5.2689227086162235e-15,0,10,8,5.2689227086162235e-15,8,10,0,10,0,5.2689227086162235e-15,29,6.122817046259757e-15,0,10,29,6.122817046259757e-15,29,10,0,10,0,6.122817046259757e-15,8,6.372751058006084e-15,0,10,8,6.372751058006084e-15,8,10,0,10,0,6.372751058006084e-15,29,5.5187152658603585e-15,0,10,29,5.5187152658603585e-15,29,10,0,10]},"normal":{"size":3,"values":[0,-1,-6.123234262925839e-17,0,-1,-6.123234262925839e-17,0,-1,-6.123234262925839e-17,0,-1,-6.123234262925839e-17,0,-1,-6.123234262925839e-17,0,-1,-6.123234262925839e-17,0,1,6.123234262925839e-17,0,1,6.123234262925839e-17,0,1,6.123234262925839e-17,0,1,6.123234262925839e-17,0,1,6.123234262925839e-17,0,1,6.123234262925839e-17,-0.6945044994354248,-4.4055957061929474e-17,0.7194883823394775,-0.6945044994354248,-4.4055957061929474e-17,0.7194883823394775,-0.6945044994354248,-4.4055957061929474e-17,0.7194883823394775,-0.6945044994354248,-4.4055957061929474e-17,0.7194883823394775,-0.6945044994354248,-4.4055957061929474e-17,0.7194883823394775,-0.6945044994354248,-4.4055957061929474e-17,0.7194883823394775,0.7199139595031738,-4.249912043104342e-17,0.6940633058547974,0.7199139595031738,-4.249912043104342e-17,0.6940633058547974,0.7199139595031738,-4.249912043104342e-17,0.6940633058547974,0.7199139595031738,-4.249912043104342e-17,0.6940633058547974,0.7199139595031738,-4.249912043104342e-17,0.6940633058547974,0.7199139595031738,-4.249912043104342e-17,0.6940633058547974,0.6943953633308411,4.406240576198494e-17,-0.7195936441421509,0.6943953633308411,4.406240576198494e-17,-0.7195936441421509,0.6943953633308411,4.406240576198494e-17,-0.7195936441421509,0.6943953633308411,4.406240576198494e-17,-0.7195936441421509,0.6943953633308411,4.406240576198494e-17,-0.7195936441421509,0.6943953633308411,4.406240576198494e-17,-0.7195936441421509,-0.7200667858123779,4.24894126393745e-17,-0.6939047574996948,-0.7200667858123779,4.24894126393745e-17,-0.6939047574996948,-0.7200667858123779,4.24894126393745e-17,-0.6939047574996948,-0.7200667858123779,4.24894126393745e-17,-0.6939047574996948,-0.7200667858123779,4.24894126393745e-17,-0.6939047574996948,-0.7200667858123779,4.24894126393745e-17,-0.6939047574996948]},"color":{"size":3,"values":[0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.2581828534603119,0.21223075687885284,0.16202937066555023,0.2581828534603119,0.21223075687885284,0.16202937066555023,0.2581828534603119,0.21223075687885284,0.16202937066555023,0.2581828534603119,0.21223075687885284,0.16202937066555023,0.2581828534603119,0.21223075687885284,0.16202937066555023,0.2581828534603119,0.21223075687885284,0.16202937066555023,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.6606099605560303,0.5844064950942993,0.4693230390548706,0.7681511640548706,0.6795424818992615,0.5457244515419006,0.7681511640548706,0.6795424818992615,0.5457244515419006]}};
export const BOTANIC_GATE_SOURCE=Object.freeze({featureSha256:'ed4b1090cc0d0c8b577e5ffcbbe3e4e3518123d7c8db206f01960bf64e2e218b',assetSha256:'6f8591a97be7f7a059fb7670b1b24e24808e17f7d7b54a155ff52d23f92201fe',height:48,levels:10,heightVerified:false});
function exactRange(g,start){for(const [name,pin] of Object.entries(PINNED)){const attr=g.attributes[name];if(!attr||attr.itemSize!==pin.size||attr.normalized||attr.isInterleavedBufferAttribute||!(attr.array instanceof Float32Array))return false;for(let k=0;k<pin.values.length;k++)if(attr.array[start*pin.size+k]!==pin.values[k])return false;}return true;}
function targetVertex(p,n,u,j,k){const corner=CORNER_ORDER[k],e=corner%2,point=e?B:A,y=corner>=2?H:BOTTOM[e];return p.getX(j)===point[0]&&p.getY(j)===y&&p.getZ(j)===point[1]&&n.getX(j)===N[0]&&n.getZ(j)===N[1]&&Math.abs(n.getY(j))<1e-10&&u.getX(j)===e*29&&u.getY(j)===Math.fround(y/48*10);}
export const BOTANIC_GATE_SCOPE=Object.freeze({sourceId:BOTANIC_GATE_ID,runtimeRingEdge:0,width:L,height:H,authoredColumns:29,sourceLevels:10,baseExistingUvColumns:29,baseExistingUvRows:10,
  addedMeshes:0,addedTriangles:0,addedBuffers:0,addedTextures:0,addedDrawCalls:0,addedMaterials:0,uniformScalars:1,varyingScalars:3,
  basis:'Photo-informed illustrative blue-grey curtainwall on source-derived street-facing edge0 only. Ten normalized visual storeys follow source10 levels; source48m is unverified. Grid spacing, colors and bands are authored, not surveyed. No entrance, recess geometry, floorplan, signage or use is inferred.'});
function sameRing(b){const p=b?.sourceFloorCadence;if(!p||p.classification!=='bounded_osm_tag_floor_cadence'||p.sourceId!==BOTANIC_GATE_ID||p.featureSha256!==BOTANIC_GATE_SOURCE.featureSha256||p.heightM!==48||p.floors!==10||p.heightVerified!==false||p.floorsVerified!==false||p.illustrativeSpacing!==true)return false;return b?.id===BOTANIC_GATE_ID&&b.height===H&&Array.isArray(b.coords)&&b.coords.length===EXPECTED.length&&b.coords.every((p,i)=>Array.isArray(p)&&p.length===2&&p[0]===EXPECTED[i][0]&&p[1]===EXPECTED[i][1]);}
function identity(o){return o?.position?.x===0&&o.position.y===0&&o.position.z===0&&o.quaternion?.x===0&&o.quaternion.y===0&&o.quaternion.z===0&&o.quaternion.w===1&&o.scale?.x===1&&o.scale.y===1&&o.scale.z===1&&o.matrixAutoUpdate===true&&o.matrixWorldAutoUpdate===true;}
function hasMorphAttributes(g){const attrs=g.morphAttributes;if(attrs)for(const key in attrs)if(Object.prototype.hasOwnProperty.call(attrs,key))return true;return false;}
// Expanded CPU eligibility is deliberately wider than the shader predicate.
// Runtime admission inspects only the pinned target ranges. Exhaustive exclusion
// of every other face is verified offline against the immutable official source.
export function botanicGateVertexEligible(x,y,z,nx,ny,nz,expanded=false){
  const e=expanded?.002:.001,t=(x-A[0])*TX+(z-A[1])*TZ;
  return Number.isFinite(x)&&Number.isFinite(y)&&Number.isFinite(z)&&Number.isFinite(nx)&&Number.isFinite(ny)&&Number.isFinite(nz)&&Math.abs((x-A[0])*N[0]+(z-A[1])*N[1])<=e&&Math.abs(nx*N[0]+nz*N[1]-1)<(expanded?.00002:.00001)&&Math.abs(ny)<.00001&&t>=-e&&t<=L+e&&y>=-e&&y<=H+e;
}
function inspect(city){
  if(!Array.isArray(city.buildings)||city.buildings.length>MAX_RANGES)return {ok:false,reason:'unsupported building catalog'};
  let building=null,buildingIndex=-1;
  for(let i=0;i<city.buildings.length;i++)if(city.buildings[i]?.id===BOTANIC_GATE_ID){if(building)return {ok:false,reason:'ambiguous target metadata'};building=city.buildings[i];buildingIndex=i;}
  if(!sameRing(building))return {ok:false,reason:'exact target metadata mismatch'};
  if(!city.scene?.isScene||!city.group?.isGroup||city.group.parent!==city.scene||!identity(city.scene)||!identity(city.group))return {ok:false,reason:'unsupported source transform'};
  if(!Array.isArray(city.chunks)||city.chunks.length>MAX_CHUNKS||!Array.isArray(city.coarse)||city.coarse.length!==1)return {ok:false,reason:'unsupported near/coarse topology'};
  // Resolve the existing source-key range before touching vertex arrays.
  // The one coarse buffer is the existing ordered merge of source chunks.
  let found=null,offset=0,rangesVisited=0;
  for(let i=0;i<city.chunks.length;i++){
    const mesh=city.chunks[i],ranges=mesh?.userData?.buildingRanges,count=mesh?.geometry?.attributes?.position?.count;
    if(!Array.isArray(ranges)||!Number.isSafeInteger(count)||count<0)return {ok:false,reason:'unsupported source range index'};
    for(let ri=0;ri<ranges.length;ri++){const r=ranges[ri];if(++rangesVisited>MAX_RANGES)return {ok:false,reason:'range lookup budget exceeded'};if(!r||typeof r!=='object')return {ok:false,reason:'unsupported source range entry'};if(r.id===BOTANIC_GATE_ID){if(found)return {ok:false,reason:'ambiguous source-key range'};found={mesh,index:i,r,ranges,rangeIndex:ri,rangesLength:ranges.length,coarseStart:offset+r.start};}}
    offset+=count;
  }
  if(!found||found.r.count!==RANGE_VERTICES||!Number.isSafeInteger(found.r.start)||found.r.start<0||found.r.start%3||city.coarse[0]?.geometry?.attributes?.position?.count!==offset)return {ok:false,reason:'exact target range or coarse merge mismatch'};
  const stamps=[];let vertices=0;
  for(let lod=0;lod<2;lod++){
    const mesh=lod?city.coarse[0]:found.mesh,start=lod?found.coarseStart:found.r.start;
    const g=mesh?.geometry,p=g?.attributes?.position,n=g?.attributes?.normal,u=g?.attributes?.uv;
    if(mesh.parent!==city.group||!identity(mesh)||!mesh.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||!g?.isBufferGeometry||g.index||g.groups.length||hasMorphAttributes(g)||!p||!n||!u||p.itemSize!==3||n.itemSize!==3||u.itemSize!==2||p.count!==n.count||p.count!==u.count||p.count%3||start+RANGE_VERTICES>p.count||g.drawRange.start!==0||(Number.isFinite(g.drawRange.count)&&g.drawRange.count!==p.count))return {ok:false,reason:'unsupported source geometry'};
    for(const attr of [p,n,u])if(attr.isInterleavedBufferAttribute||attr.normalized||!(attr.array instanceof Float32Array))return {ok:false,reason:'unsupported source attribute'};
    if(!exactRange(g,start))return {ok:false,reason:'pinned whole target range mismatch'};
    const hits=[];stamps.push({mesh,g,p,n,u,pa:p.array,na:n.array,ua:u.array,pv:p.version,nv:n.version,uv:u.version,count:p.count,hits,start});
    for(let j=start;j<start+RANGE_VERTICES;j++){
      vertices++;
      if(lod){const prior=stamps[0],k=prior.start+j-start;for(let c=0;c<3;c++)if(p.array[j*3+c]!==prior.p.array[k*3+c]||n.array[j*3+c]!==prior.n.array[k*3+c])return {ok:false,reason:'target near/coarse values differ'};for(let c=0;c<2;c++)if(u.array[j*2+c]!==prior.u.array[k*2+c])return {ok:false,reason:'target near/coarse UV differ'};}
      if(botanicGateVertexEligible(p.getX(j),p.getY(j),p.getZ(j),n.getX(j),n.getY(j),n.getZ(j),true))hits.push(j);
    }
    if(hits.length!==6||hits[0]!==start+30||hits.some((j,k)=>j!==hits[0]+k||!targetVertex(p,n,u,j,k)))return {ok:false,reason:'exact target triangle partition mismatch'};
  }
  return {ok:true,reason:'exact target admitted',stamps,building,buildingIndex,buildings:city.buildings,buildingsLength:city.buildings.length,chunks:city.chunks,chunksLength:city.chunks.length,coarse:city.coarse,found,vertices,rangesVisited};
}
function unchanged(city,plan){
  if(!plan?.ok||plan.chunks!==city.chunks||plan.coarse!==city.coarse||plan.buildings!==city.buildings||city.buildings.length!==plan.buildingsLength||city.chunks.length!==plan.chunksLength||city.buildings[plan.buildingIndex]!==plan.building||!sameRing(plan.building)||!identity(city.scene)||!identity(city.group)||city.group.parent!==city.scene||city.chunks[plan.found.index]!==plan.found.mesh||city.coarse.length!==1||city.coarse[0]!==plan.stamps[1].mesh||plan.found.mesh.userData.buildingRanges!==plan.found.ranges||plan.found.ranges.length!==plan.found.rangesLength||plan.found.ranges[plan.found.rangeIndex]!==plan.found.r||plan.found.r.id!==BOTANIC_GATE_ID||plan.found.r.start!==plan.stamps[0].start||plan.found.r.count!==RANGE_VERTICES)return false;
  // O(72) cached target-range checks, no scene walk or metadata-ID rescan.
  // Index IDs elsewhere must remain immutable until explicit invalidation or
  // World recreation. Slot/length stamps do not detect arbitrary same-size edits.
  for(let lod=0;lod<2;lod++){const s=plan.stamps[lod],mesh=s.mesh,g=mesh.geometry;
    if(mesh.parent!==city.group||!identity(mesh)||!mesh.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||g!==s.g||!g.isBufferGeometry||g.attributes.position!==s.p||g.attributes.normal!==s.n||g.attributes.uv!==s.u||s.p.array!==s.pa||s.n.array!==s.na||s.u.array!==s.ua||s.p.version!==s.pv||s.n.version!==s.nv||s.u.version!==s.uv||s.p.count!==s.count||s.n.count!==s.count||s.u.count!==s.count||s.p.itemSize!==3||s.n.itemSize!==3||s.u.itemSize!==2||s.p.isInterleavedBufferAttribute||s.n.isInterleavedBufferAttribute||s.u.isInterleavedBufferAttribute||s.p.normalized||s.n.normalized||s.u.normalized||g.index||g.groups.length||hasMorphAttributes(g)||g.drawRange.start!==0||(Number.isFinite(g.drawRange.count)&&g.drawRange.count!==s.count))return false;
    if(!exactRange(g,s.start))return false;
    let hits=0;
    for(let j=s.start;j<s.start+RANGE_VERTICES;j++){
      if(lod){const prior=plan.stamps[0],k=prior.start+j-s.start;for(let c=0;c<3;c++)if(s.pa[j*3+c]!==prior.pa[k*3+c]||s.na[j*3+c]!==prior.na[k*3+c])return false;for(let c=0;c<2;c++)if(s.ua[j*2+c]!==prior.ua[k*2+c])return false;}
      if(botanicGateVertexEligible(s.p.getX(j),s.p.getY(j),s.p.getZ(j),s.n.getX(j),s.n.getY(j),s.n.getZ(j),true)){
        if(hits>=6||j!==s.start+30+hits||!targetVertex(s.p,s.n,s.u,j,hits))return false;hits++;
      }
    }
    if(hits!==6)return false;
  }return true;
}
export function createBotanicGateFacade(city){
  const enabled={value:0};let disposed=false,plan=null,reason='not inspected',scans=0;
  const controller={enabled,scope:BOTANIC_GATE_SCOPE,get report(){return {version:BOTANIC_GATE_VERSION,enabled:enabled.value===1,reason,scans,scannedVertices:plan?.vertices??0,indexRangesVisited:plan?.rangesVisited??0,...BOTANIC_GATE_SCOPE};},update(world){
    enabled.value=0;if(disposed){reason='disposed';return false;}
    if(world?.disposed||world?.showInterior||world?.subwayCutaway?.active||city.disposed||city.cutawayBuilding||city.cutawayBuildingIds?.size||city.portalBuildings?.has(BOTANIC_GATE_ID)||(city.modeledHeightRequirements?.get(BOTANIC_GATE_ID)>H)){reason='cutaway/portal/source guard';return false;}
    // A rejected admission remains a cheap no-op until this World is recreated.
    if(plan&&!plan.ok){reason=plan.reason;return false;}
    if(!unchanged(city,plan)){plan=inspect(city);scans++;}
    reason=plan.reason;enabled.value=plan.ok?1:0;return plan.ok;
  },suspendView(){enabled.value=0;reason='view suspended';return !disposed;},invalidateSourceIndex(){
    // Call before any authorized in-place catalog/range-index edits. The current
    // public load path creates an immutable index; a new World re-admits it.
    if(disposed)return false;enabled.value=0;plan={ok:false,reason:'source index explicitly invalidated'};reason=plan.reason;return true;
  },dispose(){if(disposed)return false;disposed=true;enabled.value=0;plan=null;city=null;reason='disposed';return true;}};
  controller.update();return controller;
}
export const BOTANIC_GATE_VERTEX_DECLARATION=`varying vec3 vBotanicGate;`;
export const BOTANIC_GATE_VERTEX=`
  vec2 bgDelta=position.xz-vec2(${A[0]},${A[1]});
  float bgX=dot(bgDelta,vec2(${TX},${TZ}));
  float bgEligible=float(abs(dot(bgDelta,vec2(${N[0]},${N[1]})))<=.001 && abs(dot(normal.xz,vec2(${N[0]},${N[1]}))-1.)<.00001 && abs(normal.y)<.00001 && bgX>=-.001 && bgX<=${L+.001} && position.y>=-.001 && position.y<=48.001);
  vBotanicGate=vec3(bgX/${L},position.y/48.,bgEligible);`;
export const BOTANIC_GATE_FRAGMENT=`
uniform float botanicGateEnabled;
varying vec3 vBotanicGate;
vec3 botanicGateGlass(vec4 originalSample,vec3 sourceTint){
  // Authored normalized rhythm, not measured bay widths/floor heights.
  // Derivatives before branching; minification converges to coverage mean.
  vec2 grid=vBotanicGate.xy*vec2(29.,10.);
  vec2 fp=max(fwidth(grid),vec2(.0001));
  vec2 seam=1.-smoothstep(vec2(.018)-fp*.65,vec2(.018)+fp*.65,abs(fract(grid+.5)-.5));
  seam=mix(seam,vec2(.036),smoothstep(vec2(.35),vec2(1.),fp));
  float lower=1.-smoothstep(.28,.32,vBotanicGate.y);
  float band=1.-smoothstep(.055-fp.y*.65,.055+fp.y*.65,abs(fract(grid.y+.5)-.5));
  band=mix(band,.11,smoothstep(.35,1.,fp.y));
  float mask=max(seam.x,mix(seam.y,band,lower));
  // Broad smooth reflection, never a photo texture or artificial opening.
  float reflection=.5+.5*sin(vBotanicGate.x*6.2831853+vBotanicGate.y*2.);
  vec3 glass=mix(vec3(53.,92.,126.),vec3(82.,121.,151.),reflection)/255.;
  vec3 frame=mix(vec3(119.,139.,151.),vec3(160.,171.,174.),lower)/255.;
  vec3 rgb=mix(glass,frame,mask);
  float bgActive=botanicGateEnabled*step(.9999,vBotanicGate.z);
  if(bgActive<=0.)return originalSample.rgb;
  // RGB only. Common hook overrides both base atlas and near-commercial sample.
  return mix(originalSample.rgb,sRGBTransferEOTF(vec4(rgb,1.)).rgb/max(sourceTint,vec3(.0001)),bgActive);
}`;
