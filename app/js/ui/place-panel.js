// 탭 "입지 배치 · 효과": 위에서 아래로 네 구역만 둔다.
//   ① 추가할 대여소 수(목표 K): 숫자 입력칸 하나와 초기화
//   ② 내가 찍은 핀(M곳): 핀마다 세 에이전트의 판정과 종합 판정. 카드를 누르면 그 핀의 상세 심사가 펼쳐진다.
//   ③ 나머지 K − M곳의 AI 맞춤 추천: 카드마다 ON/OFF 스위치
//   ④ 현재 배치의 실시간 효과: 핵심 숫자 네 개와 탄소 감축 5단계
// ④의 수치는 지금 실제로 놓인 신규 대여소(내 핀 전부 + 켜 둔 추천)로 계산한 값이다.
import { esc, fmt, fmtFine, touches } from './panels.js';
import { waterfallChart, installChartTips, TONE } from './charts.js';
import { reviewCards, marksWords, decisionBadge, pinWhy } from './review-cards.js';
import { BASIS, BOUNDARY, man, signed, plus, range, isNarrow } from './shared.js';
import { AGENTS } from '../engine/negotiation.js';
import { K_MIN, K_MAX, PIN_MAX } from '../scenario.js';

const TAG_NAME = { carbon: '탄소', welfare: '복지', budget: '예산', mediator: '조정' };
const agentTag = k => `<i class="tag-agent" data-agent="${k}" style="background:${AGENTS[k].color};color:${AGENTS[k].ink}" title="${esc(AGENTS[k].name)}"><span class="tag-full">${TAG_NAME[k]}</span><span class="tag-short">${esc(AGENTS[k].initial)}</span></i>`;

export function placePanel({ scenario, store, actions }) {
  let wired = null, kTimer = 0;

  function wire(section) {
    section.innerHTML = `
      <div class="card" id="k-card">
        <div class="k-row">
          <label for="k-input">추가할 대여소 수</label>
          <input type="number" id="k-input" class="k-input" min="${K_MIN}" max="${K_MAX}" step="1" inputmode="numeric" autocomplete="off" value="${scenario.k}">
          <span class="k-unit">곳 <small>(최대 ${K_MAX}곳)</small></span>
          <button type="button" class="ghost" id="k-reset">초기화</button>
        </div>
        <p class="k-status" id="k-status" role="status"></p>
      </div>
      <div class="card" id="pin-card">
        <div class="sec-head"><h3>내가 찍은 핀</h3><b class="sec-count" id="pin-count"></b><button type="button" class="pin-add" id="pin-add" aria-pressed="false">+ 핀 찍기</button></div>
        <ul class="pin-list" id="pin-list"></ul>
      </div>
      <div class="card" id="rec-card">
        <div class="sec-head"><h3 id="rec-title"></h3><button type="button" class="switch-btn" id="rec-all" role="switch" aria-checked="false"><span>전체 켜기</span><i class="sw" aria-hidden="true"></i></button></div>
        <div id="rec-body"></div>
      </div>
      <div id="effect" class="stack"></div>`;

    // 목표 수: 적는 동안에는 잠깐 기다렸다가, 칸을 벗어나거나 Enter를 누르면 바로 반영한다
    const input = section.querySelector('#k-input');
    const commit = final => {
      clearTimeout(kTimer);
      const raw = input.value.trim(), n = Number(raw);
      if (raw !== '' && Number.isFinite(n)) actions.setK(n);
      else if (!final) return;                         // 지우고 다시 적는 중
      input.value = String(scenario.k);                // 범위를 벗어난 값 · 빈칸은 실제 값으로 되돌린다
    };
    input.addEventListener('input', () => { clearTimeout(kTimer); kTimer = setTimeout(() => commit(false), 450); });
    input.addEventListener('change', () => commit(true));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); commit(true); } });

    section.addEventListener('click', e => {
      const hit = sel => { const el = e.target.closest(sel); return el && section.contains(el) ? el : null; };
      const reviewOf = el => scenario.reviews.find(r => r.id === el.closest('[data-pin]')?.dataset.pin) ?? null;
      let el;
      if ((el = hit('[data-pin-remove]'))) { actions.removePin(el.dataset.pinRemove); return; }
      if ((el = hit('[data-alt-view]'))) { const alt = reviewOf(el)?.mediator.alternative; if (alt) actions.focusPoints([{ lon: alt.lon, lat: alt.lat, label: alt.name }]); return; }
      if ((el = hit('[data-alt-move]'))) { const rv = reviewOf(el), alt = rv?.mediator.alternative; if (alt) actions.movePin(rv.id, alt.lon, alt.lat, { focus: true }); return; }
      if ((el = hit('[data-pin-open]'))) { actions.togglePinReview(el.dataset.pinOpen); return; }
      if ((el = hit('[data-rec]'))) { actions.toggleRec(el.dataset.rec); return; }
      if (hit('#rec-all')) { actions.setAllRecs(!scenario.allOn); return; }
      if (hit('#pin-add')) { actions.togglePinMode(); return; }
      if (hit('#k-reset')) { clearTimeout(kTimer); actions.reset(); return; }
      if ((el = hit('[data-action="open-info"]'))) actions.openInfo(el.dataset.section || 'basis');
    });
    installChartTips(section);
    wired = section;
  }

  // --- ① 목표 수 ---------------------------------------------------------------------------------
  function renderK(section, ctx) {
    const input = section.querySelector('#k-input');
    if (document.activeElement !== input || Number(input.value) !== scenario.k) input.value = String(scenario.k);
    const base = ctx.district.stations.length, placed = scenario.count;
    section.querySelector('#k-status').textContent = `목표 ${scenario.k}곳 중 현재 ${placed}곳 배치됨 (${fmt(base)} → ${fmt(base + placed)}곳)`;
  }

  // --- ② 내가 찍은 핀 ------------------------------------------------------------------------------
  function renderPins(section) {
    const s = store.get(), pins = scenario.pins;
    const byId = new Map(scenario.reviews.map(r => [r.id, r]));
    const criteria = scenario.reviewer.criteria;
    section.querySelector('#pin-count').textContent = `${pins.length}곳`;
    const add = section.querySelector('#pin-add');
    add.setAttribute('aria-pressed', String(s.pinMode));
    add.disabled = pins.length >= PIN_MAX;
    section.querySelector('#pin-list').innerHTML = pins.map(p => {
      const rv = byId.get(p.id), open = p.id === s.selectedPin;
      if (!rv) return '';
      return `<li class="pin-item${open ? ' is-open' : ''}" data-pin="${esc(p.id)}">
        <div class="pin-row">
          <button type="button" class="pin-main" data-pin-open="${esc(p.id)}" aria-expanded="${open}">
            <b class="pin-no">${p.order}</b><span class="pin-name">${esc(p.label)}</span>
            <span class="pin-marks">${marksWords(rv.marks)}${decisionBadge(rv.mediator)}</span>
            <span class="pin-why">${esc(pinWhy(rv, criteria))}</span>
          </button>
          <button type="button" class="pin-del" data-pin-remove="${esc(p.id)}" aria-label="핀 ${p.order} 삭제">✕</button>
        </div>
        ${open ? `<div class="pin-review" id="review-card"><h4>핀 #${rv.order} 입지 심사</h4>${reviewCards(rv)}</div>` : ''}
      </li>`;
    }).join('');
  }

  // --- ③ 나머지 K − M곳의 AI 맞춤 추천 ---------------------------------------------------------------
  function renderRecs(section) {
    const recs = scenario.recs, remaining = scenario.remaining;
    section.querySelector('#rec-title').textContent = `나머지 ${remaining}곳 AI 맞춤 추천`;
    const all = section.querySelector('#rec-all');
    all.hidden = !recs.length;
    all.setAttribute('aria-checked', String(scenario.allOn));
    const body = section.querySelector('#rec-body');
    if (!recs.length) {
      body.innerHTML = `<p class="rec-done">${remaining <= 0 ? `목표 ${scenario.k}곳을 내 핀으로 모두 채웠습니다.` : '더 놓을 수 있는 후보지가 없습니다.'}</p>`;
      return;
    }
    body.innerHTML = `<ol class="rec-grid">${recs.map(st => {
      const tags = st.supporters.length ? st.supporters.map(agentTag).join('') : agentTag('mediator');
      const dist = Number.isFinite(st.nearest_existing_m) ? `기존 대여소와 ${fmt(st.nearest_existing_m)}m` : '';
      return `<li><button type="button" class="rec-card" role="switch" aria-checked="${st.on}" data-rec="${esc(st.id)}" aria-label="${esc(`${st.order}. ${st.label}`)}">
        <b class="rec-no">${st.order}</b><span class="rec-name">${esc(st.label)}</span><i class="sw" aria-hidden="true"></i>
        <span class="rec-meta"><span class="rec-tags">${tags}</span>${dist ? `<span class="rec-dist">${dist}</span>` : ''}</span>
      </button></li>`;
    }).join('')}</ol>`;
  }

  // --- ④ 현재 배치 실시간 효과 -----------------------------------------------------------------------
  function renderEffect(section, ctx) {
    const box = section.querySelector('#effect');
    const { basis, boundary } = store.get();
    const P = ctx.params, res = scenario.result, n = scenario.count;
    const a = res.annual, m = res.metrics, iv = res.interval ?? null;
    const erKey = `er_${boundary}_${basis}_t`, er = a[erKey], erIv = iv?.[erKey] ?? null;
    const official = a[`er_official_${basis}_t`], lca = a[`er_lca_${basis}_t`];
    const cost = a[`cost_per_t__${erKey}`] ?? null;
    const hasTrips = m.delta_trips > 0;
    const carShare = basis === 'direct' ? m.share_car_pkm_pct : P.survey_car_share_pct;
    const beLca = m.breakeven_car_share_lca_pct, beOff = m.breakeven_car_share_official_pct;
    const pass = hasTrips && carShare >= beLca;
    const compact = isNarrow();
    const tripsIv = iv?.delta_trips_per_year ?? null;
    const erName = boundary === 'official' ? '공식 순 탄소감축' : 'LCA 순 탄소감축';

    const kpis = `
      <div class="kpi-head"><h3>현재 배치 실시간 효과 <span class="muted">(신규 ${n}곳 반영)</span></h3>
        <button type="button" class="basis-link" data-action="open-info" data-section="basis" aria-label="산정 기준">${esc(BASIS[basis])} · ${esc(BOUNDARY[boundary])}</button></div>
      <div class="kpis" data-count="${n}">
        <div class="kpi" data-kpi="trips" data-value="${a.delta_trips_per_year}" data-tip="새 대여소로 늘어나는 따릉이 통행. 95% 구간은 주민 표본을 1,000번 다시 뽑은 범위입니다.">
          <span class="kpi-name">추가 이용량</span>
          <b class="kpi-value">+${fmt(a.delta_trips_per_year)}<small>건/년</small></b>
          <span class="kpi-sub">${hasTrips && tripsIv ? `95% 구간 ${fmt(tripsIv.p2_5)} ~ ${fmt(tripsIv.p97_5)}` : '–'}</span>
        </div>
        <div class="kpi" data-kpi="car" data-value="${hasTrips ? carShare : ''}" data-tip="${hasTrips ? `늘어난 따릉이 이동(인km) 가운데 승용차를 대체한 비중. 손익분기는 공식 경계 ${fmt(beOff, 1)}%, 확장 LCA ${fmt(beLca, 1)}%입니다.` : '늘어난 이용이 없습니다.'}">
          <span class="kpi-name">승용차 대체 비중</span>
          <b class="kpi-value">${hasTrips ? fmt(carShare, 1) : '–'}<small>%</small></b>
          <span class="kpi-sub">${hasTrips ? `LCA 손익분기 ${fmt(beLca, 1)}% <i class="tagline ${pass ? 'good' : 'bad'}">${pass ? '통과' : '미달'}</i>${basis === 'survey' ? ' · 설문값' : ''}` : '–'}</span>
        </div>
        <div class="kpi ${er < 0 ? 'kpi-neg' : ''}" data-kpi="er" data-value="${er}" data-tip="${esc(BOUNDARY[boundary])} 기준 연간 순감축. 공식 경계 ${signed(official)} t, 전 과정(LCA) ${signed(lca)} t.">
          <span class="kpi-name">${erName}</span>
          <b class="kpi-value">${plus(er)}<small>tCO₂/년</small>${er < 0 ? '<i class="tagline bad">순배출</i>' : ''}</b>
          <span class="kpi-sub">${hasTrips && erIv ? `95% 구간 ${range(erIv)} · ` : ''}${boundary === 'official' ? `LCA <b class="${lca < 0 ? 'neg' : ''}">${plus(lca)}</b>` : `공식 <b class="${official < 0 ? 'neg' : ''}">${plus(official)}</b>`}</span>
        </div>
        <div class="kpi" data-kpi="cost" data-value="${cost ?? ''}" data-tip="신규 ${n}곳의 연간 비용(운영비 + 자전거 구입비의 연 환산)을 순감축량으로 나눈 값입니다.">
          <span class="kpi-name">감축 1톤당 비용</span>
          <b class="kpi-value ${cost ? '' : 'kpi-none'}">${cost ? `${fmt(man(cost))}<small>만원</small>` : '순감축 없음'}</b>
          <span class="kpi-sub">${n ? `신규 ${n}곳 연 ${fmt(a.annual_cost_krw / 1e8, 2)}억 원` : '–'}</span>
        </div>
      </div>`;

    // 탄소 감축 5단계
    const be = basis === 'direct' ? a.be_direct_t : a.be_survey_t, lcaOnly = a.e_lca_t - a.pe_relocation_t;
    const steps = [
      { no: '①', name: '승용차 대체', label: '승용차\n대체', value: be, kind: 'gain' },
      { no: '②', name: '재배치 트럭', label: '재배치\n트럭', value: -a.pe_relocation_t, kind: 'loss' },
      { no: '③', name: '공식 순감축', label: '공식\n순감축', value: official, kind: 'total' },
      { no: '④', name: '제조·수리 LCA', label: '제조·수리\nLCA', value: -lcaOnly, kind: 'loss' },
      { no: '⑤', name: 'LCA 최종 순감축', label: 'LCA 최종\n순감축', value: lca, kind: 'total', final: true },
    ];
    const stepColor = s => (s.kind === 'gain' ? TONE.gain : s.kind === 'loss' ? TONE.loss : s.value < 0 ? TONE.totalNeg : TONE.totalPos);
    const stepSign = s => (s.kind === 'gain' ? '+' : s.kind === 'loss' ? '−' : '=');
    const agree = (carShare >= beLca) === (lca >= 0);
    const insight = !n ? '' : !hasTrips ? '대여소가 가까워지는 표본 주민 없음'
      : `${agree ? `승용차 대체 ${fmt(carShare, 1)}% ${carShare >= beLca ? '≥' : '<'} LCA 손익분기 ${fmt(beLca, 1)}% → ` : ''}전 과정 연 ${fmtFine(Math.abs(lca), 1)} t ${lca < 0 ? '순배출' : '순감축'}`;
    const waterfall = `<div class="card" id="waterfall-card" data-deficit="${lca < 0}">
      <h3>탄소 감축 5단계 <span class="muted">tCO₂/년</span>${lca < 0 ? '<span class="flag flag-bad">탄소 적자</span>' : hasTrips ? '<span class="flag flag-good">순감축</span>' : ''}</h3>
      ${waterfallChart(steps, { unit: 't/년', compact, title: '승용차 대체 감축에서 재배치 연료와 제조·수리 배출을 차례로 뺀 순감축' })}
      <ol class="wf-steps">${steps.map((s, i) => `<li data-step="${i + 1}" data-value="${s.value}" class="${s.kind === 'total' ? 'is-total' : ''}${s.final ? ' is-final' : ''}${s.kind === 'total' && s.value < 0 ? ' is-neg' : ''}"><i style="background:${stepColor(s)}"></i><b>${s.no}</b><span>${esc(s.name)}</span><em>${stepSign(s)} ${signed(s.kind === 'total' ? s.value : Math.abs(s.value))} t</em></li>`).join('')}</ol>
      ${insight ? `<p class="insight ${lca < 0 ? 'bad' : 'good'}">${esc(insight)}</p>` : ''}
    </div>`;

    box.innerHTML = `${kpis}${waterfall}`;
  }

  // 다시 그려도 쓰던 자리(스위치 · 핀 카드)에 초점이 남게 한다
  function keepFocus(section, draw) {
    const el = document.activeElement, inside = el && section.contains(el) && el.id !== 'k-input';
    const key = !inside ? null : el.dataset.rec ? `[data-rec="${CSS.escape(el.dataset.rec)}"]` : el.dataset.pinOpen ? `[data-pin-open="${CSS.escape(el.dataset.pinOpen)}"]` : el.id ? `#${CSS.escape(el.id)}` : null;
    draw();
    if (key && !section.contains(document.activeElement)) section.querySelector(key)?.focus({ preventScroll: true });
  }

  return {
    id: 'place', title: '입지 배치 · 효과', order: 10,
    render(section, ctx, reason) {
      if (wired !== section) wire(section);
      const layout = ['district', 'init', 'k', 'reset', 'recs', 'pins'];
      if (!touches(reason, [...layout, 'basis', 'boundary', 'pinMode', 'selectedPin', 'resize'])) return;
      keepFocus(section, () => {
        if (touches(reason, layout)) { renderK(section, ctx); renderRecs(section); }
        if (touches(reason, [...layout, 'pinMode', 'selectedPin'])) renderPins(section);
        if (touches(reason, [...layout, 'basis', 'boundary', 'resize'])) renderEffect(section, ctx);
      });
    },
    // 핀 구역이 보이게 탭 안에서만 민다(지도는 그대로 둔다)
    revealPin(section, id = null) {
      const target = (id && section?.querySelector(`[data-pin="${CSS.escape(id)}"]`)) || section?.querySelector('#pin-card');
      target?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    },
    dispose() { clearTimeout(kTimer); },
  };
}
