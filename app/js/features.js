// 계산(시나리오)과 화면(지도 · 탭 · 안내 띠 · 알림)을 잇는 곳.
// 상태의 흐름은 하나다: 목표 대여소 수(K) · 내 핀 · 켜 둔 추천이 바뀌면 sync()가 화면 전체를 한 번에 맞춘다.
// 지도 위 [설치 전 | 설치 후]는 지도가 보여 주는 시점일 뿐이고, 배치를 바꾸는 동작은 언제나 '설치 후'로 넘긴다.
import { createScenario, PIN_MAX, K_DEFAULT } from './scenario.js';
import { placePanel } from './ui/place-panel.js';
import { carbonPanel } from './ui/carbon-panel.js';
import { agentsPanel } from './ui/agents-panel.js';
import { DECISION_MARK } from './ui/review-cards.js';
import { esc, fmt } from './ui/panels.js';
import { CATEGORY_LABEL, residentWho } from './ui/labels.js';
import { residentAt, MODE_LABEL } from './world/day-builder.js';
import { TT } from './engine/index.js';

const PIN_FAIL = {
  outside: '구 경계 밖에는 핀을 놓을 수 없습니다.',
  full: `핀은 최대 ${PIN_MAX}곳까지 놓을 수 있습니다.`,
  same: '이미 핀이 있는 자리입니다.',
};
const MOVING_TEXT = { walk: '도보로 이동 중', private_bicycle: '개인 자전거로 이동 중', shared_bicycle: '따릉이로 이동 중', car: '승용차로 이동 중', public_transport: '대중교통으로 이동 중' };
const PHASE_TEXT = { rent: '대여소에서 따릉이를 빌리는 중', push: '따릉이를 반납하는 중' };
// 평소 수단 이름: 조사 원자료의 긴 이름을 화면 낱말로 바꾼다. 표에 없는 값은 첫 쉼표 앞까지만 적는다(자전거 · 트럭 · 기타)
const MODE_NAME = { '승용차,승합차(벤)': '승용차', 걸어서: '도보', '전철,지하철': '지하철', '시내,좌석,마을버스': '버스', 복합수단: '대중교통', '통근,통학차량': '통근차량' };
const shortMode = text => { const key = String(text ?? '').trim(); return MODE_NAME[key] ?? key.split(',')[0].trim(); };
// 거점 분류 이름: 화면 낱말로 바꾸고, 표에 없는 값은 그대로 적는다. 동 이름이 있으면 뒤에 붙인다
const siteWhere = c => [CATEGORY_LABEL[c.category] ?? c.category, !c.admin_dong || c.admin_dong === '해당없음' ? '' : c.admin_dong].filter(Boolean).join(' · ');
// 프로필 꼬리표: 원자료의 '해당없음'은 빼고, 합성 표본 표시 괄호는 떼어 낸다(값 자체는 residents.json에 그대로 있다)
const profileTag = v => (String(v ?? '').startsWith('해당없음') ? '' : String(v ?? '').replace(/\s*\(합성[^)]*\)\s*$/, '').trim());

/**
 * @param toast (text, tone) 지도 위 짧은 알림
 * @param openInfo (section) ⓘ 모형·기준 창 열기
 * @param currentDay () → 지금 지도에 그려지는 하루 기록
 */
export async function installFeatures({ app, store, ctx, renderFrame, rebuildDays, currentDay, toast, openInfo, query, firstLoad }) {
  const district = app.district;
  const $ = id => document.getElementById(id);
  const settings = app.config.negotiation ?? {};
  const defaultK = Number(settings.default_n) || K_DEFAULT;

  // 시나리오는 만들어지는 동안에도 onChange('init')을 부른다. 그때는 아직 화면이 준비되지 않았으므로 건너뛴다.
  let ready = false;
  const kWanted = firstLoad ? (query.get('k') ?? query.get('n')) : null;
  const scenario = createScenario({
    district, params: app.params, negotiation: settings, review: app.config.review ?? {},
    k: Number(kWanted) || defaultK, defaultK,
    onChange: reason => { if (ready) request(reason); },
  });
  app.scenario = scenario;

  // --- 여러 변화를 한 번의 화면 갱신으로 묶는다 ------------------------------------------------------
  let depth = 0;
  const pending = new Set();
  function request(reason) {
    if (depth > 0) { pending.add(reason); return; }
    sync([reason]);
  }
  function batch(fn) {
    depth += 1;
    try { fn(); } finally {
      depth -= 1;
      if (depth === 0 && pending.size) { const reasons = [...pending]; pending.clear(); sync(reasons); }
    }
  }
  const is3d = () => store.get().view === '3d' && Boolean(app.host);
  const to2d = () => { if (store.get().view === '3d') store.set({ view: '2d' }); };
  const tobe = () => store.get().policy === 'tobe';

  // --- 지도 말풍선 ---------------------------------------------------------------------------------
  function stateText(r) {
    const day = currentDay();
    const s = day ? residentAt(day, r, app.playback.time) : null;
    if (!s) return '';
    if (s.moving) return (s.bike && PHASE_TEXT[s.phase]) || MOVING_TEXT[s.mode] || `${MODE_LABEL[s.mode] ?? ''} 이동 중`;
    return s.atHome ? '집에 있음' : `${r.place_name ?? '목적지'}에 머무는 중`;
  }
  /** 주민 아이콘의 작은 말풍선(3D 카드도 같은 내용). residents.json의 profile(원본 페르소나 · 시나리오 값)이 있으면 프로필로 그린다. 주민 번호는 적지 않는다 */
  function residentInfo(id) {
    const d = scenario.residentDetail(id);
    if (!d) return '';
    const r = d.resident, post = tobe(), pf = r.profile ?? null;
    const dest = [r.place_name ?? '목적지', pf?.external_region].filter(Boolean).map(t => `<span class="pf-place">${esc(t)}</span>`).join(' → ');
    const trip = `${esc(r.depart ?? '')} 출발 → ${dest}`;
    let prob = '';
    if (!r.model) {
      // 만 13세 미만은 따릉이를 혼자 빌릴 수 없어 계산에서 뺀다(변환 도구가 under_min_age로 표시해 둔다)
      prob = `<p class="pop-note">${r.under_min_age
        ? '만 13세 미만이어서 따릉이를 혼자 빌릴 수 없는 주민입니다. 지도에는 평소 수단으로 움직이는 모습만 보이고, 이용 확률 계산에는 넣지 않습니다.'
        : '수단이 고정된 통행이라 따릉이 이용 확률을 계산하지 않습니다.'}</p>`;
    }
    else {
      const p0 = d.pAsis[TT] * 100, p1 = d.pPost[TT] * 100, up = post && d.dp > 0;
      // 칸이 좁아 값이 두 줄이 되더라도 화살표 뒤에서만 끊기게 앞뒤를 따로 묶는다
      const near = (a, b) => (post && b < a ? `<span>${fmt(a)} →</span> <b>${fmt(b)} m</b>` : `<span>${fmt(a)} m</span>`);
      prob = `<dl class="pop-kv">
        <div><dt>따릉이 이용 확률</dt><dd>${up ? `<span>${fmt(p0, 1)}% →</span> <b class="up">${fmt(p1, 1)}%</b>` : `<span>${fmt(p0, 1)}%</span>`}</dd></div>
        <div><dt>집 앞 대여소</dt><dd>${near(d.h0, d.h)}</dd></div>
        <div><dt>목적지 대여소</dt><dd>${near(d.g0, d.g)}</dd></div>
      </dl>`;
    }
    const tags = pf ? [pf.job, pf.education, pf.marital, pf.household].map(profileTag).filter(Boolean) : [];
    // 취미 3개는 짧은 것부터 놓아 작은 꼬리표 두 개가 한 줄에 나란히 들어가게 한다
    const likes = (pf?.keywords ?? []).slice(0, 3).sort((a, b) => String(a).length - String(b).length);
    return `<div class="pop pop-res${pf ? ' pop-profile' : ''}">
      <div class="pop-head">
        <p class="pop-title${pf ? ' pf-head' : ''}"><b>${esc(residentWho(r))}</b>${pf?.dong ? `<span class="pf-dong">${esc(pf.dong)}</span>` : ''}</p>
        <p class="pop-now">${esc(stateText(r))}</p>
      </div>
      ${tags.length ? `<p class="pf-tags">${tags.map(t => `<span>${esc(t)}</span>`).join('&nbsp;· ')}</p>` : ''}
      <p class="pop-sub">평소 ${esc(shortMode(r.baseline_mode) || '이동')} · ${trip}${pf?.purpose_text ? `<span class="pf-gap"> </span><span class="pf-purpose">${esc(pf.purpose_text)}</span>` : ''}</p>
      ${likes.length ? `<p class="pf-likes">${likes.map(t => `<span>${esc(t)}</span>`).join('')}</p>` : ''}
      ${prob}
    </div>`;
  }
  /** 내 핀의 말풍선 */
  function pinInfo(id) {
    const rv = scenario.reviews.find(r => r.id === id);
    if (!rv) return '';
    return `<div class="pop pop-pin">
      <p class="pop-title">핀 #${rv.order} <small>${esc(rv.label)}</small></p>
      <p class="pop-actions"><button type="button" data-pop="pin-detail" data-id="${esc(id)}">심사 보기</button><button type="button" class="ghost" data-pop="pin-remove" data-id="${esc(id)}">삭제</button></p>
    </div>`;
  }
  /** AI 맞춤 추천으로 놓인 신규 대여소의 말풍선 */
  function siteInfo(id) {
    const c = district.candidateById.get(id);
    if (!c) return '';
    const res = scenario.result, order = scenario.orderOf(id);
    let users = 0, car = 0;
    for (let i = 0; i < res.dp.length; i++) {
      if (!(res.dp[i] > 0) || (res.dist.hi[i] !== c.index && res.dist.gi[i] !== c.index)) continue;
      users++; if (district.residents[i].direct_car) car++;
    }
    const where = siteWhere(c);
    return `<div class="pop pop-site">
      <p class="pop-title">AI 추천 ${order || ''}</p>
      <p class="pop-name">${esc(c.name)}</p>
      ${where ? `<p class="pop-sub">${esc(where)}</p>` : ''}
      <p class="pop-sub">이용 예상 주민 ${users}명${car ? ` · 승용차 이용 ${car}명` : ''}</p>
    </div>`;
  }

  // --- 3D에서 고른 주민의 정보 카드(2D에서는 말풍선이 대신한다) ----------------------------------------
  function renderResidentCard() {
    const card = $('resident-card'), s = store.get();
    const show = s.view === '3d' && Boolean(s.selectedResident);
    card.hidden = !show;
    card.innerHTML = show ? `${residentInfo(s.selectedResident)}<button type="button" class="card-close" data-card-close aria-label="닫기">×</button>` : '';
  }
  // 재생하는 동안 카드의 "지금 무엇을 하는 중" 한 줄만 따라 바꾼다(2D 말풍선은 지도가 스스로 바꾼다)
  function refreshResidentState() {
    const s = store.get();
    if (s.view !== '3d' || !s.selectedResident) return;
    const el = $('resident-card').querySelector('.pop-now'), r = district.residentById.get(s.selectedResident);
    if (!el || !r) return;
    const text = stateText(r);
    if (el.textContent !== text) el.textContent = text;
  }
  const onCardClick = e => { if (e.target.closest('[data-card-close]')) store.set({ selectedResident: null }); };
  $('resident-card').addEventListener('click', onCardClick);

  // --- 화면 맞추기 ---------------------------------------------------------------------------------
  // 지도 왼쪽 위의 한 줄: 지금 지도에 놓인 대여소 수
  function renderBanner() {
    const note = $('stage-note'), post = tobe();
    const base = district.stations.length, pins = scenario.pins.length, recs = scenario.ids.length;
    note.dataset.state = post ? 'tobe' : 'asis';
    note.removeAttribute('title');
    const added = post ? pins + recs : 0;
    note.innerHTML = `<span>대여소</span> <b>${added > 0 ? `${fmt(base)} → ${fmt(base + added)}` : fmt(base)}곳</b>`;
  }

  function renderToolbar() {
    const s = store.get();
    $('policy-asis').setAttribute('aria-pressed', String(s.policy !== 'tobe'));
    $('policy-tobe').setAttribute('aria-pressed', String(s.policy === 'tobe'));
  }

  const DATA_REASONS = ['district', 'init', 'k', 'reset', 'recs', 'pins', 'policy'];
  function sync(reasons) {
    // 펼쳐 둔 핀이 사라졌으면 접는다(이 안에서 바꾼 것은 지금 그리는 화면에 바로 반영한다)
    const chosen = store.get().selectedPin;
    if (chosen && !scenario.pins.some(p => p.id === chosen)) {
      depth += 1;
      try { store.set({ selectedPin: null }); } finally { depth -= 1; pending.clear(); }
      reasons = [...new Set([...reasons, 'selectedPin'])];
    }
    const s = store.get(), post = s.policy === 'tobe';
    const touched = keys => reasons.some(r => keys.includes(r));

    if (app.map) {
      // 신규 대여소(켜 둔 추천) · 내 핀: 설치 전에는 하나도 그리지 않는다
      const byId = new Map(scenario.reviews.map(r => [r.id, r]));
      app.map.setNewStations(!post ? [] : scenario.newStations.map(st => {
        if (!st.pin) return st;
        const dm = DECISION_MARK[byId.get(st.id)?.mediator.key];
        return { ...st, badge: dm?.mark ?? '', tone: dm?.tone ?? '', selected: st.id === s.selectedPin };
      }));
      if (touched(DATA_REASONS)) {
        // 대여소가 가까워진 주민의 초록 테두리: 설치 후에만
        const emphasis = new Map();
        if (post) { const res = scenario.result; res.dp.forEach((v, i) => { if (v > 0) emphasis.set(district.residents[i].id, v); }); }
        app.map.setEmphasis(emphasis);
        app.map.setHighlight([]);
      }
      app.map.setCandidatesVisible(s.pinMode);            // 후보지는 핀을 찍는 동안에만 그린다
      app.map.setPinMode(s.pinMode);
    }
    if (touched(DATA_REASONS)) rebuildDays({ asis: scenario.days.asis, tobe: scenario.days.tobe });
    renderBanner();
    renderToolbar();
    app.map?.refreshPopup();
    if (touched([...DATA_REASONS, 'view'])) renderResidentCard();
    app.panels.update(ctx(), reasons);
  }

  // --- 지도 카메라 ----------------------------------------------------------------------------------
  const pointOf = id => { const c = district.candidateById.get(id); return c ? { lon: c.lon, lat: c.lat, label: c.name } : null; };
  /** 자치구 전체 보기로 돌아간다 */
  function home() {
    app.map?.setHighlight([]);
    if (is3d()) { app.host.view('overview'); renderFrame({ force: true }); return; }
    app.map?.fit({ animate: true });
  }
  /** 한 자리로 다가간다. stationId: 3D에서 그 대여소가 서 있으면 그쪽으로 간다 */
  function zoomTo(point, { label = '', stationId = null } = {}) {
    if (!point) return;
    if (is3d()) {
      if (stationId && tobe() && app.host.view('station', stationId)) { renderFrame({ force: true }); return; }
      to2d();
    }
    app.map?.setHighlight(label ? [{ lon: point.lon, lat: point.lat, label }] : []);
    app.map?.flyTo(point);
  }
  function focusPoints(points) {
    const list = points.filter(Boolean);
    if (!list.length) return;
    to2d();
    app.map?.setHighlight(list);
    app.map?.focusPoints(list);
  }
  // 핀을 놓거나 옮긴 뒤의 알림은 한 줄이다(판정은 핀 카드가 보여 준다)
  const pinToast = rv => toast(`${rv.label || `핀 #${rv.order}`} 심사가 완료되었습니다`);

  // --- 동작 ----------------------------------------------------------------------------------------
  const actions = {
    setPolicy(policy) {
      batch(() => store.set(policy === 'tobe' ? { policy: 'tobe' } : { policy: 'asis', pinMode: false }));
    },
    /** 목표 대여소 수. 내 핀 수 ~ 10으로 맞춰진다. @returns 바뀌었으면 true */
    setK(k) {
      let changed = false;
      batch(() => { changed = scenario.setK(k); if (changed) store.set({ policy: 'tobe' }); });
      if (changed) home();
      return changed;
    },
    /** 처음 상태로: 핀 없음, 목표 기본값, 추천 전부 켬, 구 전체 보기 */
    reset() {
      app.map?.closePopup();
      batch(() => { scenario.reset(); store.set({ policy: 'tobe', pinMode: false, selectedPin: null }); });
      home();
    },
    /** 추천 한 곳을 켜고 끈다. 켜면 그 동네로 다가가고, 끄면 구 전체 보기로 돌아간다. */
    toggleRec(id) {
      let out = null;
      batch(() => { out = scenario.toggleRec(id); if (out.ok) store.set({ policy: 'tobe' }); });
      if (!out.ok) return out;
      app.map?.closePopup();
      if (out.on) zoomTo(pointOf(id), { label: scenario.negotiator.labelOf(id), stationId: id }); else home();
      return out;
    },
    /** 추천을 한꺼번에 켜고 끈다(구 전체 보기를 유지한다) */
    setAllRecs(on) {
      app.map?.closePopup();
      batch(() => { scenario.setAllRecs(Boolean(on)); store.set({ policy: 'tobe' }); });
      home();
    },
    /** 핀 찍기: 켜면 지도에서 한 곳을 고를 수 있고, 한 곳을 놓으면 저절로 풀린다 */
    setPinMode(on) {
      if (on && scenario.pins.length >= PIN_MAX) { toast(PIN_FAIL.full, 'warn'); return; }
      batch(() => {
        if (on) { to2d(); store.set({ policy: 'tobe', pinMode: true }); }
        else store.set({ pinMode: false });
      });
    },
    togglePinMode() { actions.setPinMode(!store.get().pinMode); },
    addPin(lon, lat) {
      let out = null;
      batch(() => {
        out = scenario.addPin(lon, lat);
        if (out.ok) store.set({ policy: 'tobe', pinMode: false, selectedPin: out.pin.id });
      });
      if (!out.ok) { toast(PIN_FAIL[out.reason] ?? '이 자리에는 핀을 놓을 수 없습니다.', 'warn'); return out; }
      const rv = scenario.reviews.find(r => r.id === out.pin.id);
      if (rv) pinToast(rv);
      app.panels.select('place');
      place.revealPin($('panel-place'), out.pin.id);
      return out;
    },
    movePin(id, lon, lat, { focus = false } = {}) {
      let out = null;
      batch(() => { out = scenario.movePin(id, lon, lat); });
      if (!out.ok) {
        if (out.reason === 'outside') toast('구 경계 밖으로는 옮길 수 없어 원래 자리로 되돌렸습니다.', 'warn');
        sync(['pins']);                                     // 끌어다 놓은 표식을 원래 자리로 되돌린다
        return out;
      }
      const rv = scenario.reviews.find(r => r.id === id);
      if (rv) pinToast(rv);
      if (focus) zoomTo({ lon, lat });
      return out;
    },
    removePin(id) { app.map?.closePopup(); batch(() => scenario.removePin(id)); },
    clearPins() { app.map?.closePopup(); batch(() => { scenario.clearPins(); store.set({ selectedPin: null }); }); },
    /** 핀 카드를 눌렀을 때: 상세 심사를 펼치며 그 핀으로 다가가고, 다시 누르면 접으며 구 전체 보기로 돌아간다 */
    togglePinReview(id) {
      const pin = scenario.pins.find(p => p.id === id);
      if (!pin) return;
      const open = store.get().selectedPin !== id;
      batch(() => store.set({ policy: 'tobe', selectedPin: open ? id : null }));
      if (open) zoomTo(pin); else home();
    },
    /** 지도 말풍선의 「심사 보기」: 탭 1에서 그 핀의 상세 심사를 펼친다 */
    openPinReview(id) {
      if (!scenario.pins.some(p => p.id === id)) return;
      batch(() => store.set({ policy: 'tobe', selectedPin: id }));
      app.panels.select('place');
      place.revealPin($('panel-place'), id);
    },
    // 탭 2에서 후보지 이름을 눌렀을 때: 지도에서 그 자리를 보여 준다(3D에서는 세워진 대여소로 간다)
    focusSites(ids) {
      if (is3d()) {
        const standing = ids.find(id => scenario.ids.includes(id));
        if (standing && tobe() && app.host.view('station', standing)) { renderFrame({ force: true }); return; }
      }
      focusPoints(ids.map(pointOf));
    },
    focusPoints,
    openInfo: section => openInfo(section),
    openTab: id => app.panels.select(id),
  };

  // --- 지도에서 오는 일 ---------------------------------------------------------------------------
  const mapHandlers = {
    residentInfo, pinInfo, siteInfo,
    onMapClick: (lon, lat) => actions.addPin(lon, lat),
    onCandidateClick: c => { if (store.get().pinMode) actions.addPin(c.lon, c.lat); },
    onPinMove: (id, lon, lat) => actions.movePin(id, lon, lat),
    onPopupAction(action, id) {
      if (action === 'pin-remove') actions.removePin(id);
      else if (action === 'pin-detail') { app.map?.closePopup(); actions.openPinReview(id); }
    },
  };

  // --- 지도 위 단추 --------------------------------------------------------------------------------
  const listeners = [];
  const on = (el, type, fn) => { el.addEventListener(type, fn); listeners.push(() => el.removeEventListener(type, fn)); };
  on($('policy-asis'), 'click', () => actions.setPolicy('asis'));
  on($('policy-tobe'), 'click', () => actions.setPolicy('tobe'));
  listeners.push(() => $('resident-card').removeEventListener('click', onCardClick));

  const place = placePanel({ scenario, store, actions });
  const agents = agentsPanel({ scenario, store, actions });
  app.panels.register(place);
  app.panels.register(carbonPanel({ scenario, store }));
  app.panels.register(agents);

  const unsubscribe = store.subscribe((state, changed) => {
    if (!ready) return;
    for (const key of ['policy', 'pinMode', 'selectedPin', 'basis', 'boundary']) if (changed.includes(key)) request(key);
    if (changed.includes('selectedResident') || changed.includes('view')) renderResidentCard();
  });

  // --- 처음 상태: 주소로 넘겨받은 것이 있으면 그대로(공유 링크) ---------------------------------------
  //   k=목표 수 · pins=lon,lat;lon,lat · recs=on|off(나머지 추천을 켠 채로 둘지) · policy=asis
  if (firstLoad) {
    const points = (query.get('pins') ?? '').split(';').map(t => t.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite)).map(([lon, lat]) => ({ lon, lat }));
    const recs = query.get('recs');
    if (points.length) scenario.setPins(points, { recsOn: recs === 'on' });
    if (recs === 'off' && scenario.ids.length) scenario.setAllRecs(false);
    if (query.get('policy') === 'asis') store.set({ policy: 'asis' });
  }
  ready = true;

  return {
    scenario, actions, mapHandlers,
    onFrame: refreshResidentState,
    sync: reasons => sync([].concat(reasons ?? 'district')),
    refreshPanels: reason => app.panels.update(ctx(), reason),
    dispose() {
      ready = false;
      unsubscribe();
      agents.dispose();
      place.dispose();
      for (const off of listeners) off();
      $('resident-card').hidden = true;
      $('stage-note').innerHTML = '';
      delete app.scenario;
    },
  };
}
