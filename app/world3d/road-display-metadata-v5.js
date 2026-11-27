// Display-only OSM tags recovered by exact source ID. The original thirteen
// scene assets and all engine inputs retain their existing integrity contract.
export const ROAD_DISPLAY_SHA256='982df86f28659f3c45eb9811404403543de6cfc82167b1b588d10e698e0894c2';
export const ROAD_RUNTIME_SHA256='9950b241c50ae3e6876b6c2aed9a7eaac7dfc6b429392de710126573e5b4bc81';
const digest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
export function validateRoadDisplayMetadata(data,roads){
 const fail=()=>{throw Error('도로 표시 태그의 원자료 연결을 확인할 수 없습니다');};
 if(data?.schema!=='gangseo_transport_display_tags_v5'||data.display_only!==true||data.runtime_sha256!==ROAD_RUNTIME_SHA256||!data.tags_by_source_id||Array.isArray(data.tags_by_source_id)||typeof data.tags_by_source_id!=='object')fail();
 const ids=new Set((roads?.features??[]).map(f=>String(f.properties?.source_id)));
 if(ids.size!==data.matched_source_ids||ids.has('undefined'))fail();
 const entries=Object.entries(data.tags_by_source_id);
 if(entries.length!==data.tagged_roads)fail();
 for(const[id,tags]of entries)if(!ids.has(id)||!tags||typeof tags!=='object'||Array.isArray(tags)||Object.values(tags).some(value=>typeof value!=='string'))fail();
 return data;
}
export async function loadRoadDisplayMetadata(roads,{fetchImpl=fetch,signal}={}){
 const url=new URL('./transport-road-tags-v5.json',import.meta.url);
 const response=await fetchImpl(url,{signal});
 if(!response.ok)throw Error(`도로 표시 자료를 읽지 못했습니다 (HTTP ${response.status})`);
 const bytes=await response.arrayBuffer();
 if(bytes.byteLength>256*1024)throw Error('도로 표시 자료의 파일 버전을 확인할 수 없습니다');
 return validateRoadDisplayMetadata(JSON.parse(new TextDecoder().decode(bytes)),roads);
}

export const LANDSCAPE_DISPLAY_SHA256='c89c8fc11d30348982d93fc8c9816f4649c510fe5d77c1928f1116445e8dc149';
const landscapeSources={greenspaces:'b63a65cf87d14e6423c1425794369fea621265f1b710498d73836a50f08c80c2',water:'f634082f0a70416f43e6e13615174ca72d4469e03af9873fade20908b9c0ba0f'};
export function validateLandscapeDisplayMetadata(metadata,data){
 const fail=()=>{throw Error('녹지·수역 표시 태그의 원자료 연결을 확인할 수 없습니다');};
 if(metadata?.schema!=='gangseo_landscape_display_tags_v5'||metadata.display_only!==true||!metadata.tags_by_source_id||typeof metadata.tags_by_source_id!=='object'||Array.isArray(metadata.tags_by_source_id))fail();
 const all=new Set();
 for(const[layer,sha]of Object.entries(landscapeSources)){
  const ids=new Set((data?.[layer]?.features??[]).map(f=>String(f.properties?.source_id)));
  if(metadata.layers?.[layer]?.runtime_sha256!==sha||ids.size!==metadata.layers[layer].matched_source_ids||ids.has('undefined'))fail();
  for(const id of ids)all.add(id);
 }
 const entries=Object.entries(metadata.tags_by_source_id);if(entries.length!==all.size)fail();
 for(const[id,tags]of entries)if(!all.has(id)||!tags||typeof tags!=='object'||Array.isArray(tags)||Object.values(tags).some(value=>typeof value!=='string'))fail();
 return metadata;
}
export async function loadLandscapeDisplayMetadata(data,{fetchImpl=fetch,signal}={}){
 const response=await fetchImpl(new URL('./landscape-tags-v5.json',import.meta.url),{signal});
 if(!response.ok)throw Error(`녹지·수역 표시 자료를 읽지 못했습니다 (HTTP ${response.status})`);
 const bytes=await response.arrayBuffer();
 if(bytes.byteLength>64*1024)throw Error('녹지·수역 표시 자료의 파일 버전을 확인할 수 없습니다');
 return validateLandscapeDisplayMetadata(JSON.parse(new TextDecoder().decode(bytes)),data);
}
