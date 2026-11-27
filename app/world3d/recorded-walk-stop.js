/** Read-only pose metadata derived from the current result, never frame history.
 * Result coordinates, event times and travel modes remain authoritative.
 */
import {livingState,phaseGeometry} from './living-state.js';
export const WALK_STOP_SECONDS=.38;
const moving=a=>a&&(a.phase==='moving'||a.phase==='access_walk')&&a.mode==='walk';
const paths=new WeakMap();
function timedPath(actor,time){
 const segment=actor.segment,part=actor.travelPhase;if(!segment)return null;
 if(part)return {geometry:phaseGeometry(segment,part),start:segment.start_time+part.start_offset_minutes,minutes:part.minutes??(part.end_offset_minutes-part.start_offset_minutes)};
 const before=(segment.snap_distances_m?.[0]??0)/75,after=(segment.snap_distances_m?.[1]??0)/75,wait=segment.wait_minutes??0,ride=Math.max(.001,segment.minutes-before-after-wait),offset=time-segment.start_time;
 if(offset<before&&segment.connector_geometries?.[0])return {geometry:segment.connector_geometries[0],start:segment.start_time,minutes:before};
 if(offset>before+wait+ride&&segment.connector_geometries?.[1])return {geometry:segment.connector_geometries[1],start:segment.start_time+before+wait+ride,minutes:after};
 return {geometry:segment.geometry,start:segment.start_time+before+wait,minutes:ride};
}
function pathInfo(geometry,project){
 if(!geometry?.coordinates?.length)return null;
 let byProject=paths.get(geometry);if(!byProject){byProject=new Map();paths.set(geometry,byProject);}if(byProject.has(project))return byProject.get(project);
 const points=geometry.coordinates.map(project),distances=[0];for(let i=1;i<points.length;i++)distances.push(distances[i-1]+Math.hypot(points[i][0]-points[i-1][0],points[i][1]-points[i-1][1]));
 const info={points,distances,total:distances.at(-1)};byProject.set(project,info);return info;
}
/** Uses the same polyline/time contract as livingState, avoiding a look-ahead
 * sample crossing an arrival and shrinking speed in the final 60 milliseconds.
 */
export function recordedWalkMotion(actor,time,project){
 if(!moving(actor))return null;const timing=timedPath(actor,time),info=timing&&pathInfo(timing.geometry,project);
 if(!info||!(timing.minutes>0)||!(info.total>1e-8))return null;
 const fraction=Math.max(0,Math.min(1,(time-timing.start)/timing.minutes)),distance=info.total*fraction;let index=1;
 while(index<info.points.length-1&&info.distances[index]<distance)index++;
 while(index<info.points.length&&info.distances[index]-info.distances[index-1]<1e-8)index++;
 if(index>=info.points.length)return null;
 const a=info.points[index-1],b=info.points[index];return {speed_mps:info.total/(timing.minutes*60),facing_yaw:Math.atan2(b[0]-a[0],b[1]-a[1]),phase_start_minutes:timing.start,phase_end_minutes:timing.start+timing.minutes};
}
export function recordedWalkStop(actor,policy,time,project){
 if(!actor?.trip||!Number.isFinite(time))return null;
 let boundary,duration=WALK_STOP_SECONDS;
 if(actor.phase==='waiting'){
  boundary=actor.segment.start_time+(actor.travelPhase?.start_offset_minutes??((actor.segment.snap_distances_m?.[0]??0)/75));
  const end=actor.travelPhase?actor.segment.start_time+actor.travelPhase.end_offset_minutes:boundary+(actor.segment.wait_minutes??0);
  duration=Math.min(duration,(end-boundary)*60);
 }else if(['home','activity','next_departure_wait'].includes(actor.phase))boundary=actor.trip.arrival_time;
 else return null;
 const elapsed=(time-boundary)*60;
 if(!Number.isFinite(boundary)||elapsed<0||duration<=0||elapsed>=duration)return null;
 const priorTime=boundary-1e-7,previous=livingState(actor.person,{trips:[actor.trip]},priorTime),motion=recordedWalkMotion(previous,priorTime,project);
 if(!motion)return null;
 const kind=previous.carryingBicycle?'push':'walk';
 return {source:'authoritative_recorded_walk_boundary',boundary_minutes:boundary,elapsed_seconds:elapsed,duration_seconds:duration,from_kind:kind,from_seconds:kind==='walk'?(boundary-previous.trip.departure_time)*60:boundary*60,from_speed_mps:motion.speed_mps,from_facing_yaw:motion.facing_yaw};
}
