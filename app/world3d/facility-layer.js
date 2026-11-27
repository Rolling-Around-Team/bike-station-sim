import * as T from '../vendor/three/three.module.js';
import {mergeGeometries} from '../vendor/three/BufferGeometryUtils.js';
import {project} from './city-scenery.js';
import {FACILITY_KINDS,normalizeFacilities,relatedFacilities,isRelatedFacility,facilityStatus,facilityCandidates,facilityRelation} from './transport-facilities.js';
import {decisionInsight,formatDecisionTime} from './resident-insight.js';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons={bus_stop:'<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 6h8M8 18v3m8-3v3"/><circle cx="8" cy="15" r="1"/><circle cx="16" cy="15" r="1"/>',rail_station:'<rect x="4" y="3" width="16" height="14" rx="4"/><path d="M5 11h14M8 17l-3 4m11-4 3 4M9 6h6"/>',subway_entrance:'<path d="M3 5h8v6h6v6h4M5 19l11-11m-6 0h6v6"/>',taxi_stand:'<path d="M4 17v3m16-3v3M3 16v-5l3-5h12l3 5v5H3zm0-5h18M9 6V3h6v3M6 14h2m8 0h2"/>',bike_station:'<circle cx="6" cy="16" r="4"/><circle cx="18" cy="16" r="4"/><path d="M6 16l5-8 4 8H6m5-8h6l1 8M9 5h4m3 0h3l1 3"/>'};
const svg=kind=>`<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${icons[kind]??icons.bus_stop}</svg>`;
// Street observations are local scenes. The existing route-related3000m
// exception must not project a distant facility onto a nearby building.
export function localStreetFacilityItems(items,cameraMode,viewDistance){return cameraMode==='street'?items.filter(p=>p.distance<Math.max(250,Math.min(1800,viewDistance*2.2))):items;}
const overlaps=(a,b)=>a.x<b.x+b.width&&a.x+a.width>b.x&&a.y<b.y+b.height&&a.y+a.height>b.y;
// DOM-only zoom policy. Distances and source-located GPU signs are unchanged.
export function facilityLabelScale(distance,fov,height){return Number.isFinite(distance)&&distance>=0&&Number.isFinite(fov)&&fov>0&&fov<180&&Number.isFinite(height)&&height>0?2*distance*Math.tan(fov*Math.PI/360)/height:null;}
export function compactFacilityLabels(previous,scale){if(!Number.isFinite(scale))return Boolean(previous);return previous?scale>.18:scale>=.24;}
const paddedOverlap=(a,b)=>overlaps({x:a.x-3,y:a.y-3,width:a.width+6,height:a.height+6},{x:b.x-3,y:b.y-3,width:b.width+6,height:b.height+6});
export function layoutFacilityLabels(items,{width,height,compact=false,selectedId=null,focusedId=null,hoverId=null,previousIds=[],reserved=[],focusedRect=null,hoveredRect=null}={}){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return [];
 const previous=new Map(previousIds.map((id,i)=>[id,i])),rank=p=>p.f.id===focusedId?0:p.f.id===hoverId?1:p.f.id===selectedId?2:p.related?3:4;
 const ordered=items.filter(p=>Number.isFinite(p.screenX)&&Number.isFinite(p.screenY)).map((p,index)=>({...p,index})).sort((a,b)=>rank(a)-rank(b)||(a.priority??3)-(b.priority??3)||(previous.get(a.f.id)??Infinity)-(previous.get(b.f.id)??Infinity)||a.index-b.index),placed=[],occupied=reserved.filter(r=>[r.x,r.y,r.width,r.height].every(Number.isFinite)&&r.width>0&&r.height>0),limit=width<600?8:12;
 for(const p of ordered){if(placed.length>=limit)break;const named=!compact||rank(p)<4,w=named?155:44,h=44,y=p.screenY-h,center=p.screenX-w/2;
  // Expanded cards always contain the original 44px anchor target. Moving
  // between these horizontal placements cannot throw the pointer off its pin.
  const interactionRect=p.f.id===focusedId?focusedRect:p.f.id===hoverId?hoveredRect:null,lefts=named?(interactionRect?.width===155&&interactionRect.nameLeft?[p.screenX+22-w,p.screenX-22]:[p.screenX-22,p.screenX+22-w]):[center];
  let box=null;for(const x of lefts){const r={x,y,width:w,height:h};if(x<6||x+w>width-6||y<46||y+h>height-46||occupied.some(o=>paddedOverlap(r,o)))continue;box=r;break;}
  let heldForFocus=false;
  if(!box&&p.f.id===focusedId&&focusedRect){const r=focusedRect;if([r.x,r.y,r.width,r.height].every(Number.isFinite)&&r.width===155&&r.height===44&&r.x>=6&&r.x+r.width<=width-6&&r.y>=46&&r.y+r.height<=height-46&&!occupied.some(o=>paddedOverlap(r,o))){box={...r};heldForFocus=true;}}
  let hoverExpansionBlocked=false;
  // A44px pin can fit when neither named-card side fits. Keep that same pin
  // rather than remove/recreate it under a stationary pointer. Its full native
  // title, accessible name and click-to-inspector remain available.
  if(!box&&compact&&p.f.id===hoverId&&p.f.id!==focusedId&&p.f.id!==selectedId&&!p.related){const r={x:p.screenX-22,y,width:44,height:44};if(r.x>=6&&r.x+44<=width-6&&r.y>=46&&r.y+44<=height-46&&!occupied.some(o=>paddedOverlap(r,o))){box=r;hoverExpansionBlocked=true;}}
  if(!box)continue;occupied.push(box);placed.push({...p,...box,compact:!named||hoverExpansionBlocked,nameLeft:heldForFocus?Boolean(focusedRect.nameLeft):named&&!hoverExpansionBlocked&&box.x<p.screenX-22,heldForFocus,hoverExpansionBlocked});
 }
 return placed;
}
function releaseFacilityNode(node){for(const event of ['onclick','onpointerenter','onpointerleave','onfocus','onblur'])node[event]=null;node.remove();}
export class FacilityLayer{
 constructor(world,{data,network}){this.world=world;this.network=network;this.items=normalizeFacilities(data).map(f=>f.kind==='bike_station'?{...f,reference_only:true,coordinates_used_by_engine:false,location_role_label:'서울시 등록 참고 위치 · 현재 가상 운영 위치와 구별'}:f);this.referenceItems=this.items;this.byId=new Map(this.items.map(f=>[f.id,f]));this.filters=new Set(Object.keys(FACILITY_KINDS));this.nodes=new Map();this.instances=new Map();this.abort=new AbortController();this.group=new T.Group();this.group.name='Source-located transport symbols';world.scene.add(this.group);this.layer=document.createElement('div');this.layer.className='facility-label-layer';this.layer.setAttribute('aria-label','교통시설 위치');world.canvas.parentElement?.append(this.layer);this.card=document.createElement('section');this.card.className='facility-info-card';this.card.hidden=true;world.overlay.panel.append(this.card);this.matrix=new T.Matrix4();this.quaternion=new T.Quaternion();this.scale=new T.Vector3();this.position=new T.Vector3();this.projected=new T.Vector3();
 for(const[kind,style]of Object.entries(FACILITY_KINDS)){const pole=new T.CylinderGeometry(.075,.075,2,6).translate(0,1,0),sign=new T.BoxGeometry(.85,.7,.18).translate(0,2.05,0),geometry=mergeGeometries([pole,sign],false);pole.dispose();sign.dispose();const mesh=new T.InstancedMesh(geometry,new T.MeshBasicMaterial({color:'#ffffff',depthTest:false,transparent:true,opacity:.8}),120);mesh.count=0;mesh.frustumCulled=false;mesh.userData={kind:'facility',facilityKind:kind};mesh.name=style.label+' location symbols';this.instances.set(kind,mesh);this.group.add(mesh)}
 globalThis.addEventListener?.('pagehide',()=>this.dispose(),{once:true,signal:this.abort.signal});
 }
 syncPolicy(){const policy=this.world.policy;if(this.runtimePolicy===policy)return;this.runtimePolicy=policy;this.runtimeItems=(policy?.stations??[]).map(s=>({id:'scenario:'+String(s.station_id),kind:'bike_station',station_id:String(s.station_id),name:s.name??String(s.station_id),coordinate:[s.lon,s.lat],runtime_station:true,source_station_id:s.source_station_id??null,source_id:'simulation:'+String(s.station_id),reference_only:false,coordinates_used_by_engine:true,reference_date:'현재 실행 결과',location_role_label:'현재 가상 실험 배치 · 실제 설치·영업 정보가 아님',model_stop_ids:[],service_ids:[]}));this.items=[...this.referenceItems.filter(f=>f.kind!=='bike_station'||!this.runtimeItems.some(s=>Math.abs(s.coordinate[0]-f.coordinate[0])<1e-8&&Math.abs(s.coordinate[1]-f.coordinate[1])<1e-8)),...this.runtimeItems];this.byId=new Map([...this.referenceItems,...this.runtimeItems].map(f=>[f.id,f]));this.lastBuild=-Infinity;this.panelKey=null;}
 setFilter(kind,enabled){if(!FACILITY_KINDS[kind])return;this.labelOrder=[];if(enabled)this.filters.add(kind);else this.filters.delete(kind);this.lastBuild=-Infinity;this.update(true);this.world.render();}
 choose(id){const f=this.byId.get(String(id));if(!f)return;this.selectedId=f.id;const o=this.world.overlay;o.returnFocus=document.activeElement;o.panelMode='facility';o.panel.hidden=false;o.card.hidden=true;this.card.hidden=false;this.world.canvas.closest?.('.world-stage-layout')?.classList.add('inspector-open');document.getElementById('world-inspector-toggle')?.setAttribute('aria-expanded','true');const title=o.panel.querySelector('.inspector-heading strong');if(title)title.textContent='교통시설 정보';this.panelKey=null;this.updatePanel();this.world.resize();}
 selectInstance(mesh,index){const id=this.instanceIds?.get(mesh.userData.facilityKind)?.[index];if(id)this.choose(id);}
 updatePanel(){const w=this.world,o=w.overlay;if(o.panelMode!=='facility'||o.panel.hidden){this.card.hidden=true;return;}const f=this.byId.get(this.selectedId);if(!f){this.card.hidden=false;this.card.textContent='선택한 시설은 현재 실험 결과에 없습니다';return;}this.card.hidden=false;const status=facilityStatus(f,{policy:w.policy,time:w.time,candidates:w.frameInput?.candidates??w.data?.modelStations??[]});if(this.panelKey!==f.id){this.panelKey=f.id;const source=String(f.source_url??''),safe=/^https:\/\//.test(source)?source:null;this.card.innerHTML=`<div class="facility-info-title" style="color:${FACILITY_KINDS[f.kind].color}">${svg(f.kind)}<h3>${escape(f.name||FACILITY_KINDS[f.kind].label)}</h3></div><p>${escape(FACILITY_KINDS[f.kind].label)}</p><p class="facility-role">${escape(f.location_role_label??f.location_role??'출처의 시설 표시 지점')}</p>${String(f.geometry_method??'').includes('centroid')?'<p>원자료 면시설의 표시용 대표점입니다. 측량된 승강 지점이 아닙니다.</p>':''}${f.kind==='bus_stop'?`<p>정류소 번호 ${escape(f.ars_id??'확인되지 않음')} · 방향: ${escape(f.direction??'방향 정보 없음')}</p>`:f.direction?`<p>방향: ${escape(f.direction)}</p>`:''}<p class="facility-relation"></p><p>${f.reference_only?'참고 지리시설 · 이 시설의 사용을 엔진이 계산하지 않음':'계산 네트워크와 연결된 시설'}</p>${f.coordinates_used_by_engine===false?'<p>이 표시 지점 자체를 경로 계산 좌표로 사용하지 않습니다.</p>':''}${f.kind==='subway_entrance'?'<p>개별 출입구 위치입니다. 해당 출입구를 이용하는 경로는 계산하지 않습니다.</p>':''}${f.kind==='taxi_stand'?'<p>택시 승강장 POI만 표시합니다. 택시 수단·배차·운행은 이 모형에서 계산하지 않습니다.</p>':''}${f.kind==='bike_station'?'<div class="facility-stock"></div><p class="facility-events"></p><p class="facility-candidate"></p><p>재고는 현재 실험 시각의 모의 재고이며 실시간 운영정보가 아닙니다. 거치대 수는 현재 재고나 강제 반납 정원을 뜻하지 않습니다.</p>':''}<p class="facility-time"></p><p class="small">자료 기준일 ${escape(f.reference_date??'원출처 참조')}<br>시설 좌표 ${f.coordinate.map(v=>v.toFixed(6)).join(', ')}<br>기호 크기·형상은 표시용입니다.</p>${safe?`<a href="${escape(safe)}" target="_blank" rel="noopener">시설 원출처</a>`:''}<details><summary>자료 식별자와 계산 연결</summary><p>${escape(f.source_id??f.id)}</p><p>계산 모형에 연결된 노선: ${escape((f.service_refs??[]).join(', ')||'연결 기록 없음 · 실제 운행 여부와 별개')}</p><p>모델 정차 지점: ${escape((f.model_stop_ids??[]).join(', ')||'직접 연결 없음')}</p><p>참고 연결: ${escape((f.related_model_stop_ids??[]).join(', ')||'없음')}</p></details>`;}
 const set=(sel,text)=>{const e=this.card.querySelector(sel);if(e&&e.textContent!==text)e.textContent=text};set('.facility-time','현재 관찰 시각 '+formatDecisionTime(w.time));set('.facility-stock',status.active?`현재 재고 ${status.inventory===null?'기록 없음':status.inventory+'대'}`:status.referenceMoved?'원등록 위치 · 이번 가상 배치는 다른 좌표에 있습니다':'이번 가상 실험 대상 아님 · 현실 영업 여부와 별개');set('.facility-events',`이 시각까지 대여 ${status.pickups}건 · 반납 ${status.returns}건`);set('.facility-candidate',status.candidate?'계산 후보 대여소에 포함':'등록 지리자료에 표시 · 이번 모형 후보에는 미포함');const related=this.related??{stops:new Set(),stations:new Set()};set('.facility-relation',facilityRelation(f,related)==='related_reference_poi'?'선택 경로 정차 지점과 연결된 참고 POI · 해당 출입구 사용은 계산하지 않음':isRelatedFacility(f,related)?'선택 주민의 기록된 이동 경로와 관련된 시설':'현재 선택 주민 경로와 별도로 표시하는 지리시설');
 }
 update(force=false){const w=this.world;if(this.disposed)return;this.syncPolicy();this.layer.hidden=Boolean(w.canvas.hidden)||Boolean(w.showInterior);this.group.visible=!this.layer.hidden;if(this.layer.hidden){this.updatePanel();return;}const now=performance.now(),rect=w.canvas.getBoundingClientRect();if(!rect.width||!rect.height)return;const chosen=w.actors.find(a=>a.id===w.selected),distance=w.camera.position.distanceTo(w.controls.target),choiceKey=chosen?decisionInsight(chosen,w.policy,w.time).latest?.choice_index:null,streetViewKey=w.cameraMode==='street'?[w.controls.target.x,w.controls.target.z,distance].join(':'):null;if(force||this.streetViewKey!==streetViewKey||this.cameraMode!==w.cameraMode||this.choiceKey!==choiceKey||now-(this.lastBuild??-Infinity)>=200||this.policy!==w.policy||this.actorId!==w.selected){this.lastBuild=now;this.streetViewKey=streetViewKey;this.cameraMode=w.cameraMode;this.choiceKey=choiceKey;this.policy=w.policy;this.actorId=w.selected;this.related=relatedFacilities(chosen,w.policy,w.time,this.network);this.visibleItems=localStreetFacilityItems(facilityCandidates(this.items,{camera:w.camera.position,target:w.controls.target,viewDistance:distance,filters:this.filters,related:this.related,policy:w.policy,project,limit:120}),w.cameraMode,distance).map(p=>({f:p.facility,x:p.x,z:p.z,d:p.distance,priority:p.priority,related:isRelatedFacility(p.facility,this.related)}));this.instanceIds=new Map();for(const[k,m]of this.instances){m.count=0;this.instanceIds.set(k,[])}const size=Math.max(1,Math.min(55,distance*.008));for(const p of this.visibleItems){const m=this.instances.get(p.f.kind),i=m.count++;this.position.set(p.x,.01,p.z);this.scale.setScalar(size);this.matrix.compose(this.position,this.quaternion,this.scale);m.setMatrixAt(i,this.matrix);m.setColorAt(i,new T.Color(p.f.kind==='bike_station'&&p.f.reference_only?'#829594':FACILITY_KINDS[p.f.kind].color));this.instanceIds.get(p.f.kind).push(p.f.id)}for(const m of this.instances.values()){m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;}}
 this.updateLabels(rect,distance,choiceKey);this.updatePanel();
 }
 updateLabels(rect,distance,choiceKey){
  if(this.disposed)return;const w=this.world;this.updatingLabels=true;
  try{
   const context=[w.cameraMode,w.selected,choiceKey,[...this.filters].join(',')].join('|');
   if(this.labelContext!==context||this.labelPolicy!==w.policy){this.labelOrder=[];this.labelContext=context;this.labelPolicy=w.policy;}
   const scale=facilityLabelScale(distance,w.camera.fov,rect.height);this.labelsCompact=compactFacilityLabels(this.labelsCompact,scale);
   const reserved=[],reserveNode=node=>{if(!node||node.hidden)return;const r=node.getBoundingClientRect();if(r.width&&r.height)reserved.push({x:r.left-rect.left,y:r.top-rect.top,width:r.width,height:r.height});};
   reserveNode(w.overlay.tracker);for(const node of w.overlay.nodes.values())reserveNode(node);
   for(const node of document.querySelectorAll?.('.world-toolbar,#world-message,#zoom-in,#zoom-out,#zoom-reset,#world-north,.map-attribution,.world-key-tip,#world-scale,.world-tools-disclosure[open] .world-tools-content')??[])reserveNode(node);
   w.camera.updateMatrixWorld();const projected=[];
   for(const p of this.visibleItems??[]){const point=this.projected.set(p.x,Math.max(2,distance*.012),p.z),behind=point.clone().applyMatrix4(w.camera.matrixWorldInverse).z>=0;point.project(w.camera);if(behind||point.z<-1||point.z>1||Math.abs(point.x)>1||Math.abs(point.y)>1)continue;projected.push({...p,screenX:(point.x*.5+.5)*rect.width,screenY:(-point.y*.5+.5)*rect.height});}
   const selectedId=w.overlay.panelMode==='facility'&&!w.overlay.panel.hidden?this.selectedId:null;
   const placed=layoutFacilityLabels(projected,{width:rect.width,height:rect.height,compact:this.labelsCompact,selectedId,focusedId:this.focusedId,hoverId:this.hoverId,previousIds:this.labelOrder??[],reserved,focusedRect:this.labelRects?.get(this.focusedId),hoveredRect:this.labelRects?.get(this.hoverId)}),used=new Set(placed.map(p=>p.f.id));
   // An intentional source/filter removal or real viewport exit has an
   // explicit navigation target. A still-onscreen focused facility obstructed
   // by current UI instead hands off to that SAME facility's inspector.
   if(this.focusedId&&!used.has(this.focusedId)){
    const id=this.focusedId,eligible=(this.visibleItems??[]).some(p=>p.f.id===id),onscreen=projected.some(p=>p.f.id===id);
    if(eligible&&onscreen)this.queueFocusedFacilityInspector(id);
    else{this.lastLabelFocusTransfer={id,reason:!eligible?'filtered_or_policy_removed':'outside_view',destination:'inspector_toggle'};this.focusedId=null;const target=document.getElementById('world-inspector-toggle')??w.canvas;target?.focus?.({preventScroll:true});}
   }
   if(this.pendingFocusHandoff&&!used.has(this.pendingFocusHandoff.id)&&placed.length>=(rect.width<600?8:12)){const removed=placed.pop();used.delete(removed.f.id);}
   // Remove stale nodes before adding new ones, keeping the DOM bound exact.
   for(const[id,node]of this.nodes)if(!used.has(id)&&this.pendingFocusHandoff?.id!==id){if(this.hoverId===id)this.hoverId=null;releaseFacilityNode(node);this.nodes.delete(id);}
   for(const p of placed){let node=this.nodes.get(p.f.id);if(!node){
    node=document.createElement('button');node.type='button';node.className='facility-map-label';node.dataset.facilityId=p.f.id;node.innerHTML='<i class="facility-icon-badge" aria-hidden="true">'+svg(p.f.kind)+'</i><span class="facility-label-text"></span>';
    node.onclick=()=>this.choose(p.f.id);
    node.onpointerenter=e=>{if(e.pointerType==='touch')return;this.hoverId=p.f.id;if(!this.updatingLabels)this.world.render();};
    node.onpointerleave=()=>{if(this.hoverId===p.f.id){this.hoverId=null;if(!this.updatingLabels)this.world.render();}};
    node.onfocus=()=>{this.focusedId=p.f.id;if(!this.updatingLabels)this.world.render();};
    node.onblur=()=>{if(this.focusedId===p.f.id){this.focusedId=null;if(!this.updatingLabels)this.world.render();}};
    this.layer.append(node);this.nodes.set(p.f.id,node);
   }
   const stock=p.f.kind==='bike_station'?facilityStatus(p.f,{policy:w.policy,time:w.time,candidates:w.frameInput?.candidates??w.data?.modelStations??[]}):null,label=(p.f.name||FACILITY_KINDS[p.f.kind].label)+(p.f.kind==='bus_stop'&&p.f.ars_id?' ['+p.f.ars_id+']':'')+(stock?.active?' · '+(stock.inventory??'—')+'대':'');
   node.querySelector('.facility-label-text').textContent=label;node.title=FACILITY_KINDS[p.f.kind].label+' · '+label+' · '+(p.f.reference_only?'참고 시설':'모델 연결 시설')+(p.related?' · 선택 경로 관련':'');node.setAttribute('aria-label',node.title);
   node.classList.toggle('facility-compact',p.compact);node.classList.toggle('facility-name-left',Boolean(p.nameLeft));node.classList.toggle('route-related',p.related);node.classList.toggle('reference-only',Boolean(p.f.reference_only));node.classList.toggle('facility-operating',Boolean(p.f.runtime_station));node.classList.toggle('facility-selected',p.f.id===selectedId);node.style.setProperty('--facility-color',p.f.kind==='bike_station'&&p.f.reference_only?'#829594':FACILITY_KINDS[p.f.kind].color);Object.assign(node.style,{left:p.x+'px',top:p.y+'px',width:p.width+'px'});
   }
   this.labelOrder=placed.map(p=>p.f.id);this.labelRects=new Map(placed.map(p=>[p.f.id,{x:p.x,y:p.y,width:p.width,height:p.height,nameLeft:p.nameLeft}]));this.labelLayoutStats={scale,compact:this.labelsCompact,named:placed.filter(p=>!p.compact).length,icons:placed.filter(p=>p.compact).length,targets:placed.map(p=>({id:p.f.id,x:p.x,y:p.y,width:p.width,height:p.height,compact:p.compact,related:p.related,selected:p.f.id===selectedId,heldForFocus:p.heldForFocus,hoverExpansionBlocked:p.hoverExpansionBlocked})),focusTransfer:this.lastLabelFocusTransfer??null};
  }finally{this.updatingLabels=false;}

 }
 queueFocusedFacilityInspector(id){
  if(this.pendingFocusHandoff?.id===id)return;
  const ticket={id};this.pendingFocusHandoff=ticket;
  // This runs after layout has returned. choose() may resize/render; keeping
  // the ticket until focus reaches the inspector protects the original node
  // during that nested render and prevents recursive handoff scheduling.
  queueMicrotask(()=>{
   if(this.disposed||this.pendingFocusHandoff!==ticket)return;
   const node=this.nodes.get(id);
   if(this.focusedId!==id||document.activeElement!==node||!this.byId.has(id)){this.pendingFocusHandoff=null;this.world.render();return;}
   this.focusedId=null;if(this.hoverId===id)this.hoverId=null;
   try{
    this.choose(id);
    // closeDetails() must retain a connected return target after the map pin
    // is removed. The same-facility button below additionally retries that pin.
    this.world.overlay.returnFocus=document.getElementById('world-inspector-toggle')??this.world.canvas;
    if(this.focusReturnButton){this.focusReturnButton.onclick=null;this.focusReturnButton.remove();}
    const button=document.createElement('button');button.type='button';button.className='facility-focus-return';button.dataset.facilityId=id;
    button.textContent=(this.byId.get(id).name||FACILITY_KINDS[this.byId.get(id).kind].label)+' · 지도 표시로 돌아가기';button.setAttribute('aria-label',button.textContent);
    button.onclick=()=>{this.world.overlay.closeDetails();this.world.render();const pin=this.nodes.get(id);if(pin)pin.focus({preventScroll:true});};
    // The inspector itself scrolls. Keep the named control at the top of
    // its card and reveal that region without scrolling the document/window.
    this.card.prepend(button);this.world.overlay.panel.scrollTop=0;this.focusReturnButton=button;button.focus({preventScroll:true});
    this.lastLabelFocusTransfer={id,reason:'focused_facility_obstructed',destination:'same_facility_inspector'};
   }finally{this.pendingFocusHandoff=null;this.world.render();}
  });
 }

 dispose(){this.disposed=true;this.pendingFocusHandoff=null;if(this.focusReturnButton){this.focusReturnButton.onclick=null;this.focusReturnButton.remove();this.focusReturnButton=null;}this.abort.abort();for(const node of this.nodes.values())releaseFacilityNode(node);this.nodes.clear();this.hoverId=null;this.focusedId=null;this.layer.remove();this.card.remove();if(this.world.overlay.panelMode==='facility')this.world.overlay.closeDetails();this.group.removeFromParent();for(const mesh of this.instances.values()){mesh.geometry.dispose();mesh.material.dispose()}this.instances.clear();this.items=[];this.byId.clear();}
}
