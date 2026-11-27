/**
 * Indoor activity overlay v1. Pure, deterministic and browser-compatible.
 * Existing realized transport owns the clock; this module never creates a trip.
 * Synthetic micro-activities are generated before playback, not by render ticks.
 */
export const MODEL_VERSION = 'indoor_activity_overlay_v1';
const EPS = 1e-7;
export const ACTIVITY_CATALOG = Object.freeze({
  sleep: {label_ko:'수면', anchor_role:'bed', time_use_code:'111', interruptible:false},
  meal_prepare: {label_ko:'식사 준비', anchor_role:'kitchen_counter', time_use_code:'41', interruptible:true},
  eat: {label_ko:'식사', anchor_role:'dining_table', time_use_code:'12', interruptible:false},
  personal_care: {label_ko:'씻기·외모 관리', anchor_role:'washbasin', time_use_code:'14', interruptible:true},
  household: {label_ko:'가사·정리', anchor_role:'storage', time_use_code:'4', interruptible:true},
  work: {label_ko:'근무', anchor_role:'work_desk', time_use_code:'2', interruptible:true},
  study: {label_ko:'학습', anchor_role:'study_desk', time_use_code:'3', interruptible:true},
  rest: {label_ko:'휴식', anchor_role:'sofa', time_use_code:'85', interruptible:true},
  leisure: {label_ko:'취미·여가', anchor_role:'leisure_anchor', time_use_code:'8', interruptible:true},
  social: {label_ko:'교제', anchor_role:'sofa', time_use_code:'71', interruptible:true},
  shopping: {label_ko:'구매 활동', anchor_role:'shop_counter', time_use_code:'47', interruptible:true},
  prepare_leave: {label_ko:'외출 준비', anchor_role:'entry', time_use_code:null, interruptible:false},
  return_home: {label_ko:'귀가 정리', anchor_role:'entry', time_use_code:null, interruptible:true},
  other_activity: {label_ko:'자유시간·상세 미정', anchor_role:'neutral_anchor', time_use_code:null, interruptible:true},
  care: {label_ko:'돌봄', anchor_role:'care_anchor', time_use_code:'5', interruptible:true},
  volunteer: {label_ko:'봉사·무급연수', anchor_role:'neutral_anchor', time_use_code:'6', interruptible:true},
  indoor_move: {label_ko:'실내 이동', anchor_role:null, time_use_code:null, interruptible:false},
  resource_wait: {label_ko:'공간·가구 대기', anchor_role:null, time_use_code:null, interruptible:true},
});

export const DEFAULT_RULES = Object.freeze({
  version:'basic_day_scenario_v1',
  seed:20261001,
  provenance:'explicit_uncalibrated_scenario_rules_not_personal_observations',
  default_wake_minute:420, bedtime_minute:1380, preparation_before_first_departure:75,
  leave_prepare_minutes:5, return_home_minutes:5, morning_care_minutes:20,
  evening_care_start:1340, evening_care_minutes:20,
  meal_prepare_minutes:10, meal_minimum_minutes:10,
  meal_slots:[
    {slot:'breakfast', window:[360,600], preferred:450, duration:25},
    {slot:'lunch', window:[660,900], preferred:750, duration:35},
    {slot:'dinner', window:[1020,1320], preferred:1140, duration:35},
  ],
  household_windows:[[600,620],[1020,1040]],
  rest_windows:[[780,800],[1260,1280]],
  leisure_windows:[[900,960],[1200,1260]],
  home_study_window:[1140,1185],
  // Generic filler is intentionally unknown, not six invented hours of TV.
  home_filler:'other_activity',
});

function assert(ok, message) { if(!ok) throw new Error(message); }
function close(a,b) { return Math.abs(a-b)<EPS; }
function xyEqual(a,b) { return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>close(v,b[i])); }
function finite(v,label) { assert(Number.isFinite(v), 'Nonfinite '+label); return v; }
function keyedIndex(key,n) {
  let h=2166136261; for(const c of key) { h^=c.codePointAt(0);h=Math.imul(h,16777619); }
  return (h>>>0)%n;
}
function sourceField(person,field) { return person.field_audit?.find(x=>x.field===field)?.raw_value ?? null; }
function purposeKind(p) {
  if(['home','work','school','dining'].includes(p)) return p;
  return ({1:'escort',6:'education',8:'shopping',9:'leisure',10:'dining',11:'visit',12:'other'})[p]??'other';
}
function mainActivity(kind) { return ({home:'other_activity',work:'work',school:'study',education:'study',dining:'eat',shopping:'shopping',leisure:'leisure',visit:'social'})[kind]??'other_activity'; }
function inferredIndoorStatus(kind,place) {
  if(kind==='leisure') return 'unknown_indoor_or_outdoor_do_not_force_building';
  if(['other','escort','visit'].includes(kind)) return 'unknown_place_use';
  if(place?.source_category==='external_transit_gateway') return 'unknown_activity_beyond_transit_gateway';
  return 'synthetic_indoor_template_not_observed_interior';
}

/** Primary intervals partition the full requested horizon without clock edits. */
function primaryTimeline(person,trips,events,start,end) {
  let cursor=start, coordinate=person.home, purpose='home', place=person.home_place??null, incoming=null;
  const out=[];
  const emit=(type,a,b,data)=>{
    if(b-a<=EPS) return;
    out.push({interval_id:`${person.resident_id}:p${out.length}`,type,start_time:a,end_time:b,...data});
  };
  const sorted=trips.slice().sort((a,b)=>a.departure_time-b.departure_time||a.trip_id.localeCompare(b.trip_id));
  for(const t of sorted) {
    finite(t.departure_time,'departure'); finite(t.arrival_time,'arrival');
    assert(t.arrival_time>=t.departure_time, 'Trip end precedes start');
    assert(t.departure_time>=cursor-EPS,`Overlapping trips: ${person.resident_id}/${t.trip_id}`);
    assert(xyEqual(coordinate,t.origin),`Discontinuous trip origin: ${person.resident_id}/${t.trip_id}`);
    assert(t.departure_time>=start-EPS&&t.arrival_time<=end+EPS,'Transport exceeds horizon; extend horizon rather than clipping');
    const nextPlace=t.origin_place??place;
    const kind=xyEqual(coordinate,person.home)?'home':purposeKind(purpose);
    emit('stay',cursor,t.departure_time,{purpose,place_kind:kind,place_id:nextPlace?.source_place_id??`${kind}:${coordinate.join(',')}`,place:nextPlace,facility_coordinate:coordinate.slice(),incoming_trip_id:incoming,next_trip_id:t.trip_id,indoor_status:inferredIndoorStatus(kind,nextPlace)});
    const arrivals=events.filter(e=>e.uuid===person.uuid&&e.trip_id===t.trip_id&&e.event==='arrival_activity_start');
    const starts=events.filter(e=>e.uuid===person.uuid&&e.trip_id===t.trip_id&&e.event==='segment_start');
    if(arrivals.length) assert(arrivals.some(e=>close(e.time_minutes,t.arrival_time)),'Arrival event time mismatch');
    if(starts.length) assert(starts.some(e=>close(e.time_minutes,t.departure_time)),'Departure event time mismatch');
    emit('travel',t.departure_time,t.arrival_time,{trip_id:t.trip_id,purpose:t.purpose,origin:t.origin.slice(),destination:t.destination.slice(),source_status:'realized_engine_trip',trace_status:arrivals.length&&starts.length?'event_times_verified':'trip_record_only_trace_unavailable'});
    coordinate=t.destination; place=t.destination_place??null; purpose=t.purpose; incoming=t.trip_id; cursor=t.arrival_time;
  }
  assert(xyEqual(coordinate,person.home),'Final location not home; supply initial/final location contract explicitly');
  emit('stay',cursor,end,{purpose:'home',place_kind:'home',place_id:person.home_place_id??`home:${person.uuid}`,place:person.home_place??null,facility_coordinate:coordinate.slice(),incoming_trip_id:incoming,next_trip_id:null,indoor_status:'synthetic_indoor_template_not_observed_interior'});
  return out;
}

function availableGap(parent,a,b,rules) {
  const left=parent.start_time+(parent.place_kind==='home'&&parent.incoming_trip_id?rules.return_home_minutes:0);
  const right=parent.end_time-(parent.next_trip_id?rules.leave_prepare_minutes:0);
  return [Math.max(a,left),Math.min(b,right)];
}

function personEpisodes(person,primary,rules,start,end,overrides=[]) {
  const stays=primary.filter(x=>x.type==='stay'), candidates=new Map(stays.map(s=>[s.interval_id,[]])), issues=[], meals=[];
  let serial=0;
  const propose=(s,a,b,activity,priority,rule,extra={})=>{
    a=Math.max(a,s.start_time); b=Math.min(b,s.end_time);
    if(b-a<=EPS) return null;
    const c={start_time:a,end_time:b,activity,priority,rule_id:rule,candidate_id:serial++,...extra};
    candidates.get(s.interval_id).push(c); return c;
  };
  for(const s of stays) {
    propose(s,s.start_time,s.end_time,s.place_kind==='home'?rules.home_filler:mainActivity(s.place_kind),0,'purpose_baseline');
    if(s.next_trip_id) propose(s,s.end_time-rules.leave_prepare_minutes,s.end_time,'prepare_leave',100,'next_departure_boundary');
    if(s.place_kind==='home'&&s.incoming_trip_id) propose(s,s.start_time,s.start_time+rules.return_home_minutes,'return_home',95,'realized_return_boundary');
  }
  for(let d=Math.floor(start/1440);d<Math.ceil(end/1440);d++) {
    const off=d*1440, dayStays=stays.filter(s=>s.start_time<off+1440&&s.end_time>off);
    const home=dayStays.filter(s=>s.place_kind==='home');
    const departure=primary.find(s=>s.type==='travel'&&s.start_time>=off&&s.start_time<off+rules.default_wake_minute+rules.preparation_before_first_departure)?.start_time;
    const wake=Math.max(off,Math.min(off+rules.default_wake_minute,departure===undefined?Infinity:departure-rules.preparation_before_first_departure));
    for(const s of home) {
      propose(s,off,wake,'sleep',80,'sleep_before_wake');
      propose(s,off+rules.bedtime_minute,off+1440,'sleep',80,'sleep_after_bedtime');
      propose(s,wake,wake+rules.morning_care_minutes,'personal_care',65,'morning_hygiene');
      propose(s,off+rules.evening_care_start,off+rules.evening_care_start+rules.evening_care_minutes,'personal_care',65,'evening_hygiene');
      for(const [a,b] of rules.household_windows) propose(s,off+a,off+b,'household',30,'generic_household_scenario');
      for(const [a,b] of rules.rest_windows) propose(s,off+a,off+b,'rest',20,'generic_rest_scenario');
      for(const [a,b] of rules.leisure_windows) propose(s,off+a,off+b,'leisure',20,'generic_leisure_scenario');
      // Only inherit an already-existing school activity, never turn adult education attainment into school attendance.
      if(primary.some(p=>p.type==='stay'&&p.place_kind==='school'&&p.start_time>=off&&p.start_time<off+1440))
        propose(s,off+rules.home_study_window[0],off+rules.home_study_window[1],'study',35,'optional_home_study_from_existing_school_day');
    }
    const dining=dayStays.filter(s=>s.place_kind==='dining'), assignedDining=new Set();
    for(const slot of rules.meal_slots) {
      const mealId=`${person.resident_id}:d${d}:${slot.slot}`, a=off+slot.window[0],b=off+slot.window[1];
      // Reuse existing outside dining first: no separate home meal/preparation for this slot.
      const external=dining.filter(s=>!assignedDining.has(s.interval_id)&&Math.max(s.start_time,a)<Math.min(s.end_time,b)).sort((x,y)=>Math.abs(x.start_time-off-slot.preferred)-Math.abs(y.start_time-off-slot.preferred))[0];
      if(external) {
        const [l,r]=availableGap(external,external.start_time,external.end_time,rules);
        if(r-l>EPS) { propose(external,l,r,'eat',75,'existing_dining_consumes_meal_slot',{meal_id:mealId}); assignedDining.add(external.interval_id); meals.push({meal_id:mealId,status:'existing_external_dining',parent_interval_id:external.interval_id}); continue; }
      }
      const options=dayStays.filter(s=>['home','work','school','education'].includes(s.place_kind)).map(s=>{
        let [l,r]=availableGap(s,a,b,rules);
        if(s.place_kind==='home') l=Math.max(l,wake+rules.morning_care_minutes);
        const duration=Math.min(slot.duration,r-l), t=Math.max(l,Math.min(off+slot.preferred,r-duration));
        return {s,l,r,t,duration,score:Math.abs(t-off-slot.preferred)};
      }).filter(x=>x.duration>=rules.meal_minimum_minutes).sort((x,y)=>x.score-y.score||x.s.start_time-y.s.start_time);
      if(!options.length) { meals.push({meal_id:mealId,status:'unplaced_no_feasible_existing_stay'}); issues.push({code:'meal_unplaced',meal_id:mealId}); continue; }
      const {s,t,duration,l}=options[0];
      propose(s,t,t+duration,'eat',75,'meal_within_existing_stay',{meal_id:mealId});
      if(s.place_kind==='home') propose(s,Math.max(l,t-rules.meal_prepare_minutes),t,'meal_prepare',70,'home_meal_preparation',{meal_id:mealId});
      meals.push({meal_id:mealId,status:'scenario_within_existing_stay',parent_interval_id:s.interval_id});
    }
    // Any extra existing dining purpose remains an extra meal/snack, not deleted to impose three meals.
    for(const s of dining) if(!assignedDining.has(s.interval_id)) {
      const [l,r]=availableGap(s,s.start_time,s.end_time,rules);
      propose(s,l,r,'eat',75,'additional_existing_dining',{meal_id:`${person.resident_id}:d${d}:extra:${s.interval_id}`});
    }
  }
  for(const override of overrides.filter(o=>o.resident_id===person.resident_id)) {
    const s=stays.find(s=>s.interval_id===override.parent_interval_id),ev=override.evidence;
    assert(s,'Source override must target an existing stay; it cannot create travel');
    assert(ev&&ev.status==='current_self_activity_reviewed'&&typeof ev.quote==='string'&&ev.quote.length>0,'Override requires current-self source evidence');
    const raw=sourceField(person,ev.field);
    assert(typeof raw==='string'&&raw.includes(ev.quote),'Override quote not present in original source field');
    assert(ACTIVITY_CATALOG[override.activity]&&!['indoor_move','resource_wait','prepare_leave','return_home','eat','meal_prepare'].includes(override.activity),'Invalid override activity; meals must use the meal-slot allocator');
    assert(override.start_time>=s.start_time&&override.end_time<=s.end_time&&override.end_time>override.start_time,'Override must fit existing stay');
    assert(!override.other_resident_ids?.length,'No inferred household/coactor links permitted');
    propose(s,override.start_time,override.end_time,override.activity,85,'verified_source_condition_scenario_clock',{source_evidence:ev});
  }
  const episodes=[];
  for(const s of stays) {
    const cs=candidates.get(s.interval_id), points=[...new Set(cs.flatMap(c=>[c.start_time,c.end_time]))].sort((a,b)=>a-b), pieces=[];
    for(let i=0;i<points.length-1;i++) {
      const a=points[i],b=points[i+1]; if(b-a<=EPS) continue;
      const c=cs.filter(c=>c.start_time<=a+EPS&&c.end_time>=b-EPS).sort((x,y)=>y.priority-x.priority||x.candidate_id-y.candidate_id)[0];
      assert(c,'Uncovered stay interval');
      const last=pieces.at(-1);
      if(last&&last.candidate_id===c.candidate_id&&close(last.end_time,a)) last.end_time=b;
      else pieces.push({...c,start_time:a,end_time:b});
    }
    for(const c of cs) if(c.priority>0) {
      const actual=pieces.filter(p=>p.candidate_id===c.candidate_id).reduce((v,p)=>v+p.end_time-p.start_time,0);
      if(actual+EPS<c.end_time-c.start_time) issues.push({code:'activity_shortened_by_priority',parent_interval_id:s.interval_id,activity:c.activity,rule_id:c.rule_id,requested_minutes:c.end_time-c.start_time,scheduled_minutes:actual});
    }
    for(const p of pieces) {
      const spec=ACTIVITY_CATALOG[p.activity], id=`${person.resident_id}:e${episodes.length}`;
      const fallbackKey=`${rules.seed}|${person.uuid}|${Math.floor(p.start_time/1440)}|${s.interval_id}|${p.rule_id}|${rules.version}`;
      const choices=['quiet_rest','seated_free_time','standing_pause'];
      const execution=p.activity==='other_activity'?{policy:'generic_free_time_fallback_v1',action:choices[keyedIndex(fallbackKey,choices.length)],basis:'explicit_scenario_not_inferred_personal_preference',probability_estimated:false,seed_key:fallbackKey}:{policy:'catalog_interaction_v1',action:p.activity,basis:p.source_evidence?'verified_source_condition_with_scenario_clock':'explicit_scenario',probability_estimated:false};
      episodes.push({episode_id:id,resident_id:person.resident_id,uuid:person.uuid,parent_interval_id:s.interval_id,start_time:p.start_time,end_time:p.end_time,activity:p.activity,label_ko:spec.label_ko,place_kind:s.place_kind,place_id:s.place_id,facility_coordinate:s.facility_coordinate.slice(),anchor_role:spec.anchor_role,time_use_code:spec.time_use_code,source_status:'scenario_rule',model_version:MODEL_VERSION,rule_id:p.rule_id,counts_as_trip:false,transport_carbon_kg:0,interruptible:spec.interruptible,priority:p.priority,meal_id:p.meal_id??null,next_trip_id:s.next_trip_id,indoor_status:s.indoor_status,household_instance_id:s.place_kind==='home'?`unlinked:${person.uuid}`:null,observed:false,confidence:'unestimated',execution_policy:execution,source_evidence:p.source_evidence??null,spatial_binding_status:'awaiting_timed_navigation',primary_time_counting:true});
    }
  }
  const events=episodes.flatMap(e=>[
    {event:'indoor_activity_start',time_minutes:e.start_time,episode_id:e.episode_id,parent_interval_id:e.parent_interval_id,uuid:e.uuid,resident_id:e.resident_id,activity:e.activity,source_status:e.source_status},
    {event:'indoor_activity_end',time_minutes:e.end_time,episode_id:e.episode_id,parent_interval_id:e.parent_interval_id,uuid:e.uuid,resident_id:e.resident_id,activity:e.activity,source_status:e.source_status},
  ]).sort((a,b)=>a.time_minutes-b.time_minutes||Number(!a.event.endsWith('_end'))-Number(!b.event.endsWith('_end'))||a.episode_id.localeCompare(b.episode_id));
  return {episodes,events,issues,meals};
}

export function validateTimeline(person,start,end) {
  let cursor=start; const errors=[];
  for(const p of person.primary_timeline) {
    if(!close(p.start_time,cursor)) errors.push('primary gap/overlap');
    if(!(p.end_time>p.start_time)) errors.push('nonpositive interval');
    cursor=p.end_time;
    const children=person.episodes.filter(e=>e.parent_interval_id===p.interval_id);
    if(p.type==='travel'&&children.length) errors.push('indoor overlaps travel');
    if(p.type==='stay') {
      let t=p.start_time;
      for(const e of children) { if(!close(e.start_time,t)) errors.push('child gap/overlap'); if(e.end_time>p.end_time+EPS) errors.push('child overflow'); if(e.counts_as_trip!==false) errors.push('duplicate transport'); t=e.end_time; }
      if(!close(t,p.end_time)) errors.push('uncovered stay');
    }
  }
  if(!close(cursor,end)) errors.push('uncovered horizon');
  const eventCount=person.events.length;
  if(eventCount!==2*person.episodes.length) errors.push('missing start/end event');
  const mealParents=new Map();
  for(const e of person.episodes.filter(e=>e.activity==='eat'&&e.meal_id)) {
    const set=mealParents.get(e.meal_id)??new Set();set.add(e.parent_interval_id);mealParents.set(e.meal_id,set);
  }
  for(const parents of mealParents.values()) if(parents.size>1) errors.push('meal slot duplicated across locations');
  return {pass:errors.length===0,errors,coverage_minutes:cursor-start,episode_count:person.episodes.length,event_count:eventCount};
}

export function buildIndoorTimeline(experiment,{policy='scenario',rules={},source_overrides=[],horizon_start=0,horizon_end=null}={}) {
  const run=experiment[policy]; assert(run&&Array.isArray(run.trips),'Missing realized policy trips');
  const end=horizon_end??(experiment.config?.days??1)*1440;
  assert(end>horizon_start,'Invalid horizon');
  const resolved={...DEFAULT_RULES,seed:experiment.config?.population_seed??DEFAULT_RULES.seed,...rules};
  assert(['other_activity','rest','leisure'].includes(resolved.home_filler),'Unsupported home fallback');
  for(const k of ['default_wake_minute','bedtime_minute','preparation_before_first_departure','leave_prepare_minutes','return_home_minutes','morning_care_minutes','evening_care_start','evening_care_minutes','meal_prepare_minutes','meal_minimum_minutes']) assert(Number.isFinite(resolved[k])&&resolved[k]>=0&&resolved[k]<=1440,'Invalid scenario rule '+k);
  assert(resolved.default_wake_minute<resolved.bedtime_minute,'Wake must precede bedtime in this basic-day scenario');
  for(const s of resolved.meal_slots) assert(Array.isArray(s.window)&&s.window.length===2&&s.window.every(Number.isFinite)&&s.window[0]>=0&&s.window[1]<=1440&&s.window[1]>s.window[0]&&Number.isFinite(s.duration)&&s.duration>0,'Invalid meal slot');
  const people=experiment.population.map(person=>{
    const trips=run.trips.filter(t=>t.uuid===person.uuid), primary=primaryTimeline(person,trips,run.events??[],horizon_start,end);
    const p={resident_id:person.resident_id,uuid:person.uuid,source_persona_sha256:person.source_persona_sha256??null,source_origin:person.source_origin??null,explicit_source_age:sourceField(person,'age')??person.age??null,original_persona_fields:person.field_audit?.length??null,primary_timeline:primary,...personEpisodes(person,primary,resolved,horizon_start,end,source_overrides)};
    p.validation=validateTimeline(p,horizon_start,end); assert(p.validation.pass,JSON.stringify(p.validation)); return p;
  });
  return {schema_version:MODEL_VERSION,policy,transport_result_id:experiment.applied_result_id??null,horizon:{start_time:horizon_start,end_time:end,unit:'absolute_simulation_minutes',timezone:'simulation_local_clock_no_calendar_claim'},mode:'transport_preserving_overlay',rules:resolved,people,summary:{resident_count:people.length,original_26_field_residents:people.filter(p=>p.original_persona_fields===26).length,minor_count:people.filter(p=>p.explicit_source_age<19).length,all_coverage_valid:people.every(p=>p.validation.pass),indoor_episode_count:people.reduce((n,p)=>n+p.episodes.length,0),new_trip_count:0,transport_minutes_delta:0,transport_carbon_delta_kg:0,engine_trip_count:run.trips.length,source_engine_carbon_kg:run.summary?.carbon_kg??null,unplaced_meal_count:people.reduce((n,p)=>n+p.issues.filter(x=>x.code==='meal_unplaced').length,0)},limitations:['No time-use microdata fitted; durations and ordering are explicit scenario rules','Unknown interior layouts and furniture are synthetic','Home activity gaps remain other_activity rather than invented observed behavior','No household links between the 100 source personas','No inferred health, personality, income or ability effects','Indoor path/resource execution must subdivide each episode before spatial completeness can be claimed','Transport preservation mode cannot claim indoor-delay effects on mode choice or carbon']};
}

/** Runtime playback is read-only. A renderer uses this at simulation clock t. */
export function stateAt(person,t) {
  function lookup(items) {
    let lo=0,hi=items.length;
    while(lo<hi) { const mid=(lo+hi)>>1; if(items[mid].start_time<=t) lo=mid+1; else hi=mid; }
    const x=items[lo-1]; return x&&t<x.end_time?x:null;
  }
  const p=lookup(person.primary_timeline);
  const e=p?.type==='stay'?lookup(person.episodes):null;
  return {primary:p,episode:e??null};
}

/**
 * Bind an indoor episode to already-planned spatial phases. No stretching,
 * teleport fallback, or rendering-only duration is allowed. Geometry is by ref.
 */
export function bindEpisodePhases(episode,phases) {
  let cursor=episode.start_time; const out=[];
  for(let i=0;i<phases.length;i++) {
    const p=phases[i];
    assert(['indoor_move','resource_wait','interaction'].includes(p.phase_kind),'Unknown indoor phase');
    assert(close(p.start_time,cursor)&&p.end_time>p.start_time&&p.end_time<=episode.end_time+EPS,'Phase gap, overlap, or overflow');
    if(p.phase_kind==='indoor_move') assert(typeof p.geometry_ref==='string'&&p.geometry_ref.length>0,'Moving phase requires validated geometry reference');
    out.push({...p,phase_id:`${episode.episode_id}:phase${i}`,episode_id:episode.episode_id,uuid:episode.uuid,resident_id:episode.resident_id,counts_as_trip:false,transport_carbon_kg:0}); cursor=p.end_time;
  }
  assert(close(cursor,episode.end_time),'Phase time does not cover episode');
  return {...episode,spatial_binding_status:'phase_time_validated_geometry_validation_external',phases:out};
}

/** Lossless dictionary encoding. Events remain explicit; no per-frame records. */
export function packTimeline(result) {
  const dictionaries={objects:[],strings:[]},objectKeys=new Map(),stringKeys=new Map();
  const obj=x=>{const k=JSON.stringify(x);if(!objectKeys.has(k)){objectKeys.set(k,dictionaries.objects.length);dictionaries.objects.push(x);}return objectKeys.get(k);};
  const str=x=>{if(!stringKeys.has(x)){stringKeys.set(x,dictionaries.strings.length);dictionaries.strings.push(x);}return stringKeys.get(x);};
  const people=result.people.map(p=>{
    const {primary_timeline,episodes,events,...meta}=p;
    const parents=primary_timeline.map(x=>{
      const {place,...rest}=x;return {...rest,...(place===undefined?{}:{place_ref:obj(place)})};
    });
    const eps=episodes.map(e=>{
      const {episode_id,resident_id,uuid,parent_interval_id,start_time,end_time,...rest}=e;
      return [str(episode_id),str(parent_interval_id),start_time,end_time,obj(rest)];
    });
    const evs=events.map(e=>[e.time_minutes,e.event==='indoor_activity_start'?0:1,str(e.episode_id),str(e.parent_interval_id),str(e.activity)]);
    return {...meta,primary_timeline:parents,episode_rows:eps,event_rows:evs};
  });
  return {...result,people,dictionaries,encoding:'indoor_dictionary_v1',episode_columns:['episode_id_ref','parent_interval_id_ref','start_time','end_time','properties_ref'],event_columns:['time_minutes','event_code_0_start_1_end','episode_id_ref','parent_interval_id_ref','activity_ref']};
}

export function unpackTimeline(packed) {
  assert(packed.encoding==='indoor_dictionary_v1','Unsupported timeline encoding');
  const {dictionaries,encoding,episode_columns,event_columns,...rest}=packed, S=dictionaries.strings,O=dictionaries.objects;
  return {...rest,people:packed.people.map(p=>{
    const {episode_rows,event_rows,...meta}=p;
    return {...meta,
      primary_timeline:p.primary_timeline.map(x=>{const {place_ref,...r}=x;return place_ref===undefined?r:{...r,place:O[place_ref]};}),
      episodes:episode_rows.map(([id,parent,start,end,props])=>({episode_id:S[id],resident_id:p.resident_id,uuid:p.uuid,parent_interval_id:S[parent],start_time:start,end_time:end,...O[props]})),
      events:event_rows.map(([time,kind,id,parent,act])=>({event:kind===0?'indoor_activity_start':'indoor_activity_end',time_minutes:time,episode_id:S[id],parent_interval_id:S[parent],uuid:p.uuid,resident_id:p.resident_id,activity:S[act],source_status:'scenario_rule'})),
    };
  })};
}
