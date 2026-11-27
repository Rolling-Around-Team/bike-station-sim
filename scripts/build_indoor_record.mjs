#!/usr/bin/env node
// 3D 생활세계의 실내 기록(집 안·직장 안에서 주민이 어디에 있고 무엇을 하는지)을 미리 계산해
// app/data/districts/<id>/indoor.json 으로 저장한다.
//
//   node scripts/build_indoor_record.mjs [district_id]        (기본 gangseo)
//
// 계산은 레거시 3D 세계의 실내 모형(app/world3d/indoor-model/)을 그대로 쓴다. 한 번에 1~2분이 걸려 화면에서
// 매번 돌릴 수 없으므로 결과를 파일로 배포한다. 주민 자료(집·목적지·출발·도착 시각)를 바꿨다면 다시 돌려야 한다.
// 화면은 이 파일의 시간표 지문(base_day_signature)이 지금 자료와 다르면 실내 장면을 쓰지 않는다.
//
// 실내 구조(방·가구·동선)는 건물 외곽선에 맞춘 가상 배치이며 실제 도면이나 실제 생활이 아니다.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, loadDistrictFromDisk } from './_node_data.mjs';
import { buildDay, daySignature, placeRecord } from '../app/js/world/day-builder.js';
import { buildIndoorTimeline } from '../app/world3d/indoor-model/activity_model.mjs';
import { bindSpatialTimeline } from '../app/world3d/indoor-model/spatial/bind-activity.mjs';
import { pointInRing } from '../app/world3d/indoor-model/spatial/indoor-spatial.mjs';

const districtId = process.argv[2] ?? 'gangseo';
const SNAP_M = 30;                 // 목적지 점이 건물 밖으로 이만큼 안에 있으면 가장 가까운 건물 안으로 본다
const KX = 88160, KY = 111320;     // 3D 세계의 평면 좌표(indoor-spatial.mjs와 같은 값)
const xy = ([lon, lat]) => [(lon - 126.83) * KX, (37.565 - lat) * KY];
const lonlat = ([x, y]) => [x / KX + 126.83, 37.565 - y / KY];

const district = loadDistrictFromDisk(districtId);
const buildingsPath = join(ROOT, 'app', 'data', 'world', districtId, 'buildings.json');
if (!existsSync(buildingsPath)) {
  console.error(`3D 건물 자료가 없습니다: ${buildingsPath}\n실내 기록은 3D 장면이 있는 자치구에서만 만듭니다.`);
  process.exit(1);
}
const buildings = JSON.parse(readFileSync(buildingsPath, 'utf8'));

// ---- 건물 외곽선 색인 -------------------------------------------------------------------------------------
const polygonsOf = f => f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
const inPolygon = (p, poly) => pointInRing(p, poly[0]) && !poly.slice(1).some(h => pointInRing(p, h));
const index = buildings.features.map(f => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const poly of polygonsOf(f)) for (const p of poly[0]) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
  return { f, box: [minX, minY, maxX, maxY] };
});
const containing = point => index.filter(({ f, box }) => point[0] >= box[0] && point[0] <= box[2] && point[1] >= box[1] && point[1] <= box[3] && polygonsOf(f).some(poly => inPolygon(point, poly))).map(e => e.f);

function distanceToRing(p, ring) {
  const [px, py] = xy(p); let best = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = xy(ring[i - 1]), [bx, by] = xy(ring[i]);
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(px - ax - t * dx, py - ay - t * dy));
  }
  return best;
}
// 외곽선 안에서 벽과 가장 먼 점(격자 탐색). 방 배치가 들어갈 자리를 넓게 잡기 위한 것이다.
function innerPoint(poly) {
  const xs = poly[0].map(p => p[0]), ys = poly[0].map(p => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let best = null, bestD = -1;
  for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
    const p = [x0 + (x1 - x0) * i / 16, y0 + (y1 - y0) * j / 16];
    if (!inPolygon(p, poly)) continue;
    const d = Math.min(...poly.map(ring => distanceToRing(p, ring)));
    if (d > bestD) { bestD = d; best = p; }
  }
  return best;
}
function nearestBuilding(point) {
  const pad = SNAP_M / KY * 1.3; let best = null;
  for (const { f, box } of index) {
    if (point[0] < box[0] - pad || point[0] > box[2] + pad || point[1] < box[1] - pad || point[1] > box[3] + pad) continue;
    for (const poly of polygonsOf(f)) {
      const d = distanceToRing(point, poly[0]);
      if (d <= SNAP_M && (!best || d < best.d)) best = { f, poly, d };
    }
  }
  return best;
}

// ---- 하루 시간표(설치 전)와 장소 기록 ---------------------------------------------------------------------
const day = buildDay(district, { label: 'asis' });
const signature = daySignature(day);
const binding = { home: { inside: 0, other: 0 }, place: { inside: 0, snapped: 0, ambiguous_resolved: 0, open_air: 0, gateway: 0, unbound: 0 } };
const placeNotes = {};

function destinationRecord(r) {
  const record = placeRecord(r);
  if (record.source_category === 'external_transit_gateway') { binding.place.gateway++; placeNotes[r.id] = 'gateway'; return record; }
  if (r.purpose === 'leisure') { binding.place.open_air++; placeNotes[r.id] = 'open_air'; return record; }
  const hits = containing(r.place);
  if (hits.length === 1) { binding.place.inside++; placeNotes[r.id] = 'inside'; return record; }
  if (hits.length > 1) {                          // 겹친 외곽선: 넓이가 작은 쪽(더 구체적인 건물)을 고른다
    const area = f => Math.abs(polygonsOf(f)[0][0].reduce((s, p, i, ring) => { const q = ring[(i + 1) % ring.length]; const a = xy(p), b = xy(q); return s + a[0] * b[1] - b[0] * a[1]; }, 0) / 2);
    const chosen = hits.slice().sort((a, b) => area(a) - area(b))[0];
    binding.place.ambiguous_resolved++; placeNotes[r.id] = 'ambiguous_resolved';
    return { ...record, source_place_id: chosen.properties.source_id };
  }
  const near = nearestBuilding(r.place);
  const inner = near ? innerPoint(near.poly) : null;
  if (near && inner) {
    binding.place.snapped++; placeNotes[r.id] = `snapped_${Math.round(near.d)}m`;
    return { ...record, source_place_id: near.f.properties.source_id, facility_coordinate: inner, original_coordinate: r.place };
  }
  binding.place.unbound++; placeNotes[r.id] = 'unbound';
  return record;
}

const people = district.residents.map(r => {
  const hits = containing(r.home).length;
  binding.home[hits === 1 ? 'inside' : 'other']++;
  return { resident_id: r.id, uuid: r.uuid, name: r.id, home: r.home, home_place: { source_place_id: null, source_name: null, source_category: 'home', facility_coordinate: r.home }, home_place_id: `home:${r.id}` };
});
const records = new Map(district.residents.map(r => [r.id, destinationRecord(r)]));
const trips = day.trips.map(({ segments, ...trip }) => ({ ...trip, ...(trip.trip_id === 'd0_out' ? { destination_place: records.get(trip.resident_id) } : { origin_place: records.get(trip.resident_id) }) }));
const transportResultId = `world:${districtId}`;
const experiment = { applied_result_id: transportResultId, config: { days: 1, population_seed: 20261001 }, population: people, baseline: { trips, events: [], summary: {} } };

// ---- 실내 활동과 공간 배치 --------------------------------------------------------------------------------
console.log(`[${districtId}] 주민 ${people.length}명 · 시간표 지문 ${signature}`);
const started = performance.now();
const activities = buildIndoorTimeline(experiment, { policy: 'baseline' });
let lastShown = 0;
const bound = bindSpatialTimeline(activities, buildings, {
  seed: activities.rules.seed, homeBindings: {}, includeSpaces: true, maxSpaces: 32,
  onProgress: p => { const now = performance.now(); if (now - lastShown > 10000) { lastShown = now; console.log(`  공간 ${p.done}/${p.total} (${Math.round((now - started) / 1000)}초)`); } },
});
console.log(`  계산 ${Math.round((performance.now() - started) / 1000)}초 · 에피소드 ${bound.summary.episodes} (실내 배치 ${bound.summary.bound}, 위치만 ${bound.summary.fallback}) · 공간 ${Object.keys(bound.spaces).length}`);

// ---- 가볍게 만들기 ----------------------------------------------------------------------------------------
// 화면이 읽는 것만 남긴다. 좌표는 0.1mm, 구간 안의 경과 시간은 10만분의 1분까지. 에피소드·단계의 시작·끝 시각은 통행 시각과
// 정확히 맞물려야 하므로 그대로 둔다.
const EXACT = new Set(['start_time', 'end_time']);
const round = (value, key) => {
  if (typeof value === 'number') return EXACT.has(key) || Number.isInteger(value) ? value : Number(value.toFixed(key === 'cumulative_minutes' ? 5 : 4));
  if (Array.isArray(value)) return value.map(v => round(v, key));
  if (value && typeof value === 'object') { const out = {}; for (const [k, v] of Object.entries(value)) out[k] = round(v, k); return out; }
  return value;
};
const EPISODE_DROP = new Set(['source_status', 'model_version', 'rule_id', 'counts_as_trip', 'transport_carbon_kg', 'interruptible', 'priority', 'meal_id', 'household_instance_id', 'observed', 'confidence',
  'source_evidence', 'primary_time_counting', 'time_use_code', 'facility_coordinate', 'walking_minutes', 'walking_distance_m', 'scheduled_minutes', 'candidate_id']);
const PHASE_DROP = new Set(['resident_id', 'counts_as_trip', 'transport_carbon_kg', 'source_status', 'geometry_ref']);
const strip = (object, drop) => Object.fromEntries(Object.entries(object).filter(([k, v]) => !drop.has(k) && v !== null && v !== undefined));
// 건물 안으로 연결하지 못한 목적지(공원, 시장 골목, 운동장, 차고지 등)는 그 자리에 서 있는 모습으로 그린다.
// 환승 거점(지하철역·버스정류장)은 거기서 구 밖으로 나간 것이므로 사람 모습을 세우지 않는다.
const gatewayIds = new Set(Object.entries(placeNotes).filter(([, note]) => note === 'gateway').map(([id]) => id));
const slimPeople = bound.people.map(p => ({
  resident_id: p.resident_id, uuid: p.uuid,
  episodes: p.episodes.map(e => {
    const out = strip(e, EPISODE_DROP);
    out.phases = e.phases.map(ph => strip(ph, PHASE_DROP));
    if (!e.space_id && e.place_kind !== 'home' && !gatewayIds.has(p.resident_id)) out.open_air = true;
    return out;
  }),
}));
const SPACE_DROP = new Set(['footprint_wgs84', 'footprint_local', 'seed', 'schema_version']);
const slimSpaces = Object.fromEntries(Object.entries(bound.spaces).map(([id, space]) => [id, strip(space, SPACE_DROP)]));
const policy = round({
  schema_version: bound.schema_version, activity_model_version: bound.activity_model_version, policy: 'baseline', transport_result_id: transportResultId,
  horizon: bound.horizon, people: slimPeople, spaces: slimSpaces,
}, '');

const record = {
  schema_version: 'district_indoor_record_v1',
  district_id: districtId,
  generated_by: 'scripts/build_indoor_record.mjs',
  note: '집 안·직장 안의 방·가구·동선은 건물 외곽선에 맞춘 가상 배치다. 실제 도면이나 실제 생활이 아니다. 설치 전·후가 같은 기록을 쓴다(머무는 시간표가 같다).',
  transport_result_id: transportResultId,
  mode: 'fixed_transport_clock_overlay',
  base_day_signature: signature,
  rules: { snap_m: SNAP_M, activity_rules: activities.rules.version, seed: activities.rules.seed },
  binding,
  places: placeNotes,          // 주민별 목적지 연결 방식: inside, snapped_<m>m, ambiguous_resolved, open_air, gateway, unbound
  summary: { residents: people.length, episodes: bound.summary.episodes, bound: bound.summary.bound, position_only: bound.summary.fallback, spaces: Object.keys(bound.spaces).length, reasons: bound.summary.reasons },
  policy,
};
const outPath = join(ROOT, 'app', 'data', 'districts', districtId, 'indoor.json');
const text = JSON.stringify(record);
writeFileSync(outPath, text);
console.log(`  집: 건물 안 ${binding.home.inside}, 그 밖 ${binding.home.other}`);
console.log(`  목적지: 건물 안 ${binding.place.inside}, ${SNAP_M}m 안 건물로 연결 ${binding.place.snapped}, 겹친 외곽선 정리 ${binding.place.ambiguous_resolved}, 야외 ${binding.place.open_air}, 환승 거점 ${binding.place.gateway}, 연결 못 함 ${binding.place.unbound}`);
console.log(`  저장: ${outPath} (${(text.length / 1e6).toFixed(2)} MB)`);
const size = o => (JSON.stringify(o).length / 1e6).toFixed(2);
console.log(`  크기(MB): 주민 ${size(policy.people)}, 공간 ${size(policy.spaces)}`);
