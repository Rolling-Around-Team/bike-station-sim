// 탭 2의 핵심 대화를 만든다. 문장에 넣는 이름과 수치는 모두 협상 결과 · 핀 심사 결과(= 계산 엔진의 값)에서 가져온다.
//
//   keyIssues(result)   나머지 추천 입지를 어떻게 정했는지: 탄소감축 제안·반박 → 교통복지 반박·설득 → 예산효율 견제 → 정책조정 중재 → 최종 합의
//   jointReview(...)    목표 곳수를 직접 찍은 핀으로 다 채웠을 때: 그 조합 전체에 대한 네 에이전트의 합동 총평과 개선 권고
//
// 전체 발언은 result.rounds 에 그대로 있다. DOM에 기대지 않는다.
import { josa } from './negotiation.js';

const num = (v, d = 0) => (Number.isFinite(v) ? Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');
const sgn = (v, d = 1) => `${v < 0 ? '−' : ''}${num(v, d)}`;
const pct = u => `${u < 0 ? '−' : ''}${num(u * 100)}%`;
const man = v => v / 1e4;
const won = v => (Math.abs(v) >= 1e8 ? `${num(v / 1e8, 2)}억 원` : `${num(man(v))}만 원`);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
// 'A, B, C 3곳' / 'A, B, C, D, E 등 10곳'
const listed = (labels, max) => (labels.length <= max ? `${labels.join(', ')} ${labels.length}곳` : `${labels.slice(0, max).join(', ')} 등 ${labels.length}곳`);
// '연 12.3 t 순감축' / '연 4.5 t 순배출'
const net = t => `연 ${num(t, 1)} t ${t < 0 ? '순배출' : '순감축'}`;
const perTon = s => (s.cost_per_capped_t ? won(s.cost_per_capped_t) : '산정 불가(순감축 없음)');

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
  const car = s => num(s.car_share_pkm_pct, 1), be = s => num(s.breakeven_lca_pct, 1);

  // 1) 탄소감축: 승용차가 갈아타는 곳을 제안하고, 이용량만 본 배치의 탄소 적자를 수치로 반박한다
  {
    const top = plans.carbon.sites.slice(0, 2);          // 단독안은 자기 잣대 기여가 큰 순서다
    const propose = !top.length ? `제 잣대로는 ${ONTOP}어디를 더해도 전 과정 순감축이 줄어듭니다.`
      : `${top.length === 2 ? `${josa(top[0].label, '과와')} ${josa(top[1].label, '을를')}` : josa(top[0].label, '을를')} 넣어야 합니다. ${top[0].label} 대여소를 쓰게 될 주민 ${top[0].users}명 가운데 ${top[0].car_users}명이 승용차를 타던 사람입니다.`;
    const mine = top.length ? ` 제 안은 승용차 대체 비중 ${car(C)}%, ${net(C.lca_t)}입니다.` : (M ? ` 내 핀만 놓으면 ${net(C.lca_t)}입니다.` : '');
    const rebut = same ? ` 교통복지 안도 같은 자리를 골랐습니다. ${WITH}승용차 대체 비중 ${car(C)}%, LCA 손익분기 ${be(C)}%, 전 과정으로 ${net(C.lca_t)}입니다.`
      : W.lca_t < 0
        ? ` 교통복지 안처럼 이용량만 보고 놓으면 ${WITH}승용차 대체 비중이 ${car(W)}%로 LCA 손익분기 ${be(W)}%에 못 미쳐, 전 과정으로는 ${net(W.lca_t)}(탄소 적자)입니다.${mine}`
        : ` 교통복지 안처럼 이용량만 보고 놓으면 ${WITH}승용차 대체 비중이 ${car(W)}%(LCA 손익분기 ${be(W)}%)이고 전 과정으로는 ${net(W.lca_t)}${W.lca_t < C.lca_t ? '에 그칩니다' : '입니다'}.${mine}`;
    push('issue-carbon', 'carbon', same ? 'propose' : 'object', same ? '제안' : '제안 · 반박', propose + rebut, top.map(s => s.id));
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
        ? `${fewer ? '보다 적고' : '과 비슷하고'}, 대여소까지 ${blindM}m 넘게 걷던 주민 ${C.blind_before}명 가운데 ${C.blind_after}명이 그대로 남습니다(제 안은 ${W.blind_after}명). `
        : `${fewer ? '보다 적습니다' : '과 비슷합니다'}. `);
    const where = must.transit_hub ? '버스정류장·지하철역 앞 환승 거점이고, ' : Number.isFinite(must.nearest_existing_m) ? `가장 가까운 기존 대여소가 ${num(must.nearest_existing_m)}m 떨어진 곳이고, ` : '';
    const who = `주민 ${must.users}명이 새로 쓰게 됩니다${must.blind_users ? `(${blindM}m 넘게 걷던 주민 ${must.blind_users}명 포함)` : ''}.`;
    const mine = plans.welfare.sites[0];
    const claim = kept || !mine ? `${josa(must.label, '은는')} 꼭 넣어야 합니다.` : `제 안의 ${mine.label} 대신 ${must.label}에 놓는다면 받아들이겠습니다.`;
    push('issue-welfare', 'welfare', kept ? 'object' : 'accept', kept ? (same ? '설득' : '반박 · 설득') : (same ? '양보' : '반박 · 양보'), `${versus}${claim} ${where}${who}`, [must.id, mine?.id].filter(Boolean));
  }
  // 3) 예산효율: 내 핀과 겹치는 자리, 처리 용량을 넘는 거점, 감축 1톤당 비용으로 견제한다
  {
    const cap = num(result.cap_per_station_per_day);
    const parts = [], cite = [];
    if (M && result.fixed.blocked.length) parts.push(`내 핀에서 ${num(result.fixed.gap_m)}m 안에 있는 후보지 ${result.fixed.blocked.length}곳은 중복 투자라 처음부터 뺐습니다.`);
    const hv = [[W, '교통복지 안'], [F, '조정안']].map(([s, name]) => ({ s, name, h: s.heaviest })).find(x => x.h && x.h.ratio > 1);
    if (hv) { parts.push(`${hv.name}의 ${hv.h.label}에는 하루 대여·반납 ${num(hv.h.load_per_day)}건이 몰려 처리 상한 ${cap}건의 ${num(hv.h.ratio, 1)}배입니다. 넘치는 수요는 실적으로 치지 않습니다.`); cite.push(hv.s.ids[hv.s.sel.indexOf(hv.h.c)]); }
    else parts.push(`새 대여소 한 곳이 하루에 처리하는 대여·반납은 ${cap}건까지로 봅니다.`);
    if (!B.n) parts.push(`그렇게 세면 ${ONTOP}어디를 더해도 감축이 늘지 않습니다. 교통복지 안은 ${WITH}감축 1톤당 ${perTon(W)}입니다.`);
    else {
      const mine = B.cost_per_capped_t ? `감축 1톤당 ${won(B.cost_per_capped_t)}입니다` : '순감축이 남지 않습니다';
      parts.push(sameSet(plans.welfare.ids, plans.budget.ids) ? `그렇게 세면 ${WITH}${mine}.`
        : W.cost_per_capped_t ? `그렇게 세면 ${WITH}교통복지 안은 감축 1톤당 ${won(W.cost_per_capped_t)}이고, 제 안은 ${mine}.`
          : `그렇게 세면 ${WITH}교통복지 안은 순감축이 남지 않아 톤당 비용을 낼 수 없고, 제 안은 ${mine}.`);
      const cp = plans.budget.compact;
      if (cp && cp.sites < B.n && cp.share !== null) parts.push(`제 안은 앞의 ${cp.sites}곳만으로 ${M ? '더해지는 ' : ''}감축의 ${num(100 * cp.share)}%를 얻습니다.`);
    }
    push('issue-budget', 'budget', 'warn', '견제', parts.join(' '), cite.filter(Boolean));
  }
  // 4) 정책조정: 가장 불만이 큰 쪽부터 올리는 교환으로 중재한다
  {
    const swaps = draft.moves.filter(m => m.kind === 'swap'), adds = draft.moves.filter(m => m.kind === 'add');
    const shown = swaps.slice(0, 2).map(m => `${josa(label(m.out), '을를')} 빼고 ${josa(label(m.in), '을를')} 넣는 교환`);
    const how = swaps.length
      ? `${draft.name}에서 출발해 ${shown.join(', ')}${swaps.length > 2 ? ` 등 ${swaps.length}번의 교환` : ''}으로 최저 만족도를 ${pct(draft.min_start)}에서 ${pct(draft.min_final)}로 올렸습니다.`
      : adds.length ? `${draft.name}에 ${adds.length > 2 ? `${adds.slice(0, 2).map(m => label(m.in)).join(', ')} 등 ${adds.length}곳을` : josa(adds.map(m => label(m.in)).join(', '), '을를')} 더해 ${result.n}곳을 채웠고, 최저 만족도는 ${pct(draft.min_final)}입니다.`
        : `${draft.name}에서 한 곳을 바꿔 최저 만족도(${pct(draft.min_final)})를 더 올릴 교환이 없어 그대로 조정안으로 삼았습니다.`;
    push('issue-mediate', 'mediator', 'mediate', '중재', `어느 단독안을 택해도 누군가의 만족도는 ${pct(draft.best_solo_min)} 이하에 머뭅니다. 가장 불만이 큰 쪽부터 올린다는 원칙으로, ${how}`,
      [...swaps.slice(0, 2).flatMap(m => [m.out, m.in]), ...adds.slice(0, 2).map(m => m.in)]);
  }
  // 5) 정책조정: 최종 합의(탭 1의 추천 목록)
  {
    const order = consensus.order;
    push('issue-decide', 'mediator', 'decide', '최종 합의',
      `${M ? `내 핀 ${M}곳에 더할 ` : ''}최종 추천은 ${listed(order.map(label), 5)}입니다. 만족도는 탄소감축 ${pct(u.carbon)}, 교통복지 ${pct(u.welfare)}, 예산효율 ${pct(u.budget)}입니다. `
      + `${WITH}추가 이용 연 ${num(man(F.trips), 1)}만 건, 공식 순감축 연 ${sgn(F.official_t)} t, 전 과정(LCA)으로 ${net(F.lca_t)}입니다.`, order);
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
      ? `직접 고른 ${K}곳으로는 표본 주민의 대여소가 가까워지지 않아 감축 효과를 확인할 수 없습니다. 핀별 판정은 ${tallyText(tallies.carbon)}입니다.`
      : `직접 고른 ${K}곳을 ${K > 1 ? '함께 ' : ''}놓으면 승용차 대체 비중이 ${num(S.car_share_pkm_pct, 1)}%로 LCA 손익분기 ${num(S.breakeven_lca_pct, 1)}%${S.lca_t > 0 ? '를 넘어' : '에 못 미쳐'}, 전 과정으로는 ${net(S.lca_t)}${S.lca_t > 0 ? '' : '(탄소 적자)'}입니다.`
        + `${S.lca_t > 0 && interval && interval.er_lca_direct_t.p2_5 < 0 ? ` 다만 주민 표본을 다시 뽑으면 0 아래(${sgn(interval.er_lca_direct_t.p2_5)} t)까지 내려갑니다.` : ''}`
        + ` 핀별 판정은 ${tallyText(tallies.carbon)}입니다.${bad.length ? ` ${pinsWith(bad, '은는')} 한 곳만 놓아도 순배출입니다.` : ''}`;
    push('joint-carbon', 'carbon', S.lca_t > 0 ? 'accept' : 'warn', '총평', text);
  }
  // 교통복지
  {
    const solved = S.blind_before - S.blind_after;
    const blind = !S.blind_before ? ''
      : solved <= 0 ? ` 대여소까지 ${blindM}m 넘게 걷던 주민 ${S.blind_before}명은 그대로 남습니다.`
        : S.blind_after ? ` 대여소까지 ${blindM}m 넘게 걷던 주민 ${S.blind_before}명 가운데 ${solved}명이 ${blindM}m 안으로 들어오고 ${S.blind_after}명이 남습니다.`
          : ` 대여소까지 ${blindM}m 넘게 걷던 주민 ${S.blind_before}명이 모두 ${blindM}m 안으로 들어옵니다.`;
    const lead = S.trips > 0 ? `추가 이용이 연 ${num(man(S.trips), 1)}만 건 늘고, 주민 ${S.improved}명의 대여소가 가까워집니다.` : '추가 이용이 늘지 않고, 대여소가 가까워지는 표본 주민도 없습니다.';
    push('joint-welfare', 'welfare', S.trips > 0 ? 'accept' : 'warn', '총평', `${lead}${blind} 핀별 판정은 ${tallyText(tallies.welfare)}입니다.`);
  }
  // 예산효율
  {
    const dup = reviews.filter(r => r.verdicts.budget.hard === 'duplicate').map(r => r.order), zone = reviews.filter(r => r.verdicts.budget.hard === 'zone').map(r => r.order);
    const hv = S.heaviest_pin;
    push('joint-budget', 'budget', S.capped_t > 0 && !dup.length && !zone.length ? 'accept' : 'warn', '총평',
      `${K}곳에 연 ${won(S.cost_krw)}이 듭니다. 처리 상한을 넣으면 공식 순감축은 연 ${sgn(S.capped_t)} t, 감축 1톤당 ${perTon(S)}입니다.`
      + `${dup.length ? ` ${pinsWith(dup, '은는')} 기존 대여소나 다른 핀과 ${dupM}m 안이라 중복 투자입니다.` : ''}`
      + `${zone.length ? ` ${pinsWith(zone, '은는')} 설치제한구역 안입니다.` : ''}`
      + `${hv && hv.ratio > 1 ? ` ${hv.label}에는 하루 대여·반납 ${num(hv.load_per_day)}건이 몰려 처리 상한의 ${num(hv.ratio, 1)}배입니다.` : ''}`
      + ` 핀별 판정은 ${tallyText(tallies.budget)}입니다.`);
  }
  // 정책조정: 종합과 개선 권고(가장 약한 핀 한 곳을 후보 거점으로 바꿔 본다)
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
        advice = ` 개선 권고: ${pinsWith([weakest.order], '을를')} ${josa(site.label, '으로로')} 옮기면 전 과정 순감축이 연 ${sgn(S.lca_t)} t에서 ${sgn(A.lca_t)} t로, 추가 이용이 연 ${num(man(S.trips), 1)}만 건에서 ${num(man(A.trips), 1)}만 건으로 바뀝니다.`
          + ` ${up.length === 3 ? '세 잣대가 모두 나아집니다.' : `${up.map(k => AGENT_NAME[k]).join(' · ')} 잣대가 나아집니다${down.length ? `(${josa(down.map(k => AGENT_NAME[k]).join(' · '), '은는')} 줄어듭니다)` : ''}.`}`;
      } else advice = ` 가장 약한 ${pinsWith([weakest.order], '을를')} 후보 거점으로 바꿔도 두 잣대 이상이 함께 나아지는 자리는 없습니다.`;
    }
    push('joint-mediator', 'mediator', 'decide', '종합 · 개선 권고',
      `직접 고른 ${K}곳의 종합 판정은 ${counts([['설치 적극 권장', decisions.recommend], ['위치 미세조정', decisions.adjust], ['재검토', decisions.reconsider]])}입니다.${advice}`, suggestion ? [suggestion.site] : []);
  }
  return { K, summary: S, tallies, decisions, bubbles: out, suggestion };
}
