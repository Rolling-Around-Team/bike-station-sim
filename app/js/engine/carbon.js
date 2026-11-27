// 순 탄소감축·비용 산정(5편 carbon_and_cost_engine.py를 그대로 옮긴 것).
//
// 기본 단위는 "표본 주민 전체 · 평일 하루 · gCO2"이고, 자치구 연간 값은 × (주민 1명이 대표하는 인구) × 연간 평일 수 ÷ 10^6 [tCO2/년].
// - 증분 통행 ΔN_i = 왕복 2구간 × ΔP_i(따릉이)
// - 베이스라인 감축: 화석연료 승용차를 대체한 인km만 인정(외부사업 방법론 07A-009-Ver02)
//     · 모형 직접 산출(상한): 승용차 전환 후보 주민의 증분만 승용차 대체로 본다
//     · 설문 보정(보수): 전체 증분 인km의 설문 자가용 대체율(6.67%)만 인정한다
// - 사업 배출: 재배치 트럭 연료(공식 경계). 확장 경계는 제조·유지보수·거치대까지 뺀다.
//   재배치·전생애 배출은 승용차 전환분이 아니라 늘어난 통행 전체에서 생긴다.
import { pairwiseSum } from './geo.js';

const masked = (arr, mask) => arr.filter((_, i) => mask[i]);

// 주민별 재료: ΔN, 대체거리, 승용차 전환 후보 여부, 기준 대안
function ingredients(dp, model, params, distanceFactor) {
  const R = model.residents;
  const dn = Array.from(dp, x => params.legs_per_day * x);
  const km = R.map(r => r.straight_m / 1000);
  const f = distanceFactor ?? params.bike_circuity;
  return {
    dn, f,
    dSub: km.map(k => k * f),                      // 대체 거리(인km 산정용)
    dBike: km.map(k => k * params.bike_circuity),  // 자전거 주행거리(전생애 차감용)
    cand: R.map(r => Boolean(r.direct_car)),
    base: R.map(r => r.base_alt),
  };
}

export function carbonMetrics(dp, model, params, { distanceFactor = null, irExponent = 1 } = {}) {
  const { dn, f, dSub, dBike, cand, base } = ingredients(dp, model, params, distanceFactor);
  const ir = params.ir ** irExponent;
  const pkm = dn.map((x, i) => x * dSub[i]);
  const trips = pairwiseSum(dn);
  const tripsCar = pairwiseSum(masked(dn, cand));
  const pkmAll = pairwiseSum(pkm);
  const pkmCar = pairwiseSum(masked(pkm, cand));
  const bikeKm = pairwiseSum(dn.map((x, i) => x * dBike[i]));

  const beDirect = pkmCar * params.ef_weighted_g_per_pkm * ir;
  const beSurvey = pkmAll * params.survey_g_per_pkm * ir;
  const peReloc = params.reloc_g_per_trip * trips;
  const out = {
    delta_trips: trips, delta_trips_car: tripsCar, pkm_all: pkmAll, pkm_car: pkmCar, bike_km: bikeKm,
    be_direct_g: beDirect, be_survey_g: beSurvey, pe_relocation_g: peReloc,
    er_official_direct_g: beDirect - peReloc, er_official_survey_g: beSurvey - peReloc,
    ir_factor: ir, distance_factor: f,
  };
  for (const lv of params.lca_levels) {
    const e = lv.per_trip_g * trips + lv.per_km_g * bikeKm;
    out[`e_lca_g__${lv.key}`] = e;
    out[`er_lca_direct_g__${lv.key}`] = beDirect - e;
    out[`er_lca_survey_g__${lv.key}`] = beSurvey - e;
  }
  const share = mask => (trips > 0 ? 100 * pairwiseSum(masked(dn, mask)) / trips : 0);
  out.share_car_candidates_pct = share(cand);
  out.share_car_base_pct = share(base.map(b => b === 'car'));
  out.share_walk_bike_pct = share(base.map(b => b === 'walk' || b === 'bike'));
  out.share_transit_pct = share(base.map(b => b === 'bus' || b === 'rail'));
  out.share_car_pkm_pct = pkmAll > 0 ? 100 * pkmCar / pkmAll : 0;
  // 손익분기 자가용 대체율(인km 기준): 순감축이 0이 되는 자가용 대체 비중
  const denom = pkmAll * params.ef_weighted_g_per_pkm * ir;
  out.breakeven_car_share_official_pct = denom > 0 ? 100 * peReloc / denom : 0;
  out.breakeven_car_share_lca_pct = denom > 0 ? 100 * out[`e_lca_g__${params.lca_base}`] / denom : 0;
  // 보조 비교 두 가지(본 산정에는 쓰지 않는다)
  const beBus = pairwiseSum(masked(pkm, base.map(b => b === 'bus'))) * params.tool18_bus_g_per_pkm;
  const beRail = pairwiseSum(masked(pkm, base.map(b => b === 'rail'))) * params.tool18_metro_g_per_pkm;
  out.be_tool18_aux_g = beDirect + (beBus + beRail) * ir;
  out.seoul_column_aux_g = bikeKm * params.seoul_column_g_per_km;
  return out;
}

// 표본 하루 값 → 자치구 연간 값, 비용, 톤당 비용, 처리량 상한
export function annualize(metrics, model, params, nStations, { bikePriceKrw = null } = {}) {
  const factor = model.population.weight_per_resident * params.weekdays_per_year;
  const toT = g => g * factor / 1e6;
  const price = bikePriceKrw ?? params.bike_price_krw.base;
  const cost = nStations * (params.station_opex_krw + params.bikes_per_station * price / params.bike_life_years);
  const lca = params.lca_base;
  const out = {
    delta_trips_per_year: metrics.delta_trips * factor,
    er_official_direct_t: toT(metrics.er_official_direct_g),
    er_official_survey_t: toT(metrics.er_official_survey_g),
    er_lca_direct_t: toT(metrics[`er_lca_direct_g__${lca}`]),
    er_lca_survey_t: toT(metrics[`er_lca_survey_g__${lca}`]),
    be_direct_t: toT(metrics.be_direct_g), be_survey_t: toT(metrics.be_survey_g),
    pe_relocation_t: toT(metrics.pe_relocation_g), e_lca_t: toT(metrics[`e_lca_g__${lca}`]),
    annual_cost_krw: cost,
  };
  for (const key of ['er_official_direct_t', 'er_official_survey_t', 'er_lca_direct_t', 'er_lca_survey_t']) {
    out[`cost_per_t__${key}`] = Number.isFinite(out[key]) && out[key] > 0 ? cost / out[key] : null;   // 순감축이 0 이하면 값을 내지 않는다
  }
  // 보조 점검: 신규 대여소의 대여·반납 합계가 기존 대여소 평균(평일)을 넘지 않는다고 볼 때의 축소 배수
  const perStation = params.ops_weekday_rentals / params.ops_stations;
  const capTrips = nStations * 2 * perStation;
  const scaled = metrics.delta_trips * model.population.weight_per_resident;
  out.throughput = {
    per_station: perStation, cap_trips_per_day: capTrips, induced_trips_per_day: scaled,
    induced_per_station_per_day: nStations > 0 ? scaled / nStations : 0,
    factor: scaled <= 0 ? 1 : Math.min(1, capTrips / scaled),
  };
  return out;
}

// 주민별 기여(g/일·표본 1명). 부트스트랩과 주민 카드에 쓴다. 공식 경계와 확장(기본) 경계.
export function residentContributions(dp, model, params) {
  const { dn, dSub, cand } = ingredients(dp, model, params, null);
  const ir = params.ir;
  const lv = params.lca_levels.find(l => l.key === params.lca_base);
  const n = dn.length;
  const beDirect = new Float64Array(n), beSurvey = new Float64Array(n), reloc = new Float64Array(n), eLca = new Float64Array(n), pkm = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    pkm[i] = dn[i] * dSub[i];
    beDirect[i] = cand[i] ? dn[i] * dSub[i] * params.ef_weighted_g_per_pkm * ir : 0;
    beSurvey[i] = dn[i] * dSub[i] * params.survey_g_per_pkm * ir;
    reloc[i] = dn[i] * params.reloc_g_per_trip;
    eLca[i] = dn[i] * lv.per_trip_g + dn[i] * dSub[i] * lv.per_km_g;
  }
  const diff = (a, b) => Float64Array.from(a, (x, i) => x - b[i]);
  return {
    delta_trips: Float64Array.from(dn), pkm, car_candidate: cand,
    be_direct_g: beDirect, be_survey_g: beSurvey, relocation_g: reloc, e_lca_g: eLca,
    er_official_direct_g: diff(beDirect, reloc), er_official_survey_g: diff(beSurvey, reloc),
    er_lca_direct_g: diff(beDirect, eLca), er_lca_survey_g: diff(beSurvey, eLca),
  };
}
