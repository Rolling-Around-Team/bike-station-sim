// 협상 결과에서 핵심 쟁점만 뽑아 짧은 말풍선 다섯 개로 줄인다(화면의 "핵심 쟁점" 요약).
// 문장에 넣는 수치는 모두 협상 결과(= 계산 엔진의 값)에서 가져온다. 전체 발언은 result.rounds 에 그대로 있다.
import { ADVOCATES } from './negotiation.js';

const num = (v, d = 0) => (Number.isFinite(v) ? Math.abs(v).toLocaleString('ko-KR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '–');
const sgn = (v, d = 1) => `${v < 0 ? '−' : '+'}${num(v, d)}`;
const pct = u => `${u < 0 ? '−' : ''}${num(u * 100)}%`;
const man = v => v / 1e4;
const won = v => (Math.abs(v) >= 1e8 ? `${num(v / 1e8, 2)}억 원` : `${num(man(v))}만 원`);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));

/**
 * @param result negotiator.negotiate(n)의 결과
 * @returns [{id, agent, kind, round, text, sites}]  sites: 문장에 이름이 나오는 후보지 id(눌러서 지도로 갈 수 있다)
 */
export function keyIssues(result) {
  const P = result.plans;
  const c = P.carbon.summary, w = P.welfare.summary, b = P.budget.summary;
  const u = result.consensus.satisfaction;
  const bestSoloMin = Math.max(...ADVOCATES.map(k => P[k].satisfaction.min));
  const chosen = result.starts.find(s => s.chosen) ?? null;
  const same = sameSet(P.carbon.ids, P.welfare.ids);
  const out = [];

  // 1) 탄소감축: 승용차 대체가 있어야 감축이다
  {
    const versus = same ? '' : w.lca_t < 0
      ? ` 교통복지 안대로 놓으면 전 과정으로는 연 ${num(-w.lca_t, 1)} t 순배출입니다.`
      : ` 교통복지 안은 전 과정 순감축이 제 안의 ${pct(P.welfare.satisfaction.carbon)}입니다.`;
    const text = c.lca_t > 0
      ? `승용차를 타던 사람이 갈아타는 곳에 놓아야 감축이 생깁니다. 제 단독안은 늘어나는 이용의 ${num(c.car_share_pct, 1)}%가 승용차를 타던 사람이라, 제조·수리까지 뺀 전 과정 순감축이 연 ${sgn(c.lca_t)} t입니다.${versus}`
      : `어디에 놓아도 제조·수리까지 넣은 전 과정으로는 순감축이 나지 않습니다. 가장 덜 손해인 제 단독안도 연 ${num(-c.lca_t, 1)} t 순배출입니다.${versus}`;
    out.push({ id: 'issue-carbon', agent: 'carbon', kind: 'propose', round: 'r1', text, sites: [] });
  }
  // 2) 교통복지: 이용이 늘어야 생활 교통이다
  {
    const blind = w.blind_before ? ` 대여소까지 멀리 걷던 주민 ${w.blind_before}명 가운데 ${w.blind_before - w.blind_after}명이 가까워집니다.` : '';
    const versus = same ? ' 탄소감축 안과 제 안이 같은 입지라 이견이 없습니다.' : ` 탄소감축 안은 이용이 제 안의 ${pct(P.carbon.satisfaction.welfare)}에 그칩니다.`;
    out.push({ id: 'issue-welfare', agent: 'welfare', kind: same ? 'accept' : 'object', round: 'r2',
      text: `따릉이는 탄소 사업이기 전에 생활 교통입니다. 제 단독안은 추가 이용이 연 ${num(man(w.trips), 1)}만 건으로 가장 많고 주민 ${w.improved}명의 대여소가 가까워집니다.${blind}${versus}`, sites: [] });
  }
  // 3) 예산효율: 한 곳이 처리할 수 있는 양에는 상한이 있다
  {
    const hv = w.heaviest;
    const heavyId = hv && hv.ratio > 1 ? w.ids[w.sel.indexOf(hv.c)] : null;
    const heavy = heavyId ? `교통복지 안의 ${hv.label} 대여소에는 하루 대여·반납 ${num(hv.load_per_day)}건이 몰려 처리 상한 ${num(result.cap_per_station_per_day)}건의 ${num(hv.ratio, 1)}배입니다. ` : `대여소 한 곳에 연 ${won(result.unit_cost_krw)}이 들고, 하루 대여·반납은 ${num(result.cap_per_station_per_day)}건까지만 처리한다고 봅니다. `;
    const mine = b.cost_per_capped_t ? `넘치는 수요를 빼고 세면 제 단독안이 감축 1톤당 ${won(b.cost_per_capped_t)}으로 가장 쌉니다.` : '넘치는 수요를 빼고 세면 제 단독안도 순감축이 남지 않아 톤당 비용을 낼 수 없습니다.';
    out.push({ id: 'issue-budget', agent: 'budget', kind: 'warn', round: 'r2', text: heavy + mine, sites: heavyId ? [heavyId] : [] });
  }
  // 4) 정책조정: 가장 불만이 큰 쪽부터 올린다
  {
    const moves = chosen?.moves ?? 0;
    const how = moves > 0 ? `${chosen.name}에서 출발해 한 곳씩 바꾸는 교환을 ${moves}번 받아들였습니다.` : `${chosen?.name ?? '초안'}에서 한 곳을 바꿔 더 올릴 방법이 없어 초안을 그대로 조정안으로 삼았습니다.`;
    out.push({ id: 'issue-mediate', agent: 'mediator', kind: 'mediate', round: 'r3',
      text: `어느 단독안을 택해도 누군가의 만족도는 ${pct(bestSoloMin)} 이하에 머뭅니다. 가장 불만이 큰 쪽을 먼저 올린다는 원칙으로, ${how}`, sites: [] });
  }
  // 5) 정책조정: 합의
  {
    const rise = u.min > bestSoloMin + 0.005 ? `최저 만족도가 ${pct(bestSoloMin)}에서 ${pct(u.min)}로 올랐습니다.` : `최저 만족도는 ${pct(u.min)}입니다.`;
    const clean = result.consensus.pareto.dominating === 0 ? ` 한 곳을 바꾼 ${num(result.consensus.pareto.swaps_checked)}가지 조합 가운데 세 잣대가 모두 더 좋은 안은 없습니다.` : '';
    out.push({ id: 'issue-decide', agent: 'mediator', kind: 'decide', round: 'r5',
      text: `최종 합의안 ${P.consensus.ids.length}곳의 만족도는 탄소감축 ${pct(u.carbon)}, 교통복지 ${pct(u.welfare)}, 예산효율 ${pct(u.budget)}입니다. ${rise}${clean}`, sites: [] });
  }
  return out;
}
