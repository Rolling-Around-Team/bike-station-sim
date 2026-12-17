// 탭 "탄소 감축 효과": 지금 놓인 신규 대여소(직접 설치한 곳 전부 + 켜 둔 추천)가 줄이는 탄소를 다섯 단계로 풀어 보인다.
//   ① 크게 적은 최종 감축량(제조 · 수리까지 뺀 값)과 연간 추가 이용
//   ② 다섯 단계: 앞 단계의 누계에서 이어지는 가로 막대. 부호(+ − =)와 번호를 글자로 같이 적어 색만으로 읽지 않게 한다
// 좁은 옆 패널에 맞춰 세로 그래프 대신 가로 막대로 그린다. 수치는 계산 엔진의 값을 그대로 쓴다.
import { esc, fmt, touches, band } from './panels.js';
import { installChartTips, TONE } from './charts.js';
import { signed, tripCount, yearTons } from './shared.js';

/** 계산 결과 한 벌에서 화면에 적을 탄소 값을 꺼낸다 */
export function carbonOf(annual, basis) {
  const gain = basis === 'direct' ? annual.be_direct_t : annual.be_survey_t;
  return {
    gain, truck: annual.pe_relocation_t, making: annual.e_lca_t - annual.pe_relocation_t,
    official: annual[`er_official_${basis}_t`],        // 운행에서 줄인 양
    final: annual[`er_lca_${basis}_t`],                // 제조 · 수리까지 뺀 최종 감축량
  };
}

const SIGN = { gain: '+', loss: '−', total: '=' };

export function carbonPanel({ scenario, store }) {
  let wired = null;

  function draw(section) {
    const c = carbonOf(scenario.result.annual, store.get().basis);
    const trips = scenario.result.annual.delta_trips_per_year;
    const [amount, unit] = tripCount(trips), net = yearTons(c.final);
    const steps = [
      { no: '①', name: '승용차 대체', value: c.gain, from: 0, to: c.gain, kind: 'gain', note: '승용차 대신 따릉이를 타서 줄어든 탄소예요.' },
      { no: '②', name: '수거 트럭', value: -c.truck, from: c.gain, to: c.official, kind: 'loss', note: '자전거를 옮기는 트럭이 쓰는 연료만큼 빼요.' },
      { no: '③', name: '운행 감축', value: c.official, from: 0, to: c.official, kind: 'total', note: '①에서 ②를 뺀, 운행 단계의 감축량이에요.' },
      { no: '④', name: '제조·수리', value: -c.making, from: c.official, to: c.final, kind: 'loss', note: '자전거를 만들고 고칠 때 나오는 탄소를 빼요.' },
      { no: '⑤', name: '최종 감축', value: c.final, from: 0, to: c.final, kind: 'total', final: true, note: '모두 빼고 실제로 남는 감축량이에요.' },
    ];
    // 막대의 자: 다섯 단계가 모두 들어가는 범위. 최종 감축이 0 아래면 왼쪽에 음수 자리를 둔다
    const ends = steps.flatMap(s => [s.from, s.to]), lo = Math.min(0, ...ends), hi = Math.max(0, ...ends), span = hi - lo || 1;
    const at = v => 100 * (v - lo) / span;
    const color = s => (s.kind === 'gain' ? TONE.gain : s.kind === 'loss' ? TONE.loss : s.value < 0 ? TONE.totalNeg : s.final ? 'var(--brand)' : TONE.totalSub);

    section.innerHTML = `
      <div class="sec" id="carbon-head">
        ${band('탄소 감축 예상효과', net.up ? '<span class="flag flag-bad">탄소 증가</span>' : '')}
        <p class="big-number${net.up ? ' is-neg' : ''}" data-value="${c.final}"><small>연</small><b>${net.amount}</b><small>톤 ${net.up ? '증가' : '감축'}</small></p>
        <p class="pair"><span>연간 추가 이용</span><b>+${amount}${unit}</b></p>
      </div>
      <div class="sec" id="waterfall-card" data-deficit="${c.final < 0}">
        ${band('탄소 감축 과정', '<span class="band-note">톤/년</span>')}
        <ol class="wf-steps">${steps.map((s, i) => {
          const a = at(Math.min(s.from, s.to)), b = at(Math.max(s.from, s.to));
          return `<li data-step="${i + 1}" data-value="${s.value}" class="${s.kind === 'total' ? 'is-total' : ''}${s.final ? ' is-final' : ''}${s.kind === 'total' && s.value < 0 ? ' is-neg' : ''}" data-tip="${esc(`${s.no} ${s.name}: ${signed(s.value, 2)} 톤/년`)}">
            <b>${s.no}</b><span>${esc(s.name)}</span><em>${SIGN[s.kind]} ${signed(s.kind === 'total' ? s.value : Math.abs(s.value))}</em>
            <i class="wf-bar">${lo < 0 ? `<u style="left:${at(0)}%"></u>` : ''}<s style="left:${a}%;width:${b - a}%;background:${color(s)}"></s></i>
            <small>${esc(s.note)}</small>
          </li>`;
        }).join('')}</ol>
      </div>`;
  }

  return {
    id: 'carbon', title: '탄소 감축 효과', order: 15,
    render(section, ctx, reason) {
      if (!touches(reason, ['district', 'init', 'k', 'reset', 'recs', 'pins', 'basis'])) return;
      if (wired !== section) { installChartTips(section); wired = section; }
      draw(section);
    },
  };
}
