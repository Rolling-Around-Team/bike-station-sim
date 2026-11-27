#!/usr/bin/env node
// 한 자치구의 표준 자료로 계산 엔진과 협상 엔진이 실제로 도는지 본다(브라우저와 같은 코드).
//
//   node scripts/test_district.mjs <자치구 id> [--json]
//
// 통과 조건: 엔진 생성, 자료에 든 기준값과의 대조(있을 때), 후보지 1곳 평가, N=5 협상이 오류 없이 끝나고 수치가 유한하다.
import { loadDistrictFromDisk, loadParams } from './_node_data.mjs';
import { createEngine, selfTest } from '../app/js/engine/index.js';
import { createNegotiator, ADVOCATES } from '../app/js/engine/negotiation.js';

const id = process.argv[2];
const asJson = process.argv.includes('--json');
if (!id) { console.error('자치구 id가 필요하다'); process.exit(2); }
const out = { district: id, ok: false, steps: [] };
const step = (name, ok, detail) => { out.steps.push({ name, ok: Boolean(ok), detail }); if (!asJson) console.log(`${ok ? '통과' : '실패'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 240) : ''}`); return ok; };
try {
  const district = loadDistrictFromDisk(id), params = loadParams();
  if (!district.residents.length || !district.candidates.length || !district.model) throw new Error('주민·후보지·모형 정보가 없다(경계만 있는 자치구)');
  const engine = createEngine(district, params);
  step('engine_created', true, { residents: engine.model.n, candidates: district.candidates.length, stations: district.stations.length });
  const self = selfTest(engine, district);
  step('reference_values_match', self.passed, { probabilities: self.probabilities, nearest_distance: self.nearest_distance, strategy_metrics: self.strategy_metrics });
  const sumOk = engine.asis.P.every((p, i) => !district.residents[i].model || Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  step('probabilities_sum_to_one', sumOk);
  const neg = createNegotiator(engine, district);
  const pool = neg.pool();
  step('candidates_that_help_someone', pool.length > 0, { helpful: pool.length, of: district.candidates.length });
  const one = engine.evaluate(pool.slice(0, 1));
  step('evaluate_with_bootstrap', Number.isFinite(one.annual.er_official_direct_t) && Number.isFinite(one.interval.er_official_direct_t.p2_5), { er_official_direct_t: one.annual.er_official_direct_t, trips: one.annual.delta_trips_per_year });
  const r = neg.negotiate(5);
  const finite = ADVOCATES.every(k => Number.isFinite(r.consensus.satisfaction[k])) && r.rounds.every(x => x.messages.every(m => m.text && !/undefined|NaN/.test(m.text)));
  step('negotiation_n5', finite && r.consensus.ids.length > 0, { consensus: r.consensus.ids.map(x => r.labelOf(x)), satisfaction: Object.fromEntries(ADVOCATES.map(k => [k, Number(r.consensus.satisfaction[k].toFixed(3))])), messages: r.rounds.reduce((n, x) => n + x.messages.length, 0) });
  out.ok = out.steps.every(s => s.ok);
} catch (error) {
  step('engine_run', false, { error: String(error.message ?? error) });
}
if (asJson) console.log(JSON.stringify(out));
else console.log(out.ok ? `${id}: 엔진 구동 확인` : `${id}: 엔진 구동 실패`);
process.exit(out.ok ? 0 : 1);
