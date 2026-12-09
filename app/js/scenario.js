// "설치 후" 시나리오의 상태와 계산.
//
// - 목표 대여소 수 K(1~10)는 하나뿐이다. 내가 찍은 핀 M곳과, 나머지 K − M곳의 AI 맞춤 추천으로 채운다.
// - AI 맞춤 추천은 "기존 대여소 + 내 핀 M곳"이 이미 놓였다는 전제로 네 에이전트가 협상한 결과다(engine/negotiation.js).
//   핀이 바뀌면 추천도 그 전제에서 다시 도출한다.
// - 지도와 수치에 반영되는 신규 대여소는 내 핀 전부와, 켜 둔(ON) 추천이다.
//     핀이 없을 때는 추천이 모두 켜진 채 시작하고, 첫 핀을 찍으면 추천은 꺼진 채 제시된다(골라서 켜거나 한꺼번에 켠다).
// - 화면(DOM)에 기대지 않는다. 브라우저와 Node 시험이 같은 코드를 쓴다.
import { createEngine, selfTest, TT } from './engine/index.js';
import { createNegotiator, N_MIN, N_MAX, N_DEFAULT } from './engine/negotiation.js';
import { createReviewer } from './engine/review.js';
import { keyIssues, jointReview } from './engine/briefing.js';
import { haversineM } from './engine/geo.js';
import { buildDay } from './world/day-builder.js';

export const K_MIN = N_MIN, K_MAX = N_MAX, K_DEFAULT = N_DEFAULT;
export const PIN_MAX = K_MAX;                // 핀도 목표 수(최대 10곳)를 넘지 못한다
export const PIN_COLOR = '#b0126f';          // 내가 찍은 핀
export const REC_COLOR = '#6250d6';          // AI 맞춤 추천

// 재생(2D·3D)에서 따릉이로 이동시켜 보여 줄 주민을 고르는 규칙.
// 모형의 결과는 확률이라 주민 100명 가운데 "누가 바꾼다"로 떨어지지 않는다(기대 전환은 보통 1명 미만이다).
// 그래서 확률이 뚜렷이 오른 주민을 따릉이로 이동시켜, 새 대여소가 누구의 어떤 이동을 바꾸는지를 보여 준다.
// 수치(이용 건수·순감축)는 이 표시와 무관하게 확률로 계산한다.
export const RIDER_MIN_DP = 0.01;      // 확률 증가 1%p 이상
export const RIDER_MAX = 12;
const RIDER_FLOOR = 3;                 // 1%p를 넘는 주민이 적어도, 가장 크게 오른 3명까지는 보여 준다

export function createScenario({ district, params, negotiation = {}, review = {}, k = K_DEFAULT, defaultK = K_DEFAULT, onChange = null }) {
  const engine = createEngine(district, params);
  const negotiator = createNegotiator(engine, district, negotiation);
  const reviewer = createReviewer(engine, district, review);
  const C = district.candidates.length;
  const stationById = new Map(district.stations.map(s => [s.id, s]));
  const weight = engine.model.population.weight_per_resident;
  // 숫자가 아니면(빈칸 등) fallback, 숫자면 1~10으로 맞춘다
  const clampK = (v, fallback = K_DEFAULT) => {
    const n = v === '' || v === null || v === undefined ? NaN : Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(K_MAX, Math.max(K_MIN, n)) : fallback;
  };

  // mode: 추천을 어떻게 켜 둘지. 'all' 전부, 'none' 전부 끔, 'custom' 고른 것만(on)
  const state = { k: clampK(k, clampK(defaultK)), pins: [], on: new Set(), mode: 'all', seq: 0 };
  let result = null, days = null, nego = null;
  // 설치 전 하루는 배치와 무관하므로 한 번만 만든다(기존 대여소 전부를 세운다)
  const existingStations = district.stations.map(s => ({ id: s.id, name: s.name, lon: s.lon, lat: s.lat, isNew: false }));
  const asisDay = buildDay(district, { stations: existingStations, label: 'asis' });

  // --- 핀 -------------------------------------------------------------------------------------
  const pinPoints = () => state.pins.map(p => ({ lon: p.lon, lat: p.lat }));
  const pinsKey = () => state.pins.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  let views = null;
  function pinViews() {
    if (!views) views = state.pins.map((p, i) => ({ id: p.id, order: i + 1, lon: p.lon, lat: p.lat, place: p.place, label: reviewer.labelOf(p.place, i + 1) }));
    return views;
  }
  let reviewCache = { key: null, value: [] };
  function reviews() {
    const key = pinsKey();
    if (reviewCache.key !== key) reviewCache = { key, value: reviewer.review(state.pins.map(p => ({ lon: p.lon, lat: p.lat, place: p.place }))).map((r, i) => ({ ...r, id: state.pins[i].id })) };
    return reviewCache.value;
  }

  // --- 나머지 K − M곳의 AI 맞춤 추천 -------------------------------------------------------------
  const recSites = () => nego?.consensus.sites ?? [];                 // 설치 권고 순서(카드 · 지도 번호가 이 순서다)
  const recIds = () => nego?.consensus.order ?? [];
  const onIds = () => recIds().filter(id => state.on.has(id));

  // --- 탭 2의 대화: 추천을 도출한 설득 과정, 또는(핀으로 다 채웠으면) 합동 총평 ---------------------------
  let talkCache = { key: null, issues: null, joint: null };
  function talk() {
    const key = `${state.k}|${pinsKey()}`;
    if (talkCache.key !== key) {
      talkCache = { key, issues: nego ? keyIssues(nego) : null,
        // 추천이 없으면 지금의 결과(result)가 곧 "기존 + 내 핀"의 값이다
        joint: !nego && state.pins.length ? jointReview({ negotiator, pins: pinViews(), reviews: reviews(), interval: result.interval ?? null, criteria: reviewer.criteria }) : null };
    }
    return talkCache;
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

  // 지금 놓인 신규 대여소: 내 핀 전부 + 켜 둔 추천. 번호는 핀은 찍은 순서, 추천은 설치 권고 순서다.
  function newStations() {
    const pins = pinViews().map(p => ({ id: p.id, name: p.label, lon: p.lon, lat: p.lat, isNew: true, order: p.order, pin: true }));
    const recs = recSites().filter(s => state.on.has(s.id)).map(s => { const c = district.candidateById.get(s.id); return { id: c.id, name: c.name, lon: c.lon, lat: c.lat, isNew: true, order: s.order, pin: false }; });
    return [...pins, ...recs];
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

  function recompute(reason) {
    views = null;
    const n = state.k - state.pins.length;
    nego = n > 0 ? negotiator.negotiate(n, { fixed: pinPoints() }) : null;
    const ids = recIds();
    if (state.mode === 'all') state.on = new Set(ids);
    else if (state.mode === 'none') state.on = new Set();
    else {
      state.on = new Set(ids.filter(id => state.on.has(id)));        // 추천이 바뀌어도 그대로 남은 곳은 켠 채로 둔다
      state.mode = ids.length && state.on.size === ids.length ? 'all' : state.on.size === 0 ? 'none' : 'custom';
    }
    result = engine.evaluate(onIds(), { extra: pinPoints(), bootstrap: true });
    rebuildDays();
    onChange?.(reason);
  }

  /** 목표 대여소 수. 내 핀 수보다 작게는 줄일 수 없다. @returns 바뀌었으면 true */
  function setK(next) {
    const kk = Math.max(clampK(next, state.k), state.pins.length);
    if (kk === state.k) return false;
    state.k = kk;
    recompute('k');
    return true;
  }
  /** 처음 상태로: 핀 없음, 목표 기본값, 추천 전부 켬 */
  function reset() {
    state.pins = []; state.k = clampK(defaultK); state.mode = 'all';
    recompute('reset');
  }
  /** 추천 한 곳을 켜거나 끈다. @returns {ok, on} */
  function toggleRec(id, on = !state.on.has(id)) {
    if (!recIds().includes(id)) return { ok: false, on: false };
    const next = new Set(state.on);
    if (on) next.add(id); else next.delete(id);
    state.on = next; state.mode = 'custom';
    recompute('recs');
    return { ok: true, on };
  }
  function setAllRecs(on) {
    state.mode = on ? 'all' : 'none';
    recompute('recs');
  }

  /** 핀을 놓는다. 목표를 다 채운 뒤 하나 더 찍으면 목표가 따라 늘어난다. @returns {ok, pin?, reason?: 'outside' | 'full' | 'same'} */
  function addPin(lon, lat) {
    if (state.pins.length >= PIN_MAX) return { ok: false, reason: 'full' };
    const place = reviewer.locate(lon, lat);
    if (!place.inside) return { ok: false, reason: 'outside' };
    if (state.pins.some(p => haversineM(p.lat, p.lon, lat, lon) < 5)) return { ok: false, reason: 'same' };
    const pin = { id: `pin-${++state.seq}`, lon, lat, place };
    if (!state.pins.length) state.mode = 'none';               // 첫 핀: 이제부터는 내 핀이 기준이고 추천은 꺼진 채 제시한다
    state.pins = [...state.pins, pin];
    if (state.pins.length > state.k) state.k = state.pins.length;
    recompute('pins');
    return { ok: true, pin };
  }
  function movePin(id, lon, lat) {
    const i = state.pins.findIndex(p => p.id === id);
    if (i < 0) return { ok: false, reason: 'missing' };
    const place = reviewer.locate(lon, lat);
    if (!place.inside) return { ok: false, reason: 'outside' };
    state.pins = state.pins.map((p, j) => (j === i ? { ...p, lon, lat, place } : p));
    recompute('pins');
    return { ok: true, pin: state.pins[i] };
  }
  function removePin(id) {
    if (!state.pins.some(p => p.id === id)) return;
    state.pins = state.pins.filter(p => p.id !== id);
    if (!state.pins.length) state.mode = 'all';                // 핀이 다 없어지면 처음처럼 추천을 모두 켠다
    recompute('pins');
  }
  function clearPins() {
    if (!state.pins.length) return;
    state.pins = []; state.mode = 'all';
    recompute('pins');
  }
  // 주소로 넘겨받은 핀 묶음을 한꺼번에 놓는다(경계 밖·초과분은 버린다). recsOn: 나머지 추천을 켠 채로 둘지
  function setPins(points, { recsOn = false } = {}) {
    const next = [];
    for (const p of points) {
      if (next.length >= PIN_MAX) break;
      const lon = Number(p.lon), lat = Number(p.lat);
      if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
      const place = reviewer.locate(lon, lat);
      if (place.inside) next.push({ id: `pin-${++state.seq}`, lon, lat, place });
    }
    state.pins = next;
    if (next.length > state.k) state.k = next.length;
    state.mode = !next.length || recsOn ? 'all' : 'none';
    recompute('pins');
  }

  recompute('init');

  return {
    engine, negotiator, reviewer,
    get k() { return state.k; },                            // 목표 대여소 수
    get remaining() { return state.k - state.pins.length; },   // AI가 채울 곳수(K − M)
    get count() { return result.n_stations; },              // 지금 놓인 신규 대여소 수(내 핀 + 켜 둔 추천)
    get ids() { return result.ids; },                       // 켜 둔 추천의 후보지 id
    get result() { return result; },
    get days() { return days; },
    get asis() { return engine.asis; },
    get pins() { return pinViews(); },
    get reviews() { return reviews(); },
    get recs() { return recSites().map(s => ({ ...s, on: state.on.has(s.id) })); },
    get allOn() { const ids = recIds(); return ids.length > 0 && state.on.size === ids.length; },
    get negotiation() { return nego; },                     // 나머지 추천을 도출한 협상(핀으로 다 채웠으면 null)
    get issues() { return talk().issues; },
    get joint() { return talk().joint; },
    get newStations() { return newStations(); },
    orderOf: id => recSites().find(s => s.id === id)?.order ?? 0,
    setK, reset, toggleRec, setAllRecs, addPin, movePin, removePin, clearPins, setPins,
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
