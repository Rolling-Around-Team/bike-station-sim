// 탭 "자전거 배치": 위에서 아래로 네 구역.
//   ① 큰 단추 하나(따릉이 대여소 가상 설치): 누르면 지도에서 자리를 고른다
//   ② 직접 설치한 대여소: 설치한 곳의 목록. 한 곳을 누르면 그 자리의 상세 심사가 펼쳐진다
//   ③ 나머지 K − M곳의 AI 맞춤 추천: 한 줄에 한 곳, 오른쪽 단추로 설치하거나 해제한다
//   ④ 예상 효과: 핵심 숫자 두 개(연간 추가 이용 · 실제 탄소 감축). 자세한 과정은 「탄소 감축 효과」 탭이 보여 준다
// ④의 수치는 지금 실제로 놓인 신규 대여소(직접 설치한 곳 전부 + 켜 둔 추천)로 계산한 값이다.
import { esc, touches, band } from './panels.js';
import { installChartTips } from './charts.js';
import { carbonOf } from './carbon-panel.js';
import { reviewCards } from './review-cards.js';
import { tripCount, yearTons } from './shared.js';
import { AGENTS } from '../engine/negotiation.js';
import { PIN_MAX } from '../scenario.js';

const TAG_NAME = { carbon: '탄소', welfare: '복지', budget: '예산', mediator: '조정' };
const agentTag = k => `<span class="tag-agent" data-agent="${k}" title="${esc(AGENTS[k].name)}"><i style="background:${AGENTS[k].color}"></i>${TAG_NAME[k]}</span>`;

export function placePanel({ scenario, store, actions }) {
  let wired = null;

  function wire(section) {
    section.innerHTML = `
      <div class="sec" id="add-card"><button type="button" class="pin-add" id="pin-add" aria-pressed="false"></button></div>
      <div class="sec" id="pin-card">
        ${band('직접 설치한 대여소', '<b class="sec-count" id="pin-count"></b>')}
        <p class="sec-note" id="pin-empty">위 버튼을 누르고 지도에서 원하는 자리를 골라 보세요.</p>
        <ul class="pin-list" id="pin-list"></ul>
      </div>
      <div class="sec" id="rec-card">
        ${band('', '<button type="button" class="link-btn" id="rec-all"></button>', 'id="rec-title"')}
        <div id="rec-body"></div>
      </div>
      <div class="sec" id="effect"></div>`;

    section.addEventListener('click', e => {
      const hit = sel => { const el = e.target.closest(sel); return el && section.contains(el) ? el : null; };
      let el;
      if ((el = hit('[data-pin-remove]'))) { actions.removePin(el.dataset.pinRemove); return; }
      if ((el = hit('[data-pin-open]'))) { actions.togglePinReview(el.dataset.pinOpen); return; }
      if ((el = hit('[data-rec]'))) { actions.toggleRec(el.dataset.rec); return; }
      if (hit('#rec-all')) { actions.setAllRecs(!scenario.allOn); return; }
      if (hit('#pin-add')) { actions.togglePinMode(); return; }
      if (hit('[data-open-carbon]')) actions.openTab('carbon');
    });
    installChartTips(section);
    wired = section;
  }

  // --- ① 가상 설치 단추 · ② 직접 설치한 대여소 ---------------------------------------------------------
  function renderPins(section) {
    const s = store.get(), pins = scenario.pins;
    const byId = new Map(scenario.reviews.map(r => [r.id, r]));
    const add = section.querySelector('#pin-add');
    add.setAttribute('aria-pressed', String(s.pinMode));
    add.textContent = s.pinMode ? '가상 설치 취소' : '따릉이 대여소 가상 설치';
    add.disabled = pins.length >= PIN_MAX;
    section.querySelector('#pin-empty').hidden = pins.length > 0;
    section.querySelector('#pin-count').textContent = `${pins.length}곳`;
    section.querySelector('#pin-list').innerHTML = pins.map(p => {
      const rv = byId.get(p.id), open = p.id === s.selectedPin;
      if (!rv) return '';
      return `<li class="pin-item${open ? ' is-open' : ''}" data-pin="${esc(p.id)}">
        <div class="pin-row">
          <button type="button" class="pin-main" data-pin-open="${esc(p.id)}" aria-expanded="${open}">
            <b class="pin-no">${p.order}</b><span class="pin-name">${esc(p.label)}</span>
          </button>
          <button type="button" class="pin-del" data-pin-remove="${esc(p.id)}" aria-label="직접 설치한 ${p.order}번 삭제">✕</button>
        </div>
        ${open ? `<div class="pin-review" id="review-card"><h4>핀 #${rv.order} 입지 심사</h4>${reviewCards(rv)}</div>` : ''}
      </li>`;
    }).join('');
  }

  // --- ③ 나머지 K − M곳의 AI 맞춤 추천 ---------------------------------------------------------------
  function renderRecs(section) {
    const recs = scenario.recs, remaining = scenario.remaining;
    section.querySelector('#rec-title').textContent = scenario.pins.length ? `나머지 ${remaining}곳 AI 맞춤 추천` : `AI 맞춤 추천 ${remaining}곳`;
    const all = section.querySelector('#rec-all');
    all.hidden = !recs.length;
    all.textContent = scenario.allOn ? '전체 해제' : '전체 설치';
    const body = section.querySelector('#rec-body');
    if (!recs.length) {
      body.innerHTML = `<p class="rec-done">${remaining <= 0 ? `목표 ${scenario.k}곳을 직접 설치한 대여소로 모두 채웠습니다.` : '더 놓을 수 있는 후보지가 없습니다.'}</p>`;
      return;
    }
    body.innerHTML = `<ol class="rec-list">${recs.map(st => {
      const tags = st.supporters.length ? st.supporters.map(agentTag).join('') : agentTag('mediator');
      return `<li class="rec-row${st.on ? ' is-on' : ''}">
        <b class="rec-no">${st.order}</b>
        <span class="rec-text"><span class="rec-name">${esc(st.label)}</span><span class="rec-tags">${tags}</span></span>
        <button type="button" class="rec-btn" role="switch" aria-checked="${st.on}" data-rec="${esc(st.id)}" aria-label="${esc(`${st.order}. ${st.label}`)}">${st.on ? '해제' : '설치'}</button>
      </li>`;
    }).join('')}</ol>`;
  }

  // --- ④ 예상 효과 ----------------------------------------------------------------------------------
  function renderEffect(section) {
    const a = scenario.result.annual, { final } = carbonOf(a, store.get().basis);       // 언제나 제조 · 수리까지 뺀 최종 감축량을 적는다
    const [trips, tripUnit] = tripCount(a.delta_trips_per_year), net = yearTons(final);
    section.querySelector('#effect').innerHTML = `
      ${band('예상 효과', '<button type="button" class="link-btn" id="open-carbon" data-open-carbon>탄소 감축 보기 ›</button>')}
      <div class="kpis" data-count="${scenario.count}">
        <div class="kpi" data-kpi="trips" data-value="${a.delta_trips_per_year}" data-tip="새 대여소로 늘어나는 따릉이 통행.">
          <span class="kpi-name">연간 추가 이용</span>
          <b class="kpi-value">+${trips}<small>${tripUnit}</small></b>
        </div>
        <div class="kpi${net.up ? ' kpi-neg' : ''}" data-kpi="er" data-value="${final}">
          <span class="kpi-name">실제 탄소 ${net.up ? '증가' : '감축'}</span>
          <b class="kpi-value">${net.amount}<small>톤/년</small></b>
        </div>
      </div>`;
  }

  // 다시 그려도 쓰던 자리(스위치 · 핀 카드)에 초점이 남게 한다
  function keepFocus(section, draw) {
    const el = document.activeElement, inside = el && section.contains(el);
    const key = !inside ? null : el.dataset.rec ? `[data-rec="${CSS.escape(el.dataset.rec)}"]` : el.dataset.pinOpen ? `[data-pin-open="${CSS.escape(el.dataset.pinOpen)}"]` : el.id ? `#${CSS.escape(el.id)}` : null;
    draw();
    if (key && !section.contains(document.activeElement)) section.querySelector(key)?.focus({ preventScroll: true });
  }

  return {
    id: 'place', title: '자전거 배치', order: 10,
    render(section, ctx, reason) {
      if (wired !== section) wire(section);
      const layout = ['district', 'init', 'k', 'reset', 'recs', 'pins'];
      if (!touches(reason, [...layout, 'basis', 'pinMode', 'selectedPin'])) return;
      keepFocus(section, () => {
        if (touches(reason, layout)) renderRecs(section);
        if (touches(reason, [...layout, 'pinMode', 'selectedPin'])) renderPins(section);
        if (touches(reason, [...layout, 'basis'])) renderEffect(section);
      });
    },
    // 핀 구역이 보이게 탭 안에서만 민다(지도는 그대로 둔다)
    revealPin(section, id = null) {
      const target = (id && section?.querySelector(`[data-pin="${CSS.escape(id)}"]`)) || section?.querySelector('#pin-card');
      target?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    },
    dispose() {},
  };
}
