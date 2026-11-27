import {livingState} from './living-state.js';

// Rendering never owns the population or advances the scientific simulation.
// Indexes only narrow the same immutable event/trip arrays used by livingState.
const indexes=new WeakMap();
export function populationSnapshot(people,policy,time){
  let index=indexes.get(policy);
  if(!index){
    index=new Map();
    for(const p of people)index.set(p.resident_id,{trips:[],events:[]});
    const ids=new Map(people.map(p=>[p.uuid,p.resident_id]));
    for(const t of policy.trips??[])index.get(t.resident_id)?.trips.push(t);
    for(const e of policy.events??[])index.get(ids.get(e.uuid)??e.resident_id)?.events.push(e);
    indexes.set(policy,index);
  }
  return people.map(p=>livingState(p,index.get(p.resident_id)??policy,time));
}

export class FrameMetrics{
  constructor(capacity=600){this.capacity=capacity;this.frames=[];this.updates=[];this.last=null;this.started=performance.now();}
  frame(now,updateMs){if(this.last!==null){this.frames.push(now-this.last);if(this.frames.length>this.capacity)this.frames.shift();}this.last=now;this.updates.push(updateMs);if(this.updates.length>this.capacity)this.updates.shift();}
  snapshot(){const summarize=a=>{const b=[...a].sort((x,y)=>x-y);return {samples:b.length,median_ms:b[Math.floor(b.length*.5)]??null,p95_ms:b[Math.min(b.length-1,Math.floor(b.length*.95))]??null,max_ms:b.at(-1)??null}};return {measurement:'CPU timing; GPU completion is not measured',frame_interval:summarize(this.frames),update_cpu:summarize(this.updates),js_heap_bytes:performance.memory?.usedJSHeapSize??null};}
}

export function renderBudget(actors,camera,selected,project){
  // Selected avatar is always full rig. Offscreen residents still exist in actors.
  return actors.map(a=>{const[x,z]=project(a.coordinate),distance=Math.hypot(x-camera.x,z-camera.z,Number.isFinite(a.displayElevation)?a.displayElevation-camera.y:0);return {id:a.id,distance,priority:a.id===selected?-1:distance}}).sort((a,b)=>a.priority-b.priority).map((entry,i)=>({...entry,lod:entry.id===selected?'near':entry.distance<45&&i<12?'near':entry.distance<180&&i<40?'mid':'far',animation_hz:entry.id===selected?60:entry.distance<45&&i<12?20:entry.distance<180&&i<40?8:0}));
}

export function selectAnimationUpdates(budget,lastUpdates,now,selected,limit=5,force=false){
 const due=budget.filter(b=>b.lod!=='far').map(b=>({...b,last:lastUpdates.get(b.id)??-Infinity})).filter(b=>force||b.id===selected||now-b.last>=1000/b.animation_hz);
 due.sort((a,b)=>a.id===selected?-1:b.id===selected?1:(a.last+1000/a.animation_hz)-(b.last+1000/b.animation_hz)||a.id.localeCompare(b.id));
 return new Set((force?due:due.slice(0,limit)).map(b=>b.id));
}
