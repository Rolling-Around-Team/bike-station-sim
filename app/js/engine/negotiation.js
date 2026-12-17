// 후보지 선정 협상 엔진(규칙 기반). API 키 없이, 수식 모형이 낸 수치만으로 네 에이전트의 협상을 만든다.
//
// 주민의 수단 선택 확률은 4편의 로짓 모형이 계산한다. 에이전트는 "후보지 가운데 어디에 놓을지"만 다룬다.
//
//   탄소감축  잣대 = 확장 LCA 순감축(모형 직접 산출, tCO2/년)
//   교통복지  잣대 = 추가 이용 건수(건/년)
//   예산효율  잣대 = 처리 상한을 적용한 공식 순감축(tCO2/년). 같은 N이면 비용이 같으므로 이 값이 클수록 톤당 비용이 낮다.
//                   처리 상한: 새 대여소 1곳의 평일 대여·반납이 기존 대여소 평균(대여 98.3건 + 반납 98.3건)을 넘지 못한다고 보고,
//                   넘치는 대여소를 쓰는 주민의 증분은 그 비율만큼만 실현된다고 센다(5편 보조 점검의 생각을 대여소 단위로 적용).
//   정책조정  세 잣대를 "각자의 단독 최선안 = 100%"인 만족도로 바꾸고, 가장 낮은 만족도를 가장 높이는 N곳을 고른다
//             (동률이면 세 만족도의 합이 큰 쪽).
//
// 절차: ① 단독안 발표 → ② 서로의 안을 자기 잣대로 평가 → ③ 초안을 놓고 한 곳씩 교환 → ④ 마지막 요구와 판정 → ⑤ 합의와 조건.
// 탐색(탐욕 + 1-교환 국소 탐색, 신규 대여소끼리 250m 이상)은 5편 optimize_and_evaluate_step5.py와 같은 방식이고,
// 탐색에는 빠른 평가기를 쓰되 화면에 적는 수치는 모두 계산 엔진(engine.evaluate)의 값이다.
//
// 내 핀이 있을 때(negotiate(n, { fixed: [{lon, lat}] })): "기존 대여소 + 내 핀"이 이미 놓였다고 보고 나머지 n곳을 같은 절차로 정한다.
//   - 내 핀에서 200m(후보지 규칙의 min_gap_existing_m) 안에 있는 후보지는 같은 수요를 나눠 갖는 자리라 처음부터 뺀다.
//   - 세 잣대와 만족도는 "내 핀 위에 더 얹는 효과"로 잰다. 화면에 적는 절대 수치는 내 핀까지 넣은 배치 전체의 값이다.
//   - 핀이 없으면 이전과 한 치도 다르지 않은 결과를 낸다.
import { distanceMatrix } from './geo.js';
import { TT } from './model.js';

export const N_MIN = 1, N_MAX = 10, N_DEFAULT = 5;
export const ADVOCATES = ['carbon', 'welfare', 'budget'];
export const AGENTS = {
  carbon: { id: 'carbon', name: '탄소감축', initial: '탄', color: '#1baf7a', ink: '#ffffff',
    goal: '승용차를 타던 주민이 갈아타는 곳에 놓아 탄소 감축을 가장 크게', metric: '제조·수리 탄소까지 뺀 감축량', unit: '톤/년' },
  welfare: { id: 'welfare', name: '교통복지', initial: '복', color: '#2a78d6', ink: '#ffffff',
    goal: '대여소가 먼 동네와 환승 거점을 메워 이용을 가장 많이', metric: '추가 이용', unit: '만 건/년' },
  budget: { id: 'budget', name: '예산효율', initial: '예', color: '#eda100', ink: '#0b0b0b',
    goal: '기존 대여소가 실제로 처리하는 양까지만 계산해 감축 1톤당 비용을 가장 낮게', metric: '하루 적정량까지만 계산한 감축량', unit: '톤/년' },
  mediator: { id: 'mediator', name: '정책조정', initial: '조', color: '#6250d6', ink: '#ffffff',
    goal: '세 기준을 같은 눈금으로 바꿔 가장 불만이 큰 쪽부터 끌어올리는 타협안을 확정', metric: '최저 만족도', unit: '%' },
};
export const KIND_LABEL = { propose: '제안', object: '반론', concede: '양보', accept: '수용', mediate: '조정', decide: '결정', reject: '기각', demand: '요구', warn: '경고' };

const DEFAULTS = {
  blind_m: 300,          // 접근 사각: 집이나 목적지에서 대여소까지 이보다 멀리 걷는 주민
  gap_m: 400,            // 대여소 공백지: 가장 가까운 기존 대여소가 이보다 먼 후보지
  phase1_share: 0.8,     // 1단계 권고: 감축의 이 비율을 채우는 최소 곳수
  min_step: 0.005,       // 교환을 받는 문턱: 최저 만족도가 이만큼(0.5%p) 넘게 오를 때
  sum_step: 0.01,        // 최저 만족도가 같을 때는 세 만족도의 합이 이만큼(1%p) 넘게 오를 때
  max_passes: 200,
  tol: 1e-9,
  max_contexts: 6,       // 핀 조합별 계산 결과를 몇 개까지 기억해 둘지(가장 오래 안 쓴 것부터 버린다)
};

// --- 숫자 표기 ------------------------------------------------------------------
const num = (v, d = 0) => (Number.isFinite(v) ? Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');
const sgn = (v, d = 1) => `${v < 0 ? '−' : ''}${num(v, d)}`;
const plus = (v, d = 1) => `${v < 0 ? '−' : '+'}${num(v, d)}`;
const pct = (u, d = 0) => `${u < 0 ? '−' : ''}${num(u * 100, d)}%`;
// '55%에서 69%로'. 반올림하면 같아 보이는 작은 변화는 소수 한 자리까지 적는다.
const span = (b, a) => { const d = Math.round(b * 100) === Math.round(a * 100) ? 1 : 0; return `${pct(b, d)}에서 ${pct(a, d)}로`; };
const man = v => v / 1e4;
// 조사 고르기: 괄호 앞 낱말의 받침을 본다(괄호 안은 읽지 않는 것이 맞춤법 관례).
const DIGIT_FINAL = { 0: 1, 1: 8, 2: 0, 3: 1, 4: 0, 5: 0, 6: 1, 7: 8, 8: 8, 9: 0 };   // 1 = 받침 있음, 8 = ㄹ 받침, 0 = 없음
function finalOf(word) {
  const w = String(word).replace(/\s*\([^()]*\)\s*$/, '');
  const ch = w[w.length - 1] ?? '';
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) { const j = (code - 0xac00) % 28; return j === 0 ? 0 : j === 8 ? 8 : 1; }
  if (ch >= '0' && ch <= '9') return DIGIT_FINAL[ch];
  return /[lmnLMN]/.test(ch) ? (/[lL]/.test(ch) ? 8 : 1) : 0;
}
// josa('방신전통시장(방화1동)', '은는') → '방신전통시장(방화1동)은'
export function josa(word, pair) {
  const f = finalOf(word);
  if (pair === '으로로') return word + (f === 1 ? '으로' : '로');
  const half = pair.length / 2;
  return word + (f ? pair.slice(0, half) : pair.slice(half));
}
const list = (labels, max = 10) => (labels.length <= max ? labels.join(', ') : `${labels.slice(0, max).join(', ')} 외 ${labels.length - max}곳`);

// --- 핀 조합과 무관한 준비물: 주민별 계수, 후보지 사이 거리, 이름표 -------------------------------------
function prepare(engine, district, options) {
  const opt = { ...DEFAULTS, ...options };
  const model = engine.model, P = engine.params;
  const nRes = model.n, cands = model.candidates, C = cands.length;
  const { h0, g0 } = model;
  const spacing = options.spacing_m ?? district.candidateRules?.spacing_new_m ?? 250;
  const pinGap = options.pin_gap_m ?? district.candidateRules?.min_gap_existing_m ?? 200;   // 내 핀과 이보다 가까운 후보지는 추천에서 뺀다
  const weight = model.population.weight_per_resident;
  const F = weight * P.weekdays_per_year;                          // 표본 하루 → 자치구 연간
  const capPerStation = 2 * P.ops_weekday_rentals / P.ops_stations;  // 대여 + 반납, 평일
  const lv = P.lca_levels.find(l => l.key === P.lca_base);
  const unitCost = P.station_opex_krw + P.bikes_per_station * P.bike_price_krw.base / P.bike_life_years;

  // --- 빠른 평가기: 주민별로 "따릉이 확률 증가 1"이 각 잣대에 주는 양을 미리 구해 둔다 ------------------
  const active = [];
  const wTT = new Float64Array(nRes), other = new Float64Array(nRes), pBase = new Float64Array(nRes), a0 = new Float64Array(nRes);
  const cOff = new Float64Array(nRes), cLca = new Float64Array(nRes);
  model.residents.forEach((r, i) => {
    if (!r.model || r.U[TT] === null || !(model.slope[i] < 0)) return;
    let mx = -Infinity;
    for (const u of r.U) if (u !== null && u > mx) mx = u;
    let o = 0;
    r.U.forEach((u, j) => { if (j !== TT && u !== null) o += Math.exp(u - mx); });
    wTT[i] = Math.exp(r.U[TT] - mx); other[i] = o; pBase[i] = wTT[i] / (o + wTT[i]); a0[i] = h0[i] + g0[i];
    const km = r.straight_m / 1000, dSub = km * P.bike_circuity;
    const be = r.direct_car ? dSub * P.ef_weighted_g_per_pkm * P.ir : 0;
    cOff[i] = P.legs_per_day * (be - P.reloc_g_per_trip);
    cLca[i] = P.legs_per_day * (be - (lv.per_trip_g + lv.per_km_g * dSub));
    active.push(i);
  });
  const dpAt = (i, a) => { const e = wTT[i] * Math.exp(model.slope[i] * (a - a0[i])); return e / (other[i] + e) - pBase[i]; };

  let Dcc = null;
  const gap = (c1, c2) => { Dcc ??= distanceMatrix(cands.map(c => [c.lon, c.lat]), cands); return Dcc[c1 * C + c2]; };

  // 이름표: 같은 이름의 후보지가 여럿이라 행정동을 붙이고, 그래도 겹치면 번호를 단다
  const labels = (() => {
    const groups = new Map();
    const dongOf = c => (!c.admin_dong || c.admin_dong === '해당없음' ? '' : c.admin_dong);      // 행정동 자료가 없는 자치구는 이름만 쓴다
    cands.forEach((c, k) => { const key = `${c.name}|${dongOf(c)}`; (groups.get(key) ?? groups.set(key, []).get(key)).push(k); });
    const out = new Array(C);
    for (const ks of groups.values()) ks.forEach((k, order) => {
      const c = cands[k], dong = dongOf(c);
      const tag = ks.length > 1 ? `${dong}${dong ? ' ' : ''}${order + 1}번` : dong;
      out[k] = tag ? `${c.name}(${tag})` : c.name;
    });
    return out;
  })();

  return { engine, district, opt, model, P, nRes, cands, C, spacing, pinGap, weight, F, capPerStation, lv, unitCost, active, cOff, cLca, dpAt, gap, labels };
}

// --- 한 가지 핀 조합(fixed)에 대한 탐색 · 수치 · 협상. 핀이 없으면(fixed = []) 설치 전이 기준선이다 ---------------
function createContext(shared, fixed) {
  const { engine, district, opt, model, P, nRes, cands, C, spacing, pinGap, weight, F, capPerStation, unitCost, active, cOff, cLca, dpAt, gap, labels } = shared;
  const { Dh, Dp, h0, g0 } = model;
  const M = fixed.length;
  const pinIdx = fixed.map((_, k) => C + k);               // 계산 엔진과 같은 번호: 후보지 수 C부터 이어 붙인다
  const pinLabel = fixed.map(p => p.label);

  // 기준선: 기존 대여소 + 내 핀. 핀에서 pinGap 안에 있는 후보지는 추천 대상에서 뺀다.
  let hB = h0, gB = g0, hiB = null, giB = null, pinDist = null;
  const blocked = new Uint8Array(C);
  if (M) {
    const r0 = engine.evaluate([], { bootstrap: false, extra: fixed });
    hB = r0.dist.h; gB = r0.dist.g; hiB = r0.dist.hi; giB = r0.dist.gi;
    const Dpc = distanceMatrix(fixed.map(p => [p.lon, p.lat]), cands);
    pinDist = new Float64Array(C).fill(Infinity);
    for (let k = 0; k < M; k++) for (let c = 0; c < C; c++) if (Dpc[k * C + c] < pinDist[c]) pinDist[c] = Dpc[k * C + c];
    for (let c = 0; c < C; c++) if (pinDist[c] < pinGap) blocked[c] = 1;
  }

  // 후보지별로 영향을 받을 수 있는 주민(기준선보다 가까운 주민)만 추려 둔다
  const near = new Array(C);
  const pool = [];
  for (let c = 0; c < C; c++) {
    const hit = [];
    if (!blocked[c]) for (const i of active) if (Dh[i * C + c] < hB[i] || Dp[i * C + c] < gB[i]) hit.push(i);
    near[c] = hit;
    if (hit.length) pool.push(c);
  }
  const feasible = (sel, c) => { if (blocked[c]) return false; for (const s of sel) if (s === c || gap(s, c) < spacing) return false; return true; };
  const isFeasibleSet = sel => sel.every((c, k) => c >= 0 && !blocked[c] && sel.slice(k + 1).every(s => s !== c && gap(s, c) >= spacing));

  // 예산 잣대: 대여소마다 평일 대여·반납이 상한(기존 평균의 대여 + 반납)을 넘지 못한다고 보고,
  // 넘는 대여소를 쓰는 주민의 증분은 그 비율만큼만 실현된다고 센다(집 쪽·목적지 쪽 가운데 더 막히는 쪽 기준).
  const load = new Float64Array(C + M), sd = new Float64Array(nRes), sh = new Int32Array(nRes), sg = new Int32Array(nRes);
  function cappedOff(d, hi, gi, stations) {
    for (const c of pinIdx) load[c] = 0;
    for (const c of stations) load[c] = 0;
    for (const i of active) {
      if (!(d[i] > 0)) continue;
      const e = P.legs_per_day * d[i] * weight;
      if (hi[i] >= 0) load[hi[i]] += e;
      if (gi[i] >= 0) load[gi[i]] += e;
    }
    let sum = 0;
    for (const i of active) {
      if (!(d[i] > 0)) continue;
      let rho = 1;
      if (hi[i] >= 0 && load[hi[i]] > capPerStation) rho = capPerStation / load[hi[i]];
      if (gi[i] >= 0 && load[gi[i]] > capPerStation) rho = Math.min(rho, capPerStation / load[gi[i]]);
      sum += rho * d[i] * cOff[i];
    }
    return sum;
  }
  // 주민별 상태. 거리는 기준선(기존 + 내 핀)에서 출발하고, 확률 변화 d는 언제나 설치 전과 견준 값이다.
  function stateOf(sel) {
    const h = Float64Array.from(hB), g = Float64Array.from(gB), d = new Float64Array(nRes);
    const hi = hiB ? Int32Array.from(hiB) : new Int32Array(nRes).fill(-1), gi = giB ? Int32Array.from(giB) : new Int32Array(nRes).fill(-1);
    let trips = 0, off = 0, lca = 0;
    for (const i of active) {
      let hh = hB[i], gg = gB[i];
      for (const c of sel) { const a = Dh[i * C + c]; if (a < hh) { hh = a; hi[i] = c; } const b = Dp[i * C + c]; if (b < gg) { gg = b; gi[i] = c; } }
      h[i] = hh; g[i] = gg;
      if (hh !== h0[i] || gg !== g0[i]) { d[i] = dpAt(i, hh + gg); trips += d[i]; off += d[i] * cOff[i]; lca += d[i] * cLca[i]; }
    }
    return { sel, h, g, hi, gi, d, trips, off, lca };
  }
  // 점수는 "내 핀 위에 더 얹는 효과"다: 내 핀만 놓은 값(zero)을 뺀다. 핀이 없으면 zero가 모두 0이라 값이 그대로다.
  let zero = { trips: 0, off: 0, lca: 0, capped: 0 };
  const finish = (trips, off, lca, capped) => ({ carbon: (lca - zero.lca) * F / 1e6, welfare: (trips - zero.trips) * P.legs_per_day * F, budget: (capped - zero.capped) * F / 1e6, official: (off - zero.off) * F / 1e6 });
  const scoresOf = sel => { const s = stateOf(sel); return finish(s.trips, s.off, s.lca, cappedOff(s.d, s.hi, s.gi, sel)); };
  if (M) { const s = stateOf([]); zero = { trips: s.trips, off: s.off, lca: s.lca, capped: cappedOff(s.d, s.hi, s.gi, []) }; }
  function scoresWith(state, c) {
    let { trips, off, lca } = state;
    sd.set(state.d); sh.set(state.hi); sg.set(state.gi);
    for (const i of near[c]) {
      const a = Dh[i * C + c], b = Dp[i * C + c];
      const closerH = a < state.h[i], closerG = b < state.g[i];
      if (!closerH && !closerG) continue;
      const nd = dpAt(i, (closerH ? a : state.h[i]) + (closerG ? b : state.g[i]));
      trips += nd - state.d[i]; off += (nd - state.d[i]) * cOff[i]; lca += (nd - state.d[i]) * cLca[i];
      sd[i] = nd; if (closerH) sh[i] = c; if (closerG) sg[i] = c;
    }
    load[c] = 0;
    return finish(trips, off, lca, cappedOff(sd, sh, sg, [...state.sel, c]));
  }

  // --- 탐색: 5편과 같은 탐욕 + 1-교환 국소 탐색 ---------------------------------------------------
  // 목적함수는 점수 묶음을 받아 "클수록 좋은 수의 배열"을 돌려준다(앞 원소부터 비교).
  const cmp = (a, b) => {
    for (let k = 0; k < a.length; k++) {
      const t = opt.tol * Math.max(1, Math.abs(b[k]));
      if (a[k] > b[k] + t) return 1;
      if (a[k] < b[k] - t) return -1;
    }
    return 0;
  };
  const cmpExact = (a, b) => { for (let k = 0; k < a.length; k++) { if (a[k] > b[k]) return 1; if (a[k] < b[k]) return -1; } return 0; };

  function bestAddition(sel, objective, candidates = pool) {
    const state = stateOf(sel);
    let best = null;
    for (const c of candidates) {
      if (!feasible(sel, c)) continue;
      const scores = scoresWith(state, c), value = objective(scores);
      if (!best || cmpExact(value, best.value) > 0) best = { c, value, scores };
    }
    if (!best && candidates === pool) {             // 영향 있는 후보가 더 없으면 남은 후보 가운데 번호가 빠른 곳
      for (let c = 0; c < C; c++) if (feasible(sel, c)) { const scores = scoresWith(state, c); return { c, value: objective(scores), scores }; }
    }
    return best;
  }
  function greedy(objective, n, requireGain) {
    const sel = [];
    let cur = objective(scoresOf([]));
    while (sel.length < n) {
      const b = bestAddition(sel, objective);
      if (!b || (requireGain && cmp(b.value, cur) <= 0)) break;
      sel.push(b.c); cur = b.value;
    }
    return sel;
  }
  function localSearch(start, objective, n, requireGain, better = cmp) {
    let sel = start.slice();
    let cur = objective(scoresOf(sel));
    const moves = [];
    for (let pass = 0; pass < opt.max_passes; pass++) {
      let bestVal = cur, move = null;
      for (let j = 0; j < sel.length; j++) {
        const rest = sel.filter((_, k) => k !== j);
        const b = bestAddition(rest, objective);
        if (b && b.c !== sel[j] && better(b.value, bestVal) > 0) { bestVal = b.value; move = { kind: 'swap', j, out: sel[j], in: b.c }; }
        if (requireGain) { const v = objective(scoresOf(rest)); if (better(v, bestVal) > 0) { bestVal = v; move = { kind: 'drop', j, out: sel[j] }; } }
      }
      if (sel.length < n) { const b = bestAddition(sel, objective); if (b && better(b.value, bestVal) > 0) { bestVal = b.value; move = { kind: 'add', in: b.c }; } }
      if (!move) break;
      const before = sel.slice();
      if (move.kind === 'swap') sel = sel.map((c, k) => (k === move.j ? move.in : c));
      else if (move.kind === 'drop') sel = sel.filter((_, k) => k !== move.j);
      else sel = [...sel, move.in];
      cur = objective(scoresOf(sel));
      moves.push({ ...move, before, after: sel.slice() });
    }
    return { sel, value: cur, moves };
  }
  function optimize(objective, n, requireGain, extraStarts = []) {
    let best = localSearch(greedy(objective, n, requireGain), objective, n, requireGain);
    for (const st of extraStarts) {
      if (!st?.length || !isFeasibleSet(st)) continue;
      const r = localSearch(st.slice(0, n), objective, n, requireGain);
      if (cmp(r.value, best.value) > 0) best = r;
    }
    return best.sel;
  }
  // 전략 A(5편 select_strategy_a): 대중교통 거점 가운데 기존·신규 대여소와 500m 이상 떨어진 곳을 주변 상권·업무 시설이 많은 순으로.
  // 모자라면 이격 기준을 단계적으로 낮춘다. 후보지에 transit_hub·nearest_existing_m·density_300m 이 있어야 한다.
  const densityOrder = () => {
    const dens = c => cands[c].density_300m ?? 0, far = c => cands[c].nearest_existing_m ?? 0;
    return cands.map((_, c) => c).sort((p, q) => (dens(q) - dens(p)) || (far(q) - far(p)) || (cands[p].id < cands[q].id ? -1 : cands[p].id > cands[q].id ? 1 : 0));
  };
  function strategyA(k) {
    const ladder = district.candidateRules?.spacing_a_ladder_m ?? [500, 400, 300, 250];
    const far = c => cands[c].nearest_existing_m ?? 0;
    const order = densityOrder();
    const sel = [];
    for (const step of ladder) {
      for (const c of order) {
        if (sel.length >= k) break;
        if (sel.includes(c) || !cands[c].transit_hub || far(c) < step) continue;
        if (sel.every(s => gap(c, s) >= step)) sel.push(c);
      }
      if (sel.length >= k) break;
    }
    return sel;
  }
  // 전략 A·B·C(5편과 같은 규칙). 5편은 조건에 맞는 곳이 모자라면(A) 또는 더 놓아도 순감축이 늘지 않으면(C) K곳을 다 채우지 않는다.
  // fill: 같은 곳수로 견줄 수 있게 모자란 만큼을 채운다. A는 거점 조건을 풀고 같은 순서(주변 시설이 많은 순)로, C는 순감축이 가장 덜 줄어드는 곳부터.
  //       5편 규칙만으로 K곳이 다 나오면 fill 여부와 상관없이 결과가 같다.
  function strategySel(key, k, fill = false) {
    let sel;
    if (key === 'A') {
      sel = strategyA(k);
      if (fill && sel.length < k) for (const c of densityOrder()) { if (sel.length >= k) break; if (feasible(sel, c)) sel.push(c); }
    } else if (key === 'B') {
      sel = optimize(s => [s.welfare], k, false);
    } else if (key === 'C') {
      const objective = s => [s.official];
      sel = optimize(objective, k, true);
      while (fill && sel.length < k) { const b = bestAddition(sel, objective); if (!b) break; sel.push(b.c); }
    } else return [];
    return sel;
  }

  // 자기 잣대에 대한 기여(하나를 뺐을 때 줄어드는 양)가 큰 순
  function orderByContribution(sel, key) {
    const full = scoresOf(sel)[key];
    const contrib = new Map(sel.map(c => [c, full - scoresOf(sel.filter(x => x !== c))[key]]));
    return sel.slice().sort((p, q) => (contrib.get(q) - contrib.get(p)) || (cands[p].id < cands[q].id ? -1 : 1));
  }

  const idx = id => model.candidateIndex(id);
  const idsOf = sel => sel.map(c => cands[c].id);
  const names = sel => list(sel.map(c => labels[c]));

  // --- 화면에 적을 수치: 계산 엔진의 값 --------------------------------------------------------
  // 절대 수치(lca_t · trips · cost_krw …)는 내 핀까지 넣은 배치 전체의 값이고, scores만 내 핀 위에 더 얹는 효과다.
  const summaries = new Map();
  let zeroScores = { carbon: 0, welfare: 0, budget: 0 };
  function summarize(sel) {
    const key = sel.slice().sort((p, q) => p - q).join(',');
    if (summaries.has(key)) return summaries.get(key);
    const r = engine.evaluate(idsOf(sel), M ? { bootstrap: false, extra: fixed } : { bootstrap: false });
    const a = r.annual, m = r.metrics, th = a.throughput;
    // 대여소별 하루 대여·반납과, 대여소마다 상한을 넣은 공식 순감축(엔진의 주민별 기여로 계산)
    const loads = new Map([...sel, ...pinIdx].map(c => [c, 0]));
    for (let i = 0; i < nRes; i++) {
      if (!(r.dp[i] > 0)) continue;
      const e = P.legs_per_day * r.dp[i] * weight;
      for (const c of [r.dist.hi[i], r.dist.gi[i]]) if (c >= 0) loads.set(c, loads.get(c) + e);
    }
    let cappedG = 0, improved = 0, improvedCar = 0, blind0 = 0, blind1 = 0;
    model.residents.forEach((res, i) => {
      if (r.dp[i] > 0) {
        improved++; if (res.direct_car) improvedCar++;
        let rho = 1;
        for (const c of [r.dist.hi[i], r.dist.gi[i]]) if (c >= 0 && loads.get(c) > capPerStation) rho = Math.min(rho, capPerStation / loads.get(c));
        cappedG += rho * r.contrib.er_official_direct_g[i];
      }
      if (!res.model) return;
      if (h0[i] > opt.blind_m || g0[i] > opt.blind_m) { blind0++; if (r.dist.h[i] > opt.blind_m || r.dist.g[i] > opt.blind_m) blind1++; }
    });
    const capped = cappedG * engine.yearly / 1e6;
    const heaviestOf = among => { const top = [...loads].filter(([c]) => among.includes(c)).sort((p, q) => q[1] - p[1])[0]; return top ? { c: top[0], label: top[0] >= C ? pinLabel[top[0] - C] : labels[top[0]], load_per_day: top[1], ratio: top[1] / capPerStation } : null; };
    const out = {
      sel: sel.slice(), ids: idsOf(sel), n: sel.length, n_total: sel.length + M, result: r, loads,
      scores: { carbon: a.er_lca_direct_t - zeroScores.carbon, welfare: a.delta_trips_per_year - zeroScores.welfare, budget: capped - zeroScores.budget },
      lca_t: a.er_lca_direct_t, lca_survey_t: a.er_lca_survey_t, official_t: a.er_official_direct_t, official_survey_t: a.er_official_survey_t,
      trips: a.delta_trips_per_year, car_share_pct: m.share_car_candidates_pct, walk_bike_pct: m.share_walk_bike_pct, transit_pct: m.share_transit_pct,
      car_share_pkm_pct: m.share_car_pkm_pct, breakeven_lca_pct: m.breakeven_car_share_lca_pct,      // 화면의 '승용차 대체 비중'·'LCA 손익분기'와 같은 정의(인km 기준)
      cost_krw: a.annual_cost_krw, per_station_per_day: th.induced_per_station_per_day, cap_per_station: th.per_station,
      capped_t: capped, cost_per_capped_t: capped > 0 ? a.annual_cost_krw / capped : null, cost_per_official_t: a.cost_per_t__er_official_direct_t,
      heaviest: heaviestOf(sel), heaviest_pin: heaviestOf(pinIdx),
      over_cap: [...loads].filter(([, v]) => v > capPerStation).length,
      improved, improved_car: improvedCar, blind_before: blind0, blind_after: blind1,
      hubs: sel.filter(c => cands[c].transit_hub).length, gaps: sel.filter(c => (cands[c].nearest_existing_m ?? 0) >= opt.gap_m).length,
    };
    summaries.set(key, out);
    return out;
  }
  // 내 핀만 놓은 배치(추천 0곳). 이 값이 scores의 0점이다.
  let pinsOnly = null;
  if (M) { pinsOnly = summarize([]); zeroScores = { carbon: pinsOnly.lca_t, welfare: pinsOnly.trips, budget: pinsOnly.capped_t }; pinsOnly.scores = { carbon: 0, welfare: 0, budget: 0 }; }

  // 집합 안에서 한 곳이 하는 일: 빼면 줄어드는 양, 이 대여소를 쓰게 되는 주민, 하루 대여·반납
  function siteFacts(sel, c) {
    const full = summarize(sel), rest = summarize(sel.filter(x => x !== c));
    const r = full.result;
    let users = 0, carUsers = 0, blindUsers = 0;
    model.residents.forEach((res, i) => {
      if (!(r.dp[i] > 0) || (r.dist.hi[i] !== c && r.dist.gi[i] !== c)) return;
      users++; if (res.direct_car) carUsers++;
      if (h0[i] > opt.blind_m || g0[i] > opt.blind_m) blindUsers++;
    });
    const cand = cands[c], load = full.loads.get(c) ?? 0;
    return {
      id: cand.id, label: labels[c], name: cand.name, dong: cand.admin_dong ?? null, category: cand.category ?? null,
      transit_hub: Boolean(cand.transit_hub), nearest_existing_m: cand.nearest_existing_m ?? null, nearest_pin_m: pinDist ? pinDist[c] : null,
      marginal: { carbon: full.scores.carbon - rest.scores.carbon, welfare: full.scores.welfare - rest.scores.welfare, budget: full.scores.budget - rest.scores.budget, official: full.official_t - rest.official_t },
      users, car_users: carUsers, blind_users: blindUsers, load_per_day: load, load_ratio: load / capPerStation,
    };
  }

  // --- 협상 ---------------------------------------------------------------------------------
  const cache = new Map();
  const A = AGENTS;
  const won = v => (Math.abs(v) >= 1e8 ? `${num(v / 1e8, 2)}억 원` : `${num(man(v))}만 원`);
  const blockedIds = idsOf([...blocked.keys()].filter(c => blocked[c]));
  const fixedInfo = () => ({ count: M, labels: pinLabel.slice(), gap_m: pinGap, blocked: blockedIds, base: pinsOnly });
  // 수치 앞에 붙이는 말: 내 핀이 있으면 화면의 수치는 내 핀까지 넣은 배치 전체의 값이다
  const WITH = M ? `내 핀 ${M}곳과 합쳐 ` : '';
  const ONTOP = M ? '내 핀 위에 ' : '';
  // 문장에 적는 잣대 이름: 탄소감축은 '제조·수리 탄소까지 뺀 감축량', 예산효율은 '하루 적정량까지만 계산한 감축량'
  const LCA = A.carbon.metric, CAPPED = A.budget.metric;

  function negotiate(nWanted = N_DEFAULT) {
    const n = Math.min(N_MAX, Math.max(N_MIN, Math.round(nWanted)));
    if (cache.has(n)) return cache.get(n);
    const t0 = (globalThis.performance ?? Date).now();
    if (blockedIds.length === C) { const r = nothingLeft(n); cache.set(n, r); return r; }      // 더 놓을 수 있는 후보지가 하나도 없을 때
    const stored = key => (M ? [] : (district.summary?.strategies?.[key]?.[String(n)] ?? []).map(idx).filter(c => c >= 0));
    // 단독안 탐색의 출발점으로 쓰는 전략 B·C. 자료에 미리 계산한 것이 없으면 같은 규칙으로 여기서 계산한다.
    // 그래야 요약 파일이 있는 구와 없는 구(표준 자료 네 파일만 있는 구)가 같은 자료에서 같은 합의안을 낸다.
    const seeds = {};
    const seed = key => (seeds[key] ??= stored(key).length ? stored(key) : strategySel(key, n));
    const objOf = key => s => [s[key]];

    // 단독안: 각자 자기 잣대만으로 고른 N곳(서로의 해에서도 출발해 더 좋은 해가 없는지 본다)
    let solo = {
      carbon: optimize(objOf('carbon'), n, true, [seed('C')]),
      welfare: optimize(objOf('welfare'), n, false, [seed('B')]),
      budget: optimize(objOf('budget'), n, true, [seed('C')]),
    };
    solo = {
      carbon: optimize(objOf('carbon'), n, true, [solo.carbon, solo.budget, solo.welfare]),
      welfare: optimize(objOf('welfare'), n, false, [solo.welfare, solo.carbon, solo.budget]),
      budget: optimize(objOf('budget'), n, true, [solo.budget, solo.carbon]),
    };
    for (const k of ADVOCATES) solo[k] = orderByContribution(solo[k], k);
    const S = { carbon: summarize(solo.carbon), welfare: summarize(solo.welfare), budget: summarize(solo.budget) };
    const best = { carbon: S.carbon.scores.carbon, welfare: S.welfare.scores.welfare, budget: S.budget.scores.budget };
    // 만족도: 자기 단독안을 1로 놓는다. 단독 최선이 0 이하(무엇을 놓아도 손해)인 에이전트는 손해 크기로 잰다.
    const harm = {};
    for (const k of ADVOCATES) harm[k] = Math.max(1e-9, ...ADVOCATES.map(j => Math.abs(S[j].scores[k])));
    const utilOf = scores => {
      const u = {};
      for (const k of ADVOCATES) u[k] = best[k] > 1e-9 ? scores[k] / best[k] : (scores[k] < -1e-9 ? scores[k] / harm[k] : 1);
      u.min = Math.min(u.carbon, u.welfare, u.budget); u.sum = u.carbon + u.welfare + u.budget;
      u.lowest = ADVOCATES.reduce((p, k) => (u[k] < u[p] ? k : p), 'carbon');
      return u;
    };
    const lexi = s => { const u = utilOf(s); return [u.min, u.sum]; };
    // 교환을 받는 기준: 최저 만족도가 눈에 띄게 오르거나, 최저 만족도를 깎지 않고 세 만족도의 합이 눈에 띄게 오를 때.
    // 소수점 아래의 미세한 차이로 입지가 오락가락하지 않게 문턱을 둔다.
    const deal = (a, b) => (a[0] > b[0] + opt.min_step ? 1 : a[0] >= b[0] - 1e-12 && a[1] > b[1] + opt.sum_step ? 1 : a[0] < b[0] - 1e-12 ? -1 : 0);
    const U = sel => utilOf(summarize(sel).scores);
    const three = u => `탄소감축 ${pct(u.carbon)}, 교통복지 ${pct(u.welfare)}, 예산효율 ${pct(u.budget)}`;

    const rounds = [];
    let serial = 0, compactInfo = null;
    const say = (round, agent, kind, text, sites = [], facts = {}, to = null) => {
      // sites: 문장에 이름이 실제로 나오는 후보지(화면에서 눌러 지도로 갈 수 있다)
      const m = { id: `m${++serial}`, agent, kind, text, sites: [...new Set(sites)].filter(c => c < C && text.includes(labels[c])).map(c => cands[c].id), facts, to };
      round.messages.push(m);
      return m;
    };
    const same = (p, q) => p.length === q.length && p.every(c => q.includes(c));

    // ===== 1라운드: 단독안 발표 =====
    const r1 = { id: 'r1', title: '1라운드 · 각자의 안', lead: M ? `내 핀 ${M}곳이 이미 놓였다고 보고, 세 에이전트가 자기 기준만으로 고른 나머지 ${n}곳을 내놓습니다.` : `세 에이전트가 자기 기준만으로 고른 ${n}곳을 내놓습니다.`, messages: [] };
    rounds.push(r1);
    if (M) {
      const b = pinsOnly;
      say(r1, 'mediator', 'mediate',
        `${list(pinLabel)} ${M}곳은 이미 놓인 것으로 보고 나머지 ${n}곳을 정합니다. 내 핀만 놓은 배치는 추가 이용이 연 ${num(man(b.trips), 1)}만 건이고, ${b.lca_t < 0 ? `제조·수리 탄소까지 빼면 오히려 연 ${num(b.lca_t, 1)}톤 늘어납니다` : `${LCA}은 연 ${num(b.lca_t, 1)}톤입니다`}.`
        + `${blockedIds.length ? ` 내 핀에서 ${num(pinGap)}m 안에 있는 후보지 ${blockedIds.length}곳은 같은 이용자를 나눠 갖는 자리라 처음부터 뺍니다.` : ''} 만족도는 내 핀 위에 더 얹는 효과로 잽니다.`,
        [], { fixed_pins: M, pins_only: { trips: b.trips, lca_t: b.lca_t, official_t: b.official_t, capped_t: b.capped_t }, blocked_candidates: blockedIds.length, pin_gap_m: pinGap });
    }
    {
      const s = S.carbon, carRes = model.residents.map((r, i) => (r.base_alt === 'car' && r.model ? i : -1)).filter(i => i >= 0);
      const stick = carRes.length ? carRes.reduce((acc, i) => acc + engine.asis.P[i][3], 0) / carRes.length : null;
      const fewer = s.n < n ? ` ${n}곳을 다 채우지 않았습니다. 더 놓으면 감축량이 줄어듭니다.` : '';
      const opening = stick !== null ? `승용차로 다니는 주민 ${carRes.length}명은 지금도 ${num(stick * 100, 1)}%가 다시 승용차를 고릅니다. 이 사람들이 갈아타는 곳에 놓아야 감축이 생깁니다. ` : '';
      say(r1, 'carbon', 'propose',
        s.n === 0
          ? `${opening}제 기준으로는 ${ONTOP}더 놓을 곳이 없습니다. 후보지 어디를 더해도 ${LCA}이 줄어듭니다.${M ? (s.lca_t < 0 ? ` 내 핀만 놓은 배치는 탄소가 오히려 연 ${num(s.lca_t, 1)}톤 늘어납니다.` : ` 내 핀만 놓은 배치의 감축량은 연 ${num(s.lca_t, 1)}톤입니다.`) : ''}`
          : `${opening}제 안은 ${names(s.sel)} ${s.n}곳입니다.${fewer} ${WITH}늘어나는 이용의 ${num(s.car_share_pct, 1)}%가 승용차를 타던 사람이고, ${s.lca_t < 0 ? `자전거 제조·수리 탄소까지 빼면 오히려 연 ${num(s.lca_t, 1)}톤 늘어납니다` : `자전거 ${LCA}이 연 ${num(s.lca_t, 1)}톤입니다`}.`,
        s.sel, { plan: 'carbon', sites: s.sel.map(c => labels[c]), car_stickiness_pct: stick === null ? null : stick * 100, car_residents: carRes.length, car_share_pct: s.car_share_pct, lca_t: s.lca_t, official_t: s.official_t });
    }
    {
      const s = S.welfare;
      const blind = s.blind_before ? ` 집이나 목적지에서 대여소까지 ${opt.blind_m}m 넘게 걷던 주민 ${s.blind_before}명 가운데 ${s.blind_before - s.blind_after}명이 ${opt.blind_m}m 안으로 들어옵니다.` : '';
      const hub = s.hubs ? ` ${s.hubs}곳은 버스정류장이나 지하철역 앞이라 환승에 바로 쓸 수 있습니다.` : '';
      say(r1, 'welfare', 'propose',
        `따릉이는 탄소 사업이기 전에 생활 교통입니다. 제 안은 ${names(s.sel)} ${s.n}곳입니다. ${WITH}추가 이용이 연 ${num(man(s.trips), 1)}만 건으로 가장 많고, 주민 ${s.improved}명의 대여소가 가까워집니다.${blind}${hub}`,
        s.sel, { plan: 'welfare', sites: s.sel.map(c => labels[c]), trips: s.trips, improved: s.improved, blind_before: s.blind_before, blind_resolved: s.blind_before - s.blind_after, hubs: s.hubs });
    }
    {
      const s = S.budget;
      // 압축안: 자기 안의 앞쪽 몇 곳만으로 (내 핀 위에 더해지는) 예산 잣대 감축량의 대부분을 얻는지
      let m = s.n;
      if (s.scores.budget > 0) for (let k = 1; k <= s.n; k++) if (summarize(solo.budget.slice(0, k)).scores.budget >= opt.phase1_share * s.scores.budget) { m = k; break; }
      compactInfo = { sites: m, share: s.scores.budget > 0 && m >= 1 ? summarize(solo.budget.slice(0, m)).scores.budget / s.scores.budget : null };
      const compact = m < s.n ? ` 앞의 ${m}곳만 놓아도 ${M ? '더해지는 감축의' : '그'} ${num(100 * summarize(solo.budget.slice(0, m)).scores.budget / s.scores.budget)}%를 얻습니다. 곳수는 적을수록 좋다는 것이 제 입장입니다.` : '';
      const dup = M && blockedIds.length ? ` 내 핀에서 ${num(pinGap)}m 안의 후보지 ${blockedIds.length}곳은 중복 투자라 뺐습니다.` : '';
      const opening = `대여소 1곳을 운영하는 데 연 ${won(unitCost)}이 듭니다. 기존 대여소는 평일 하루 평균 ${num(P.ops_weekday_rentals / P.ops_stations, 1)}건을 빌려 줍니다. 새 대여소도 그만큼, 곧 대여와 반납을 합쳐 하루 ${num(capPerStation)}건을 적정량으로 보고 넘치는 이용은 계산에 넣지 않겠습니다. `;
      say(r1, 'budget', 'propose',
        s.n === 0
          ? `${opening}그렇게 세면 ${ONTOP}어디를 더해도 감축량이 늘지 않습니다. 제 기준으로는 더 놓지 않는 편이 가장 쌉니다.${dup}`
          : `${opening}그렇게 세면 제 안 ${names(s.sel)} ${s.n}곳이 가장 쌉니다. ${WITH}그렇게 센 감축량은 연 ${sgn(s.capped_t)}톤${s.cost_per_capped_t ? `이고, 탄소 1톤을 줄이는 데 연 ${won(s.cost_per_capped_t)}이 듭니다` : '이라 1톤당 비용을 계산할 수 없습니다'}.${compact}${dup}`,
        s.sel, { plan: 'budget', sites: s.sel.map(c => labels[c]), unit_cost_krw: unitCost, rentals_per_station_per_weekday: P.ops_weekday_rentals / P.ops_stations, cap_rentals_plus_returns: capPerStation, capped_t: s.capped_t, cost_per_capped_t: s.cost_per_capped_t, cost_krw: s.cost_krw, compact_sites: m });
    }
    {
      const count = new Map();
      for (const k of ADVOCATES) for (const c of solo[k]) count.set(c, [...(count.get(c) ?? []), k]);
      const all3 = [...count].filter(([, v]) => v.length === 3).map(([c]) => c);
      const two = [...count].filter(([, v]) => v.length === 2);
      const parts = [];
      if (all3.length) parts.push(`세 안에 모두 든 곳은 ${names(all3)}입니다.`);
      if (two.length) parts.push(`두 안에 든 곳은 ${two.map(([c, v]) => `${labels[c]}[${v.map(k => A[k].name).join('·')}]`).join(', ')}입니다.`);
      if (!all3.length && !two.length) parts.push('세 안에 겹치는 곳이 없습니다.');
      say(r1, 'mediator', 'mediate', `세 안을 겹쳐 봤습니다. ${parts.join(' ')} 이제 서로의 안을 각자의 기준으로 평가해 주십시오.`,
        [...all3, ...two.map(([c]) => c)], { in_all_three: all3.map(c => labels[c]), in_two: two.map(([c, v]) => ({ site: labels[c], agents: v.map(k => A[k].name) })) });
    }

    // ===== 2라운드: 서로의 안 평가 =====
    const r2 = { id: 'r2', title: '2라운드 · 서로의 안 따져 보기', lead: '각자 자기 기준으로 다른 안을 재고 반박합니다.', messages: [] };
    rounds.push(r2);
    const matrix = {};
    for (const k of ADVOCATES) matrix[k] = U(solo[k]);
    const worstSite = (sel, key) => sel.map(c => ({ c, f: siteFacts(sel, c) })).sort((p, q) => p.f.marginal[key] - q.f.marginal[key])[0];
    {
      const s = S.welfare, u = matrix.welfare;
      if (same(solo.welfare, solo.carbon)) say(r2, 'carbon', 'accept', '교통복지 안이 제 안과 같습니다. 이견이 없습니다.', [], {}, 'welfare');
      else {
        const w = worstSite(solo.welfare, 'carbon');
        const tail = w.f.marginal.carbon < 0
          ? ` 특히 ${w.f.label} 대여소는 쓰게 될 주민 ${w.f.users}명 가운데 승용차를 타던 사람이 ${w.f.car_users ? `${w.f.car_users}명뿐이라` : '없어서'}, 넣으면 감축량이 ${num(-w.f.marginal.carbon, 1)}톤 줄어듭니다.` : '';
        say(r2, 'carbon', 'object',
          `교통복지 안은 이용은 가장 많지만, ${WITH}늘어나는 이용의 ${num(s.car_share_pct, 1)}%만 승용차를 타던 사람입니다. 나머지는 걷거나 대중교통을 타던 사람이라 감축은 없고 자전거 제조·수리와 수거 트럭 탄소만 늘어납니다. `
          + `${s.lca_t < 0 ? `제조·수리 탄소까지 빼면 오히려 연 ${num(-s.lca_t, 1)}톤 늘어납니다.` : M ? (s.scores.carbon < 0 ? `${LCA}이 연 ${sgn(s.lca_t)}톤으로, 내 핀만 놓았을 때보다 ${num(-s.scores.carbon, 1)}톤 줄어듭니다.` : `${LCA}이 연 ${sgn(s.lca_t)}톤이고, 내 핀 위에 더해지는 몫은 제 안의 ${pct(u.carbon)}입니다.`) : `${LCA}이 연 ${sgn(s.lca_t)}톤으로 제 안의 ${pct(u.carbon)}입니다.`}${tail}`,
          tail ? [w.c] : [], { target_plan: 'welfare', car_share_pct: s.car_share_pct, walk_bike_pct: s.walk_bike_pct, transit_pct: s.transit_pct, lca_t: s.lca_t, satisfaction: u.carbon, worst_site: tail ? { site: w.f.label, users: w.f.users, car_users: w.f.car_users, lca_change_t: w.f.marginal.carbon } : null }, 'welfare');
      }
    }
    {
      const s = S.carbon, u = matrix.carbon, mine = S.welfare;
      if (same(solo.welfare, solo.carbon)) say(r2, 'welfare', 'accept', '탄소감축 안이 제 안과 같습니다. 이견이 없습니다.', [], {}, 'carbon');
      else {
        const fewer = s.improved < mine.improved ? ` 대여소가 가까워지는 주민도 ${s.improved}명으로 제 안(${mine.improved}명)보다 적습니다.` : '';
        const left = s.blind_after > mine.blind_after ? ` ${opt.blind_m}m 넘게 걷던 주민 ${s.blind_before}명 가운데 ${s.blind_after}명이 그대로 남습니다. 제 안에서는 ${mine.blind_after}명입니다.` : '';
        say(r2, 'welfare', 'object',
          `${M ? `탄소감축 안은 ${WITH}추가 이용이 연 ${num(man(s.trips), 1)}만 건이고, 내 핀 위에 더해지는 몫은 제 안의 ${pct(u.welfare)}입니다.` : `탄소감축 안은 추가 이용이 연 ${num(man(s.trips), 1)}만 건으로 제 안의 ${pct(u.welfare)}입니다.`}${fewer}${left} 승용차를 타던 사람만 보고 고르면 버스와 도보로 다니는 주민은 계속 멀리 걷습니다.`,
          [], { target_plan: 'carbon', trips: s.trips, satisfaction: u.welfare, improved: s.improved, improved_in_own_plan: mine.improved, blind_left: s.blind_after, blind_left_in_own_plan: mine.blind_after }, 'carbon');
      }
    }
    {
      const w = S.welfare, c = S.carbon, mine = S.budget;
      // 줄어드는 탄소가 남지 않거나, 적정량까지만 센 값이 운행 감축량보다 클 때는 '가운데 …만 남고'라고 쓰지 않는다
      const kept = s => (!s.cost_per_capped_t ? '줄어드는 탄소가 남지 않아 1톤당 비용을 계산할 수 없습니다'
        : s.capped_t <= s.official_t ? `운행 감축량 ${num(s.official_t, 1)}톤 가운데 ${num(s.capped_t, 1)}톤만 남고 1톤당 ${won(s.cost_per_capped_t)}입니다`
          : `감축량이 ${num(s.capped_t, 1)}톤이고 1톤당 ${won(s.cost_per_capped_t)}입니다`);
      const parts = [], cite = [];
      if (!same(solo.welfare, solo.budget)) {
        const hv = w.heaviest;
        parts.push(`${hv && hv.ratio > 1 ? `교통복지 안의 ${hv.label} 대여소에는 하루 대여·반납 ${num(hv.load_per_day)}건이 몰려야 합니다. 하루 적정량(${num(capPerStation)}건)의 ${num(hv.ratio, 1)}배입니다. ` : ''}대여소마다 하루 적정량까지만 계산하면 교통복지 안은 ${WITH}${kept(w)}.`);
        if (hv && hv.ratio > 1) cite.push(hv.c);
      }
      if (!same(solo.carbon, solo.budget) && !same(solo.carbon, solo.welfare)) parts.push(`탄소감축 안은 ${WITH}${kept(c)}.`);
      parts.push(mine.cost_per_capped_t ? `제 안은 ${WITH}1톤당 ${won(mine.cost_per_capped_t)}입니다.` : `제 안은 ${WITH}1톤당 비용을 계산할 수 없습니다.`);
      say(r2, 'budget', 'object', parts.join(' '), cite,
        { welfare_plan: { official_t: w.official_t, capped_t: w.capped_t, cost_per_capped_t: w.cost_per_capped_t, satisfaction: matrix.welfare.budget, heaviest_site: w.heaviest ? { site: w.heaviest.label, load_per_day: w.heaviest.load_per_day, times_cap: w.heaviest.ratio } : null },
          carbon_plan: { official_t: c.official_t, capped_t: c.capped_t, cost_per_capped_t: c.cost_per_capped_t, satisfaction: matrix.carbon.budget }, own_cost_per_capped_t: mine.cost_per_capped_t });
    }
    {
      const rows = ADVOCATES.map(k => `${A[k].name} 안은 ${ADVOCATES.filter(j => j !== k).map(j => `${A[j].name} ${pct(matrix[k][j])}`).join(', ')}`);
      const bestMin = Math.max(...ADVOCATES.map(k => matrix[k].min));
      say(r2, 'mediator', 'mediate',
        `${M ? '내 핀 위에 더 얹는 효과만 놓고, ' : ''}각자 자기 안을 100%로 놓고 서로의 안을 재면 이렇습니다. ${rows.join('. ')}. 어느 안을 택해도 누군가는 ${pct(bestMin)} 이하에 머뭅니다. 조정안을 만들겠습니다. 원칙은 하나입니다. 가장 불만이 큰 쪽의 만족도를 먼저 올립니다.`,
        [], { satisfaction_matrix: Object.fromEntries(ADVOCATES.map(k => [A[k].name + ' 단독안', Object.fromEntries(ADVOCATES.map(j => [A[j].name, matrix[k][j]]))])), best_min_among_solo_plans: bestMin });
    }

    // ===== 3라운드: 초안을 놓고 한 곳씩 교환 =====
    const r3 = { id: 'r3', title: '3라운드 · 초안과 교환 협상', lead: '초안에서 한 곳을 빼고 다른 후보지를 넣는 교환을, 최저 만족도가 오르는 동안 되풀이합니다.', messages: [] };
    rounds.push(r3);
    const fill = sel => { const out = sel.slice(); while (out.length < n) { const b = bestAddition(out, lexi); if (!b) break; out.push(b.c); } return out; };
    const starts = [
      ...ADVOCATES.map(k => ({ key: k, name: `${A[k].name} 안`, sel: fill(solo[k]) })),
      { key: 'greedy', name: '최저 만족도를 한 자리씩 올려 채운 안', sel: greedy(lexi, n, false) },
    ].filter(st => st.sel.length);
    // facts(LLM에 건네는 근거)의 키는 화면에 나오지 않는다. 이름만 바꾸고 키는 예전 그대로 둔다.
    const factKey = st => (st.key === 'greedy' ? st.name : `${A[st.key].name} 단독안`);
    let win = null;
    for (const st of starts) {
      st.run = localSearch(st.sel, lexi, n, false, deal);
      st.min_start = U(st.sel).min; st.min_final = U(st.run.sel).min; st.moves = st.run.moves.length;
      if (!win || deal(st.run.value, win.run.value) > 0) win = st;
    }
    {
      const u0 = U(win.sel);
      const sameEnd = starts.filter(st => st !== win && same(st.run.sel, win.run.sel)).map(st => st.name);
      const others = starts.filter(st => st !== win && !same(st.run.sel, win.run.sel)).map(st => `${st.name} ${pct(st.min_final)}`);
      say(r3, 'mediator', 'mediate',
        `초안 후보는 ${starts.length}개입니다. 세 에이전트의 안과, 최저 만족도를 한 자리씩 올려 가며 채운 안입니다. 각각에서 한 곳씩 바꿔 가며 닿을 수 있는 최저 만족도를 따져 보니 ${win.name}에서 출발한 쪽이 ${pct(win.min_final)}로 가장 높습니다.`
        + `${sameEnd.length ? ` ${sameEnd.join(', ')}에서 출발해도 같은 조합에 이릅니다.` : ''}${others.length ? ` 다른 초안에서 닿는 곳은 ${others.join(', ')}입니다.` : ''}`
        + ` ${win.name}에서 출발한 길을 그대로 밟겠습니다. 초안은 ${names(win.sel)}이고 만족도는 ${three(u0)}입니다.`,
        win.sel, { draft_from: win.name, draft: win.sel.map(c => labels[c]), draft_satisfaction: { 탄소감축: u0.carbon, 교통복지: u0.welfare, 예산효율: u0.budget }, reachable_min_by_start: Object.fromEntries(starts.map(st => [factKey(st), st.min_final])) });
    }
    // '추가 이용이 20.5만 건 늘고' / '… 늘어납니다'
    const change = (k, sb, sa, ending) => {
      const d = sa[k] - sb[k], up = d >= 0;
      const what = k === 'carbon' ? `${LCA}이 ${num(d, 1)}톤` : k === 'welfare' ? `추가 이용이 ${num(man(d), 1)}만 건` : `${CAPPED}이 ${num(d, 1)}톤`;
      return `${what} ${ending === 'go' ? (up ? '늘고' : '줄고') : (up ? '늘어납니다' : '줄어듭니다')}`;
    };
    for (const mv of win.run.moves) {
      const b = U(mv.before), a = U(mv.after), sb = summarize(mv.before).scores, sa = summarize(mv.after).scores;
      if (mv.kind !== 'swap') {
        say(r3, 'mediator', 'decide', `${n}곳을 채우려고 ${josa(labels[mv.in], '을를')} 더합니다. 만족도는 ${three(a)}입니다.`, [mv.in], { add: labels[mv.in], min_before: b.min, min_after: a.min });
        continue;
      }
      const gainers = ADVOCATES.filter(k => a[k] > b[k] + 1e-9).sort((p, q) => b[p] - b[q]);
      const proposer = gainers[0] ?? b.lowest;
      const f = siteFacts(mv.after, mv.in);
      const why = proposer === 'carbon' ? ` 이 대여소를 쓰게 될 주민 ${f.users}명 가운데 ${f.car_users}명이 승용차를 타던 사람입니다.`
        : proposer === 'welfare' ? ` 주민 ${f.users}명이 새로 쓰게 됩니다.${f.transit_hub ? ' 버스정류장·지하철역 앞이라 환승에도 쓰입니다.' : ''}${f.nearest_existing_m >= opt.gap_m ? ` 가장 가까운 기존 대여소가 ${num(f.nearest_existing_m)}m 떨어진 공백지입니다.` : ''}`
        : ` 하루 대여·반납이 ${num(f.load_per_day)}건으로 ${f.load_ratio > 1 ? `하루 적정량의 ${num(f.load_ratio, 1)}배지만 감축이 더 큽니다` : '하루 적정량 안쪽입니다'}.`;
      say(r3, proposer, 'demand', `${josa(labels[mv.out], '을를')} 빼고 ${josa(labels[mv.in], '을를')} 넣읍시다. ${change(proposer, sb, sa, 'go')} 제 만족도가 ${span(b[proposer], a[proposer])} 오릅니다.${why}`,
        [mv.out, mv.in], { remove: labels[mv.out], add: labels[mv.in], own_satisfaction_before: b[proposer], own_satisfaction_after: a[proposer], users: f.users, car_users: f.car_users, load_per_day: f.load_per_day }, 'mediator');
      for (const k of ADVOCATES) {
        if (k === proposer) continue;
        if (a[k] < b[k] - 1e-9) say(r3, k, 'concede', `${change(k, sb, sa, 'go')} 제 만족도가 ${span(b[k], a[k])} 내려갑니다. 그래도 지금 가장 낮은 쪽이 오르는 교환이니 양보하겠습니다.`, [mv.out, mv.in], { own_satisfaction_before: b[k], own_satisfaction_after: a[k] }, proposer);
        else if (a[k] > b[k] + 1e-9) say(r3, k, 'accept', `찬성합니다. 제 쪽도 ${change(k, sb, sa, 'da')}.`, [mv.in], { own_satisfaction_before: b[k], own_satisfaction_after: a[k] }, proposer);
      }
      say(r3, 'mediator', 'decide', `교체합니다. 최저 만족도가 ${span(b.min, a.min)} 오릅니다. 지금 만족도는 ${three(a)}입니다.`, [mv.out, mv.in], { remove: labels[mv.out], add: labels[mv.in], min_before: b.min, min_after: a.min });
    }
    const consensus = win.run.sel;
    const finalU = U(consensus);
    if (!win.run.moves.length) say(r3, 'mediator', 'decide', '이 초안에서는 한 곳을 바꿔 최저 만족도를 더 올릴 방법이 없습니다. 초안을 그대로 조정안으로 삼습니다.', consensus, { moves: 0 });

    // ===== 4라운드: 마지막 요구와 판정 =====
    const r4 = { id: 'r4', title: '4라운드 · 마지막 요구와 판정', lead: '각자 자기 기준을 더 올릴 교환을 한 번씩 요구하고, 정책조정이 받을지 정합니다.', messages: [] };
    rounds.push(r4);
    let swapsChecked = 0, dominating = 0;
    {
      const base = summarize(consensus).scores;
      const bestSelfish = {};
      for (let j = 0; j < consensus.length; j++) {
        const rest = consensus.filter((_, k) => k !== j);
        const state = stateOf(rest);
        for (const c of pool) {
          if (c === consensus[j] || !feasible(rest, c)) continue;
          swapsChecked++;
          const s = scoresWith(state, c), u = utilOf(s);
          if (u.carbon >= finalU.carbon - 1e-12 && u.welfare >= finalU.welfare - 1e-12 && u.budget >= finalU.budget - 1e-12 && u.sum > finalU.sum + opt.sum_step) dominating++;
          for (const k of ADVOCATES) if (s[k] > base[k] + 1e-9 && (!bestSelfish[k] || s[k] > bestSelfish[k].v)) bestSelfish[k] = { out: consensus[j], in: c, v: s[k] };
        }
      }
      for (const k of ADVOCATES) {
        const d = bestSelfish[k];
        if (!d) { say(r4, k, 'accept', '한 곳을 바꿔서 제 기준을 더 올릴 방법이 없습니다. 더 요구하지 않겠습니다.', [], {}, 'mediator'); continue; }
        const after = consensus.map(c => (c === d.out ? d.in : c)), sa = summarize(after).scores, ua = U(after);
        say(r4, k, 'demand', `마지막 요구입니다. ${josa(labels[d.out], '을를')} ${josa(labels[d.in], '으로로')} 바꿉시다. ${change(k, base, sa, 'da')}.`, [d.out, d.in], { remove: labels[d.out], add: labels[d.in], own_satisfaction_before: finalU[k], own_satisfaction_after: ua[k] }, 'mediator');
        const loser = ADVOCATES.filter(j => j !== k).sort((p, q) => (ua[p] - finalU[p]) - (ua[q] - finalU[q]))[0];
        say(r4, 'mediator', 'reject', `받지 않겠습니다. 그렇게 바꾸면 ${A[loser].name} 만족도가 ${span(finalU[loser], ua[loser])} 떨어져 최저 만족도가 ${span(finalU.min, ua.min)} 내려갑니다.`,
          [d.out, d.in], { demanded_by: A[k].name, loser: A[loser].name, loser_before: finalU[loser], loser_after: ua[loser], min_before: finalU.min, min_after: ua.min }, k);
      }
    }

    // ===== 5라운드: 합의 =====
    const r5 = { id: 'r5', title: '5라운드 · 합의와 조건', lead: '최종안을 확정하고 각자 조건을 남깁니다.', messages: [] };
    rounds.push(r5);
    const cs = summarize(consensus);
    // 설치 순서: 예산 잣대 감축량이 빨리 쌓이는 순
    const order = [];
    { let rest = consensus.slice();
      while (rest.length) {
        let pick = rest[0], pv = -Infinity;
        for (const c of rest) { const v = scoresOf([...order, c]).budget; if (v > pv) { pv = v; pick = c; } }
        order.push(pick); rest = rest.filter(c => c !== pick);
      } }
    const cum = order.map((_, k) => summarize(order.slice(0, k + 1)));
    // 1단계 권고: (내 핀 위에 더해지는) 예산 잣대 감축량의 대부분을 채우는 최소 곳수
    let phase1 = order.length;
    if (cs.scores.budget > 0) for (let k = 0; k < order.length; k++) if (cum[k].scores.budget >= opt.phase1_share * cs.scores.budget) { phase1 = k + 1; break; }
    const phase1Share = cs.scores.budget > 0 && phase1 >= 1 ? cum[phase1 - 1].scores.budget / cs.scores.budget : null;
    const reference = {};
    if (!M) for (const key of ['A', 'B', 'C']) { const sel = stored(key).length ? stored(key) : key === 'A' ? strategySel('A', n, true) : []; if (sel.length) reference[key] = { key, sel, u: U(sel) }; }
    const dominatedBy = [...ADVOCATES.map(k => ({ name: A[k].name + ' 안', u: matrix[k] })), ...Object.values(reference).map(r => ({ name: '전략 ' + r.key, u: r.u }))]
      .filter(p => p.u.carbon >= finalU.carbon && p.u.welfare >= finalU.welfare && p.u.budget >= finalU.budget && p.u.sum > finalU.sum + opt.sum_step).map(p => p.name);
    const bestSoloMin = Math.max(...ADVOCATES.map(k => matrix[k].min));
    say(r5, 'mediator', 'decide',
      `${M ? `내 핀 ${M}곳에 더할 ` : ''}최종 합의안은 ${names(consensus)} ${consensus.length}곳입니다. 만족도는 ${three(finalU)}이고, 최저 만족도는 세 에이전트의 안 가운데 가장 나았던 ${span(bestSoloMin, finalU.min)} 올랐습니다. `
      + `${dominating === 0 && !dominatedBy.length ? `한 곳을 바꾼 ${num(swapsChecked)}가지 조합과 세 에이전트의 안 가운데 세 기준이 모두 이보다 좋은 안은 없습니다.` : `세 기준이 모두 더 좋은 안이 ${dominating + dominatedBy.length}개 남아 있어 추가 검토가 필요합니다.`}`,
      consensus, { consensus: consensus.map(c => labels[c]), satisfaction: { 탄소감축: finalU.carbon, 교통복지: finalU.welfare, 예산효율: finalU.budget }, min_satisfaction: finalU.min, best_min_among_solo_plans: bestSoloMin, swaps_checked: swapsChecked, dominating_alternatives: dominating + dominatedBy.length });
    // 합의안으로도 탄소가 늘면 음수 감축량 대신 '오히려 늘어납니다'로 적는다
    const r5Carbon = cs.lca_t < 0
      ? `${WITH}제조·수리 탄소까지 빼면 오히려 연 ${num(cs.lca_t, 1)}톤 늘어납니다. ${M ? (cs.scores.carbon < 0 ? `내 핀만 놓았을 때보다 감축량이 ${num(-cs.scores.carbon, 1)}톤 줄어듭니다.` : `더해지는 몫은 제 안의 ${pct(finalU.carbon)}입니다.`) : `제 만족도는 ${pct(finalU.carbon)}입니다.`}`
      : M ? (cs.scores.carbon < 0 ? `${WITH}${LCA}은 연 ${num(cs.lca_t, 1)}톤으로, 내 핀만 놓았을 때보다 ${num(-cs.scores.carbon, 1)}톤 줄어듭니다.` : `${WITH}${LCA}은 연 ${num(cs.lca_t, 1)}톤이고, 더해지는 몫은 제 안의 ${pct(finalU.carbon)}입니다.`)
        : `${LCA}은 연 ${num(cs.lca_t, 1)}톤으로 제 안의 ${pct(finalU.carbon)}입니다.`;
    const r5Survey = cs.lca_survey_t < 0
      ? `${cs.lca_t < 0 ? '' : '다만 '}승용차 전환을 설문값 ${num(P.survey_car_share_pct, 2)}%로 낮춰 잡으면 ${cs.lca_t < 0 ? '' : '오히려 '}연 ${num(Math.abs(cs.lca_survey_t), 1)}톤 늘어납니다`
      : `다만 승용차 전환을 설문값 ${num(P.survey_car_share_pct, 2)}%로 낮춰 잡으면 감축량은 연 ${num(Math.abs(cs.lca_survey_t), 1)}톤입니다`;
    say(r5, 'carbon', cs.lca_t >= 0 ? 'accept' : 'warn',
      `${cs.lca_t >= 0 ? '수용합니다.' : '조건을 달아 수용합니다.'} ${r5Carbon} 늘어나는 이용의 ${num(cs.car_share_pct, 1)}%가 승용차를 타던 사람입니다. `
      + `${r5Survey}. 승용차를 타던 사람이 실제로 갈아타는지 설치 뒤에 이용자 설문으로 확인해야 합니다.`,
      [], { lca_t: cs.lca_t, satisfaction: finalU.carbon, car_share_pct: cs.car_share_pct, lca_survey_t: cs.lca_survey_t, official_t: cs.official_t });
    say(r5, 'welfare', 'accept',
      `${M ? `수용합니다. ${WITH}추가 이용은 연 ${num(man(cs.trips), 1)}만 건이고 더해지는 몫은 제 안의 ${pct(finalU.welfare)}입니다. 주민 ${cs.improved}명의 대여소가 가까워집니다.` : `수용합니다. 추가 이용은 연 ${num(man(cs.trips), 1)}만 건으로 제 안의 ${pct(finalU.welfare)}이고, 주민 ${cs.improved}명의 대여소가 가까워집니다.`}`
      + `${cs.blind_after ? ` 대여소까지 ${opt.blind_m}m 넘게 걷는 주민이 ${cs.blind_after}명 남습니다. 다음 차수 후보로 남겨 주십시오.` : cs.blind_before ? ` ${opt.blind_m}m 넘게 걷던 주민 ${cs.blind_before}명이 모두 ${opt.blind_m}m 안으로 들어옵니다.` : ''}`,
      [], { trips: cs.trips, satisfaction: finalU.welfare, improved: cs.improved, blind_left: cs.blind_after });
    say(r5, 'budget', 'accept',
      (`수용합니다. ${M ? `내 핀까지 ${M + consensus.length}곳` : `${consensus.length}곳`}에 연 ${won(cs.cost_krw)}이 들고, ${CAPPED}은 연 ${sgn(cs.capped_t)}톤, 1톤당 ${cs.cost_per_capped_t ? won(cs.cost_per_capped_t) : '비용을 계산할 수 없는 수준'}입니다. `
      + `${cs.heaviest && cs.heaviest.ratio > 1 ? `${cs.heaviest.label} 대여소는 하루 대여·반납이 하루 적정량의 ${num(cs.heaviest.ratio, 1)}배로 잡혀 있어 거치대를 늘리지 않으면 그만큼은 실현되지 않습니다. ` : ''}`
      // 한 곳뿐이면 설치 순서를 말할 것이 없다
      + `${phase1 < order.length ? `설치는 ${names(order.slice(0, phase1))}부터 하십시오. 이 ${phase1}곳만으로 ${M ? '더해지는 ' : ''}감축량의 ${num(100 * cum[phase1 - 1].scores.budget / cs.scores.budget)}%를 얻습니다.` : order.length > 1 ? '설치는 감축이 빨리 쌓이는 순서로 하십시오.' : ''}`).trimEnd(),
      [...order.slice(0, phase1), ...(cs.heaviest ? [cs.heaviest.c] : [])], { cost_krw: cs.cost_krw, capped_t: cs.capped_t, cost_per_capped_t: cs.cost_per_capped_t, heaviest_site: cs.heaviest ? { site: cs.heaviest.label, times_cap: cs.heaviest.ratio } : null, phase1_sites: order.slice(0, phase1).map(c => labels[c]), phase1_share: phase1Share });

    const supporters = c => ADVOCATES.filter(k => solo[k].includes(c));
    // 자리별 사실(sites)은 읽을 때 계산한다. 탭 2의 핵심 대화만 쓰는 값이라, 곳수를 바꿀 때마다 미리 계산하지 않는다.
    const plan = (key, title, sel, extra = {}) => {
      let sites = null;
      return { key, title, ids: idsOf(sel), summary: summarize(sel), satisfaction: U(sel), ...extra, get sites() { return (sites ??= sel.map(c => siteFacts(sel, c))); } };
    };
    const result = {
      n, spacing_m: spacing, pool_size: pool.length, candidates: C, cap_per_station_per_day: capPerStation, unit_cost_krw: unitCost, blind_m: opt.blind_m,
      agents: AGENTS, best, fixed: fixedInfo(),
      plans: {
        carbon: plan('carbon', '탄소감축 안', solo.carbon, { agent: 'carbon', matches: matchNote(solo.carbon, stored('C'), '전략 C') }),
        welfare: plan('welfare', '교통복지 안', solo.welfare, { agent: 'welfare', matches: matchNote(solo.welfare, stored('B'), '전략 B') }),
        budget: plan('budget', '예산효율 안', solo.budget, { agent: 'budget', matches: null, compact: compactInfo }),
        consensus: plan('consensus', '최종 합의안', consensus, { agent: 'mediator', matches: null }),
      },
      reference: Object.fromEntries(Object.values(reference).map(r => [r.key, plan(r.key, '전략 ' + r.key, r.sel)])),
      starts: starts.map(st => ({ key: st.key, name: st.name, min_start: st.min_start, min_final: st.min_final, moves: st.moves, chosen: st === win })),
      // 채택한 초안과, 거기서 한 곳씩 바꿔 온 교환(탭 2의 핵심 대화가 인용한다)
      draft: {
        key: win.key, name: win.name, ids: idsOf(win.sel), min_start: win.min_start, min_final: win.min_final, best_solo_min: bestSoloMin,
        moves: win.run.moves.map(mv => ({ kind: mv.kind, out: mv.out === undefined ? null : cands[mv.out].id, in: mv.in === undefined ? null : cands[mv.in].id, min_before: U(mv.before).min, min_after: U(mv.after).min })),
      },
      rounds,
      consensus: {
        ids: idsOf(consensus), order: idsOf(order), phase1, phase1_share: phase1Share,
        cumulative_capped_t: cum.map(s => s.capped_t),
        sites: order.map((c, k) => ({ ...siteFacts(consensus, c), order: k + 1, supporters: supporters(c) })),
        satisfaction: finalU,
        pareto: { swaps_checked: swapsChecked, dominating: dominating + dominatedBy.length, dominated_by: dominatedBy },
      },
      labelOf: id => labels[idx(id)] ?? id,
    };
    result.elapsed_ms = (globalThis.performance ?? Date).now() - t0;
    cache.set(n, result);
    return result;
  }
  function matchNote(sel, storedSel, name) {
    if (!storedSel.length) return null;
    const hit = sel.filter(c => storedSel.includes(c)).length;
    return hit === sel.length && sel.length === storedSel.length ? `${name}와 같은 입지` : `${name}와 ${Math.max(sel.length, storedSel.length)}곳 중 ${hit}곳이 같음`;
  }
  // 내 핀이 후보지를 모두 가려 더 놓을 자리가 없을 때의 빈 결과(화면이 같은 모양으로 읽는다)
  function nothingLeft(n) {
    const empty = summarize([]), u = { carbon: 1, welfare: 1, budget: 1, min: 1, sum: 3, lowest: 'carbon' };
    const plan = (key, title, agent) => ({ key, title, ids: [], summary: empty, satisfaction: u, sites: [], agent, matches: null });
    return {
      n, spacing_m: spacing, pool_size: 0, candidates: C, cap_per_station_per_day: capPerStation, unit_cost_krw: unitCost, blind_m: opt.blind_m,
      agents: AGENTS, best: { carbon: 0, welfare: 0, budget: 0 }, fixed: fixedInfo(),
      plans: { carbon: plan('carbon', '탄소감축 안', 'carbon'), welfare: plan('welfare', '교통복지 안', 'welfare'), budget: plan('budget', '예산효율 안', 'budget'), consensus: plan('consensus', '최종 합의안', 'mediator') },
      reference: {}, starts: [], draft: null,
      rounds: [{ id: 'r1', title: '1라운드 · 각자의 안', lead: '', messages: [{ id: 'm1', agent: 'mediator', kind: 'decide', text: `${M ? `내 핀에서 ${num(pinGap)}m 안에 후보지가 모두 들어 있어 ` : ''}더 놓을 수 있는 후보지가 없습니다.`, sites: [], facts: { candidates: C, blocked_candidates: blockedIds.length }, to: null }] }],
      consensus: { ids: [], order: [], phase1: 0, phase1_share: null, cumulative_capped_t: [], sites: [], satisfaction: u, pareto: { swaps_checked: 0, dominating: 0, dominated_by: [] } },
      labelOf: id => labels[idx(id)] ?? id, elapsed_ms: 0,
    };
  }

  return {
    negotiate,
    pool: () => idsOf(pool), blocked: () => blockedIds.slice(), pinsOnly: () => pinsOnly,
    isFeasible: ids => isFeasibleSet(ids.map(idx)),
    // 미리 계산한 전략이 없는 자치구에서 쓰는 전략 A·B·C(5편과 같은 규칙). fill: true 면 모자란 곳을 채워 K곳을 맞춘다(같은 곳수 비교용).
    strategy(key, k, { fill = false } = {}) { return idsOf(strategySel(key, k, fill)); },
    // 배치 전체(내 핀 + ids)의 수치 요약. 화면과 대화가 같은 값을 쓴다.
    summary: ids => summarize(ids.map(idx)),
    // 시험용 창구: 빠른 평가기와 탐색을 바깥에서 불러 본다
    lab: {
      scores: ids => scoresOf(ids.map(idx)),
      official: ids => summarize(ids.map(idx)).scores,
      optimize: (objective, n, requireGain, starts = []) => idsOf(optimize(objective, n, requireGain, starts.map(st => st.map(idx)))),
      localSearch: (ids, objective, n) => { const r = localSearch(ids.map(idx), objective, n, false); return { ids: idsOf(r.sel), moves: r.moves.length }; },
    },
  };
}

export function createNegotiator(engine, district, options = {}) {
  const shared = prepare(engine, district, options);
  const { labels, model, opt } = shared;
  const idx = id => model.candidateIndex(id);
  const base = createContext(shared, []);
  // 핀 조합별 맥락. 좌표(소수 6자리)와 순서가 같으면 같은 맥락을 다시 쓴다.
  const recent = [];
  function context(fixed = []) {
    if (!fixed?.length) return base;
    const points = fixed.map((p, k) => ({ lon: Number(p.lon), lat: Number(p.lat), label: p.label ?? `내 핀 #${k + 1}` }));
    if (points.some(p => !Number.isFinite(p.lon) || !Number.isFinite(p.lat))) throw new Error('내 핀의 좌표가 올바르지 않습니다');
    const key = points.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)},${p.label}`).join(';');
    const at = recent.findIndex(x => x.key === key);
    const hit = at >= 0 ? recent.splice(at, 1)[0] : { key, ctx: createContext(shared, points) };
    recent.unshift(hit);
    if (recent.length > opt.max_contexts) recent.length = opt.max_contexts;
    return hit.ctx;
  }

  return {
    /** n곳을 협상한다. options.fixed: 이미 놓인 것으로 보는 내 핀 [{lon, lat}] (없으면 기존 대여소만 전제) */
    negotiate: (n, { fixed = [] } = {}) => context(fixed).negotiate(n),
    context,
    spacing_m: shared.spacing, pin_gap_m: shared.pinGap,
    pool: () => base.pool(), labelOf: id => labels[idx(id)] ?? id,
    isFeasible: ids => base.isFeasible(ids),
    strategy: (key, k, o) => base.strategy(key, k, o),
    labelsOf: ids => ids.map(id => labels[idx(id)] ?? id),
    lab: base.lab,
  };
}
