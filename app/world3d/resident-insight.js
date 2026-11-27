// Read-only interpretation of recorded engine decisions. Never samples a new choice.
export const modeLabels={walk:'도보',private_bicycle:'개인 자전거',car:'자동차',public_transport:'대중교통',shared_bicycle:'따릉이',shared_bicycle_pt:'따릉이 + 대중교통'};
export const purposeLabels={home:'집',work:'직장',school:'학교',dining:'식사',1:'동행',6:'학원',8:'쇼핑',9:'여가',10:'식사',11:'방문',12:'용무'};
export function validProbabilities(choice){const ps=Object.values(choice?.probabilities??{});return ps.length>0&&Object.hasOwn(choice.probabilities,choice.selected_mode)&&ps.every(p=>Number.isFinite(p)&&p>=0&&p<=1)&&Math.abs(ps.reduce((a,b)=>a+b,0)-1)<1e-6}
const indexes=new WeakMap();
export function decisionInsight(actor,policy,time){
 let index=indexes.get(policy);if(!index){index=new Map();for(const c of policy.choices??[]){const event=(policy.events??[]).find(e=>e.event==='choice'&&e.choice_index===c.choice_index&&e.uuid===c.uuid&&e.trip_id===c.trip_id&&e.selected_mode===c.selected_mode&&Math.abs(e.time_minutes-c.time_minutes)<1e-8);if(!event)continue;const key=c.resident_id??c.uuid;if(!index.has(key))index.set(key,[]);index.get(key).push(c)}for(const cs of index.values())cs.sort((a,b)=>a.time_minutes-b.time_minutes||a.choice_index-b.choice_index);indexes.set(policy,index)}
 const all=index.get(actor.id)??index.get(actor.person.uuid)??[],trip=actor.trip;
 const records=trip?all.filter(c=>c.uuid===actor.person.uuid&&c.trip_id===trip.trip_id&&c.time_minutes<=time):[];
 const initial=records.find(c=>!c.replan)??null,latest=records.at(-1)??null;
 const valid=validProbabilities(latest);
 return {probabilityStatus:valid?'recorded':'missing_or_invalid',initial,latest,records,trip,phase:!trip?'not_decided':time>=trip.arrival_time?'completed':'current',decisionTime:latest?.time_minutes??null,probabilities:valid?latest.probabilities:null,selectedMode:latest?.selected_mode??null,unavailable:latest?.unavailable_reasons??{},destination:trip?.destination??null,purpose:trip?.purpose??null,coordinate:[...actor.coordinate]};
}
export function formatDecisionTime(t){if(!Number.isFinite(t))return '기록 없음';return `${t>=1440?Math.floor(t/1440)+1+'일 ':''}${String(Math.floor(t%1440/60)).padStart(2,'0')}:${String(Math.floor(t%60)).padStart(2,'0')}:${String(Math.floor(t*60%60)).padStart(2,'0')}`}
export function layoutCard(x,y,width,height,viewWidth,viewHeight){const w=Math.min(width,Math.max(0,viewWidth-16)),h=Math.min(height,Math.max(0,viewHeight-72));return {x:Math.max(8,Math.min(viewWidth-w-8,x-w/2)),y:Math.max(48,Math.min(viewHeight-h-24,y-h-20)),width:w,height:h}}
export function exclusionLabel(reason){return ({private_vehicle_not_at_actual_origin:'이 출발지에 개인 차량 없음',no_connected_route_or_available_accessible_stock:'연결 경로 또는 접근 가능한 재고 없음',stockout:'대여소 재고 없음',bicycle_unavailable:'자전거 이용 불가'})[reason]??String(reason).replaceAll('_',' ')}
