// 분석 패널의 탭 틀과 기본 탭(현황, 자료·한계). 다른 탭은 각 기능 모듈이 registerPanel()로 끼워 넣는다.
import { MODE_COLOR } from './map2d.js';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString('ko-KR', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '–';

const ALT_LABEL = { walk: '걷기', bike: '개인 자전거', tt: '따릉이', car: '승용차', bus: '버스', rail: '지하철', taxi: '택시' };
const ALT_COLOR = { walk: MODE_COLOR.walk, bike: MODE_COLOR.private_bicycle, car: MODE_COLOR.car, bus: MODE_COLOR.public_transport, rail: '#5b9be0', fixed: '#9aa0a6' };
const PURPOSE_LABEL = { commute_transfer: '통근·통학', leisure: '여가', near_errand: '장보기·용무' };

export function createPanels(tabsEl, bodyEl) {
  const panels = [];
  let active = null;

  function select(id) {
    active = id;
    for (const p of panels) {
      p.button.setAttribute('aria-selected', String(p.id === id));
      p.section.hidden = p.id !== id;
    }
  }

  return {
    register({ id, title, order = 50, render }) {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'tab';
      button.id = `tab-${id}`;
      button.textContent = title;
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
    // 상태가 바뀌면 각 탭을 다시 그린다. reason: 바뀐 것의 이름(탭이 골라서 반응한다)
    update(ctx, reason) {
      for (const p of panels) {
        try { p.render(p.section, ctx, reason); } catch (error) { p.section.innerHTML = `<p class="notice">이 탭을 그리지 못했습니다: ${esc(error.message)}</p>`; console.error(error); }
      }
    },
    clear() { panels.length = 0; active = null; tabsEl.replaceChildren(); bodyEl.replaceChildren(); },
  };
}

// --- 탭: 현황 -----------------------------------------------------------------
export function overviewPanel() {
  return {
    id: 'overview', title: '현황', order: 10,
    render(section, ctx, reason) {
      if (reason && !['district', 'resident'].includes(reason)) return;
      const d = ctx.district;
      if (!d.ready) {
        section.innerHTML = `<div class="card"><h3>${esc(d.name)} · 데이터 연동 준비 중</h3>
          <p>이 자치구는 아직 경계 지도만 들어 있습니다. 주민, 기존 대여소, 후보지 자료를 표준 파일로 넣으면 강서구와 같은 화면(지도, 설치 전후 비교, 에이전트 협상)이 그대로 동작합니다.</p>
          <ul><li>넣을 파일: residents.json, existing_stations.json, candidates.json, precomputed_summary.json</li><li>위치: app/data/districts/${esc(d.id)}/</li></ul>
          <p class="muted">CSV에서 바꾸는 도구와 검사 방법은 저장소의 TEAM_DISTRICT_GUIDE.md에 있습니다.</p></div>`;
        return;
      }
      const counts = {};
      for (const r of d.residents) { const k = r.base_alt ?? 'fixed'; counts[k] = (counts[k] ?? 0) + 1; }
      const order = ['car', 'bus', 'rail', 'walk', 'bike', 'fixed'].filter(k => counts[k]);
      const total = d.residents.length;
      const r = d.residentById.get(ctx.selectedResident);
      section.innerHTML = `
        ${d.sample ? `<p class="notice"><b>샘플 미리보기.</b> 이 자치구의 주민·대여소·후보지는 화면을 미리 보여 주려고 임의로 만든 견본입니다. 수치는 실제와 무관하고, 실제 자료를 넣으면 이 안내가 사라집니다.</p>` : ''}
        <div class="stats">
          <div class="stat"><b>${fmt(total)}</b><span>${d.sample ? '견본 주민' : '합성 주민'}</span><small>만 13세 이상 ${fmt(d.population?.population_13_plus ?? 0)}명을 대표</small></div>
          <div class="stat"><b>${fmt(d.stations.length)}</b><span>기존 대여소</span></div>
          <div class="stat"><b>${fmt(d.candidates.length)}</b><span>신규 후보지</span><small>기존 대여소와 ${fmt(d.candidateRules?.min_gap_existing_m ?? 200)}m 이상</small></div>
        </div>
        <div class="card">
          <h3>평소 이동수단(설치 전)</h3>
          <div class="bar" role="img" aria-label="평소 이동수단 구성">${order.map(k => `<span style="flex:${counts[k]};background:${ALT_COLOR[k]}" title="${esc(k === 'fixed' ? '수단 고정' : ALT_LABEL[k])} ${counts[k]}명"></span>`).join('')}</div>
          <div class="bar-legend">${order.map(k => `<span><i style="background:${ALT_COLOR[k]}"></i>${esc(k === 'fixed' ? '수단 고정(트럭 등)' : ALT_LABEL[k])} ${counts[k]}명</span>`).join('')}</div>
          <p class="muted" style="margin-top:6px">주민 1명은 평일에 집과 목적지를 한 번 왕복합니다. 재생 버튼을 누르면 하루 동선이 지도 위에서 움직입니다.</p>
        </div>
        ${r ? `<div class="card" id="resident-card">
          <h3>선택한 주민 ${esc(r.id)}</h3>
          <dl class="kv">
            <dt>특성</dt><dd>${esc(r.age_band)} ${esc(r.sex)} · ${esc(r.occupation)}</dd>
            <dt>평소 수단</dt><dd>${esc(r.baseline_mode)}${r.model ? '' : r.under_min_age ? ' (만 13세 미만 · 따릉이 계산에서 제외)' : ' (모형에서 수단 고정)'}</dd>
            <dt>목적지</dt><dd>${esc(r.place_name)} · ${esc(r.place_category)} · ${esc(PURPOSE_LABEL[r.purpose] ?? r.purpose)}</dd>
            <dt>출발 · 귀가</dt><dd>${esc(r.depart)} · ${esc(r.return_depart)}</dd>
            <dt>직선거리</dt><dd>${fmt(r.straight_m)} m</dd>
            <dt>가장 가까운 대여소</dt><dd>집에서 ${fmt(r.h0)} m · 목적지에서 ${fmt(r.g0)} m</dd>
          </dl>
        </div>` : ''}`;
    },
  };
}

// --- 탭: 자료·한계 -------------------------------------------------------------
export function sourcesPanel() {
  return {
    id: 'sources', title: '자료·한계', order: 90,
    render(section, ctx, reason) {
      if (reason && reason !== 'district') return;
      section.innerHTML = `
        <div class="card"><h3>무엇을 보여 주나</h3>
          <ul>
            <li>합성 주민 ${fmt(ctx.district.residents.length)}명의 평일 왕복 통행(3편)과, 실증 자료로 보정한 수단 선택 확률(4편).</li>
            <li>신규 대여소를 놓았을 때 접근 거리가 줄어든 주민의 따릉이 선택 확률 변화와 순 탄소 감축·비용(5편).</li>
            <li>후보지 가운데 어디에 놓을지를 정하는 네 에이전트의 협상. 협상은 계산 엔진의 수치만 쓰는 규칙 엔진이 만들고, API 키를 넣었을 때만 LLM이 발언 문장을 새로 씁니다.</li>
          </ul>
        </div>
        <div class="card"><h3>자료</h3>
          <ul>
            <li>수단 선택: 2023 서울서베이 가구원 자료, 김지윤 외(2021) 수단선택 계수, Rakow 외(2024) 보정식.</li>
            <li>탄소: 외부사업 방법론 07A-009-Ver02, 따릉이 외부사업 사업계획서 Version 04.</li>
            <li>전생애 배출: de Bortoli(2021) 외. 비용: 서울시설공단 예산 자료.</li>
            <li>지도: OpenStreetMap, 서울시 공공자전거 대여소 정보. 자치구 경계: 통계청 SGIS(공공누리 제1유형)를 가공한 vuski/admdongkor(CC BY 4.0).</li>
          </ul>
        </div>
        <div class="card"><h3>읽을 때 주의할 점</h3>
          <ul>
            <li>주민은 합성 인물이고 집 위치는 가상 배정 지점입니다.</li>
            <li>${esc(ctx.district.name)} 연간 값은 주민 1명이 약 ${fmt(ctx.district.population?.weight_per_resident ?? 0)}명을 대표한다고 보고 곱한 값이라 절대 크기는 상한에 가깝습니다. 전략 간 비교용으로 읽어야 합니다.</li>
            <li>화면에 그려지는 경로는 도로망 최단경로로 만든 표시용 경로입니다.</li>
            <li>공식 인증용 산정이 아닙니다. 방법론은 실제 이용자 설문을 요구합니다.</li>
            <li>에이전트의 만족도는 각자의 단독안을 100%로 놓은 상대값입니다. 예산효율 에이전트의 처리 상한(대여소 1곳당 평일 대여·반납 약 197건)은 협상용 잣대이고, 화면의 순감축·비용 수치는 5편 산식 그대로입니다.</li>
          </ul>
        </div>`;
    },
  };
}
