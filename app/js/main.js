// 부팅과 화면 연결. 데스크톱(WebGL2 지원)에서는 3D 생활세계를 뒤에서 불러와 전환해 주고,
// 폭 768px 이하이거나 WebGL2가 없으면 2D 지도와 지표만으로 동작한다(3D 모듈·자료를 요청하지 않는다).
import { createStore } from './store.js';
import { loadConfig, loadDistrict } from './data.js';
import { buildDay, movingCount, formatClock, toMinutes, dayRange, MODE_LABEL } from './world/day-builder.js';
import { createMap2D, MODE_COLOR, residentBadge } from './ui/map2d.js';
import { createPlayback, SPEEDS, DEFAULT_SPEED } from './ui/playback.js';
import { createPanels, overviewPanel, sourcesPanel, esc } from './ui/panels.js';
import { webgl2Available } from './world/world-host.js';
import { installFeatures } from './features.js';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const MOBILE = matchMedia('(max-width: 768px)');

const store = createStore({ view: '2d', policy: 'asis', selectedResident: null });
const app = {
  config: null, params: null, district: null,
  days: { asis: null, tobe: null },      // 하루 기록(설치 전·후)
  map: null, host: null, hostPromise: null, playback: null, panels: null,
  can3d: false, autoSwitch3d: false, features: null,
};

function fatal(error) {
  console.error(error);
  const box = $('fatal');
  box.hidden = false;
  box.textContent = `화면을 준비하지 못했습니다: ${error?.message ?? error}`;
}

const currentDay = () => (store.get().policy === 'tobe' && app.days.tobe) ? app.days.tobe : app.days.asis;
const ctx = () => ({ ...store.get(), district: app.district, params: app.params, config: app.config, days: app.days, app });

// --- 한 프레임 그리기 ---------------------------------------------------------
let lastMapDraw = 0;
function renderFrame({ force = false } = {}) {
  const day = currentDay();
  if (!day) return;
  const time = app.playback.time;
  $('clock').value = formatClock(time);
  if (document.activeElement !== $('time')) $('time').value = String(time);
  $('moving-count').textContent = `이동 중 ${movingCount(day, app.district.residents, time)}명`;
  $('play').textContent = app.playback.playing ? '정지' : '재생';
  const { view, selectedResident } = store.get();
  if (view === '3d' && app.host) {
    try {
      app.host.setFrame({ days: app.days, policy: store.get().policy, time, selected: selectedResident, playing: app.playback.playing });
    } catch (error) {
      console.error(error);
      leave3d(`3D 화면을 그리다 문제가 생겨 2D 지도로 바꿨습니다(${error.message}).`);
    }
  } else if (app.map) {
    const now = performance.now();
    if (force || !app.playback.playing || now - lastMapDraw > 50) { app.map.setTime(time); lastMapDraw = now; }
  }
}

// --- 2D / 3D 전환 -------------------------------------------------------------
function showStatus(html) {
  const box = $('world-status');
  box.hidden = !html;
  box.innerHTML = html ?? '';
}

function applyView() {
  const { view } = store.get();
  const is3d = view === '3d' && Boolean(app.host);
  $('world-canvas').hidden = !is3d;
  $('map2d').style.visibility = is3d ? 'hidden' : 'visible';
  $('world-hud').hidden = !is3d;
  $('world-tools').hidden = !is3d;
  $('map-legend').hidden = is3d || !app.district?.ready;
  $('tiles-toggle').hidden = is3d;
  $('view-3d').setAttribute('aria-pressed', String(view === '3d'));
  $('view-2d').setAttribute('aria-pressed', String(view !== '3d'));
  if (is3d) { app.host.resize(); } else { app.map?.invalidate(); }
  renderFrame({ force: true });
}

function leave3d(message) {
  store.set({ view: '2d' });
  if (message) $('stage-note').textContent = message;
}

async function ensureHost() {
  if (app.host) return app.host;
  if (!app.hostPromise) {
    const { createWorldHost } = await import('./world/world-host.js');
    showStatus('<p>3D 생활세계를 준비하는 중</p><progress max="1" value="0"></progress>');
    app.hostPromise = createWorldHost({
      canvas: $('world-canvas'), district: app.district,
      onStatus(text, fraction) { showStatus(`<p>${esc(text)}</p><progress max="1" value="${fraction ?? 0}"></progress>`); },
      onSelect: id => store.set({ selectedResident: id }),
      // 실내 장면(방 안의 주민)은 3D가 뜬 뒤에 따로 받아 붙인다
      onIndoor(state, detail) {
        const hint = $('world-building-status');
        if (state === 'loading') hint.textContent = '방 안 장면을 준비하는 중';
        else if (state === 'ready') {
          hint.textContent = '';
          renderFrame({ force: true });
          if (app.host?.cameraMode === 'follow') { app.host.view('follow', store.get().selectedResident); renderFrame({ force: true }); }   // 따라가는 중이면 방 안이 보이는 시점으로 다시 잡는다
        } else if (state === 'skipped') { hint.textContent = ''; if (detail) console.info('[3D]', detail); }
      },
    }).then(host => { app.host = host; showStatus(null); return host; })
      .catch(error => { app.hostPromise = null; showStatus(null); throw error; });
  }
  return app.hostPromise;
}

async function open3d({ auto = false } = {}) {
  if (!app.can3d) return;
  if (!auto) app.autoSwitch3d = false;
  try {
    $('world-canvas').hidden = false;                 // 3D 모듈이 캔버스 크기를 잴 수 있게 먼저 드러낸다(지도 아래에 있다)
    await ensureHost();
    if (auto && !app.autoSwitch3d) { applyView(); return; }   // 준비되는 동안 사용자가 2D를 골랐다
    store.set({ view: '3d' });
    applyView();
    // 처음에는 고른 주민을 가까이서 따라간다(사람 모습이 바로 보인다). 주민이 없으면 구 전체를 보여 준다.
    if (!(store.get().selectedResident && app.host.view('follow', store.get().selectedResident))) app.host.view('overview');
    renderFrame({ force: true });
  } catch (error) {
    console.error(error);
    $('world-canvas').hidden = true;
    $('stage-note').textContent = `3D 생활세계를 열지 못해 2D 지도로 보여 줍니다(${error.message}).`;
    app.can3d = false;
    $('view-3d').disabled = true;
    store.set({ view: '2d' });
    applyView();
  }
}

// --- 자치구 불러오기 -----------------------------------------------------------
function renderDistrictTabs() {
  const nav = $('district-tabs');
  nav.replaceChildren(...app.config.districts.map(entry => {
    const b = document.createElement('button');
    b.type = 'button'; b.role = 'tab';
    b.dataset.district = entry.id;
    b.innerHTML = `${esc(entry.name)}${entry.status === 'ready' ? '' : `<small>${entry.status === 'sample' ? '샘플' : '준비 중'}</small>`}`;
    b.setAttribute('aria-selected', String(entry.id === app.district?.id));
    b.addEventListener('click', () => { if (entry.id !== app.district?.id) switchDistrict(entry.id).catch(fatal); });
    return b;
  }));
}

function renderLegend() {
  const dots = [['#5d6b66', '기존 대여소', '#ffffff'], ['#ffffff', '신규 후보지', '#3d6f8f'], ['#b0126f', '선택한 신규 대여소', '#ffffff']];
  const people = [
    ...['car', 'public_transport', 'walk', 'private_bicycle', 'shared_bicycle'].map(m => [residentBadge(m, { cls: 'is-moving' }), `${MODE_LABEL[m]}로 이동 중`]),
    [residentBadge('stationary', { cls: 'is-staying' }), '집·목적지에 머무는 주민'],
    [residentBadge('stationary', { cls: 'is-staying is-boost' }), '대여소가 가까워진 주민(초록 테두리)'],
  ];
  $('map-legend').open = !MOBILE.matches;
  $('map-legend-rows').innerHTML = dots.map(([fill, label, stroke]) => `<div class="row"><i style="background:${fill};border-color:${stroke === '#ffffff' ? 'rgba(0,0,0,.25)' : stroke}"></i>${esc(label)}</div>`).join('')
    + people.map(([badge, label]) => `<div class="row"><b class="legend-res">${badge}</b>${esc(label)}</div>`).join('');
}

async function switchDistrict(id) {
  const entry = app.config.districts.find(d => d.id === id) ?? app.config.districts[0];
  const firstLoad = !app.district, previousTab = app.panels.active;
  app.playback?.pause();
  app.features?.dispose?.();
  app.features = null;
  app.panels.clear();                 // 이전 자치구의 패널이 새 자치구 자료로 그려지지 않게 먼저 비운다
  if (app.host) { try { app.host.dispose(); } catch (error) { console.warn(error); } }
  app.host = null; app.hostPromise = null;
  app.map?.destroy(); app.map = null;
  $('stage-note').textContent = '';
  const district = await loadDistrict(entry);
  app.district = district;
  // 주소에 자치구를 남겨 그대로 공유할 수 있게 한다(처음 열 때는 건드리지 않는다)
  if (!firstLoad) { const url = new URL(location.href); url.searchParams.set('district', district.id); history.replaceState(null, '', url); }
  // 자치구 상태 안내: 견본 자료(샘플 미리보기)이거나 경계만 있을 때(데이터 연동 준비 중)
  document.documentElement.dataset.sample = String(Boolean(district.sample));      // 견본 자료일 때 수치 카드에 '샘플' 표시를 단다
  const banner = $('district-banner');
  const borrowed = entry.boundary_of && entry.boundary_of !== entry.name ? ` 경계는 임시로 ${entry.boundary_of} 것을 넣어 두었습니다.` : '';
  banner.hidden = district.ready && !district.sample;
  banner.innerHTML = !district.ready
    ? `<b>${esc(district.name)} · 데이터 연동 준비 중.</b> 지금은 경계 지도만 보여 줍니다. 표준 자료 파일을 넣으면 강서구와 같은 화면이 그대로 동작합니다.${esc(borrowed)}`
    : district.sample ? `<b>${esc(district.name)} · 샘플 미리보기.</b> 임의로 만든 견본 자료로 화면만 미리 보여 줍니다. 수치는 실제와 무관합니다.${esc(borrowed)}` : '';
  app.days = { asis: district.residents.length ? buildDay(district, { label: 'asis' }) : null, tobe: null };
  renderDistrictTabs();

  // 주민 선택 목록
  const select = $('resident-select');
  select.replaceChildren(...district.residents.map(r => {
    const o = document.createElement('option');
    o.value = r.id; o.textContent = `${r.id} · ${r.age_band} ${r.sex} · ${r.baseline_mode.split(',')[0]}`;
    return o;
  }));
  select.disabled = !district.residents.length;
  // 처음 보여 줄 주민: 시작 시각 무렵에 집을 나서는 승용차 이용 주민(재생하면 곧 움직인다)
  const startAt = query.get('t') ? toMinutes(query.get('t')) : 490;
  const first = query.get('resident') && district.residentById.get(query.get('resident'))
    || [...district.residents].filter(r => r.direct_car && toMinutes(r.depart) >= startAt - 5).sort((a, b) => toMinutes(a.depart) - toMinutes(b.depart))[0]
    || district.residents[0];
  store.set({ view: '2d', policy: 'asis', selectedResident: first?.id ?? null });

  // 2D 지도
  app.map = createMap2D($('map2d'), district, {
    onSelectResident: rid => store.set({ selectedResident: rid }),
    onToggleCandidate: cid => app.features?.toggleCandidate?.(cid),
  });
  app.map.setTiles($('tiles-toggle').getAttribute('aria-pressed') === 'true');
  if (app.days.asis) { app.map.setDay(app.days.asis); app.map.setSelectedResident(store.get().selectedResident); }

  // 재생 범위
  const range = app.days.asis ? dayRange(app.days.asis) : { first: 360, last: 1320 };
  $('time').min = String(Math.max(0, Math.floor(range.first / 30) * 30 - 30));
  $('time').max = String(Math.min(1439, Math.ceil(range.last / 30) * 30 + 30));
  app.playback.setTime(startAt);
  for (const el of [$('play'), $('time'), $('play-speed')]) el.disabled = !app.days.asis;

  // 패널
  app.panels.register(overviewPanel());
  app.panels.register(sourcesPanel());
  app.features = district.ready ? await installFeatures({ app, store, ctx, renderFrame, rebuildDays }) : null;
  if (!app.features) $('policy-tobe').disabled = true;
  $('policy-asis').disabled = !district.ready;
  app.panels.update(ctx(), 'district');
  app.panels.select([firstLoad ? query.get('tab') : previousTab, app.features ? 'compare' : 'overview', 'overview'].find(tab => tab && app.panels.has(tab)));

  // 3D 가능 여부: 이 자치구에 3D 장면이 있고, 화면이 넓고, WebGL2가 될 때만
  const forced = query.get('view');
  app.can3d = Boolean(entry.world3d) && district.ready && (forced === '3d' || !MOBILE.matches) && webgl2Available();
  $('view-3d').disabled = !app.can3d;
  $('view-3d').title = app.can3d ? '' : (entry.world3d ? '이 기기에서는 2D 지도로 보여 줍니다(작은 화면이거나 WebGL2 미지원)' : '이 자치구는 3D 장면 자료가 없습니다');
  if (!app.can3d && district.ready && !MOBILE.matches && entry.world3d) $('stage-note').textContent = '이 브라우저에서는 WebGL2를 쓸 수 없어 2D 지도로 보여 줍니다.';
  applyView();
  app.autoSwitch3d = app.can3d && forced !== '2d';
  if (app.autoSwitch3d) open3d({ auto: true });
}

// 선택 집합이 바뀌면 설치 후 하루 기록을 다시 만든다(기능 모듈이 부른다)
function rebuildDays({ asis, tobe }) {
  if (asis) app.days.asis = asis;
  app.days.tobe = tobe ?? null;
  app.map?.setDay(currentDay());
  renderFrame({ force: true });
}

// --- 시작 ----------------------------------------------------------------------
async function boot() {
  const { config, params } = await loadConfig();
  app.config = config; app.params = params;
  $('app-title').textContent = config.title ?? $('app-title').textContent;
  $('app-subtitle').textContent = config.subtitle ?? $('app-subtitle').textContent;
  document.title = `${config.title ?? '따릉이 입지 시뮬레이터'} · ${config.subtitle ?? ''}`.trim();
  app.panels = createPanels(document.querySelector('.panel-tabs'), $('panel-body'));
  app.playback = createPlayback({
    start: 490, speed: DEFAULT_SPEED,
    range: () => (currentDay() ? dayRange(currentDay()) : { first: 360, last: 1320 }),
    onTick: () => renderFrame(),
  });
  $('play-speed').replaceChildren(...SPEEDS.map(s => { const o = document.createElement('option'); o.value = s.value; o.textContent = s.label; return o; }));
  $('play-speed').value = String(DEFAULT_SPEED);
  renderLegend();

  // 조작 연결
  $('play').addEventListener('click', () => app.playback.toggle());
  $('play-speed').addEventListener('change', e => app.playback.setSpeed(e.target.value));
  $('time').addEventListener('input', e => app.playback.setTime(e.target.value));
  $('view-2d').addEventListener('click', () => { app.autoSwitch3d = false; store.set({ view: '2d' }); });
  $('view-3d').addEventListener('click', () => open3d());
  $('policy-asis').addEventListener('click', () => store.set({ policy: 'asis' }));
  $('policy-tobe').addEventListener('click', () => store.set({ policy: 'tobe' }));
  $('resident-select').addEventListener('change', e => store.set({ selectedResident: e.target.value }));
  $('tiles-toggle').addEventListener('click', e => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    e.currentTarget.setAttribute('aria-pressed', String(on));
    app.map?.setTiles(on);
  });
  for (const b of document.querySelectorAll('[data-world-view]')) {
    b.addEventListener('click', () => { app.host?.view(b.dataset.worldView, b.dataset.worldView === 'follow' ? store.get().selectedResident : undefined); renderFrame({ force: true }); });
  }
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement?.tagName)) { e.preventDefault(); app.playback.toggle(); }
  });
  MOBILE.addEventListener('change', () => { if (MOBILE.matches && store.get().view === '3d') leave3d('화면이 좁아져 2D 지도로 바꿨습니다.'); app.map?.invalidate(); });
  window.addEventListener('resize', () => { if (store.get().view === '3d') app.host?.resize(); else app.map?.invalidate(); });

  store.subscribe((state, changed) => {
    if (changed.includes('view')) applyView();
    if (changed.includes('policy')) {
      $('policy-asis').setAttribute('aria-pressed', String(state.policy === 'asis'));
      $('policy-tobe').setAttribute('aria-pressed', String(state.policy === 'tobe'));
      app.map?.setDay(currentDay());
      app.panels.update(ctx(), 'policy');
      renderFrame({ force: true });
    }
    if (changed.includes('selectedResident')) {
      $('resident-select').value = state.selectedResident ?? '';
      app.map?.setSelectedResident(state.selectedResident);
      app.panels.update(ctx(), 'resident');
      renderFrame({ force: true });
    }
  });

  await switchDistrict(query.get('district') ?? config.default_district ?? config.districts[0].id);
  window.__app = app;          // 검증 스크립트가 상태를 읽는 창구
  document.documentElement.dataset.ready = 'true';
}

boot().catch(fatal);
