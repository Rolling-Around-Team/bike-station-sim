// Read-only explanation of engine-owned records. Never advances or repairs a trace.
const idDay=id=>typeof id==='string'&&/^d(0|[1-9]\d*)_.+/.test(id)?Number(id.match(/^d(\d+)_/)[1]):null;
const unique=values=>new Set(values).size===values.length;
const invalid=()=>({status:'unlinked',message:'계획·실행 기록 연결을 확인할 수 없습니다.'});
export function readResidentDayReceipt({result,policy,residentId,uuid,time}){
 const day=Number.isFinite(time)&&time>=0?Math.floor(time/1440):null;
 if(day===null||!result||!['baseline','scenario'].includes(policy))return invalid();
 const days=result.config?.days;
 if(!Number.isInteger(days)||days<1)return invalid();
 if(day>=days)return {status:'residual',day,message:'종료·잔여 기록입니다. 별도의 계획일이 아닙니다.'};
 const life=result.research?.daily_life,record=result.research?.detail_record;
 if(!Array.isArray(life?.person_days)||(life.mode==='preserved'&&life.person_days.length===0))return {status:'unknown',day,message:'이 결과에는 날짜별 계획·제외 근거가 없습니다.'};
 const people=result.population;
 if(!Array.isArray(people))return invalid();
 const matches=people.filter(p=>p?.resident_id===residentId||p?.uuid===uuid);
 if(matches.length!==1||matches[0].resident_id!==residentId||matches[0].uuid!==uuid||typeof uuid!=='string'||!uuid)return invalid();
 const schedule=record?.schedule_id,index=record?.replication_index;
 if(typeof schedule!=='string'||!schedule||life.schedule_id!==schedule||result.manifest?.plans_digest!==schedule||!Number.isInteger(index)||index<0||!Number.isInteger(record.seed))return invalid();
 if(record.replicates!==undefined&&(!Number.isInteger(record.replicates)||record.replicates<1||index>=record.replicates))return invalid();
 const replicate=result.uncertainty?.replicates?.[index];
 if((result.uncertainty?.replicates&&!replicate)||(replicate&&(replicate.schedule_id!==schedule||replicate.seed!==record.seed)))return invalid();
 if(result[policy]?.summary?.seed!==record.seed)return invalid();
 const plans=result.plans?.[uuid]?.trips,executed=result[policy]?.trips;
 if(!Array.isArray(plans)||!Array.isArray(executed))return invalid();
 const planIds=plans.map(t=>t?.trip_id);
 if(planIds.some(id=>idDay(id)===null||idDay(id)>=days)||!unique(planIds))return invalid();
 const rows=life.person_days.filter(r=>r?.resident_id===residentId||r?.uuid===uuid);
 if(rows.some(r=>r.resident_id!==residentId||r.uuid!==uuid||!Number.isInteger(r.day)||r.day<0||r.day>=days)||!unique(rows.map(r=>r.day)))return invalid();
 const row=rows.find(r=>r.day===day);
 if(!row||!Array.isArray(row.trip_ids)||!Array.isArray(row.omitted_source_trip_ids))return invalid();
 const ids=row.trip_ids,omitted=row.omitted_source_trip_ids,planned=planIds.filter(id=>idDay(id)===day);
 if(!unique(ids)||!unique(omitted)||[...ids,...omitted].some(id=>idDay(id)!==day)||omitted.some(id=>ids.includes(id))||ids.length!==planned.length||ids.some(id=>!planned.includes(id)))return invalid();
 const trips=executed.filter(t=>t?.resident_id===residentId||t?.uuid===uuid);
 if(trips.some(t=>t.resident_id!==residentId||t.uuid!==uuid||idDay(t.trip_id)===null||idDay(t.trip_id)>=days||!planIds.includes(t.trip_id))||!unique(trips.map(t=>t.trip_id)))return invalid();
 const actual=trips.filter(t=>idDay(t.trip_id)===day);
 if(actual.length!==ids.length||actual.some(t=>!ids.includes(t.trip_id)))return invalid();
 return {status:'linked',day,policy,replicationIndex:index,scheduleId:schedule,plannedCount:ids.length,executedCount:actual.length,omittedIds:[...omitted]};
}
export function renderResidentDayReceipt(host,receipt,{disclosureOpen=false}={}){
 const doc=host.ownerDocument,add=(tag,text,parent=host)=>{const node=doc.createElement(tag);node.textContent=text;parent.append(node);return node;};
 host.replaceChildren();host.className='resident-day-receipt';
 Object.assign(host.style,{minWidth:'0',maxWidth:'100%',overflowWrap:'anywhere'});
 add('strong','이 합성 날짜의 계획·실행 기록');
 if(receipt.status!=='linked'){add('p',receipt.message);return;}
 add('p',`합성 ${receipt.day+1}일 · ${receipt.policy==='baseline'?'기준':'비교'} 정책 · 상세 ${receipt.replicationIndex+1}회`);
 add('p',`계획 ${receipt.plannedCount}건 · 저장된 실행 ${receipt.executedCount}건`);
 if(receipt.omittedIds.length){const details=add('details','');details.open=disclosureOpen===true;const summary=add('summary',`최종 일정에서 제외된 원본 구간 ${receipt.omittedIds.length}건`,details);summary.style.minHeight='44px';const list=add('ul','',details);for(const id of receipt.omittedIds)add('li',id,list);}else add('p','제외 기록 없음');
 add('p','저장된 전체 실행기록 기준입니다. 제외 기록은 실행 실패나 실제 무외출을 뜻하지 않습니다. 실제 관측 일지가 아닌 합성 생활 가정입니다.');
}
// Capture before the parent card is removed. Only our native receipt summary
// is eligible; never look up user-supplied IDs or unrelated controls.
export function captureResidentDayReceiptFocus(host){
 const doc=host?.ownerDocument,summary=host?.querySelector('summary');
 return host?.isConnected&&summary&&doc?.activeElement===summary?{host,summary,doc}:null;
}
// Separate identity from the movement/probability card key: zero-trip days change too.
export function updateResidentDayReceipt(host,world,detail,previous,focusSnapshot=null){
 const result=world.resultSnapshot,record=result?.research?.detail_record,life=result?.research?.daily_life;
 const policy=world.policy===result?.baseline?'baseline':world.policy===result?.scenario?'scenario':null;
 const context=[host,result,world.policy,world.policyKey,detail.id,detail.person?.uuid,Math.floor(world.time/1440),record?.replication_index,record?.schedule_id,life?.schedule_id,result?.manifest?.plans_digest];
 if(previous&&context.every((value,i)=>Object.is(value,previous[i])))return previous;
 // A removed card host still owns its detached disclosure. Read its latest user
 // choice only when every record identity matches; never carry it to another day.
 const sameRecord=previous&&context.slice(1).every((value,i)=>Object.is(value,previous[i+1]));
 const disclosureOpen=Boolean(sameRecord&&previous[0]?.querySelector('details')?.open);
 renderResidentDayReceipt(host,readResidentDayReceipt({result,policy,residentId:detail.id,uuid:detail.person?.uuid,time:world.time}),{disclosureOpen});
 // The replacement is synchronous. Restore only if removal left focus on the
 // document body, not if another control acquired it in the meantime.
 const doc=host.ownerDocument;
 if(sameRecord&&focusSnapshot?.host===previous[0]&&focusSnapshot.doc===doc&&
    focusSnapshot.summary===previous[0]?.querySelector('summary')&&
    !focusSnapshot.summary.isConnected&&host.isConnected&&doc.activeElement===doc.body){
  host.querySelector('summary')?.focus({preventScroll:true});
 }
 return context;
}
