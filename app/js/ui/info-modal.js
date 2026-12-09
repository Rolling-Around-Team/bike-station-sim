// 머리말 오른쪽의 두 창.
//   ⓘ 모형·기준: 산정 기준 토글, 수단 선택 수식, 에이전트 심사 기준, 자료와 한계, LLM 연결(선택)
//   📱 QR 시연: 배포 주소의 QR 코드와 접속 링크
// 평소 화면에는 결과만 두고, 근거와 고급 설정은 이 창 안에 모아 둔다.
import { esc, fmt } from './panels.js';
import { BASIS, BASIS_NOTE, BOUNDARY, BOUNDARY_NOTE, won } from './shared.js';
import { AGENTS } from '../engine/negotiation.js';
import { PROVIDERS, llmConfig, llmReady } from '../llm/index.js';

// [열쇠, 넓은 화면의 이름, 좁은 화면의 이름]
const TABS = [['basis', '산정 기준', '산정 기준'], ['model', '수단 선택 모형', '모형'], ['review', '에이전트 심사 기준', '심사 기준'], ['sources', '자료와 한계', '자료·한계'], ['llm', 'LLM 연결(선택)', 'LLM']];

function makeDialog(id, className) {
  const d = document.createElement('dialog');
  d.id = id;
  d.className = className;
  document.body.appendChild(d);
  // 바깥(어두운 부분)을 누르면 닫는다
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
  return d;
}

/**
 * @param getApp () → {district, params, scenario}  지금 선택된 자치구의 자료
 * @param onLlmChange LLM 설정이 바뀌었을 때
 * @param llm false면 LLM 연결 탭을 두지 않는다(바깥 주소로 나갈 수 없는 곳에 끼워 넣을 때)
 */
export function createInfoModal({ store, getApp, onLlmChange, llm = true }) {
  const tabs = llm ? TABS : TABS.filter(([k]) => k !== 'llm');
  let dialog = null, tab = 'basis', llmNote = '';

  const seg = (name, options, value, notes) => `<div class="opt-set" role="radiogroup" aria-label="${esc(name)}">${Object.entries(options).map(([k, label]) =>
    `<button type="button" class="opt" role="radio" data-${name}="${k}" aria-checked="${k === value}"><b>${esc(label)}</b><small>${esc(notes[k])}</small></button>`).join('')}</div>`;

  function basisHtml() {
    const { basis, boundary } = store.get();
    return `<p>「입지 배치 · 효과」 탭의 순 탄소감축과 감축 1톤당 비용을 세는 기준입니다.</p>
      <h4>승용차 대체를 세는 기준</h4>${seg('basis', BASIS, basis, BASIS_NOTE)}
      <h4>배출을 빼는 범위</h4>${seg('boundary', BOUNDARY, boundary, BOUNDARY_NOTE)}
      <p class="muted">탄소 감축 5단계 그림은 범위와 상관없이 공식 인정 순감축(③)과 전 과정 최종 순감축(⑤)을 함께 보여 줍니다. 에이전트의 핀 심사는 언제나 모형 직접 산출 기준으로 합니다.</p>`;
  }

  function modelHtml() {
    const { district, params: P } = getApp();
    const meta = district?.model ?? {};
    const lv = P.lca_levels?.find(l => l.key === P.lca_base);
    const unit = P.station_opex_krw + P.bikes_per_station * P.bike_price_krw.base / P.bike_life_years;
    return `<p>주민 한 사람이 어떤 수단을 고를지는 수식 모형(다항 로짓)이 계산합니다. 새 대여소가 생기면 집과 목적지에서 대여소까지 걷는 시간이 줄고, 그만큼 따릉이의 효용이 올라 선택 확률이 바뀝니다.</p>
      <p class="formula">P(대안) = exp(U_대안) ÷ Σ exp(U)</p>
      <p class="formula">U_따릉이(설치 후) = U_따릉이(설치 전) + β_시간 × ${fmt(meta.access_weight ?? 1.84, 2)} × 접근·이탈 도보시간 변화(분)</p>
      <ul>
        <li>도보시간은 직선거리 1m당 ${fmt(meta.walk_access_min_per_m ?? 0.016, 3)}분으로 봅니다(시속 4.5km, 우회 1.2배).</li>
        <li>대여소 거리는 기존 대여소와 새로 놓은 대여소(내가 찍은 핀과 켜 둔 AI 맞춤 추천) 가운데 가장 가까운 곳까지의 직선거리입니다.</li>
        <li>추가 이용량 = Σ(따릉이 확률 증가 × 하루 ${fmt(P.legs_per_day)}회 통행 × 주민 1명이 대표하는 인구) × 평일 ${fmt(P.weekdays_per_year)}일</li>
      </ul>
      <h4>탄소 계산</h4>
      <ul>
        <li>① 승용차 대체 감축 = 승용차를 대체한 이동거리 × 배출계수 ${fmt(P.ef_weighted_g_per_pkm, 1)} g/인km</li>
        <li>② 재배치 트럭 연료 = 늘어난 통행 1건당 ${fmt(P.reloc_g_per_trip, 2)} g</li>
        <li>③ 공식 인정 순감축 = ① − ②</li>
        <li>④ 자전거·거치대 제조·수리(LCA) = 따릉이 주행 1km당 ${fmt(lv?.per_km_g ?? 0, 2)} g${lv?.per_trip_g ? ` + 1건당 ${fmt(lv.per_trip_g, 2)} g` : ''}</li>
        <li>⑤ 전 과정(LCA) 최종 순감축 = ③ − ④</li>
        <li>대여소 한 곳의 연간 비용 = 운영비 ${won(P.station_opex_krw)} + 자전거 ${fmt(P.bikes_per_station)}대 × ${won(P.bike_price_krw.base)} ÷ ${fmt(P.bike_life_years)}년 = ${won(unit)}</li>
      </ul>`;
  }

  function reviewHtml() {
    const { scenario } = getApp();
    const c = scenario?.reviewer.criteria;
    if (!c) return '<p>이 자치구는 아직 자료가 연결되지 않아 심사 기준을 보여 줄 수 없습니다.</p>';
    const agent = (k, body) => `<div class="crit" style="--a:${AGENTS[k].color};--ai:${AGENTS[k].ink}"><span class="avatar" aria-hidden="true">${esc(AGENTS[k].initial)}</span><div><b>${esc(AGENTS[k].name)}</b>${body}</div></div>`;
    return `<p>네 에이전트는 내가 찍은 핀마다 <b>그 자리 한 곳만 새로 놓았을 때</b>의 계산값을 아래 기준과 견주어 추천(O) · 조건부(△) · 비추천(X)을 냅니다.</p>
      ${agent('carbon', `<ul><li><b>O</b> 제조·수리까지 뺀 전 과정(LCA) 순감축이 0보다 크고, 주민 표본을 다시 뽑아도 0 위에 머뭅니다.</li><li><b>△</b> 순감축이 0보다 크지만 표본을 다시 뽑으면 0 아래로 내려갈 수 있습니다.</li><li><b>X</b> 승용차 대체 비중이 손익분기에 못 미쳐 전 과정으로는 순배출입니다.</li></ul>`)}
      ${agent('welfare', `<ul><li><b>O</b> 추가 이용이 평일 하루 ${fmt(c.welfare_trips_per_day)}건(기존 대여소 평균 대여의 절반) 이상이거나, 대여소까지 ${fmt(c.blind_m)}m 넘게 걷던 주민이 가까워지고 하루 ${fmt(c.welfare_blind_trips_per_day)}건 이상 늘어납니다.</li><li><b>△</b> 이용은 늘지만 그보다 적거나, 주변 ${fmt(c.poi_near_m)}m 안의 대중교통 · 학교 · 생활거점에서 대여소까지 거리가 ${fmt(c.poi_gain_m)}m 넘게 줄어듭니다.</li><li><b>X</b> 접근이 나아지는 주민도, 가까워지는 생활거점도 없습니다.</li></ul>`)}
      ${agent('budget', `<ul><li><b>X</b> 기존 대여소나 다른 핀과 ${fmt(c.duplicate_m)}m 안(중복 투자)${c.has_zones ? ', 또는 설치제한구역(수면 · 공항 · 공원 · 군사) 안' : ''}입니다.</li><li><b>O</b> 감축 1톤당 비용이 ${won(c.cost_ok_krw_per_t)} 이하입니다. <b>△</b> ${won(c.cost_warn_krw_per_t)} 이하. <b>X</b> 그보다 비싸거나 순감축이 없습니다.</li><li>한 곳의 연간 비용은 ${won(c.unit_cost_krw)}이고, 하루 대여 · 반납이 처리 상한 ${fmt(c.cap_per_station_per_day)}건을 넘으면 넘치는 수요는 빼고 셉니다.</li></ul>`)}
      ${agent('mediator', `<ul><li><b>설치 적극 권장</b> 비추천이 없고 추천이 둘 이상입니다.</li><li><b>재검토 권고</b> 설치제한구역이거나 비추천이 둘 이상입니다.</li><li><b>위치 미세조정 권고</b> 그 밖의 경우입니다. 반경 ${fmt(c.alt_radius_m)}m 안에 판정이 더 좋은 후보 거점이 있으면 한 곳을 대안으로 알려 줍니다.</li></ul>`)}
      <h4>AI 맞춤 추천은 어떻게 정하나</h4>
      <p>기존 대여소와 내가 찍은 핀이 이미 설치되어 있다고 보고, 목표 수에서 내 핀을 뺀 나머지 자리를 정합니다. 내 핀에서 ${fmt(scenario.negotiator.pin_gap_m)}m 안의 후보지는 빼고, 추천끼리는 ${fmt(scenario.negotiator.spacing_m)}m 이상 띄웁니다.</p>
      <p>세 에이전트가 각자의 잣대(전 과정 순감축 · 추가 이용 · 처리 상한을 넣은 순감축)만으로 고른 단독안을 100%로 놓고, 어떤 조합이 각자에게 몇 %를 주는지(만족도)를 잽니다. 정책조정 에이전트는 가장 낮은 만족도가 가장 높아지는 조합을 추천으로 확정합니다.</p>`;
  }

  function sourcesHtml() {
    const { district } = getApp();
    const n = district?.residents.length ?? 0;
    return `<h4>자료</h4>
      <ul>
        <li>수단 선택: 2023 서울서베이 가구원 자료, 김지윤 외(2021) 수단선택 계수, Rakow 외(2024) 보정식.</li>
        <li>탄소: 외부사업 방법론 07A-009-Ver02, 따릉이 외부사업 사업계획서 Version 04.</li>
        <li>전 과정 배출: de Bortoli(2021) 외. 비용: 서울시설공단 예산 자료.</li>
        <li>지도: OpenStreetMap, 서울시 공공자전거 대여소 정보. 자치구 경계: 통계청 SGIS를 가공한 vuski/admdongkor.</li>
      </ul>
      <h4>읽을 때 주의할 점</h4>
      <ul>
        <li>주민 ${fmt(n)}명은 통계에 맞춰 만든 가상 인물이고 집 위치는 가상 배정 지점입니다.${district?.sample ? ' 이 자치구는 화면을 미리 보여 주는 견본 자료라 수치가 실제와 다릅니다.' : ''}</li>
        <li>연간 값은 주민 한 명이 약 ${fmt(district?.population?.weight_per_resident ?? 0)}명을 대표한다고 보고 곱한 값이라 절대 크기는 상한에 가깝습니다. 배치끼리 견주는 용도로 읽어야 합니다.</li>
        <li>지도에 그려지는 이동 경로는 도로망 최단경로로 만든 표시용 경로입니다.</li>
        <li>공식 인증용 산정이 아닙니다. 방법론은 실제 이용자 설문을 요구합니다.</li>
        <li>에이전트의 만족도는 각자의 단독안을 100%로 놓은 상대값입니다.</li>
      </ul>
      <h4>저작권</h4>
      <p class="muted">지도 자료 © OpenStreetMap contributors (ODbL) · 서울특별시 공공데이터 · 자치구 경계 통계청 SGIS(공공누리 제1유형), vuski/admdongkor (CC BY 4.0) · 인물·차량 모델 Quaternius (CC0) · three.js (MIT) · Leaflet (BSD-2)</p>`;
  }

  function llmHtml() {
    const current = PROVIDERS[llmConfig.provider] ? llmConfig.provider : 'none';
    return `<p>넣지 않아도 모든 기능이 그대로 동작합니다. 키를 넣으면 「AI 에이전트 협상」 탭의 전체 라운드 대화 기록에서 발언 문장을 LLM이 자연스럽게 다듬어 줍니다. 어디에 놓을지와 모든 수치는 그대로이고 말투만 바뀝니다.</p>
      <fieldset class="radio-set"><legend>연결</legend>
        <label><input type="radio" name="llm-provider" value="none" ${current === 'none' ? 'checked' : ''}> 사용 안 함</label>
        ${Object.values(PROVIDERS).map(p => `<label><input type="radio" name="llm-provider" value="${esc(p.id)}" ${current === p.id ? 'checked' : ''}> ${esc(p.name)}</label>`).join('')}
      </fieldset>
      <label class="field-col">API 키<input type="password" id="llm-key" autocomplete="off" spellcheck="false" value="${esc(llmConfig.apiKey)}"></label>
      <label class="field-col">모델<input type="text" id="llm-model" list="llm-models" autocomplete="off" spellcheck="false" value="${esc(llmConfig.model)}"><datalist id="llm-models"></datalist></label>
      <p class="muted">키는 이 탭의 메모리에만 두고 어디에도 저장하지 않습니다. 새로 고치면 지워집니다. 요청은 이 브라우저에서 고른 회사의 API로 바로 가고, 요금은 그 키의 계정에 붙습니다. 여럿이 쓰는 기기에서는 넣지 마세요.</p>
      <p class="plan-actions"><button type="button" id="llm-save">적용</button><span class="muted" id="llm-note" role="status">${esc(llmNote)}</span></p>`;
  }

  function syncLlmFields() {
    const id = dialog.querySelector('input[name="llm-provider"]:checked')?.value ?? 'none', p = PROVIDERS[id];
    const key = dialog.querySelector('#llm-key'), model = dialog.querySelector('#llm-model');
    if (!key) return;
    key.disabled = !p; model.disabled = !p;
    key.placeholder = p?.keyHint ?? '사용 안 함';
    dialog.querySelector('#llm-models').innerHTML = (p?.models ?? []).map(m => `<option value="${esc(m)}"></option>`).join('');
    if (p && !model.value) model.value = p.defaultModel;
    if (!p) model.value = '';
  }

  function render() {
    const body = { basis: basisHtml, model: modelHtml, review: reviewHtml, sources: sourcesHtml, llm: llmHtml }[tab]();
    dialog.innerHTML = `<div class="dialog-box">
      <header class="dialog-head"><h2>모형 · 기준</h2><button type="button" class="dialog-close" data-close aria-label="닫기">×</button></header>
      <nav class="dialog-tabs" role="tablist" aria-label="모형·기준">${tabs.map(([k, label, short]) => `<button type="button" role="tab" data-info-tab="${k}" aria-selected="${k === tab}" aria-label="${esc(label)}">${short === label ? esc(label) : `<span class="w-wide">${esc(label)}</span><span class="w-narrow">${esc(short)}</span>`}</button>`).join('')}</nav>
      <div class="dialog-body" data-tab="${tab}">${body}</div>
    </div>`;
    if (tab === 'llm') syncLlmFields();
  }

  function build() {
    dialog = makeDialog('info-dialog', 'dialog dialog-wide');
    dialog.addEventListener('click', e => {
      const t = sel => e.target.closest(sel);
      let el;
      if (t('[data-close]')) { dialog.close(); return; }
      if ((el = t('[data-info-tab]'))) { tab = el.dataset.infoTab; llmNote = ''; render(); return; }
      if ((el = t('[data-basis]'))) { store.set({ basis: el.dataset.basis }); render(); return; }
      if ((el = t('[data-boundary]'))) { store.set({ boundary: el.dataset.boundary }); render(); return; }
      if (t('#llm-save')) {
        const id = dialog.querySelector('input[name="llm-provider"]:checked')?.value ?? 'none';
        llmConfig.provider = PROVIDERS[id] ? id : 'none';
        llmConfig.apiKey = PROVIDERS[id] ? dialog.querySelector('#llm-key').value : '';
        llmConfig.model = PROVIDERS[id] ? dialog.querySelector('#llm-model').value.trim() : '';
        if (!llmReady()) { llmConfig.provider = 'none'; llmNote = PROVIDERS[id] ? '키가 비어 있어 연결하지 않았습니다.' : '연결을 껐습니다.'; }
        else llmNote = '연결했습니다. 「AI 에이전트 협상」 탭의 전체 라운드 대화 기록에서 발언을 다듬을 수 있습니다.';
        onLlmChange?.();
        render();
      }
    });
    dialog.addEventListener('change', e => { if (e.target.name === 'llm-provider') { dialog.querySelector('#llm-model').value = ''; syncLlmFields(); } });
  }

  return {
    open(section = null) {
      if (!dialog) build();
      if (section && tabs.some(([k]) => k === section)) tab = section;
      llmNote = '';
      render();
      if (!dialog.open) dialog.showModal();
    },
    get isOpen() { return Boolean(dialog?.open); },
    close() { dialog?.close(); },
  };
}

/** QR 시연 창. image: QR 그림 파일 주소, url: 배포 주소 */
export function createQrModal({ url, image }) {
  let dialog = null;
  function build() {
    dialog = makeDialog('qr-dialog', 'dialog dialog-qr');
    dialog.innerHTML = `<div class="dialog-box">
      <header class="dialog-head"><h2>QR로 접속하기</h2><button type="button" class="dialog-close" data-close aria-label="닫기">×</button></header>
      <div class="dialog-body qr-body">
        <img class="qr-img" src="${esc(image)}" alt="접속 주소 QR 코드" width="232" height="232">
        <p>휴대폰 카메라로 QR을 비추면 같은 화면이 열립니다.</p>
        <p class="qr-link"><a href="${esc(url)}" target="_blank" rel="noopener">${esc(url)}</a></p>
        <p class="plan-actions"><button type="button" id="qr-copy">주소 복사</button><span class="muted" id="qr-note" role="status"></span></p>
      </div>
    </div>`;
    dialog.addEventListener('click', async e => {
      if (e.target.closest('[data-close]')) { dialog.close(); return; }
      if (!e.target.closest('#qr-copy')) return;
      const note = dialog.querySelector('#qr-note');
      try { await navigator.clipboard.writeText(url); note.textContent = '복사했습니다.'; }
      catch { note.textContent = '복사하지 못했습니다.'; }
    });
  }
  return {
    open() { if (!dialog) build(); dialog.querySelector('#qr-note').textContent = ''; if (!dialog.open) dialog.showModal(); },
    get isOpen() { return Boolean(dialog?.open); },
  };
}
