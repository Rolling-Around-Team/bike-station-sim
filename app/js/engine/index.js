// 계산 엔진의 입구: 신규 대여소 집합을 받아 확률 변화, 순감축, 비용, 95% 부트스트랩 구간을 한 번에 낸다.
// 화면(브라우저)과 대조 시험(Node)이 같은 코드를 쓴다. DOM에 기대지 않는다.
import { createModel, TT, ALTS } from './model.js';
import { carbonMetrics, annualize, residentContributions } from './carbon.js';
import { bootstrapInterval, bootstrapRatioInterval } from './bootstrap.js';

export { ALTS, TT };

export function createEngine(district, params) {
  const model = createModel(district);
  const n = model.n;
  const pAsisTT = model.asis.map(p => p[TT]);
  const yearly = model.population.weight_per_resident * params.weekdays_per_year;

  /**
   * @param ids 신규 대여소로 고른 후보지 id 배열(선택 순서)
   * @param options.extra 후보지 목록에 없는 임의 좌표 [{lon, lat}] (지도에 직접 찍은 핀). 후보지와 같은 식으로 계산한다.
   * @returns 설치 후 결과. dp는 같은 함수로 구한 설치 전·후 확률의 차다(영향이 없는 주민은 정확히 0).
   *          dist.hi·gi는 주민이 쓰게 될 신규 대여소 번호다(-1 기존 대여소, 0~C-1 후보지, C+k 는 extra의 k번째).
   */
  function evaluate(ids, { bootstrap = true, extra = [] } = {}) {
    const unique = [...new Set(ids)];
    const sel = unique.map(id => model.candidateIndex(id));
    if (sel.some(c => c < 0)) throw new Error('후보지 목록에 없는 id가 있습니다');
    const points = extra.map(p => ({ lon: Number(p.lon), lat: Number(p.lat) }));
    if (points.some(p => !Number.isFinite(p.lon) || !Number.isFinite(p.lat))) throw new Error('직접 찍은 지점의 좌표가 올바르지 않습니다');
    const dist = model.postDistances(sel, points);
    const P = new Array(n), pTT = new Float64Array(n), dp = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const changed = dist.h[i] !== model.h0[i] || dist.g[i] !== model.g0[i];
      P[i] = changed ? model.probabilities(i, dist.h[i] + dist.g[i]) : model.asis[i];
      pTT[i] = P[i][TT];
      dp[i] = changed ? P[i][TT] - pAsisTT[i] : 0;
    }
    const nStations = sel.length + points.length;
    const metrics = carbonMetrics(dp, model, params);
    const annual = annualize(metrics, model, params, nStations);
    const contrib = residentContributions(dp, model, params);
    const result = { ids: unique, sel, extra: points, n_stations: nStations, dist, P, pTT, dp, metrics, annual, contrib };
    if (bootstrap) {
      result.interval = {
        delta_trips_per_year: bootstrapInterval(contrib.delta_trips, yearly),
        er_official_direct_t: bootstrapInterval(contrib.er_official_direct_g, yearly / 1e6),
        er_official_survey_t: bootstrapInterval(contrib.er_official_survey_g, yearly / 1e6),
        er_lca_direct_t: bootstrapInterval(contrib.er_lca_direct_g, yearly / 1e6),
        er_lca_survey_t: bootstrapInterval(contrib.er_lca_survey_g, yearly / 1e6),
        share_car_candidates_pct: bootstrapRatioInterval(Float64Array.from(contrib.delta_trips, (x, i) => (contrib.car_candidate[i] ? x : 0)), contrib.delta_trips),
      };
    }
    return result;
  }

  // 후보 하나를 더했을 때의 변화(협상·탐색용). base: evaluate() 결과
  function marginal(baseIds, candidateId) {
    const next = evaluate([...baseIds, candidateId], { bootstrap: false });
    return next;
  }

  const asisSummary = {
    mean_p_tt: pAsisTT.reduce((a, b) => a + b, 0) / n,
    expected_tt_trips_per_weekday: pAsisTT.reduce((a, b) => a + b, 0) * params.legs_per_day * model.population.weight_per_resident,
  };

  return { model, params, evaluate, marginal, asis: { P: model.asis, pTT: pAsisTT, summary: asisSummary }, yearly };
}

// 파이썬 값과의 대조(자료에 들어 있는 기준값 사용). 브라우저와 Node에서 모두 쓴다.
export function selfTest(engine, district) {
  const rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));
  let maxProb = 0, nProb = 0;
  district.residents.forEach((r, i) => {
    if (!r.check_p_asis) return;
    r.check_p_asis.forEach((p, j) => { maxProb = Math.max(maxProb, Math.abs(p - engine.asis.P[i][j])); nProb++; });
  });
  let maxDist = 0;
  for (let i = 0; i < engine.model.n; i++) {
    if (Number.isFinite(engine.model.computed.h[i])) maxDist = Math.max(maxDist, Math.abs(engine.model.computed.h[i] - engine.model.h0[i]), Math.abs(engine.model.computed.g[i] - engine.model.g0[i]));
  }
  let maxMetric = 0, nMetric = 0, sets = 0;
  const ref = district.summary?.reference_metrics ?? {};
  for (const [k, byStrategy] of Object.entries(ref)) {
    for (const [s, want] of Object.entries(byStrategy)) {
      const ids = district.summary.strategies[s][k];
      const got = engine.evaluate(ids, { bootstrap: false });
      sets++;
      const have = {
        n_stations: got.sel.length, delta_trips_per_year: got.annual.delta_trips_per_year,
        share_car_candidates_pct: got.metrics.share_car_candidates_pct, share_car_pkm_pct: got.metrics.share_car_pkm_pct,
        er_official_direct_t: got.annual.er_official_direct_t, er_official_survey_t: got.annual.er_official_survey_t,
        er_lca_direct_t: got.annual.er_lca_direct_t, er_lca_survey_t: got.annual.er_lca_survey_t, annual_cost_krw: got.annual.annual_cost_krw,
      };
      for (const [key, value] of Object.entries(want)) { maxMetric = Math.max(maxMetric, rel(have[key], value)); nMetric++; }
    }
  }
  const tolerance = 1e-6;
  return {
    passed: maxProb <= tolerance && maxMetric <= tolerance && maxDist <= tolerance,
    tolerance,
    probabilities: { compared: nProb, max_abs_diff: maxProb },
    nearest_distance: { compared: engine.model.n * 2, max_abs_diff_m: maxDist },
    strategy_metrics: { sets, compared: nMetric, max_rel_diff: maxMetric },
  };
}
