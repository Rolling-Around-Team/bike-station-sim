// 분석 패널의 탭 틀과 '구 현황' 탭. 다른 두 탭(입지 실험 · 비교, AI 에이전트 협상)은 기능 모듈이 register()로 끼워 넣는다.
import { MODE_COLOR } from './map2d.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString('ko-KR', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '–';
/** 0은 아닌데 그 자릿수로 반올림하면 0으로 보이는 작은 값은 자릿수를 두 자리까지 늘려 적는다(−0.04 t가 "−0.0 t"로 보이지 않게). */
export const fmtFine = (value, digits = 1) => {
  if (!Number.isFinite(value)) return '–';
  let d = digits;
  while (d < digits + 2 && value !== 0 && Math.abs(value) < 0.5 * 10 ** -d) d += 1;
  return fmt(value, d);
};
/** reason(바뀐 것의 이름 또는 그 목록)에 keys 가운데 하나라도 있으면 참. reason이 없으면(처음 그릴 때) 언제나 참. */
export const touches = (reason, keys) => !reason || [].concat(reason).some(r => keys.includes(r));

const ALT_LABEL = { walk: '걷기', bike: '개인 자전거', tt: '따릉이', car: '승용차', bus: '버스', rail: '지하철', taxi: '택시' };
const ALT_COLOR = { walk: MODE_COLOR.walk, bike: MODE_COLOR.private_bicycle, tt: MODE_COLOR.shared_bicycle, car: MODE_COLOR.car, bus: MODE_COLOR.public_transport, rail: '#5b9be0', taxi: '#b8552f', fixed: '#9aa0a6' };
const CATEGORY_LABEL = { 버스정류장: '버스정류장', 지하철역: '지하철역', 학교: '학교', 쇼핑시설: '상점·시장', 오피스_업무시설: '업무시설' };

export function createPanels(tabsEl, bodyEl) {
  const panels = [];
  const scrollOf = new Map();      // 탭마다 보던 자리를 기억한다(탭을 바꾸면 다른 탭의 스크롤 위치가 딸려 오지 않게)
  let active = null;

  function select(id) {
    if (!panels.some(p => p.id === id)) return;
    const changed = active !== id;
    if (changed && active) scrollOf.set(active, bodyEl.scrollTop);
    active = id;
    for (const p of panels) {
      p.button.setAttribute('aria-selected', String(p.id === id));
      p.section.hidden = p.id !== id;
    }
    if (changed) bodyEl.scrollTop = scrollOf.get(id) ?? 0;
  }

  return {
    /** title: 넓은 화면의 탭 이름, short: 좁은 화면(모바일)의 탭 이름 */
    register({ id, title, short = title, order = 50, render }) {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'tab';
      button.id = `tab-${id}`;
      button.setAttribute('aria-label', title);
      button.innerHTML = short === title ? esc(title) : `<span class="w-wide">${esc(title)}</span><span class="w-narrow">${esc(short)}</span>`;
      button.addEventListener('click', () => select(id));
      const section = document.createElement('section');
      section.id = `panel-${id}`;
      section.setAttribute('role', 'tabpanel');
      section.setAttribute('aria-labelledby', button.id);
      section.hidden = true;
      const panel = { id, order, button, section, render };
      panels.push(panel);
      panels.sort((a, b) => a.order - b.order);
      tabsEl.replaceChildren(...panels.map(p => p.button));
      bodyEl.replaceChildren(...panels.map(p => p.section));
      if (!active) select(id); else select(active);
      return panel;
    },
    select,
    has: id => panels.some(p => p.id === id),
    get active() { return active; },
    get ids() { return panels.map(p => p.id); },
    // 상태가 바뀌면 각 탭을 다시 그린다. reason: 바뀐 것의 이름(들). 탭이 골라서 반응한다.
    update(ctx, reason) {
      for (const p of panels) {
        try { p.render(p.section, ctx, reason); } catch (error) { p.section.innerHTML = `<p class="notice">이 탭을 그리지 못했습니다: ${esc(error.message)}</p>`; console.error(error); }
      }
    },
    clear() { panels.length = 0; active = null; scrollOf.clear(); tabsEl.replaceChildren(); bodyEl.replaceChildren(); },
  };
}

// --- 탭: 구 현황 ---------------------------------------------------------------
// 선택한 자치구의 지금 모습: 주민 표본, 기존 대여소, 후보 거점, 평소 이동수단, 대여소 접근 현황.
export function overviewPanel({ scenario = () => null } = {}) {
  return {
    id: 'overview', title: '구 현황', order: 30,
    render(section, ctx, reason) {
      if (!touches(reason, ['district'])) return;
      const d = ctx.district;
      if (!d.ready) {
        section.innerHTML = `<div class="card"><h3>${esc(d.name)} · 자료 연결 준비 중</h3>
          <p>이 자치구는 아직 경계 지도만 준비되어 있습니다. 주민 · 기존 대여소 · 후보 거점 자료가 연결되면 다른 자치구와 같은 화면(지도, 입지 실험 · 비교, AI 에이전트 협상)이 그대로 동작합니다.</p></div>`;
        return;
      }
      const counts = {};
      for (const r of d.residents) { const k = r.base_alt ?? 'fixed'; counts[k] = (counts[k] ?? 0) + 1; }
      const order = ['car', 'taxi', 'bus', 'rail', 'walk', 'bike', 'tt', 'fixed'].filter(k => counts[k]);
      const total = d.residents.length;
      const altName = k => (k === 'fixed' ? '수단 고정(화물차 등)' : ALT_LABEL[k] ?? k);

      // 대여소 접근 현황(계산 엔진의 설치 전 값)
      const sc = scenario();
      let access = '';
      if (sc) {
        const model = sc.engine.model, blindM = sc.reviewer.criteria.blind_m;
        let n = 0, blind = 0, sumH = 0, sumG = 0;
        for (let i = 0; i < model.n; i++) {
          if (!model.residents[i].model) continue;
          n++; sumH += model.h0[i]; sumG += model.g0[i];
          if (model.h0[i] > blindM || model.g0[i] > blindM) blind++;
        }
        access = `<div class="card" id="access-card">
          <h3>대여소 접근 현황 <span class="muted">· 설치 전</span></h3>
          <div class="stats stats-2">
            <div class="stat"><span>대여소까지 ${fmt(blindM)}m 넘게 걷는 주민</span><b>${fmt(blind)}명</b><small>표본 ${fmt(n)}명 가운데 ${fmt(n ? 100 * blind / n : 0)}%</small></div>
            <div class="stat"><span>대여소까지 평균 거리</span><b>${fmt(n ? (sumH + sumG) / (2 * n) : 0)} m</b><small>집 쪽 ${fmt(n ? sumH / n : 0)} m · 목적지 쪽 ${fmt(n ? sumG / n : 0)} m</small></div>
          </div>
          <p class="muted">집과 목적지에서 가장 가까운 기존 대여소까지의 직선거리입니다. 지금 따릉이 통행은 평일 하루 약 ${fmt(sc.asis.summary.expected_tt_trips_per_weekday)}건으로 계산됩니다.</p>
        </div>`;
      }

      // 후보 거점 유형
      const cat = {};
      for (const c of d.candidates) { const k = c.category || '기타'; cat[k] = (cat[k] ?? 0) + 1; }
      const cats = Object.entries(cat).sort((a, b) => b[1] - a[1]);
      const catMax = Math.max(1, ...cats.map(([, v]) => v));
      const hubs = d.candidates.filter(c => c.transit_hub).length;

      section.innerHTML = `
        ${d.sample ? `<p class="notice"><b>샘플 미리보기.</b> 이 자치구의 주민 · 대여소 · 후보 거점은 화면을 미리 보여 주려고 만든 견본 자료입니다. 수치는 실제와 다르고, 실제 자료가 연결되면 이 안내가 사라집니다.</p>` : ''}
        <div class="stats">
          <div class="stat"><b>${fmt(total)}명</b><span>주민 표본</span><small>만 13세 이상 ${fmt(d.population?.population_13_plus ?? 0)}명을 대표</small></div>
          <div class="stat"><b>${fmt(d.stations.length)}곳</b><span>기존 대여소</span></div>
          <div class="stat"><b>${fmt(d.candidates.length)}곳</b><span>후보 거점</span><small>기존 대여소와 ${fmt(d.candidateRules?.min_gap_existing_m ?? 200)}m 이상</small></div>
        </div>
        <div class="card">
          <h3>평소 이동수단 <span class="muted">· 설치 전</span></h3>
          <div class="bar" role="img" aria-label="평소 이동수단 구성">${order.map(k => `<span style="flex:${counts[k]};background:${ALT_COLOR[k] ?? ALT_COLOR.fixed}" data-tip="${esc(altName(k))} ${counts[k]}명"></span>`).join('')}</div>
          <div class="bar-legend">${order.map(k => `<span><i style="background:${ALT_COLOR[k] ?? ALT_COLOR.fixed}"></i>${esc(altName(k))} ${counts[k]}명</span>`).join('')}</div>
          <p class="muted" style="margin-top:6px">주민 한 명은 평일에 집과 목적지를 한 번 왕복합니다. 재생을 누르면 하루 동선이 지도 위에서 움직이고, 아이콘을 누르면 그 주민의 정보가 뜹니다. 주민은 통계에 맞춰 만든 가상 인물입니다.</p>
        </div>
        ${access}
        <div class="card">
          <h3>후보 거점 유형 <span class="muted">· ${fmt(d.candidates.length)}곳${hubs ? ` · 환승 거점 ${fmt(hubs)}곳` : ''}</span></h3>
          <div class="hbars">${cats.map(([k, v]) => `<div class="hbar"><span>${esc(CATEGORY_LABEL[k] ?? k)}</span><span class="hbar-track"><i style="width:${100 * v / catMax}%"></i></span><b>${fmt(v)}</b></div>`).join('')}</div>
          <p class="muted" style="margin-top:6px">지도 위 「후보 거점 보기」를 켜면 위치가 보입니다. 핀 찍기 모드에서는 후보 거점을 눌러 그 자리에 바로 핀을 놓을 수 있습니다.</p>
        </div>`;
    },
  };
}
