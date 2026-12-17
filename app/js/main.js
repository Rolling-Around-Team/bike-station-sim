// 부팅과 화면 연결.
// 첫 화면은 언제나 2D 지도(구 전체, 08:00)다. 3D 생활세계는 3D 장면 자료가 있는 자치구의 넓은 화면에서만
// 지도 위 오른쪽의 보조 전환 단추로 연다(그 전에는 3D 모듈·자료를 요청하지 않는다).
import { createStore } from './store.js';
import { loadConfig, loadDistrict } from './data.js';
import { buildDay, movingCount, formatClock, toMinutes, dayRange } from './world/day-builder.js';
import { createMap2D, MODE_COLOR } from './ui/map2d.js';
import { createPlayback, SPEEDS, DEFAULT_SPEED } from './ui/playback.js';
import { createPanels, esc, fmt } from './ui/panels.js';
import { overviewPanel } from './ui/overview-panel.js';
import { createInfoModal } from './ui/info-modal.js';
import { webgl2Available } from './world/world-host.js';
import { installFeatures } from './features.js';

const $ = id => document.getElementById(id);
// 끼워 넣는 쪽에서 주는 설정. 바깥 주소로 나갈 수 없는 곳에서 쓴다.
//   tiles: false  온라인 배경지도를 쓰지 않는다 · llm: false  LLM 연결 탭을 두지 않는다
//   address: false  주소(?district= 같은 인자)를 읽지도 고치지도 않는다
const OPTIONS = globalThis.__APP_OPTIONS ?? {};
const USE_ADDRESS = OPTIONS.address !== false;
const query = new URLSearchParams(USE_ADDRESS ? location.search : '');
const MOBILE = matchMedia('(max-width: 768px)');
const START_TIME = 480;                                     // 08:00 · 아침 출근 시간대
const TABS = ['place', 'carbon', 'agents', 'overview'];
const TAB_ALIAS = { compare: 'place' };                     // 예전 공유 링크(tab=compare)도 열리게 한다

const store = createStore({
  view: '2d', policy: 'asis', selectedResident: null,
  basis: query.get('basis') === 'survey' ? 'survey' : 'direct',
  boundary: query.get('boundary') === 'lca' ? 'lca' : 'official',
  pinMode: false, selectedPin: null,
  following: null,                        // 구 현황의 주민 목록에서 「따라가기」를 누른 주민
});
const app = {
  config: null, params: null, district: null,
  days: { asis: null, tobe: null },      // 하루 기록(설치 전 · 후)
  map: null, host: null, hostPromise: null, playback: null, panels: null,
  can3d: false, features: null, tiles: OPTIONS.tiles !== false && query.get('tiles') !== '0',
};

function fatal(error) {
  console.error(error);
  const box = $('fatal');
  box.hidden = false;
  box.textContent = `화면을 준비하지 못했습니다: ${error?.message ?? error}`;
}

const currentDay = () => (store.get().policy === 'tobe' && app.days.tobe) ? app.days.tobe : app.days.asis;
const ctx = () => ({ ...store.get(), district: app.district, params: app.params, config: app.config, days: app.days, app });

// --- 지도 위 짧은 알림 ----------------------------------------------------------
let toastTimer = 0;
function toast(text, tone = '') {
  const box = $('toast');
  box.textContent = text;
  box.dataset.tone = tone;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4200);
}

// --- 한 프레임 그리기 ---------------------------------------------------------
let lastMapDraw = 0, wasPlaying = null;
function renderFrame({ force = false } = {}) {
  const day = currentDay();
  if (!day) return;
  const time = app.playback.time, playing = app.playback.playing;
  $('clock').value = formatClock(time);
  const slider = $('time');
  if (document.activeElement !== slider) slider.value = String(time);
  slider.style.setProperty('--at', `${100 * (slider.value - slider.min) / (slider.max - slider.min || 1)}%`);      // 지난 시간만큼 막대를 채운다
  $('moving-count').textContent = `이동 중 ${movingCount(day, app.district.residents, time)}명`;
  if (playing !== wasPlaying) {
    wasPlaying = playing;
    $('play').dataset.playing = String(playing);
    $('play-label').textContent = playing ? '정지' : '재생';
    app.map?.setPlaying(playing);
  }
  const { view, selectedResident, policy } = store.get();
  if (view === '3d' && app.host) {
    try {
      app.host.setFrame({ days: app.days, policy, time, selected: selectedResident, playing });
      app.features?.onFrame?.();
    } catch (error) {
      console.error(error);
      leave3d(`3D 화면을 그리다 문제가 생겨 2D 지도로 바꿨습니다(${error.message}).`);
    }
  } else if (app.map) {
    const now = performance.now();
    if (force || !playing || now - lastMapDraw > 50) { app.map.setTime(time); lastMapDraw = now; coverLegend(false); }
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
  $('stage').dataset.view = is3d ? '3d' : '2d';
  $('view-3d').setAttribute('aria-pressed', String(view === '3d'));
  $('view-2d').setAttribute('aria-pressed', String(view !== '3d'));
  if (is3d) app.host.resize(); else app.map?.invalidate();
  renderFrame({ force: true });
}

function leave3d(message) {
  store.set({ view: '2d' });
  if (message) toast(message, 'warn');
}

async function ensureHost() {
  if (app.host) return app.host;
  if (!app.hostPromise) {
    const { createWorldHost } = await import('./world/world-host.js');
    const district = app.district;
    showStatus('<p>3D 생활세계를 준비하는 중</p><progress max="1" value="0"></progress>');
    app.hostPromise = createWorldHost({
      canvas: $('world-canvas'), district,
      onStatus(text, fraction) { showStatus(`<p>${esc(text)}</p><progress max="1" value="${fraction ?? 0}"></progress>`); },
      onSelect: id => store.set({ selectedResident: id }),
      // 실내 장면(방 안의 주민)은 3D가 뜬 뒤에 따로 받아 붙인다
      onIndoor(state, detail) {
        const hint = $('world-building-status');
        if (state === 'loading') hint.textContent = '방 안 장면을 준비하는 중';
        else if (state === 'ready') {
          hint.textContent = '';
          renderFrame({ force: true });
          if (app.host?.cameraMode === 'follow') { app.host.view('follow', store.get().selectedResident); renderFrame({ force: true }); }
        } else if (state === 'skipped') { hint.textContent = ''; if (detail) console.info('[3D]', detail); }
      },
    }).then(host => {
      if (app.district !== district) { host.dispose(); throw new Error('자치구가 바뀌었습니다'); }    // 준비되는 동안 다른 자치구로 옮겼다
      app.host = host; showStatus(null); return host;
    }).catch(error => { app.hostPromise = null; showStatus(null); throw error; });
  }
  return app.hostPromise;
}

async function open3d() {
  if (!app.can3d) return;
  const district = app.district;
  try {
    store.set({ pinMode: false });
    $('world-canvas').hidden = false;                 // 3D 모듈이 캔버스 크기를 잴 수 있게 먼저 드러낸다(지도 아래에 있다)
    await ensureHost();
    store.set({ view: '3d' });
    applyView();
    // 고른 주민이 있으면 가까이서 따라가고, 없으면 구 전체를 보여 준다
    if (!(store.get().selectedResident && app.host.view('follow', store.get().selectedResident))) app.host.view('overview');
    renderFrame({ force: true });
  } catch (error) {
    if (app.district !== district) return;
    console.error(error);
    $('world-canvas').hidden = true;
    toast(`3D 생활세계를 열지 못해 2D 지도로 보여 줍니다(${error.message}).`, 'warn');
    app.can3d = false;
    $('view-switch').hidden = true;
    store.set({ view: '2d' });
    applyView();
  }
}

// 3D를 쓸 수 있는지: 이 자치구에 3D 장면 자료가 있고, 화면이 넓고, WebGL2가 될 때만 전환 단추를 보여 준다
function update3dAvailability() {
  const entry = app.district?.entry;
  app.can3d = Boolean(entry?.world3d) && Boolean(app.district?.ready) && !MOBILE.matches && webgl2Available();
  $('view-switch').hidden = !app.can3d;
  if (!app.can3d && store.get().view === '3d') leave3d(MOBILE.matches ? '화면이 좁아져 2D 지도로 바꿨습니다.' : '');
}

// --- 자치구 탭 · 범례 -----------------------------------------------------------
function renderDistrictTabs() {
  const nav = $('district-tabs');
  nav.replaceChildren(...app.config.districts.map(entry => {
    const b = document.createElement('button');
    b.type = 'button'; b.role = 'tab';
    b.dataset.district = entry.id;
    b.textContent = entry.name;
    if (entry.status !== 'ready') b.title = entry.status === 'sample' ? '샘플 미리보기' : '자료 준비 중';
    b.setAttribute('aria-selected', String(entry.id === app.district?.id));
    b.addEventListener('click', () => { if (entry.id !== app.district?.id) switchDistrict(entry.id).catch(fatal); });
    return b;
  }));
  nav.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// 지도 왼쪽 아래의 한 줄 범례: 이동 수단의 색
const LEGEND = [['shared_bicycle', '따릉이'], ['car', '승용차'], ['public_transport', '대중교통'], ['walk', '도보']];
function renderLegend() {
  $('map-legend').innerHTML = LEGEND.map(([mode, label]) => `<li><i style="background:${MODE_COLOR[mode]}"></i>${esc(label)}</li>`).join('');
}
// 말풍선이 범례 자리까지 내려오면 범례를 잠깐 감춘다(범례가 말풍선 글자를 덮지 않게)
let legendPopup = null, legendCheckAt = 0;
function coverLegend(force = true) {
  const now = performance.now();
  if (!force && now - legendCheckAt < 180) return;
  legendCheckAt = now;
  const legend = $('map-legend'), pop = legendPopup?.getElement();
  let over = false;
  if (pop && !legend.hidden) {
    const a = legend.getBoundingClientRect(), b = pop.getBoundingClientRect();
    over = a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }
  if (legend.dataset.covered !== String(over)) legend.dataset.covered = String(over);
}

// 지도 위에 얹힌 상자들: 구 전체 보기에서 구가 이 상자에 가리지 않게 지도가 피한다
function mapOverlays() {
  const host = $('map2d').getBoundingClientRect(), out = [];
  const add = (el, side) => {
    const r = el?.getBoundingClientRect();
    if (r && r.width && r.height) out.push({ side, box: { left: r.left - host.left, top: r.top - host.top, right: r.right - host.left, bottom: r.bottom - host.top } });
  };
  add($('stage-note'), 'top');
  add($('map-legend'), 'bottom');
  if (!MOBILE.matches) add(document.querySelector('.playbar'), 'bottom');      // 넓은 화면에서는 재생 바가 지도 위에 떠 있다
  return out;
}

// --- 자치구 불러오기 -----------------------------------------------------------
async function switchDistrict(id) {
  const entry = app.config.districts.find(d => d.id === id) ?? app.config.districts[0];
  const firstLoad = !app.district, previousTab = app.panels.active;
  app.playback?.pause();
  app.features?.dispose?.();
  app.features = null;
  app.panels.clear();                 // 이전 자치구의 패널이 새 자치구 자료로 그려지지 않게 먼저 비운다
  if (app.host) { try { app.host.dispose(); } catch (error) { console.warn(error); } }
  app.host = null; app.hostPromise = null;
  showStatus(null);
  app.map?.destroy(); app.map = null;
  $('toast').hidden = true;
  const district = await loadDistrict(entry);
  app.district = district;
  // 주소에 자치구를 남겨 그대로 공유할 수 있게 한다(처음 열 때는 건드리지 않는다)
  if (!firstLoad && USE_ADDRESS) { try { const url = new URL(location.href); url.searchParams.set('district', district.id); history.replaceState(null, '', url); } catch { /* 주소를 바꿀 수 없는 환경에서는 그대로 둔다 */ } }
  // 자치구 상태 안내: 견본 자료(샘플 미리보기)이거나 경계만 있을 때
  document.documentElement.dataset.sample = String(Boolean(district.sample));      // 견본 자료일 때 수치 카드에 '샘플' 표시를 단다
  const banner = $('district-banner');
  const borrowed = entry.boundary_of && entry.boundary_of !== entry.name ? ` 경계는 임시로 ${entry.boundary_of} 것을 넣어 두었습니다.` : '';
  banner.hidden = district.ready && !district.sample;
  banner.innerHTML = !district.ready
    ? `<b>${esc(district.name)} · 자료 연결 준비 중.</b> 지금은 경계 지도만 보여 줍니다.${esc(borrowed)}`
    : district.sample ? `<b>${esc(district.name)} · 샘플 미리보기.</b> 견본 자료로 화면을 미리 보여 줍니다. 수치는 실제와 다릅니다.${esc(borrowed)}` : '';
  app.days = { asis: district.residents.length ? buildDay(district, { label: 'asis' }) : null, tobe: null };
  renderDistrictTabs();

  // 처음 상태: 2D 지도, 고른 주민 없음. 자료가 있는 자치구는 AI 맞춤 추천이 모두 켜진 '설치 후'로 시작한다.
  store.set({ view: '2d', policy: district.ready ? 'tobe' : 'asis', selectedResident: null, pinMode: false, selectedPin: null, following: null });

  // 2D 지도. 기능 모듈이 붙은 뒤에 그쪽 처리기로 넘긴다.
  const feat = name => (...args) => app.features?.mapHandlers[name]?.(...args);
  app.map = createMap2D($('map2d'), district, {
    onSelectResident: rid => store.set({ selectedResident: rid }),
    residentInfo: feat('residentInfo'), pinInfo: feat('pinInfo'), siteInfo: feat('siteInfo'),
    onMapClick: feat('onMapClick'), onCandidateClick: feat('onCandidateClick'),
    onPinMove: feat('onPinMove'), onPopupAction: feat('onPopupAction'),
    onTilesUnavailable() { app.tiles = false; },
    onFollowEnd: () => store.set({ following: null }),
    overlays: mapOverlays,
  });
  app.map.setTiles(app.tiles);
  legendPopup = null;
  app.map.map.on('popupopen', e => { legendPopup = e.popup; coverLegend(); });
  app.map.map.on('popupclose', e => { if (legendPopup === e.popup) legendPopup = null; coverLegend(); });
  app.map.map.on('moveend zoomend', () => coverLegend());
  if (app.days.asis) app.map.setDay(app.days.asis);

  // 재생 범위와 시작 시각
  const range = app.days.asis ? dayRange(app.days.asis) : { first: 360, last: 1320 };
  $('time').min = String(Math.max(0, Math.floor(range.first / 30) * 30 - 30));
  $('time').max = String(Math.min(1439, Math.ceil(range.last / 30) * 30 + 30));
  app.playback.setTime(firstLoad && query.get('t') ? toMinutes(query.get('t')) : START_TIME);
  for (const el of [$('play'), $('time'), $('play-speed')]) el.disabled = !app.days.asis;

  // 탭: 구 현황은 언제나, 나머지 탭은 자료가 있는 자치구에서
  app.panels.register(overviewPanel({ scenario: () => app.scenario ?? null, follow: followResident }));
  app.features = district.ready
    ? await installFeatures({ app, store, ctx, renderFrame, rebuildDays, currentDay, toast, openInfo: section => infoModal.open(section), query, firstLoad })
    : null;
  for (const b of [$('policy-asis'), $('policy-tobe')]) b.disabled = !app.features;
  if (app.features) app.features.sync('district');
  else {
    $('policy-asis').setAttribute('aria-pressed', 'true'); $('policy-tobe').setAttribute('aria-pressed', 'false');
    $('stage-note').innerHTML = `<b>${esc(district.name)} · 경계 지도만 준비되어 있습니다</b>`;
    $('stage-note').dataset.state = 'asis';
    app.panels.update(ctx(), 'district');
  }
  const askedTab = firstLoad ? query.get('tab') : previousTab;
  const wantedTab = TAB_ALIAS[askedTab] ?? askedTab;
  app.panels.select([TABS.includes(wantedTab) ? wantedTab : null, app.features ? 'place' : 'overview', 'overview'].find(tab => tab && app.panels.has(tab)));
  if (firstLoad && query.get('resident') && district.residentById.get(query.get('resident'))) store.set({ selectedResident: query.get('resident') });

  update3dAvailability();
  applyView();
  // 배치가 끝난 뒤의 크기로 구 전체가 한눈에 들어오게 다시 맞춘다
  requestAnimationFrame(() => { if (app.district === district) { app.map?.invalidate(); app.map?.fit(); } });
  if (firstLoad && app.can3d && query.get('view') === '3d') open3d();
}

// 배치가 바뀌면 하루 기록(설치 전 · 후)을 바꿔 끼운다(기능 모듈이 부른다)
function rebuildDays({ asis, tobe }) {
  if (asis) app.days.asis = asis;
  app.days.tobe = tobe ?? null;
  app.map?.setDay(currentDay());
  renderFrame({ force: true });
}

// --- 시작 ----------------------------------------------------------------------
// 주민 따라가기. 2D에서는 지도가, 3D에서는 카메라가 그 주민을 따라간다. null이면 그만두고 구 전체 보기로 돌아간다
function followResident(id) {
  store.set({ following: id, selectedResident: id, pinMode: false });
  if (!id) app.map?.fit({ animate: true });
  if (store.get().view === '3d' && app.host) { app.host.view(id ? 'follow' : 'overview', id ?? undefined); renderFrame({ force: true }); }
}

let infoModal = null;
async function boot() {
  const { config, params } = await loadConfig();
  app.config = config; app.params = params;
  $('app-title').textContent = config.title ?? $('app-title').textContent;
  document.title = config.title ?? '따릉이 배치 시뮬레이터';
  app.panels = createPanels(document.querySelector('.panel-tabs'), $('panel-body'));
  app.playback = createPlayback({
    start: START_TIME, speed: DEFAULT_SPEED,
    range: () => (currentDay() ? dayRange(currentDay()) : { first: 360, last: 1320 }),
    onTick: () => renderFrame(),
  });
  $('play-speed').replaceChildren(...SPEEDS.map(s => { const o = document.createElement('option'); o.value = s.value; o.textContent = `${fmt(s.value)}배`; o.title = s.label; return o; }));
  $('play-speed').value = String(DEFAULT_SPEED);
  renderLegend();

  infoModal = createInfoModal({
    store,
    getApp: () => ({ district: app.district, params: app.params, scenario: app.scenario ?? null }),
    onLlmChange: () => app.features?.refreshPanels('llm'),
    llm: OPTIONS.llm !== false,
  });

  // 조작 연결
  $('play').addEventListener('click', () => app.playback.toggle());
  $('play-speed').addEventListener('change', e => app.playback.setSpeed(e.target.value));
  $('time').addEventListener('input', e => app.playback.setTime(e.target.value));
  $('view-2d').addEventListener('click', () => store.set({ view: '2d' }));
  $('view-3d').addEventListener('click', () => open3d());
  for (const b of document.querySelectorAll('[data-world-view]')) {
    b.addEventListener('click', () => { if (store.get().following) store.set({ following: null }); app.host?.view(b.dataset.worldView); renderFrame({ force: true }); });
  }
  document.addEventListener('keydown', e => {
    const tag = document.activeElement?.tagName;
    if (document.querySelector('dialog[open]')) return;
    if (e.code === 'Space' && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'SUMMARY', 'A'].includes(tag)) { e.preventDefault(); app.playback.toggle(); }
    if (e.code === 'Escape' && store.get().pinMode) app.features?.actions.setPinMode(false);
  });
  // 사이드바 접기: 접으면 지도가 화면 전체를 쓴다
  $('panel-fold').addEventListener('click', () => {
    const closed = $('layout').dataset.panel !== 'closed';
    $('layout').dataset.panel = closed ? 'closed' : 'open';
    $('panel-fold').setAttribute('aria-expanded', String(!closed));
    $('panel-fold').setAttribute('aria-label', closed ? '분석 패널 펼치기' : '분석 패널 접기');
    if (store.get().view === '3d') app.host?.resize(); else app.map?.invalidate();
    renderFrame({ force: true });
  });
  MOBILE.addEventListener('change', () => {
    update3dAvailability();
    app.map?.invalidate();
    app.features?.refreshPanels('resize');
  });
  window.addEventListener('resize', () => { if (store.get().view === '3d') app.host?.resize(); else app.map?.invalidate(); });

  store.subscribe((state, changed) => {
    if (changed.includes('view')) applyView();
    // 따라가는 중에 다른 주민을 고르거나 고른 것을 풀면 따라가기도 끝난다
    if (state.following && state.selectedResident !== state.following) store.set({ following: null });
    if (changed.includes('following')) { app.map?.setFollow(state.following); app.panels.update(ctx(), 'following'); }
    if (changed.includes('selectedResident')) {
      app.map?.setSelectedResident(state.selectedResident);
      renderFrame({ force: true });
    }
  });

  await switchDistrict(query.get('district') ?? config.default_district ?? config.districts[0].id);
  window.__app = app;          // 검증 스크립트가 상태를 읽는 창구
  window.__store = store;
  document.documentElement.dataset.ready = 'true';
}

boot().catch(fatal);
