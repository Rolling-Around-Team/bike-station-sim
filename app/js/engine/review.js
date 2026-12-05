// 지도에 직접 찍은 지점(핀)을 네 에이전트가 각자의 잣대로 심사한다: 추천(O) · 조건부(△) · 비추천(X).
// 판정에 쓰는 수치는 모두 계산 엔진(engine.evaluate)의 값이고, 이 파일은 그 값을 기준과 견주어 문장으로 옮길 뿐이다. DOM에 기대지 않는다.
//
//   탄소감축  그 한 곳만 놓았을 때 확장 LCA 순감축이 0보다 큰가(= 승용차 대체 비중이 손익분기를 넘는가). 순배출이면 X.
//   교통복지  추가 이용 건수, 대여소가 멀던 주민(300m 밖)의 접근 개선, 주변 대중교통·학교·생활거점의 대여소 거리 단축.
//   예산효율  기존 대여소·다른 핀과 200m 안이면 중복 투자(X), 설치제한구역(X), 처리 상한을 넣은 감축 1톤당 비용.
//   정책조정  세 판정을 모아 최종 권고를 내고, 주변에 더 나은 후보 거점이 있으면 한 곳을 제안한다.
import { distanceMatrix } from './geo.js';
import { createShapeIndex } from './shape.js';
import { josa } from './negotiation.js';

export const REVIEW_DEFAULTS = {
  duplicate_m: 200,              // 기존 대여소·다른 핀과 이보다 가까우면 중복 투자로 본다(후보지 규칙의 min_gap_existing_m이 있으면 그 값)
  blind_m: 300,                  // 접근 사각: 집이나 목적지에서 대여소까지 이보다 멀리 걷는 주민
  poi_near_m: 150,               // 핀 주변 생활거점으로 보는 거리
  poi_gain_m: 100,               // 생활거점의 대여소 거리가 이만큼 줄면 접근 개선으로 본다
  snap_m: 15,                    // 후보 거점 위에 놓은 것으로 보는 거리
  welfare_trips_share: 0.5,      // 추가 이용이 기존 대여소 평일 평균 대여의 이 비율 이상이면 편의 개선이 크다고 본다
  welfare_blind_trips_per_day: 10,   // 접근 사각 주민이 가까워질 때 함께 요구하는 최소 추가 이용(건/평일)
  cost_ok_krw_per_t: 3e6,        // 감축 1톤당 비용: 이 이하면 추천
  cost_warn_krw_per_t: 1e7,      // 이 이하면 조건부, 넘으면 비추천
  alt_radius_m: 500,             // 대안 후보 거점을 찾는 반경
};

export const MARK = { O: { mark: 'O', label: '추천' }, T: { mark: '△', label: '조건부' }, X: { mark: 'X', label: '비추천' } };
export const DECISION = {
  recommend: { key: 'recommend', label: '설치 적극 권장' },
  adjust: { key: 'adjust', label: '위치 미세조정 권고' },
  reconsider: { key: 'reconsider', label: '재검토 권고' },
};
export const ZONE_LABEL = { water: '수면', airport_restricted: '공항 제한구역', park_sport: '공원·체육 부지', military: '군사 구역' };
const POI_LABEL = { 버스정류장: '버스정류장', 지하철역: '지하철역', 학교: '학교', 쇼핑시설: '상점·시장', 오피스_업무시설: '업무시설' };
const SCORE = { O: 2, '△': 1, X: 0 };

const num = (v, d = 0) => (Number.isFinite(v) ? Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');
const sgn = (v, d = 1) => `${v < 0 ? '−' : ''}${num(v, d)}`;
// 문장에 넣는 탄소량: 0.1톤이 안 되면 kg으로 적는다("0.0 t"로 보이지 않게). signed면 순배출(음수)에 − 를 붙인다.
const mass = (v, signed = false) => {
  const a = Math.abs(v), neg = signed && v < 0 ? '−' : '';
  if (!(a > 0)) return '0 t';
  if (a >= 0.095) return `${neg}${num(a, 1)} t`;
  return a * 1000 < 1 ? `${neg}1 kg 미만` : `${neg}${num(a * 1000)} kg`;
};
const man = v => v / 1e4;
const won = v => (Math.abs(v) >= 1e8 ? `${num(v / 1e8, 2)}억 원` : `${num(man(v))}만 원`);

export function createReviewer(engine, district, options = {}) {
  const model = engine.model, P = engine.params;
  const opt = { ...REVIEW_DEFAULTS, ...(district.candidateRules?.min_gap_existing_m ? { duplicate_m: district.candidateRules.min_gap_existing_m } : {}), ...options };
  const cands = model.candidates, C = cands.length, nRes = model.n;
  const weight = model.population.weight_per_resident;
  const avgRentals = P.ops_weekday_rentals / P.ops_stations;            // 기존 대여소 1곳의 평일 평균 대여
  const capPerStation = 2 * avgRentals;                                 // 대여 + 반납
  const unitCost = P.station_opex_krw + P.bikes_per_station * P.bike_price_krw.base / P.bike_life_years;
  const boundary = createShapeIndex(district.boundary);
  const dongs = district.dongs ? createShapeIndex(district.dongs) : null;
  const zones = district.zones ? createShapeIndex(district.zones) : null;
  const dongName = c => (!c?.admin_dong || c.admin_dong === '해당없음' ? '' : c.admin_dong);

  const distTo = (point, targets) => (targets.length ? distanceMatrix([[point.lon, point.lat]], targets) : new Float64Array(0));
  const nearestOf = (dists, items) => { let k = -1, best = Infinity; for (let i = 0; i < dists.length; i++) if (dists[i] < best) { best = dists[i]; k = i; } return k < 0 ? null : { item: items[k], index: k, dist: best }; };

  /** 지점의 자리 정보: 경계 안인지, 행정동, 제한구역, 가장 가까운 생활거점·기존 대여소 */
  function locate(lon, lat) {
    const point = { lon, lat };
    const dc = distTo(point, cands), ds = distTo(point, district.stations);
    const nc = nearestOf(dc, cands), ns = nearestOf(ds, district.stations);
    const zone = zones?.find(lon, lat) ?? null;
    const dong = dongs?.find(lon, lat)?.dong_name ?? (nc && nc.dist <= 800 ? dongName(nc.item) : '') ?? '';
    const pois = [];
    for (let k = 0; k < C; k++) {
      if (dc[k] > opt.poi_near_m) continue;
      const before = cands[k].nearest_existing_m ?? null;
      pois.push({ id: cands[k].id, name: cands[k].name, category: cands[k].category ?? '', kind: POI_LABEL[cands[k].category] ?? cands[k].category ?? '거점', dist: dc[k], before, after: before === null ? dc[k] : Math.min(before, dc[k]), gain: before === null ? 0 : Math.max(0, before - dc[k]) });
    }
    pois.sort((a, b) => a.dist - b.dist);
    return {
      lon, lat, inside: boundary.contains(lon, lat), dong: dong || '',
      zone: zone ? { category: zone.mask_category ?? 'restricted', label: ZONE_LABEL[zone.mask_category] ?? '설치제한구역' } : null,
      poi: pois[0] ?? null, pois,
      snapped: nc && nc.dist <= opt.snap_m ? nc.item.id : null,
      station: ns ? { id: ns.item.id, name: ns.item.name, dist: ns.dist } : null,
    };
  }

  /** 핀 이름표. 가까운 생활거점이 있으면 그 이름을, 없으면 '사용자 지정 #n · 행정동' */
  function labelOf(place, order) {
    const dong = place.dong || district.name;
    if (place.poi) return place.snapped === place.poi.id ? `${place.poi.name} (${dong})` : `${place.poi.name} 인근 (${dong})`;
    return `사용자 지정 #${order} · ${dong}`;
  }

  // --- 한 곳만 놓았을 때의 수치(다른 핀과 무관하므로 좌표별로 한 번만 계산해 둔다) -------------------------
  const soloCache = new Map();
  function solo(point, candidateId = null) {
    const key = candidateId ? `c:${candidateId}` : `${point.lon.toFixed(6)},${point.lat.toFixed(6)}`;
    if (soloCache.has(key)) return soloCache.get(key);
    const r = candidateId ? engine.evaluate([candidateId], { bootstrap: true }) : engine.evaluate([], { extra: [point], bootstrap: true });
    const me = candidateId ? model.candidateIndex(candidateId) : C;
    const a = r.annual, m = r.metrics;
    let load = 0, improved = 0, improvedCar = 0, cut = 0, blind = 0, blindImproved = 0, blindResolved = 0;
    for (let i = 0; i < nRes; i++) {
      const res = model.residents[i];
      const isBlind = Boolean(res.model) && (model.h0[i] > opt.blind_m || model.g0[i] > opt.blind_m);
      if (isBlind) blind++;
      const closer = r.dist.h[i] < model.h0[i] || r.dist.g[i] < model.g0[i];
      if (isBlind && closer) { blindImproved++; if (r.dist.h[i] <= opt.blind_m && r.dist.g[i] <= opt.blind_m) blindResolved++; }
      if (!(r.dp[i] > 0)) continue;
      improved++; if (res.direct_car) improvedCar++;
      cut += (model.h0[i] + model.g0[i]) - (r.dist.h[i] + r.dist.g[i]);
      const e = P.legs_per_day * r.dp[i] * weight;
      if (r.dist.hi[i] === me) load += e;
      if (r.dist.gi[i] === me) load += e;
    }
    const rho = load > capPerStation ? capPerStation / load : 1;
    const capped = a.er_official_direct_t * rho;            // 한 곳뿐이라 모든 증분이 이 대여소를 지난다
    const out = {
      result: r,
      trips: a.delta_trips_per_year, trips_per_day: a.throughput.induced_trips_per_day,
      car_share_pct: m.share_car_pkm_pct, car_share_trips_pct: m.share_car_candidates_pct,
      other_share_pct: m.delta_trips > 0 ? 100 - m.share_car_candidates_pct : 0,
      breakeven_lca_pct: m.breakeven_car_share_lca_pct,
      lca_t: a.er_lca_direct_t, lca_lo: r.interval.er_lca_direct_t.p2_5, lca_hi: r.interval.er_lca_direct_t.p97_5,
      official_t: a.er_official_direct_t, capped_t: capped, cost_per_capped_t: capped > 0 ? unitCost / capped : null,
      load_per_day: load, load_ratio: load / capPerStation,
      improved, improved_car: improvedCar, mean_cut_m: improved ? cut / improved : 0,
      blind, blind_improved: blindImproved, blind_resolved: blindResolved,
    };
    soloCache.set(key, out);
    return out;
  }

  // --- 판정 ---------------------------------------------------------------------------------
  function judgeCarbon(s) {
    if (!(s.trips > 0)) {
      return { ...MARK.T, reason: `표본 주민 ${num(nRes)}명 가운데 이 자리 덕분에 대여소가 가까워지는 사람이 없어 감축 효과를 확인할 수 없습니다.`, facts: { lca_t: 0, trips: 0 } };
    }
    const facts = { lca_t: s.lca_t, car_share_pct: s.car_share_pct, breakeven_pct: s.breakeven_lca_pct, lca_lo: s.lca_lo, lca_hi: s.lca_hi };
    if (s.lca_t <= 0) {
      return { ...MARK.X, warn: '도보·대중교통 쏠림',
        reason: `승용차 대체 비중이 ${num(s.car_share_pct, 1)}%로 손익분기 ${num(s.breakeven_lca_pct, 1)}%에 못 미쳐, 제조·수리까지 넣은 전 과정으로는 연 ${mass(s.lca_t)} 순배출입니다. 늘어나는 이용의 ${num(s.other_share_pct)}%가 걷거나 대중교통을 타던 사람입니다.`, facts };
    }
    if (s.lca_lo < 0) {
      return { ...MARK.T,
        reason: `전 과정 순감축은 연 ${mass(s.lca_t, true)}이지만 주민 표본을 다시 뽑으면 0 아래까지 내려갑니다(${mass(s.lca_lo, true)} ~ ${mass(s.lca_hi, true)}). 승용차 대체 비중 ${num(s.car_share_pct, 1)}%, 손익분기 ${num(s.breakeven_lca_pct, 1)}%입니다.`, facts };
    }
    return { ...MARK.O,
      reason: `승용차 대체 비중이 ${num(s.car_share_pct, 1)}%로 손익분기 ${num(s.breakeven_lca_pct, 1)}%를 넘습니다. 제조·수리까지 뺀 전 과정 순감축이 연 ${mass(s.lca_t, true)}입니다.`, facts };
  }

  function judgeWelfare(s, place) {
    const bestPoi = place.pois.filter(p => p.gain >= opt.poi_gain_m).sort((a, b) => b.gain - a.gain)[0] ?? null;
    const poiText = bestPoi ? `${bestPoi.name}(${bestPoi.kind})에서 대여소까지 거리가 ${num(bestPoi.before)}m에서 ${num(bestPoi.after)}m로 줄어듭니다.` : '';
    const facts = { trips: s.trips, trips_per_day: s.trips_per_day, improved: s.improved, blind_improved: s.blind_improved, poi: bestPoi ? { name: bestPoi.name, before_m: bestPoi.before, after_m: bestPoi.after } : null };
    if (!(s.trips > 0)) {
      if (bestPoi) return { ...MARK.T, reason: `표본 주민의 이용 증가는 잡히지 않습니다. 다만 ${poiText}`, facts };
      const near = place.station && place.station.dist < opt.duplicate_m ? `가장 가까운 기존 대여소가 ${num(place.station.dist)}m 거리라 ` : '';
      return { ...MARK.X, reason: `${near}표본 주민 가운데 접근이 나아지는 사람이 없고, ${num(opt.poi_near_m)}m 안에 대여소가 먼 대중교통·학교·생활거점도 없습니다.`, facts };
    }
    const share = s.trips_per_day / avgRentals;
    const blind = s.blind_improved ? `대여소까지 ${num(opt.blind_m)}m 넘게 걷던 주민 ${s.blind_improved}명을 포함해 ` : '';
    const people = `${blind}표본 주민 ${s.improved}명의 접근 거리가 평균 ${num(s.mean_cut_m)}m 줄어듭니다.`;
    const big = share >= opt.welfare_trips_share || (s.blind_improved >= 1 && s.trips_per_day >= opt.welfare_blind_trips_per_day);
    if (big) {
      return { ...MARK.O, reason: `평일 하루 약 ${num(s.trips_per_day)}건(연 ${num(s.trips)}건)의 이용이 새로 생깁니다. ${people}${poiText ? ' ' + poiText : ''}`, facts };
    }
    return { ...MARK.T, reason: `추가 이용이 평일 하루 약 ${num(s.trips_per_day, s.trips_per_day < 10 ? 1 : 0)}건으로 기존 대여소 평균 대여 ${num(avgRentals)}건의 ${num(share * 100)}%에 그칩니다. ${people}`, facts };
  }

  function judgeBudget(s, place, nearestPin) {
    const facts = { unit_cost_krw: unitCost, capped_t: s.capped_t, cost_per_t: s.cost_per_capped_t, load_per_day: s.load_per_day, load_ratio: s.load_ratio, nearest_station_m: place.station?.dist ?? null, nearest_pin_m: nearestPin?.dist ?? null };
    if (place.zone) {
      // 놓을 수 없는 자리에도 근거가 되는 숫자를 붙인다: 가장 가까운 기존 대여소까지의 거리
      const nearby = place.station ? ` 가장 가까운 기존 대여소는 ${num(place.station.dist)}m 거리의 '${place.station.name}'입니다.` : '';
      return { ...MARK.X, hard: 'zone', warn: '설치제한구역', reason: `설치제한구역(${place.zone.label}) 안이라 대여소를 놓을 수 없는 자리입니다.${nearby}`, facts };
    }
    if (place.station && place.station.dist < opt.duplicate_m) {
      return { ...MARK.X, hard: 'duplicate', warn: '중복 투자 경고', reason: `중복 투자 경고: 기존 대여소 '${place.station.name}'에서 ${num(place.station.dist)}m 거리입니다(기준 ${num(opt.duplicate_m)}m). 연 ${won(unitCost)}을 들여 같은 수요를 나눠 갖게 됩니다.`, facts };
    }
    if (nearestPin && nearestPin.dist < opt.duplicate_m) {
      return { ...MARK.X, hard: 'duplicate', warn: '중복 투자 경고', reason: `중복 투자 경고: 내 핀 #${nearestPin.order}과 ${num(nearestPin.dist)}m 거리입니다(기준 ${num(opt.duplicate_m)}m). 두 곳 가운데 한 곳만 두는 편이 낫습니다.`, facts };
    }
    if (!(s.capped_t > 0)) {
      const why = s.trips > 0 ? `공식 인정 순감축이 0 이하(연 ${mass(s.official_t, true)})입니다` : '표본에서는 순감축이 잡히지 않습니다';
      return { ...MARK.X, reason: `한 곳에 연 ${won(unitCost)}이 드는데 ${why}. 감축 1톤당 비용을 낼 수 없습니다.`, facts };
    }
    const loadText = s.load_ratio > 1
      ? `하루 대여·반납이 ${num(s.load_per_day)}건으로 처리 상한 ${num(capPerStation)}건의 ${num(s.load_ratio, 1)}배라, 넘치는 수요는 빼고 셌습니다.`
      : `하루 대여·반납 ${num(s.load_per_day, s.load_per_day < 10 ? 1 : 0)}건으로 처리 상한 ${num(capPerStation)}건의 ${num(s.load_ratio * 100)}%입니다.`;
    const cost = `감축 1톤당 ${won(s.cost_per_capped_t)}입니다(연 ${won(unitCost)} ÷ 순감축 ${mass(s.capped_t)}).`;
    if (s.cost_per_capped_t <= opt.cost_ok_krw_per_t) return { ...MARK.O, reason: `${cost} ${loadText}`, facts };
    if (s.cost_per_capped_t <= opt.cost_warn_krw_per_t) return { ...MARK.T, reason: `${cost} 추천 기준 ${won(opt.cost_ok_krw_per_t)}보다 비쌉니다. ${loadText}`, facts };
    return { ...MARK.X, reason: `${cost} 기준 ${won(opt.cost_warn_krw_per_t)}을 넘습니다. ${loadText}`, facts };
  }

  const scoreOf = v => SCORE[v.carbon.mark] + SCORE[v.welfare.mark] + SCORE[v.budget.mark];
  const marksOf = v => ({ carbon: v.carbon.mark, welfare: v.welfare.mark, budget: v.budget.mark });

  function verdictsFor(point, place, others, candidateId = null) {
    const s = solo(point, candidateId);
    let nearestPin = null;
    if (others.length) {
      const d = distTo(point, others);
      for (let k = 0; k < others.length; k++) if (!nearestPin || d[k] < nearestPin.dist) nearestPin = { dist: d[k], order: others[k].order ?? k + 1 };
    }
    const verdicts = { carbon: judgeCarbon(s), welfare: judgeWelfare(s, place), budget: judgeBudget(s, place, nearestPin) };
    return { solo: s, verdicts, nearestPin };
  }

  // 주변에 더 나은 후보 거점이 있으면 한 곳(다른 핀과 겹치지 않는 곳 가운데 점수가 가장 높은 곳)
  function alternativeFor(point, others, baseScore) {
    const d = distTo(point, cands);
    let best = null;
    for (let k = 0; k < C; k++) {
      if (d[k] > opt.alt_radius_m || d[k] <= opt.snap_m) continue;
      const c = cands[k], cp = { lon: c.lon, lat: c.lat };
      const place = locate(c.lon, c.lat);
      if (place.zone) continue;
      const { solo: s, verdicts } = verdictsFor(cp, place, others, c.id);
      const score = scoreOf(verdicts), marks = Object.values(marksOf(verdicts));
      if (score <= baseScore || marks.filter(m => m === 'X').length > 1 || !marks.includes('O')) continue;      // 더 낫고, 그 자체로 쓸 만한 곳만
      if (!best || score > best.score || (score === best.score && (s.lca_t > best.lca_t || (s.lca_t === best.lca_t && s.trips > best.trips)))) {
        best = { id: c.id, name: c.name, label: labelOf(place, 0), lon: c.lon, lat: c.lat, dist_m: d[k], score, marks: marksOf(verdicts), lca_t: s.lca_t, trips: s.trips };
      }
    }
    return best;
  }

  function mediate(verdicts, place, alternative) {
    const marks = Object.values(marksOf(verdicts));
    const nO = marks.filter(m => m === 'O').length, nT = marks.filter(m => m === '△').length, nX = marks.filter(m => m === 'X').length;
    const dilemma = verdicts.carbon.mark === 'X' && verdicts.welfare.mark === 'O';
    const hard = verdicts.budget.hard ?? null;
    const decision = hard === 'zone' || nX >= 2 ? DECISION.reconsider : nX === 0 && nO >= 2 ? DECISION.recommend : DECISION.adjust;
    const tally = `추천 ${nO} · 조건부 ${nT} · 비추천 ${nX}`;
    let reason;
    if (decision === DECISION.recommend) reason = `세 에이전트의 판정이 ${tally}입니다. 비추천이 없어 설치를 권합니다.`;
    else if (hard === 'zone') reason = `설치제한구역이라 다른 판정과 무관하게 이 자리는 쓸 수 없습니다.`;
    else if (hard === 'duplicate') reason = `판정은 ${tally}입니다. 기존 대여소나 다른 핀과 ${num(opt.duplicate_m)}m 넘게 떨어지도록 자리를 옮기면 중복 투자를 피합니다.`;
    else if (dilemma) reason = verdicts.budget.mark === 'X'
      ? `탄소감축과 예산효율은 비추천, 교통복지는 추천으로 갈립니다. 이용은 늘지만 승용차 대체가 적어 탄소 사업으로는 다시 검토해야 하고, 생활 교통 확충으로 본다면 검토할 수 있는 자리입니다.`
      : `탄소감축은 비추천, 교통복지는 추천으로 갈립니다. 이용은 늘지만 승용차 대체가 적은 자리라, 생활 편의를 볼지 감축을 볼지 정해야 합니다.`;
    else if (decision === DECISION.reconsider) reason = `판정이 ${tally}입니다. 비추천이 둘 이상이라 이 자리는 다시 검토해야 합니다.`;
    else reason = `판정이 ${tally}로 갈립니다. 자리를 조금 옮겨 보거나 조건을 달아 검토할 만합니다.`;
    const alt = alternative ? ` 약 ${num(alternative.dist_m)}m 떨어진 ${josa(alternative.label, '은는')} 탄소 ${alternative.marks.carbon} · 복지 ${alternative.marks.welfare} · 예산 ${alternative.marks.budget}로 더 낫습니다.` : '';
    return { ...decision, tally: { O: nO, T: nT, X: nX }, dilemma, reason: reason + alt, alternative };
  }

  /**
   * 핀 목록을 심사한다.
   * @param pins [{lon, lat, place?}]  place는 locate()의 결과(없으면 여기서 구한다)
   * @returns 핀마다 { order, label, place, solo, verdicts, mediator, score }
   */
  function review(pins) {
    const placed = pins.map((p, k) => ({ lon: p.lon, lat: p.lat, order: k + 1, place: p.place ?? locate(p.lon, p.lat) }));
    return placed.map((p, k) => {
      const others = placed.filter((_, j) => j !== k);
      const { solo: s, verdicts } = verdictsFor(p, p.place, others);
      const score = scoreOf(verdicts);
      const alternative = score < 6 ? alternativeFor(p, others, score) : null;
      return { order: p.order, lon: p.lon, lat: p.lat, label: labelOf(p.place, p.order), place: p.place, solo: s, verdicts, score, marks: marksOf(verdicts), mediator: mediate(verdicts, p.place, alternative) };
    });
  }

  return {
    options: opt, locate, labelOf, review,
    // 화면의 "심사 기준" 설명에 쓰는 값
    criteria: { duplicate_m: opt.duplicate_m, blind_m: opt.blind_m, poi_near_m: opt.poi_near_m, poi_gain_m: opt.poi_gain_m, avg_rentals_per_day: avgRentals, cap_per_station_per_day: capPerStation,
      welfare_trips_per_day: opt.welfare_trips_share * avgRentals, welfare_blind_trips_per_day: opt.welfare_blind_trips_per_day, unit_cost_krw: unitCost, cost_ok_krw_per_t: opt.cost_ok_krw_per_t, cost_warn_krw_per_t: opt.cost_warn_krw_per_t, alt_radius_m: opt.alt_radius_m, has_zones: Boolean(zones) },
  };
}
