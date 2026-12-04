// 보정된 다항 로짓 수단선택 모형(4편)의 브라우저 계산부.
//
// 대안 7개: 걷기, 개인 자전거, 따릉이(tt), 승용차, 버스, 지하철, 택시.
// 주민별 효용 U는 파이썬에서 보정까지 끝낸 값을 그대로 받는다(시간·비용·개인 특성·기저율 항·보정 상수의 합).
// 신규 대여소가 바꾸는 것은 따릉이 효용의 접근 도보시간 항 하나다.
//
//   U_tt(a) = U_tt(a0) + β_시간 × 접근가중(1.84) × 도보 분/m(0.016) × (a − a0)
//   P(대안) = exp(U_대안) / Σ exp(U)            (선택할 수 없는 대안은 뺀다)
//
//   a  = 집에서 가장 가까운 대여소까지 거리 + 목적지에서 가장 가까운 대여소까지 거리(직선, m)
//   a0 = 설치 전의 a
import { distanceMatrix } from './geo.js';

export const ALTS = ['walk', 'bike', 'tt', 'car', 'bus', 'rail', 'taxi'];
export const TT = 2;
export const ALT_LABEL = { walk: '걷기', bike: '개인 자전거', tt: '따릉이', car: '승용차', bus: '버스', rail: '지하철', taxi: '택시' };

// step4_model.probabilities의 한 행: 최댓값을 빼고 지수를 취해 왼쪽부터 더한다. null은 선택 불가.
export function softmax(U) {
  let mx = -Infinity;
  for (const u of U) if (u !== null && u > mx) mx = u;
  const ex = U.map(u => (u === null ? 0 : Math.exp(u - mx)));
  let sum = 0;
  for (const e of ex) sum += e;
  return ex.map(e => e / sum);
}

export function createModel(district) {
  const meta = district.model;
  if (!meta) throw new Error('주민 자료에 모형 정보(model)가 없습니다');
  const weight = meta.access_weight, minPerM = meta.walk_access_min_per_m;
  const residents = district.residents;
  const n = residents.length;
  const candidates = district.candidates;

  // 거리 행렬: 집·목적지 × 후보지(하버사인, 3자리). 설치 전 최근접 거리는 자료에 있으면 그 값을, 없으면 기존 대여소에서 계산한다.
  const Dh = distanceMatrix(residents.map(r => r.home), candidates);
  const Dp = distanceMatrix(residents.map(r => r.place), candidates);
  const nearestExisting = (point) => {
    let best = Infinity;
    const row = distanceMatrix([point], district.stations);
    for (const d of row) if (d < best) best = d;
    return best;
  };
  const h0 = new Float64Array(n), g0 = new Float64Array(n);
  const computed = { h: new Float64Array(n), g: new Float64Array(n) };
  residents.forEach((r, i) => {
    computed.h[i] = district.stations.length ? nearestExisting(r.home) : Infinity;
    computed.g[i] = district.stations.length ? nearestExisting(r.place) : Infinity;
    h0[i] = Number.isFinite(r.h0) ? r.h0 : computed.h[i];
    g0[i] = Number.isFinite(r.g0) ? r.g0 : computed.g[i];
  });

  const slope = residents.map(r => (r.model ? meta.beta_time_per_min[r.model_type] * weight * minPerM : 0));   // 효용 / 접근거리 1m

  // 주민 i의 대안별 확률. a = 접근·이탈 거리 합(m)
  function probabilities(i, a) {
    const r = residents[i];
    if (!r.model) return [0, 0, 0, 0, 0, 0, 0];           // 수단 고정 주민(트럭 등)
    const U = r.U.slice();
    U[TT] = r.U[TT] + slope[i] * (a - (h0[i] + g0[i]));
    return softmax(U);
  }

  // 신규 대여소 집합(후보 번호 배열, 선택 순서)을 더한 뒤의 최근접 거리. 엄격히 더 가까울 때만 바꾼다.
  // extra: 후보지 목록에 없는 임의 좌표 [{lon, lat}] (지도에 직접 찍은 핀). 번호는 후보지 수 C부터 이어 붙인다(hi·gi 값이 C + k).
  // 거리는 후보지와 같은 하버사인·같은 반올림으로 그때그때 구한다. extra가 비어 있으면 결과가 이전과 완전히 같다.
  const homes = residents.map(r => r.home), places = residents.map(r => r.place);
  function postDistances(selection, extra = []) {
    const h = Float64Array.from(h0), g = Float64Array.from(g0);
    const hi = new Int32Array(n).fill(-1), gi = new Int32Array(n).fill(-1);
    const C = candidates.length;
    for (const c of selection) {
      for (let i = 0; i < n; i++) {
        const dh = Dh[i * C + c];
        if (dh < h[i]) { h[i] = dh; hi[i] = c; }
        const dp = Dp[i * C + c];
        if (dp < g[i]) { g[i] = dp; gi[i] = c; }
      }
    }
    if (extra.length) {
      const E = extra.length, Eh = distanceMatrix(homes, extra), Ep = distanceMatrix(places, extra);
      for (let k = 0; k < E; k++) {
        for (let i = 0; i < n; i++) {
          const dh = Eh[i * E + k];
          if (dh < h[i]) { h[i] = dh; hi[i] = C + k; }
          const dp = Ep[i * E + k];
          if (dp < g[i]) { g[i] = dp; gi[i] = C + k; }
        }
      }
    }
    return { h, g, hi, gi };
  }

  const asis = residents.map((r, i) => probabilities(i, h0[i] + g0[i]));

  return {
    n, residents, candidates, weight, minPerM, slope, h0, g0, Dh, Dp, computed, asis,
    population: district.population,
    probabilities, postDistances,
    candidateIndex: id => district.candidateById.get(id)?.index ?? -1,
    // 후보 두 곳 사이 거리(이격 규칙 확인용)
    candidateDistance(c1, c2) {
      const a = candidates[c1], b = candidates[c2];
      return distanceMatrix([[a.lon, a.lat]], [b])[0];
    },
  };
}
