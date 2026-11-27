// Local review layer only. Official register values are associated with OSM
// footprints, not independent surveys or verified building identities.
// The input dataset and scientific height/level fields are never changed.
export const REGISTER_HEIGHT_REVIEW_URL = '';
export const REGISTER_HEIGHT_REVIEW_SHA256 = '99e6859f38fe1de4ba31cee6fefc22cb5b4cc025576a0652af182fa0af3aa0dd';
const SCHEMA = 'gangseo-register-height-review-v1';
export const REGISTER_HEIGHT_REVIEW_MAX_ENTRIES = 24;
const isHeight = n => typeof n === 'number' && Number.isFinite(n) && n >= 3 && n <= 200;
// Register storey cadence is a display association, never surveyed facade data.
// Exact reviewed height is required: a raised synthetic indoor shell retains the
// existing modeled cadence instead. Equal storey spacing remains illustrative.
export function resolveDisplayFacadeFloors(height, sourceId, provenance) {
  const fallback = Math.min(40, Math.max(1, Math.floor(height / 3)));
  if (!provenance || provenance.sourceId !== sourceId
    || provenance.source !== 'official_register_height_association_review'
    || provenance.identityVerified !== false || provenance.measuredHeightVerified !== false
    || provenance.sourceHeightKnown !== false || provenance.sourceHeightM !== null
    || !Number.isFinite(height) || height !== provenance.registerHeightM
    || !Number.isInteger(provenance.registerFloors) || provenance.registerFloors < 1 || provenance.registerFloors > 40)
    return fallback;
  return provenance.registerFloors;
}

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

// SHA-256 guards the complete retained runtime feature, including its exact
// footprint and original height assumptions. Source ID alone is insufficient.
export async function runtimeFeatureSha256(feature, cryptoApi = globalThis.crypto) {
  if (!cryptoApi?.subtle?.digest) throw Error('feature_digest_unavailable');
  const bytes = new TextEncoder().encode(JSON.stringify(canonical(feature)));
  return [...new Uint8Array(await cryptoApi.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join('');
}

export async function loadRegisterHeightReview({fetcher = globalThis.fetch, timeoutMs = 1500} = {}) {
  if (typeof fetcher !== 'function') return {manifest: null, status: 'unavailable'};
  const controller = new AbortController();
  let timer;
  try {
    const manifest = await Promise.race([
      (async () => {
        const response = await fetcher(REGISTER_HEIGHT_REVIEW_URL, {signal: controller.signal});
        if (!response.ok) throw Error('review_manifest_http_' + response.status);
        const text = await response.text();
        if (text.length > 65536) throw Error('review_manifest_too_large');
        if (!globalThis.crypto?.subtle?.digest) throw Error('manifest_digest_unavailable');
        const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(v=>v.toString(16).padStart(2,'0')).join('');
        if (digest !== REGISTER_HEIGHT_REVIEW_SHA256) throw Error('review_manifest_digest_mismatch');
        return JSON.parse(text);
      })(),
      new Promise((resolve, reject) => {timer = setTimeout(() => {controller.abort(); reject(Error('review_manifest_timeout'));}, timeoutMs);}),
    ]);
    return {manifest, status: 'loaded'};
  } catch (error) {
    return {manifest: null, status: 'fallback', reason: String(error?.message ?? error)};
  } finally {clearTimeout(timer);}
}

export async function prepareRegisterHeightDisplay(data, manifest, {cryptoApi = globalThis.crypto} = {}) {
  const report = {classification: 'official_register_height_association_review', reviewOnly: true,
    independentlySurveyed: false, identityVerified: false, sourceDataMutated: false,
    inputBuildings: data?.buildings?.features?.length ?? 0, applied: [], rejected: [],
    addedMeshes: 0, addedDrawCalls: 0, clonedFeatures: 0, manifestId: manifest?.id ?? null};
  const bySource = new Map();
  const finish = displayData => ({data: displayData, bySource, report: Object.freeze({...report,
    applied: Object.freeze(report.applied), rejected: Object.freeze(report.rejected)})});
  if (!manifest) {report.status = 'disabled_or_unavailable'; return finish(data);}
  if (manifest.schema !== SCHEMA || manifest.review_only !== true || manifest.display_only !== true || !Array.isArray(manifest.entries)
    || manifest.entries.length > REGISTER_HEIGHT_REVIEW_MAX_ENTRIES || !Array.isArray(data?.buildings?.features)
    || typeof manifest.source?.url !== 'string') {
    report.status = 'invalid_manifest'; return finish(data);
  }
  const entries = manifest.entries;
  const entryCounts = new Map(), registerCounts = new Map(), features = new Map();
  for (const entry of entries) registerCounts.set(entry?.register_id,(registerCounts.get(entry?.register_id)??0)+1);
  for (const entry of entries) entryCounts.set(entry?.source_id, (entryCounts.get(entry?.source_id) ?? 0) + 1);
  for (const feature of data.buildings.features) {
    const id = feature?.properties?.source_id;
    if (entryCounts.has(id)) {const matches = features.get(id) ?? []; matches.push(feature); features.set(id, matches);}
  }
  for (const entry of entries) {
    const id = entry?.source_id, reject = reason => report.rejected.push(Object.freeze({sourceId: id ?? null, reason}));
    if (typeof id !== 'string' || entryCounts.get(id) !== 1) {reject('invalid_or_duplicate_override_id'); continue;}
    if (!isHeight(entry.register_height_m) || !/^[0-9a-f]{64}$/.test(entry.runtime_feature_sha256 ?? '')
      || entry.identity_verified !== false || entry.measured_height_verified !== false || entry.current_geometry_verified !== false
      || registerCounts.get(entry.register_id) !== 1
      || typeof entry.register_id !== 'string' || !entry.register_id || !entry.association_criteria) {
      reject('invalid_override'); continue;
    }
    const criteria = entry.association_criteria;
    if (criteria.road_address_one_to_one !== true || criteria.city_district_dong_agree !== true
      || criteria.register_is_main_building !== true || criteria.register_annex_count !== 0
      || criteria.footprint !== 'Polygon_unclipped' || criteria.roof !== 'register_flat_slab'
      || !Number.isFinite(criteria.approximate_area_ratio) || criteria.approximate_area_ratio < .95 || criteria.approximate_area_ratio > 1.05) {reject('association_screen_failed'); continue;}
    const matches = features.get(id) ?? [];
    if (matches.length !== 1) {reject(matches.length ? 'duplicate_source_id' : 'source_not_found'); continue;}
    const feature = matches[0];
    if (feature.geometry?.type !== 'Polygon' || feature.properties.boundary_clipped === true) {reject('unsupported_or_clipped_footprint'); continue;}
    let digest;
    try {digest = await runtimeFeatureSha256(feature, cryptoApi);} catch {reject('feature_digest_unavailable'); continue;}
    if (digest !== entry.runtime_feature_sha256) {reject('runtime_feature_changed'); continue;}
    const originalHeight = feature.properties.render_height_m ?? feature.properties.height_m ?? 6;
    if (entry.original_render_height_m !== originalHeight) {reject('original_height_mismatch'); continue;}
    if (!isHeight(originalHeight)) {reject('invalid_original_height'); continue;}
    const provenance = Object.freeze({sourceId: id, label: entry.label, registerId: entry.register_id,
      source: 'official_register_height_association_review', originalRenderHeightM: originalHeight,
      registerHeightM: entry.register_height_m,
      registerFloors: Number.isInteger(entry.register_floors) && entry.register_floors >= 1 && entry.register_floors <= 40 ? entry.register_floors : null,
      measuredHeightVerified: false, identityVerified: false,
      sourceHeightM: feature.properties.height_m ?? null,
      sourceHeightKnown: Number.isFinite(feature.properties.height_m) && feature.properties.height_m > 0,
      associationCriteria: entry.association_criteria, sourceUrl: manifest.source.url,
      collectionTimestamp: entry.register_collection_timestamp, runtimeFeatureSha256: digest});
    bySource.set(id, provenance); report.applied.push(provenance);
  }
  report.status = bySource.size ? 'applied_review_only' : 'no_applicable_overrides';
  if (!bySource.size) return finish(data);
  const displayFeatures = data.buildings.features.map(feature => {
    const provenance = bySource.get(feature.properties.source_id);
    if (!provenance) return feature;
    report.clonedFeatures++;
    return {...feature, properties: {...feature.properties, render_height_m: provenance.registerHeightM,
      render_height_is_assumption: true,
      render_height_rule: 'official_register_height_address_association_review',
      display_height_provenance: provenance}};
  });
  return finish({...data, buildings: {...data.buildings, features: displayFeatures}});
}

export function attachRegisterHeightMetadata(city, prepared) {
  city.registerHeightReview = prepared.report;
  for (const element of globalThis.document?.querySelectorAll?.('[data-register-height-review-status]') ?? []) {
    element.textContent = prepared.report.applied.length
      ? '높이·층수 검토 레이어: ' + prepared.report.applied.length + '개 표시 중 · ' + prepared.report.applied.map(p => p.label + ' ' + p.registerHeightM + 'm' + (p.registerFloors === null ? '' : ' / ' + p.registerFloors + '층')).join(' / ') + ' · 실측·동일 건물 미검증 · 층간격·창 배열은 예시; 합성 실내 확장 시 기존 모델 층 리듬 적용'
      : '높이 검토 레이어: 미적용 · 원래 높이 표시 유지';
  }
  for (const [id, provenance] of prepared.bySource) {
    const metadata = city.buildingMetadata.get(id);
    if (metadata) metadata.registerHeightReview = provenance;
    // Do not flip sourceHeightKnown. Synthetic indoor requirements retain their
    // existing authority and may raise this display envelope when necessary.
    for (const building of city.buildings) if (building.id === id) building.registerHeightReview = provenance;
  }
}

export const REGISTER_HEIGHT_REVIEW_IDS = Object.freeze(["way/1304808067","way/1304808062","way/1304813904","way/1304630986","way/1304811175","way/1304811177","way/1304811183","way/1304628030","way/1304623549","way/1304815923","way/1304811196","way/1304805093","way/1304623550","way/1304630045","way/1304623545","way/1304817682","way/1304630046","way/1304623547","way/1304817681","way/1304815926","way/1304817667","way/1304815927","way/1304623552","way/1305030565"]);
// Fixed source-footprint envelope, never register/display heights. Thus A/B
// cameras are identical; all 24 audited footprints fit on desktop and portrait.
// The 14.3 m ceiling is the unchanged maximum across this bounded review batch.
// Authored inspection view, not a surveyed pedestrian location.
export function frameRegisterHeightReview(data, aspect = 1100 / 630) {
  if (!Number.isFinite(aspect) || aspect <= 0) return null;
  const points=[];
  for (const id of REGISTER_HEIGHT_REVIEW_IDS) {
    const matches=data?.buildings?.features?.filter(f=>f.properties?.source_id===id)??[];
    if(matches.length!==1||matches[0].geometry?.type!=='Polygon')return null;
    const ring=matches[0].geometry.coordinates?.[0];
    if(!Array.isArray(ring)||ring.length<4||ring.some(p=>!Array.isArray(p)||p.length<2||!p.every(Number.isFinite)))return null;
    for(const [lon,lat] of ring.slice(0,-1))points.push([(lon-126.83)*88160,(37.565-lat)*111320]);
  }
  const xs=points.map(p=>p[0]),zs=points.map(p=>p[1]);
  const x=(Math.min(...xs)+Math.max(...xs))/2,z=(Math.min(...zs)+Math.max(...zs))/2,height=14.3;
  const target=[x,height/2,z],length=Math.hypot(145,148,185),back=[145/length,148/length,185/length];
  const horizontal=Math.hypot(back[0],back[2]),right=[back[2]/horizontal,0,-back[0]/horizontal];
  const up=[-back[1]*back[0]/horizontal,horizontal,-back[1]*back[2]/horizontal];
  const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),tan=Math.tan(42*Math.PI/360),clearance=.84;
  let distance=240;
  for(const [px,pz] of points)for(const py of [0,height]){
    const delta=[px-x,py-height/2,pz-z],depth=dot(delta,back);
    distance=Math.max(distance,depth+Math.abs(dot(delta,right))/(tan*aspect*clearance),depth+Math.abs(dot(delta,up))/(tan*clearance));
  }
  return {position:target.map((v,i)=>v+back[i]*distance),target,
    sourceIds:[...REGISTER_HEIGHT_REVIEW_IDS],sourceBuildingCount:REGISTER_HEIGHT_REVIEW_IDS.length,
    framedBuildingCount:REGISTER_HEIGHT_REVIEW_IDS.length,framingHeight:height,
    inspectionOnly:true,label:'화곡 주거 · 동네'};
}
