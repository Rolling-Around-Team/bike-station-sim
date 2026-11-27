import * as T from '../vendor/three/three.module.js';
import {OrbitControls} from '../vendor/three/OrbitControls.js';
import {phaseGeometry} from './living-state.js';

// A deliberately isolated display section. Neither depth nor tunnel structure
// is an engine input. The resident's original root and recorded path are retained.
export const SCHEMATIC_RAIL_DEPTH=-8;
export function subwayEligibility(actor){
 if(!actor)return {ok:false,reason:'no_selection'};
 if(actor.phase!=='moving'||actor.mode!=='public_transport'||!['rail','subway','train'].includes(actor.segment?.network_mode))return {ok:false,reason:'not_recorded_rail_phase'};
 const geometry=actor.travelPhase?phaseGeometry(actor.segment,actor.travelPhase):actor.segment.geometry,points=geometry?.coordinates;
 if(geometry?.type!=='LineString'||!Array.isArray(points)||points.length<2||points.length>16384||points.some(p=>!Array.isArray(p)||p.length<2||!Number.isFinite(p[0])||!Number.isFinite(p[1]))||!points.some(p=>p[0]!==points[0][0]||p[1]!==points[0][1]))return {ok:false,reason:'rail_path_unavailable'};
 return {ok:true,points};
}
const project=([lng,lat])=>[(lng-126.83)*88160,(37.565-lat)*111320];
function ribbon(points,width,y,offset=0){
 const positions=[];
 for(let i=1;i<points.length;i++){const a=project(points[i-1]),b=project(points[i]),dx=b[0]-a[0],dz=b[1]-a[1],length=Math.hypot(dx,dz);if(length<1e-6)continue;const nx=-dz/length,nz=dx/length,lo=offset-width/2,hi=offset+width/2;
  for(const [p,o]of [[a,lo],[b,lo],[b,hi],[a,lo],[b,hi],[a,hi]])positions.push(p[0]+nx*o,y,p[1]+nz*o);
 }
 const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.computeVertexNormals();return geometry;
}
export class SubwayCutaway{
 constructor(world,{createControls=(camera,canvas)=>new OrbitControls(camera,canvas),doc=globalThis.document}={}){
  this.world=world;this.createControls=createControls;this.active=false;this.disposed=false;this.scene=new T.Scene();this.scene.background=new T.Color('#dbe5e8');this.camera=new T.PerspectiveCamera(42,1,.08,40000);this.train=new T.Group();this.train.position.y=SCHEMATIC_RAIL_DEPTH;this.scene.add(this.train);this.scene.add(new T.HemisphereLight(0xfff8e9,0x70838d,2.5));const sun=new T.DirectionalLight(0xfff5e6,3);sun.position.set(10,20,14);this.scene.add(sun);this.track=new T.Group();this.scene.add(this.track);this.reference=new T.Group();this.scene.add(this.reference);
  this.badge=doc?.createElement?.('div');if(this.badge){this.badge.className='subway-section-status';this.badge.setAttribute('role','status');Object.assign(this.badge.style,{position:'absolute',left:'12px',top:'76px',maxWidth:'min(380px, calc(100% - 24px))',padding:'10px 12px',background:'#15323beF',color:'#f6faf8',fontSize:'12px',lineHeight:'1.5',whiteSpace:'pre-line',borderRadius:'10px',pointerEvents:'none',zIndex:'4'});this.badge.hidden=true;world.canvas?.parentElement?.append(this.badge);}
  this.abort=new AbortController();world.canvas?.addEventListener?.('webglcontextlost',()=>this.stop('context_lost'),{signal:this.abort.signal});
 }
 get actor(){return this.world.actors?.find(a=>a.id===this.world.selected);}
 status(){const eligible=subwayEligibility(this.actor);return {enabled:this.active,available:eligible.ok&&!this.disposed&&!this.world.disposed&&!this.world.contextLost,reason:this.world.contextLost?'context_lost':eligible.reason??null,schematicDepthM:SCHEMATIC_RAIL_DEPTH,depthMeasured:false,residentId:this.active?this.actor?.id:null,recordedMode:this.active?this.actor?.segment?.network_mode:null,sourceCoordinate:this.active?[...this.actor.coordinate]:null,sourceTimeMinutes:this.active?this.world.time:null,displayCamera:this.active?this.camera.position.toArray():null,lastExit:this.lastExit??null};}
 clearGeometry(group){const geometries=new Set(),materials=new Set();group.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);});group.clear();for(const g of geometries)g.dispose();for(const m of materials)m.dispose();}
 buildPath(points){this.clearGeometry(this.track);for(const [width,y,offset,color,metalness]of [[3.25,-8.055,0,'#64717a',0],[.075,-7.965,-1.05,'#bbc8cc',.65],[.075,-7.965,1.05,'#bbc8cc',.65]])this.track.add(new T.Mesh(ribbon(points,width,y,offset),new T.MeshStandardMaterial({color,roughness:.7,metalness,side:T.DoubleSide})));}
 buildReference(){this.clearGeometry(this.reference);const p=[];for(const x of [-14,14])p.push(x,0,-18,x,0,18,x,0,-18,x,-8,-18);for(const z of [-18,18])p.push(-14,0,z,14,0,z);const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(p,3));this.reference.add(new T.LineSegments(geometry,new T.LineBasicMaterial({color:'#718b93',transparent:true,opacity:.65})));}
 setEnabled(enabled){
  if(typeof enabled!=='boolean')return {ok:false,reason:'invalid_value'};
  if(!enabled){this.stop('manual');return {ok:true,enabled:false};}
  if(this.disposed||this.world.disposed||this.world.contextLost)return {ok:false,reason:this.disposed||this.world.disposed?'disposed':'context_lost'};
  const actor=this.actor,eligibility=subwayEligibility(actor);if(!eligibility.ok)return eligibility;
  const character=this.world.characters?.get(actor.id);if(!character?.cabin||character.kind!=='seated')return {ok:false,reason:'rail_character_not_ready'};
  if(this.active)return {ok:true,enabled:true};
  try{this.buildPath(eligibility.points);this.buildReference();this.selection={id:actor.id,policy:this.world.policy,result:this.world.resultSnapshot,segment:actor.segment,travelPhase:actor.travelPhase};this.normalControlsEnabled=this.world.controls.enabled;this.world.controls.enabled=false;const[x,z]=project(actor.coordinate);this.lastOrigin=new T.Vector3(x,0,z);this.camera.aspect=this.world.camera.aspect;this.camera.position.set(x+16,1,z+20);this.camera.lookAt(x,-6.7,z);this.camera.updateProjectionMatrix();this.controls=this.createControls(this.camera,this.world.canvas);this.controls.target.set(x,-6.7,z);this.controls.minDistance=5;this.controls.maxDistance=90;this.controls.maxPolarAngle=Math.PI*.82;this.controls.enableDamping=false;this.controls.addEventListener('change',()=>{if(this.active&&!this.updating)this.world.render();});this.controls.update();this.active=true;if(this.badge)this.badge.hidden=false;return {ok:true,enabled:true};}
  catch(error){this.stop('initialization_failed');return {ok:false,reason:'display_update_failed'};}
 }
 stop(reason='manual'){const wasActive=this.active;this.active=false;this.lastExit=reason;this.controls?.dispose();this.controls=null;if(this.normalControlsEnabled!==undefined)this.world.controls.enabled=this.normalControlsEnabled;this.normalControlsEnabled=undefined;this.selection=null;if(this.badge)this.badge.hidden=true;return wasActive;}
 sync(){
  if(!this.active)return false;const actor=this.actor,s=this.selection,eligible=subwayEligibility(actor);
  if(this.disposed||this.world.disposed||this.world.contextLost||this.world.canvas?.hidden||!eligible.ok||actor.id!==s.id||this.world.policy!==s.policy||this.world.resultSnapshot!==s.result||actor.segment!==s.segment||actor.travelPhase!==s.travelPhase){this.stop(this.world.contextLost?'context_lost':'recorded_phase_changed');return false;}
  const[x,z]=project(actor.coordinate),origin=new T.Vector3(x,0,z),delta=origin.clone().sub(this.lastOrigin);this.updating=true;try{this.camera.position.add(delta);this.controls.target.add(delta);this.controls.update();}finally{this.updating=false;}this.lastOrigin.copy(origin);this.reference.position.set(x,0,z);if(this.camera.aspect!==this.world.camera.aspect){this.camera.aspect=this.world.camera.aspect;this.camera.updateProjectionMatrix();}const label=`${actor.name??actor.id} · ${actor.id} · 기록된 철도 이동\n지표 기준선 0 m / 표시 깊이 −8 m (도식)\n기록 경로의 수평 위치·시각을 그대로 재생합니다. 실제 터널 측량·구조가 아닙니다.`;if(this.badge&&this.badge.textContent!==label)this.badge.textContent=label;return true;
 }
 render(renderer){
  if(!this.sync())return false;const character=this.world.characters.get(this.actor.id);if(!character?.root.visible){this.stop('rail_character_not_ready');return false;}
  const root=character.root,parent=root.parent,index=parent?.children.indexOf(root),matrixAutoUpdate=root.matrixAutoUpdate;this.train.add(root);
  try{this.scene.updateMatrixWorld(true);renderer.render(this.scene,this.camera);}
  catch(error){this.stop('render_failed');throw error;}
  finally{this.train.remove(root);if(parent&&!this.world.disposed){parent.add(root);if(index>=0){parent.children.splice(parent.children.indexOf(root),1);parent.children.splice(index,0,root);}}root.matrixAutoUpdate=matrixAutoUpdate;root.updateMatrixWorld(true);}
  if(this.world.overlay?.layer)this.world.overlay.layer.hidden=true;if(this.world.facilityLayer?.layer)this.world.facilityLayer.layer.hidden=true;return true;
 }
 dispose(){if(this.disposed)return;this.stop('disposed');this.disposed=true;this.abort.abort();this.clearGeometry(this.track);this.clearGeometry(this.reference);this.scene.clear();this.badge?.remove();}
}
