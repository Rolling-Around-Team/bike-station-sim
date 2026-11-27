// "설치 후" 시나리오의 상태: 어떤 후보지를 신규 대여소로 고를지와 그 계산 결과.
// 입지안은 세 가지 길로 정해진다: 미리 계산한 전략(A·B·C)과 K, 지도에서 직접 고르기, 에이전트 합의안.
import { createEngine, selfTest, TT } from './engine/index.js';
import { buildDay } from './world/day-builder.js';

export const STRATEGY_INFO = {
  A: { label: '전략 A', title: '기존 입지 기준', color: '#eb6834', note: '대중교통 거점 가운데 기존 대여소와 500m 이상 떨어진 곳을 상권·업무 시설이 많은 순으로' },
  B: { label: '전략 B', title: '총 이용량 극대화', color: '#2a78d6', note: '주민 표본의 따릉이 통행 증가가 가장 큰 조합' },
  C: { label: '전략 C', title: '승용차 대체 순감축 극대화', color: '#1baf7a', note: '공식 경계 순감축(모형 직접 산출)이 가장 큰 조합' },
};
export const K_MIN = 3, K_MAX = 15;
// 재생(2D·3D)에서 따릉이로 이동시켜 보여 줄 주민을 고르는 규칙.
// 모형의 결과는 확률이라 주민 100명 가운데 "누가 바꾼다"로 떨어지지 않는다(기대 전환은 보통 1명 미만이다).
// 그래서 확률이 뚜렷이 오른 주민을 따릉이로 이동시켜, 새 대여소가 누구의 어떤 이동을 바꾸는지를 보여 준다.
// 수치(이용 건수·순감축)는 이 표시와 무관하게 확률로 계산한다.
export const RIDER_MIN_DP = 0.01;      // 확률 증가 1%p 이상
export const RIDER_MAX = 12;
const RIDER_FLOOR = 3;                 // 1%p를 넘는 주민이 적어도, 가장 크게 오른 3명까지는 보여 준다

export function createScenario({ district, params, onChange, strategyFallback = null }) {
  const engine = createEngine(district, params);
  const stationById = new Map(district.stations.map(s => [s.id, s]));
  const strategies = district.summary?.strategies ?? {};
  let source = { type: 'none' };
  let ids = [];
  let result = engine.evaluate([]);
  let days = null;
  // 설치 전 하루는 입지안과 무관하므로 한 번만 만든다(기존 대여소 전부를 세운다)
  const existingStations = district.stations.map(s => ({ id: s.id, name: s.name, lon: s.lon, lat: s.lat, isNew: false }));
  const asisDay = buildDay(district, { stations: existingStations, label: 'asis' });
  const weight = engine.model.population.weight_per_resident;

  // 자료에 미리 계산한 전략이 있으면 그것을, 없으면 화면에서 같은 규칙으로 고른 것을 쓴다
  const computed = new Map();
  const strategyIds = (key, k) => {
    const stored = strategies[key]?.[String(k)];
    if (stored) return stored;
    const id = `${key}:${k}`;
    if (!computed.has(id)) computed.set(id, strategyFallback?.(key, k) ?? []);
    return computed.get(id);
  };

  // 주민 i가 설치 후 쓰게 될 가장 가까운 대여소(집 쪽·목적지 쪽)
  function nearestStations(i) {
    const r = district.residents[i];
    const pick = (cIndex, existingId) => {
      if (cIndex >= 0) { const c = district.candidates[cIndex]; return { id: c.id, name: c.name, lon: c.lon, lat: c.lat, isNew: true }; }
      const s = stationById.get(existingId);
      return s ? { id: s.id, name: s.name, lon: s.lon, lat: s.lat, isNew: false } : null;
    };
    return { home: pick(result.dist.hi[i], r.nearest_home_station), place: pick(result.dist.gi[i], r.nearest_place_station) };
  }

  function rebuildDays() {
    // 접근이 좋아진 주민(확률 증가 순)
    const improved = [...result.dp.keys()].filter(i => result.dp[i] > 0).sort((a, b) => result.dp[b] - result.dp[a]);
    const riders = new Map(), riderInfo = [];
    for (const i of improved) {
      if (riders.size >= RIDER_MAX) break;
      if (result.dp[i] < RIDER_MIN_DP && riders.size >= RIDER_FLOOR) break;
      const st = nearestStations(i);
      if (!st.home || !st.place || st.home.id === st.place.id) continue;        // 빌린 곳에 그대로 반납하는 이동은 그리지 않는다
      const r = district.residents[i];
      riders.set(r.id, st);
      riderInfo.push({
        id: r.id, dp: result.dp[i], pBefore: engine.asis.pTT[i], pAfter: result.pTT[i], depart: r.depart, returnDepart: r.return_depart,
        baseAlt: r.base_alt, baselineMode: r.baseline_mode, directCar: Boolean(r.direct_car), placeName: r.place_name,
        homeStation: st.home, placeStation: st.place,
        represented: result.dp[i] * weight,          // 이 주민이 대표하는 실제 주민 가운데 따릉이로 바꿀 것으로 기대되는 수
      });
    }
    const newStations = ids.map(id => { const c = district.candidateById.get(id); return { id: c.id, name: c.name, lon: c.lon, lat: c.lat, isNew: true }; });
    days = {
      asis: asisDay,
      tobe: ids.length ? buildDay(district, { sharedBikeRiders: riders, stations: [...newStations, ...existingStations], label: 'tobe' }) : null,
      riders: riderInfo,
      exampleRiders: riderInfo.map(x => x.id),
      improvedCount: improved.length,
      expectedSwitchersPerDay: result.dp.reduce((a, b) => a + b, 0),
    };
  }

  function apply(nextIds, nextSource) {
    ids = [...new Set(nextIds)];
    source = nextSource;
    result = engine.evaluate(ids);
    rebuildDays();
    onChange?.();
  }

  rebuildDays();

  return {
    engine,
    get ids() { return ids; },
    get source() { return source; },
    get result() { return result; },
    get days() { return days; },
    get asis() { return engine.asis; },
    strategyIds,
    hasStrategies: Object.keys(strategies).length > 0 || Boolean(strategyFallback),
    precomputedStrategies: Object.keys(strategies).length > 0,
    setStrategy(key, k) { apply(strategyIds(key, k), { type: 'strategy', key, k }); },
    setCustom(nextIds, label = '직접 선택') { apply(nextIds, { type: 'custom', label }); },
    setAgents(nextIds, meta = {}) { apply(nextIds, { type: 'agents', ...meta }); },
    // 합의안('agents')·단독안('solo')처럼 이름이 붙은 입지안을 적용한다
    setPlan(nextIds, nextSource) { apply(nextIds, nextSource); },
    toggle(id) {
      const next = ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
      apply(next, { type: 'custom', label: '직접 선택' });
    },
    clear() { apply([], { type: 'none' }); },
    // 같은 K에서 전략별 수치(비교표용). 부트스트랩 없이 빠르게.
    evaluateStrategy(key, k) { return engine.evaluate(strategyIds(key, k), { bootstrap: false }); },
    evaluateIds(list, bootstrap = false) { return engine.evaluate(list, { bootstrap }); },
    residentDetail(residentId) {
      const i = district.residents.findIndex(r => r.id === residentId);
      if (i < 0) return null;
      const r = district.residents[i];
      const st = nearestStations(i);
      return {
        index: i, resident: r, pAsis: engine.asis.P[i], pPost: result.P[i], dp: result.dp[i],
        h0: engine.model.h0[i], g0: engine.model.g0[i], h: result.dist.h[i], g: result.dist.g[i],
        stations: st, slope: engine.model.slope[i],
        deltaTripsPerDay: result.contrib.delta_trips[i],
        erOfficialDirectG: result.contrib.er_official_direct_g[i], erOfficialSurveyG: result.contrib.er_official_survey_g[i],
      };
    },
    selfTest: () => selfTest(engine, district),
    TT,
  };
}
