// 설정과 자치구 자료를 읽는다. 주소는 모두 이 파일 기준 상대 경로라 사이트가 어느 하위 경로에 놓여도 같다.
const DATA_BASE = new URL('../data/', import.meta.url);

export const dataUrl = rel => new URL(rel, DATA_BASE).href;

async function getJson(rel, { optional = false } = {}) {
  let response;
  try {
    response = await fetch(dataUrl(rel));
  } catch (error) {
    if (optional) return null;
    throw new Error(`자료를 받지 못했습니다: ${rel}`);
  }
  if (!response.ok) {
    if (optional) return null;
    throw new Error(`자료가 없습니다(HTTP ${response.status}): ${rel}`);
  }
  return response.json();
}

export async function loadConfig() {
  const [config, params] = await Promise.all([getJson('app-config.json'), getJson('model-params.json')]);
  return { config, params };
}

// 표준 파일(+선택 파일)을 읽어 화면이 쓰기 좋은 모양으로 묶는다.
// 꼭 있어야 하는 것은 네 가지다: boundary.geojson, residents.json, existing_stations.json, candidates.json.
// 요약(precomputed_summary.json)은 없어도 된다. 없으면 전략 A·B·C를 화면에서 같은 규칙으로 직접 고르고 상태는 설정의 status를 따른다.
// 없는 파일을 찔러 보지 않는다: 상태가 pending이면 경계만, 선택 파일은 요약의 optional_files에 적힌 것만 요청한다.
// 요약을 두지 않을 자치구는 설정에 "summary": false 를 적으면 요청 자체를 하지 않는다.
// exclusion_masks.geojson: 대여소를 놓을 수 없는 구역(수면·공항·공원·군사). 있으면 직접 찍은 핀을 심사할 때 쓴다.
const OPTIONAL_FILES = ['dongs.geojson', 'routes.json', 'basemap.json', 'exclusion_masks.geojson'];
export async function loadDistrict(entry) {
  const dir = `districts/${entry.id}/`;
  const hasData = entry.status === 'ready' || entry.status === 'sample';
  const required = name => (hasData ? getJson(dir + name, { optional: true }) : null);
  const [boundary, residentsFile, stationsFile, candidatesFile, summary] = await Promise.all([
    getJson(dir + 'boundary.geojson'), required('residents.json'), required('existing_stations.json'), required('candidates.json'),
    entry.summary === false ? null : required('precomputed_summary.json'),
  ]);
  const listed = new Set(summary?.optional_files ?? []);
  const [dongs, routes, basemap, zones] = await Promise.all(OPTIONAL_FILES.map(name => (listed.has(name) ? getJson(dir + name, { optional: true }) : null)));
  const residents = residentsFile?.residents ?? [];
  const candidates = candidatesFile?.candidates ?? [];
  const stations = stationsFile?.stations ?? [];
  const usable = residents.length > 0 && candidates.length > 0 && Boolean(residentsFile?.model);
  return {
    id: entry.id,
    name: entry.name,
    entry,
    // 상태: ready(실제 자료) · sample(견본 자료로 미리보기) · pending(경계만 있음, 데이터 연동 준비 중)
    status: !usable ? 'pending' : (summary?.status ?? entry.status) === 'ready' ? 'ready' : 'sample',
    ready: usable,                                   // 표준 자료가 있어 계산 엔진을 돌릴 수 있다
    sample: usable && (summary?.status ?? entry.status) !== 'ready',
    boundary,
    dongs,
    zones,
    basemap,
    residents,
    residentById: new Map(residents.map(r => [r.id, r])),
    model: residentsFile?.model ?? null,
    population: residentsFile?.population ?? null,
    syntheticNotice: residentsFile?.synthetic_notice ?? '',
    stations,
    candidates,
    candidateById: new Map(candidates.map((c, index) => [c.id, { ...c, index }])),
    candidateRules: candidatesFile?.rules ?? null,
    routes: routes?.routes ?? {},
    summary,
  };
}
