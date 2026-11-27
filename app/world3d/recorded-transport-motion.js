/** Stateless vehicle articulation from authoritative recorded paths/times.
 * Presentation only: never changes root coordinates, heading, mode or the clock.
 */
import {phaseGeometry,transportPhaseAtTime} from './living-state.js';
export const BICYCLE_DISMOUNT_SECONDS=2;
export const BICYCLE_PEDAL_RADIANS_PER_SECOND=4.8;
const bicycle=mode=>String(mode).includes('bicycle');
const lengths=new WeakMap();
function pathLength(geometry,project){
 if(!geometry?.coordinates?.length)return 0;
 let cache=lengths.get(geometry);if(!cache){cache=new Map();lengths.set(geometry,cache);}if(cache.has(project))return cache.get(project);
 const points=geometry.coordinates.map(project);let total=0;for(let i=1;i<points.length;i++)total+=Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]);cache.set(project,total);return total;
}
function phases(segment){
 if(segment.travel_phases?.length)return segment.travel_phases.map(part=>({part,start:part.start_offset_minutes,end:part.end_offset_minutes,minutes:part.minutes??part.end_offset_minutes-part.start_offset_minutes,mode:part.mode,geometry:phaseGeometry(segment,part)}));
 // Legacy results use the same connector/wait/ride timing as livingState.
 const before=(segment.snap_distances_m?.[0]??0)/75,after=(segment.snap_distances_m?.[1]??0)/75,wait=segment.wait_minutes??0,ride=Math.max(.001,segment.minutes-before-after-wait),items=[];
 if(before>0)items.push({start:0,end:before,minutes:before,mode:'walk',geometry:segment.connector_geometries?.[0]});
 if(wait>0)items.push({start:before,end:before+wait,minutes:wait,mode:'wait'});
 items.push({start:before+wait,end:before+wait+ride,minutes:ride,mode:segment.mode,geometry:segment.geometry});
 if(after>0)items.push({start:before+wait+ride,end:before+wait+ride+after,minutes:after,mode:'walk',geometry:segment.connector_geometries?.[1]});return items;
}
export function recordedTransportMotion(actor,time,project){
 const segment=actor?.segment;if(!segment||!Number.isFinite(time)||!['car','public_transport','shared_bicycle','private_bicycle'].includes(segment.mode))return null;
 if(actor.mode==='walk'&&!actor.carryingBicycle)return null;
 const parts=phases(segment),offset=time-segment.start_time,isBicycle=bicycle(segment.mode);let wheelDistance=0,pedalingSeconds=0,current=-1;
 for(let i=0;i<parts.length;i++){
  const p=parts[i],fraction=p.minutes>0?Math.max(0,Math.min(1,(offset-p.start)/p.minutes)):0,travels=p.mode!=='wait'&&(isBicycle||p.mode===segment.mode);
  if(travels)wheelDistance+=pathLength(p.geometry,project)*fraction;
  if(isBicycle&&bicycle(p.mode))pedalingSeconds+=Math.max(0,Math.min(p.minutes,offset-p.start))*60;
  if(p.start<=offset&&p.end>offset)current=i;
 }
 const recordedPhases=Boolean(segment.travel_phases?.length);
 if(recordedPhases){const phase=transportPhaseAtTime(segment,time);current=parts.findIndex(p=>p.part===phase);}
 let dismount=null;
 if(isBicycle&&actor.mode==='walk'&&actor.carryingBicycle&&current>0&&bicycle(parts[current-1].mode)){
  const p=parts[current],boundary=segment.start_time+p.start,elapsed=(recordedPhases?time-boundary:offset-p.start)*60,duration=Math.min(BICYCLE_DISMOUNT_SECONDS,(p.end-p.start)*60);
  const inside=recordedPhases?time>=boundary&&time<Math.min(segment.start_time+p.end,boundary+duration/60):elapsed>=0&&elapsed<duration;
  if(inside&&duration>0)dismount={source:'recorded_bicycle_egress_boundary',boundary_minutes:boundary,elapsed_seconds:elapsed,duration_seconds:duration,progress:elapsed/duration};
 }
 return {source:'recorded_transport_path_distance',wheelDistance_m:wheelDistance,pedalPhase:pedalingSeconds*BICYCLE_PEDAL_RADIANS_PER_SECOND,dismount};
}
