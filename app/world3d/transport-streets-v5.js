import {magokStreetGuard,emitMagokCurb} from './magok-street-pilot-v1.js';
import * as T from '../vendor/three/three.module.js';
import {parkPathSurfaceColor} from './park-path-material-v1.js';
import {asphaltRoleForProfile,markAsphaltRole,attachAsphaltRole,createRoadAggregate,installRoadAggregateMaterial,configureRoadAggregate,updateRoadAggregate,roadAggregateReport,releaseRoadAggregate} from './road-aggregate-pilot-v1.js';
import {prepareJunctionSurfacePatches} from './junction-surface-patches-v1.js';
import {reserveSidewalkConcreteMaterial,prepareSidewalkConcreteSemantics,setSidewalkConcretePresentation,updateSidewalkConcretePresentation,beforeNativeSidewalkPresentation,afterNativeSidewalkPresentation,abortNativeSidewalkPresentation,preflightSidewalkConcretePresentation,beforeSidewalkConcreteSourceDispose,releaseSidewalkConcretePresentation,sidewalkConcreteReport,inspectSidewalkConcretePresentation} from './sidewalk-concrete-same-draw-v1.js';

/** Source-located street display. This module never changes a model input.
 * Road centre-lines and facility points are supplied by the existing runtime.
 * Lane counts/crossings require explicit OSM tags. Missing widths use declared
 * display dimensions; underground rail depth and entrance architecture are
 * schematic, with rail horizontal alignments taken only from accepted edges.
 */
export const TRANSPORT_DISPLAY_BASIS = Object.freeze({
  version: 'source-grounded-streets-v5',
  coordinates: 'unchanged active runtime coordinates',
  roadWidths: 'OSM width where present; otherwise display width from OSM lanes or road class',
  endpointJoins: 'Four source-bound display bevel candidates at exact shared at-grade motor-road endpoints with two incident segments; not surveyed junction pavement or new routing; native review pending',
  laneMarkings: 'only explicit OSM lane counts; style and lane width are illustrative',
  crossings: 'only source-marked crossing ways; paint dimensions illustrative',
  cycleways: 'source highway=cycleway geometry and explicitly tagged on-road cycle lanes only',
  entrances: 'source entrance points; architecture, orientation and dimensions illustrative',
  rail: 'accepted OSM route-member edge geometry; X-ray track section at symbolic -8 m, not surveyed tunnel depth or track dimensions',
  engineModified: false,
});
// Quarantined, source-bound cases whose complete-input strip/bevel difference
// is positive and checked source surfaces do not overlap. No blanket repair of all two-way endpoints; native QA is pending.
export const ENDPOINT_BEVEL_ALLOWLIST = Object.freeze([{"sourceIds":["way/475757903","way/476178899"],"coordinate":[126.8779305,37.5497373],"widths":{"way/475757903":6.6,"way/476178899":6.6},"adjacentCoordinates":{"way/475757903":[126.8769403,37.5499003],"way/476178899":[126.8778138,37.549393]}},{"sourceIds":["way/350485870","way/47099379"],"coordinate":[126.80064,37.5804785],"widths":{"way/350485870":5.6,"way/47099379":5.6},"adjacentCoordinates":{"way/350485870":[126.801395,37.5793537],"way/47099379":[126.7992493,37.5798928]}},{"sourceIds":["way/465062410","way/801441270"],"coordinate":[126.86223,37.5350833],"widths":{"way/465062410":5.6,"way/801441270":5.6},"adjacentCoordinates":{"way/465062410":[126.8623807,37.5332339],"way/801441270":[126.8616684,37.5350578]}},{"sourceIds":["way/465276190","way/465276192"],"coordinate":[126.8424841,37.5375674],"widths":{"way/465276190":5.6,"way/465276192":5.6},"adjacentCoordinates":{"way/465276190":[126.8420328,37.5383047],"way/465276192":[126.8411723,37.5370511]}}].map(t=>Object.freeze({...t,sourceIds:Object.freeze(t.sourceIds),coordinate:Object.freeze(t.coordinate),widths:Object.freeze(t.widths),adjacentCoordinates:Object.freeze(Object.fromEntries(Object.entries(t.adjacentCoordinates).map(([id,p])=>[id,Object.freeze(p)])))})));
const ROAD_WIDTHS = {motorway:16,motorway_link:7,trunk:14,trunk_link:7,primary:13,primary_link:6,secondary:10,secondary_link:5,tertiary:8,tertiary_link:4,residential:5.6,living_street:5,service:3.8,unclassified:4,track:2.5,busway:6,footway:1.5,pedestrian:3,path:1.3,steps:1.5,cycleway:2.8,crossing:2.6,construction:3.8};
const WALK = new Set(['footway','pedestrian','path','steps','crossing']);
const RAIL_MODES = new Set(['subway','train','light_rail']);
const EDGE_STATUS = 'connected_OSM_relation_member_way_path_between_consecutive_ordered_stops';
const COLORS = {asphalt:'#485456',sidewalk:'#b3a089',cycle:'#628e7c',walk:'#c7c3b2',dirt:'#aa9b7f',construction:'#9a9588',white:'#eee8d7',yellow:'#d7b965',curb:'#c7c9bf',edge:'#adb4ac',rail5:'#a788d9',rail9:'#d5b565',airport:'#6cbcc5',rail:'#83b2ba'};
const palette = Object.fromEntries(Object.entries(COLORS).map(([key,value])=>[key,new T.Color(value)]));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const validPoint=p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1]);
const positive=v=>{const match=String(v??'').trim().match(/^(\d+(?:\.\d+)?)\s*(?:m)?$/);return match&&Number(match[1])>0?Number(match[1]):null;};
const integer=v=>{const n=positive(v);return Number.isInteger(n)&&n<=12?n:null;};
const pointKey=p=>p[0].toFixed(3)+','+p[1].toFixed(3);
const chains=geometry=>geometry?.type==='LineString'?[geometry.coordinates]:geometry?.type==='MultiLineString'?geometry.coordinates:[];

export function roadDisplayProfile(properties={}, recoveredTags={}) {
  const tags={...(properties.tags??{}),...recoveredTags},kind=properties.highway??tags.highway??'unclassified';
  const walk=WALK.has(kind),cycle=kind==='cycleway',lanes=walk||cycle?null:integer(tags.lanes);
  const sourceWidth=positive(tags.width),width=clamp(sourceWidth??(lanes?lanes*3.05+.5:ROAD_WIDTHS[kind]??3.8),.6,40);
  const forward=integer(tags['lanes:forward']),backward=integer(tags['lanes:backward']);
  const markedCrossing=(kind==='crossing'||tags.footway==='crossing'||tags.cycleway==='crossing')&&tags.crossing!=='unmarked'&&tags['crossing:markings']!=='no'&&(['marked','zebra'].includes(tags.crossing)||['yes','zebra','lines','ladder'].includes(tags['crossing:markings']));
  const crossing=kind==='crossing'||tags.footway==='crossing'||tags.cycleway==='crossing';
  const oneway=tags.oneway==='yes'||tags.oneway==='1'||tags.oneway==='-1';
  const cycleLanes=[];
  if(!walk&&!cycle){
    for(const side of ['left','right'])if(['lane','opposite_lane'].includes(tags['cycleway:'+side]))cycleLanes.push(side);
    if(['lane','opposite_lane'].includes(tags['cycleway:both']))cycleLanes.splice(0,cycleLanes.length,'left','right');
    if(!cycleLanes.length&&tags.cycleway==='lane')cycleLanes.push(...(oneway?['right']:['left','right']));
  }
  const sidewalkSides=[];
  if(!walk&&!cycle){
    for(const side of ['left','right'])if(tags.sidewalk===side||tags.sidewalk==='both'||tags['sidewalk:'+side]==='yes')sidewalkSides.push(side);
  }
  return {kind,tags,walk,cycle,lanes,width,sourceWidth,widthBasis:sourceWidth?'OSM width':lanes?'OSM lanes × 3.05 m + 0.5 m display allowance':'road-class display width',oneway,reverse:tags.oneway==='-1',forward,backward,markedCrossing,crossing,cycleLanes,sidewalkSides,layer:String(tags.layer??'0'),junction:tags.junction==='roundabout',surfaceVisible:kind!=='construction'&&tags.tunnel!=='yes'&&!(Number(tags.layer)<0),markingsAllowed:kind!=='construction'&&tags.lane_markings!=='no'&&tags.tunnel!=='yes',surface:tags.surface};
}

/** Convert coordinates into owned display records; retain source identity. */
export function buildStreetRecords(roads,roadTags,project,{endpointSeamTargets=ENDPOINT_BEVEL_ALLOWLIST}={}) {
  const records=[],nodes=new Map(),tagsById=roadTags?.tags_by_source_id??{};
  for(const feature of roads?.features??[]){
    const properties=feature.properties??{},id=String(properties.source_id??feature.id??''),profile=roadDisplayProfile(properties,tagsById[id]);
    for(const [chainIndex,coordinates] of chains(feature.geometry).entries()){
      if(!Array.isArray(coordinates)||coordinates.length<2||coordinates.some(p=>!validPoint(p)))continue;
      const points=coordinates.map(p=>project(p)).filter(validPoint),segments=[];let length=0;
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],d=Math.hypot(b[0]-a[0],b[1]-a[1]);if(d<.025)continue;
        const segment={a,b,length:d,start:length,dx:(b[0]-a[0])/d,dz:(b[1]-a[1])/d,index:i-1};
        length+=d;segments.push(segment);
        if(profile.surfaceVisible&&!profile.walk&&!profile.cycle){for(const [point,dx,dz] of [[a,segment.dx,segment.dz],[b,-segment.dx,-segment.dz]]){
          const key=pointKey(point)+'|'+profile.layer,entry=nodes.get(key)??{point,width:0,arms:[]};
          if(!entry.arms.some(v=>v[0]*dx+v[1]*dz>.98))entry.arms.push([dx,dz]);
          entry.width=Math.max(entry.width,profile.width);entry.incidentCount=(entry.incidentCount??0)+1;nodes.set(key,entry);
        }}
      }
      if(!segments.length)continue;
      records.push({id,chainIndex,profile,points,segments,length,sourceCoordinateCount:coordinates.length});
    }
  }
  for(const road of records)for(const s of road.segments){
    s.trimStart=nodes.get(pointKey(s.a)+'|'+road.profile.layer)?.arms.length>=3?Math.min(s.length/2,(nodes.get(pointKey(s.a)+'|'+road.profile.layer).width/2)+1):0;
    s.trimEnd=nodes.get(pointKey(s.b)+'|'+road.profile.layer)?.arms.length>=3?Math.min(s.length/2,(nodes.get(pointKey(s.b)+'|'+road.profile.layer).width/2)+1):0;
  }
  const endpointTargets=new Map(endpointSeamTargets.map(t=>[t.sourceIds.slice().sort().join('|'),{...t,point:project(t.coordinate),adjacentPoints:Object.fromEntries(Object.entries(t.adjacentCoordinates??{}).map(([id,p])=>[id,project(p)]))}]));
  const targetedSourceIds=new Set(endpointSeamTargets.flatMap(t=>t.sourceIds)),endpointNodes=new Map();
  for(const road of records){
    const p=road.profile;
    // Match the existing asphalt bend fill only. A nearby line, bridge, walk,
    // crossing, cycleway or unpaved surface cannot authorize a new connection.
    if(!targetedSourceIds.has(road.id)||!p.surfaceVisible||p.walk||p.cycle||p.crossing||Number(p.layer)!==0
      ||(p.tags.bridge&&p.tags.bridge!=='no')||(p.tags.tunnel&&p.tags.tunnel!=='no')||(p.tags.level!==undefined&&Number(p.tags.level)!==0)
      ||(p.surface&&!['asphalt','paved'].includes(p.surface)))continue;
    const first=road.segments[0],last=road.segments.at(-1);
    for(const [point,dx,dz,otherPoint] of [[first.a,first.dx,first.dz,first.b],[last.b,-last.dx,-last.dz,last.a]]){
      // Full coordinate equality is required. pointKey is only the existing
      // node index lookup, never a tolerance that snaps two source positions.
      const key=pointKey(point)+'|'+p.layer,node=nodes.get(key);
      if(node?.incidentCount!==2||node.arms.length!==2)continue;
      const ends=endpointNodes.get(key)??[];ends.push({point,dx,dz,otherPoint,width:p.width,id:road.id,chainIndex:road.chainIndex});endpointNodes.set(key,ends);
    }
  }
  const surfaceJoins=[];
  for(const ends of endpointNodes.values()){
    if(ends.length!==2)continue;
    const [a,b]=ends;
    if((a.id===b.id&&a.chainIndex===b.chainIndex)||a.point[0]!==b.point[0]||a.point[1]!==b.point[1])continue;
    const target=endpointTargets.get([a.id,b.id].sort().join('|'));
    if(!target||a.point[0]!==target.point[0]||a.point[1]!==target.point[1]
      ||a.width!==target.widths[a.id]||b.width!==target.widths[b.id])continue;
    // Bind both adjoining source vertices, not only the common endpoint. A
    // changed direction must fail closed rather than generate an unaudited face.
    if([a,b].some(end=>{const p=target.adjacentPoints[end.id];return !p||end.otherPoint[0]!==p[0]||end.otherPoint[1]!==p[1];}))continue;
    const turn=a.dx*b.dz-a.dz*b.dx;if(Math.abs(turn)<.001)continue;
    const side=turn>0?1:-1,[x,z]=a.point;
    surfaceJoins.push({sourceIds:[a.id,b.id],points:[[x,.006,z],
      [x+a.dz*a.width/2*side,.006,z-a.dx*a.width/2*side],
      [x-b.dz*b.width/2*side,.006,z+b.dx*b.width/2*side]]});
  }
  maskGeometricCrossings(records);
  return {records,junctions:[...nodes.values()].filter(n=>n.arms.length>=3),surfaceJoins};
}

// Runtime simplification may remove an internal shared node. Suppress paint
// where two displayed at-grade source motor-road centre lines geometrically
// cross, without adding a route, junction node or simulated connection.
function maskGeometricCrossings(records){
  const cellSize=180,cells=new Map(),segments=[];
  for(const road of records){const p=road.profile;if(!p.surfaceVisible||p.walk||p.cycle||p.crossing)continue;
    for(const s of road.segments){const item={s,p,id:road.id,index:segments.length};segments.push(item);s.crossingMasks=[];
      for(let x=Math.floor(Math.min(s.a[0],s.b[0])/cellSize);x<=Math.floor(Math.max(s.a[0],s.b[0])/cellSize);x++)for(let z=Math.floor(Math.min(s.a[1],s.b[1])/cellSize);z<=Math.floor(Math.max(s.a[1],s.b[1])/cellSize);z++){const key=x+':'+z,list=cells.get(key)??[];list.push(item);cells.set(key,list);}
    }
  }
  for(const a of segments){const visited=new Set();
    for(let x=Math.floor(Math.min(a.s.a[0],a.s.b[0])/cellSize);x<=Math.floor(Math.max(a.s.a[0],a.s.b[0])/cellSize);x++)for(let z=Math.floor(Math.min(a.s.a[1],a.s.b[1])/cellSize);z<=Math.floor(Math.max(a.s.a[1],a.s.b[1])/cellSize);z++)for(const b of cells.get(x+':'+z)??[]){
      if(b.index<=a.index||visited.has(b.index))continue;visited.add(b.index);
      if(a.id===b.id||a.p.layer!==b.p.layer||Boolean(a.p.tags.bridge&&a.p.tags.bridge!=='no')!==Boolean(b.p.tags.bridge&&b.p.tags.bridge!=='no')||Boolean(a.p.tags.tunnel&&a.p.tags.tunnel!=='no')!==Boolean(b.p.tags.tunnel&&b.p.tags.tunnel!=='no'))continue;
      const cross=a.s.dx*b.s.dz-a.s.dz*b.s.dx;if(Math.abs(cross)<.34)continue;
      const qx=b.s.a[0]-a.s.a[0],qz=b.s.a[1]-a.s.a[1],ta=(qx*b.s.dz-qz*b.s.dx)/cross,tb=(qx*a.s.dz-qz*a.s.dx)/cross;
      if(ta<-.02||ta>a.s.length+.02||tb<-.02||tb>b.s.length+.02)continue;
      for(const [item,t,other] of [[a,ta,b],[b,tb,a]]){const half=Math.min(40,other.p.width/2/Math.abs(cross)+.8);item.s.crossingMasks.push([Math.max(0,t-half),Math.min(item.s.length,t+half)]);}
    }
  }
}
export function streetMarkingIntervals(segment){
  const start=segment.trimStart??0,end=segment.length-(segment.trimEnd??0),masks=(segment.crossingMasks??[]).slice().sort((a,b)=>a[0]-b[0]),intervals=[];let cursor=start;
  for(const [lo,hi] of masks){if(hi<=cursor||lo>=end)continue;if(lo>cursor+.15)intervals.push([cursor,Math.min(lo,end)]);cursor=Math.max(cursor,hi);}
  if(cursor<end-.15)intervals.push([cursor,end]);return intervals;
}

function buffer(){return {positions:[],colors:[],uv:[],paint:[]};}
function quad(out,points,color,paint=null){for(const index of [0,1,2,0,2,3]){const p=points[index];out.positions.push(...p);out.colors.push(color.r,color.g,color.b);out.uv.push(p[0]/4,p[2]/4);out.paint.push(...(paint?[index<2?paint[0]:-paint[0],paint[1]]:[0,-1]));}}
function strip(out,a,b,width,y,color,offset=0,soft=false,sourcedSidewalk=false){
  const length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length<.005||width<=0)return;
  const rasterWidth=soft?width+1.2:width,nx=-(b[1]-a[1])/length,nz=(b[0]-a[0])/length,left=offset+rasterWidth/2,right=offset-rasterWidth/2;
  quad(out,[[a[0]+nx*left,y,a[1]+nz*left],[b[0]+nx*left,y,b[1]+nz*left],[b[0]+nx*right,y,b[1]+nz*right],[a[0]+nx*right,y,a[1]+nz*right]],color,soft?[rasterWidth/2,width/2]:sourcedSidewalk?[width/2,-2-width/2]:null);
}
function joinedSurface(out,segments,index,width,y,color,sourcedSidewalk=false){
  const s=segments[index],previous=segments[index-1];strip(out,s.a,s.b,width,y,color,0,false,sourcedSidewalk);
  if(!previous||Math.hypot(s.a[0]-previous.b[0],s.a[1]-previous.b[1])>.005)return;
  const turn=previous.dx*s.dz-previous.dz*s.dx;if(Math.abs(turn)<.001)return;
  // A bevel fan fills only the outer bend; no folded miter at short or sharp
  // source segments, and no change to the recorded centreline or width.
  const sign=turn>0?-1:1,half=width/2*sign,points=[[s.a[0],y,s.a[1]],[s.a[0]-previous.dz*half,y,s.a[1]+previous.dx*half],[s.a[0]-s.dz*half,y,s.a[1]+s.dx*half]];
  const [a,b,c]=points;if((b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2])<0)points.reverse();
  for(const p of points){out.positions.push(...p);out.colors.push(color.r,color.g,color.b);out.uv.push(p[0]/4,p[2]/4);out.paint.push(0,sourcedSidewalk?-2-width/2:-1);}
}
function endpointSurface(out,points){
  const [a,b,c]=points,order=(b[2]-a[2])*(c[0]-a[0])-(b[0]-a[0])*(c[2]-a[2])<0?[2,1,0]:[0,1,2];
  for(const i of order){const p=points[i];out.positions.push(...p);out.colors.push(palette.asphalt.r,palette.asphalt.g,palette.asphalt.b);out.uv.push(p[0]/4,p[2]/4);out.paint.push(0,-1);}
}
function curb(out,a,b,width,height,color,offset){
  strip(out,a,b,width,height,color,offset);const length=Math.hypot(b[0]-a[0],b[1]-a[1]);if(length<.005)return;
  const nx=-(b[1]-a[1])/length,nz=(b[0]-a[0])/length,shade=color.clone().multiplyScalar(.7);
  for(const side of [-1,1]){const d=offset+width/2*side,ax=a[0]+nx*d,az=a[1]+nz*d,bx=b[0]+nx*d,bz=b[1]+nz*d;const q=[[ax,.009,az],[bx,.009,bz],[bx,height,bz],[ax,height,az]];if(side<0)q.reverse();quad(out,q,shade);}
}
function part(s,from,to){return [[s.a[0]+s.dx*from,s.a[1]+s.dz*from],[s.a[0]+s.dx*to,s.a[1]+s.dz*to]];}
function geometry(out){const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(out.positions,3));g.setAttribute('color',new T.Float32BufferAttribute(out.colors,3));g.setAttribute('uv',new T.Float32BufferAttribute(out.uv,2));g.setAttribute('paint',new T.Float32BufferAttribute(out.paint,2));g.computeVertexNormals();g.computeBoundingSphere();return g;}
function mineralTexture(){
  const size=128,data=new Uint8Array(size*size*4);let seed=9173;
  for(let i=0;i<size*size;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const v=246+(seed>>>29);data.set([v,v,v,255],i*4);}
  const texture=new T.DataTexture(data,size,size,T.RGBAFormat);texture.colorSpace=T.SRGBColorSpace;texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.generateMipmaps=true;texture.minFilter=T.LinearMipmapLinearFilter;texture.magFilter=T.LinearFilter;texture.needsUpdate=true;texture.name='Illustrative street mineral aggregate';return texture;
}
// Only a source-labelled sidewalk corridor is eligible. No new paved extent,
// curb, sidewalk alignment, source width or simulation connection is inferred.
export function sourceSidewalkMaterialEligible(profile){
  return profile.surfaceVisible && Number(profile.layer)===0
    && !(profile.tags.bridge && profile.tags.bridge!=='no')
    && (profile.tags.level===undefined || Number(profile.tags.level)===0) && profile.kind==='footway' && profile.tags.footway==='sidewalk'
    && !profile.crossing && !['dirt','ground','unpaved','fine_gravel','gravel','sand','grass','earth','mud'].includes(profile.surface);
}
export function installSourceSidewalkMaterial(mat){
  mat.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 paint; varying vec2 vSourceWalk; varying vec2 vSourceWalkWorld;').replace('#include <begin_vertex>','#include <begin_vertex>\nvSourceWalk=paint; vSourceWalkWorld=position.xz;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 vSourceWalk; varying vec2 vSourceWalkWorld;').replace('#include <color_fragment>',`#include <color_fragment>
      // Negative marker reuses the existing surface paint attribute; ordinary
      // roads retain -1 and their complete former material/color behavior.
      if(vSourceWalk.y < -2.2){
        float walkHalf = -vSourceWalk.y - 2.0;
        float walkAA = max(fwidth(vSourceWalk.x), 0.0001);
        float walkEdge = smoothstep(walkHalf-0.10-walkAA, walkHalf-0.018+walkAA, abs(vSourceWalk.x));
        float walkEdgeFade = 1.0-smoothstep(0.12,0.6,walkAA);
        vec2 walkPanel=vSourceWalkWorld/0.9;
        vec2 walkFw=max(fwidth(walkPanel),vec2(0.0001));
        vec2 walkLine=vec2(1.0)-smoothstep(vec2(0.014)-walkFw*.5,vec2(0.014)+walkFw*.5,abs(fract(walkPanel-0.5)-0.5));
        float walkLineFade=1.0-smoothstep(0.12,0.5,max(walkFw.x,walkFw.y));
        float walkSeam=max(walkLine.x,walkLine.y)*walkLineFade;
        diffuseColor.rgb*=1.0-0.22*walkEdge*walkEdgeFade-0.085*walkSeam;
      }`);
  };
  mat.customProgramCacheKey=()=> 'source-sidewalk-surface-v6-candidate';
  mat.userData.displayBasis='Only source footway=sidewalk corridor; illustrative mineral palette, panel joints and in-surface edge shading. No measured paving, raised curb or new infrastructure claim.';
}
function material(color,roughness=1){return new T.MeshStandardMaterial({color,roughness,metalness:0});}
function railColor(service){return service.ref==='5'?palette.rail5:service.ref==='9'?palette.rail9:service.ref==='공항철도'?palette.airport:palette.rail;}
function railSegmentKey(a,b,service){const ka=pointKey(a),kb=pointKey(b);return String(service.ref??service.service_id)+'|'+[ka,kb].sort().join('|');}

// Optional future display provenance only. No rendering owner consumes this table.
// All ranges describe existing emission calls; original buffers/LOD stay unchanged.
const emissionRowsByChunk=new WeakMap(),emissionRowsByOwner=new WeakMap(),emissionReleases=new WeakMap(),emissionTablesByOwner=new WeakMap();
export const STREET_EMISSION_METADATA_VERSION='source-street-emission-ranges-v1';
const STREET_EMISSION_LIMIT=2048; //253,952 packed bytes; optional metadata never grows without bound.
export function streetConcreteMetadataEligible(profile){return sourceSidewalkMaterialEligible(profile)&&streetAtGradeMetadataEligible(profile)&&!profile.surface;}
export function streetAtGradeMetadataEligible(profile){return Number(profile.layer)===0&&!(profile.tags.bridge&&profile.tags.bridge!=='no')&&!(profile.tags.tunnel&&profile.tags.tunnel!=='no')&&(profile.tags.level===undefined||Number(profile.tags.level)===0);}
function recordStreetEmission(owner,out,road,roadIndex,segmentIndex,kind,side,from,to,width,base,top,start){
  const count=out.positions.length/3-start;if(!count)return;const state=emissionRowsByOwner.get(owner);if(!state||state.overflow)return;if(++state.count>STREET_EMISSION_LIMIT){state.overflow=true;return;}
  const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
  for(let i=start*3;i<(start+count)*3;i+=3)for(let axis=0;axis<3;axis++){const n=Math.fround(out.positions[i+axis]);bounds[axis]=Math.min(bounds[axis],n);bounds[axis+3]=Math.max(bounds[axis+3],n);}
  (out.streetEmissionRows??=[]).push({sourceId:road.id,roadIndex,chainIndex:road.chainIndex,segmentIndex,sourceSegmentIndex:road.segments[segmentIndex].index,kind,side,from,to,width,base,top,start,count,bounds});
}
function packStreetEmissions(rows){
  const integerStride=9,scalarStride=11;let integers=new Uint32Array(rows.length*integerStride),scalars=new Float64Array(rows.length*scalarStride),sourceIds=rows.map(r=>r.sourceId),count=rows.length;
  for(let i=0;i<count;i++){const r=rows[i];integers.set([r.kind,r.roadIndex,r.chainIndex,r.segmentIndex,r.sourceSegmentIndex,r.side,r.chunkIndex,r.start,r.count],i*integerStride);scalars.set([r.from,r.to,r.width,r.base,r.top,...r.bounds],i*scalarStride);}
  rows=null;
  const table=Object.freeze({version:STREET_EMISSION_METADATA_VERSION,status:'ready',reason:null,integerStride,scalarStride,get count(){return count;},get released(){return integers===null;},get retainedTypedArrayBytes(){return (integers?.byteLength??0)+(scalars?.byteLength??0);},get retainedSourceIdSlots(){return sourceIds.length;},get(index){
    if(!Number.isInteger(index)||index<0||index>=count)throw RangeError('Street emission metadata index');const a=index*integerStride,b=index*scalarStride,kind=integers[a];
    return Object.freeze({sourceId:sourceIds[index],roadIndex:integers[a+1],chainIndex:integers[a+2],segmentIndex:integers[a+3],sourceSegmentIndex:integers[a+4],kind:kind===1?'sidewalk':'curb',side:integers[a+5]===1?'left':integers[a+5]===2?'right':null,batch:kind===1?'surface':'detail',chunkIndex:integers[a+6],start:integers[a+7],count:integers[a+8],from:scalars[b],to:scalars[b+1],width:scalars[b+2],base:scalars[b+3],top:scalars[b+4],bounds:Object.freeze(Array.from(scalars.subarray(b+5,b+11)))});
  }});emissionReleases.set(table,()=>{integers=null;scalars=null;sourceIds=[];count=0;emissionReleases.delete(table);});return table;
}
function unavailableStreetEmissions(reason){let released=false;const table=Object.freeze({version:STREET_EMISSION_METADATA_VERSION,status:'unavailable',reason,count:0,retainedTypedArrayBytes:0,retainedSourceIdSlots:0,get released(){return released;},get(){throw RangeError('Street emission metadata unavailable');}});emissionReleases.set(table,()=>{released=true;emissionReleases.delete(table);});return table;}
function finishStreetEmissions(owner){const state=emissionRowsByOwner.get(owner);let table;try{table=state.overflow?unavailableStreetEmissions('metadata record budget'):packStreetEmissions(state.rows);}catch(error){table=unavailableStreetEmissions('metadata allocation failed');}finally{emissionRowsByOwner.delete(owner);}emissionTablesByOwner.set(owner,table);owner.streetEmissionMetadata=table;}
function releaseStreetEmissions(owner){const table=emissionTablesByOwner.get(owner);emissionReleases.get(table)?.();emissionTablesByOwner.delete(owner);emissionRowsByOwner.delete(owner);try{if(owner.streetEmissionMetadata===table)owner.streetEmissionMetadata=null;}catch{/* Optional public metadata replacement cannot block original source teardown. */}}

export class TransportStreets {
  constructor(scene,{roads,roadTags,facilities,network,project,endpointSeamTargets=ENDPOINT_BEVEL_ALLOWLIST,sidewalkConcrete=true,junctionSurfaces=true,roadAggregate=true,asphaltMatte=true,magokStreetTrial=true}={}) {
    if(typeof project!=='function')throw Error('TransportStreets requires the existing geographic projection');
    this.project=project;this.scene=scene;this.disposed=false;this.railVisible=false;
    this.group=new T.Group();this.group.name='Source-grounded streets and transport display v5';this.group.userData.displayBasis=TRANSPORT_DISPLAY_BASIS;
    this.surfaceGroup=new T.Group();this.surfaceGroup.name='Road-class, source-lane and dedicated-cycle surfaces';this.detailGroup=new T.Group();this.detailGroup.name='Source-tagged lane and crossing markings';this.entranceGroup=new T.Group();this.entranceGroup.name='Source entrance points with illustrative architecture';this.railGroup=new T.Group();this.railGroup.name='OSM rail X-ray: schematic depth -8 m';this.railGroup.visible=false;
    this.group.add(this.surfaceGroup,this.detailGroup,this.entranceGroup,this.railGroup);scene.add(this.group);
    this.textures=[mineralTexture()];this.surfaceMaterial=material('#ffffff');this.surfaceMaterial.vertexColors=true;this.surfaceMaterial.map=this.textures[0];this.surfaceMaterial.polygonOffset=true;this.surfaceMaterial.polygonOffsetFactor=-1;this.surfaceMaterial.polygonOffsetUnits=-4;installSourceSidewalkMaterial(this.surfaceMaterial);
    this.roadAggregateState=createRoadAggregate(this,{enabled:roadAggregate,asphaltMatte});installRoadAggregateMaterial(this.surfaceMaterial,this.roadAggregateState);
    this.materials=new Set([this.surfaceMaterial]);this.geometries=new Set();
    try{
    reserveSidewalkConcreteMaterial(this);
    this.detailMaterial=material('#ffffff');this.materials.add(this.detailMaterial);this.detailMaterial.vertexColors=true;this.detailMaterial.polygonOffset=true;this.detailMaterial.polygonOffsetFactor=-4;this.detailMaterial.polygonOffsetUnits=-12;
    // Wider raster support plus derivative coverage keeps the physical paint
    // width while preventing thin stripes from blinking between pixel samples.
    this.detailMaterial.transparent=true;this.detailMaterial.depthWrite=false;
    this.detailMaterial.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 paint; varying vec2 vStreetPaint;').replace('#include <begin_vertex>','#include <begin_vertex>\nvStreetPaint=paint;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 vStreetPaint;').replace('#include <alphatest_fragment>',`if(vStreetPaint.y < -2.5){float slab=fract(vStreetPaint.x/.9);float edge=min(slab,1.-slab);float fw=max(fwidth(vStreetPaint.x/.9),.0001);float fade=1.-smoothstep(.10,.45,fw);float joint=(1.-smoothstep(.007-fw*.5,.007+fw*.5,edge))*fade;diffuseColor.rgb*=1.-.30*joint;}
if(vStreetPaint.y>0.0){
        float footprint=max(fwidth(vStreetPaint.x),0.0001);
        float low=max(-vStreetPaint.y,vStreetPaint.x-footprint*.5);
        float high=min(vStreetPaint.y,vStreetPaint.x+footprint*.5);
        float coverage=clamp((high-low)/footprint,0.0,1.0);
        diffuseColor.a*=coverage;
        if(diffuseColor.a<.002)discard;
      }
#include <alphatest_fragment>`);
    };this.detailMaterial.customProgramCacheKey=()=> 'source-street-paint-aa-v5';

    this.surfaceChunks=[];this.detailChunks=[];
    const prepared=buildStreetRecords(roads,roadTags,project,{endpointSeamTargets});this.roads=prepared.records;this.junctions=prepared.junctions;this.surfaceJoins=prepared.surfaceJoins;this.magokStreetTrial=magokStreetTrial===true&&magokStreetGuard(this.roads,streetMarkingIntervals);
    this.facilities=(facilities?.features??[]).filter(f=>f.properties?.kind==='subway_entrance'&&f.geometry?.type==='Point'&&validPoint(f.geometry.coordinates)).map(f=>({id:String(f.properties.id??f.id),properties:f.properties,coordinate:[...f.geometry.coordinates],point:project(f.geometry.coordinates)}));
    this.counts={hiddenSurfaceRoads:new Set(this.roads.filter(r=>!r.profile.surfaceVisible).map(r=>r.id)).size,roadFeatures:roads?.features?.length??0,roadChains:this.roads.length,sourceLaneRoads:0,sourceWidthRoads:0,sourceCycleways:0,sourceCycleLanes:0,markedCrossings:0,entrancePoints:this.facilities.length,junctions:this.junctions.length,endpointSurfaceJoins:this.surfaceJoins.length,railEdges:0,railSegments:0,invalidRailEdges:0};
    this.buildRoads({junctionSurfaces});configureRoadAggregate(this.roadAggregateState,this.junctionSurfaceReport,this.surfaceBatch?.mesh.geometry);this.sidewalkPresentationEnabled=true;this.prepareEntrances();this.setNetwork(network);
    this.setSidewalkConcretePresentation(sidewalkConcrete!==false);
    }catch(error){this.dispose();throw error;}
  }
  bucket(map,point){const key=Math.floor(point[0]/300)+':'+Math.floor(point[1]/300);let b=map.get(key);if(!b){b=buffer();map.set(key,b);}return b;}
  buildRoads({junctionSurfaces=true}={}){
    emissionRowsByOwner.set(this,{rows:[],count:0,overflow:false});
    const surfaces=new Map(),details=new Map(),seen=new Set();
    const junctionPatches=prepareJunctionSurfacePatches(this.roads,(road,index)=>{const out=buffer();joinedSurface(out,road.segments,index,road.profile.width,.006,palette.asphalt);return out;},{enabled:junctionSurfaces});
    this.junctionSurfaceReport=junctionPatches.report;
    for(const [roadIndex,road] of this.roads.entries()){
      const p=road.profile;
      if(!seen.has(road.id)){seen.add(road.id);if(p.lanes)this.counts.sourceLaneRoads++;if(p.sourceWidth)this.counts.sourceWidthRoads++;if(p.cycle)this.counts.sourceCycleways++;if(p.cycleLanes.length)this.counts.sourceCycleLanes++;if(p.markedCrossing)this.counts.markedCrossings++;}
      if(!p.surfaceVisible)continue;
      const sourcedSidewalk=sourceSidewalkMaterialEligible(p);
      const color=parkPathSurfaceColor(p,(sourcedSidewalk?palette.sidewalk:p.kind==='construction'?palette.construction:p.cycle?palette.cycle:['dirt','ground','unpaved','fine_gravel'].includes(p.surface)?palette.dirt:p.walk?palette.walk:palette.asphalt),road);
      for(const [segmentIndex,s] of road.segments.entries()){
        const midpoint=[(s.a[0]+s.b[0])/2,(s.a[1]+s.b[1])/2],out=this.bucket(surfaces,midpoint),ink=this.bucket(details,midpoint);
        // The centre line itself never moves. All transverse sizes are display
        // widths whose basis is carried in each road profile.
        const surfaceStart=out.positions.length/3;
        if(!p.crossing){joinedSurface(out,road.segments,segmentIndex,p.width,p.walk?.01:p.cycle?.009:.006,color,sourcedSidewalk);junctionPatches.apply(road,segmentIndex,out,surfaceStart);markAsphaltRole(out,surfaceStart,p);}
        if(streetConcreteMetadataEligible(p))recordStreetEmission(this,out,road,roadIndex,segmentIndex,1,0,0,s.length,p.width,.01,.01,surfaceStart);
        for(const [start,end] of streetMarkingIntervals(s)){
        if(end-start<.15)continue;
        const [a,b]=part(s,start,end);
        if(!p.walk&&!p.cycle&&!p.crossing){
          // Fine road edges define the asphalt without inventing a sidewalk.
          for(const side of [-1,1])strip(ink,a,b,.11,.03,palette.edge,side*(p.width/2-.08),true);
          for(const side of p.sidewalkSides){const sign=side==='left'?1:-1,curbStart=ink.positions.length/3;if(!emitMagokCurb({enabled:this.magokStreetTrial,out:ink,road,segmentIndex,s,start,end,side,color:palette.curb,curb,part,quad}))curb(ink,a,b,.25,.09,palette.curb,sign*(p.width/2-.125));if(streetAtGradeMetadataEligible(p))recordStreetEmission(this,ink,road,roadIndex,segmentIndex,2,side==='left'?1:2,start,end,.25,.009,.09,curbStart);}
          if(p.lanes&&p.lanes>1&&p.markingsAllowed&&!p.junction){
            const laneWidth=p.width/p.lanes;
            for(let lane=1;lane<p.lanes;lane++){
              const offset=-p.width/2+lane*laneWidth;
              // Yellow divider only where explicit directional counts identify
              // a two-way division. Unknown direction gets neutral white paint.
              const divider=!p.oneway&&p.forward&&p.backward&&p.forward+p.backward===p.lanes&&lane===p.backward;
              if(divider){for(const delta of [-.12,.12])strip(ink,a,b,.085,.034,palette.yellow,offset+delta,true);}
              else this.dashes(ink,s,start,end,.16,.034,palette.white,offset,4,10);
            }
          }
          for(const side of p.cycleLanes){const sign=side==='left'?1:-1,width=Math.min(1.25,p.width*.18),offset=sign*(p.width/2-width/2-.18);strip(out,a,b,width,.024,palette.cycle,offset);this.dashes(ink,s,start,end,.09,.037,palette.white,offset-sign*width/2,2,4);}
        }else if(p.cycle&&!p.crossing){
          for(const sign of [-1,1])strip(ink,a,b,.085,.041,palette.white,sign*(p.width/2-.12),true);
          if(p.tags.oneway==='no'&&p.width>=2.5)this.dashes(ink,s,start,end,.07,.042,palette.white,0,1.4,5);
          this.cycleStencils(ink,s,p.width);
        }
        if(p.markedCrossing){
          // The source crossing line is the direction the pedestrian travels.
          // Paint alternates along that line, never at guessed intersections.
          const width=Math.min(5,Math.max(2.2,p.sourceWidth??2.8));
          this.dashes(ink,s,0,s.length,width,.048,palette.white,0,.52,1.05);
          if(p.tags.tactile_paving==='yes')for(const d of [0,s.length]){const [ta,tb]=part(s,Math.max(0,d-.35),Math.min(s.length,d+.35));strip(ink,ta,tb,width,.047,palette.yellow);}
        }
        if(p.kind==='steps')this.dashes(ink,s,0,s.length,p.width,.041,palette.edge,0,.075,.33);
        }
      }
    }
    for(const join of this.surfaceJoins){const p=join.points[0],out=this.bucket(surfaces,[p[0],p[2]]),start=out.positions.length/3;endpointSurface(out,join.points);
      // Existing allowlisted bevels inherit role only when BOTH original source
      // records satisfy the same asphalt predicate. Coordinates remain exact.
      const sources=join.sourceIds.map(id=>this.roads.filter(r=>r.id===id));
      if(sources.every(rows=>rows.length>0&&rows.every(r=>asphaltRoleForProfile(r.profile))))
        (out.asphaltRoleRanges??=[]).push([start,out.positions.length/3-start]);
    }
    for(const out of surfaces.values()){
      this.addChunk(out,this.surfaceGroup,this.surfaceChunks,this.surfaceMaterial,'Source road surface chunk');
    }
    for(const out of details.values())this.addChunk(out,this.detailGroup,this.detailChunks,this.detailMaterial,'Source-tagged street detail chunk');
    this.surfaceBatch=this.makeBatch(this.surfaceChunks,this.surfaceGroup,this.surfaceMaterial,'Spatially indexed source road surfaces');
    this.detailBatch=this.makeBatch(this.detailChunks,this.detailGroup,this.detailMaterial,'Spatially indexed source road markings');
    finishStreetEmissions(this);
    prepareSidewalkConcreteSemantics(this);
    this.group.userData.sourceCounts={...this.counts};
  }
  dashes(out,s,start,end,width,y,color,offset,dash,gap){
    const first=Math.floor((s.start+start)/gap)*gap;
    for(let position=first;position<s.start+end;position+=gap){
      const lo=Math.max(start,position-s.start),hi=Math.min(end,position+dash-s.start);if(hi>lo){const [a,b]=part(s,lo,hi);strip(out,a,b,width,y,color,offset,width<=.2);}
    }
  }
  cycleStencils(out,s,width){
    if(width<1.5)return;const every=42;
    for(let at=Math.ceil((s.start+3)/every)*every-s.start;at<s.length-3;at+=every){
      const center=part(s,at,at)[0],scale=Math.min(1,width/2.7),map=(x,z)=>[center[0]+s.dx*x*scale-s.dz*z*scale,center[1]+s.dz*x*scale+s.dx*z*scale];
      const line=(a,b,w=.065)=>strip(out,map(...a),map(...b),w*scale,.046,palette.white);
      for(const x of [-.58,.58])for(let j=0;j<12;j++){const a=j*Math.PI/6,b=(j+1)*Math.PI/6;line([x+.32*Math.cos(a),.32*Math.sin(a)],[x+.32*Math.cos(b),.32*Math.sin(b)],.045);}
      for(const [a,b] of [[[-.58,0],[-.17,.45]],[[-.17,.45],[.1,0]],[[.1,0],[-.58,0]],[[-.17,.45],[.45,.45]],[[.45,.45],[.1,0]],[[.45,.45],[.58,0]],[[.45,.45],[.43,.65]],[[.25,.65],[.57,.65]],[[-.29,.55],[-.02,.55]]])line(a,b);
    }
  }
  addChunk(out,group,list,mat,name){
    if(!out.positions.length)return null;const g=geometry(out);if(mat===this.surfaceMaterial)attachAsphaltRole(g,out);this.geometries.add(g);const mesh=new T.Mesh(g,mat);mesh.name=name;mesh.receiveShadow=true;mesh.castShadow=false;if(out.streetEmissionRows)emissionRowsByChunk.set(mesh,out.streetEmissionRows);group.add(mesh);list.push(mesh);return mesh;
  }
  // One draw per material, while an owned index buffer selects only nearby
  // source chunks. LOD never allocates or drops source road coordinates.
  makeBatch(chunks,group,mat,name){
    if(!chunks.length)return null;
    const total=chunks.reduce((n,m)=>n+m.geometry.attributes.position.count,0),g=new T.BufferGeometry();
    for(const key of ['position','normal','color','uv',...((mat===this.detailMaterial||mat===this.surfaceMaterial)?['paint']:[]),...(mat===this.surfaceMaterial?['asphaltRole']:[])]){
      const size=key==='asphaltRole'?1:key==='uv'||key==='paint'?2:3,array=key==='asphaltRole'?new Uint8Array(total):new Float32Array(total*size);let offset=0;
      for(const m of chunks){array.set(m.geometry.attributes[key].array,offset);offset+=m.geometry.attributes[key].array.length;}
      g.setAttribute(key,new T.BufferAttribute(array,size));
    }
    const indices=new Uint32Array(total);for(let i=0;i<total;i++)indices[i]=i;
    g.setIndex(new T.BufferAttribute(indices,1).setUsage(T.DynamicDrawUsage));g.computeBoundingSphere();this.geometries.add(g);
    let offset=0;
    for(const [chunkIndex,chunk] of chunks.entries()){const source=chunk.geometry;for(const row of emissionRowsByChunk.get(chunk)??[])emissionRowsByOwner.get(this)?.rows.push({...row,start:offset+row.start,chunkIndex});emissionRowsByChunk.delete(chunk);chunk.userData.batchStart=offset;chunk.userData.batchCount=source.attributes.position.count;offset+=chunk.userData.batchCount;chunk.userData.bounds=source.boundingSphere.clone();chunk.removeFromParent();this.geometries.delete(source);source.dispose();chunk.geometry=null;}
    const mesh=new T.Mesh(g,mat);mesh.name=name;mesh.receiveShadow=true;mesh.frustumCulled=false;group.add(mesh);
    return {mesh,chunks,total,signature:null};
  }
  selectBatch(batch,predicate){
    if(!batch)return;const selected=[];for(let i=0;i<batch.chunks.length;i++){const c=batch.chunks[i];c.visible=predicate(c);if(c.visible)selected.push(i);}
    const signature=selected.join(',');if(batch.signature===signature)return;batch.signature=signature;
    const attribute=batch.mesh.geometry.index;let cursor=0;
    for(const i of selected){const c=batch.chunks[i];for(let j=0;j<c.userData.batchCount;j++)attribute.array[cursor++]=c.userData.batchStart+j;}
    attribute.clearUpdateRanges();if(cursor)attribute.addUpdateRange(0,cursor);attribute.needsUpdate=true;batch.mesh.geometry.setDrawRange(0,cursor);batch.mesh.visible=cursor>0;
  }
  prepareEntrances(){
    this.entranceMeshes=new Map();this.entranceGeometry=new T.BoxGeometry(1,1,1);this.geometries.add(this.entranceGeometry);
    const specs=[['stone','#aebbb3',1],['metal','#526a6b',.52],['glass','#7fa6a4',.3],['line','#ffffff',.6],['dark','#243d44',1]];
    for(const [name,color,roughness] of specs){const mat=material(color,roughness);this.materials.add(mat);const mesh=new T.InstancedMesh(this.entranceGeometry,mat,1600);mesh.count=0;mesh.frustumCulled=false;mesh.name='Illustrative entrance '+name;mesh.receiveShadow=true;mesh.castShadow=false;this.entranceGroup.add(mesh);this.entranceMeshes.set(name,mesh);}
    this.matrix=new T.Matrix4();this.position=new T.Vector3();this.quaternion=new T.Quaternion();this.scale=new T.Vector3();this.axis=new T.Vector3(0,1,0);
    this.facilities.forEach(f=>{
      let nearest=null,distance=Infinity;
      for(const road of this.roads)for(const s of road.segments){const t=clamp(((f.point[0]-s.a[0])*s.dx+(f.point[1]-s.a[1])*s.dz)/s.length,0,1),d=Math.hypot(f.point[0]-s.a[0]-s.dx*s.length*t,f.point[1]-s.a[1]-s.dz*s.length*t);if(d<distance){distance=d;nearest=s;}}
      f.angle=nearest&&distance<50?Math.atan2(-nearest.dz,nearest.dx):0;
      f.orientationBasis=nearest&&distance<50?'illustrative orientation from nearby source path':'illustrative default orientation';
    });
  }
  entranceBox(kind,f,x,y,z,width,height,depth,color){
    const mesh=this.entranceMeshes.get(kind),index=mesh.count;if(index>=mesh.instanceMatrix.count)return;
    const c=Math.cos(f.angle),s=Math.sin(f.angle);
    this.position.set(f.point[0]+c*x+s*z,y,f.point[1]-s*x+c*z);this.quaternion.setFromAxisAngle(this.axis,f.angle);this.scale.set(width,height,depth);this.matrix.compose(this.position,this.quaternion,this.scale);mesh.setMatrixAt(index,this.matrix);if(kind==='line')mesh.setColorAt(index,color??palette.rail);mesh.count++;
  }
  updateEntrances(target,radius,limit){
    for(const mesh of this.entranceMeshes.values())mesh.count=0;
    const nearby=this.facilities.map(f=>({f,distance:Math.hypot(f.point[0]-target.x,f.point[1]-target.z)})).filter(f=>f.distance<radius).sort((a,b)=>a.distance-b.distance||a.f.id.localeCompare(b.f.id)).slice(0,limit);
    for(const {f} of nearby){
      const line=this.entranceLineColor(f),b=(...args)=>this.entranceBox(args[0],f,...args.slice(1));
      b('stone',0,.045,0,4.8,.09,2.3);b('dark',0,.102,0,3.9,.02,1.65);
      // Recessed-looking stair inset stays above the unmodified source ground;
      // it does not claim a measured subterranean passage or connect to tracks.
      for(let i=0;i<8;i++)b('stone',-1.5+i*.43,.11+i*.012,0,.08,.025,1.55);
      for(const z of [-1,1]){b('glass',0,.7,z,4.5,1.08,.07);b('metal',0,1.27,z,4.6,.06,.06);for(const x of [-2,2])b('metal',x,1.28,z,.065,2.55,.065);}
      b('metal',0,2.58,0,4.7,.12,2.4);b('glass',0,2.65,0,4.55,.06,2.3);b('line',0,2.48,1.22,4.6,.2,.09,line);
      b('metal',-2.55,1.65,0,.13,3.3,.13);b('line',-2.55,3.05,0,.9,.62,.14,line);b('dark',-2.55,3.05,.09,.55,.32,.06);
    }
    for(const mesh of this.entranceMeshes.values()){mesh.instanceMatrix.needsUpdate=true;if(mesh.instanceColor)mesh.instanceColor.needsUpdate=true;}
    this.visibleEntrances=nearby.length;
  }
  entranceLineColor(f){
    const ids=new Set([...(f.properties.model_stop_ids??[]),...(f.properties.related_model_stop_ids??[])].map(String));
    const service=(this.network?.services??[]).find(s=>RAIL_MODES.has(s.mode)&&(s.stop_order??[]).some(id=>ids.has(String(id))));return service?railColor(service):palette.rail;
  }
  setNetwork(network){
    if(this.disposed||this.network===network)return false;this.network=network;this.detailKey=null;
    this.railBatch=null;const oldGeometry=new Set(),oldMaterials=new Set(this.railMaterial?[this.railMaterial]:[]);this.railGroup.traverse(o=>{if(o.geometry)oldGeometry.add(o.geometry);if(o.material)oldMaterials.add(o.material);});this.railGroup.clear();
    for(const g of oldGeometry){g.dispose();this.geometries.delete(g);}for(const m of oldMaterials){m.dispose();this.materials.delete(m);}
    this.railChunks=[];this.counts.railEdges=0;this.counts.railSegments=0;this.counts.invalidRailEdges=0;
    const services=new Map((network?.services??[]).filter(s=>RAIL_MODES.has(s.mode)).map(s=>[String(s.service_id),s])),seen=new Set(),buckets=new Map();
    for(const edge of network?.edges??[]){
      const service=services.get(String(edge.service_id));if(!service)continue;
      if(edge.geometry_status!==EDGE_STATUS||edge.geometry?.type!=='LineString'||edge.geometry.coordinates.length<2||edge.geometry.coordinates.some(p=>!validPoint(p))){this.counts.invalidRailEdges++;continue;}
      this.counts.railEdges++;const points=edge.geometry.coordinates.map(this.project),color=railColor(service);
      for(let i=1;i<points.length;i++){
        const a=points[i-1],b=points[i],key=railSegmentKey(a,b,service);if(seen.has(key))continue;seen.add(key);this.counts.railSegments++;
        const out=this.bucket(buckets,[(a[0]+b[0])/2,(a[1]+b[1])/2]);
        // A schematic track section, not another inferred geographic route.
        // All rails share this accepted source centreline; transverse offsets
        // and ballast width are explanatory display dimensions only.
        strip(out,a,b,3.1,-8,palette.asphalt);
        strip(out,a,b,.48,-7.985,color);
        for(const offset of [-.72,.72])strip(out,a,b,.12,-7.98,palette.white,offset);
      }
    }
    const mat=new T.MeshBasicMaterial({color:'#ffffff',vertexColors:true,transparent:true,opacity:.8,depthTest:false,depthWrite:false,side:T.DoubleSide,toneMapped:false});this.materials.add(mat);this.railMaterial=mat;
    for(const out of buckets.values())this.addChunk(out,this.railGroup,this.railChunks,mat,'Accepted source rail alignment at schematic depth');
    this.railBatch=this.makeBatch(this.railChunks,this.railGroup,mat,'Accepted source rail alignments at schematic depth');if(this.railBatch){this.railBatch.mesh.renderOrder=7;this.railBatch.mesh.receiveShadow=false;}
    this.railGroup.userData={displayBasis:TRANSPORT_DISPLAY_BASIS.rail,sourceEdges:this.counts.railEdges,symbolicDepth:-8,depthMeasured:false,sourceCoordinatesUnchanged:true};
    this.group.userData.sourceCounts={...this.counts};return true;
  }
  setSidewalkPresentation(enabled=true){
    if(this.disposed)return false;enabled=Boolean(enabled);
    if(this.sidewalkPresentationEnabled===enabled)return true;
    if(!beforeNativeSidewalkPresentation(this))return false;
    try{
    const g=this.surfaceBatch?.mesh.geometry,paint=g?.attributes.paint,c=g?.attributes.color;
    if(c&&paint){const shade=enabled?palette.sidewalk:palette.walk;for(let i=0;i<paint.count;i++)if(paint.getY(i)<-2.2)c.setXYZ(i,shade.r,shade.g,shade.b);c.needsUpdate=true;}
    if(enabled)installSourceSidewalkMaterial(this.surfaceMaterial);
    else {this.surfaceMaterial.onBeforeCompile=()=>{};this.surfaceMaterial.customProgramCacheKey=()=> 'source-sidewalk-baseline-v5';}
    installRoadAggregateMaterial(this.surfaceMaterial,this.roadAggregateState);
    this.surfaceMaterial.needsUpdate=true;this.sidewalkPresentationEnabled=enabled;afterNativeSidewalkPresentation(this);return true;
    }catch(error){abortNativeSidewalkPresentation(this,error);throw error;}
  }
  setSidewalkConcretePresentation(enabled,strength=1){return setSidewalkConcretePresentation(this,enabled,strength);}
  get roadAggregateReport(){return roadAggregateReport(this.roadAggregateState);}
  get sidewalkConcreteReport(){return sidewalkConcreteReport(this);}
  inspectSidewalkConcretePresentation(){return inspectSidewalkConcretePresentation(this);}
  setRailVisible(value){if(this.disposed)return false;this.railVisible=Boolean(value);this.railGroup.visible=this.railVisible;return this.railVisible;}
  update({camera,target,quality='balanced',railVisible=this.railVisible,filters,network=this.network}={}){
    if(this.disposed||!camera||!target)return;updateRoadAggregate(this.roadAggregateState,this.surfaceBatch?.mesh.geometry);if(!preflightSidewalkConcretePresentation(this))return;this.setNetwork(network);this.setRailVisible(railVisible);
    const position=camera.position??camera,distance=position.distanceTo?position.distanceTo(target):Math.hypot(position.x-target.x,position.y-target.y,position.z-target.z),key=typeof quality==='string'?quality:quality.key??'balanced',light=key==='light',high=key==='high',overview=distance>1400;
    const visible=(m,radius)=>{const sphere=m.userData.bounds;return Math.hypot(sphere.center.x-target.x,sphere.center.z-target.z)<radius+sphere.radius;};
    this.selectBatch(this.surfaceBatch,m=>overview||visible(m,Math.max(350,distance*2.25)));
    const detailRadius=light?180:high?560:380;this.detailGroup.visible=!overview&&distance<1000;
    this.selectBatch(this.detailBatch,m=>this.detailGroup.visible&&visible(m,Math.min(detailRadius,Math.max(160,distance*1.5))));
    this.entranceGroup.visible=distance<(light?320:600)&&(!filters||filters.has('subway_entrance'));
    const entranceRadius=light?130:high?300:210,detailKey=[Math.floor(target.x/18),Math.floor(target.z/18),key,this.entranceGroup.visible].join(':');
    if(detailKey!==this.detailKey){this.detailKey=detailKey;if(this.entranceGroup.visible)this.updateEntrances(target,entranceRadius,light?8:high?24:16);}
    this.selectBatch(this.railBatch,m=>this.railVisible&&visible(m,Math.max(800,distance*2)));
    this.lastQuality=key;this.lastDistance=distance;
    updateSidewalkConcretePresentation(this,target);
  }
  get stats(){let drawCalls=0,triangles=0;this.group.traverseVisible(o=>{if(o.isMesh&&(o.count===undefined||o.count>0)){drawCalls++;const available=o.geometry.index?.count??o.geometry.attributes.position.count,vertices=Math.min(available,o.geometry.drawRange.count);triangles+=vertices/3*(o.isInstancedMesh?o.count:1);}});let geometryBytes=0;for(const g of this.geometries){for(const a of Object.values(g.attributes))geometryBytes+=a.array.byteLength;geometryBytes+=g.index?.array.byteLength??0;}for(const m of this.entranceMeshes.values())geometryBytes+=m.instanceMatrix.array.byteLength+(m.instanceColor?.array.byteLength??0);return {...this.counts,drawCalls,triangles,geometryBytes,textureBytes:this.textures.reduce((n,t)=>n+(t.image?.data?.byteLength??0),0),visibleSurfaceChunks:this.surfaceChunks.filter(m=>m.visible).length,visibleDetailChunks:this.detailGroup.visible?this.detailChunks.filter(m=>m.visible).length:0,visibleEntrances:this.entranceGroup.visible?this.visibleEntrances??0:0,railVisible:this.railVisible,quality:this.lastQuality??'balanced',disposed:this.disposed,displayBasis:TRANSPORT_DISPLAY_BASIS.version};}
  dispose(){
    if(this.disposed)return;if(!beforeSidewalkConcreteSourceDispose(this))return;this.disposed=true;releaseRoadAggregate(this.roadAggregateState);releaseStreetEmissions(this);this.group.removeFromParent();
    this.group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});
    for(const g of this.geometries??[])g.dispose();for(const m of this.materials??[])m.dispose();for(const t of this.textures??[])t.dispose();
    this.geometries?.clear();this.materials?.clear();this.textures=[];this.group.clear();this.roads=[];this.facilities=[];this.junctions=[];this.surfaceJoins=[];this.surfaceChunks=[];this.detailChunks=[];this.railChunks=[];this.entranceMeshes?.clear();this.network=null;
  }
}
