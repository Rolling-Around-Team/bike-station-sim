// "설치 후" 시나리오의 상태와 계산: 어떤 입지안을 놓을지(네 가지 AI 입지안 또는 내가 찍은 핀)와 그 결과.
//
// - 신규 대여소 수 K는 하나뿐이고, AI 입지안 네 가지(에이전트 합의안, 전략 A·B·C)에 똑같이 적용된다.
// - 내 배치안은 지도에 직접 찍은 핀(임의 좌표, 최대 10곳)이다. 핀을 N곳 찍으면 AI 합의안의 상위 N곳과 같은 곳수로 견준다.
// - 화면(DOM)에 기대지 않는다. 브라우저와 Node 시험이 같은 코드를 쓴다.
import { createEngine, selfTest, TT } from './engine/index.js';
import { createNegotiator, AGENTS, N_MIN, N_MAX, N_DEFAULT } from './engine/negotiation.js';
import { createReviewer } from './engine/review.js';
import { haversineM } from './engine/geo.js';
import { buildDay } from './world/day-builder.js';

export const K_MIN = N_MIN, K_MAX = N_MAX, K_DEFAULT = N_DEFAULT;
export const K_QUICK = [3, 5, 10];
export const PIN_MAX = 10;
export const NEW_STATION_COLOR = '#b0126f';

export const PLAN_INFO = {
  consensus: { key: 'consensus', label: 'AI 에이전트 합의안', short: 'AI 합의안', title: '네 에이전트의 협상 결과', color: '#6250d6', note: '탄소감축·교통복지·예산효율 에이전트가 다투고 정책조정 에이전트가 확정한 입지입니다.' },
  A: { key: 'A', label: '전략 A', short: '전략 A', title: '기존 입지 기준', color: '#eb6834', note: '대중교통 거점 가운데 기존 대여소와 500m 이상 떨어진 곳을 상권·업무 시설이 많은 순으로 고릅니다.' },
  B: { key: 'B', label: '전략 B', short: '전략 B', title: '총 이용량 극대화', color: '#2a78d6', note: '주민 표본의 따릉이 통행 증가가 가장 큰 조합입니다.' },
  C: { key: 'C', label: '전략 C', short: '전략 C', title: '승용차 대체 순감축 극대화', color: '#1baf7a', note: '공식 경계 순감축(모형 직접 산출)이 가장 큰 조합입니다.' },
  pins: { key: 'pins', label: '내 배치안', short: '내 배치안', title: '지도에 직접 찍은 핀', color: NEW_STATION_COLOR, note: '지도에 직접 찍은 자리입니다.' },
  carbon: { key: 'carbon', label: '탄소감축 단독안', short: '탄소 단독안', title: '탄소감축 잣대만으로 고른 안', color: AGENTS.carbon.color, note: '탄소감축 에이전트가 자기 잣대만으로 고른 입지입니다.' },
  welfare: { key: 'welfare', label: '교통복지 단독안', short: '복지 단독안', title: '교통복지 잣대만으로 고른 안', color: AGENTS.welfare.color, note: '교통복지 에이전트가 자기 잣대만으로 고른 입지입니다.' },
  budget: { key: 'budget', label: '예산효율 단독안', short: '예산 단독안', title: '예산효율 잣대만으로 고른 안', color: AGENTS.budget.color, note: '예산효율 에이전트가 자기 잣대만으로 고른 입지입니다.' },
};
export const AI_PLANS = ['consensus', 'A', 'B', 'C'];          // 같은 K로 나란히 견주는 네 가지
const SOLO_PLANS = ['carbon', 'welfare', 'budget'];

// 재생(2D·3D)에서 따릉이로 이동시켜 보여 줄 주민을 고르는 규칙.
// 모형의 결과는 확률이라 주민 100명 가운데 "누가 바꾼다"로 떨어지지 않는다(기대 전환은 보통 1명 미만이다).
// 그래서 확률이 뚜렷이 오른 주민을 따릉이로 이동시켜, 새 대여소가 누구의 어떤 이동을 바꾸는지를 보여 준다.
// 수치(이용 건수·순감축)는 이 표시와 무관하게 확률로 계산한다.
export const RIDER_MIN_DP = 0.01;      // 확률 증가 1%p 이상
export const RIDER_MAX = 12;
const RIDER_FLOOR = 3;                 // 1%p를 넘는 주민이 적어도, 가장 크게 오른 3명까지는 보여 준다

const clampK = k => Math.min(K_MAX, Math.max(K_MIN, Math.round(Number(k)) || K_DEFAULT));

export function createScenario({ district, params, negotiation = {}, review = {}, k = K_DEFAULT, onChange = null }) {
  const engine = createEngine(district, params);
  const negotiator = createNegotiator(engine, district, negotiation);
  const reviewer = createReviewer(engine, district, review);
  const C = district.candidates.length;
  const stationById = new Map(district.stations.map(s => [s.id, s]));
  const stored = district.summary?.strategies ?? {};
  const weight = engine.model.population.weight_per_resident;

  const state = { plan: 'consensus', k: clampK(k), pins: [], seq: 0 };
  let result = null, days = null;
  // 설치 전 하루는 입지안과 무관하므로 한 번만 만든다(기존 대여소 전부를 세운다)
  const existingStations = district.stations.map(s => ({ id: s.id, name: s.name, lon: s.lon, lat: s.lat, isNew: false }));
  const asisDay = buildDay(district, { stations: existingStations, label: 'asis' });

  // --- 입지안별 후보지 ------------------------------------------------------------------------
  // 전략 A·B·C: 자료에 미리 계산한 것이 K곳 그대로 있으면 그것을, 없거나 모자라면 화면에서 같은 규칙으로 고르고 K곳을 채운다.
  const computed = new Map();
  function strategyIds(key, kk) {
    const have = stored[key]?.[String(kk)];
    if (have && have.length === kk) return have;
    const id = `${key}:${kk}`;
    if (!computed.has(id)) computed.set(id, negotiator.strategy(key, kk, { fill: true }));
    return computed.get(id);
  }
  function planIds(key, kk = state.k) {
    if (key === 'pins') return [];
    if (key === 'consensus') return negotiator.negotiate(kk).consensus.ids;
    if (SOLO_PLANS.includes(key)) return negotiator.negotiate(kk).plans[key].ids;
    return strategyIds(key, kk);
  }

  // --- 핀 -------------------------------------------------------------------------------------
  const pinPoints = () => state.pins.map(p => ({ lon: p.lon, lat: p.lat }));
  const pinsKey = () => state.pins.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  let reviewCache = { key: null, value: [] }, mineCache = { key: null, value: null };
  function reviews() {
    const key = pinsKey();
    if (reviewCache.key !== key) reviewCache = { key, value: reviewer.review(state.pins.map(p => ({ lon: p.lon, lat: p.lat, place: p.place }))).map((r, i) => ({ ...r, id: state.pins[i].id })) };
    return reviewCache.value;
  }
  // 내 배치안(핀 전체)의 계산 결과. 지금 지도에 적용된 안이 내 배치안이면 result와 같은 객체다.
  function mine() {
    const key = pinsKey();
    if (mineCache.key !== key) mineCache = { key, value: state.pins.length ? engine.evaluate([], { extra: pinPoints(), bootstrap: true }) : null };
    return mineCache.value;
  }
  // AI 합의안의 상위 n곳: 네 에이전트가 n곳으로 협상한 합의안을 설치 권고 순서로 늘어놓은 것이다.
  // (n이 협상할 수 있는 곳수 범위를 벗어나면 가장 가까운 곳수의 합의안에서 앞쪽 n곳을 쓴다.)
  const topCache = new Map();
  function aiTop(n) {
    const count = Math.max(1, Math.min(PIN_MAX, Math.round(n)));
    if (!topCache.has(count)) {
      const base = negotiator.negotiate(clampK(count));
      const ids = base.consensus.order.slice(0, count);
      topCache.set(count, { n: count, from_k: base.n, ids, labels: ids.map(id => base.labelOf(id)), result: engine.evaluate(ids, { bootstrap: false }) });
    }
    return topCache.get(count);
  }

  // --- 같은 K에서 입지안별 수치(비교표용). 부트스트랩 없이 빠르게 ----------------------------------------
  const planCache = new Map();
  function evaluatePlan(key, kk = state.k) {
    if (key === 'pins') return mine() ?? engine.evaluate([], { bootstrap: false });
    const id = `${key}:${kk}`;
    if (!planCache.has(id)) planCache.set(id, engine.evaluate(planIds(key, kk), { bootstrap: false }));
    return planCache.get(id);
  }

  // --- 하루 기록(재생용) -----------------------------------------------------------------------
  // 주민 i가 설치 후 쓰게 될 가장 가까운 대여소(집 쪽·목적지 쪽)
  function nearestStations(i) {
    const r = district.residents[i];
    const pick = (index, existingId) => {
      if (index >= C) { const p = pinViews()[index - C]; return p ? { id: p.id, name: p.label, lon: p.lon, lat: p.lat, isNew: true } : null; }
      if (index >= 0) { const c = district.candidates[index]; return { id: c.id, name: c.name, lon: c.lon, lat: c.lat, isNew: true }; }
      const s = stationById.get(existingId);
      return s ? { id: s.id, name: s.name, lon: s.lon, lat: s.lat, isNew: false } : null;
    };
    return { home: pick(result.dist.hi[i], r.nearest_home_station), place: pick(result.dist.gi[i], r.nearest_place_station) };
  }

  // 지도에 붙는 번호. AI 에이전트 합의안은 협상 탭의 설치 권고 순서와 같은 번호를 쓰고,
  // 다른 입지안은 입지안에 적힌 순서 그대로다.
  function siteOrder() {
    const ids = state.plan === 'consensus' ? negotiator.negotiate(state.k).consensus.order : result.ids;
    return new Map(ids.map((id, k) => [id, k + 1]));
  }
  function newStations() {
    if (state.plan === 'pins') return pinViews().map(p => ({ id: p.id, name: p.label, lon: p.lon, lat: p.lat, isNew: true, order: p.order, pin: true }));
    const rank = siteOrder();
    return result.ids
      .map((id, k) => { const c = district.candidateById.get(id); return { id: c.id, name: c.name, lon: c.lon, lat: c.lat, isNew: true, order: rank.get(id) ?? k + 1, pin: false }; })
      .sort((a, b) => a.order - b.order);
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
    const stations = newStations();
    days = {
      asis: asisDay,
      tobe: stations.length ? buildDay(district, { sharedBikeRiders: riders, stations: [...stations, ...existingStations], label: 'tobe' }) : null,
      riders: riderInfo,
      improvedCount: improved.length,
      expectedSwitchersPerDay: result.dp.reduce((a, b) => a + b, 0),
    };
  }

  let views = null;
  function pinViews() {
    if (!views) views = state.pins.map((p, k) => ({ id: p.id, order: k + 1, lon: p.lon, lat: p.lat, place: p.place, label: reviewer.labelOf(p.place, k + 1) }));
    return views;
  }

  function recompute(reason) {
    views = null;
    result = state.plan === 'pins'
      ? (mine() ?? engine.evaluate([], { bootstrap: true }))
      : engine.evaluate(planIds(state.plan), { bootstrap: true });
    rebuildDays();
    onChange?.(reason);
  }

  function setPlan(key) {
    if (!PLAN_INFO[key]) return false;
    if (key === state.plan) return true;
    state.plan = key;
    recompute('plan');
    return true;
  }
  function setK(next) {
    const kk = clampK(next);
    if (kk === state.k) return;
    state.k = kk;
    recompute('k');
  }

  /** 핀을 놓는다. @returns {ok, pin?, reason?: 'outside' | 'full' | 'same'} */
  function addPin(lon, lat) {
    if (state.pins.length >= PIN_MAX) return { ok: false, reason: 'full' };
    const place = reviewer.locate(lon, lat);
    if (!place.inside) return { ok: false, reason: 'outside' };
    if (state.pins.some(p => haversineM(p.lat, p.lon, lat, lon) < 5)) return { ok: false, reason: 'same' };
    const pin = { id: `pin-${++state.seq}`, lon, lat, place };
    state.pins = [...state.pins, pin];
    state.plan = 'pins';
    recompute('pins');
    return { ok: true, pin };
  }
  function movePin(id, lon, lat) {
    const k = state.pins.findIndex(p => p.id === id);
    if (k < 0) return { ok: false, reason: 'missing' };
    const place = reviewer.locate(lon, lat);
    if (!place.inside) return { ok: false, reason: 'outside' };
    state.pins = state.pins.map((p, j) => (j === k ? { ...p, lon, lat, place } : p));
    recompute('pins');
    return { ok: true, pin: state.pins[k] };
  }
  function removePin(id) {
    if (!state.pins.some(p => p.id === id)) return;
    state.pins = state.pins.filter(p => p.id !== id);
    recompute('pins');
  }
  function clearPins() {
    if (!state.pins.length) return;
    state.pins = [];
    recompute('pins');
  }
  // 주소로 넘겨받은 핀 묶음을 한꺼번에 놓는다(경계 밖·초과분은 버린다)
  function setPins(points) {
    const next = [];
    for (const p of points) {
      if (next.length >= PIN_MAX) break;
      const lon = Number(p.lon), lat = Number(p.lat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const place = reviewer.locate(lon, lat);
      if (place.inside) next.push({ id: `pin-${++state.seq}`, lon, lat, place });
    }
    state.pins = next;
    if (next.length) state.plan = 'pins';
    recompute('pins');
  }

  recompute('init');

  return {
    engine, negotiator, reviewer,
    get plan() { return state.plan; },
    get planInfo() { return PLAN_INFO[state.plan]; },
    get k() { return state.k; },
    get ids() { return result.ids; },                       // 지금 적용된 입지안의 후보지(내 배치안이면 빈 배열)
    get count() { return result.n_stations; },              // 지금 적용된 입지안의 신규 대여소 수
    get result() { return result; },
    get days() { return days; },
    get asis() { return engine.asis; },
    get pins() { return pinViews(); },
    get reviews() { return reviews(); },
    get mine() { return mine(); },
    get negotiation() { return negotiator.negotiate(state.k); },
    get newStations() { return newStations(); },
    orderOf: id => (state.plan === 'pins' ? 0 : siteOrder().get(id) ?? 0),
    precomputedStrategies: Object.keys(stored).length > 0,
    planIds, evaluatePlan, aiTop,
    setPlan, setK, addPin, movePin, removePin, clearPins, setPins,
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
