#!/usr/bin/env node
// 에이전트 협상 엔진(app/js/engine/negotiation.js)의 자동 시험.
//
//   node scripts/test_negotiation.mjs [자치구 id, 기본 gangseo]
//
// 확인하는 것
// - 탐색에 쓰는 빠른 평가기가 계산 엔진(engine.evaluate) 값과 같은지
// - JS 탐색이 5편의 전략 B·C(파이썬, 250m 이격)를 같은 집합으로 재현하는지
// - 미리 계산한 전략(요약 파일)이 없어도 같은 자료에서 같은 단독안 · 합의안이 나오는지
// - N = 1~10의 합의안이 규칙(곳수, 중복 없음, 이격)을 지키고, 단독안보다 최저 만족도가 낮지 않으며,
//   한 곳을 바꾼 모든 조합 가운데 더 나은 안이 없는지(엔진 값으로 전수 검산)
// - 대화: 인용한 후보지 이름이 문장에 실제로 있고, 빈 문장·깨진 수치가 없는지, 같은 입력이면 같은 결과인지
// - 키 없이 도는지: 협상 엔진이 네트워크·LLM 모듈에 기대지 않는지
// - 내 핀을 전제로 한 협상: 핀이 이미 놓인 것으로 보고 나머지를 고르는지(핀 주변 후보지 제외, 배치 전체 수치가 엔진 값과 일치,
//   만족도는 핀 위에 더 얹는 효과, 한 곳을 바꾼 더 나은 안 없음), 핀이 없으면 결과가 그대로인지
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { loadDistrictFromDisk, loadParams, ROOT } from './_node_data.mjs';
import { createEngine } from '../app/js/engine/index.js';
import { createNegotiator, AGENTS, ADVOCATES, N_MIN, N_MAX, N_DEFAULT } from '../app/js/engine/negotiation.js';
import { keepsNumbers } from '../app/js/llm/index.js';
import { haversineM } from '../app/js/engine/geo.js';

const districtId = process.argv[2] ?? 'gangseo';
const district = loadDistrictFromDisk(districtId), params = loadParams();
const engine = createEngine(district, params);
const neg = createNegotiator(engine, district);
const checks = [];
const check = (id, ok, detail) => { checks.push({ id, ok: Boolean(ok), detail }); console.log(`${ok ? '통과' : '실패'}  ${id}${detail !== undefined ? '  ' + JSON.stringify(detail).slice(0, 260) : ''}`); };
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

// 1) 빠른 평가기와 엔진
{
  const pool = neg.pool();
  let seed = 20261221; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let worst = 0;
  for (let t = 0; t < 300; t++) {
    const n = 1 + Math.floor(rnd() * 10), ids = [];
    while (ids.length < n) { const id = pool[Math.floor(rnd() * pool.length)]; if (!ids.includes(id)) ids.push(id); }
    const fast = neg.lab.scores(ids), exact = neg.lab.official(ids);
    for (const k of ADVOCATES) worst = Math.max(worst, Math.abs(fast[k] - exact[k]) / Math.max(1, Math.abs(exact[k])));
  }
  check('fast_evaluator_matches_engine', worst <= 1e-9, { sets: 300, max_rel_diff: worst });
}

// 2) 5편 전략 재현(자료에 전략이 들어 있을 때)
const stored = district.summary?.strategies;
if (stored?.B && stored?.C) {
  const miss = [];
  for (let n = N_MIN; n <= N_MAX; n++) {
    if (!sameSet(neg.lab.optimize(s => [s.welfare], n, false), stored.B[n])) miss.push(`B${n}`);
    if (!sameSet(neg.lab.optimize(s => [s.official], n, true), stored.C[n])) miss.push(`C${n}`);
  }
  check('search_reproduces_part5_strategies', miss.length === 0, { n: `${N_MIN}~${N_MAX}`, mismatched: miss });
  // 미리 계산한 전략이 없는 자치구는 화면이 전략 A·B·C를 직접 고른다. 그 규칙이 5편과 같은지 강서구 자료로 확인한다(K = 1~15).
  const missAbc = [];
  for (let k = 1; k <= 15; k++) for (const key of ['A', 'B', 'C']) {
    const got = neg.strategy(key, k), want = stored[key][k];
    if (!(key === 'A' ? JSON.stringify(got) === JSON.stringify(want) : sameSet(got, want))) missAbc.push(`${key}${k}`);
  }
  check('in_browser_strategies_match_part5(A_B_C,K1-15)', missAbc.length === 0, { mismatched: missAbc });
  // 요약 파일(미리 계산한 전략)이 없어도 같은 자료에서는 같은 단독안 · 합의안이 나와야 한다.
  // 표준 자료 네 파일만 올린 구와, 변환 도구로 요약까지 만든 구가 서로 다른 답을 내지 않게 하는 조건이다.
  // (아래의 소요 시간 점검이 처음 계산하는 시간을 재므로, 여기서는 따로 만든 협상기를 쓴다)
  const full = createNegotiator(createEngine(district, params), district);
  const bare = createNegotiator(createEngine({ ...district, summary: null }, params), { ...district, summary: null });
  const differs = [];
  for (let n = N_MIN; n <= N_MAX; n++) {
    const a = full.negotiate(n), b = bare.negotiate(n);
    if (JSON.stringify(a.consensus.ids) !== JSON.stringify(b.consensus.ids)) differs.push(`합의안 N=${n}`);
    for (const k of ADVOCATES) if (!sameSet(a.plans[k].ids, b.plans[k].ids)) differs.push(`${AGENTS[k].name} 단독안 N=${n}`);
  }
  check('same_result_without_precomputed_summary', differs.length === 0, { n: `${N_MIN}~${N_MAX}`, differs });
}

// 3) N별 합의안
const perN = [];
let slowest = 0;
for (let n = N_MIN; n <= N_MAX; n++) {
  const t0 = performance.now();
  const r = neg.negotiate(n);
  const ms = performance.now() - t0; slowest = Math.max(slowest, ms);
  const ids = r.consensus.ids, u = r.consensus.satisfaction;
  const valid = ids.length === n && new Set(ids).size === n && ids.every(id => district.candidateById.has(id)) && neg.isFeasible(ids);
  const soloMin = Math.max(...ADVOCATES.map(k => r.plans[k].satisfaction.min));
  // 엔진 값으로 전수 검산: 한 곳을 바꾼 모든 조합
  const best = r.best, util = s => ADVOCATES.map(k => s[k] / best[k]);
  const base = util(neg.lab.official(ids)), baseMin = Math.min(...base), baseSum = base[0] + base[1] + base[2];
  let swaps = 0, better = 0, dominating = 0;
  for (let j = 0; j < ids.length; j++) for (const c of neg.pool()) {
    if (ids.includes(c)) continue;
    const next = ids.map((x, k) => (k === j ? c : x));
    if (!neg.isFeasible(next)) continue;
    swaps++;
    const v = util(neg.lab.official(next)), mn = Math.min(...v), sum = v[0] + v[1] + v[2];
    if (mn > baseMin + 0.005 || (mn >= baseMin - 1e-12 && sum > baseSum + 0.01)) better++;
    if (v.every((x, k) => x >= base[k] - 1e-12) && sum > baseSum + 0.01) dominating++;
  }
  const texts = r.rounds.flatMap(x => x.messages);
  const badText = texts.filter(m => !m.text || /undefined|NaN|null|Infinity|\[object|^\s|\s$| {2,}/.test(m.text) || !AGENTS[m.agent]);
  // 인용한 후보지는 문장에 이름이 있고, 문장에 나온 후보지 이름은 빠짐없이 인용 목록에 있다(눌러서 지도로 갈 수 있다)
  const missingLabel = texts.filter(m => m.sites.some(id => !m.text.includes(r.labelOf(id))) || district.candidates.some(c => m.text.includes(r.labelOf(c.id)) && !m.sites.includes(c.id)));
  const guard = texts.filter(m => !keepsNumbers(m.text, m.text));
  perN.push({ n, ms: Number(ms.toFixed(1)), valid, min: u.min, soloMin, swaps, better, dominating, messages: texts.length, badText: badText.length, missingLabel: missingLabel.length,
    satisfaction: Object.fromEntries(ADVOCATES.map(k => [k, Number(u[k].toFixed(4))])), consensus: ids.map(id => r.labelOf(id)) });
  check(`n${n}.consensus_valid`, valid, { ids: ids.length });
  check(`n${n}.min_satisfaction_not_below_solo_plans`, u.min >= soloMin - 1e-9, { consensus_min: Number(u.min.toFixed(4)), best_solo_min: Number(soloMin.toFixed(4)) });
  check(`n${n}.no_better_single_swap(engine_recheck)`, better === 0 && dominating === 0 && swaps === r.consensus.pareto.swaps_checked, { swaps_checked: swaps, better, dominating });
  check(`n${n}.dialogue_wellformed`, badText.length === 0 && missingLabel.length === 0 && guard.length === 0 && r.rounds.length === 5, { messages: texts.length, bad: badText.length, labels_missing: missingLabel.length });
}
check('default_n_is_5', N_DEFAULT === 5 && N_MIN === 1 && N_MAX === 10, { N_DEFAULT, N_MIN, N_MAX });
// 한 곳뿐인 합의안에는 설치 순서를 말하는 문장이 붙지 않는다
{
  const one = neg.negotiate(1), last = one.rounds[one.rounds.length - 1].messages.filter(m => m.agent === 'budget').pop();
  check('single_site_consensus_has_no_install_order_sentence', one.consensus.ids.length === 1 && one.consensus.order.length === 1 && Boolean(last) && !/순서/.test(last.text), { text: last?.text.slice(-60) });
}
check('negotiation_under_500ms_each', slowest < 500, { slowest_ms: Number(slowest.toFixed(1)) });

// 4) 같은 입력이면 같은 결과
{
  const a = createNegotiator(createEngine(district, params), district).negotiate(5), b = neg.negotiate(5);
  const flat = r => JSON.stringify([r.consensus.ids, r.rounds.map(x => x.messages.map(m => [m.agent, m.kind, m.text]))]);
  check('deterministic', flat(a) === flat(b), { consensus: b.consensus.ids.map(id => b.labelOf(id)) });
}

// 5) 키 없이 도는가: 협상 엔진은 네트워크·LLM 모듈을 쓰지 않는다
{
  const src = readFileSync(path.join(ROOT, 'app/js/engine/negotiation.js'), 'utf8');
  const imports = [...src.matchAll(/^import .* from '([^']+)';/gm)].map(m => m[1]);
  check('zero_key_engine_has_no_network_or_llm_dependency', !/fetch\(|XMLHttpRequest|WebSocket|import\(/.test(src) && imports.every(x => x.startsWith('./')) && !imports.some(x => x.includes('llm')), { imports });
}

// 6) 내 핀을 전제로 한 협상: "기존 대여소 + 내 핀"이 이미 놓였다고 보고 나머지 곳수를 고른다
const perPins = [];
{
  const base5 = neg.negotiate(5);
  const at = id => { const c = district.candidateById.get(id); return { lon: c.lon, lat: c.lat }; };
  const C = district.candidates.length;
  const cases = {
    // 합의안 1순위 자리에서 동쪽으로 약 26m: 그 자리를 내가 이미 찍은 경우
    one_near_top: [{ lon: at(base5.consensus.order[0]).lon + 0.0003, lat: at(base5.consensus.order[0]).lat }],
    // 후보 거점 두 곳을 그대로 찍은 경우
    two_on_candidates: [district.candidates[Math.floor(C / 3)], district.candidates[Math.floor((2 * C) / 3)]].map(c => ({ lon: c.lon, lat: c.lat })),
    // 합의안의 앞 네 곳을 그대로 찍어 한 곳만 남긴 경우
    four_on_consensus: base5.consensus.order.slice(0, 4).map(at),
  };
  const dist = (p, id) => { const c = district.candidateById.get(id); return haversineM(p.lat, p.lon, c.lat, c.lon); };
  let slowestPins = 0;
  for (const [name, pins] of Object.entries(cases)) {
    const n = 5 - pins.length;
    const t0 = performance.now();
    const r = neg.negotiate(n, { fixed: pins });
    const ms = performance.now() - t0; slowestPins = Math.max(slowestPins, ms);
    const ctx = neg.context(pins), ids = r.consensus.ids, u = r.consensus.satisfaction, gap = neg.pin_gap_m;
    // (가) 곳수 · 중복 · 이격, 내 핀에서 gap 안쪽의 후보지는 어느 안에도 없다
    const blocked = new Set(r.fixed.blocked);
    const everywhere = [...ids, ...ADVOCATES.flatMap(k => r.plans[k].ids), ...ctx.pool()];
    const minPinGap = Math.min(...ids.map(id => Math.min(...pins.map(p => dist(p, id)))));
    const blockedRight = district.candidates.every(c => blocked.has(c.id) === (Math.min(...pins.map(p => dist(p, c.id))) < gap));
    const valid = ids.length === n && new Set(ids).size === n && ctx.isFeasible(ids) && r.fixed.count === pins.length && r.fixed.gap_m === gap
      && everywhere.every(id => !blocked.has(id)) && minPinGap >= gap && blockedRight;
    check(`pins.${name}.rest_avoids_my_pins`, valid, { pins: pins.length, n, blocked: blocked.size, min_gap_to_pin_m: Math.round(minPinGap), gap_m: gap });
    // (나) 화면에 적는 수치는 배치 전체(기존 + 내 핀 + 추천)의 엔진 값, 만족도의 바탕(scores)은 내 핀 위에 더 얹는 효과
    const whole = engine.evaluate(ids, { extra: pins, bootstrap: false }).annual, only = engine.evaluate([], { extra: pins, bootstrap: false }).annual;
    const S = r.plans.consensus.summary, rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));
    const numbersOk = rel(S.lca_t, whole.er_lca_direct_t) <= 1e-9 && rel(S.trips, whole.delta_trips_per_year) <= 1e-9 && rel(S.official_t, whole.er_official_direct_t) <= 1e-9
      && rel(S.scores.carbon, whole.er_lca_direct_t - only.er_lca_direct_t) <= 1e-9 && rel(S.scores.welfare, whole.delta_trips_per_year - only.delta_trips_per_year) <= 1e-9
      && rel(r.fixed.base.lca_t, only.er_lca_direct_t) <= 1e-9 && S.n_total === n + pins.length;
    check(`pins.${name}.numbers_are_whole_layout_engine_values`, numbersOk, { lca_t: Number(S.lca_t.toFixed(3)), pins_only_lca_t: Number(only.er_lca_direct_t.toFixed(3)), added_lca_t: Number(S.scores.carbon.toFixed(3)) });
    // (다) 빠른 평가기와 엔진(핀이 있는 맥락)
    let seed = 20261221 + pins.length; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pool = ctx.pool(); let worst = 0;
    for (let t = 0; t < 100; t++) {
      const m = 1 + Math.floor(rnd() * 5), pick = [];
      while (pick.length < Math.min(m, pool.length)) { const id = pool[Math.floor(rnd() * pool.length)]; if (!pick.includes(id)) pick.push(id); }
      const fast = ctx.lab.scores(pick), exact = ctx.lab.official(pick);
      for (const k of ADVOCATES) worst = Math.max(worst, Math.abs(fast[k] - exact[k]) / Math.max(1, Math.abs(exact[k])));
    }
    check(`pins.${name}.fast_evaluator_matches_engine`, worst <= 1e-9, { sets: 100, max_rel_diff: worst });
    // (라) 단독안보다 최저 만족도가 낮지 않고, 한 곳을 바꾼 더 나은 안이 없다(세 잣대의 단독 최선이 모두 양수일 때 엔진 값으로 전수 검산)
    const soloMin = Math.max(...ADVOCATES.map(k => r.plans[k].satisfaction.min));
    check(`pins.${name}.min_satisfaction_not_below_solo_plans`, u.min >= soloMin - 1e-9, { consensus_min: Number(u.min.toFixed(4)), best_solo_min: Number(soloMin.toFixed(4)) });
    const best = r.best, positive = ADVOCATES.every(k => best[k] > 1e-9);
    let swaps = 0, better = 0, dominating = 0;
    if (positive) {
      const util = s => ADVOCATES.map(k => s[k] / best[k]);
      const b = util(ctx.lab.official(ids)), bMin = Math.min(...b), bSum = b[0] + b[1] + b[2];
      for (let j = 0; j < ids.length; j++) for (const c of pool) {
        if (ids.includes(c)) continue;
        const next = ids.map((x, k) => (k === j ? c : x));
        if (!ctx.isFeasible(next)) continue;
        swaps++;
        const v = util(ctx.lab.official(next)), mn = Math.min(...v), sum = v[0] + v[1] + v[2];
        if (mn > bMin + 0.005 || (mn >= bMin - 1e-12 && sum > bSum + 0.01)) better++;
        if (v.every((x, k) => x >= b[k] - 1e-12) && sum > bSum + 0.01) dominating++;
      }
    }
    check(`pins.${name}.no_better_single_swap(engine_recheck)`, better === 0 && dominating === 0 && r.consensus.pareto.dominating === 0 && (!positive || swaps === r.consensus.pareto.swaps_checked), { rechecked: positive, swaps_checked: swaps, better, dominating });
    // (마) 대화: 깨진 문장 없음, 후보지 이름 인용 일치, 첫 발언이 내 핀을 전제로 둔다
    const texts = r.rounds.flatMap(x => x.messages);
    const badText = texts.filter(m => !m.text || /undefined|NaN|null|Infinity|\[object|^\s|\s$| {2,}/.test(m.text) || !AGENTS[m.agent]);
    const missingLabel = texts.filter(m => m.sites.some(id => !m.text.includes(r.labelOf(id))) || district.candidates.some(c => m.text.includes(r.labelOf(c.id)) && !m.sites.includes(c.id)));
    const opening = texts[0];
    check(`pins.${name}.dialogue_wellformed`, badText.length === 0 && missingLabel.length === 0 && r.rounds.length === 5 && opening.agent === 'mediator' && opening.text.includes('내 핀') && texts.every(m => keepsNumbers(m.text, m.text)),
      { messages: texts.length, bad: badText.length, labels_missing: missingLabel.length, opening: opening.text.slice(0, 50) });
    // (바) 같은 핀이면 같은 결과(맥락을 다시 쓴다), 새로 만든 협상기도 같은 답
    const again = neg.negotiate(n, { fixed: pins.map(p => ({ ...p })) });
    const fresh = createNegotiator(createEngine(district, params), district).negotiate(n, { fixed: pins });
    const flat = x => JSON.stringify([x.consensus.order, x.rounds.map(y => y.messages.map(m => [m.agent, m.kind, m.text]))]);
    check(`pins.${name}.deterministic`, again === r && flat(fresh) === flat(r), { consensus: r.consensus.order.map(id => r.labelOf(id)) });
    perPins.push({ case: name, pins: pins.length, n, ms: Number(ms.toFixed(1)), blocked: blocked.size, min_gap_to_pin_m: Math.round(minPinGap), satisfaction: Object.fromEntries(ADVOCATES.map(k => [k, Number(u[k].toFixed(4))])), consensus: r.consensus.order.map(id => r.labelOf(id)) });
  }
  check('pins.negotiation_under_500ms_each(including_setup)', slowestPins < 500, { slowest_ms: Number(slowestPins.toFixed(1)) });
  // 핀이 없으면 지금까지의 결과 그대로다
  check('pins.empty_fixed_is_the_plain_negotiation', neg.negotiate(5, { fixed: [] }) === neg.negotiate(5) && neg.negotiate(5).fixed.count === 0 && neg.negotiate(5).fixed.blocked.length === 0, {});
  // 내 핀이 후보지를 모두 가리면 빈 결과를 같은 모양으로 낸다
  {
    const c0 = district.candidates[0];
    const tiny = { ...district, candidates: [c0], candidateById: new Map([[c0.id, { ...c0, index: 0 }]]), summary: null };
    let r = null, error = null;
    try { r = createNegotiator(createEngine(tiny, params), tiny).negotiate(1, { fixed: [{ lon: c0.lon, lat: c0.lat }] }); } catch (e) { error = String(e); }
    check('pins.nothing_left_when_every_candidate_is_blocked', Boolean(r) && r.consensus.ids.length === 0 && r.consensus.sites.length === 0 && r.fixed.blocked.length === 1 && r.rounds.length === 1 && /더 놓을 수 있는 후보지가 없습니다/.test(r.rounds[0].messages[0].text),
      { error, text: r?.rounds[0].messages[0].text });
  }
}

const failed = checks.filter(c => !c.ok);
mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
writeFileSync(path.join(ROOT, 'reports', 'negotiation_test.json'), JSON.stringify({ district: districtId, passed: failed.length === 0, total: checks.length, failed: failed.length, per_n: perN, per_pins: perPins, checks }, null, 1) + '\n');
console.log(`협상 엔진 시험: ${checks.length - failed.length}/${checks.length} 통과`);
process.exit(failed.length ? 1 : 0);
