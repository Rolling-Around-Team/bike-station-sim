#!/usr/bin/env node
// 목표 대여소 수(K) · 내가 찍은 핀(M) · 나머지 AI 맞춤 추천(K − M)의 상태와, 핀 심사 · 탭 2 대화의 자동 시험. 화면과 같은 모듈을 쓴다.
//
//   node scripts/test_pins_review.mjs [--json]
//
// 보는 것(설정에 등록된, 자료가 있는 자치구 전부)
// - 임의 좌표 평가: 후보지 좌표를 핀으로 넣으면 그 후보지를 고른 것과 결과가 같은지, 핀이 없으면 결과가 그대로인지
// - 목표 수: 처음에는 추천 5곳이 모두 켜져 있는지, K = 1~10에서 추천이 정확히 K곳이고 지도 번호가 설치 권고 순서인지, 입력값 보정(1~10, 핀 수 아래로는 안 내려감)
// - 내 핀과 추천: 첫 핀을 찍으면 추천이 꺼진 채 K − M곳으로 다시 도출되는지(내 핀 200m 안 제외), 하나씩 켜고 끌 때 수치가 "내 핀 + 켠 추천"의 엔진 값과 같은지,
//   전체 켜기 · 끄기, 목표를 다 채운 뒤 핀을 더 찍으면 K가 따라 늘어나는지, 초기화
// - 핀: 경계 밖·10곳 초과를 막는지, 추가·이동·삭제
// - 심사: 판정 값과 문장이 온전한지, 기존 대여소·다른 핀과 200m 안이면 중복 투자, 제한구역이면 재검토로 떨어지는지
// - 하루 기록: 핀과 켠 추천이 대여소로 서고, 따릉이로 이동하는 주민이 그 대여소에서 빌리고 반납하는지
// - 탭 2 대화: 추천을 도출한 핵심 대화가 4~5개인지(탄소감축 → 교통복지 → 예산효율 → 정책조정), 핀으로 다 채웠을 때 합동 총평 4개와 개선 권고의 수치가 엔진 값과 같은지,
//   화면에 나가는 문장에 개발용 표현 · 조작 설명이 섞이지 않았는지
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ROOT, readJson, loadDistrictFromDisk, loadParams } from './_node_data.mjs';
import { createEngine } from '../app/js/engine/index.js';
import { createScenario, K_MIN, K_MAX, K_DEFAULT, PIN_MAX } from '../app/js/scenario.js';
import { haversineM } from '../app/js/engine/geo.js';

const asJson = process.argv.includes('--json');
const checks = [];
const check = (id, ok, detail = null) => { checks.push({ id, ok: Boolean(ok), detail }); if (!asJson) console.log(`${ok ? '통과' : '실패'}  ${id}${detail !== null ? '  ' + JSON.stringify(detail).slice(0, 300) : ''}`); return Boolean(ok); };
const config = readJson('app/data/app-config.json');
const params = loadParams();
const FORBIDDEN = /[345]편|규칙 엔진|파이썬|프롬프트|발표 모드|undefined|NaN|\[object|클릭|누르면|단추|을를|은는|과와|으로로| {2,}/;
const MARKS = ['O', '△', 'X'], DECISIONS = ['recommend', 'adjust', 'reconsider'];
const ANNUAL = ['delta_trips_per_year', 'er_official_direct_t', 'er_lca_direct_t', 'annual_cost_krw'];
const close = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const sameAnnual = (a, b) => ANNUAL.every(key => close(a.annual[key], b.annual[key]));
const summary = {};

for (const entry of config.districts) {
  if (!['ready', 'sample'].includes(entry.status)) continue;
  const district = loadDistrictFromDisk(entry.id);
  if (!district.residents.length || !district.candidates.length) continue;
  const tag = entry.id;
  const engine = createEngine(district, params);
  const C = district.candidates.length;
  const at = id => { const c = district.candidateById.get(id); return { lon: c.lon, lat: c.lat }; };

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
      if (!sameAnnual(byId, byPoint)) worst = Math.max(worst, 1);
      n++;
    }
    check(`${tag}.extra_point_equals_candidate`, worst === 0 && indexOk, { compared: n, max_diff: worst });
    const ids = district.candidates.slice(0, 3).map(c => c.id);
    const plain = engine.evaluate(ids, { bootstrap: false }), empty = engine.evaluate(ids, { bootstrap: false, extra: [] });
    const mixed = engine.evaluate(ids.slice(0, 2), { bootstrap: false, extra: [district.candidates[2]] });
    check(`${tag}.no_pins_changes_nothing`, plain.annual.er_lca_direct_t === empty.annual.er_lca_direct_t && plain.n_stations === 3 && empty.extra.length === 0
      && close(mixed.annual.er_lca_direct_t, plain.annual.er_lca_direct_t) && mixed.n_stations === 3 && close(mixed.annual.annual_cost_krw, plain.annual.annual_cost_krw), { lca_t: plain.annual.er_lca_direct_t });
  }

  // 2) 목표 대여소 수(K)와 추천
  let changes = 0;
  const scenario = createScenario({ district, params, negotiation: config.negotiation ?? {}, k: config.negotiation?.default_n, defaultK: config.negotiation?.default_n, onChange: () => { changes++; } });
  const gap = scenario.negotiator.pin_gap_m;
  const pinPoints = () => scenario.pins.map(p => ({ lon: p.lon, lat: p.lat }));
  const newInDay = () => scenario.days.tobe?.stations.filter(s => s.is_new).map(s => s.station_id) ?? [];
  {
    const first = scenario.negotiator.negotiate(K_DEFAULT);
    check(`${tag}.starts_with_all_5_recommendations_on`, K_DEFAULT === 5 && scenario.k === 5 && scenario.pins.length === 0 && scenario.remaining === 5 && scenario.recs.length === 5 && scenario.recs.every(r => r.on) && scenario.allOn
      && scenario.count === 5 && JSON.stringify(scenario.ids) === JSON.stringify(first.consensus.order) && scenario.negotiation === first && sameSet(newInDay(), scenario.ids),
      { k: scenario.k, on: scenario.ids.length, new_in_day: newInDay().length });
    const bad = [];
    for (let k = K_MIN; k <= K_MAX; k++) {
      scenario.setK(k);
      const want = scenario.negotiator.negotiate(k).consensus.order, shown = scenario.newStations, recs = scenario.recs;
      const ok = scenario.k === k && recs.length === k && recs.every((r, i) => r.on && r.id === want[i] && r.order === i + 1 && r.label && Number.isFinite(r.nearest_existing_m)) && scenario.count === k && scenario.result.n_stations === k
        && shown.length === k && shown.every((s, i) => s.id === want[i] && s.order === i + 1 && !s.pin && scenario.orderOf(s.id) === i + 1) && newInDay().length === k;
      if (!ok) bad.push(k);
    }
    check(`${tag}.recommendations_follow_k_in_install_order(K${K_MIN}-${K_MAX})`, bad.length === 0, { mismatched: bad });
    // 입력값 보정: 1~10 밖은 끝값으로, 숫자가 아니면 그대로
    const seen = [];
    scenario.setK(0); seen.push(scenario.k);
    scenario.setK(99); seen.push(scenario.k);
    const same = [scenario.setK(''), scenario.setK('abc'), scenario.setK(NaN), scenario.setK(null)]; seen.push(scenario.k);
    scenario.setK('7'); seen.push(scenario.k);
    scenario.setK(3.4); seen.push(scenario.k);
    check(`${tag}.k_input_is_clamped_to_1_10`, JSON.stringify(seen) === JSON.stringify([1, 10, 10, 7, 3]) && same.every(x => x === false), { seen });
    scenario.reset();
  }

  // 3) 내 핀 + 나머지 추천
  {
    const top = at(scenario.recs[0].id);
    const p1 = scenario.reviewer.locate(top.lon + 0.0003, top.lat).inside ? { lon: top.lon + 0.0003, lat: top.lat } : top;     // 1순위 추천 자리에서 약 26m 옆
    const before = changes;
    const added = scenario.addPin(p1.lon, p1.lat);
    const pinsOnly = scenario.engine.evaluate([], { extra: pinPoints(), bootstrap: false });
    check(`${tag}.first_pin_puts_recommendations_on_standby`, added.ok && changes === before + 1 && scenario.k === 5 && scenario.pins.length === 1 && scenario.remaining === 4 && scenario.recs.length === 4 && scenario.recs.every(r => !r.on) && !scenario.allOn
      && scenario.ids.length === 0 && scenario.count === 1 && sameAnnual(scenario.result, pinsOnly) && scenario.newStations.length === 1 && scenario.newStations[0].pin && newInDay().length === 1,
      { k: scenario.k, pins: scenario.pins.length, recs: scenario.recs.length, on: scenario.ids.length });
    // 추천은 "기존 + 내 핀"을 전제로 다시 도출한다: 내 핀 200m 안의 후보지는 없고, 조건부 협상의 설치 권고 순서 그대로다
    const cond = scenario.negotiator.negotiate(4, { fixed: pinPoints() });
    const minGap = Math.min(...scenario.recs.map(r => Math.min(...scenario.pins.map(p => haversineM(p.lat, p.lon, at(r.id).lat, at(r.id).lon)))));
    check(`${tag}.recommendations_are_conditional_on_my_pins`, scenario.negotiation === cond && JSON.stringify(scenario.recs.map(r => r.id)) === JSON.stringify(cond.consensus.order) && minGap >= gap && cond.fixed.count === 1
      && scenario.recs.every(r => r.nearest_pin_m >= gap && Array.isArray(r.supporters)), { min_gap_to_pin_m: Math.round(minGap), gap_m: gap, blocked: cond.fixed.blocked.length });
    // 하나씩 켜고 끈다: 수치는 "내 핀 + 켠 추천"의 엔진 값, 끄면 내 핀만의 값으로 돌아온다
    const bad = [];
    for (const r of scenario.recs) {
      const on = scenario.toggleRec(r.id);
      const want = scenario.engine.evaluate([r.id], { extra: pinPoints(), bootstrap: false });
      const shown = scenario.newStations;
      if (!(on.ok && on.on && scenario.count === 2 && JSON.stringify(scenario.ids) === JSON.stringify([r.id]) && sameAnnual(scenario.result, want) && scenario.result.interval
        && shown.length === 2 && shown.some(s => s.id === r.id && !s.pin && s.order === r.order) && sameSet(newInDay(), shown.map(s => s.id)) && scenario.recs.filter(x => x.on).length === 1)) bad.push(`on:${r.order}`);
      const off = scenario.toggleRec(r.id);
      if (!(off.ok && !off.on && scenario.count === 1 && scenario.ids.length === 0 && sameAnnual(scenario.result, pinsOnly) && newInDay().length === 1)) bad.push(`off:${r.order}`);
    }
    check(`${tag}.toggling_each_recommendation_matches_engine`, bad.length === 0 && scenario.toggleRec('없는 후보지').ok === false, { toggled: scenario.recs.length, bad });
    // 전체 켜기 · 끄기: 다 켜면 협상이 말한 배치 전체의 수치와 같다
    scenario.setAllRecs(true);
    const whole = scenario.negotiation.plans.consensus.summary;
    const allOn = scenario.allOn && scenario.count === 5 && scenario.ids.length === 4 && close(scenario.result.annual.er_lca_direct_t, whole.lca_t) && close(scenario.result.annual.delta_trips_per_year, whole.trips) && newInDay().length === 5;
    scenario.setAllRecs(false);
    check(`${tag}.all_on_and_all_off`, allOn && !scenario.allOn && scenario.count === 1 && sameAnnual(scenario.result, pinsOnly), { whole_lca_t: Number(whole.lca_t.toFixed(3)) });
    // 고른 것만 켠 상태에서 목표 수를 바꾸면, 추천에 그대로 남은 곳은 켜진 채다
    const keep = scenario.recs[1].id;
    scenario.toggleRec(keep, true); scenario.setK(6);
    const stillThere = scenario.recs.some(r => r.id === keep);
    check(`${tag}.chosen_recommendation_stays_on_when_k_changes`, scenario.k === 6 && scenario.recs.length === 5 && (stillThere ? JSON.stringify(scenario.ids) === JSON.stringify([keep]) : scenario.ids.length === 0), { still_recommended: stillThere, on: scenario.ids.length });
    // 목표 수는 내 핀 수 아래로 내려가지 않는다. 다 채우면 추천은 없고 합동 총평이 생긴다
    scenario.setAllRecs(false);
    const p2 = at(district.candidates[Math.floor(C / 2)].id);
    scenario.addPin(p2.lon, p2.lat);
    scenario.setK(1);
    check(`${tag}.k_cannot_go_below_my_pins`, scenario.pins.length === 2 && scenario.k === 2 && scenario.remaining === 0 && scenario.recs.length === 0 && !scenario.allOn && scenario.negotiation === null && scenario.issues === null
      && scenario.joint?.bubbles.length === 4 && scenario.count === 2, { k: scenario.k, pins: scenario.pins.length });
    // 다 채운 뒤 하나 더 찍으면 목표가 따라 늘어난다
    const p3 = at(district.candidates[Math.floor(C / 4)].id);
    const third = scenario.addPin(p3.lon, p3.lat);
    check(`${tag}.pin_beyond_target_raises_k`, third.ok && scenario.pins.length === 3 && scenario.k === 3 && scenario.remaining === 0 && scenario.count === 3, { k: scenario.k });
    // 핀을 하나 지우면 목표는 그대로이고 그 자리를 추천이 채운다(꺼진 채). 마지막 핀까지 지우면 추천이 모두 켜진다
    scenario.removePin(scenario.pins[2].id);
    const afterRemove = scenario.k === 3 && scenario.pins.length === 2 && scenario.remaining === 1 && scenario.recs.length === 1 && !scenario.recs[0].on && scenario.joint === null && scenario.issues?.length >= 4;
    scenario.removePin(scenario.pins[1].id); scenario.removePin(scenario.pins[0].id);
    check(`${tag}.removing_pins_keeps_k_and_last_removal_turns_all_on`, afterRemove && scenario.k === 3 && scenario.pins.length === 0 && scenario.recs.length === 3 && scenario.allOn && scenario.count === 3, { k: scenario.k, on: scenario.ids.length });
    // 주소로 받은 핀 묶음, 초기화
    scenario.setPins([p1, p2, { lon: 0, lat: 0 }, { lon: 'x', lat: 1 }], { recsOn: true });
    const viaUrlOn = scenario.pins.length === 2 && scenario.k === 3 && scenario.allOn && scenario.count === 3;
    scenario.setPins([p1, p2, p3, at(district.candidates[0].id)]);
    const viaUrlOff = scenario.pins.length === 4 && scenario.k === 4 && scenario.remaining === 0 && scenario.count === 4;
    scenario.setK(9); scenario.reset();
    check(`${tag}.set_pins_and_reset`, viaUrlOn && viaUrlOff && scenario.k === 5 && scenario.pins.length === 0 && scenario.allOn && scenario.count === 5 && scenario.reviews.length === 0, { k: scenario.k });
    // 추천을 모두 끄면 신규 대여소가 0곳인 상태도 그대로 계산된다
    scenario.setAllRecs(false);
    check(`${tag}.zero_new_stations_is_a_valid_state`, scenario.count === 0 && scenario.result.n_stations === 0 && scenario.days.tobe === null && scenario.newStations.length === 0 && scenario.result.annual.delta_trips_per_year === 0, { count: scenario.count });
    scenario.reset();
  }

  // 4) 핀: 경계 안의 격자점을 찾아 쓴다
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
    const again = scenario.addPin(spread[0].lon, spread[0].lat);
    const extra = scenario.addPin(spread[PIN_MAX]?.lon ?? inside[0].lon + 0.0001, spread[PIN_MAX]?.lat ?? inside[0].lat + 0.0001);
    check(`${tag}.pins_up_to_10_then_refused`, added.every(r => r.ok) && scenario.pins.length === PIN_MAX && PIN_MAX === K_MAX && scenario.k === K_MAX && scenario.remaining === 0 && extra.ok === false && extra.reason === 'full' && again.ok === false && scenario.count === PIN_MAX,
      { placed: scenario.pins.length, k: scenario.k, eleventh: extra.reason });
    // 하루 기록: 핀이 대여소로 서고, 따릉이 이동 주민이 쓰는 신규 대여소는 핀이다
    const day = scenario.days.tobe, pinIds = new Set(scenario.pins.map(p => p.id));
    const standing = day.stations.filter(s => s.is_new).map(s => s.station_id);
    const riderStations = scenario.days.riders.flatMap(x => [x.homeStation, x.placeStation]).filter(s => s.isNew);
    check(`${tag}.pins_stand_as_stations_in_the_day`, standing.length === PIN_MAX && standing.every(id => pinIds.has(id)) && riderStations.every(s => pinIds.has(s.id)) && day.stations.length === district.stations.length + PIN_MAX,
      { standing: standing.length, riders: scenario.days.riders.length });
    // 개별 삭제 · 이동 · 모두 지우기
    const first = scenario.pins[0].id, second = scenario.pins[1];
    scenario.removePin(first);
    const moved = scenario.movePin(second.id, spread[0].lon, spread[0].lat), refused = scenario.movePin(second.id, outside[0].lon, outside[0].lat);
    const afterMove = scenario.pins.find(p => p.id === second.id);
    const okMove = moved.ok && !refused.ok && refused.reason === 'outside' && afterMove.lon === spread[0].lon && scenario.pins.length === PIN_MAX - 1 && scenario.pins.every((p, k) => p.order === k + 1) && scenario.k === K_MAX && scenario.remaining === 1;
    scenario.clearPins();
    check(`${tag}.pin_remove_move_clear`, okMove && scenario.pins.length === 0 && scenario.reviews.length === 0 && scenario.k === K_MAX && scenario.allOn && scenario.count === K_MAX, { after_clear: scenario.pins.length, k: scenario.k });
    scenario.reset();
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
    check(`${tag}.review_duplicate_with_existing_station_is_X`, !stationReview || (stationReview.verdicts.budget.mark === 'X' && stationReview.verdicts.budget.hard === 'duplicate' && /^기존 대여소 '.+'[과와] [0-9,]+m로 너무 가까워/.test(stationReview.verdicts.budget.reason)),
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
    scenario.reset();
  }

  // 6) 제한구역(자료가 있는 자치구)
  if (district.zones) {
    let hit = null;
    for (const p of inside) { const place = scenario.reviewer.locate(p.lon, p.lat); if (place.zone) { hit = p; break; } }
    if (check(`${tag}.zone_point_found`, Boolean(hit), { inside_points: inside.length })) {
      scenario.addPin(hit.lon, hit.lat);
      const r = scenario.reviews[0];
      check(`${tag}.restricted_zone_is_X_and_reconsider`, r.verdicts.budget.mark === 'X' && r.verdicts.budget.hard === 'zone' && r.mediator.key === 'reconsider' && r.place.zone.label.length > 0, { zone: r.place.zone.label, decision: r.mediator.label });
      scenario.reset();
    }
  } else check(`${tag}.review_works_without_zone_file`, scenario.reviewer.criteria.has_zones === false, null);

  // 7) 탭 2의 대화: 추천을 도출한 핵심 대화(4~5개), 핀으로 다 채웠을 때의 합동 총평(4개)
  {
    const ORDER = ['carbon', 'welfare', 'budget', 'mediator'];
    const wellFormed = (bubbles, labelOf) => bubbles.every(b => b.id && ORDER.includes(b.agent) && b.kind && b.tag && b.text && !FORBIDDEN.test(b.text) && !/^\s|\s$/.test(b.text) && b.sites.every(id => district.candidateById.has(id) && b.text.includes(labelOf(id))));
    const inOrder = bubbles => bubbles.every((b, i) => i === 0 || ORDER.indexOf(bubbles[i - 1].agent) <= ORDER.indexOf(b.agent)) && ORDER.every(a => bubbles.some(b => b.agent === a));
    const bad = [];
    // 핀이 없을 때 K = 1~10
    for (let k = K_MIN; k <= K_MAX; k++) {
      scenario.setK(k);
      const issues = scenario.issues, nego = scenario.negotiation;
      if (!issues || issues.length < 4 || issues.length > 5 || !wellFormed(issues, nego.labelOf) || !inOrder(issues) || scenario.joint !== null) bad.push(`K${k}`);
      // 마지막 말풍선은 최종 합의: 탭 1의 추천 목록 그대로다
      const last = issues?.[issues.length - 1];
      if (!last || last.agent !== 'mediator' || !nego.consensus.order.slice(0, 5).every(id => last.text.includes(nego.labelOf(id)))) bad.push(`K${k}:final`);
      if (nego.rounds.some(r => r.messages.some(m => FORBIDDEN.test(m.text)))) bad.push(`K${k}:log`);
    }
    scenario.reset();
    // 핀이 있을 때: 내 핀을 전제로 둔 대화
    const top = at(scenario.recs[0].id), mid = at(district.candidates[Math.floor(C / 2)].id);
    scenario.addPin(top.lon, top.lat);
    for (const k of [2, 5, 10]) {
      scenario.setK(k);
      const issues = scenario.issues, nego = scenario.negotiation;
      if (!issues || issues.length < 4 || issues.length > 5 || !wellFormed(issues, nego.labelOf) || !inOrder(issues) || !issues[issues.length - 1].text.includes('내 핀 1곳')) bad.push(`M1K${k}`);
      if (nego.rounds.some(r => r.messages.some(m => FORBIDDEN.test(m.text)))) bad.push(`M1K${k}:log`);
    }
    check(`${tag}.key_dialogue_4_to_5_bubbles_in_order`, bad.length === 0, { bad });

    // 합동 총평: 핀 1곳 · 2곳 · 여러 곳
    const jbad = [], suggestions = [];
    const far = inside.filter(p => haversineM(p.lat, p.lon, top.lat, top.lon) > 400);
    const sets = [[top], [top, mid], [top, mid, ...far.slice(0, 4)]];
    for (const points of sets) {
      scenario.reset(); scenario.setPins(points); scenario.setK(1);
      const j = scenario.joint, K = scenario.pins.length;
      if (!j || scenario.remaining !== 0 || scenario.issues !== null) { jbad.push(`${K}:missing`); continue; }
      const whole = scenario.engine.evaluate([], { extra: pinPoints(), bootstrap: false }).annual;
      const tallyOk = ['carbon', 'welfare', 'budget'].every(a => j.tallies[a].O + j.tallies[a].T + j.tallies[a].X === K) && j.decisions.recommend + j.decisions.adjust + j.decisions.reconsider === K;
      if (!(j.K === K && j.bubbles.length === 4 && JSON.stringify(j.bubbles.map(b => b.agent)) === JSON.stringify(ORDER) && wellFormed(j.bubbles, id => scenario.negotiator.labelOf(id)) && tallyOk
        && close(j.summary.lca_t, whole.er_lca_direct_t) && close(j.summary.trips, whole.delta_trips_per_year) && close(scenario.result.annual.er_lca_direct_t, whole.er_lca_direct_t))) jbad.push(`${K}:shape`);
      // 개선 권고: 가장 약한 핀을 뺀 나머지를 전제로 한 한 곳 추천이고, 적어 둔 수치는 그 배치의 엔진 값이다
      const s = j.suggestion;
      if (s) {
        const others = pinPoints().filter((_, i) => i !== s.pin - 1), site = at(s.site);
        const after = scenario.engine.evaluate([s.site], { extra: others, bootstrap: false }).annual;
        const minGap = others.length ? Math.min(...others.map(p => haversineM(p.lat, p.lon, site.lat, site.lon))) : Infinity;
        if (!(close(s.after.lca_t, after.er_lca_direct_t) && close(s.after.trips, after.delta_trips_per_year) && close(s.before.lca_t, whole.er_lca_direct_t) && minGap >= gap && s.up.length >= 2
          && j.bubbles[3].text.includes(s.label) && j.bubbles[3].text.includes(`내 핀 #${s.pin}`))) jbad.push(`${K}:suggestion`);
        suggestions.push(`${K}곳: #${s.pin} → ${s.label}`);
      } else if (!/없습니다|입니다\.$/.test(j.bubbles[3].text)) jbad.push(`${K}:no-suggestion-text`);
    }
    check(`${tag}.joint_review_when_pins_fill_the_target`, jbad.length === 0, { bad: jbad, suggestions });
    scenario.reset();
  }
}

const failed = checks.filter(c => !c.ok);
const report = { passed: failed.length === 0, total: checks.length, failed: failed.length, summary, checks };
mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
writeFileSync(path.join(ROOT, 'reports', 'pins_review_test.json'), JSON.stringify(report, null, 1) + '\n');
if (asJson) console.log(JSON.stringify(report));
else console.log(`목표 수 · 내 핀 · 추천 · 심사 시험: ${checks.length - failed.length}/${checks.length} 통과`);
process.exit(failed.length ? 1 : 0);
