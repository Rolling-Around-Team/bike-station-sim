// 계산(시나리오)과 화면(지도 · 탭 · 안내 띠 · 알림)을 잇는 곳.
// 상태의 흐름은 하나다: 지도 위 [설치 전 | 설치 후]가 유일한 전후 상태이고, 입지안 · 대여소 수(K) · 핀이 바뀌면 sync()가 화면 전체를 한 번에 맞춘다.
import { createScenario, PLAN_INFO, PIN_MAX, K_DEFAULT } from './scenario.js';
import { comparePanel } from './ui/compare-panel.js';
import { agentsPanel } from './ui/agents-panel.js';
import { DECISION_MARK, marksInline, decisionBadge } from './ui/review-cards.js';
import { esc, fmt } from './ui/panels.js';
import { tons } from './ui/shared.js';
import { residentAt, MODE_LABEL } from './world/day-builder.js';
import { TT } from './engine/index.js';

const PIN_FAIL = {
  outside: '구 경계 밖에는 핀을 놓을 수 없습니다.',
  full: `핀은 최대 ${PIN_MAX}곳까지 놓을 수 있습니다.`,
  same: '이미 핀이 있는 자리입니다.',
};
const MOVING_TEXT = { walk: '걸어서 이동 중', private_bicycle: '개인 자전거로 이동 중', shared_bicycle: '따릉이로 이동 중', car: '승용차로 이동 중', public_transport: '대중교통으로 이동 중' };
const PHASE_TEXT = { rent: '대여소에서 따릉이를 빌리는 중', push: '따릉이를 반납하는 중' };
const shortMode = text => String(text ?? '').split(',')[0].trim();

/**
 * @param toast (text, tone) 지도 위 짧은 알림
 * @param openInfo (section) ⓘ 모형·기준 창 열기
 * @param currentDay () → 지금 지도에 그려지는 하루 기록
 */
export async function installFeatures({ app, store, ctx, renderFrame, rebuildDays, currentDay, toast, openInfo, query, firstLoad }) {
  const district = app.district;
  const $ = id => document.getElementById(id);
  const settings = app.config.negotiation ?? {};

  // 시나리오는 만들어지는 동안에도 onChange('init')을 부른다. 그때는 아직 화면이 준비되지 않았으므로 건너뛴다.
  let ready = false;
  const kWanted = firstLoad ? (query.get('k') ?? query.get('n')) : null;
  const scenario = createScenario({
    district, params: app.params, negotiation: settings, review: app.config.review ?? {},
    k: Number(kWanted) || settings.default_n || K_DEFAULT,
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
  /** 주민 아이콘을 눌렀을 때의 작은 말풍선 */
  function residentInfo(id) {
    const d = scenario.residentDetail(id);
    if (!d) return '';
    const r = d.resident, post = tobe();
    const who = [r.age_band, r.sex].filter(Boolean).join(' ');
    const trip = `${esc(r.depart ?? '')} 출발 → ${esc(r.place_name ?? '목적지')}`;
    let prob = '';
    if (!r.model) {
      // 만 13세 미만은 따릉이를 혼자 빌릴 수 없어 계산에서 뺀다(변환 도구가 under_min_age로 표시해 둔다)
      prob = `<p class="pop-note">${r.under_min_age
        ? '만 13세 미만이어서 따릉이를 혼자 빌릴 수 없는 주민입니다. 지도에는 평소 수단으로 움직이는 모습만 보이고, 선택 확률 계산에는 넣지 않습니다.'
        : '수단이 고정된 통행이라 따릉이 선택 확률을 계산하지 않습니다.'}</p>`;
    }
    else {
      const p0 = d.pAsis[TT] * 100, p1 = d.pPost[TT] * 100, up = post && d.dp > 0;
      const near = (a, b) => (post && b < a ? `${fmt(a)} → <b>${fmt(b)} m</b>` : `${fmt(a)} m`);
      prob = `<dl class="pop-kv">
        <dt>따릉이 선택 확률</dt><dd>${up ? `${fmt(p0, 1)}% → <b class="up">${fmt(p1, 1)}%</b>` : `${fmt(p0, 1)}%`}</dd>
        <dt>대여소까지(집 쪽)</dt><dd>${near(d.h0, d.h)}</dd>
        <dt>대여소까지(목적지 쪽)</dt><dd>${near(d.g0, d.g)}</dd>
      </dl>${up ? `<p class="pop-note good">새 대여소 덕분에 따릉이 선택 확률이 ${fmt(d.dp * 100, 1)}%p 오릅니다.</p>` : ''}`;
    }
    return `<div class="pop pop-res">
      <p class="pop-title">주민 ${esc(r.id)}${who ? ` <small>${esc(who)}</small>` : ''}</p>
      <p class="pop-sub">평소 ${esc(shortMode(r.baseline_mode) || '이동')} · ${trip}</p>
      <p class="pop-now">${esc(stateText(r))}</p>
      ${prob}
    </div>`;
  }
  /** 내 핀을 눌렀을 때 */
  function pinInfo(id) {
    const rv = scenario.reviews.find(r => r.id === id);
    if (!rv) return '';
    const s = rv.solo;
    return `<div class="pop pop-pin">
      <p class="pop-title">핀 #${rv.order} <small>${esc(rv.label)}</small></p>
      <p class="pop-marks">${marksInline(rv.marks)}${decisionBadge(rv.mediator)}</p>
      <p class="pop-sub">이 자리 한 곳만 놓으면 추가 이용 연 ${fmt(s.trips)}건, 전 과정 순감축 ${tons(s.lca_t)}</p>
      <p class="pop-actions"><button type="button" data-pop="pin-detail" data-id="${esc(id)}">심사 보기</button><button type="button" class="ghost" data-pop="pin-remove" data-id="${esc(id)}">삭제</button></p>
    </div>`;
  }
  /** AI 입지안의 신규 대여소를 눌렀을 때 */
  function siteInfo(id) {
    const c = district.candidateById.get(id);
    if (!c) return '';
    const res = scenario.result, order = res.ids.indexOf(id) + 1;
    let users = 0, car = 0;
    for (let i = 0; i < res.dp.length; i++) {
      if (!(res.dp[i] > 0) || (res.dist.hi[i] !== c.index && res.dist.gi[i] !== c.index)) continue;
      users++; if (district.residents[i].direct_car) car++;
    }
    const where = [c.category, !c.admin_dong || c.admin_dong === '해당없음' ? '' : c.admin_dong].filter(Boolean).join(' · ');
    return `<div class="pop pop-site">
      <p class="pop-title">신규 대여소 ${order || ''} <small>${esc(scenario.planInfo.short)}</small></p>
      <p class="pop-name">${esc(c.name)}</p>
      <p class="pop-sub">${esc(where)}${Number.isFinite(c.nearest_existing_m) ? `${where ? ' · ' : ''}기존 대여소와 ${fmt(c.nearest_existing_m)}m` : ''}</p>
      <p class="pop-sub">이 대여소가 가장 가까워지는 표본 주민 ${users}명${car ? `(승용차 이용 ${car}명)` : ''}</p>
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
  function renderBanner() {
    const s = store.get(), note = $('stage-note');
    const n = scenario.count, pins = scenario.pins.length, improved = scenario.days.improvedCount, riders = scenario.days.riders.length;
    // main: 넓은 화면의 글, brief: 좁은 화면(휴대폰)에서 한 줄에 들어가게 줄인 글
    let main, brief = '', hint = '', tip = '';
    if (s.policy !== 'tobe') {
      main = `현재 운영 기준 · 기존 대여소 ${fmt(district.stations.length)}곳`;
    } else if (scenario.plan === 'pins') {
      main = pins ? `내 배치안 · 핀 ${pins}곳 · 대여소가 가까워진 주민 ${improved}명` : '내 배치안 · 아직 핀이 없습니다';
      if (pins) brief = `내 배치안 · 핀 ${pins}곳 · 가까워진 주민 ${improved}명`;
    } else {
      main = `${scenario.planInfo.label} · 신규 ${n}곳 · 대여소가 가까워진 주민 ${improved}명`;
      brief = `${scenario.planInfo.short} · 신규 ${n}곳 · 가까워진 주민 ${improved}명`;
    }
    if (s.pinMode) hint = `핀 찍기 모드 · 지도를 누르면 핀이 놓입니다 (${pins}/${PIN_MAX})`;
    else if (s.policy === 'tobe' && n && riders) {
      hint = `재생하면 따릉이 확률이 오른 주민 ${riders}명이 초록 자전거로 움직입니다`;
      tip = `재생에서는 따릉이 선택 확률이 뚜렷이 오른 주민 ${riders}명을 따릉이로 이동시켜 보여 줍니다. 모형이 계산한 기대 전환은 표본 ${district.residents.length}명 가운데 하루 ${fmt(scenario.days.expectedSwitchersPerDay, 2)}명입니다.`;
    }
    note.dataset.state = s.policy !== 'tobe' ? 'asis' : s.pinMode ? 'pinning' : scenario.plan === 'pins' ? 'pins' : 'plan';
    note.title = tip;
    note.innerHTML = `<b>${brief ? `<span class="w-wide">${esc(main)}</span><span class="w-narrow">${esc(brief)}</span>` : esc(main)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}${s.pinMode ? '<button type="button" id="pin-done">완료</button>' : ''}`;
  }

  function renderToolbar() {
    const s = store.get();
    $('policy-asis').setAttribute('aria-pressed', String(s.policy !== 'tobe'));
    $('policy-tobe').setAttribute('aria-pressed', String(s.policy === 'tobe'));
    $('pin-mode').setAttribute('aria-pressed', String(s.pinMode));
    $('candidates-toggle').setAttribute('aria-pressed', String(s.showCandidates || s.pinMode));
    $('candidates-toggle').disabled = s.pinMode;          // 핀 찍기 모드에서는 후보 거점이 언제나 보인다
  }

  const DATA_REASONS = ['district', 'init', 'plan', 'k', 'pins', 'policy'];
  function sync(reasons) {
    // 고른 핀이 사라졌으면 마지막 핀으로 옮긴다(이 안에서 바꾼 것은 지금 그리는 화면에 바로 반영한다)
    const pins = scenario.pins, chosen = store.get().selectedPin;
    if (chosen && !pins.some(p => p.id === chosen)) {
      depth += 1;
      try { store.set({ selectedPin: pins[pins.length - 1]?.id ?? null }); } finally { depth -= 1; pending.clear(); }
      reasons = [...new Set([...reasons, 'selectedPin'])];
    }
    const s = store.get(), post = s.policy === 'tobe';
    const touched = keys => reasons.some(r => keys.includes(r));

    if (app.map) {
      // 신규 대여소 · 내 핀: 설치 전에는 하나도 그리지 않는다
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
      app.map.setCandidatesVisible(s.showCandidates || s.pinMode);
      app.map.setPinMode(s.pinMode);
    }
    if (touched(DATA_REASONS)) rebuildDays({ asis: scenario.days.asis, tobe: scenario.days.tobe });
    renderBanner();
    renderToolbar();
    app.map?.refreshPopup();
    if (touched([...DATA_REASONS, 'view'])) renderResidentCard();
    app.panels.update(ctx(), reasons);
  }

  // --- 동작 ----------------------------------------------------------------------------------------
  const pointOf = id => { const c = district.candidateById.get(id); return c ? { lon: c.lon, lat: c.lat, label: c.name } : null; };
  function focusPoints(points) {
    const list = points.filter(Boolean);
    if (!list.length) return;
    to2d();
    app.map?.setHighlight(list);
    app.map?.focusPoints(list);
  }

  const actions = {
    setPolicy(policy) {
      batch(() => store.set(policy === 'tobe' ? { policy: 'tobe' } : { policy: 'asis', pinMode: false }));
    },
    setPlan(key) {
      if (!PLAN_INFO[key]) return;
      batch(() => {
        scenario.setPlan(key);
        // 핀이 하나도 없는데 '내 배치안'을 고르면 바로 핀 찍기 모드로 들어간다
        const pinMode = key === 'pins' ? (scenario.pins.length ? store.get().pinMode : true) : false;
        if (pinMode) to2d();
        store.set({ policy: 'tobe', pinMode });
      });
    },
    setK(k) {
      batch(() => { scenario.setK(k); if (scenario.plan !== 'pins') store.set({ policy: 'tobe' }); });
    },
    setPinMode(on) {
      batch(() => {
        if (on) {
          to2d();
          scenario.setPlan('pins');
          store.set({ policy: 'tobe', pinMode: true });
          app.panels.select('compare');
        } else store.set({ pinMode: false });
      });
    },
    togglePinMode() { actions.setPinMode(!store.get().pinMode); },
    addPin(lon, lat) {
      let out = null;
      batch(() => {
        out = scenario.addPin(lon, lat);
        if (out.ok) store.set({ policy: 'tobe', selectedPin: out.pin.id });
      });
      if (!out.ok) { toast(PIN_FAIL[out.reason] ?? '이 자리에는 핀을 놓을 수 없습니다.', 'warn'); return out; }
      const rv = scenario.reviews.find(r => r.id === out.pin.id);
      if (rv) toast(`핀 #${rv.order} · 탄소 ${rv.marks.carbon} · 복지 ${rv.marks.welfare} · 예산 ${rv.marks.budget} → ${rv.mediator.label}`, DECISION_MARK[rv.mediator.key]?.tone ?? '');
      app.panels.select('compare');
      compare.revealReview($('panel-compare'));
      return out;
    },
    movePin(id, lon, lat, { focus = false } = {}) {
      let out = null;
      batch(() => { out = scenario.movePin(id, lon, lat); if (out.ok) store.set({ selectedPin: id }); });
      if (!out.ok) {
        if (out.reason === 'outside') toast('구 경계 밖으로는 옮길 수 없어 원래 자리로 되돌렸습니다.', 'warn');
        sync(['pins']);                                     // 끌어다 놓은 표식을 원래 자리로 되돌린다
        return out;
      }
      const rv = scenario.reviews.find(r => r.id === id);
      if (rv) toast(`핀 #${rv.order} 이동 · 탄소 ${rv.marks.carbon} · 복지 ${rv.marks.welfare} · 예산 ${rv.marks.budget} → ${rv.mediator.label}`, DECISION_MARK[rv.mediator.key]?.tone ?? '');
      if (focus) { to2d(); app.map?.focusPoints([{ lon, lat }]); }
      return out;
    },
    removePin(id) { app.map?.closePopup(); batch(() => scenario.removePin(id)); },
    clearPins() { app.map?.closePopup(); batch(() => { scenario.clearPins(); store.set({ selectedPin: null }); }); },
    selectPin(id, { focus = false } = {}) {
      const pin = scenario.pins.find(p => p.id === id);
      if (!pin) return;
      batch(() => {
        if (scenario.plan !== 'pins') scenario.setPlan('pins');
        store.set({ policy: 'tobe', selectedPin: id });
      });
      if (focus) { to2d(); app.map?.focusPoints([pin]); }
    },
    // 탭에서 후보지 이름을 눌렀을 때: 지도에서 그 자리를 보여 준다(3D에서는 세워진 대여소로 간다)
    focusSites(ids) {
      if (is3d()) {
        const standing = ids.find(id => scenario.ids.includes(id));
        if (standing && tobe()) { app.host.view('station', standing); return; }
      }
      focusPoints(ids.map(pointOf));
    },
    focusPoints,
    showAiTop() {
      const top = scenario.aiTop(Math.max(1, scenario.pins.length));
      focusPoints(top.ids.map((id, k) => { const p = pointOf(id); return p ? { ...p, label: `AI ${k + 1} · ${p.label}` } : null; }));
    },
    openInfo: section => openInfo(section),
    openTab: id => app.panels.select(id),
  };

  // --- 지도에서 오는 일 ---------------------------------------------------------------------------
  const mapHandlers = {
    residentInfo, pinInfo, siteInfo,
    onMapClick: (lon, lat) => actions.addPin(lon, lat),
    onCandidateClick: c => { if (store.get().pinMode) actions.addPin(c.lon, c.lat); },
    onPinSelect: id => { if (store.get().selectedPin !== id) store.set({ selectedPin: id }); },
    onPinMove: (id, lon, lat) => actions.movePin(id, lon, lat),
    onPopupAction(action, id) {
      if (action === 'pin-remove') actions.removePin(id);
      else if (action === 'pin-detail') { app.map?.closePopup(); actions.selectPin(id); app.panels.select('compare'); compare.revealReview($('panel-compare')); }
    },
  };

  // --- 지도 위 단추 --------------------------------------------------------------------------------
  const listeners = [];
  const on = (el, type, fn) => { el.addEventListener(type, fn); listeners.push(() => el.removeEventListener(type, fn)); };
  on($('policy-asis'), 'click', () => actions.setPolicy('asis'));
  on($('policy-tobe'), 'click', () => actions.setPolicy('tobe'));
  on($('pin-mode'), 'click', () => actions.togglePinMode());
  on($('candidates-toggle'), 'click', () => store.set({ showCandidates: !store.get().showCandidates }));
  on($('stage-note'), 'click', e => { if (e.target.closest('#pin-done')) actions.setPinMode(false); });
  listeners.push(() => $('resident-card').removeEventListener('click', onCardClick));

  const compare = comparePanel({ scenario, store, actions });
  const agents = agentsPanel({ scenario, store, actions });
  app.panels.register(compare);
  app.panels.register(agents);

  const unsubscribe = store.subscribe((state, changed) => {
    if (!ready) return;
    for (const key of ['policy', 'pinMode', 'showCandidates', 'selectedPin', 'basis', 'boundary']) if (changed.includes(key)) request(key);
    if (changed.includes('selectedResident') || changed.includes('view')) renderResidentCard();
  });

  // --- 처음 상태: 주소로 넘겨받은 것이 있으면 그대로(공유 링크) ---------------------------------------
  if (firstLoad) {
    const wanted = query.get('plan') ?? query.get('strategy');
    const points = (query.get('pins') ?? '').split(';').map(t => t.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite)).map(([lon, lat]) => ({ lon, lat }));
    if (points.length) scenario.setPins(points);
    if (wanted && PLAN_INFO[wanted] && !(wanted === 'pins' && !scenario.pins.length)) scenario.setPlan(wanted);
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
      for (const off of listeners) off();
      $('resident-card').hidden = true;
      $('stage-note').innerHTML = '';
      delete app.scenario;
    },
  };
}
