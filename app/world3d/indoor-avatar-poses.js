/** Indoor rig adapter. Logical root XYZ belongs exclusively to spatial phase sampling.
 * Does not allocate routes, invent support furniture, or reuse transit cabins.
 */
import {sampleGaitFoot,unitSmooth} from './character-gait.js';
import * as T from '../vendor/three/three.module.js';
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z),gaitFoot={};
const localBone=(c,name)=>c.root.worldToLocal(c.bone(name).getWorldPosition(V()));
function hideProps(c){c.bike.visible=false;c.book.visible=false;if(c.cabin)c.cabin.visible=false;}
function alignPelvis(c,height){c.root.updateMatrixWorld(true);const p=localBone(c,'pelvis');c.model.position.add(V(-p.x,height-p.y,-p.z));c.root.updateMatrixWorld(true);}
function minimumVertexY(c,predicate=()=>true){let min=Infinity;c.root.updateMatrixWorld(true);c.model.traverse(o=>{if(o.skeleton)o.skeleton.update()});const inverse=c.root.matrixWorld.clone().invert();c.model.traverse(o=>{if(!o.isMesh||!o.visible)return;for(let i=0;i<o.geometry.attributes.position.count;i++){const p=V();o.getVertexPosition(i,p);p.applyMatrix4(o.matrixWorld).applyMatrix4(inverse);if(predicate(p))min=Math.min(min,p.y)}});return min;}
/**
 * poseRecord: {phase_kind, interaction_pose, activity, anchor, support_height_m,
 *   facing_yaw, distance_m, speed_mps, grade}. Heights are relative to root floor.
 * anchor.support_height_m is mandatory for seated/lying. No invented chairs/beds.
 * Motion distance/grade must come from the current authoritative timed edge.
 * Returns {applied, reason?, pose}; caller can show explicit unresolved diagnostics.
 */
export function applyIndoorPose(c,record={},seconds=0){
 const phase=record.phase??record,anchor=record.anchor??{},moving=phase.phase_kind==='indoor_move'||phase.kind==='move';
 const pose=moving?'walk':phase.interaction_pose??anchor.interaction_pose??'standing';
 const supportPosition=record.support_position??phase.support_position??anchor.support_position;
 const support=Array.isArray(supportPosition)?supportPosition[1]-c.root.position.y:record.support_height_m??phase.support_height_m??anchor.support_height_m;
 const floorWorldY=record.floor_y_m??phase.floor_y_m??anchor.floor_y_m;
 const floorY=Number.isFinite(floorWorldY)?floorWorldY-c.root.position.y:0;
 if((pose==='seated'||pose==='lying'||pose==='long_sit')&&!Number.isFinite(support)){
  c.setPose('idle',0);hideProps(c);return {applied:false,pose,reason:'missing_authoritative_support_height'};
 }
 const axis=record.lying_axis??phase.lying_axis??anchor.lying_axis;
 const yaw=pose==='lying'&&Array.isArray(axis)?Math.atan2(axis[0],axis[2]):record.facing_yaw??phase.facing_yaw??anchor.facing_yaw;
 if(Number.isFinite(yaw))c.root.rotation.y=yaw;
 if(moving){
  const speed=record.speed_mps??phase.speed_mps;
  const distance=record.distance_m??phase.distance_m;
  if(!Number.isFinite(speed)||speed<=0||!Number.isFinite(distance)||distance<0){c.setPose('idle',0);hideProps(c);return {applied:false,pose,reason:'missing_authoritative_motion_distance_or_speed'}}
  c.setPose('walk',distance/speed,{speed,distance_m:distance});hideProps(c);
  const grade=record.grade??0;
  if(grade){const stature=(c.profile.visual.height_m??1.6955)/1.6955,stride=1.1*stature,cycle=distance/stride;c.model.position.y-=Math.min(.42,Math.abs(grade)*stride*.6);c.root.updateMatrixWorld(true);for(const [side,offset]of [['l',0],['r',.5]]){sampleGaitFoot(cycle+offset,stride,.16,gaitFoot);c.foot(side,V(side==='l'?.1:-.1,c.soles[side]+grade*gaitFoot.z+gaitFoot.lift,gaitFoot.z));}}
 }else if(pose==='long_sit'){
  poseBedRecline(c,{...anchor,...phase,...record,interaction_pose:'lying',support_position:supportPosition},0);
 }else if(pose==='lying'){
  // Static sleep is seek-stable. Align the actual licensed skinned mesh to mattress.
  c.reset('Idle_Loop',0);hideProps(c);for(const side of ['l','r'])for(const name of ['thigh_','calf_','foot_']){const b=c.bone(name+side);if(b)b.quaternion.copy(c.rest.get(name+side).q);}c.arms(V(.25,.72,.04),V(-.25,.72,.04));
  c.model.rotation.x=-Math.PI/2;alignPelvis(c,0);
  if(c._indoorSleepMinimumY===undefined)c._indoorSleepMinimumY=minimumVertexY(c);
  c.model.position.y+=support-c._indoorSleepMinimumY;
 }else if(pose==='seated'){
  c.reset('Sitting_Idle_Loop',0);hideProps(c);alignPelvis(c,support+.14);
  for(const side of ['l','r'])c.foot(side,V(side==='l'?.12:-.12,floorY+c.soles[side],.37));
  c._indoorSeatCorrections??=new Map();const seatKey='contact_v2|'+(support-floorY).toFixed(4),legNames=['thigh_l','calf_l','foot_l','thigh_r','calf_r','foot_r'];if(!c._indoorSeatCorrections.has(seatKey)){const before=c.model.position.y;for(let i=0;i<5;i++){const minimum=minimumVertexY(c,p=>Math.abs(p.x)<.224&&Math.abs(p.z)<.159&&p.y>support-.10);if(Number.isFinite(minimum))c.model.position.y+=support+.004-minimum;c.root.updateMatrixWorld(true);for(const side of ['l','r'])c.foot(side,V(side==='l'?.12:-.12,floorY+c.soles[side],.37));}c._indoorSeatCorrections.set(seatKey,{offset:c.model.position.y-before,legs:legNames.map(n=>c.bone(n).quaternion.clone())});}else{const cached=c._indoorSeatCorrections.get(seatKey);c.model.position.y+=cached.offset;legNames.forEach((n,i)=>c.bone(n).quaternion.copy(cached.legs[i]));c.root.updateMatrixWorld(true);}
  const surfaceY=floorY+(record.surface_height_m??anchor.surface_height_m??.83)+.025,reach=record.surface_distance_m??anchor.surface_distance_m??.43;
  const role=record.activity??phase.activity??anchor.role??'',table=/work|study|desk|meal|eat|dining/.test(role);
  if(table){const spine=c.bone('spine_01');if(spine)spine.quaternion.multiply(new T.Quaternion().setFromAxisAngle(V(1,0,0),.10));c.root.updateMatrixWorld(true);}
  const meal=/meal|eat|dining/.test(role),beat=(1-Math.cos(seconds*1.7))*.5,typing=table&&!meal?Math.sin(seconds*5)*.012:0;
  c.arms(V(.18,table?surfaceY+typing:support+.22,table?reach:.22),V(-.18,table?surfaceY+(meal?beat*.35:-typing):support+.22,table?reach-(meal?beat*.18:0):.22));
 }else{
  c.setPose('idle',0);hideProps(c);
  const role=record.activity??phase.activity??anchor.role??'';
  if(/wash|cook|kitchen|household|shop|storage/.test(role)){
   const h=record.surface_height_m??anchor.surface_height_m??.85;
   const pulse=Math.sin(seconds*1.8)*.035;c.arms(V(.18,h+.10,.38+pulse),V(-.18,h+.10,.38-pulse));
  }
 }
 c.kind='indoor_'+pose;c.root.updateMatrixWorld(true);
 return {applied:true,pose};
}


/** Contact stages sampled exclusively from the authoritative spatial timeline. */
const local=(c,b)=>c.root.worldToLocal(b.getWorldPosition(V()));
function align(c,y){c.root.updateMatrixWorld(true);const p=local(c,c.bone('pelvis'));c.model.position.add(V(-p.x,y-p.y,-p.z));c.root.updateMatrixWorld(true);}
function poseBedRecline(c,anchor,p){
 p=T.MathUtils.clamp(p,0,1);applyIndoorPose(c,{anchor});
 const finalPelvis=local(c,c.bone('pelvis')),feet=['l','r'].map(s=>({side:s,p:local(c,c.bone('foot_'+s)),q:c.bone('foot_'+s).getWorldQuaternion(new T.Quaternion())})),hands=['l','r'].map(s=>local(c,c.bone('hand_'+s)));
 const endState={p:c.model.position.clone(),q:c.model.quaternion.clone(),bones:new Map([...c.bones].map(([n,b])=>[n,b.quaternion.clone()]))};
 if(p===1)return;
 c.reset('Idle_Loop',0);c.bike.visible=false;c.book.visible=false;if(c.cabin)c.cabin.visible=false;
 c.model.rotation.x=-Math.PI/2*p;align(c,finalPelvis.y);
 for(const f of feet){c.foot(f.side,f.p);const b=c.bone('foot_'+f.side);b.quaternion.copy(b.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(f.q));}
 c.arms(hands[0],hands[1]);c.root.updateMatrixWorld(true);
 let seatMin=Infinity;const inverseRoot=c.root.matrixWorld.clone().invert();c.model.traverse(o=>{if(o.skeleton)o.skeleton.update()});c.model.traverse(o=>{if(!o.isMesh||!o.visible)return;for(let i=0;i<o.geometry.attributes.position.count;i++){const v=V();o.getVertexPosition(i,v);v.applyMatrix4(o.matrixWorld).applyMatrix4(inverseRoot);if(Math.abs(v.x)<.20&&Math.abs(v.z)<.22)seatMin=Math.min(seatMin,v.y);}});
 if(Number.isFinite(seatMin)){c.model.position.y-=seatMin;c.root.updateMatrixWorld(true);for(const f of feet){c.foot(f.side,f.p);const b=c.bone('foot_'+f.side);b.quaternion.copy(b.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(f.q));}c.arms(hands[0],hands[1]);}if(p>.8){let blend=(p-.8)/.2;blend=blend*blend*(3-2*blend);c.model.position.lerp(endState.p,blend);c.model.quaternion.slerp(endState.q,blend);for(const [n,b]of c.bones)b.quaternion.slerp(endState.bones.get(n),blend);}c.root.updateMatrixWorld(true);
}
function solveWorldFoot(c,side,p,q){c.foot(side,c.root.worldToLocal(p.clone()));if(q){const b=c.bone('foot_'+side);b.quaternion.copy(b.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(q));}}
function seatContact(c,supportLocalY,anchor){let min=Infinity;c.root.updateMatrixWorld(true);const inverseRoot=c.root.matrixWorld.clone().invert();c.model.traverse(o=>{if(o.skeleton)o.skeleton.update()});c.model.traverse(o=>{if(!o.isMesh||!o.visible)return;for(let i=0;i<o.geometry.attributes.position.count;i++){const v=V();o.getVertexPosition(i,v);v.applyMatrix4(o.matrixWorld).applyMatrix4(inverseRoot);let inside=true;if(anchor){const world=v.clone().applyMatrix4(c.root.matrixWorld).sub(V(...anchor.support_position)),axis=V(...anchor.lying_axis),normal=V(-axis.z,0,axis.x);inside=Math.abs(world.dot(axis))<1.05&&Math.abs(world.dot(normal))<.375;}if(inside&&Math.abs(v.x)<.20&&Math.abs(v.z)<.22)min=Math.min(min,v.y);}});if(Number.isFinite(min))c.model.position.y+=supportLocalY+.007-min;c.root.updateMatrixWorld(true);}
function poseBedStage(c,anchor,stage,p){
 p=T.MathUtils.clamp(p,0,1);const smooth=p*p*(3-2*p),center=V(...anchor.support_position),axis=V(...anchor.lying_axis).normalize(),approach=V(...anchor.approach_position),out=approach.clone().sub(center);out.y=0;out.addScaledVector(axis,-out.dot(axis)).normalize();const edge=center.clone().addScaledVector(out,.34),outYaw=Math.atan2(out.x,out.z),endYaw=Math.atan2(axis.x,axis.z),right=V(Math.cos(outYaw),0,-Math.sin(outYaw));
 if(stage==='recline'){poseBedRecline(c,anchor,p);return;}
 // Capture exact static sleeping endpoint, keeping the logical root untouched.
 applyIndoorPose(c,{anchor});const finalFeet=['l','r'].map(side=>({side,p:c.bone('foot_'+side).getWorldPosition(V()).sub(V(c.root.position.x,0,c.root.position.z)).add(V(center.x,0,center.z)),q:c.bone('foot_'+side).getWorldQuaternion(new T.Quaternion())}));
 const finalHands=['l','r'].map(side=>local(c,c.bone('hand_'+side)));
 let yaw=outYaw;if(stage==='lift_legs'){const turn=T.MathUtils.clamp((p-.35)/.55,0,1),delta=Math.atan2(Math.sin(endYaw-outYaw),Math.cos(endYaw-outYaw));yaw+=delta*turn*turn*(3-2*turn);}c.root.rotation.y=yaw;
 c.setPose('idle',0);const standingPelvis=local(c,c.bone('pelvis')).y;c.reset('Idle_Loop',0);const idleArmQuats=new Map([...c.bones].filter(([n])=>/upperarm|lowerarm|hand/.test(n)).map(([n,b])=>[n,b.quaternion.clone()]));c.bike.visible=false;c.book.visible=false;if(c.cabin)c.cabin.visible=false;
 const floor=anchor.floor_y_m,height=center.y-c.root.position.y;
 let pelvisY=height+.085;if(stage==='sit_on_edge')pelvisY=(floor+standingPelvis)*(1-smooth)+(center.y+.085)*smooth-c.root.position.y;
 if(stage==='sit_on_edge'&&p<.65)pelvisY-=Math.sin(p/.65*Math.PI)*.08;align(c,pelvisY);
 const targets=finalFeet.map(f=>{const start=approach.clone().addScaledVector(right,f.side==='l'?.1:-.1);start.y=floor+c.soles[f.side];const flat=new T.Quaternion().setFromAxisAngle(V(0,1,0),outYaw).multiply(c.footRest[f.side]);const landing=edge.clone().addScaledVector(out,.34).addScaledVector(right,f.side==='l'?.1:-.1);landing.y=start.y;if(stage==='sit_on_edge'){const step=T.MathUtils.clamp((p-(f.side==='l'?0:.18))/.18,0,1),target=start.clone().lerp(landing,step);target.y+=Math.sin(step*Math.PI)*.065;return {...f,p:target,q:flat};}start.copy(landing);const lifted=start.clone();lifted.y=center.y+.24;const a=T.MathUtils.clamp(p/.35,0,1),b=T.MathUtils.clamp((p-.35)/.45,0,1),d=T.MathUtils.clamp((p-.8)/.2,0,1);const target=start.clone().lerp(lifted,a);if(b>0){const above=f.p.clone();above.y=center.y+.24;target.lerp(above,b);}if(d>0)target.lerp(f.p,d);return {...f,p:target,q:flat.slerp(f.q,b)};});
 for(const f of targets)solveWorldFoot(c,f.side,f.p,f.q);
 const handBlend=stage==='lift_legs'?T.MathUtils.clamp((p-.8)/.2,0,1):0;c.arms(V(.25,height+.14,-.08).lerp(finalHands[0],handBlend),V(-.25,height+.14,-.08).lerp(finalHands[1],handBlend));
 if(stage==='lift_legs'||p>.75)for(let iteration=0;iteration<3;iteration++){const before=c.model.position.y;seatContact(c,height,anchor);if(stage==='sit_on_edge'){let w=(p-.75)/.25;w=w*w*(3-2*w);c.model.position.y=before+(c.model.position.y-before)*w;}for(const f of targets)solveWorldFoot(c,f.side,f.p,f.q);}
 if(stage==='sit_on_edge'&&p<.3){let blend=p/.3;blend=blend*blend*(3-2*blend);for(const [n,q]of idleArmQuats)c.bone(n).quaternion.slerp(q,1-blend);}
 if(stage==='lift_legs'&&p>.9){const before={p:c.model.position.clone(),q:c.model.quaternion.clone(),bones:new Map([...c.bones].map(([n,b])=>[n,b.quaternion.clone()]))};poseBedRecline(c,anchor,0);let blend=(p-.9)/.1;blend=blend*blend*(3-2*blend);c.model.position.lerp(before.p,1-blend);c.model.quaternion.slerp(before.q,1-blend);for(const [n,b]of c.bones)b.quaternion.slerp(before.bones.get(n),1-blend);}
 c.root.updateMatrixWorld(true);
}
function poseChairTransition(c,anchor,p){
 p=T.MathUtils.clamp(p,0,1);const center=V(...anchor.support_position),approach=V(...anchor.approach_position),yaw=anchor.facing_yaw,floor=anchor.floor_y_m,smooth=p*p*(3-2*p);c.root.rotation.y=yaw;
 applyIndoorPose(c,{anchor,interaction_pose:'seated',activity:anchor.role});const finalPelvisWorld=c.bone('pelvis').getWorldPosition(V()).y;const end={p:c.model.position.clone(),q:c.model.quaternion.clone(),bones:new Map([...c.bones].map(([n,b])=>[n,b.quaternion.clone()]))},feet=['l','r'].map(side=>({side,p:c.bone('foot_'+side).getWorldPosition(V()).sub(V(c.root.position.x,0,c.root.position.z)).add(V(center.x,0,center.z)),q:c.bone('foot_'+side).getWorldQuaternion(new T.Quaternion())}));
 if(p===1)return;
 c.setPose('idle',0);const standingPelvis=local(c,c.bone('pelvis')).y;c.reset('Sitting_Idle_Loop',0);c.bike.visible=false;c.book.visible=false;if(c.cabin)c.cabin.visible=false;
 align(c,(floor+standingPelvis)*(1-smooth)+finalPelvisWorld*smooth-c.root.position.y);
 const footTargets=[];const right=V(Math.cos(yaw),0,-Math.sin(yaw));for(const f of feet){const start=approach.clone().addScaledVector(right,f.side==='l'?.1:-.1);start.y=floor+c.soles[f.side];const step=T.MathUtils.clamp((p-(f.side==='l'?0:.45))/.45,0,1),target=start.lerp(f.p,unitSmooth(step));target.y+=Math.sin(step*Math.PI)**2*.09;solveWorldFoot(c,f.side,target,f.q);footTargets.push({...f,p:target});}
 c.arms(V(.15,floor+.95-c.root.position.y,.15),V(-.15,floor+.95-c.root.position.y,.15));
 if(p>.8){let blend=(p-.8)/.2;blend=blend*blend*(3-2*blend);for(const [n,b]of c.bones)if(/upperarm|lowerarm|hand|spine|clavicle|neck|head/.test(n))b.quaternion.slerp(end.bones.get(n),blend);for(const f of footTargets)solveWorldFoot(c,f.side,f.p,f.q);}
 c.root.updateMatrixWorld(true);
}
export function applyIndoorContact(c,contact,seconds=0){
 const p=contact.stage_progress,stage=contact.interaction_stage;
 if(!Number.isFinite(p)||!contact.support_position)return {applied:false,reason:'missing_contact_record'};
 const anchor={...contact,role:contact.support_type==='bed'?'bed':'work_desk',interaction_pose:contact.support_type==='bed'?'lying':'seated'};
 if(['chair_align_side','chair_align_front','chair_leave_front','chair_leave_side'].includes(stage)){
  const from=contact.root_from_position,to=contact.root_to_position,dx=to[0]-from[0],dz=to[2]-from[2],distance=Math.hypot(dx,dz);if(distance<1e-6){c.setPose('idle',0);return {applied:true,stage};}
  const result=applyIndoorPose(c,{phase_kind:'indoor_move',distance_m:distance*p,speed_mps:distance/contact.phase_duration_seconds,grade:0,facing_yaw:Math.atan2(dx,dz)},seconds);
  if(stage==='chair_align_front'||stage==='chair_leave_front'){const stature=(c.profile.visual.height_m??1.6955)/1.6955,stride=.65*stature,cycle=distance*p/stride,bias=-Math.sign(c.root.worldToLocal(V(...contact.support_position)).x)*.08;c.reset('Walk_Loop',cycle*(c.clips.get('Walk_Loop')?.duration??1));c.model.position.y=-.06*stature;c.root.updateMatrixWorld(true);for(const [side,offset]of [['l',0],['r',.5]]){sampleGaitFoot(cycle+offset,stride,.12,gaitFoot);const z=gaitFoot.z,y=c.soles[side]+gaitFoot.lift;c.solve('thigh_'+side,'calf_'+side,'foot_'+side,c.target(V((side==='l'?.035:-.035)+bias,y,z)),c.target(V((side==='l'?.025:-.025)+bias,.65,.6)));const foot=c.bone('foot_'+side);foot.quaternion.copy(foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(c.root.getWorldQuaternion(new T.Quaternion()).multiply(c.footRest[side])));foot.updateWorldMatrix(false,true);}c.arms(V(.12,1.03,.16),V(-.12,1.03,.16));}c.root.updateMatrixWorld(true);return result;
 }
 if(['chair_sit','chair_stand','seated_settle','prepare_stand'].includes(stage)){
  anchor.approach_position=[anchor.support_position[0]+Math.sin(anchor.facing_yaw)*.28,anchor.floor_y_m,anchor.support_position[2]+Math.cos(anchor.facing_yaw)*.28];
  poseChairTransition(c,anchor,stage==='chair_sit'?p:stage==='chair_stand'?1-p:1);return {applied:true,stage};
 }
 const map={sit_edge:['sit_on_edge',p],stand_from_edge:['sit_on_edge',1-p],lift_feet:['lift_legs',p*.35],lower_feet:['lift_legs',(1-p)*.35],transfer:['lift_legs',.35+p*.65],transfer_to_edge:['lift_legs',.35+(1-p)*.65],recline:['recline',contact.contact_target_pose==='long_sit'?0:p],sit_up:['recline',contact.contact_source_pose==='long_sit'?0:1-p]};
 if(!map[stage])return {applied:false,reason:'unsupported_contact_stage',stage};
 poseBedStage(c,anchor,...map[stage]);return {applied:true,stage};
}
