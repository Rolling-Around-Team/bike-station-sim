#!/usr/bin/env node
// "내가 직접 핀 찍기"와 에이전트 O/△/X 심사, 같은 곳수(K) 비교의 자동 시험. 화면과 같은 모듈을 쓴다.
//
//   node scripts/test_pins_review.mjs [--json]
//
// 보는 것(설정에 등록된, 자료가 있는 자치구 전부)
// - 임의 좌표 평가: 후보지 좌표를 핀으로 넣으면 그 후보지를 고른 것과 결과가 같은지, 핀이 없으면 결과가 그대로인지
// - 같은 곳수: K = 1~10에서 합의안·전략 A·B·C가 모두 정확히 K곳인지, K를 바꾸면 네 입지안이 함께 바뀌는지
// - 핀: 경계 밖·10곳 초과를 막는지, 추가·이동·삭제·초기화, 내 배치안(N곳)과 AI 합의안 상위 N곳의 곳수가 같은지
// - 심사: 판정 값과 문장이 온전한지, 기존 대여소·다른 핀과 200m 안이면 중복 투자, 제한구역이면 재검토로 떨어지는지
// - 하루 기록: 핀이 대여소로 서고, 따릉이로 이동하는 주민이 그 핀에서 빌리고 반납하는지
// - 화면에 나가는 문장(심사·핵심 쟁점·협상)에 개발용 표현이 섞이지 않았는지
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, loadDistrictFromDisk, loadParams } from './_node_data.mjs';
import { createEngine } from '../app/js/engine/index.js';
import { createScenario, AI_PLANS, K_MIN, K_MAX, K_DEFAULT, K_QUICK, PIN_MAX } from '../app/js/scenario.js';
import { keyIssues } from '../app/js/engine/briefing.js';
import { haversineM } from '../app/js/engine/geo.js';

const asJson = process.argv.includes('--json');
const checks = [];
const check = (id, ok, detail = null) => { checks.push({ id, ok: Boolean(ok), detail }); if (!asJson) console.log(`${ok ? '통과' : '실패'}  ${id}${detail !== null ? '  ' + JSON.stringify(detail).slice(0, 300) : ''}`); return Boolean(ok); };
const config = readJson('app/data/app-config.json');
const params = loadParams();
const FORBIDDEN = /[345]편|규칙 엔진|파이썬|프롬프트|발표 모드|undefined|NaN|\[object/;
const MARKS = ['O', '△', 'X'], DECISIONS = ['recommend', 'adjust', 'reconsider'];
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const summary = {};

for (const entry of config.districts) {
  if (!['ready', 'sample'].includes(entry.status)) continue;
  const district = loadDistrictFromDisk(entry.id);
  if (!district.residents.length || !district.candidates.length) continue;
  const tag = entry.id;
  const engine = createEngine(district, params);
  const C = district.candidates.length;

  // 1) 임의 좌표 평가 = 후보지 평가
  {
    const step = Math.max(1, Math.floor(C / 40));
    let worst = 0, indexOk = true, n = 0;
    for (let c = 0; c < C; c += step) {
      const cand = district.candidates[c];
      const byId = engine.evaluate([cand.id], { bootstrap: false }), byPoint = engine.evaluate([], { extra: [{ lon: cand.lon, lat: cand.lat }], bootstrap: false });
      for (let i = 0; i < byId.dp.length; i++) {
        worst = Math.max(worst, Math.abs(byId.dp[i] - byPoint.dp[i]));
        if ((byId.dist.hi[i] === c) !== (byPoint.dist.hi[i] === C) || (byId.dist.gi[i] === c) !== (byPoint.dist.gi[i] === C)) indexOk = false;
      }
      for (const key of ['delta_trips_per_year', 'er_official_direct_t', 'er_lca_direct_t', 'annual_cost_krw']) if (!close(byId.annual[key], byPoint.annual[key])) worst = Math.max(worst, 1);
      n++;
    }
    check(`${tag}.extra_point_equals_candidate`, worst === 0 && indexOk, { compared: n, max_diff: worst });
    const ids = district.candidates.slice(0, 3).map(c => c.id);
    const plain = engine.evaluate(ids, { bootstrap: false }), empty = engine.evaluate(ids, { bootstrap: false, extra: [] });
    const mixed = engine.evaluate(ids.slice(0, 2), { bootstrap: false, extra: [district.candidates[2]] });
    check(`${tag}.no_pins_changes_nothing`, plain.annual.er_lca_direct_t === empty.annual.er_lca_direct_t && plain.n_stations === 3 && empty.extra.length === 0
      && close(mixed.annual.er_lca_direct_t, plain.annual.er_lca_direct_t) && mixed.n_stations === 3 && close(mixed.annual.annual_cost_krw, plain.annual.annual_cost_krw), { lca_t: plain.annual.er_lca_direct_t });
  }

  // 2) 같은 곳수(K)
  let changes = 0;
  const scenario = createScenario({ district, params, negotiation: config.negotiation ?? {}, onChange: () => { changes++; } });
  {
    const bad = [];
    for (let k = K_MIN; k <= K_MAX; k++) for (const key of AI_PLANS) {
      const ids = scenario.planIds(key, k), r = scenario.evaluatePlan(key, k);
      if (ids.length !== k || new Set(ids).size !== k || r.n_stations !== k || ids.some(id => !district.candidateById.has(id))) bad.push(`${key}${k}:${ids.length}`);
    }
    check(`${tag}.same_k_for_all_four_plans(K${K_MIN}-${K_MAX})`, bad.length === 0, { mismatched: bad });
    const seen = [];
    for (const k of K_QUICK) {
      scenario.setK(k);
      for (const key of AI_PLANS) { scenario.setPlan(key); seen.push([k, key, scenario.count, scenario.result.n_stations, scenario.days.tobe.stations.filter(s => s.is_new).length]); }
    }
    check(`${tag}.changing_k_updates_every_plan`, seen.every(([k, , count, n, standing]) => count === k && n === k && standing === k), { quick: K_QUICK, rows: seen.length });
    // 지도 번호: 합의안은 협상 탭의 설치 권고 순서, 다른 입지안은 입지안에 적힌 순서
    const numbering = [];
    for (let k = K_MIN; k <= K_MAX; k++) {
      scenario.setK(k);
      for (const key of AI_PLANS) {
        scenario.setPlan(key);
        const want = key === 'consensus' ? scenario.negotiation.consensus.order : scenario.ids;
        const shown = scenario.newStations;
        const ok = shown.length === k && shown.every((s, i) => s.id === want[i] && s.order === i + 1 && scenario.orderOf(s.id) === i + 1) && sameSet(shown.map(s => s.id), scenario.ids);
        if (!ok) numbering.push(`${key}${k}`);
      }
    }
    check(`${tag}.map_numbers_follow_install_order_for_consensus(K${K_MIN}-${K_MAX})`, numbering.length === 0, { mismatched: numbering });
    scenario.setK(K_DEFAULT); scenario.setPlan('consensus');
    check(`${tag}.default_is_consensus_at_5`, K_DEFAULT === 5 && scenario.plan === 'consensus' && scenario.count === 5 && sameSet(scenario.ids, scenario.negotiation.consensus.ids), { k: scenario.k, count: scenario.count });
  }

  // 3) 핀: 경계 안의 격자점을 찾아 쓴다
  const inside = [], outside = [];
  {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of [...district.stations, ...district.candidates]) { x0 = Math.min(x0, p.lon); x1 = Math.max(x1, p.lon); y0 = Math.min(y0, p.lat); y1 = Math.max(y1, p.lat); }
    for (let a = 0; a <= 14; a++) for (let b = 0; b <= 14; b++) {
      const lon = x0 + (x1 - x0) * (a + 0.37) / 15, lat = y0 + (y1 - y0) * (b + 0.61) / 15;
      (scenario.reviewer.locate(lon, lat).inside ? inside : outside).push({ lon, lat });
    }
    outside.push({ lon: x0 - 0.05, lat: y0 - 0.05 });
  }
  {
    const before = changes;
    const out = scenario.addPin(outside[outside.length - 1].lon, outside[outside.length - 1].lat);
    check(`${tag}.pin_outside_boundary_is_refused`, out.ok === false && out.reason === 'outside' && scenario.pins.length === 0 && changes === before, { reason: out.reason, inside_points: inside.length });
    // 서로 250m 넘게 떨어진 점 10곳 + 하나 더
    const spread = [];
    for (const p of inside) { if (spread.every(q => haversineM(p.lat, p.lon, q.lat, q.lon) > 250)) spread.push(p); if (spread.length > PIN_MAX) break; }
    const added = spread.slice(0, PIN_MAX).map(p => scenario.addPin(p.lon, p.lat));
    const extra = scenario.addPin(spread[PIN_MAX]?.lon ?? inside[0].lon + 0.0001, spread[PIN_MAX]?.lat ?? inside[0].lat + 0.0001);
    check(`${tag}.pins_up_to_10_then_refused`, added.every(r => r.ok) && scenario.pins.length === PIN_MAX && extra.ok === false && extra.reason === 'full' && scenario.plan === 'pins' && scenario.count === PIN_MAX,
      { placed: scenario.pins.length, eleventh: extra.reason });
    const mine = scenario.mine, top = scenario.aiTop(PIN_MAX);
    check(`${tag}.my_plan_vs_ai_top_n_same_count`, mine.n_stations === PIN_MAX && top.ids.length === PIN_MAX && top.result.n_stations === PIN_MAX && scenario.result === mine, { mine: mine.n_stations, ai: top.ids.length });
    // 하루 기록: 핀이 대여소로 서고, 따릉이 이동 주민이 쓰는 신규 대여소는 핀이다
    const day = scenario.days.tobe, pinIds = new Set(scenario.pins.map(p => p.id));
    const standing = day.stations.filter(s => s.is_new).map(s => s.station_id);
    const riderStations = scenario.days.riders.flatMap(x => [x.homeStation, x.placeStation]).filter(s => s.isNew);
    check(`${tag}.pins_stand_as_stations_in_the_day`, standing.length === PIN_MAX && standing.every(id => pinIds.has(id)) && riderStations.every(s => pinIds.has(s.id)) && day.stations.length === district.stations.length + PIN_MAX,
      { standing: standing.length, riders: scenario.days.riders.length });
    // 개별 삭제 · 이동 · 초기화
    const first = scenario.pins[0].id, second = scenario.pins[1];
    scenario.removePin(first);
    const moved = scenario.movePin(second.id, spread[0].lon, spread[0].lat), refused = scenario.movePin(second.id, outside[0].lon, outside[0].lat);
    const afterMove = scenario.pins.find(p => p.id === second.id);
    const okMove = moved.ok && !refused.ok && refused.reason === 'outside' && afterMove.lon === spread[0].lon && scenario.pins.length === PIN_MAX - 1 && scenario.pins.every((p, k) => p.order === k + 1);
    scenario.clearPins();
    check(`${tag}.pin_remove_move_clear`, okMove && scenario.pins.length === 0 && scenario.mine === null && scenario.result.n_stations === 0 && scenario.days.tobe === null && scenario.reviews.length === 0, { after_clear: scenario.pins.length });
  }

  // 4) AI 합의안 상위 N곳
  {
    const bad = [];
    for (let n = 1; n <= PIN_MAX; n++) {
      const top = scenario.aiTop(n), base = scenario.negotiator.negotiate(Math.min(K_MAX, Math.max(K_MIN, n)));
      if (top.ids.length !== n || top.result.n_stations !== n || JSON.stringify(top.ids) !== JSON.stringify(base.consensus.order.slice(0, n)) || top.labels.some(x => !x)) bad.push(n);
    }
    check(`${tag}.ai_top_n_is_prefix_of_consensus_order(N1-${PIN_MAX})`, bad.length === 0, { bad });
  }

  // 5) 심사
  {
    const t0 = performance.now();
    // 후보 거점 위(스냅) · 기존 대여소 바로 옆 · 임의 지점 여럿
    const pool = scenario.negotiator.pool();
    const helpful = district.candidateById.get(pool[0]);
    scenario.addPin(helpful.lon, helpful.lat);
    const station = district.stations[0];
    const nearStation = { lon: station.lon + 0.0003, lat: station.lat };
    if (scenario.reviewer.locate(nearStation.lon, nearStation.lat).inside) scenario.addPin(nearStation.lon, nearStation.lat);
    const far = inside.filter(p => scenario.pins.every(q => haversineM(p.lat, p.lon, q.lat, q.lon) > 400));
    for (const p of far.slice(0, 5)) scenario.addPin(p.lon, p.lat);
    const closeTo = scenario.pins[scenario.pins.length - 1];
    const twin = scenario.addPin(closeTo.lon + 0.0006, closeTo.lat);       // 약 53m 옆: 다른 핀과 중복
    const reviews = scenario.reviews, ms = performance.now() - t0;
    const texts = reviews.flatMap(r => [r.label, r.verdicts.carbon.reason, r.verdicts.welfare.reason, r.verdicts.budget.reason, r.mediator.reason, r.mediator.label]);
    const wellFormed = reviews.length === scenario.pins.length && reviews.every(r => ['carbon', 'welfare', 'budget'].every(k => MARKS.includes(r.verdicts[k].mark) && r.verdicts[k].reason.length > 10)
      && DECISIONS.includes(r.mediator.key) && r.mediator.reason.length > 10 && r.id && r.label && Number.isFinite(r.solo.lca_t) && Number.isFinite(r.solo.trips));
    check(`${tag}.review_wellformed`, wellFormed && texts.every(t => t && !FORBIDDEN.test(t)), { pins: reviews.length, ms: Number(ms.toFixed(1)), bad_text: texts.filter(t => !t || FORBIDDEN.test(t)).slice(0, 2) });
    const stationReview = reviews.find(r => r.place.station && r.place.station.dist < scenario.reviewer.criteria.duplicate_m && !r.place.zone);
    check(`${tag}.review_duplicate_with_existing_station_is_X`, !stationReview || (stationReview.verdicts.budget.mark === 'X' && stationReview.verdicts.budget.hard === 'duplicate' && /중복 투자 경고/.test(stationReview.verdicts.budget.reason)),
      stationReview ? { dist_m: Math.round(stationReview.place.station.dist), budget: stationReview.verdicts.budget.mark } : { skipped: 'no pin near a station' });
    if (twin.ok) {
      const a = reviews[reviews.length - 1], b = reviews[reviews.length - 2];
      const dup = r => r.place.zone || (r.verdicts.budget.mark === 'X' && ['duplicate', 'zone'].includes(r.verdicts.budget.hard));
      check(`${tag}.review_duplicate_between_pins_is_X`, dup(a) && dup(b), { a: a.verdicts.budget.reason.slice(0, 40), b: b.verdicts.budget.reason.slice(0, 40) });
    }
    // 판정과 최종 권고의 관계
    const consistent = reviews.every(r => {
      const m = Object.values(r.marks), nO = m.filter(x => x === 'O').length, nX = m.filter(x => x === 'X').length;
      const want = r.verdicts.budget.hard === 'zone' || nX >= 2 ? 'reconsider' : nX === 0 && nO >= 2 ? 'recommend' : 'adjust';
      return r.mediator.key === want && r.mediator.tally.O === nO && r.mediator.tally.X === nX && (!r.mediator.alternative || (district.candidateById.has(r.mediator.alternative.id) && r.mediator.alternative.score > r.score));
    });
    check(`${tag}.mediator_follows_the_three_verdicts`, consistent, { decisions: reviews.map(r => r.mediator.key) });
    // 탄소 판정은 전 과정 순감축의 부호를 따른다
    const carbonOk = reviews.every(r => (r.solo.trips > 0 ? (r.solo.lca_t <= 0 ? r.verdicts.carbon.mark === 'X' : r.verdicts.carbon.mark !== 'X') : r.verdicts.carbon.mark === '△'));
    check(`${tag}.carbon_verdict_follows_lca_sign`, carbonOk, { lca_t: reviews.map(r => Number(r.solo.lca_t.toFixed(2))) });
    // 이름표
    const snapped = reviews[0];
    check(`${tag}.pin_labels`, snapped.place.snapped === helpful.id && snapped.label.startsWith(helpful.name) && !snapped.label.includes('인근') && reviews.every(r => r.place.poi ? r.label.includes(r.place.poi.name) : /^사용자 지정 #\d+ · /.test(r.label)),
      { labels: reviews.map(r => r.label).slice(0, 4) });
    summary[tag] = { pins: reviews.length, review_ms: Number(ms.toFixed(1)), marks: reviews.map(r => `${r.marks.carbon}${r.marks.welfare}${r.marks.budget}`) };
    scenario.clearPins();
  }

  // 6) 제한구역(자료가 있는 자치구)
  if (district.zones) {
    let hit = null;
    for (const p of inside) { const place = scenario.reviewer.locate(p.lon, p.lat); if (place.zone) { hit = p; break; } }
    if (check(`${tag}.zone_point_found`, Boolean(hit), { inside_points: inside.length })) {
      scenario.addPin(hit.lon, hit.lat);
      const r = scenario.reviews[0];
      check(`${tag}.restricted_zone_is_X_and_reconsider`, r.verdicts.budget.mark === 'X' && r.verdicts.budget.hard === 'zone' && r.mediator.key === 'reconsider' && r.place.zone.label.length > 0, { zone: r.place.zone.label, decision: r.mediator.label });
      scenario.clearPins();
    }
  } else check(`${tag}.review_works_without_zone_file`, scenario.reviewer.criteria.has_zones === false, null);

  // 7) 핵심 쟁점 요약과 협상 문장
  {
    const bad = [];
    for (let n = K_MIN; n <= K_MAX; n++) {
      const result = scenario.negotiator.negotiate(n), issues = keyIssues(result);
      if (issues.length < 4 || issues.length > 5 || issues.some(x => !x.text || FORBIDDEN.test(x.text) || !result.agents[x.agent] || !result.rounds.some(r => r.id === x.round))) bad.push(n);
      if (issues.some(x => x.sites.some(id => !x.text.includes(result.labelOf(id))))) bad.push(`${n}:site`);
      if (result.rounds.some(r => r.messages.some(m => FORBIDDEN.test(m.text)))) bad.push(`${n}:dialogue`);
    }
    check(`${tag}.key_issues_4_to_5_bubbles(N${K_MIN}-${K_MAX})`, bad.length === 0, { bad });
  }
  scenario.setPlan('consensus');
}

const failed = checks.filter(c => !c.ok);
const report = { passed: failed.length === 0, total: checks.length, failed: failed.length, summary, checks };
mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
writeFileSync(path.join(ROOT, 'reports', 'pins_review_test.json'), JSON.stringify(report, null, 1) + '\n');
if (asJson) console.log(JSON.stringify(report));
else console.log(`핀 · 심사 · 같은 곳수 시험: ${checks.length - failed.length}/${checks.length} 통과`);
process.exit(failed.length ? 1 : 0);
