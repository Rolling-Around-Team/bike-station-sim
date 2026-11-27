// Read-only bridge: the supplied sampler owns all time/position interpolation.
export class IndoorPresentation {
 constructor(bundle,{sampleState,transportResultId}={}){
  if(bundle.transport_result_id!==transportResultId)throw Error('Indoor/transport result identity mismatch');
  if(typeof sampleState!=='function')throw Error('Indoor authoritative sampler required');
  this.bundle=bundle;this.sampleState=sampleState;this.people=new Map();for(const policy of ['baseline','scenario'])this.people.set(policy,new Map(bundle.policies[policy].people.map(p=>[p.resident_id,p])));this.time=null;this.policy=null;this.cache=new Map();
 }
 setFrame(policy,time){if(policy!==this.policy||time!==this.time){this.policy=policy;this.time=time;this.cache.clear();}}
 get(actor){if(this.cache.has(actor.id))return this.cache.get(actor.id);const person=this.people.get(this.policy)?.get(actor.id);if(!person||person.uuid!==actor.person.uuid)throw Error('Indoor resident identity mismatch: '+actor.id);const state=this.sampleState(person,this.time);if(!state){this.cache.set(actor.id,null);return null;}if(!state.position?.every(Number.isFinite))throw Error('Nonfinite indoor state: '+actor.id);const placeView=this.bundle.policies[this.policy].placeViews?.[state.episode.space_id]??null,space=this.bundle.policies[this.policy].spaces[state.episode.space_id]??null,anchor=space?.anchors.find(a=>a.anchor_id===(state.phase.anchor_id??state.episode.anchor_id))??null;const out={...state,space,placeView,anchor,coordinate:[state.position[0]/88160+126.83,37.565-state.position[2]/111320],floor:space?Math.max(0,Math.min(space.floor_count-1,Math.floor((state.position[1]+1e-7)/space.floor_height_m))):0,kinematics:phaseKinematics(state.phase,this.time),notice:placeView?.notice??(this.bundle.mode==='coupled'?'합성 실내·교통 통합 사건 기록':'합성 실내 행동·경로 · 교통 시간 고정 overlay')};this.cache.set(actor.id,out);return out;}
}
export function phaseKinematics(phase,time){const points=phase.points,times=phase.cumulative_minutes;if(!points||points.length<2||times?.length!==points.length)return {distance_m:0,speed_mps:0,grade:0,facing_yaw:phase.facing_yaw};const t=Math.max(0,time-phase.start_time);let index=1;while(index<times.length-1&&times[index]<t)index++;let travelled=0;for(let i=1;i<index;i++)travelled+=Math.hypot(points[i][0]-points[i-1][0],points[i][2]-points[i-1][2]);const a=points[index-1],b=points[index],dx=b[0]-a[0],dz=b[2]-a[2],horizontal=Math.hypot(dx,dz),minutes=times[index]-times[index-1],fraction=Math.max(0,Math.min(1,(t-times[index-1])/(minutes||1)));return {edge_index:index-1,edge_fraction:fraction,distance_m:travelled+horizontal*fraction,speed_mps:minutes>0?horizontal/(minutes*60):0,grade:horizontal>1e-8?(b[1]-a[1])/horizontal:0,facing_yaw:horizontal>1e-8?Math.atan2(dx,dz):(phase.facing_yaw)};}

// Display-only reach uses the already modeled fixture. It does not create a
// new support surface or change the sampled root/anchor coordinates.
export function indoorSurfaceRecord(indoor){
 const anchor=indoor?.anchor,fixture=indoor?.space?.fixtures.find(f=>f.fixture_id===anchor?.fixture_id);
 if(!fixture||!Number.isFinite(fixture.height_m)||!anchor?.local||!fixture.bounds)return {};
 const center=fixture.bounds.min.map((v,i)=>(v+fixture.bounds.max[i])/2);
 const distance=Math.hypot(center[0]-anchor.local[0],center[1]-anchor.local[1]);
 return {surface_height_m:fixture.height_m,surface_distance_m:Math.min(.64,Math.max(.30,distance-.17)),surface_basis:'existing_modeled_fixture'};
}
