import {buildingBlocksSegment} from './observation-camera-v3.js';

// Navigation only. Source positions, heights, routes and the clock are read-only.
// Named anchors are resolved by exact source ID, never by a guessed address.
export const OBSERVATION_POINTS=Object.freeze({
 hwagok:Object.freeze({label:'화곡 주거',sourceId:'way/1304808067',layer:'buildings',radius:180}),
 residential:Object.freeze({label:'방화 주거',sourceId:'way/264599452',layer:'buildings',radius:150}),
 office:Object.freeze({label:'마곡 업무',sourceId:'way/926261474',layer:'buildings',radius:150}),
 park:Object.freeze({label:'서울식물원',sourceId:'way/643248046',layer:'buildings',radius:210,framingHeight:25})
});
const finite=p=>Array.isArray(p)&&p.length>=2&&p.every(Number.isFinite);
const ringOf=f=>f?.geometry?.type==='Polygon'?f.geometry.coordinates[0]:f?.geometry?.type==='MultiPolygon'?f.geometry.coordinates[0]?.[0]:null;
export function resolveObservationPoint(id,data,project){
 const definition=OBSERVATION_POINTS[id];if(!definition||typeof project!=='function')return null;
 const feature=data?.[definition.layer]?.features?.find(f=>String(f.properties?.source_id??f.id)===definition.sourceId),ring=ringOf(feature);
 if(!ring?.length||!ring.every(finite))return null;
 const points=ring.map(project),xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
 return {...definition,id,coordinate:[(Math.min(...xs)+Math.max(...xs))/2,(Math.min(...zs)+Math.max(...zs))/2],sourceHeight:feature.properties.render_height_m??feature.properties.height_m??6,feature};
}
function extent(building){const xs=building.coords.map(p=>p[0]),zs=building.coords.map(p=>p[1]);return {minX:Math.min(...xs),maxX:Math.max(...xs),minZ:Math.min(...zs),maxZ:Math.max(...zs)};}
function near(point,building,radius){const b=extent(building),dx=Math.max(b.minX-point[0],0,point[0]-b.maxX),dz=Math.max(b.minZ-point[1],0,point[1]-b.maxZ);return Math.hypot(dx,dz)<=radius;}
function inside(point,ring){let yes=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){const a=ring[i],b=ring[j];if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])yes=!yes;}return yes;}
export function frameSourceNeighborhood({anchor,buildings=[],aspect=1,radius=150,focusId=null,framingHeight=0}={}){
 if(!finite(anchor))return null;
 radius=Math.max(120,Math.min(250,radius));
 const nearby=buildings.filter(b=>b.coords?.length&&Number.isFinite(b.height)&&near(anchor,b,radius));
 const selected=nearby.slice().sort((a,b)=>Math.hypot(a.center[0]-anchor[0],a.center[1]-anchor[1])-Math.hypot(b.center[0]-anchor[0],b.center[1]-anchor[1])).slice(0,32);
 const target=[anchor[0],Math.min(12,Math.max(3,framingHeight*.22)),anchor[1]],corners=[];
 // A bounded ground patch keeps source-sparse neighborhoods honest and legible.
 for(const dx of [-radius*.58,radius*.58])for(const dz of [-radius*.58,radius*.58])corners.push([anchor[0]+dx,0,anchor[1]+dz]);
 for(const b of selected){const box=extent(b),height=Math.max(b.height,b.id===focusId?framingHeight:0);for(const x of [box.minX,box.maxX])for(const z of [box.minZ,box.maxZ])for(const y of [0,height])corners.push([x,y,z]);}
 const tanV=Math.tan(42*Math.PI/360)*.80,tanH=Math.tan(42*Math.PI/360)*Math.max(.35,aspect)*.84,dy=.62,horizontal=Math.sqrt(1-dy*dy);let best=null;
 for(let i=0;i<8;i++){
  const angle=Math.PI/8+i*Math.PI/4,dx=Math.sin(angle)*horizontal,dz=Math.cos(angle)*horizontal;let distance=145;
  for(const p of corners){const x=p[0]-target[0],y=p[1]-target[1],z=p[2]-target[2],depth=x*dx+y*dy+z*dz,right=x*Math.cos(angle)-z*Math.sin(angle),up=-x*Math.sin(angle)*dy+y*horizontal-z*Math.cos(angle)*dy;distance=Math.max(distance,depth+Math.abs(right)/tanH,depth+Math.abs(up)/tanV);}
  const position=[target[0]+dx*distance,target[1]+dy*distance,target[2]+dz*distance];
  const blockers=selected.filter(b=>b.id!==focusId&&buildingBlocksSegment(position,target,b)).length;
  const score=blockers*1000+distance+i*.001;if(!best||score<best.score)best={position,target,score,angleIndex:i,distance,sourceBuildingCount:nearby.length,framedBuildingCount:selected.length,radius,sourceIds:selected.map(b=>b.id)};
 }
 return best;
}
// Full focus silhouette must fit inside a padded42° frustum. Center-ray
// clearance alone puts broad, low buildings (the conservatory) too close.
function focalFit(position,target,focus,height,aspect){
 if(!focus)return {fits:true,maxNdc:0};
 const delta=target.map((v,i)=>v-position[i]),length=Math.hypot(...delta),f=delta.map(v=>v/length),horizontal=Math.hypot(f[0],f[2]),r=[-f[2]/horizontal,0,f[0]/horizontal],u=[-r[2]*f[1],r[2]*f[0]-r[0]*f[2],r[0]*f[1]],tv=Math.tan(42*Math.PI/360),th=tv*aspect;let maxNdc=0;
 for(const [x,z]of focus.coords)for(const y of [0,height]){const q=[x-position[0],y-position[1],z-position[2]],depth=q.reduce((v,n,i)=>v+n*f[i],0);if(depth<=.1)return {fits:false,maxNdc:Infinity};const nx=q.reduce((v,n,i)=>v+n*r[i],0)/depth/th,ny=q.reduce((v,n,i)=>v+n*u[i],0)/depth/tv;maxNdc=Math.max(maxNdc,Math.abs(nx),Math.abs(ny));}
 return {fits:maxNdc<=.78,maxNdc};
}
function visiblePathContext(position,target,road,aspect){
 const delta=target.map((v,i)=>v-position[i]),length=Math.hypot(...delta),f=delta.map(v=>v/length),h=Math.hypot(f[0],f[2]),r=[-f[2]/h,0,f[0]/h],u=[-r[2]*f[1],r[2]*f[0]-r[0]*f[2],r[0]*f[1]],tv=Math.tan(42*Math.PI/360),th=tv*aspect;
 for(const segment of road.segments)for(const t of [0,.5,1]){const x=segment.a[0]+(segment.b[0]-segment.a[0])*t,z=segment.a[1]+(segment.b[1]-segment.a[1])*t,d=Math.hypot(x-position[0],z-position[2]);if(d<8||d>70)continue;const q=[x-position[0],.02-position[1],z-position[2]],depth=q.reduce((v,n,i)=>v+n*f[i],0);if(depth<=.1)continue;const nx=q.reduce((v,n,i)=>v+n*r[i],0)/depth/th,ny=q.reduce((v,n,i)=>v+n*u[i],0)/depth/tv;if(Math.abs(nx)<.9&&ny>-.9&&ny<-.25)return {coordinate:[x,.02,z],roadId:road.id,segment:[segment.a.slice(),segment.b.slice()],t,ndc:[nx,ny],distance:d};}
 return null;
}
export function frameSourceStreet({anchor,buildings=[],roads=[],focusId=null,focusHeight=12,aspect=1}={}){
 if(!finite(anchor)||!Number.isFinite(aspect)||aspect<=0)return null;
 const focus=buildings.find(b=>b.id===focusId&&b.coords?.length),height=Math.max(focus?.height??0,focusHeight),focusRadius=focus?Math.max(...focus.coords.map(p=>Math.hypot(p[0]-anchor[0],p[1]-anchor[1]))):0;
 const searchRadius=focus?Math.min(600,Math.max(230,(focusRadius+height)/Math.max(.1,Math.tan(42*Math.PI/360)*Math.min(1,aspect))/.75)):230;
 const local=buildings.filter(b=>b.coords?.length&&near(anchor,b,searchRadius+80)),preferred=Math.max(45,Math.min(125,height*2.3)),target=[anchor[0],focus?Math.max(2.8,height*.5):Math.max(2.8,Math.min(10,height*.22)),anchor[1]];let best=null;
 for(const road of roads){const p=road.profile;if(!p?.surfaceVisible||p.crossing||!(p.walk||p.cycle||['residential','service'].includes(p.kind))||Number(p.layer)!==0||(p.tags?.bridge&&p.tags.bridge!=='no')||(p.tags?.tunnel&&p.tags.tunnel!=='no')||(p.tags?.level!==undefined&&Number(p.tags.level)!==0))continue;
  for(const segment of road.segments){const a=segment.a,b=segment.b;for(const t of [.25,.5,.75]){
   const point=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t],distance=Math.hypot(point[0]-anchor[0],point[1]-anchor[1]);
   if(distance<25||distance>searchRadius||local.some(b=>inside(point,b.coords)))continue;
   const position=[point[0],1.7,point[1]],fit=focalFit(position,target,focus,height,aspect);if(!fit.fits)continue;
   const blockers=local.filter(b=>b.id!==focusId&&buildingBlocksSegment(position,target,b)).length;if(blockers)continue;
   const groundBlockers=focus?local.filter(b=>b.id!==focusId&&buildingBlocksSegment(position,[anchor[0],1.7,anchor[1]],b)).length:0;
   const pathContext=focus?visiblePathContext(position,target,road,aspect):null;if(focus&&!pathContext)continue;
   const score=groundBlockers*250+Math.abs(distance-preferred)+(p.walk?0:p.cycle?20:55);
   if(!best||score<best.score)best={position,target,score,blockers,groundBlockers,distance,roadId:road.id,sourcePathPoint:true,sourceSegment:[a.slice(),b.slice()],sourceSegmentT:t,pathContext,eyeHeight:1.7,focusId:focus?.id??null,framingHeight:height,focusMaxNdc:fit.maxNdc,focusPaddingNdc:.78,searchRadius};
  }}
 }
 return best;
}
