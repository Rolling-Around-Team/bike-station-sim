#!/usr/bin/env node
// 하루 기록(주민의 이동)과 3D 실내 기록을 Node에서 검사한다. 화면과 같은 모듈을 쓴다.
//
//   node scripts/test_world_day.mjs [--json]
//
// 보는 것
// - 따릉이로 이동시키는 주민을 고르는 규칙, 걷기 → 대여 → 주행 → 반납 → 걷기의 시각·위치, 대여소 자전거 수
// - 따릉이로 이동해도 출발·도착 시각이 평소와 같은지(실내 기록을 설치 전·후가 함께 쓰는 근거)
// - 실내 기록(indoor.json)이 지금 주민 자료의 시간표와 맞는지, 모든 주민이 하루 종일 빠짐없이 그려지는지
// - 경로 자료(routes.json)가 없는 자치구에서도 같은 규칙으로 움직이는지
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, loadDistrictFromDisk, loadParams } from './_node_data.mjs';
import { createScenario, RIDER_MIN_DP, RIDER_MAX } from '../app/js/scenario.js';
import { createNegotiator } from '../app/js/engine/negotiation.js';
import { buildDay, daySignature, residentAt, stationInventory, toMinutes } from '../app/js/world/day-builder.js';
import { SPEEDS, DEFAULT_SPEED } from '../app/js/ui/playback.js';
import { spatialEpisodeStateAt } from '../app/world3d/indoor-model/spatial/bind-activity.mjs';
import { fixtureSolids } from '../app/world3d/indoor-model/spatial/indoor-spatial.mjs';

const asJson = process.argv.includes('--json');
const checks = [];
const check = (id, ok, detail = null) => { checks.push({ id, ok: Boolean(ok), detail }); if (!asJson) console.log(`${ok ? '통과' : '실패'}  ${id}${ok ? '' : '  ' + JSON.stringify(detail)?.slice(0, 400)}`); return Boolean(ok); };
const metres = (p, q) => Math.hypot((p[0] - q[0]) * 88160, (p[1] - q[1]) * 111320);
const config = readJson('app/data/app-config.json');
const params = loadParams();

function scenarioFor(district) {
  let negotiator = null;
  const scenario = createScenario({ district, params, strategyFallback: (key, k) => negotiator?.strategy(key, k) ?? [] });
  negotiator = createNegotiator(scenario.engine, district, config.negotiation ?? {});
  const n = config.negotiation?.default_n ?? 5;
  scenario.setPlan(negotiator.negotiate(n).plans.consensus.ids, { type: 'agents', n });
  return scenario;
}

function checkDay(tag, district) {
  const scenario = scenarioFor(district);
  const { asis, tobe, riders } = scenario.days;
  const result = scenario.result;
  // 고르는 규칙
  const below = riders.filter(x => x.dp < RIDER_MIN_DP).length;
  check(`${tag}.riders.display_rule`, riders.length >= 1 && riders.length <= RIDER_MAX && below <= 3 && riders.every(x => x.homeStation.id !== x.placeStation.id)
    && riders.every((x, i) => i === 0 || riders[i - 1].dp >= x.dp), { riders: riders.map(x => [x.id, +(x.dp * 100).toFixed(2)]) });
  check(`${tag}.riders.only_residents_whose_probability_rises`, riders.every(x => result.dp[district.residents.findIndex(r => r.id === x.id)] > 0), null);
  // 시각: 평소와 같은 출발·도착, 세 구간이 이어진다
  const problems = [];
  for (const info of riders) {
    const before = asis.byResident.get(info.id), after = tobe.byResident.get(info.id);
    after.forEach((trip, i) => {
      const s = trip.segments;
      if (s.length !== 3 || s[0].mode !== 'walk' || s[1].mode !== 'shared_bicycle' || s[2].mode !== 'walk') problems.push([info.id, trip.trip_id, 'modes']);
      if (trip.departure_time !== before[i].departure_time || trip.arrival_time !== before[i].arrival_time) problems.push([info.id, trip.trip_id, 'clock']);
      if (s[0].start_time !== trip.departure_time || s[2].end_time !== trip.arrival_time || Math.abs(s[0].end_time - s[1].start_time) > 1e-9 || Math.abs(s[1].end_time - s[2].start_time) > 1e-9) problems.push([info.id, trip.trip_id, 'joins']);
      if (!(s[1].wait_minutes >= 0 && s[1].wait_minutes <= 0.5 + 1e-9) || s.some(g => !(g.minutes > 0))) problems.push([info.id, trip.trip_id, 'durations']);
    });
  }
  check(`${tag}.riders.walk_rent_ride_return_walk_with_same_clock`, problems.length === 0, problems.slice(0, 5));
  check(`${tag}.day.stay_timetable_is_the_same_before_and_after`, daySignature(asis) === daySignature(tobe), { asis: daySignature(asis), tobe: daySignature(tobe) });
  // 위치: 빌리는 동안은 대여소에, 반납 직후에는 반납 대여소에, 도착하면 목적지에
  const off = [];
  for (const info of riders) {
    const r = district.residentById.get(info.id), trip = tobe.byResident.get(info.id)[0], ride = trip.segments[1];
    const rent = residentAt(tobe, r, ride.start_time + ride.wait_minutes / 2);
    const docked = residentAt(tobe, r, ride.end_time - 1e-6);
    const end = residentAt(tobe, r, trip.arrival_time + 1);
    const a = metres(rent.coordinate, [info.homeStation.lon, info.homeStation.lat]), b = metres(docked.coordinate, [info.placeStation.lon, info.placeStation.lat]), c = metres(end.coordinate, r.place);
    if (!(a < 0.5 && b < 0.5 && c < 0.5) || rent.phase !== 'rent' || !rent.bike || end.moving) off.push([info.id, +a.toFixed(2), +b.toFixed(2), +c.toFixed(2), rent.phase]);
  }
  check(`${tag}.riders.positions_pass_through_both_stations`, off.length === 0, off.slice(0, 5));
  // 대여소 자전거 수
  const base = s => (s.is_new ? 12 : 6);
  const end = stationInventory(tobe, 1440, base), start = stationInventory(tobe, 0, base);
  const stationIds = tobe.stations.map(s => String(s.station_id));
  const total = o => stationIds.reduce((n, id) => n + o[id], 0);
  const first = riders[0] && tobe.byResident.get(riders[0].id)[0].segments[1];
  const mid = first ? stationInventory(tobe, first.start_time + 1e-6, base) : start;
  check(`${tag}.stations.stock_changes_with_rent_and_return`, total(start) === total(end) && Math.min(...stationIds.map(id => end[id])) >= 0 && tobe.events.length === riders.length * 4
    && (!first || mid[String(riders[0].homeStation.id)] === stationInventory(tobe, first.start_time - 1e-6, base)[String(riders[0].homeStation.id)] - 1), { events: tobe.events.length, riders: riders.length });
  check(`${tag}.stations.all_existing_and_new_stand`, asis.stations.length === district.stations.length && tobe.stations.length === district.stations.length + scenario.ids.length, { asis: asis.stations.length, tobe: tobe.stations.length });
  return { scenario, asis, tobe, riders };
}

// --- 설정에 등록된 자치구(자료가 있는 곳) ---
const summaries = {};
for (const entry of config.districts) {
  if (!['ready', 'sample'].includes(entry.status)) continue;
  const district = loadDistrictFromDisk(entry.id);
  if (!district.residents.length) continue;
  const { asis, riders } = checkDay(entry.id, district);
  summaries[entry.id] = { residents: district.residents.length, riders: riders.length };

  // 실내 기록
  const listed = (district.summary?.optional_files ?? []).includes('indoor.json');
  const file = path.join(ROOT, 'app', 'data', 'districts', entry.id, 'indoor.json');
  if (!entry.world3d) { check(`${entry.id}.indoor.absent_without_3d_scene`, !listed && !existsSync(file), null); continue; }
  if (!check(`${entry.id}.indoor.record_exists_and_listed`, listed && existsSync(file), { listed })) continue;
  const record = JSON.parse(readFileSync(file, 'utf8'));
  check(`${entry.id}.indoor.matches_current_timetable`, record.base_day_signature === daySignature(asis) && record.transport_result_id === `world:${entry.id}`,
    { record: record.base_day_signature, now: daySignature(asis), hint: 'node scripts/build_indoor_record.mjs ' + entry.id });
  const people = new Map(record.policy.people.map(p => [p.resident_id, p]));
  const spaces = record.policy.spaces;
  const gaps = [], homes = [], bad = [];
  for (const r of district.residents) {
    const person = people.get(r.id);
    if (!person || person.uuid !== r.uuid) { gaps.push([r.id, 'missing']); continue; }
    const out = toMinutes(r.depart), back = toMinutes(r.return_depart);
    const trips = asis.byResident.get(r.id);
    // 머무는 시간에는 실내 상태가 있고, 이동 중에는 없다
    const stays = [180, out - 1, (trips[0].arrival_time + back) / 2, trips[1].arrival_time + 1, 1380], moves = [(out + trips[0].arrival_time) / 2, (back + trips[1].arrival_time) / 2];
    for (const t of stays) { const s = spatialEpisodeStateAt(person, t); if (!s || !s.position.every(Number.isFinite)) gaps.push([r.id, t]); }
    for (const t of moves) if (spatialEpisodeStateAt(person, t)) bad.push([r.id, t]);
    const night = spatialEpisodeStateAt(person, 180);
    if (night && spaces[night.episode.space_id]?.place_kind === 'home') homes.push(r.id);
    // 야외 표시는 환승 지점이 아닌 목적지에만
    const noon = spatialEpisodeStateAt(person, (trips[0].arrival_time + back) / 2);
    if (noon?.episode.open_air && record.places[r.id] === 'gateway') bad.push([r.id, 'gateway_open_air']);
    if (noon && !noon.episode.space_id && !noon.episode.open_air && record.places[r.id] !== 'gateway') bad.push([r.id, 'marker_at_non_gateway']);
  }
  check(`${entry.id}.indoor.every_resident_covered_all_day`, gaps.length === 0 && bad.length === 0, { gaps: gaps.slice(0, 5), bad: bad.slice(0, 5) });
  check(`${entry.id}.indoor.every_home_has_a_room`, homes.length === district.residents.length, { homes: homes.length });
  const kinds = {}; let fixtures = 0, broken = 0;
  for (const space of Object.values(spaces)) {
    kinds[space.place_kind] = (kinds[space.place_kind] ?? 0) + 1;
    if ((!space.walls?.length && space.template !== 'compact_studio') || !space.anchors?.length || !space.fixtures?.length) broken++;     // 원룸형 배치는 칸막이 벽이 없다
    for (const fixture of space.fixtures) { fixtures++; try { if (!fixtureSolids(fixture).length) broken++; } catch { broken++; } }
  }
  check(`${entry.id}.indoor.rooms_have_walls_and_furniture`, broken === 0 && kinds.home >= 1 && fixtures > 0, { kinds, fixtures, broken });
  summaries[entry.id].indoor = { spaces: Object.keys(spaces).length, kinds, places: Object.values(record.places).reduce((o, v) => { const k = v.startsWith('snapped') ? 'snapped' : v; o[k] = (o[k] ?? 0) + 1; return o; }, {}) };
}

// --- 경로 자료가 없을 때(표준 자료 네 파일만 있는 자치구) ---
{
  const first = config.districts.find(d => d.status === 'ready');
  const district = loadDistrictFromDisk(first.id);
  const withRoutes = scenarioFor(district);
  const bare = { ...district, routes: {}, summary: null };
  const { tobe, riders } = checkDay('no_routes', bare);
  const straight = riders.every(info => tobe.byResident.get(info.id)[0].segments[1].geometry.coordinates.length === 2);
  check('no_routes.ride_is_a_straight_line_between_stations', straight, null);
  check('no_routes.same_riders_and_timetable_as_with_routes', riders.map(x => x.id).join() === withRoutes.days.riders.map(x => x.id).join() && daySignature(tobe) === daySignature(withRoutes.days.tobe), null);
}

check('playback.speeds_from_1x_to_60x', [1, 10, 30, 60].every(v => SPEEDS.some(s => s.value === v)) && DEFAULT_SPEED === 60, SPEEDS.map(s => s.value));

const failed = checks.filter(c => !c.ok);
const report = { passed: failed.length === 0, total: checks.length, failed: failed.length, summaries, checks };
mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
writeFileSync(path.join(ROOT, 'reports', 'world_day_test.json'), JSON.stringify(report, null, 1) + '\n');
if (asJson) console.log(JSON.stringify(report));
else console.log(`\n하루 기록·실내 기록 시험: ${checks.length - failed.length}/${checks.length} 통과  → reports/world_day_test.json`);
process.exit(failed.length ? 1 : 0);
