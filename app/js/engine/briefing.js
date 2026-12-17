// 탭 2의 핵심 대화를 만든다. 문장에 넣는 이름과 수치는 모두 협상 결과 · 핀 심사 결과(= 계산 엔진의 값)에서 가져온다.
//
//   keyIssues(result)   나머지 추천 입지를 어떻게 정했는지: 탄소감축 제안 → 교통복지 반론 → 예산효율 비용 검토 → 정책조정 조정 → 합의
//   jointReview(...)    목표 곳수를 직접 찍은 핀으로 다 채웠을 때: 그 조합 전체에 대한 네 에이전트의 합동 총평과 개선 권고
//
// 전체 발언은 result.rounds 에 그대로 있다. DOM에 기대지 않는다.
import { josa } from './negotiation.js';
import { DECISION } from './review.js';

const num = (v, d = 0) => (Number.isFinite(v) ? Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');
const sgn = (v, d = 1) => `${v < 0 ? '−' : ''}${num(v, d)}`;
const pct = u => `${u < 0 ? '−' : ''}${num(u * 100)}%`;
const man = v => v / 1e4;
const won = v => (Math.abs(v) >= 1e8 ? `${num(v / 1e8, 2)}억 원` : `${num(man(v))}만 원`);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
// 'A, B, C 3곳' / 'A, B, C, D, E 등 10곳'
const listed = (labels, max) => (labels.length <= max ? `${labels.join(', ')} ${labels.length}곳` : `${labels.slice(0, max).join(', ')} 등 ${labels.length}곳`);
// 자전거 제조·수리 탄소까지 뺀 결과: '제조·수리 탄소를 빼고도 연 12.3톤 감축됩니다' / '제조·수리 탄소를 포함하면 오히려 연 4.5톤 늘어납니다'
const net = t => (t < 0 ? `제조·수리 탄소를 포함하면 오히려 연 ${num(-t, 1)}톤 늘어납니다` : `제조·수리 탄소를 빼고도 연 ${num(t, 1)}톤 감축됩니다`);

/**
 * 나머지 추천 입지를 도출한 설득 · 합의 과정(말풍선 5개).
 * @param result negotiator.negotiate(n, { fixed })의 결과
 * @returns [{id, agent, kind, tag, text, sites}]  sites: 문장에 이름이 나오는 후보지 id
 */
export function keyIssues(result) {
  const { plans, consensus, draft } = result;
  const M = result.fixed?.count ?? 0;
  const label = id => result.labelOf(id);
  const out = [];
  const push = (id, agent, kind, tag, text, sites = []) => out.push({ id, agent, kind, tag, text, sites: [...new Set(sites)].filter(s => text.includes(label(s))) });
  if (!consensus.ids.length) {
    push('issue-decide', 'mediator', 'decide', '결정', result.rounds[0]?.messages[0]?.text ?? '더 놓을 수 있는 후보지가 없습니다.');
    return out;
  }
  const C = plans.carbon.summary, W = plans.welfare.summary, B = plans.budget.summary, F = plans.consensus.summary;
  const u = consensus.satisfaction;
  const WITH = M ? `내 핀 ${M}곳과 합쳐 ` : '';
  const ONTOP = M ? '내 핀 위에 ' : '';
  const same = sameSet(plans.carbon.ids, plans.welfare.ids);
  const car = s => num(s.car_share_pkm_pct, 1);

  // 1) 탄소감축: 승용차가 갈아타는 곳을 제안하고, 이용량만 본 배치에서는 탄소가 얼마나 남는지 수치로 견준다
  {
    const top = plans.carbon.sites.slice(0, 2);          // 단독안은 자기 잣대 기여가 큰 순서다
    const propose = !top.length ? `제 기준으로는 ${ONTOP}어디를 더해도 제조·수리 탄소까지 뺀 감축량이 줄어듭니다.`
      : `${top.length === 2 ? `${josa(top[0].label, '과와')} ${josa(top[1].label, '을를')}` : josa(top[0].label, '을를')} 넣어야 합니다. ${top[0].label} 대여소를 쓰게 될 주민 ${top[0].users}명 가운데 ${top[0].car_users}명이 승용차를 타던 사람입니다.`;
    const mine = top.length ? ` 제 안은 승용차 전환이 ${car(C)}%이고, ${net(C.lca_t)}.` : (M ? ` 내 핀만 놓았을 때는 ${net(C.lca_t)}.` : '');
    const rebut = same ? ` 교통복지 안도 같은 자리를 골랐습니다. ${WITH}승용차 전환은 ${car(C)}%이고, ${net(C.lca_t)}.`
      : W.lca_t < 0
        ? ` 교통복지 안처럼 이용량만 보고 놓으면 ${WITH}승용차 전환(${car(W)}%)이 부족해 자전거 제조·수리 탄소까지 빼면 오히려 연 ${num(-W.lca_t, 1)}톤 늘어납니다.${mine}`
        : ` 교통복지 안처럼 이용량만 보고 놓으면 ${WITH}승용차 전환이 ${car(W)}%이고, 제조·수리 탄소까지 뺀 감축량은 연 ${num(W.lca_t, 1)}톤${W.lca_t < C.lca_t ? '에 그칩니다' : '입니다'}.${mine}`;
    push('issue-carbon', 'carbon', same ? 'propose' : 'object', '제안', propose + rebut, top.map(s => s.id));
  }
  // 2) 교통복지: 생활 교통 사각지대를 메우려면 꼭 넣어야 할 거점을 설득한다
  {
    // 최종 추천에 든 곳 가운데 교통복지 단독안에도 있던 곳(이용을 가장 많이 늘리는 곳).
    // 단독안의 자리가 하나도 남지 않았으면, 최종 추천에서 이용을 가장 많이 늘리는 곳을 받아들이는 양보로 적는다.
    const byWelfare = (a, b) => b.marginal.welfare - a.marginal.welfare;
    const kept = consensus.sites.filter(s => s.supporters.includes('welfare')).sort(byWelfare)[0] ?? null;
    const must = kept ?? consensus.sites.slice().sort(byWelfare)[0];
    const blindM = num(result.blind_m);
    const fewer = C.trips < W.trips;
    const versus = same ? '' : `탄소감축 안대로면 ${WITH}추가 이용이 연 ${num(man(C.trips), 1)}만 건으로 제 안(${num(man(W.trips), 1)}만 건)`
      + (C.blind_before && W.blind_after < C.blind_after
        ? `${fewer ? '보다 적고' : '과 비슷하고'}, 대여소까지 ${blindM}m 넘게 걷던 주민 ${C.blind_before}명 가운데 ${C.blind_after}명이 그대로 남습니다. 제 안에서는 ${W.blind_after}명입니다. `
        : `${fewer ? '보다 적습니다' : '과 비슷합니다'}. `);
    const where = must.transit_hub ? '버스정류장·지하철역 앞 환승 거점이고, ' : Number.isFinite(must.nearest_existing_m) ? `가장 가까운 기존 대여소가 ${num(must.nearest_existing_m)}m 떨어진 곳이고, ` : '';
    const who = must.blind_users ? `주민 ${must.users}명이 새로 쓰게 되고, 그 가운데 ${must.blind_users}명은 ${blindM}m 넘게 걷던 주민입니다.` : `주민 ${must.users}명이 새로 쓰게 됩니다.`;
    const mine = plans.welfare.sites[0];
    const claim = kept || !mine ? `${josa(must.label, '은는')} 꼭 넣어야 합니다.` : `제 안의 ${mine.label} 대신 ${must.label}에 놓는다면 받아들이겠습니다.`;
    push('issue-welfare', 'welfare', kept ? 'object' : 'accept', kept ? (same ? '설득' : '반론') : '양보', `${versus}${claim} ${where}${who}`, [must.id, mine?.id].filter(Boolean));
  }
  // 3) 예산효율: 내 핀과 겹치는 자리, 하루 적정량을 넘는 자리, 감축 1톤당 비용을 따진다
  {
    const cap = num(result.cap_per_station_per_day);
    const parts = [], cite = [];
    if (M && result.fixed.blocked.length) parts.push(`내 핀에서 ${num(result.fixed.gap_m)}m 안에 있는 후보지 ${result.fixed.blocked.length}곳은 중복 투자라 처음부터 뺐습니다.`);
    const hv = [[W, '교통복지 안'], [F, '조정안']].map(([s, name]) => ({ s, name, h: s.heaviest })).find(x => x.h && x.h.ratio > 1);
    if (hv) { parts.push(`${hv.name}의 ${hv.h.label}에는 하루 대여·반납이 ${num(hv.h.load_per_day)}건으로, 하루 적정량(${cap}건)의 ${num(hv.h.ratio, 1)}배가 몰려 자전거가 넘치게 됩니다.`); cite.push(hv.s.ids[hv.s.sel.indexOf(hv.h.c)]); }
    else parts.push(`새 대여소 한 곳이 하루에 처리하는 대여·반납은 ${cap}건까지로 봅니다.`);
    // 뒤 문장의 첫머리: 감축은 하루 적정량까지만 계산한다
    const counted = hv ? '적정량까지만 계산하면' : '그렇게 세면';
    if (!B.n) parts.push(`${counted} ${ONTOP}어디를 더해도 감축이 늘지 않습니다. 교통복지 안은 ${WITH}${W.cost_per_capped_t ? `감축 1톤당 ${won(W.cost_per_capped_t)}입니다` : '줄어드는 탄소가 없어 1톤당 비용을 계산할 수 없습니다'}.`);
    else {
      const mine = B.cost_per_capped_t ? `감축 1톤당 ${won(B.cost_per_capped_t)}입니다` : '줄어드는 탄소가 남지 않습니다';
      parts.push(sameSet(plans.welfare.ids, plans.budget.ids) ? `${counted} ${WITH}${B.cost_per_capped_t ? `탄소 1톤을 줄이는 데 연 ${won(B.cost_per_capped_t)}이 듭니다` : '줄어드는 탄소가 남지 않습니다'}.`
        : W.cost_per_capped_t ? `${counted} ${WITH}교통복지 안은 감축 1톤당 ${won(W.cost_per_capped_t)}이고, 제 안은 ${mine}.`
          : `${counted} ${WITH}교통복지 안은 줄어드는 탄소가 남지 않아 1톤당 비용을 계산할 수 없고, 제 안은 ${mine}.`);
      const cp = plans.budget.compact;
      if (cp && cp.sites < B.n && cp.share !== null) parts.push(`제 안은 앞의 ${cp.sites}곳만으로 ${M ? '더해지는 ' : ''}감축의 ${num(100 * cp.share)}%를 얻습니다.`);
    }
    push('issue-budget', 'budget', 'warn', '비용 검토', parts.join(' '), cite.filter(Boolean));
  }
  // 4) 정책조정: 가장 불만이 큰 쪽부터 올리는 교환으로 조정한다
  {
    const swaps = draft.moves.filter(m => m.kind === 'swap'), adds = draft.moves.filter(m => m.kind === 'add');
    const shown = swaps.slice(0, 2).map(m => `${josa(label(m.out), '을를')} 빼고 ${josa(label(m.in), '을를')} 넣는 교환`);
    const how = swaps.length
      ? `${draft.name}에서 출발해 ${shown.join(', ')}${swaps.length > 2 ? ` 등 ${swaps.length}번의 교환` : ''}으로 최저 만족도를 ${pct(draft.min_start)}에서 ${pct(draft.min_final)}로 올렸습니다.`
      : adds.length ? `${draft.name}에 ${adds.length > 2 ? `${adds.slice(0, 2).map(m => label(m.in)).join(', ')} 등 ${adds.length}곳을` : josa(adds.map(m => label(m.in)).join(', '), '을를')} 더해 ${result.n}곳을 채웠고, 최저 만족도는 ${pct(draft.min_final)}입니다.`
        : `${draft.name}에서 한 곳을 바꿔 최저 만족도(${pct(draft.min_final)})를 더 올릴 교환이 없어 그대로 조정안으로 삼았습니다.`;
    const lead = swaps.length || adds.length ? '가장 불만이 큰 쪽부터 끌어올려, ' : '가장 불만이 큰 쪽부터 끌어올리려 했지만, ';
    push('issue-mediate', 'mediator', 'mediate', '조정', `한쪽 기준만 고집하면 다른 쪽 만족도가 ${pct(draft.best_solo_min)} 이하로 떨어집니다. ${lead}${how}`,
      [...swaps.slice(0, 2).flatMap(m => [m.out, m.in]), ...adds.slice(0, 2).map(m => m.in)]);
  }
  // 5) 정책조정: 합의(탭 1의 추천 목록)
  {
    const order = consensus.order;
    push('issue-decide', 'mediator', 'decide', '합의',
      `${M ? `내 핀 ${M}곳에 더할 ` : ''}최종 추천은 ${listed(order.map(label), 5)}입니다. 만족도는 탄소감축 ${pct(u.carbon)}, 교통복지 ${pct(u.welfare)}, 예산효율 ${pct(u.budget)}입니다. `
      + `${WITH}연간 ${num(man(F.trips), 1)}만 건의 이용이 ${F.lca_t < 0 ? `늘지만, 제조·수리 탄소를 포함하면 오히려 연 ${num(-F.lca_t, 1)}톤 늘어납니다` : `늘고, 제조·수리 탄소를 빼고도 연 ${num(F.lca_t, 1)}톤의 탄소를 줄입니다`}.`, order);
  }
  return out;
}

const TALLY_KEYS = { O: 'O', '△': 'T', X: 'X' };
// '추천 3곳 · 조건부 1곳' (0곳인 판정은 적지 않는다)
const counts = pairs => pairs.filter(([, n]) => n > 0).map(([name, n]) => `${name} ${n}곳`).join(' · ');
const tallyText = t => counts([['추천', t.O], ['조건부', t.T], ['비추천', t.X]]);
// '내 핀 #1, #3은' : 번호 목록 뒤에 마지막 번호의 받침에 맞는 조사를 붙인다
const pinsWith = (orders, pair) => { const last = String(orders[orders.length - 1]); return `내 핀 ${orders.map(o => `#${o}`).join(', ')}${josa(last, pair).slice(last.length)}`; };
const AGENT_NAME = { carbon: '탄소감축', welfare: '교통복지', budget: '예산효율' };

/**
 * 직접 찍은 핀으로 목표 곳수를 다 채웠을 때의 합동 총평(말풍선 4개)과 개선 권고.
 * @param negotiator createNegotiator()의 결과
 * @param pins     [{lon, lat, order}]  찍은 순서
 * @param reviews  reviewer.review(pins)의 결과(핀별 심사)
 * @param interval 배치 전체의 95% 구간(engine.evaluate의 interval). 없으면 구간 판단을 건너뛴다.
 */
export function jointReview({ negotiator, pins, reviews, interval = null, criteria = {} }) {
  const K = pins.length;
  const points = pins.map(p => ({ lon: p.lon, lat: p.lat }));
  const S = negotiator.context(points).pinsOnly();              // 배치 전체(기존 + 내 핀 K곳)의 수치
  const blindM = num(criteria.blind_m ?? 300), dupM = num(criteria.duplicate_m ?? negotiator.pin_gap_m);
  const tallies = {};
  for (const k of ['carbon', 'welfare', 'budget']) { tallies[k] = { O: 0, T: 0, X: 0 }; for (const r of reviews) tallies[k][TALLY_KEYS[r.marks[k]]]++; }
  const decisions = { recommend: 0, adjust: 0, reconsider: 0 };
  for (const r of reviews) decisions[r.mediator.key]++;
  const out = [];
  const push = (id, agent, kind, tag, text, sites = []) => out.push({ id, agent, kind, tag, text, sites });

  // 탄소감축
  {
    const bad = reviews.filter(r => r.marks.carbon === 'X').map(r => r.order);
    const text = !(S.trips > 0)
      ? `직접 고른 ${K}곳으로는 대여소가 가까워지는 주민이 없어 감축 효과를 확인할 수 없습니다. 핀별 판정은 ${tallyText(tallies.carbon)}입니다.`
      : `직접 고른 ${K}곳을 ${K > 1 ? '함께 ' : ''}놓으면 ${S.lca_t > 0
        ? `승용차 전환이 ${num(S.car_share_pkm_pct, 1)}%로 충분해 제조·수리 탄소를 빼고도 연 ${num(S.lca_t, 1)}톤 감축됩니다.`
        : `승용차 전환(${num(S.car_share_pkm_pct, 1)}%)이 부족해 자전거 제조·수리 탄소까지 빼면 오히려 연 ${num(-S.lca_t, 1)}톤 늘어납니다.`}`
        + `${S.lca_t > 0 && interval && interval.er_lca_direct_t.p2_5 < 0 ? ' 다만 이용 주민이 적어 실제 효과는 달라질 수 있습니다.' : ''}`
        + ` 핀별 판정은 ${tallyText(tallies.carbon)}입니다.${bad.length ? ` ${pinsWith(bad, '은는')} 한 곳만 놓으면 탄소가 오히려 늘어납니다.` : ''}`;
    push('joint-carbon', 'carbon', S.lca_t > 0 ? 'accept' : 'warn', '총평', text);
  }
  // 교통복지
  {
    const solved = S.blind_before - S.blind_after;
    const blind = !S.blind_before ? ''
      : solved <= 0 ? ` 대여소까지 ${blindM}m 넘게 걷던 주민 ${S.blind_before}명은 그대로 남습니다.`
        : S.blind_after ? ` 대여소까지 ${blindM}m 넘게 걷던 주민 ${S.blind_before}명 가운데 ${solved}명이 ${blindM}m 안으로 들어오고 ${S.blind_after}명이 남습니다.`
          : ` 대여소까지 ${blindM}m 넘게 걷던 주민 ${S.blind_before}명이 모두 ${blindM}m 안으로 들어옵니다.`;
    const lead = S.trips > 0 ? `추가 이용이 연 ${num(man(S.trips), 1)}만 건 늘고, 주민 ${S.improved}명의 대여소가 가까워집니다.` : '추가 이용이 늘지 않고, 대여소가 가까워지는 주민도 없습니다.';
    push('joint-welfare', 'welfare', S.trips > 0 ? 'accept' : 'warn', '총평', `${lead}${blind} 핀별 판정은 ${tallyText(tallies.welfare)}입니다.`);
  }
  // 예산효율
  {
    const dup = reviews.filter(r => r.verdicts.budget.hard === 'duplicate').map(r => r.order), zone = reviews.filter(r => r.verdicts.budget.hard === 'zone').map(r => r.order);
    const hv = S.heaviest_pin;
    push('joint-budget', 'budget', S.capped_t > 0 && !dup.length && !zone.length ? 'accept' : 'warn', '총평',
      `${K}곳에 연 ${won(S.cost_krw)}이 듭니다. ${S.cost_per_capped_t ? `하루 적정량까지만 계산한 감축량은 연 ${num(S.capped_t, 1)}톤이고, 탄소 1톤을 줄이는 데 연 ${won(S.cost_per_capped_t)}이 듭니다` : '하루 적정량까지만 계산하면 줄어드는 탄소가 남지 않아 1톤당 비용을 계산할 수 없습니다'}.`
      + `${dup.length ? ` ${pinsWith(dup, '은는')} 기존 대여소나 다른 핀과 ${dupM}m 안이라 중복 투자입니다.` : ''}`
      + `${zone.length ? ` ${pinsWith(zone, '은는')} 설치제한구역 안입니다.` : ''}`
      + `${hv && hv.ratio > 1 ? ` ${hv.label}에는 하루 대여·반납이 ${num(hv.load_per_day)}건으로, 하루 적정량의 ${num(hv.ratio, 1)}배가 몰립니다.` : ''}`
      + ` 핀별 판정은 ${tallyText(tallies.budget)}입니다.`);
  }
  // 정책조정: 종합과 개선 권고(가장 약한 핀 한 곳을 후보지로 바꿔 본다)
  let suggestion = null;
  {
    const weakest = reviews.slice().sort((a, b) => (a.score - b.score) || (a.solo.lca_t - b.solo.lca_t) || (a.order - b.order))[0];
    const others = points.filter((_, k) => k !== weakest.order - 1);
    const alt = negotiator.negotiate(1, { fixed: others });
    const site = alt.consensus.sites[0] ?? null;
    let advice = '';
    if (site) {
      const A = alt.plans.consensus.summary;
      const gain = { carbon: A.lca_t - S.lca_t, welfare: A.trips - S.trips, budget: A.capped_t - S.capped_t };
      const up = Object.entries(gain).filter(([k, v]) => v > (k === 'welfare' ? 1 : 0.005)).map(([k]) => k);
      const down = Object.entries(gain).filter(([k, v]) => v < -(k === 'welfare' ? 1 : 0.005)).map(([k]) => k);
      if (up.length >= 2) {
        suggestion = { pin: weakest.order, site: site.id, label: site.label, before: { lca_t: S.lca_t, trips: S.trips, capped_t: S.capped_t }, after: { lca_t: A.lca_t, trips: A.trips, capped_t: A.capped_t }, up, down };
        advice = ` 개선 권고: ${pinsWith([weakest.order], '을를')} ${josa(site.label, '으로로')} 옮기면 제조·수리 탄소까지 뺀 감축량이 연 ${sgn(S.lca_t)}톤에서 ${sgn(A.lca_t)}톤으로, 추가 이용이 연 ${num(man(S.trips), 1)}만 건에서 ${num(man(A.trips), 1)}만 건으로 바뀝니다.`
          + ` ${up.length === 3 ? '세 기준이 모두 나아집니다.' : `${up.map(k => AGENT_NAME[k]).join(' · ')} 기준이 ${down.length ? `나아지고 ${josa(down.map(k => AGENT_NAME[k]).join(' · '), '은는')} 줄어듭니다` : '나아집니다'}.`}`;
      } else advice = ` 가장 약한 ${pinsWith([weakest.order], '을를')} 후보지로 바꿔도 두 기준 이상이 함께 나아지는 자리는 없습니다.`;
    }
    push('joint-mediator', 'mediator', 'decide', '종합 · 개선 권고',
      `직접 고른 ${K}곳의 종합 판정은 ${counts([[DECISION.recommend.label, decisions.recommend], [DECISION.adjust.label, decisions.adjust], [DECISION.reconsider.label, decisions.reconsider]])}입니다.${advice}`, suggestion ? [suggestion.site] : []);
  }
  return { K, summary: S, tallies, decisions, bubbles: out, suggestion };
}
