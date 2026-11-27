/** DISPLAY OSCILLATOR ONLY. Source time/speed/position/phase/trip IDs untouched.
 * Analytic piecewise source-speed prefix across each source-contiguous plain-walk
 * run, including adjacent zero-gap trips when endpoints exactly agree.
 * The first interval keeps its ORIGINAL oscillator seed; true non-walk/time gaps
 * or coordinate discontinuities break runs and retain the original restart seed.
 * No frame integration, phase relabelling, or invented route. Policy is read-only.
 */
const cache=new WeakMap();
const sameTrip=(a,b)=>a.resident_id===b.resident_id&&a.trip_id===b.trip_id&&a.departure_time===b.departure_time&&a.arrival_time===b.arrival_time;
const samePart=(a,b)=>!a&&!b||a&&b&&a.phase_kind===b.phase_kind&&a.mode===b.mode&&a.start_offset_minutes===b.start_offset_minutes&&a.end_offset_minutes===b.end_offset_minutes;
export function recordedDisplayDistance(actor,time,{livingState,recordedWalkMotion,phaseGeometry,project,policy}){
 if(!Number.isFinite(time)||!actor?.trip||actor.mode!=='walk'||actor.carryingBicycle)return null;
 const owner=policy??actor.trip;let byProject=cache.get(owner);if(!byProject){byProject=new Map();cache.set(owner,byProject);}let byResident=byProject.get(project);if(!byResident){byResident=new Map();byProject.set(project,byResident);}const resident=actor.person.resident_id;let runs=byResident.get(resident);
 if(!runs){const trips=(policy?.trips??[actor.trip]).filter(t=>t.resident_id===resident).slice().sort((a,b)=>a.departure_time-b.departure_time),intervals=[];
 for(const trip of trips)for(const segment of trip.segments){const parts=segment.travel_phases?.length?segment.travel_phases:[null];for(const part of parts){if(!part&&((segment.snap_distances_m??[]).some(Boolean)||segment.wait_minutes))continue;const start=part?segment.start_time+part.start_offset_minutes:segment.start_time,end=part?segment.start_time+part.end_offset_minutes:segment.end_time;if(!(end>start))continue;const sample=livingState(actor.person,{trips:[trip]},(start+end)/2),motion=recordedWalkMotion(sample,(start+end)/2,project);if(!motion||sample.mode!=='walk'||sample.carryingBicycle)continue;const geometry=part?phaseGeometry(segment,part):segment.geometry;if(!geometry?.coordinates?.length)continue;
 // 1e-9 minute is metadata arithmetic consistency, NOT a visual tolerance.
 if(motion.phase_start_minutes!==start||Math.abs(motion.phase_end_minutes-end)>1e-9)continue;
 intervals.push({start,end,speed:motion.speed_mps,trip,segment,part,geometry,origin:geometry.coordinates[0],destination:geometry.coordinates.at(-1)});}}
 intervals.sort((a,b)=>a.start-b.start);runs=[];for(const item of intervals){const prevRun=runs.at(-1),prev=prevRun?.intervals.at(-1),join=prev&&prev.end===item.start&&prev.destination[0]===item.origin[0]&&prev.destination[1]===item.origin[1];if(join){item.prefix=prev.prefix+(prev.end-prev.start)*60*prev.speed;prevRun.intervals.push(item);prevRun.end=item.end;}else{item.prefix=(item.start-item.trip.departure_time)*60*item.speed;runs.push({start:item.start,end:item.end,seed:item.prefix,intervals:[item]});}}byResident.set(resident,runs);}
 // Source keys, not decoded object identity: lazy trace views may reify records.
 const matches=i=>sameTrip(i.trip,actor.trip)&&i.segment.start_time===actor.segment?.start_time&&i.segment.end_time===actor.segment?.end_time&&samePart(i.part,actor.travelPhase??null),run=runs.find(r=>r.intervals.some(matches));if(!run)return null;const interval=run.intervals.find(matches);if(time<interval.start||time>interval.end)return null;
 return {distance_m:interval.prefix+(time-interval.start)*60*interval.speed,run_start_minutes:run.start,run_end_minutes:run.end,seed_distance_m:run.seed,interval_count:run.intervals.length,interval,run};
}
/** Existing stop timing and metadata stay unchanged. Hero forwards distance_m
 * to the from-walk sample. Authored indoor locomotion retains its own clock. */
export function recordedStopDisplayDistance(actor,policy,time,stop,deps){
 if(!stop||stop.from_kind!=='walk')return null;const prior=deps.livingState(actor.person,policy,stop.boundary_minutes-1e-7),d=recordedDisplayDistance(prior,stop.boundary_minutes,{...deps,policy});return d?{distance_m:d.distance_m,source:d}:null;
}
