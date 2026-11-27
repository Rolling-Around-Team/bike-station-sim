#!/usr/bin/env node
// JS 엔진(app/js/engine)의 계산값을 파이썬 4·5편 엔진이 낸 기준 벡터와 대조한다.
//
//   node scripts/test_engine_parity.mjs
//
// 기준 벡터: tests/fixtures/parity_gangseo.json (scripts/build_gangseo_data.py가 파이썬 엔진을 불러 만든다)
// 통과 기준: |JS − Python| ≤ 1e-6 × max(1, |Python|).  원 단위 비용처럼 큰 값 때문에 상대 기준을 섞는다.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createEngine, selfTest, TT } from '../app/js/engine/index.js';
import { bootstrapIndices } from '../app/js/engine/bootstrap.js';
import { loadDistrictFromDisk } from './_node_data.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = rel => JSON.parse(readFileSync(path.join(ROOT, rel), 'utf8'));
const TOL = 1e-6;

const groups = new Map();
function compare(group, got, want) {
  const g = groups.get(group) ?? { compared: 0, max_abs: 0, max_rel: 0, failed: 0, worst: null };
  groups.set(group, g);
  if (want === null || got === null) {
    g.compared++;
    if (want !== got) { g.failed++; g.worst = { got, want }; }
    return;
  }
  const abs = Math.abs(got - want), rel = abs / Math.max(1, Math.abs(want));
  g.compared++;
  if (abs > g.max_abs) g.max_abs = abs;
  if (rel > g.max_rel) { g.max_rel = rel; if (rel > TOL) g.worst = { got, want }; }
  if (!(rel <= TOL)) g.failed++;
}
const compareArray = (group, got, want) => { if (got.length !== want.length) throw new Error(`${group}: 길이가 다르다`); for (let i = 0; i < want.length; i++) compare(group, got[i], want[i]); };

const fixture = readJson('tests/fixtures/parity_gangseo.json');
const district = loadDistrictFromDisk('gangseo');
const params = readJson('app/data/model-params.json');
const t0 = performance.now();
const engine = createEngine(district, params);
const setupMs = performance.now() - t0;

// 1) 설치 전 확률과 최근접 거리
fixture.asis.P.forEach((row, i) => compareArray('asis_probability', engine.asis.P[i], row));
compareArray('asis_nearest_m(export)', Array.from(engine.model.h0), fixture.asis.h0);
compareArray('asis_nearest_m(export)', Array.from(engine.model.g0), fixture.asis.g0);
compareArray('asis_nearest_m(js_haversine)', Array.from(engine.model.computed.h), fixture.asis.h0);
compareArray('asis_nearest_m(js_haversine)', Array.from(engine.model.computed.g), fixture.asis.g0);

// 2) 부트스트랩 난수
compareArray('bootstrap_first_indices', Array.from(bootstrapIndices(engine.model.n).slice(0, 20)), fixture.bootstrap.first_indices);

// 3) 대여소 집합별 대조
let evalMs = 0, evalCount = 0;
for (const c of fixture.cases) {
  const t = performance.now();
  const r = engine.evaluate(c.selection, { bootstrap: Boolean(c.bootstrap) });
  evalMs += performance.now() - t; evalCount++;
  compareArray('post_p_tt', Array.from(r.pTT), c.p_tt_post);
  compareArray('delta_p_tt', Array.from(r.dp), c.dp_tt);
  for (const [k, v] of Object.entries(c.metrics)) compare('carbon_metrics', r.metrics[k], v);
  for (const [k, v] of Object.entries(c.annual)) compare(k.startsWith('cost_per_t') || k === 'annual_cost_krw' ? 'annual_cost_krw' : 'annual_tons_trips', r.annual[k], v);
  compare('throughput_cap', r.annual.throughput.factor, c.throughput_cap.factor);
  compare('throughput_cap', r.annual.throughput.cap_trips_per_day, c.throughput_cap.cap_trips_per_day);
  if (c.h_post) {
    compareArray('post_nearest_m', Array.from(r.dist.h), c.h_post);
    compareArray('post_nearest_m', Array.from(r.dist.g), c.g_post);
    // 최근접이 된 신규 대여소 번호(선택 순서의 후보 번호)
    compareArray('post_nearest_index', Array.from(r.dist.hi), c.home_new_idx);
    compareArray('post_nearest_index', Array.from(r.dist.gi), c.place_new_idx);
  }
  if (c.P_post) c.P_post.forEach((row, i) => compareArray('post_probability_vector', r.P[i], row));
  if (c.bootstrap) {
    for (const [k, v] of Object.entries(c.bootstrap)) {
      const key = k === 'delta_trips' ? 'delta_trips_per_year' : k.replace(/_g$/, '_t');
      compare('bootstrap_interval', r.interval[key].p2_5, v.p2_5);
      compare('bootstrap_interval', r.interval[key].p97_5, v.p97_5);
      compare('bootstrap_interval', r.interval[key].mean, v.mean);
    }
  }
}

// 4) 자료에 담긴 기준값으로 하는 자체 점검(브라우저에서도 같은 함수를 쓴다)
const self = selfTest(engine, district);

// 5) 계산 시간: 부트스트랩까지 포함한 한 번의 평가
const k10 = district.summary.strategies.C['10'];
const times = [];
for (let i = 0; i < 30; i++) { const t = performance.now(); engine.evaluate(k10); times.push(performance.now() - t); }
times.sort((a, b) => a - b);

let failed = 0;
console.log(`대조 사례 ${fixture.cases.length}개 · 기준 ${TOL}(상대, 분모 max(1, |기준값|))`);
for (const [name, g] of groups) {
  failed += g.failed;
  console.log(`  ${g.failed ? '실패' : '통과'}  ${name.padEnd(30)} ${String(g.compared).padStart(6)}개  최대 절대차 ${g.max_abs.toExponential(2)}  최대 상대차 ${g.max_rel.toExponential(2)}${g.failed ? '  ' + JSON.stringify(g.worst) : ''}`);
}
console.log(`  ${self.passed ? '통과' : '실패'}  자체 점검(자료 내 기준값): 확률 ${self.probabilities.compared}개 최대차 ${self.probabilities.max_abs_diff.toExponential(2)}, 전략 집합 ${self.strategy_metrics.sets}개 지표 ${self.strategy_metrics.compared}개 최대 상대차 ${self.strategy_metrics.max_rel_diff.toExponential(2)}`);
const median = times[Math.floor(times.length / 2)];
console.log(`계산 시간: 엔진 준비 ${setupMs.toFixed(1)}ms, 평가 1회(부트스트랩 1,000회 포함) 중앙값 ${median.toFixed(2)}ms`);
const fastEnough = median < 100;
const passed = failed === 0 && self.passed && fastEnough;
const report = {
  passed, tolerance: TOL, tolerance_rule: '|JS − Python| ≤ 1e-6 × max(1, |Python|)', cases: fixture.cases.length,
  python_environment: fixture.environment, node: process.version,
  groups: Object.fromEntries([...groups].map(([k, g]) => [k, { compared: g.compared, failed: g.failed, max_abs_diff: g.max_abs, max_rel_diff: g.max_rel }])),
  self_test: self, timing_ms: { engine_setup: setupMs, evaluate_median_with_bootstrap: median, under_100ms: fastEnough },
};
mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
writeFileSync(path.join(ROOT, 'reports/engine_parity.json'), JSON.stringify(report, null, 1) + '\n');
console.log(passed ? '엔진 대조 통과' : '엔진 대조 실패');
process.exit(passed ? 0 : 1);
