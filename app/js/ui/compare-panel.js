// 탭 "입지 실험 · 비교"
//   ① 지도에 직접 찍은 핀(내 배치안)과 네 에이전트의 O · △ · X 심사. 심사 카드는 지도에 내 배치안이 놓여 있을 때 보인다.
//   ② AI 입지안 고르기: 네 가지(합의안, 전략 A·B·C)는 같은 신규 대여소 수 K로만 견준다
//   ③ 내 배치안(N곳)과 AI 합의안(상위 N곳)의 1:1 비교
//   ④ 핵심 숫자 네 개, 탄소 감축 5단계, 같은 조건 비교표
// 지도의 [설치 전 | 설치 후]가 유일한 전후 상태다. 설치 전일 때 이 탭은 "현재 운영 기준"만 보여 준다.
import { esc, fmt, fmtFine, touches } from './panels.js';
import { waterfallChart, breakevenChart, installChartTips, TONE } from './charts.js';
import { reviewCards, marksInline, decisionBadge } from './review-cards.js';
import { BASIS, BOUNDARY, man, signed, plus, range, isNarrow, kControl, wireKControl, syncKControl } from './shared.js';
import { PLAN_INFO, AI_PLANS, PIN_MAX } from '../scenario.js';

// 입지안 단추의 덧말(한 줄에 네 개가 들어가게 짧게)
const CHIP_SUB = { consensus: '네 에이전트의 협상 결과', A: '기존 입지 기준', B: '이용량 극대화', C: '순감축 극대화' };

export function comparePanel({ scenario, store, actions }) {
  let wired = null;

  // 지금 심사 카드에 올라 있는 핀(고른 핀, 없으면 마지막으로 놓은 핀)
  const currentReview = () => {
    const reviews = scenario.reviews;
    return reviews.find(r => r.id === store.get().selectedPin) ?? reviews[reviews.length - 1] ?? null;
  };

  function wire(section) {
    section.innerHTML = `
      <div class="card" id="pin-card"><h3>내가 직접 놓아 보기 <span class="muted">· 내 배치안</span></h3><div id="pin-box"></div></div>
      <div id="review-box" hidden></div>
      <div class="card" id="plan-card">
        <h3>AI 입지안 고르기 <span class="muted">· 네 가지 모두 같은 대여소 수</span></h3>
        <div class="chips" role="group" aria-label="입지안" id="plan-chips"></div>
        ${kControl(scenario.k)}
        <p class="muted" id="plan-desc"></p>
      </div>
      <div id="compare-results" class="stack"></div>`;
    section.addEventListener('click', e => {
      const hit = sel => { const el = e.target.closest(sel); return el && section.contains(el) ? el : null; };
      let el;
      if ((el = hit('[data-pin-remove]'))) { actions.removePin(el.dataset.pinRemove); return; }
      if ((el = hit('[data-pin-select]'))) { actions.selectPin(el.dataset.pinSelect, { focus: true }); return; }
      if (hit('[data-alt-view]')) { const alt = currentReview()?.mediator.alternative; if (alt) actions.focusPoints([{ lon: alt.lon, lat: alt.lat, label: alt.name }]); return; }
      if (hit('[data-alt-move]')) { const rv = currentReview(), alt = rv?.mediator.alternative; if (alt) actions.movePin(rv.id, alt.lon, alt.lat, { focus: true }); return; }
      if ((el = hit('[data-plan]'))) { actions.setPlan(el.dataset.plan); return; }
      if ((el = hit('[data-action]'))) {
        const a = el.dataset.action;
        if (a === 'pin-mode') actions.togglePinMode();
        else if (a === 'clear-pins') actions.clearPins();
        else if (a === 'policy-tobe') actions.setPolicy('tobe');
        else if (a === 'open-info') actions.openInfo(el.dataset.section || 'basis');
        else if (a === 'show-ai-top') actions.showAiTop();
      }
    });
    wireKControl(section.querySelector('#plan-card'), k => actions.setK(k));
    installChartTips(section);
    wired = section;
  }

  // --- ① 핀 목록 ---------------------------------------------------------------------------------
  function renderPins(section) {
    const s = store.get(), pins = scenario.pins;
    const byId = new Map(scenario.reviews.map(r => [r.id, r]));
    const onMap = scenario.plan === 'pins' && s.policy === 'tobe';          // 지금 지도에 내 배치안이 놓여 있는가
    const shown = onMap ? currentReview()?.id ?? null : null;
    const hint = s.pinMode ? '지도를 누르면 핀이 더 놓입니다. 핀은 끌어서 옮길 수 있습니다.'
      : onMap ? '핀을 끌어 자리를 옮기거나, 줄을 눌러 그 핀의 심사를 볼 수 있습니다.'
        : `지금 지도는 ${s.policy === 'tobe' ? scenario.planInfo.label : '설치 전'}입니다. 줄을 누르면 내 배치안으로 바뀌고 그 핀의 심사가 나옵니다.`;
    section.querySelector('#pin-box').innerHTML = `
      <div class="pin-head">
        <button type="button" class="pin-btn" data-action="pin-mode" aria-pressed="${s.pinMode}"><span aria-hidden="true">📍</span> 지도에 직접 핀 찍기</button>
        <span class="pin-count"><b>${pins.length}</b> / ${PIN_MAX}곳</span>
        ${pins.length ? (onMap ? '<span class="applied">✓ 지도에 적용됨</span>' : '<button type="button" class="ghost" data-plan="pins">내 배치안을 지도에 보기</button>') : ''}
        <button type="button" class="ghost" data-action="clear-pins" ${pins.length ? '' : 'disabled'}>전체 초기화</button>
      </div>
      ${pins.length ? `<ul class="pin-list">${pins.map(p => {
        const rv = byId.get(p.id);
        return `<li class="${p.id === shown ? 'is-selected' : ''}">
          <button type="button" class="pin-row" data-pin-select="${esc(p.id)}" aria-pressed="${p.id === shown}" title="이 핀의 심사 보기"><b class="pin-no">${p.order}</b><span class="pin-name">${esc(p.label)}</span>${rv ? `${marksInline(rv.marks)}${decisionBadge(rv.mediator)}` : ''}</button>
          <button type="button" class="pin-del" data-pin-remove="${esc(p.id)}" aria-label="핀 ${p.order} 삭제" title="이 핀 삭제">×</button>
        </li>`;
      }).join('')}</ul>
      <p class="muted">${esc(hint)}</p>`
      : `<p class="muted">${s.pinMode ? '지도에서 구 경계 안의 원하는 자리를 누르면 대여소 핀이 놓입니다. 후보 거점(흰 점)을 누르면 그 자리에 놓입니다.' : '단추를 누른 뒤 지도에서 원하는 자리를 누르면 대여소 핀이 놓이고, 네 에이전트가 그 자리를 바로 심사합니다.'}</p>`}`;
  }

  // --- ① 심사 카드 -------------------------------------------------------------------------------
  function renderReview(section) {
    const onMap = scenario.plan === 'pins' && store.get().policy === 'tobe';
    const box = section.querySelector('#review-box'), rv = onMap ? currentReview() : null;
    box.hidden = !rv;
    if (!rv) { box.innerHTML = ''; return; }
    const total = scenario.reviews.length;
    box.innerHTML = `<div class="card" id="review-card" data-pin="${esc(rv.id)}">
      <h3>핀 #${rv.order} 입지 심사 <span class="muted">· ${esc(rv.label)}${total > 1 ? ` · ${total}곳 가운데 ${rv.order}번째` : ''}</span></h3>
      ${reviewCards(rv)}
      <p class="muted">이 자리 한 곳만 새로 놓았을 때의 수치로 심사합니다. 판정 기준은 <button type="button" class="linkish" data-action="open-info" data-section="review">ⓘ 모형·기준</button>에 있습니다.</p>
    </div>`;
  }

  // --- ② 입지안 고르기 ----------------------------------------------------------------------------
  function renderPlan(section) {
    const plan = scenario.plan, post = store.get().policy === 'tobe';
    // AI 입지안 네 가지. 에이전트 단독안을 지도에 올렸을 때만 그 안이 다섯 번째로 붙는다. 내 배치안은 위쪽 핀 카드에서 고른다.
    const keys = [...AI_PLANS, ...(AI_PLANS.includes(plan) || plan === 'pins' ? [] : [plan])];
    section.querySelector('#plan-chips').innerHTML = keys.map(key => {
      const info = PLAN_INFO[key];
      const name = info.short !== info.label ? `<span class="w-wide">${esc(info.label)}</span><span class="w-narrow">${esc(info.short)}</span>` : esc(info.label);
      return `<button type="button" data-plan="${key}" aria-pressed="${post && plan === key}" aria-label="${esc(info.label)}" style="--chip:${info.color}" title="${esc(info.note)}">${name}<small>${esc(CHIP_SUB[key] ?? info.title)}</small></button>`;
    }).join('');
    syncKControl(section.querySelector('#plan-card'), scenario.k);
    const info = PLAN_INFO[plan];
    section.querySelector('#plan-desc').textContent = plan === 'pins'
      ? '지금 지도에는 내 배치안(찍은 핀 그대로)이 놓여 있습니다. 대여소 수는 AI 입지안 네 가지(합의안, 전략 A · B · C)에 똑같이 적용됩니다.'
      : `${info.note} 대여소 수는 AI 입지안 네 가지(합의안, 전략 A · B · C)에 똑같이 적용됩니다.`;
  }

  // 한 입지안의 결과에서 표에 쓸 값만 뽑는다
  const pick = (r, basis, boundary, P) => ({
    n: r.n_stations,
    trips: r.annual.delta_trips_per_year,
    car: !(r.metrics.delta_trips > 0) ? NaN : basis === 'direct' ? r.metrics.share_car_pkm_pct : P.survey_car_share_pct,
    official: r.annual[`er_official_${basis}_t`],
    lca: r.annual[`er_lca_${basis}_t`],
    cost: r.annual[`cost_per_t__er_${boundary}_${basis}_t`] ?? null,
  });

  // --- ③ 내 배치안(N곳) vs AI 합의안(상위 N곳) -------------------------------------------------------
  function duelCard(ctx, basis, boundary) {
    const pins = scenario.pins, mine = scenario.mine;
    if (!pins.length || !mine) return '';
    const n = pins.length, top = scenario.aiTop(n), P = ctx.params;
    const a = pick(mine, basis, boundary, P), b = pick(top.result, basis, boundary, P);
    const rows = [
      { name: '추가 이용량', unit: '건/년', va: a.trips, vb: b.trips, show: v => `+${fmt(v)}`, better: 'high' },
      { name: '승용차 대체 비중', unit: '%', va: a.car, vb: b.car, show: v => (Number.isFinite(v) ? `${fmt(v, 1)}%` : '–'), better: basis === 'direct' ? 'high' : null },
      { name: '공식 인정 순감축', unit: 't/년', va: a.official, vb: b.official, show: v => `${plus(v)} t`, better: 'high' },
      { name: '전 과정(LCA) 순감축', unit: 't/년', va: a.lca, vb: b.lca, show: v => `${plus(v)} t`, better: 'high' },
      { name: `감축 1톤당 비용`, unit: '만원', va: a.cost, vb: b.cost, show: v => (v ? `${fmt(man(v))}만원` : '순감축 없음'), better: 'low' },
    ];
    let winsA = 0, winsB = 0;
    const body = rows.map(r => {
      let win = null;
      if (r.better === 'high' && Number.isFinite(r.va) && Number.isFinite(r.vb) && r.va !== r.vb) win = r.va > r.vb ? 'a' : 'b';
      if (r.better === 'low' && (r.va || r.vb) && r.va !== r.vb) win = !r.vb ? 'a' : !r.va ? 'b' : r.va < r.vb ? 'a' : 'b';
      if (win === 'a') winsA++; else if (win === 'b') winsB++;
      const cell = (v, me) => `<td class="${win === me ? 'win' : ''}">${r.show(v)}${win === me ? ' <i class="win-mark" aria-label="우세">▲</i>' : ''}</td>`;
      return `<tr><th scope="row">${esc(r.name)}</th>${cell(r.va, 'a')}${cell(r.vb, 'b')}</tr>`;
    }).join('');
    const verdict = winsA === winsB ? `지표 ${rows.length}개 가운데 서로 ${winsA}개씩 앞섭니다.` : winsA > winsB ? `지표 ${rows.length}개 가운데 내 배치안이 ${winsA}개, AI 합의안이 ${winsB}개에서 앞섭니다.` : `지표 ${rows.length}개 가운데 AI 합의안이 ${winsB}개, 내 배치안이 ${winsA}개에서 앞섭니다.`;
    return `<div class="card" id="duel-card">
      <h3>내 배치안(${n}곳) vs AI 에이전트 합의안(상위 ${n}곳) <span class="muted">· 같은 ${n}곳끼리</span></h3>
      <div class="table-scroll"><table class="mini duel"><thead><tr><th></th>
        <th><i style="background:${PLAN_INFO.pins.color}"></i>내 배치안<small>${n}곳</small></th>
        <th><i style="background:${PLAN_INFO.consensus.color}"></i>AI 에이전트 합의안<small>상위 ${n}곳</small></th></tr></thead><tbody>${body}</tbody></table></div>
      <p class="duel-verdict">${esc(verdict)}</p>
      <p class="muted">${top.from_k === n ? `AI 합의안 상위 ${n}곳은 네 에이전트가 ${n}곳으로 협상한 합의안입니다${n > 1 ? '(설치 권고 순서)' : ''}` : `AI 합의안 상위 ${n}곳은 ${top.from_k}곳 합의안의 설치 권고 순서에서 앞의 ${n}곳입니다`}: ${top.labels.map(esc).join(', ')}. ▲는 더 나은 쪽입니다.</p>
      <p class="plan-actions"><button type="button" class="ghost" data-action="show-ai-top">AI 상위 ${n}곳을 지도에서 보기</button></p>
    </div>`;
  }

  // --- ④ 결과 ------------------------------------------------------------------------------------
  function renderResults(section, ctx) {
    const box = section.querySelector('#compare-results');
    const { basis, boundary, policy } = store.get();
    const d = ctx.district, P = ctx.params, model = scenario.engine.model;
    const asisTrips = scenario.asis.summary.expected_tt_trips_per_weekday * P.weekdays_per_year;
    const meanAccess = (h, g) => { let s = 0; for (let i = 0; i < h.length; i++) s += h[i] + g[i]; return h.length ? s / h.length : 0; };
    const access0 = meanAccess(model.h0, model.g0);

    // 설치 전: 현재 운영 기준만 보여 준다
    if (policy === 'asis') {
      const blindM = scenario.reviewer.criteria.blind_m;
      let blind = 0;
      for (let i = 0; i < model.n; i++) if (model.residents[i].model && (model.h0[i] > blindM || model.g0[i] > blindM)) blind++;
      box.innerHTML = `<div class="card" id="asis-card">
        <h3>현재 운영 기준 · 기존 대여소 ${fmt(d.stations.length)}곳</h3>
        <dl class="kv">
          <dt>따릉이 통행(연간)</dt><dd>${fmt(asisTrips)}건</dd>
          <dt>평균 따릉이 선택 확률</dt><dd>${fmt(scenario.asis.summary.mean_p_tt * 100, 2)}%</dd>
          <dt>평균 접근 거리</dt><dd>${fmt(access0)} m <small class="muted">집 쪽 + 목적지 쪽</small></dd>
          <dt>대여소까지 ${fmt(blindM)}m 넘게 걷는 주민</dt><dd>${fmt(blind)}명</dd>
        </dl>
        <p class="muted" style="margin-top:6px">지도는 지금 <b>설치 전(기존 대여소만)</b> 상태입니다. 위에서 입지안을 고르거나 핀을 찍으면 설치 후로 바뀌고, 추가 이용량과 순 탄소감축이 여기에 나옵니다.</p>
        <p class="plan-actions"><button type="button" data-action="policy-tobe">설치 후 보기</button></p>
      </div>`;
      return;
    }

    const res = scenario.result, n = scenario.count, info = scenario.planInfo;
    if (!n) {
      box.innerHTML = `<div class="card" id="empty-card"><h3>아직 핀이 없습니다</h3>
        <p>지도에서 원하는 자리를 눌러 대여소를 놓아 보세요. 한 곳만 놓아도 추가 이용량과 순 탄소감축이 바로 계산되고, 네 에이전트가 그 자리를 심사합니다.</p>
        <p class="plan-actions"><button type="button" data-action="pin-mode"><span aria-hidden="true">📍</span> 지도에 직접 핀 찍기</button><button type="button" class="ghost" data-plan="consensus">AI 에이전트 합의안 보기</button></p></div>`;
      return;
    }

    const a = res.annual, m = res.metrics, iv = res.interval;
    const erKey = `er_${boundary}_${basis}_t`, er = a[erKey], erIv = iv[erKey];
    const official = a[`er_official_${basis}_t`], lca = a[`er_lca_${basis}_t`];
    const cost = a[`cost_per_t__${erKey}`];
    const hasTrips = m.delta_trips > 0;
    const improved = res.dp.filter(x => x > 0).length;
    const improvedCar = res.dp.filter((x, i) => x > 0 && d.residents[i].direct_car).length;
    const access1 = meanAccess(res.dist.h, res.dist.g);
    const carShare = basis === 'direct' ? m.share_car_pkm_pct : P.survey_car_share_pct;
    const beLca = m.breakeven_car_share_lca_pct, beOff = m.breakeven_car_share_official_pct;
    const pass = hasTrips && carShare >= beLca;
    const compact = isNarrow();
    const title = info.key === 'pins' ? `내 배치안(${n}곳)` : info.label;

    // 핵심 숫자 네 개
    const kpis = `
      <div class="kpi-head"><h3><i class="swatch" style="background:${info.color}"></i>${esc(title)} <span class="muted">· 신규 ${n}곳 기준</span></h3>
        <button type="button" class="basis-link" data-action="open-info" data-section="basis" title="산정 기준 바꾸기">${esc(BASIS[basis])} · ${esc(BOUNDARY[boundary])} <u>기준 바꾸기</u></button></div>
      <div class="kpis">
        <div class="kpi" data-kpi="trips" data-tip="새 대여소 덕분에 늘어나는 따릉이 통행입니다. 95% 구간은 주민 표본을 1,000번 다시 뽑았을 때의 범위입니다.">
          <span class="kpi-name">추가 이용량</span>
          <b class="kpi-value">+${fmt(a.delta_trips_per_year)}<small>건/년</small></b>
          <span class="kpi-sub">95% 구간 ${fmt(iv.delta_trips_per_year.p2_5)} ~ ${fmt(iv.delta_trips_per_year.p97_5)}</span>
        </div>
        <div class="kpi" data-kpi="car" data-tip="${hasTrips ? `늘어난 따릉이 이동(인km) 가운데 승용차를 대체한 비중입니다. 공식 경계 손익분기 ${fmt(beOff, 1)}%, 확장 LCA 손익분기 ${fmt(beLca, 1)}%를 넘어야 순감축입니다.${basis === 'direct' ? ` 통행 건수로 세면 ${fmt(m.share_car_candidates_pct, 1)}%(95% 구간 ${fmt(iv.share_car_candidates_pct.p2_5, 1)} ~ ${fmt(iv.share_car_candidates_pct.p97_5, 1)}%)입니다.` : ` 모형이 직접 계산한 값은 ${fmt(m.share_car_pkm_pct, 1)}%입니다.`}` : '늘어난 이용이 없어 계산할 수 없습니다.'}">
          <span class="kpi-name">승용차 대체 비중</span>
          <b class="kpi-value">${hasTrips ? fmt(carShare, 1) : '–'}<small>%</small></b>
          <span class="kpi-sub">${hasTrips ? `LCA 손익분기 ${fmt(beLca, 1)}% <i class="tagline ${pass ? 'good' : 'bad'}">${pass ? '통과' : '미달'}</i>${basis === 'survey' ? ' · 설문값' : ''}` : '늘어난 이용 없음'}</span>
        </div>
        <div class="kpi ${er < 0 ? 'kpi-neg' : ''}" data-kpi="er" data-tip="${esc(BOUNDARY[boundary])} 기준 연간 순감축입니다. 95% 구간 ${range(erIv)} t. 공식 경계 ${signed(official)} t, 전 과정(LCA) ${signed(lca)} t.">
          <span class="kpi-name">순 탄소감축 <em>${esc(BOUNDARY[boundary])}</em></span>
          <b class="kpi-value">${plus(er)}<small>tCO₂/년</small>${er < 0 ? '<i class="tagline bad">순배출</i>' : ''}</b>
          <span class="kpi-sub">95% 구간 ${range(erIv)} · ${boundary === 'official' ? `전 과정(LCA) <b class="${lca < 0 ? 'neg' : ''}">${plus(lca)}</b>` : `공식 경계 <b class="${official < 0 ? 'neg' : ''}">${plus(official)}</b>`}</span>
        </div>
        <div class="kpi" data-kpi="cost" data-tip="신규 ${n}곳의 연간 비용 ${fmt(a.annual_cost_krw / 1e8, 2)}억 원(운영비 + 자전거 구입비의 연 환산)을 순감축량으로 나눈 값입니다. 참고 범위 ${fmt(man(P.chungnam_krw_per_t[0]), 1)}만 ~ ${fmt(man(P.chungnam_krw_per_t[1]), 1)}만원.">
          <span class="kpi-name">감축 1톤당 비용</span>
          <b class="kpi-value ${cost ? '' : 'kpi-none'}">${cost ? `${fmt(man(cost))}<small>만원</small>` : '순감축 없음'}</b>
          <span class="kpi-sub">신규 ${n}곳 연 ${fmt(a.annual_cost_krw / 1e8, 2)}억 원 ÷ 순감축</span>
        </div>
      </div>`;

    // 탄소 감축 5단계
    const be = basis === 'direct' ? a.be_direct_t : a.be_survey_t, lcaOnly = a.e_lca_t - a.pe_relocation_t;
    const steps = [
      { no: '①', name: '승용차 대체 감축', label: '승용차 대체\n감축', value: be, kind: 'gain' },
      { no: '②', name: '재배치 트럭 연료 차감', label: compact ? '재배치\n트럭 연료' : '재배치 트럭\n연료 차감', value: -a.pe_relocation_t, kind: 'loss' },
      { no: '③', name: '공식 인정 순감축', label: '공식 인정\n순감축', value: official, kind: 'total' },
      { no: '④', name: '자전거·거치대 제조·수리 LCA 차감', label: compact ? '제조·수리\nLCA' : '제조·수리\nLCA 차감', value: -lcaOnly, kind: 'loss' },
      { no: '⑤', name: '전 과정(LCA) 최종 순감축', label: compact ? '전 과정\n최종 순감축' : '전 과정(LCA)\n최종 순감축', value: lca, kind: 'total', final: true },
    ];
    const stepColor = s => (s.kind === 'gain' ? TONE.gain : s.kind === 'loss' ? TONE.loss : s.value < 0 ? TONE.totalNeg : TONE.totalPos);
    const stepSign = s => (s.kind === 'gain' ? '+' : s.kind === 'loss' ? '−' : '=');
    // 두 값을 견주는 문장: 한 자리로 적으면 같아 보일 때는 자릿수를 늘린다(0.97과 1.01이 둘 다 "1.0"이 되지 않게)
    const apart = (x, y) => { let d = 1; while (d < 3 && fmt(x, d) === fmt(y, d)) d += 1; return [fmt(x, d), fmt(y, d)]; };
    const deficit = () => {
      const tail = `전 과정으로 보면 연 ${fmtFine(-lca, 1)} t 순배출입니다. 승용차 대체 비중 ${fmt(carShare, 1)}%가 LCA 손익분기 ${fmt(beLca, 1)}%에 못 미칩니다.`;
      if (official > 0) {
        const [left, made] = apart(official, lcaOnly);
        return `승용차 대체로 줄인 양에서 재배치 연료를 빼면 연 ${left} t(③)이 남지만, 자전거 · 거치대를 만들고 고치는 배출(④ ${made} t)이 그보다 큽니다. ${tail}`;
      }
      const [saved, fuel] = apart(be, a.pe_relocation_t);
      return `승용차 대체로 줄인 양(① ${saved} t)이 재배치 트럭 연료(② ${fuel} t)를 넘지 못하고, 자전거 · 거치대를 만들고 고치는 배출(④ ${fmtFine(lcaOnly, 1)} t)이 더해집니다. ${tail}`;
    };
    const insight = !hasTrips ? '이 배치로는 표본 주민 가운데 대여소가 가까워지는 사람이 없어 감축이 잡히지 않습니다.'
      : lca < 0 ? deficit()
        : `승용차 대체 비중 ${fmt(carShare, 1)}%가 LCA 손익분기 ${fmt(beLca, 1)}%를 넘어, 제조 · 수리 배출까지 빼고도 연 ${fmtFine(lca, 1)} t이 남습니다.`;
    const waterfall = `<div class="card" id="waterfall-card">
      <h3>탄소 감축 5단계 <span class="muted">· ${esc(BASIS[basis])} · tCO₂/년</span>${lca < 0 ? '<span class="flag flag-bad">순배출 · 탄소 적자</span>' : hasTrips ? '<span class="flag flag-good">전 과정 순감축</span>' : ''}</h3>
      ${waterfallChart(steps, { unit: 't/년', compact, title: '승용차 대체 감축에서 재배치 연료와 제조·수리 배출을 차례로 뺀 순감축' })}
      <ol class="wf-steps">${steps.map(s => `<li class="${s.kind === 'total' ? 'is-total' : ''}${s.final ? ' is-final' : ''}${s.kind === 'total' && s.value < 0 ? ' is-neg' : ''}"><i style="background:${stepColor(s)}"></i><b>${s.no}</b><span>${esc(s.name)}</span><em>${stepSign(s)} ${signed(s.kind === 'total' ? s.value : Math.abs(s.value))} t</em></li>`).join('')}</ol>
      <p class="insight ${lca < 0 ? 'bad' : 'good'}">${esc(insight)}</p>
    </div>`;

    // 같은 조건 비교표: AI 입지안 네 가지는 모두 같은 K
    const kk = scenario.k, pins = scenario.pins.length;
    const table = [];
    const vals = AI_PLANS.map(key => pick(key === scenario.plan ? res : scenario.evaluatePlan(key, kk), basis, boundary, P));
    const best = {
      trips: Math.max(...vals.map(v => v.trips)), car: Math.max(...vals.map(v => (Number.isFinite(v.car) ? v.car : -Infinity))),
      official: Math.max(...vals.map(v => v.official)), lca: Math.max(...vals.map(v => v.lca)), cost: Math.min(...vals.map(v => v.cost || Infinity)),
    };
    const row = (key, v, { mark = true } = {}) => {
      const pi = PLAN_INFO[key], cur = key === scenario.plan;
      const b = (hit, text) => (mark && hit ? `<b class="best">${text}</b>` : text);
      return `<tr class="${cur ? 'current' : ''}" data-row="${key}"><th scope="row"><button type="button" class="linkish" data-plan="${key}" title="지도에 적용"><i style="background:${pi.color}"></i>${esc(key === 'pins' ? '내 배치안' : pi.label)}</button><small class="row-sub">${esc(pi.title)}</small></th>
        <td>${v.n}곳</td><td>${b(v.trips === best.trips, fmt(v.trips / 1e4, 1))}</td><td>${Number.isFinite(v.car) ? b(basis === 'direct' && v.car === best.car, `${fmt(v.car, 1)}%`) : '–'}</td>
        <td>${b(v.official === best.official, signed(v.official))}</td><td class="${v.lca < 0 ? 'neg' : ''}">${b(v.lca === best.lca, signed(v.lca))}</td>
        <td>${v.cost ? b(v.cost === best.cost, fmt(man(v.cost))) : '없음'}</td></tr>`;
    };
    AI_PLANS.forEach((key, i) => table.push(row(key, vals[i])));
    if (pins && scenario.mine) table.push(row('pins', pick(scenario.mine, basis, boundary, P), { mark: false }));
    if (!AI_PLANS.includes(scenario.plan) && scenario.plan !== 'pins') table.push(row(scenario.plan, pick(res, basis, boundary, P), { mark: false }));
    const cmp = `<div class="card" id="cmp-card">
      <h3>같은 조건 비교 <span class="muted">· AI 입지안 네 가지 모두 신규 ${kk}곳</span></h3>
      <div class="table-scroll"><table class="mini cmp"><thead><tr><th>입지안</th><th>신규</th><th>추가 이용<br>만 건</th><th>승용차<br>비중</th><th>공식<br>t</th><th>LCA<br>t</th><th>톤당<br>만원</th></tr></thead><tbody>${table.join('')}</tbody></table></div>
      <p class="muted">굵은 값은 네 AI 입지안 가운데 가장 좋은 값입니다. 입지안 이름을 누르면 지도에 적용됩니다. 추가 이용은 만 건/년, 순감축은 tCO₂/년, 비용은 감축 1톤당 만원(${esc(BOUNDARY[boundary])})입니다.${pins ? ` 내 배치안은 핀 ${pins}곳 그대로입니다.` : ''}</p>
    </div>`;

    // 설치 전 → 설치 후
    const beforeAfter = `<div class="card" id="ba-card"><h3>설치 전 → 설치 후</h3>
      <table class="mini"><thead><tr><th></th><th>설치 전</th><th>설치 후</th><th>변화</th></tr></thead><tbody>
        <tr><th scope="row">대여소</th><td>${fmt(d.stations.length)}곳</td><td>${fmt(d.stations.length + n)}곳</td><td>+${n}곳</td></tr>
        <tr><th scope="row">따릉이 통행(연간)</th><td>${fmt(asisTrips)}</td><td>${fmt(asisTrips + a.delta_trips_per_year)}</td><td>+${fmt(asisTrips ? 100 * a.delta_trips_per_year / asisTrips : 0, 1)}%</td></tr>
        <tr><th scope="row">평균 접근 거리</th><td>${fmt(access0)} m</td><td>${fmt(access1)} m</td><td>−${fmt(access0 - access1)} m</td></tr>
        <tr><th scope="row">대여소가 가까워진 주민</th><td>–</td><td>${improved}명</td><td>승용차 이용 ${improvedCar}명</td></tr>
      </tbody></table>
      <p class="muted">접근 거리는 집과 목적지에서 가장 가까운 대여소까지 직선거리의 합입니다.</p>
    </div>`;

    // 손익분기 그래프와 읽는 법(접어 둔다)
    let breakeven = '';
    if (hasTrips) {
      const lv = P.lca_levels.find(l => l.key === P.lca_base);
      const dSub = m.pkm_all / m.delta_trips, dBike = m.bike_km / m.delta_trips;
      const slope = dSub * P.ef_weighted_g_per_pkm * m.ir_factor / 100;
      const xMax = Math.max(60, Math.ceil((m.share_car_pkm_pct + 8) / 10) * 10);
      breakeven = `${breakevenChart({
        xMax, compact,
        lines: [{ label: '공식 경계', slope, intercept: -P.reloc_g_per_trip }, { label: '확장 LCA 경계', slope, intercept: -(lv.per_trip_g + lv.per_km_g * dBike), dashed: true }],
        markers: [{ x: P.survey_car_share_pct, label: '설문', color: '#5d6b66', row: 0 }, { x: m.share_car_pkm_pct, label: '이 입지안', color: '#b0126f', row: m.share_car_pkm_pct - P.survey_car_share_pct < 14 ? 1 : 0 }],
        breakeven: [{ x: beOff, label: '공식 손익분기', short: '공식' }, { x: beLca, label: 'LCA 손익분기', short: 'LCA' }],
      })}
      <div class="legend-line"><span><i class="ln"></i>공식 경계(재배치만 차감)</span><span><i class="ln dashed"></i>확장 LCA 경계</span><span><i class="dot hollow"></i>순감축이 0이 되는 점</span></div>
      <p class="muted">늘어난 통행 가운데 승용차를 대체한 비중이 공식 경계에서는 ${fmt(beOff, 1)}%, 확장 LCA 경계에서는 ${fmt(beLca, 1)}%를 넘어야 순감축입니다. 이 입지안의 값은 ${fmt(m.share_car_pkm_pct, 1)}%, 이용자 설문값은 ${fmt(P.survey_car_share_pct, 2)}%입니다.</p>`;
    }
    const sd = d.summary?.sample_dependence_k10, th = a.throughput;
    const notes = `<details class="card fold" id="notes-fold"><summary>손익분기 그래프와 숫자 읽는 법</summary>
      <div class="fold-body">${breakeven}
        <ul>
          <li><b>95% 구간</b>은 주민 ${fmt(d.residents.length)}명을 1,000번 다시 뽑아 구한 범위입니다. 대여소 위치는 그대로 두고 주민 표본만 달라졌을 때의 변동입니다.</li>
          ${sd ? `<li>입지를 이 ${fmt(d.residents.length)}명에게 맞춰 골랐기 때문에 생기는 낙관 편향은 구간에 들어 있지 않습니다. 입지를 고를 때 쓰지 않은 주민으로 다시 평가하면(신규 10곳 기준) 전략 C의 공식 순감축은 ${fmt(sd.retained_share_pct.C_er_official_direct, 1)}%, 전략 B의 추가 이용은 ${fmt(sd.retained_share_pct.B_trips, 1)}%만 남습니다.</li>` : ''}
          <li>신규 대여소 한 곳당 늘어나는 이용은 평일 ${fmt(th.induced_per_station_per_day)}건으로, 기존 대여소 평균 ${fmt(th.per_station, 1)}건의 ${fmt(th.induced_per_station_per_day / th.per_station, 1)}배입니다. 연간 값은 입지안끼리 견주는 용도이고 절대 크기는 상한에 가깝습니다.</li>
          <li>순감축은 승용차를 대체한 통행에서만 생기고, 재배치 · 제조 배출은 늘어난 통행 전체에서 생깁니다. 그래서 승용차 대체가 적으면 이용이 늘어도 순감축이 줄어듭니다.</li>
        </ul>
      </div></details>`;

    const keepOpen = box.querySelector('#notes-fold')?.open;
    box.innerHTML = `${duelCard(ctx, basis, boundary)}${kpis}${waterfall}${cmp}${beforeAfter}${notes}`;
    if (keepOpen) box.querySelector('#notes-fold').open = true;
  }

  return {
    id: 'compare', title: '입지 실험 · 비교', short: '입지 실험·비교', order: 10,
    render(section, ctx, reason) {
      if (wired !== section) wire(section);
      if (!touches(reason, ['district', 'plan', 'k', 'pins', 'policy', 'basis', 'boundary', 'pinMode', 'selectedPin', 'resize'])) return;
      renderPins(section);
      renderReview(section);
      if (touches(reason, ['district', 'plan', 'k', 'pins', 'policy', 'basis', 'boundary', 'resize'])) { renderPlan(section); renderResults(section, ctx); }
    },
    // 심사 카드가 보이게 탭 안에서만 민다(지도는 그대로 둔다)
    revealReview(section) { section?.querySelector('#review-box')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); },
  };
}
