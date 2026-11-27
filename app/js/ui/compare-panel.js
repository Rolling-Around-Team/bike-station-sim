// 탭 "설치 전후 비교": 입지안을 고르고(전략·K·직접 선택·합의안), 추가 이용량·승용차 대체 비중·순 탄소감축·손익분기를 본다.
// 추가 이용량과 순감축에는 주민 단위 부트스트랩(1,000회, 고정 시드)의 95% 구간을 함께 적는다.
import { esc, fmt } from './panels.js';
import { waterfallChart, breakevenChart, intervalBar, installChartTips } from './charts.js';
import { STRATEGY_INFO, K_MIN, K_MAX } from '../scenario.js';

const BASIS = { direct: '모형 직접 산출(상한)', survey: '설문 6.67% 보정(보수)' };
const BOUNDARY = { official: '공식 경계', lca: '확장 LCA 경계' };
const man = krw => krw / 1e4;
const signed = (v, d = 1) => `${v < 0 ? '−' : ''}${fmt(Math.abs(v), d)}`;
const range = (iv, d = 1) => `${signed(iv.p2_5, d)} ~ ${signed(iv.p97_5, d)}`;

export function comparePanel({ scenario, store, plans }) {
  let wired = null;
  let lastK = 10;
  // 곳수를 스스로 정하는 입지안(에이전트 합의안·단독안)
  const planOf = src => plans?.find(p => p.sourceType === src.type) ?? (src.type === 'solo' ? plans?.find(p => p.key === 'agents') : null) ?? null;

  function wire(section, ctx) {
    section.innerHTML = `
      <div class="card" id="plan-card">
        <h3>신규 대여소 입지안</h3>
        <div class="chips" role="group" aria-label="입지안" id="plan-chips"></div>
        <label class="k-row"><span>신규 대여소 수 <b id="k-out">10</b>곳</span>
          <input type="range" id="k-range" min="${K_MIN}" max="${K_MAX}" step="1" value="10" aria-label="신규 대여소 수 K"></label>
        <p class="muted" id="plan-desc"></p>
        <div class="toggle-row">
          <div><span class="toggle-label">승용차 대체를 세는 기준</span>
            <div class="seg" role="group" aria-label="승용차 대체 기준">${Object.entries(BASIS).map(([k, v]) => `<button type="button" class="seg-btn" data-basis="${k}">${esc(v)}</button>`).join('')}</div></div>
          <div><span class="toggle-label">배출을 빼는 범위</span>
            <div class="seg" role="group" aria-label="배출 경계">${Object.entries(BOUNDARY).map(([k, v]) => `<button type="button" class="seg-btn" data-boundary="${k}">${esc(v)}</button>`).join('')}</div></div>
        </div>
      </div>
      <div id="compare-results" class="stack"></div>`;
    section.addEventListener('click', e => {
      const plan = e.target.closest('[data-plan]');
      if (plan) {
        const key = plan.dataset.plan;
        if (key === 'clear') scenario.clear();
        else if (STRATEGY_INFO[key]) scenario.setStrategy(key, lastK);
        else {
          const p = plans?.find(x => x.key === key);
          if (p?.setCount) p.setCount(Math.min(p.max, Math.max(p.min, lastK)));
          p?.apply();
        }
        return;
      }
      const basis = e.target.closest('[data-basis]');
      if (basis) { store.set({ basis: basis.dataset.basis }); return; }
      const boundary = e.target.closest('[data-boundary]');
      if (boundary) { store.set({ boundary: boundary.dataset.boundary }); return; }
      const row = e.target.closest('[data-apply-strategy]');
      if (row) scenario.setStrategy(row.dataset.applyStrategy, lastK);
    });
    section.querySelector('#k-range').addEventListener('input', e => {
      lastK = Number(e.target.value);
      section.querySelector('#k-out').textContent = String(lastK);
      const src = scenario.source, plan = planOf(src);
      if (plan?.setCount) plan.setCount(lastK);
      else scenario.setStrategy(src.type === 'strategy' ? src.key : 'C', lastK);
    });
    installChartTips(section);
    wired = section;
  }

  function renderControls(section) {
    const src = scenario.source, plan = planOf(src);
    if (src.type === 'strategy') lastK = src.k; else if (plan?.count) lastK = plan.count();
    const range = section.querySelector('#k-range');
    range.min = String(plan ? plan.min : K_MIN); range.max = String(plan ? plan.max : K_MAX);
    range.value = String(lastK);
    section.querySelector('#k-out').textContent = String(src.type === 'strategy' || plan ? lastK : scenario.ids.length || lastK);
    const chips = Object.entries(STRATEGY_INFO).map(([key, info]) =>
      `<button type="button" data-plan="${key}" aria-pressed="${src.type === 'strategy' && src.key === key}" style="--chip:${info.color}">${esc(info.label)}<small>${esc(info.title)}</small></button>`);
    for (const p of plans ?? []) chips.push(`<button type="button" data-plan="${esc(p.key)}" aria-pressed="${src.type === p.sourceType}" style="--chip:${p.color}" ${p.available() ? '' : 'disabled'}>${esc(p.label)}<small>${esc(p.title)}</small></button>`);
    chips.push(`<button type="button" data-plan="clear" class="chip-plain" aria-pressed="${src.type === 'none'}">설치 전<small>신규 0곳</small></button>`);
    section.querySelector('#plan-chips').innerHTML = chips.join('');
    const desc = src.type === 'strategy' ? `${STRATEGY_INFO[src.key].note}. 지도에서 후보지를 누르면 직접 넣고 뺄 수 있습니다.`
      : src.type === 'custom' ? `직접 고른 ${scenario.ids.length}곳입니다. 지도에서 후보지를 눌러 넣고 뺍니다.`
      : src.type === 'agents' ? `네 에이전트가 협상으로 정한 ${scenario.ids.length}곳입니다. 과정은 '에이전트 협상' 탭에 있습니다.`
      : src.type === 'solo' ? `${src.label} ${scenario.ids.length}곳입니다. 한 가지 잣대만으로 고른 안이라 합의안과 견주어 보세요.`
      : '입지안을 고르거나 지도에서 후보지를 눌러 신규 대여소를 놓아 보세요.';
    section.querySelector('#plan-desc').textContent = desc;
    const { basis, boundary } = store.get();
    for (const b of section.querySelectorAll('[data-basis]')) b.setAttribute('aria-pressed', String(b.dataset.basis === basis));
    for (const b of section.querySelectorAll('[data-boundary]')) b.setAttribute('aria-pressed', String(b.dataset.boundary === boundary));
  }

  function renderResults(section, ctx) {
    const box = section.querySelector('#compare-results');
    const { basis, boundary } = store.get();
    const res = scenario.result, a = res.annual, m = res.metrics, iv = res.interval, P = ctx.params;
    const n = scenario.ids.length;
    const erKey = `er_${boundary}_${basis}_t`;
    const er = a[erKey], erIv = iv[erKey];
    const asisTrips = scenario.asis.summary.expected_tt_trips_per_weekday * P.weekdays_per_year;
    const cost = a[`cost_per_t__${erKey}`];
    const improved = res.dp.filter(x => x > 0).length;
    const improvedCar = res.dp.filter((x, i) => x > 0 && ctx.district.residents[i].direct_car).length;
    const meanAccess = (h, g) => { let s = 0; for (let i = 0; i < h.length; i++) s += h[i] + g[i]; return s / h.length; };
    const access0 = meanAccess(scenario.engine.model.h0, scenario.engine.model.g0), access1 = meanAccess(res.dist.h, res.dist.g);
    const carShare = basis === 'direct' ? m.share_car_candidates_pct : P.survey_car_share_pct;

    if (!n) {
      box.innerHTML = `<div class="card"><h3>설치 전(기존 대여소 ${fmt(ctx.district.stations.length)}곳)</h3>
        <dl class="kv"><dt>따릉이 통행(모형, 연간)</dt><dd>${fmt(asisTrips)}건</dd>
        <dt>평균 따릉이 선택 확률</dt><dd>${fmt(scenario.asis.summary.mean_p_tt * 100, 3)}%</dd>
        <dt>평균 접근·이탈 거리</dt><dd>${fmt(access0)} m</dd></dl>
        <p class="muted" style="margin-top:6px">위에서 전략을 고르면 설치 후 결과와 비교가 나옵니다.</p></div>`;
      return;
    }

    const compact = matchMedia('(max-width: 768px)').matches;
    const be = basis === 'direct' ? a.be_direct_t : a.be_survey_t;
    const steps = [
      { label: compact ? '승용차\n대체 감축' : '승용차 대체\n감축', value: be, kind: 'gain' },
      { label: compact ? '재배치\n연료' : '재배치\n트럭 연료', value: -a.pe_relocation_t, kind: 'loss' },
      { label: compact ? '공식\n순감축' : '공식 경계\n순감축', kind: 'total' },
      { label: compact ? '제조·유지\n보수·거치대' : '제조·유지보수\n·거치대', value: -(a.e_lca_t - a.pe_relocation_t), kind: 'loss' },
      { label: compact ? '확장 LCA\n순감축' : '확장 LCA\n순감축', kind: 'total' },
    ];
    const lv = P.lca_levels.find(l => l.key === P.lca_base);
    const dSub = m.pkm_all / m.delta_trips, dBike = m.bike_km / m.delta_trips;
    const slope = dSub * P.ef_weighted_g_per_pkm * m.ir_factor / 100;
    const xMax = Math.max(60, Math.ceil((m.share_car_pkm_pct + 8) / 10) * 10);
    const be2 = breakevenChart({
      xMax, compact,
      lines: [{ label: '공식 경계', slope, intercept: -P.reloc_g_per_trip }, { label: '확장 LCA 경계', slope, intercept: -(lv.per_trip_g + lv.per_km_g * dBike), dashed: true }],
      markers: [{ x: P.survey_car_share_pct, label: '설문', color: '#5d6b66', row: 0 }, { x: m.share_car_pkm_pct, label: '이 입지안(모형)', color: '#b0126f', row: m.share_car_pkm_pct - P.survey_car_share_pct < 14 ? 1 : 0 }],
      breakeven: [{ x: m.breakeven_car_share_official_pct, label: '공식 손익분기', short: '공식' }, { x: m.breakeven_car_share_lca_pct, label: 'LCA 손익분기', short: 'LCA' }],
    });
    const k = scenario.source.type === 'strategy' ? scenario.source.k : null;
    const rows = [];
    const addRow = (label, r, attrs = '', current = false) => rows.push(`<tr${current ? ' class="current"' : ''}><th scope="row"${attrs}>${label}</th>
      <td>${r.sel.length}</td><td>${fmt(r.annual.delta_trips_per_year / 1e4, 1)}</td><td>${fmt(basis === 'direct' ? r.metrics.share_car_candidates_pct : P.survey_car_share_pct, 1)}%</td>
      <td>${signed(r.annual[`er_official_${basis}_t`])}</td><td>${signed(r.annual[`er_lca_${basis}_t`])}</td>
      <td>${r.annual[`cost_per_t__er_official_${basis}_t`] ? fmt(man(r.annual[`cost_per_t__er_official_${basis}_t`])) : '순감축 없음'}</td></tr>`);
    const kk = k ?? planOf(scenario.source)?.count?.() ?? Math.min(K_MAX, Math.max(K_MIN, n));
    for (const [key, info] of Object.entries(STRATEGY_INFO)) {
      const isCurrent = scenario.source.type === 'strategy' && scenario.source.key === key;
      addRow(`<button type="button" class="linkish" data-apply-strategy="${key}" title="${esc(info.title)}"><i style="background:${info.color}"></i>${esc(info.label)}</button><small class="row-sub">${esc(info.title)}</small>`, isCurrent ? res : scenario.evaluateStrategy(key, kk), '', isCurrent);
    }
    for (const p of plans ?? []) { const r = p.result?.(); if (r) addRow(`<button type="button" class="linkish" data-plan="${esc(p.key)}" title="${esc(p.title)}"><i style="background:${p.color}"></i>${esc(p.label)}</button><small class="row-sub">${esc(p.title)}</small>`, r, '', scenario.source.type === p.sourceType); }
    if (scenario.source.type === 'custom') addRow('<i style="background:#b0126f"></i>직접 선택', res, '', true);
    if (scenario.source.type === 'solo') addRow(`<i style="background:#b0126f"></i>${esc(scenario.source.label)}`, res, '', true);
    const sd = ctx.district.summary?.sample_dependence_k10;
    const th = a.throughput;

    box.innerHTML = `
      <div class="stats stats-4">
        <div class="stat"><span>① 추가 이용량</span><b>+${fmt(a.delta_trips_per_year)}</b><small>건/년 · 95% 구간 ${fmt(iv.delta_trips_per_year.p2_5)} ~ ${fmt(iv.delta_trips_per_year.p97_5)}</small>${intervalBar(a.delta_trips_per_year, iv.delta_trips_per_year.p2_5, iv.delta_trips_per_year.p97_5)}</div>
        <div class="stat"><span>② 승용차 대체 비중</span><b>${fmt(carShare, 1)}%</b><small>${basis === 'direct' ? `증분 통행 중 승용차 전환 후보 · 95% 구간 ${fmt(iv.share_car_candidates_pct.p2_5, 1)} ~ ${fmt(iv.share_car_candidates_pct.p97_5, 1)}% · 인km 기준 ${fmt(m.share_car_pkm_pct, 1)}%` : '사업계획서 설문의 자가용 대체율을 그대로 적용'}</small></div>
        <div class="stat ${er < 0 ? 'neg' : ''}"><span>③ 순 탄소감축 · ${esc(BOUNDARY[boundary])}</span><b>${signed(er)} t</b><small>tCO₂/년 · 95% 구간 ${range(erIv)}${er < 0 ? ' · 순배출' : ''}</small>${intervalBar(er, erIv.p2_5, erIv.p97_5)}</div>
        <div class="stat"><span>감축 1톤당 비용</span><b>${cost ? fmt(man(cost)) + '만원' : '순감축 없음'}</b><small>신규 ${n}곳 연간 ${fmt(a.annual_cost_krw / 1e8, 2)}억원 ÷ 순감축 · 참고 범위 ${fmt(man(P.chungnam_krw_per_t[0]), 1)}만~${fmt(man(P.chungnam_krw_per_t[1]), 1)}만원</small></div>
      </div>

      <div class="card"><h3>설치 전 → 설치 후</h3>
        <table class="mini"><thead><tr><th></th><th>설치 전</th><th>설치 후</th><th>변화</th></tr></thead><tbody>
          <tr><th scope="row">대여소</th><td>${fmt(ctx.district.stations.length)}곳</td><td>${fmt(ctx.district.stations.length + n)}곳</td><td>+${n}곳</td></tr>
          <tr><th scope="row">따릉이 통행(연간)</th><td>${fmt(asisTrips)}</td><td>${fmt(asisTrips + a.delta_trips_per_year)}</td><td>+${fmt(100 * a.delta_trips_per_year / asisTrips, 1)}%</td></tr>
          <tr><th scope="row">평균 접근 거리</th><td>${fmt(access0)} m</td><td>${fmt(access1)} m</td><td>−${fmt(access0 - access1)} m</td></tr>
          <tr><th scope="row">가까워진 주민</th><td>–</td><td>${improved}명</td><td>+${improved}명</td></tr>
          <tr><th scope="row">순 탄소감축</th><td>0</td><td>${signed(er)} t</td><td>${er >= 0 ? '+' : ''}${signed(er)} t</td></tr>
        </tbody></table>
        <p class="muted">통행은 모형이 계산한 건수입니다. 접근 거리는 집과 목적지에서 가장 가까운 대여소까지 직선거리의 합이고, 가까워진 주민 ${improved}명 가운데 승용차 전환 후보는 ${improvedCar}명입니다. 순감축은 ${esc(BOUNDARY[boundary])} · ${esc(BASIS[basis])} 기준입니다.</p>
      </div>

      <div class="card"><h3>③ 순감축을 깎는 것들 <span class="muted">· ${esc(BASIS[basis])} · tCO₂/년</span></h3>
        ${waterfallChart(steps, { unit: 't/년', compact, title: '승용차 대체 감축에서 재배치와 전생애 배출을 뺀 순감축' })}
        <p class="muted">감축은 승용차를 대체한 통행에서만 생기고, 재배치·제조 배출은 늘어난 통행 전체에서 생깁니다. 그래서 승용차 대체가 적으면 이용이 늘어도 순감축이 줄어듭니다.</p>
        <details class="table-view"><summary>표로 보기</summary><table class="mini"><tbody>
          <tr><th scope="row">승용차 대체 감축(베이스라인)</th><td>${signed(be, 2)} t</td></tr>
          <tr><th scope="row">재배치 트럭 연료</th><td>−${fmt(a.pe_relocation_t, 2)} t</td></tr>
          <tr><th scope="row">공식 경계 순감축</th><td>${signed(a[`er_official_${basis}_t`], 2)} t (95% 구간 ${range(iv[`er_official_${basis}_t`], 2)})</td></tr>
          <tr><th scope="row">제조·유지보수·거치대</th><td>−${fmt(a.e_lca_t - a.pe_relocation_t, 2)} t</td></tr>
          <tr><th scope="row">확장 LCA 경계 순감축</th><td>${signed(a[`er_lca_${basis}_t`], 2)} t (95% 구간 ${range(iv[`er_lca_${basis}_t`], 2)})</td></tr>
        </tbody></table></details>
      </div>

      <div class="card"><h3>④ 손익분기 자가용 대체율</h3>
        ${be2}
        <div class="legend-line"><span><i class="ln"></i>공식 경계(재배치만 차감)</span><span><i class="ln dashed"></i>확장 LCA 경계</span><span><i class="dot hollow"></i>순감축이 0이 되는 점</span></div>
        <p class="muted">늘어난 통행 가운데 승용차를 대체한 비중이 공식 경계에서는 ${fmt(m.breakeven_car_share_official_pct, 1)}%, 확장 경계에서는 ${fmt(m.breakeven_car_share_lca_pct, 1)}%를 넘어야 순감축입니다. 이 입지안의 모형 값은 ${fmt(m.share_car_pkm_pct, 1)}%, 설문 값은 ${fmt(P.survey_car_share_pct, 2)}%입니다.</p>
      </div>

      <div class="card"><h3>같은 조건에서 입지안 비교 <span class="muted">· 신규 ${kk}곳 기준 · ${esc(BASIS[basis])}</span></h3>
        <div class="table-scroll"><table class="mini cmp"><thead><tr><th>입지안</th><th>신규</th><th>추가 이용<br>만 건</th><th>승용차<br>비중</th><th>공식<br>t</th><th>LCA<br>t</th><th>톤당<br>만원</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
        <p class="muted only-narrow">표가 화면보다 넓으면 옆으로 밀어서 봅니다.</p>
        <p class="muted">추가 이용은 만 건/년, 순감축은 tCO₂/년, 비용은 감축 1톤당 만원입니다. 이용량이 가장 많은 입지와 순감축이 가장 큰 입지는 서로 다르고, 기준 토글을 바꾸면 순위가 달라집니다.</p>
      </div>

      <div class="card"><h3>이 숫자를 읽는 법</h3>
        <ul>
          <li><b>95% 부트스트랩 구간</b>은 주민 ${fmt(ctx.district.residents.length)}명을 복원 추출로 1,000번 다시 뽑아 구했습니다(고정 시드). 대여소 위치를 그대로 두었을 때 주민 표본이 달랐다면 생길 변동입니다.</li>
          ${sd ? `<li>입지를 이 ${fmt(ctx.district.residents.length)}명에게 맞춰 골랐기 때문에 생기는 낙관 편향은 구간에 들어 있지 않습니다. 5편에서 입지 선정에 쓰지 않은 주민으로 평가했더니(K=10) 전략 C의 공식 순감축은 ${fmt(sd.retained_share_pct.C_er_official_direct, 1)}%, 전략 B의 추가 이용은 ${fmt(sd.retained_share_pct.B_trips, 1)}%만 남았습니다.</li>` : ''}
          <li>신규 대여소 1곳당 증분은 평일 ${fmt(th.induced_per_station_per_day)}건으로, 기존 대여소 평균 ${fmt(th.per_station, 1)}건의 ${fmt(th.induced_per_station_per_day / th.per_station, 1)}배입니다. 연간 값은 전략 간 비교용이고 절대 크기는 상한에 가깝습니다.</li>
        </ul>
      </div>`;
  }

  return {
    id: 'compare', title: '설치 전후 비교', order: 20,
    render(section, ctx, reason) {
      if (wired !== section) wire(section, ctx);
      if (reason && !['district', 'scenario', 'basis', 'boundary'].includes(reason)) return;
      renderControls(section);
      renderResults(section, ctx);
    },
  };
}
