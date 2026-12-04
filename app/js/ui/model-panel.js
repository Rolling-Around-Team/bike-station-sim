// 탭 "주민·모형": 수단 선택을 누가 정하는지(수식 모형)와, 주민 한 명의 확률이 왜 얼마나 바뀌는지를 보여 준다.
import { esc, fmt } from './panels.js';
import { probabilityBars, installChartTips } from './charts.js';
import { ALTS, ALT_LABEL, TT } from '../engine/model.js';

const ALT_COLOR = ['#7a5cc7', '#c98500', '#12996a', '#e2572b', '#2a78d6', '#5b9be0', '#8b9096'];

export function modelPanel({ scenario, store }) {
  let wired = null, test = null;

  return {
    id: 'model', title: '주민·모형', order: 40,
    render(section, ctx, reason) {
      if (wired !== section) {
        section.addEventListener('click', e => { const row = e.target.closest('[data-resident]'); if (row) store.set({ selectedResident: row.dataset.resident }); });
        installChartTips(section);
        wired = section;
      }
      if (reason && !['district', 'scenario', 'resident'].includes(reason)) return;
      test ??= scenario.selfTest();
      const meta = ctx.district.model, res = scenario.result;
      const d = scenario.residentDetail(ctx.selectedResident);
      const top = [...res.dp.keys()].filter(i => res.dp[i] > 0).sort((a, b) => res.dp[b] - res.dp[a]).slice(0, 10);
      const beta = d?.resident.model ? meta.beta_time_per_min[d.resident.model_type] : null;
      const da = d ? (d.h + d.g) - (d.h0 + d.g0) : 0;

      section.innerHTML = `
        <div class="card">
          <h3>수단 선택은 누가 정하나</h3>
          <p>주민의 수단 선택 확률은 <b>LLM이 아니라 수식 모형</b>이 계산합니다. 대안 7개(걷기, 개인 자전거, 따릉이, 승용차, 버스, 지하철, 택시)의 효용을 비교하는 다항 로짓 모형이고, 계수는 국내 수단선택 연구에서, 수준은 서울서베이 이용률에서 가져와 보정했습니다.</p>
          <p class="formula">P(대안) = exp(U<sub>대안</sub>) ÷ Σ exp(U)</p>
          <p class="formula">U<sub>따릉이</sub>(설치 후) = U<sub>따릉이</sub>(설치 전) + β<sub>시간</sub> × ${fmt(meta.access_weight, 2)} × 접근·이탈 도보시간 변화(분)</p>
          <p class="muted">신규 대여소가 바꾸는 것은 가장 가까운 대여소까지 걷는 시간 하나뿐입니다. 걷는 시간에는 타는 시간보다 ${fmt(meta.access_weight, 2)}배 큰 가중을 줍니다(직선 1m당 ${fmt(meta.walk_access_min_per_m, 3)}분). 개인 성향과 보정 상수는 그대로 둡니다.</p>
          <p class="check ${test.passed ? 'ok' : 'bad'}">${test.passed ? '확인됨' : '불일치'} · 이 화면의 계산값과 파이썬 원본(4·5편)의 대조: 확률 ${fmt(test.probabilities.compared)}개 최대 차 ${test.probabilities.max_abs_diff.toExponential(1)}, 전략 집합 ${test.strategy_metrics.sets}개의 지표 ${fmt(test.strategy_metrics.compared)}개 최대 상대 오차 ${test.strategy_metrics.max_rel_diff.toExponential(1)} (기준 1e-6)</p>
        </div>

        ${d ? `<div class="card">
          <h3>${esc(d.resident.id)} · ${esc(d.resident.age_band)} ${esc(d.resident.sex)} · 평소 ${esc(d.resident.baseline_mode.split(',')[0])}</h3>
          ${d.resident.model ? `
          ${probabilityBars(ALTS.map(a => ALT_LABEL[a]), d.pAsis, d.pPost, ALT_COLOR)}
          <dl class="kv" style="margin-top:8px">
            <dt>집 쪽 대여소</dt><dd>${fmt(d.h0)} m → <b>${fmt(d.h)} m</b>${d.stations.home ? ` · ${esc(d.stations.home.name)}${d.stations.home.isNew ? ' (신규)' : ''}` : ''}</dd>
            <dt>목적지 쪽 대여소</dt><dd>${fmt(d.g0)} m → <b>${fmt(d.g)} m</b>${d.stations.place ? ` · ${esc(d.stations.place.name)}${d.stations.place.isNew ? ' (신규)' : ''}` : ''}</dd>
            <dt>도보시간 변화</dt><dd>${fmt(da * meta.walk_access_min_per_m, 2)}분 (거리 ${fmt(da)} m)</dd>
            <dt>따릉이 효용 변화</dt><dd>${fmt(beta, 3)} × ${fmt(meta.access_weight, 2)} × ${fmt(da * meta.walk_access_min_per_m, 2)}분 = <b>${da === 0 ? '0' : '+' + fmt(d.slope * da, 3)}</b></dd>
            <dt>따릉이 선택 확률</dt><dd>${fmt(d.pAsis[TT] * 100, 2)}% → <b>${fmt(d.pPost[TT] * 100, 2)}%</b> (${d.dp > 0 ? '+' + fmt(d.dp * 100, 2) + '%p' : '변화 없음'})</dd>
            <dt>하루 기대 증분 통행</dt><dd>${fmt(d.deltaTripsPerDay, 3)}건 (왕복 2구간 × 확률 증가)</dd>
            <dt>공식 경계 감축 기여</dt><dd>${d.resident.direct_car ? `하루 ${fmt(d.erOfficialDirectG, 1)} g (승용차 전환 후보)` : `하루 ${fmt(d.erOfficialDirectG, 1)} g (승용차 전환 후보가 아니라 재배치 배출만 늘림)`}</dd>
          </dl>` : d.resident.under_min_age
            ? '<p>만 13세 미만이어서 따릉이를 혼자 빌릴 수 없는 주민입니다. 지도에는 평소 수단으로 움직이는 모습만 보이고, 선택 확률 계산에는 넣지 않습니다.</p>'
            : '<p>기준수단이 트럭·기타여서 모형에서 수단을 고정한 주민입니다. 확률이 변하지 않습니다.</p>'}
        </div>` : ''}

        <div class="card">
          <h3>따릉이 확률이 가장 많이 오른 주민</h3>
          ${top.length ? `<div class="table-scroll"><table class="mini rows-click"><thead><tr><th>주민</th><th>평소 수단</th><th>접근 단축</th><th>확률</th><th>증가</th></tr></thead><tbody>
            ${top.map(i => { const r = ctx.district.residents[i]; const cut = (scenario.engine.model.h0[i] + scenario.engine.model.g0[i]) - (res.dist.h[i] + res.dist.g[i]);
              return `<tr data-resident="${esc(r.id)}"${r.id === ctx.selectedResident ? ' class="current"' : ''}><th scope="row">${esc(r.id)}${r.direct_car ? ' <span class="tag">승용차 후보</span>' : ''}</th><td>${esc(r.baseline_mode.split(',')[0])}</td><td>${fmt(cut)} m</td><td>${fmt(scenario.asis.pTT[i] * 100, 2)} → ${fmt(res.pTT[i] * 100, 2)}%</td><td>+${fmt(res.dp[i] * 100, 2)}%p</td></tr>`; }).join('')}
          </tbody></table></div><p class="muted">행을 누르면 그 주민을 지도와 3D에서 보여 줍니다.</p>`
            : '<p class="muted">신규 대여소를 놓으면 접근 거리가 줄어든 주민이 여기에 나옵니다.</p>'}
        </div>`;
    },
  };
}
