import {SourceAreaDisplay} from './source-area-display-v1.js';
export const SOURCE_AREA_DISPLAY_SHA256='2bcb9f58960357d2eef0553dcc78d5f420fa8e76d6d37c87464f0c9292a2d3ed';
const pending=new WeakMap();let ownerSequence=0;
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
function sourceNotice(world,state,documentImpl=globalThis.document){
 const container=documentImpl?.getElementById?.('sources-content');if(!container)return;
 let note=documentImpl.getElementById('source-area-display-notice');
 if(!note){note=documentImpl.createElement('section');note.id='source-area-display-notice';note.innerHTML='<h3>학교 주변 추가 표시 자료</h3><p>2026-10-11에 확인한 OpenStreetMap 학교 부지 2곳·운동공간 4곳·놀이터 3곳만 별도로 표시합니다. 기존 도로·건물 자료는 2026-10-03 기준이며, 전체 지도가 새로 갱신된 것은 아닙니다. 부지 경계는 출처 자료이고 색·거칠기·보도 폭과 줄눈은 표시 가정입니다. 실제 지면 재질은 확인하지 않았으며 주민 경로·목적지·교통 계산·연구 결과에는 연결하지 않습니다.</p><p><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL 1.0</a> · <a href="https://api.openstreetmap.org/api/0.6/map?bbox=126.831,37.552,126.838,37.559" target="_blank" rel="noopener">현재 자료의 공식 조회 원천</a> · 보관된 원천 도형</p><p data-source-area-status role="status"></p>';container.appendChild(note);}
 const owner=String(world.sourceAreaNoticeOwner);if(state==='loading')note.dataset.owner=owner;
 if(note.dataset.owner!==owner)return;
 const status=note.querySelector('[data-source-area-status]');if(status)status.textContent=state==='ready'?'추가 부지 표시 자료 확인 완료':state==='loading'?'추가 표시 자료를 확인하는 중':state==='unavailable'?'추가 표시 자료를 확인하지 못해 기존 지면을 유지합니다. 실험 계산은 계속 사용할 수 있습니다.':'추가 표시 세션이 종료되었습니다.';
}
export function updateSourceAreaDisplay(world){
 if(world.disposed||world.contextLost)return;
 world.sourceAreaDisplay?.update(world.camera.position,world.controls.target,{quality:world.displayQualityKey??'balanced',interior:Boolean(world.showInterior||world.subwayCutaway?.active||world.scenery?.cutawayBuilding)});
}
export function loadSourceAreaDisplay(world,{fetchImpl=globalThis.fetch,documentImpl=globalThis.document,timeoutMs=15000}={}){
 if(world.disposed||world.lifecycleAbort?.signal.aborted)return Promise.resolve(null);
 if(world.sourceAreaDisplay&&!world.sourceAreaDisplay.disposed)return Promise.resolve(world.sourceAreaDisplay);
 const prior=pending.get(world);if(prior?.scene===world.scene)return prior.promise;if(prior){prior.cancel();pending.delete(world);}
 const scene=world.scene,controller=new AbortController(),parentSignal=world.lifecycleAbort?.signal,generation=(world.sourceAreaDisplayGeneration??0)+1;
 world.sourceAreaDisplayGeneration=generation;world.sourceAreaNoticeOwner=++ownerSequence;
 const owned=()=>!world.disposed&&world.scene===scene&&world.sourceAreaDisplayGeneration===generation;
 const current=()=>owned()&&!controller.signal.aborted;let timedOut=false;
 let abortReject;const abortPromise=new Promise((_,reject)=>{abortReject=reject;});
 const onAbort=()=>{const e=new Error('Source display load aborted');e.name='AbortError';abortReject(e);};controller.signal.addEventListener('abort',onAbort,{once:true});
 const forwardAbort=()=>controller.abort();parentSignal?.addEventListener('abort',forwardAbort,{once:true});
 const token={scene,cancel(){controller.abort();sourceNotice(world,'disposed',documentImpl);},promise:null};pending.set(world,token);world.sourceAreaLoad=token;world.sourceAreaDisplayStatus={state:'loading',displayOnly:true};sourceNotice(world,'loading',documentImpl);
 const deadline=setTimeout(()=>{timedOut=true;controller.abort();},Number.isFinite(timeoutMs)&&timeoutMs>0?Math.min(timeoutMs,15000):15000);
 const work=async()=>{
  const response=await fetchImpl(new URL('./source-area-display-20261011.json',import.meta.url),{signal:controller.signal});
  if(!current())return null;if(!response.ok)throw Error('local_asset_unavailable');
  const bytes=await response.arrayBuffer();if(!current())return null;
  if(bytes.byteLength>64*1024||await digest(bytes)!==SOURCE_AREA_DISPLAY_SHA256)throw Error('integrity_mismatch');if(!current())return null;
  const data=JSON.parse(new TextDecoder().decode(bytes));if(data.schema!=='source_area_display_v1'||data.display_only!==true||data.features?.length!==9)throw Error('source_contract_mismatch');
  const layer=new SourceAreaDisplay(scene,data,{project:([x,z])=>[(x-126.83)*88160,(37.565-z)*111320],texture:world.landscapeGround?.textures?.[0]});
  if(!current()){layer.dispose();return null;}world.sourceAreaDisplay=layer;layer.setEnabled(true);updateSourceAreaDisplay(world);
  world.sourceAreaDisplayStatus={state:'ready',displayOnly:true,sourceRetrieved:data.provenance.retrieved_utc,features:9,materialsVerified:false};sourceNotice(world,'ready',documentImpl);if(current()&&!world.contextLost)world.render?.();return layer;
 };
 token.promise=Promise.race([work(),abortPromise]).catch(error=>{
  if(current()||(timedOut&&owned())){world.sourceAreaDisplay?.dispose();world.sourceAreaDisplay=null;world.sourceAreaDisplayStatus={state:'unavailable',displayOnly:true,reason:timedOut?'load_timeout':String(error?.message??error)};sourceNotice(world,'unavailable',documentImpl);}
  return null;
 }).finally(()=>{clearTimeout(deadline);parentSignal?.removeEventListener('abort',forwardAbort);controller.signal.removeEventListener('abort',onAbort);if(pending.get(world)===token)pending.delete(world);if(world.sourceAreaLoad===token)world.sourceAreaLoad=null;});
 return token.promise;
}
