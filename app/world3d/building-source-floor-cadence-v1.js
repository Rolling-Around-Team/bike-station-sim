import {runtimeFeatureSha256,resolveDisplayFacadeFloors} from './register-height-display-review-v1.js';
// Existing OSM tags, not a measured facade or independently verified storey map.
// Existing bounded source pins plus three separately audited neighboring OSM tag corrections.
// Exact original feature hashes retain source height/footprint and unverified status.
export const SOURCE_FLOOR_PINS=Object.freeze([{"sourceId":"way/926261474","name":"에스디생명공학","heightM":46,"floors":10,"featureSha256":"39a16d8e292652b2a28227edf4caf53503a182925e8738298d182ad38b2dac15"},{"sourceId":"way/825127378","name":"귀뚜라미 영업본부","heightM":47,"floors":11,"featureSha256":"977b719d7f6a3af7755fd8993999f1abb86c632063c4dab6ee8f34a6b0cceef5"},{"sourceId":"way/825127384","name":"보타닉파크타워3","heightM":48,"floors":11,"featureSha256":"fdd5c7ff9db881114cf9b83057f15d131fce25227c01e07a6feafab333cc2db6"},{"sourceId":"way/1460970850","name":"","heightM":48,"floors":11,"featureSha256":"054e9d9f1a40c3d389a20b7e02d8c7eb25087847d22c91b8ce4830eace528756"},{"sourceId":"way/1460972681","name":"","heightM":48,"floors":10,"featureSha256":"e5f772d134fec7281dacc36d391b543e164ff5a237a48926a6c8115307d3c0fd"},{"sourceId":"way/1460972682","name":"","heightM":48,"floors":10,"featureSha256":"4d495bc275c820492c9ce1159457f8fcc49f446f0486b0f2d8d6b14b8bef1e17"},{"sourceId":"way/1460972683","name":"","heightM":47,"floors":9,"featureSha256":"46ccbe0cb768a42cc5c8fd231c22db4aac92cf108f40ec850ce91cbeb2243fc3"},{"sourceId":"way/833234170","name":"FITI 시험연구원","heightM":46,"floors":9,"featureSha256":"261c17e4c505e7da39926d68bfd0e4c54b75d86fa4243d6da54c04a8beef9dfc"},{"sourceId":"way/862128097","name":"DM프라자I","heightM":28,"floors":5,"featureSha256":"8db305aba80b1823c06572eb16aa97cef83c1325c6b7d27d6dc52bdf8c22475d"},{"sourceId":"way/862128100","name":"메인텍 R&D센터","heightM":42,"floors":9,"featureSha256":"c7ee44b10da3619dbe9f69836f2bfc81246a99fdb4f86f2f4e713bb6ebec94d7"},{"sourceId":"way/1124318089","name":"J&P빌딩","heightM":48,"floors":11,"featureSha256":"355841dbf6b85eec91e24843c63bb97e1b108a9f7258c4bae371517615dae2c9"},{"sourceId":"way/833231014","name":"보타닉파크프라자","heightM":23,"floors":5,"featureSha256":"23d92dddf41ce8b8d7330276492680b963030a76949ee583a746ed3afb931031"},{"sourceId":"way/827636030","name":"코위버","heightM":47,"floors":10,"featureSha256":"f35a4a49b6dfe6feae00eabc1535a48a107d1ff3a7a19581c5b9809e2b352e92"},{"sourceId":"way/1457074058","name":"Botanic Gate","heightM":48,"floors":10,"featureSha256":"ed4b1090cc0d0c8b577e5ffcbbe3e4e3518123d7c8db206f01960bf64e2e218b"}].map(Object.freeze));
export const SOURCE_FLOOR_ASSUMPTIONS='OSM 높이·층수 태그는 미실측·미검증. 같은 높이 안의 균등 층간격과 창 배열은 예시이며 실제 외관 인증이 아닙니다.';
const project=([x,z])=>[(x-126.83)*88160,(37.565-z)*111320];
const pinById=new Map(SOURCE_FLOOR_PINS.map(p=>[p.sourceId,p]));
export function resolveBuildingFacadeFloors(height,id,metadata){
 const fallback=resolveDisplayFacadeFloors(height,id,metadata?.registerHeightReview),p=metadata?.sourceFloorCadence,pin=pinById.get(id);
 if(metadata?.registerHeightReview)return fallback; // Register evidence takes precedence, including fail-closed invalid evidence.
 if(!pin||!p||p.classification!=='bounded_osm_tag_floor_cadence'||p.sourceId!==id||p.featureSha256!==pin.featureSha256||p.heightM!==pin.heightM||p.floors!==pin.floors||p.heightVerified!==false||p.floorsVerified!==false||p.illustrativeSpacing!==true||height!==pin.heightM)return fallback;
 return pin.floors;
}
export async function attachSourceFloorCadence(city,data,{cryptoApi=globalThis.crypto}={}){
 const report={classification:'bounded_osm_tag_floor_cadence',sourceSnapshot:'2026-10-03',assumptions:SOURCE_FLOOR_ASSUMPTIONS,applied:[],rejected:[]};
 const plans=[];const reject=(id,reason)=>report.rejected.push({id,reason});
 if(city?.disposed||!Array.isArray(city?.buildings)||!(city?.buildingMetadata instanceof Map)||!Array.isArray(data?.buildings?.features))return report;
 for(const pin of SOURCE_FLOOR_PINS){
  const fs=data.buildings.features.filter(f=>f.properties?.source_id===pin.sourceId),bs=city.buildings.filter(b=>b.id===pin.sourceId),m=city.buildingMetadata.get(pin.sourceId);
  if(fs.length!==1||bs.length!==1||!m){reject(pin.sourceId,'missing_or_duplicate');continue;}
  const f=fs[0],b=bs[0],p=f.properties,r=f.geometry?.coordinates?.[0];
  if(f.id!==pin.sourceId||f.geometry?.type!=='Polygon'||f.geometry.coordinates.length!==1||p.boundary_clipped!==false||p.height_source!=='osm_height'||p.height_verified!==false||p.height_m!==pin.heightM||p.render_height_m!==pin.heightM||p.building_levels!==pin.floors||m.height!==pin.heightM||m.sourceHeightKnown!==true||b.height!==pin.heightM||!Array.isArray(r)||!Array.isArray(b.coords)||r.length!==b.coords.length||r.some((v,i)=>!Array.isArray(v)||v.length!==2||!v.every(Number.isFinite)||project(v).some((n,j)=>n!==b.coords[i]?.[j]))){reject(pin.sourceId,'source_or_renderer_mismatch');continue;}
  const snapshot=JSON.stringify(f);let digest;try{digest=await runtimeFeatureSha256(f,cryptoApi);}catch{reject(pin.sourceId,'digest_unavailable');continue;}
  if(digest!==pin.featureSha256||JSON.stringify(f)!==snapshot){reject(pin.sourceId,'changed_feature');continue;}
  const provenance=Object.freeze({classification:report.classification,sourceId:pin.sourceId,name:pin.name,heightM:pin.heightM,floors:pin.floors,featureSha256:digest,heightVerified:false,floorsVerified:false,illustrativeSpacing:true});
  plans.push({f,b,m,provenance,snapshot});
 }
 if(city.disposed)return report;
 // All async evidence checks finish before renderer-owned metadata is touched.
 for(const plan of plans){const {f,b,m,provenance,snapshot}=plan;if(data.buildings.features.filter(x=>x.properties?.source_id===provenance.sourceId).length!==1||!data.buildings.features.includes(f)||city.buildings.filter(x=>x.id===provenance.sourceId).length!==1||!city.buildings.includes(b)||city.buildingMetadata.get(provenance.sourceId)!==m||JSON.stringify(f)!==snapshot||m.height!==provenance.heightM||m.sourceHeightKnown!==true||b.height!==provenance.heightM||!Array.isArray(b.coords)||b.coords.length!==f.geometry.coordinates[0].length||f.geometry.coordinates[0].some((v,i)=>project(v).some((n,j)=>n!==b.coords[i]?.[j]))){reject(provenance.sourceId,'owner_changed');continue;}m.sourceFloorCadence=provenance;b.sourceFloorCadence=provenance;report.applied.push(provenance);}
 city.sourceFloorCadence=report;return report;
}
