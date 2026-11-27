#!/usr/bin/env node
// 자치구 표준 자료로 전략 A·B·C의 K별 입지와 기본 합의안을 미리 계산해 JSON으로 낸다(화면과 같은 엔진).
//
//   node scripts/precompute_strategies.mjs <자치구 폴더> [--kmin 3] [--kmax 15]
//
// scripts/build_district_pack.py 가 부른다. 화면도 같은 규칙으로 직접 계산할 수 있어, 이 결과가 없어도 동작한다.
import path from 'node:path';
import { loadDistrictFromDir, loadParams, readJson } from './_node_data.mjs';
import { createEngine } from '../app/js/engine/index.js';
import { createNegotiator } from '../app/js/engine/negotiation.js';

const args = process.argv.slice(2);
const folder = path.resolve(args[0] ?? '.');
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : fallback; };
const kMin = opt('kmin', 3), kMax = opt('kmax', 15);
const district = loadDistrictFromDir(folder);
const params = loadParams();
const config = readJson('app/data/app-config.json');
const engine = createEngine(district, params);
const negotiator = createNegotiator(engine, district, config.negotiation ?? {});
const strategies = { A: {}, B: {}, C: {} };
const maxK = Math.min(kMax, district.candidates.length);
for (const key of ['A', 'B', 'C']) for (let k = kMin; k <= maxK; k++) strategies[key][String(k)] = negotiator.strategy(key, k);
const n = Math.min(config.negotiation?.default_n ?? 5, district.candidates.length);
const result = negotiator.negotiate(n);
const evaluated = engine.evaluate(result.plans.consensus.ids);
console.log(JSON.stringify({
  strategies,
  asis: { mean_p_tt: engine.asis.summary.mean_p_tt, expected_tt_trips_per_weekday: engine.asis.summary.expected_tt_trips_per_weekday },
  consensus: { n, ids: result.plans.consensus.ids, labels: result.plans.consensus.ids.map(id => result.labelOf(id)), annual: evaluated.annual,
    interval_er_official_direct_t: evaluated.interval.er_official_direct_t },
}));
