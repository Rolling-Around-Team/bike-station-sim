// Display-camera navigation only. Each projected source polygon part becomes a
// closed AABB prism, including its holes/concavity; empty gaps may be rejected.
// No geometry, source record, resident, callback, or input collection is changed.
const CELL = 128, PAD = .5, FRAME_PAD = 1.08;
const LIMITS = Object.freeze({parts: 100000, vertices: 2000000, verticesPerPart: 100000,
  gridReferences: 1000000, gridCells: 250000, queryCells: 4096,
  queryReferences: 50000, queryParts: 20000, pullbackSteps: 8, directions: 5,
  coordinate: 10000000});
const snapshots = new WeakMap();
const finite = Number.isFinite;
const positive = x => typeof x === 'number' && finite(x) && x > 0;
const vec = a => Array.isArray(a) && a.length === 3 && a.every(x => typeof x === 'number' && finite(x) && Math.abs(x) <= LIMITS.coordinate);
// Same-realm Map or plain own-property record only. Foreign Maps must fail,
// never fall through as an empty record and silently discard modeled heights.
const collection = m => m == null || m instanceof Map || (typeof m === 'object'
  && (Object.getPrototypeOf(m) === Object.prototype || Object.getPrototypeOf(m) === null));
const lookup = (m, id) => m instanceof Map ? m.get(id) : m != null && Object.prototype.hasOwnProperty.call(m,id) ? m[id] : undefined;
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const sub = (a, b) => a.map((v, i) => v-b[i]);
const at = (target, u, distance) => target.map((v, i) => v+u[i]*distance);
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const failIndex = (reason, stats = {}) => Object.freeze({status: 'failed', reason, stats: Object.freeze(stats)});
const corners = b => {const out=[]; for(const x of [b[0],b[3]])for(const y of [b[1],b[4]])for(const z of [b[2],b[5]])out.push([x,y,z]);return out;};
const boundsOverlap = (a, b) => a[0] <= b[3] && a[3] >= b[0] && a[1] <= b[4] && a[4] >= b[1] && a[2] <= b[5] && a[5] >= b[2];

/** Snapshot supported current projected parts and current geometry-owner heights.
 * Requirements affect only explicitly unknown metadata; any true flag protects
 * observed heights, matching raiseUnknownBuildingShells. No source refs survive.
 * Rebuild at the caller's source/owner boundaries, not on presentation identity.
 * Dropping this opaque handle releases its private snapshot through WeakMap GC.
 */
export function createExteriorEnvelopeIndex(buildings, buildingMetadata, modeledHeightRequirements) {
  if (!Array.isArray(buildings) || buildings.length > LIMITS.parts) return failIndex('unsupported_building_parts');
  if (!collection(buildingMetadata)) return failIndex('unsupported_height_metadata_container');
  if (!collection(modeledHeightRequirements)) return failIndex('unsupported_modeled_height_container');
  const parts=[], byId=new Map(), grid=new Map();
  const stats={partCount:0, buildingCount:0, vertexCount:0, gridCells:0, gridReferences:0,
    raisedParts:0, protectedKnownParts:0, unclassifiedHeightParts:0,
    cellSize:CELL, approximateNumericBytes:0, approximateIndexSlots:0,
    retainedSourceReferences:0, limits:LIMITS};
  for (const b of buildings) {
    if (!b || typeof b.id !== 'string' || !b.id || !Array.isArray(b.coords) || b.coords.length<3 || b.coords.length>LIMITS.verticesPerPart || !positive(b.height)) return failIndex('invalid_building_part', stats);
    stats.vertexCount+=b.coords.length;
    if(stats.vertexCount>LIMITS.vertices)return failIndex('vertex_limit',stats);
    let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
    for(const p of b.coords){
      if(!Array.isArray(p)||p.length!==2||!p.every(x=>typeof x==='number'&&finite(x)&&Math.abs(x)<=LIMITS.coordinate))return failIndex('invalid_projected_coordinate',stats);
      minX=Math.min(minX,p[0]);minZ=Math.min(minZ,p[1]);maxX=Math.max(maxX,p[0]);maxZ=Math.max(maxZ,p[1]);
    }
    if(minX===maxX||minZ===maxZ)return failIndex('degenerate_part_bounds',stats);
    const meta=lookup(buildingMetadata,b.id),required=lookup(modeledHeightRequirements,b.id);
    if(meta!=null&&(!positive(meta.height)||Math.abs(meta.height-b.height)>Math.max(1e-5,b.height*1e-6)))return failIndex('height_metadata_mismatch',stats);
    if(required!=null&&!positive(required))return failIndex('invalid_modeled_height',stats);
    let height=b.height;
    const known=meta?.sourceHeightKnown===true||meta?.heightKnown===true;
    const unknown=meta?.sourceHeightKnown===false||meta?.heightKnown===false;
    if(required!=null){
      if(known)stats.protectedKnownParts++;
      else if(unknown){height=Math.max(height,required);if(height>b.height)stats.raisedParts++;}
      else stats.unclassifiedHeightParts++;
    }
    if(height>LIMITS.coordinate)return failIndex('height_limit',stats);
    const bounds=[minX,0,minZ,maxX,height,maxZ],part={id:b.id,bounds};
    const ix0=Math.floor(minX/CELL),ix1=Math.floor(maxX/CELL),iz0=Math.floor(minZ/CELL),iz1=Math.floor(maxZ/CELL);
    const references=(ix1-ix0+1)*(iz1-iz0+1);
    if(!finite(references)||stats.gridReferences+references>LIMITS.gridReferences)return failIndex('grid_reference_limit',stats);
    const n=parts.length;parts.push(part);stats.gridReferences+=references;
    for(let x=ix0;x<=ix1;x++)for(let z=iz0;z<=iz1;z++){
      const key=x+':'+z;let list=grid.get(key);
      if(!list){if(grid.size>=LIMITS.gridCells)return failIndex('grid_cell_limit',stats);grid.set(key,list=[]);}list.push(n);
    }
    const aggregate=byId.get(b.id);
    if(aggregate){for(let i=0;i<3;i++){aggregate[i]=Math.min(aggregate[i],bounds[i]);aggregate[i+3]=Math.max(aggregate[i+3],bounds[i+3]);}}
    else byId.set(b.id,[...bounds]);
  }
  stats.partCount=parts.length;stats.buildingCount=byId.size;stats.gridCells=grid.size;
  // Payload estimate only: JS object/string/Map overhead is implementation-dependent.
  stats.approximateNumericBytes=(parts.length*6+byId.size*6+stats.gridReferences)*8;
  stats.approximateIndexSlots=parts.length+byId.size+grid.size+stats.gridReferences;
  const index=Object.freeze({status:'ready',reason:null,stats:Object.freeze(stats)});
  snapshots.set(index,{parts,byId,grid});return index;
}
function readRequest(index, r) {
  const state=snapshots.get(index);
  if(!state)return {error:index?.reason??'invalid_index'};
  if(!r||typeof r.buildingId!=='string'||!state.byId.has(r.buildingId))return {error:'unknown_target_building'};
  if(!vec(r.eye)||!vec(r.target)||!positive(r.aspect)||r.aspect>100||!positive(r.fov)||r.fov>=179||!positive(r.priorNear)
    ||![r.minDistance,r.maxDistance,r.minPolarAngle,r.maxPolarAngle].every(x=>typeof x==='number'&&finite(x))
    ||r.minDistance<0||r.maxDistance<r.minDistance||r.maxDistance>LIMITS.coordinate
    ||r.minPolarAngle<0||r.maxPolarAngle>Math.PI||r.minPolarAngle>r.maxPolarAngle)return {error:'invalid_camera_request'};
  const delta=sub(r.eye,r.target),distance=Math.hypot(...delta),tanV=Math.tan(r.fov*Math.PI/360);
  return {state,aggregate:state.byId.get(r.buildingId),delta,distance,tanV,tanH:tanV*r.aspect};
}
function fallback(r, reason, diagnostics={}) {
  return {status:'failed',reason,eye:vec(r?.eye)?[...r.eye]:[0,0,0],target:vec(r?.target)?[...r.target]:[0,0,0],diagnostics};
}
function basis(u){
  const h=Math.hypot(u[0],u[2]),right=h>1e-12?[u[2]/h,0,-u[0]/h]:[1,0,0];
  const up=[u[1]*right[2]-u[2]*right[1],u[2]*right[0]-u[0]*right[2],u[0]*right[1]-u[1]*right[0]];
  return {right,up};
}
function nearBound(distance,prior){
  const next=Math.max(.08,Math.min(20,distance*.0008));
  // Render may retain prior near within 1%; a far-plane update can only pick next.
  return Math.abs(prior-next)<=prior*.01?Math.max(prior,next):next;
}
function marginFor(r){return .02+Math.max(...r.eye.map(Math.abs),...r.target.map(Math.abs))*1e-7;}
function clearanceBounds(r,p,u,near,margin){
  const {right,up}=basis(u),b=[...r.eye,...r.eye];
  for(const sx of [-1,1])for(const sy of [-1,1])for(let i=0;i<3;i++){
    const v=r.eye[i]+near*(-u[i]+sx*p.tanH*right[i]+sy*p.tanV*up[i]);
    b[i]=Math.min(b[i],v);b[i+3]=Math.max(b[i+3],v);
  }
  for(let i=0;i<3;i++){b[i]-=margin;b[i+3]+=margin;}return b;
}
function query(state,b){
  const x0=Math.floor(b[0]/CELL),x1=Math.floor(b[3]/CELL),z0=Math.floor(b[2]/CELL),z1=Math.floor(b[5]/CELL);
  const cells=(x1-x0+1)*(z1-z0+1),seen=new Set(),hits=[];let references=0,examined=0;
  if(!finite(cells)||cells>LIMITS.queryCells)return {error:'query_cell_limit',cells,references,examined,hits};
  for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++)for(const n of state.grid.get(x+':'+z)??[]){
    if(++references>LIMITS.queryReferences)return {error:'query_reference_limit',cells,references,examined,hits};
    if(seen.has(n))continue;seen.add(n);
    if(++examined>LIMITS.queryParts)return {error:'query_part_limit',cells,references,examined,hits};
    if(boundsOverlap(b,state.parts[n].bounds))hits.push(state.parts[n]);
  }
  return {cells,references,examined,hits};
}
function frameDistance(aggregate,target,u,p){
  const {right,up}=basis(u);let required=0;
  for(const point of corners(aggregate)){
    const v=sub(point,target),depth=dot(v,u);
    required=Math.max(required,depth+FRAME_PAD*(Math.abs(dot(v,right))+PAD)/p.tanH,
      depth+FRAME_PAD*(Math.abs(dot(v,up))+PAD)/p.tanV,
      // Conservative bound for distance-dependent near and its possible retention.
      (depth+.08/.99+PAD)/(1-.0008/.99));
  }
  return required;
}
function check(index,r,p){
  const d=p.distance,diagnostics={gridCells:0,gridReferences:0,examinedParts:0};
  if(d<=1e-9)return {...fallback(r,'zero_view_direction',diagnostics),hits:[]};
  const u=p.delta.map(x=>x/d),polar=Math.atan2(Math.hypot(u[0],u[2]),u[1]);
  if(d<r.minDistance-1e-7||d>r.maxDistance+1e-7||polar<r.minPolarAngle-1e-9||polar>r.maxPolarAngle+1e-9)return {...fallback(r,'control_constraints',diagnostics),hits:[]};
  const near=nearBound(d,r.priorNear),margin=marginFor(r),volume=clearanceBounds(r,p,u,near,margin),q=query(p.state,volume);
  Object.assign(diagnostics,{gridCells:q.cells,gridReferences:q.references,examinedParts:q.examined,
    blockingPartCount:q.hits.length,blockingBuildingIds:[...new Set(q.hits.map(b=>b.id))],margin,distance:d});
  if(q.error)return {...fallback(r,q.error,diagnostics),nearBound:near,hits:q.hits};
  if(q.hits.length)return {...fallback(r,'closed_envelope_intersection',diagnostics),nearBound:near,hits:q.hits};
  if(r.requireFullFraming&&d+1e-7<frameDistance(p.aggregate,r.target,u,p))return {...fallback(r,'target_not_fully_framed',diagnostics),nearBound:near,hits:[]};
  return {status:'safe',reason:'clear',eye:[...r.eye],target:[...r.target],nearBound:near,diagnostics,hits:[]};
}
/** Clearance-safe close views remain exactly unchanged; full-frame checks opt in. */
export function validateExteriorFollowPose(index, request){
  const p=readRequest(index,request);if(p.error)return fallback(request,p.error);
  const result=check(index,request,p);delete result.hits;return result;
}
// Guaranteed outward exit from a blocker using near(d) <= (.08+.0008*d)/.99.
// Choose the first possible separating world axis with smallest outward distance.
function exitDistance(part,target,u,p,margin){
  const {right,up}=basis(u);let distance=Infinity;
  for(let i=0;i<3;i++){
    const spread=p.tanH*Math.abs(right[i])+p.tanV*Math.abs(up[i]);
    if(u[i]>1e-10){const c=Math.min(0,-u[i]-spread),den=u[i]+c*.0008/.99;
      if(den>1e-10)distance=Math.min(distance,(part.bounds[i+3]+margin*2-target[i]-c*.08/.99)/den);}
    else if(u[i]<-1e-10){const c=Math.max(0,-u[i]+spread),den=-u[i]-c*.0008/.99;
      if(den>1e-10)distance=Math.min(distance,(target[i]+c*.08/.99-part.bounds[i]+margin*2)/den);}
  }
  return distance;
}
/** Finite deterministic pullback, then same-azimuth elevation, then an exact-
 * target saved pose. Failure is explicit; no overview/follow release occurs.
 * The caller must revalidate the actual committed post-OrbitControls pose.
 */
export function solveExteriorFollowCamera(index,request){
  const p=readRequest(index,request);if(p.error)return fallback(request,p.error);
  const initial=check(index,request,p);delete initial.hits;
  if(initial.status==='safe')return initial;
  const low=Math.max(1e-6,request.minPolarAngle),high=Math.min(Math.PI-1e-6,request.maxPolarAngle);
  if(low>high)return fallback(request,'no_supported_polar_angle');
  const horizontal=Math.hypot(p.delta[0],p.delta[2]);
  const azimuth=horizontal>1e-9?Math.atan2(p.delta[0],p.delta[2]):0;
  const original=clamp(p.distance>1e-9?Math.atan2(horizontal,p.delta[1]):Math.PI/3,low,high);
  const angles=[...new Set([original,clamp(Math.min(original,Math.PI/3),low,high),
    clamp(Math.min(original,Math.PI/4),low,high),clamp(Math.min(original,Math.PI/6),low,high),low])];
  const work={candidateChecks:0,gridCells:initial.diagnostics.gridCells??0,
    gridReferences:initial.diagnostics.gridReferences??0,examinedParts:initial.diagnostics.examinedParts??0,
    directions:angles.length,initialReason:initial.reason};
  for(let direction=0;direction<angles.length;direction++){
    const angle=angles[direction],u=[Math.sin(angle)*Math.sin(azimuth),Math.cos(angle),Math.sin(angle)*Math.cos(azimuth)];
    let distance=Math.max(p.distance,request.minDistance,frameDistance(p.aggregate,request.target,u,p),.1);
    for(let step=0;step<LIMITS.pullbackSteps&&finite(distance)&&distance<=request.maxDistance;step++){
      const r={...request,eye:at(request.target,u,distance),requireFullFraming:true},current=readRequest(index,r);
      if(current.error)break;
      const result=check(index,r,current);work.candidateChecks++;
      for(const k of ['gridCells','gridReferences','examinedParts'])work[k]+=result.diagnostics[k]??0;
      if(result.status==='safe'){delete result.hits;return {...result,status:'adjusted',reason:direction===0?'same_azimuth_pullback':'same_azimuth_elevation',diagnostics:{...result.diagnostics,work}};}
      if(result.reason!=='closed_envelope_intersection')break;
      let next=distance;
      for(const part of result.hits)next=Math.max(next,exitDistance(part,request.target,u,p,marginFor(r)));
      if(!(next>distance+1e-9))break;distance=next;
    }
  }
  const saved=request.savedPose;
  if(saved&&vec(saved.eye)&&vec(saved.target)&&saved.target.every((v,i)=>Math.abs(v-request.target[i])<=1e-7)){
    const result=validateExteriorFollowPose(index,{...request,eye:[...saved.eye],target:[...request.target],requireFullFraming:true});
    work.candidateChecks++;for(const k of ['gridCells','gridReferences','examinedParts'])work[k]+=result.diagnostics[k]??0;
    if(result.status==='safe')return {...result,status:'adjusted',reason:'revalidated_saved_pose',diagnostics:{...result.diagnostics,work}};
  }
  return fallback(request,'no_safe_follow_pose',work);
}
