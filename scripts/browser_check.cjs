#!/usr/bin/env node
// 화면 전수 점검(브라우저). 실제로 눌러 보고 상태와 화면을 대조한다.
//
//   node scripts/browser_check.cjs [--url http://127.0.0.1:8000/] [--out reports/browser_check.json] [--shots reports/screenshots]
//                                     [--districts gangseo,yangcheon] [--only flow,parity | --skip 3d,sizes] [--same-as http://127.0.0.1:8766/]
//
//   구간 이름: first(첫 화면) dialogs(모형·기준 창, QR 창) flow(자치구마다 넓은 화면 · 휴대폰에서 전체 흐름) parity(계산값 대조)
//             3d(3D 생활세계) sizes(화면 크기별 배치) url(주소 인자) llm(LLM 연결. 가짜 서버로만 본다)
//   --same-as: 이 주소의 기본 자치구와 입지 · 숫자가 같은지도 본다(표준 자료 네 파일만 든 사본을 원본과 견줄 때)
//
// 보는 것
//   - 첫 화면: 2D 지도 · 08:00 · 구 전체가 한눈에 · 탭 3개 · 드롭다운 없음 · 3D는 누르기 전에는 받지 않음
//   - 설치 전/후 한 흐름: 설치 전이면 신규 대여소 · 핀 · 접근 단축 테두리가 0개, 안내 띠는 "현재 운영 기준 · 기존 대여소 N곳"
//   - 지도에 직접 핀 찍기: 안쪽은 놓이고(심사 카드 4장), 경계 밖은 막히고, 최대 10곳, 삭제 · 초기화
//   - 같은 곳수(K): K=3/5/10 단추와 슬라이더(1~10곳)에서 합의안 · 전략 A · B · C가 모두 같은 K
//   - 내 배치안(N곳) vs AI 합의안(상위 N곳)
//   - 탄소 감축 5단계의 항등식과 순배출 표시, 핵심 숫자 카드
//   - 협상 탭: 결론 먼저, 쟁점 4~5개, 전체 기록은 접힘
//   - 모든 자치구(견본 포함) × 넓은 화면 · 휴대폰: 오류 0건, 가로 스크롤 · 겹침 없음
//   - 화면에 한 번이라도 그려진 글자 전부(탭 · 창 · 접이식 · 말풍선 · 알림 · title · aria-label)에서 금지 문구 0건
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');

// ---------------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const arg = (name, fallback = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const BASE = (arg('url', 'http://127.0.0.1:8000/')).replace(/\/?$/, '/');
const OUT = arg('out');
const SHOTS = arg('shots');
const ONLY_DISTRICTS = arg('districts') ? arg('districts').split(',') : null;
const SKIP = new Set((arg('skip') ?? '').split(',').filter(Boolean));
const ONLY = arg('only') ? new Set(arg('only').split(',').filter(Boolean)) : null;
const SAME_AS = arg('same-as') ? arg('same-as').replace(/\/?$/, '/') : null;
const SECTIONS = ['first', 'dialogs', 'flow', 'parity', '3d', 'sizes', 'url', 'llm'];
const runs = key => (ONLY ? ONLY.has(key) : !SKIP.has(key));
const REPO = path.resolve(__dirname, '..');

const checks = [], problems = [], timings = {};
const totals = { pages: 0, requests: 0 };        // 연 화면 수, 이 사이트로 간 요청 수(보고서용)
const seen = new Map();        // 화면에 그려졌던 글자 → 처음 나온 곳
function add(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: detail ?? null });
  console.log(`  [${ok ? '통과' : '실패'}] ${id}${ok || detail == null ? '' : '  ' + JSON.stringify(detail).slice(0, 420)}`);
  return Boolean(ok);
}
const info = (id, detail) => { checks.push({ id: `info.${id}`, ok: true, detail }); };

// --- 화면에 그려지는 글자를 모두 모으는 관찰자(페이지가 뜨기 전에 심는다) ----------------------------------
const SEEN_SCRIPT = `(() => {
  const seen = new Map();
  const ATTRS = ['title', 'aria-label', 'data-tip', 'placeholder', 'alt'];
  const put = (text, where) => { const t = String(text ?? '').replace(/\\s+/g, ' ').trim(); if (t && !seen.has(t)) seen.set(t, where); };
  const whereOf = el => { const host = el?.closest?.('[id]'); return host ? '#' + host.id : (el?.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : el?.tagName ?? ''); };
  const scan = node => {
    if (node.nodeType === 3) { const p = node.parentElement; if (p && !/^(SCRIPT|STYLE)$/.test(p.tagName)) put(node.nodeValue, whereOf(p)); return; }
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = node; n; n = walker.nextNode()) {
      if (n.nodeType === 3) { const p = n.parentElement; if (p && !/^(SCRIPT|STYLE)$/.test(p.tagName)) put(n.nodeValue, whereOf(p)); }
      else for (const a of ATTRS) if (n.hasAttribute(a)) put(n.getAttribute(a), whereOf(n) + '@' + a);
    }
  };
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(scan);
      else if (m.type === 'characterData') scan(m.target);
      else put(m.target.getAttribute(m.attributeName), whereOf(m.target) + '@' + m.attributeName);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  document.addEventListener('DOMContentLoaded', () => scan(document.documentElement));
  // 눈에 보이는 글을 이어 붙인 것도 남긴다(낱말이 여러 요소에 걸쳐 있을 때를 위해)
  window.__snapshotText = label => { put(document.body.innerText, 'innerText:' + label); put(document.title, 'document.title'); for (const el of document.querySelectorAll('input:not([type=password]):not([type=range]):not([type=checkbox]), option')) put(el.value || el.textContent, whereOf(el) + '@value'); };
  window.__seenText = () => [...seen.entries()];
})();`;

// 금지 문구. 블로그 편수는 가게 이름 "GS25편의점"처럼 '편의점' 앞의 숫자와 헷갈리지 않게 가린다.
const FORBIDDEN = [
  ['블로그 편수(1~5편)', /(?<![0-9])[1-5]\s?편(?!의)/g],
  ['블로그 편수(범위 표기)', /[0-9]\s?[~·,]\s?[0-9]편(?!의)/g],
  ['과학적 표기 오차(예: 2.8e-17)', /[0-9](?:\.[0-9]+)?e[-+]?[0-9]{1,3}(?![0-9a-z])/gi],
  ['규칙 엔진', /규칙\s*엔진/g],
  ['키 없이 동작', /키\s*없이/g],
  ['파이썬', /파이썬|python|numpy/gi],
  ['대조 · 오차 문구', /최대\s*차|오차|대조/g],
  ['검증 로그', /검증|verif/gi],
  ['발표 대본', /발표\s*모드|발표\s*대본|이 장면에서|할 말/g],
  ['지시문 · 프롬프트', /프롬프트|지시문|prompt/gi],
  ['개발 단계 표기', /phase\s?[0-9]|TODO|FIXME|디버그|debug/gi],
  ['블로그', /블로그/g],
  ['깨진 값', /\bundefined\b|\bNaN\b|\[object |\bnull\b/g],
];
const STORE_NAME = /[0-9]편의점/g;      // 금지 문구가 아닌 것으로 따로 세는 것(편의점 이름)

// ---------------------------------------------------------------------------------------------------
const isTile = url => /tile\.openstreetmap\.org/.test(url);
const HEAVY_3D = /\/world3d\/|three(\.module)?(\.min)?\.js|indoor\.json|\/data\/world\//;      // 3D를 켰을 때만 받는 것들
const NO_WEBGL = `(() => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /^(webgl|experimental-webgl)/.test(kind) ? null : real.call(this, kind, ...rest); }; })();`;
const settle = (page, ms = 0) => page.evaluate(wait => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, wait)))), ms);
const fmtInt = n => Number(n).toLocaleString('ko-KR');

async function open(browser, { mobile = false, width, height, query = '', tag, expected = null, base = BASE, init = null }) {
  const viewport = { width: width ?? (mobile ? 390 : 1440), height: height ?? (mobile ? 844 : 900) };
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'ko-KR', isMobile: mobile, hasTouch: mobile });
  await context.addInitScript(SEEN_SCRIPT);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const requests = [], sizes = [];
  totals.pages += 1;
  // expected: 일부러 만든 실패(가짜 서버의 401 응답 등)를 가려내는 함수. 그런 것은 문제로 세지 않는다.
  const known = text => Boolean(expected?.(text));
  page.on('console', m => { if (m.type() === 'error' && !known(`${m.text()} ${m.location()?.url ?? ''}`)) problems.push({ tag, kind: 'console', text: m.text().slice(0, 300) }); });
  page.on('pageerror', e => problems.push({ tag, kind: 'pageerror', text: `${e.message} ${(e.stack || '').split('\n').slice(1, 3).join(' ')}`.slice(0, 400) }));
  page.on('requestfailed', r => { if (!isTile(r.url()) && !known(r.url())) problems.push({ tag, kind: 'requestfailed', text: `${r.url()} ${r.failure()?.errorText ?? ''}` }); });
  page.on('response', r => { if (r.status() >= 400 && !isTile(r.url()) && !known(r.url())) problems.push({ tag, kind: 'http', text: `${r.status()} ${r.url()}` }); });
  page.on('request', r => requests.push(r.url()));
  page.on('response', r => { if (r.url().startsWith(base)) { totals.requests += 1; sizes.push(Number(r.headers()['content-length'] || 0)); } });
  const sep = query ? `?tiles=0&${query}` : '?tiles=0';
  await page.goto(base + sep, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await settle(page, 250);
  return { context, page, requests, sizes, mobile, tag, viewport };
}
// 지금까지 이 사이트에서 받은 것(요청 수, 압축 전 크기)
const loadOf = s => ({ requests: s.sizes.length, megabytes: Number((s.sizes.reduce((a, b) => a + b, 0) / 1e6).toFixed(2)) });

async function close(s) {
  try {
    await s.page.evaluate(label => window.__snapshotText(label), 'end');
    for (const [text, where] of await s.page.evaluate(() => window.__seenText())) if (!seen.has(text)) seen.set(text, `${s.tag} ${where}`);
  } catch (error) { problems.push({ tag: s.tag, kind: 'collect', text: error.message.slice(0, 200) }); }
  await s.context.close();
}
const snapshot = (s, label) => s.page.evaluate(l => window.__snapshotText(l), label);
const shot = async (s, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await s.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };

const state = page => page.evaluate(() => {
  const app = window.__app, sc = app.scenario, st = window.__store.get();
  const q = sel => document.querySelectorAll(sel).length;
  const toast = document.getElementById('toast');
  return {
    district: app.district.id, name: app.district.name, ready: app.district.ready, sample: Boolean(app.district.sample),
    stations: app.district.stations.length, residents: app.district.residents.length, candidates: app.district.candidates.length,
    view: st.view, policy: st.policy, pinMode: st.pinMode, showCandidates: st.showCandidates, selectedPin: st.selectedPin,
    plan: sc?.plan ?? null, k: sc?.k ?? null, count: sc?.count ?? null, pins: sc?.pins.length ?? 0,
    note: document.getElementById('stage-note').innerText.replace(/\s*\n\s*/g, ' | ').trim(),
    siteDots: q('#map2d .site-dot'), pinMarks: q('#map2d .pin'), boost: q('#map2d .res.is-boost'), residentsOnMap: q('#map2d .res'),
    candidatesOn: document.getElementById('map2d').dataset.candidates === 'true',
    toast: toast.hidden ? '' : toast.innerText.trim(),
    tab: app.panels.active, clock: document.getElementById('clock').value,
    fatal: document.getElementById('fatal').hidden ? '' : document.getElementById('fatal').innerText,
  };
});

// 지도에서 누를 자리를 고른다: 안쪽(또는 바깥), 다른 것에 가리지 않은 곳, 기존 대여소와의 거리 조건
const pickPoints = (page, opt = {}) => page.evaluate(({ inside = true, n = 3, minStationM = 0, maxStationM = Infinity, minPinM = 260 }) => {
  const app = window.__app, m = app.map.map, el = m.getContainer(), host = el.getBoundingClientRect();
  const rad = Math.PI / 180, R = 6371008.8;
  const dist = (a, b) => Math.hypot((b[0] - a[0]) * rad * Math.cos((a[1] + b[1]) / 2 * rad), (b[1] - a[1]) * rad) * R;
  const nearest = (p, list) => { let d = Infinity; for (const s of list) { const v = dist(p, [s.lon, s.lat]); if (v < d) d = v; } return d; };
  const ok = [], cols = 30, rows = 24, pad = 14;
  for (let iy = 0; iy < rows; iy++) for (let ix = 0; ix < cols; ix++) {
    const x = pad + (host.width - 2 * pad) * (ix + 0.5) / cols, y = pad + (host.height - 2 * pad) * (iy + 0.5) / rows;
    const hit = document.elementFromPoint(host.left + x, host.top + y);
    if (!hit || !el.contains(hit) || hit.closest('.leaflet-marker-icon, .leaflet-control, .leaflet-popup, .leaflet-tooltip')) continue;
    const ll = m.containerPointToLatLng([x, y]);
    if (app.scenario.reviewer.locate(ll.lng, ll.lat).inside !== inside) continue;
    if (inside) {
      const d = nearest([ll.lng, ll.lat], app.district.stations);
      if (d < minStationM || d > maxStationM) continue;
      if (app.scenario.pins.length && nearest([ll.lng, ll.lat], app.scenario.pins) < minPinM) continue;
    }
    ok.push({ x: host.left + x, y: host.top + y, lon: ll.lng, lat: ll.lat });
  }
  const out = [];
  for (let k = 0; k < n && ok.length; k++) out.push(ok[Math.floor((k + 0.5) * ok.length / n)]);
  return out;
}, opt);

const press = (s, p) => (s.mobile ? s.page.touchscreen.tap(p.x, p.y) : s.page.mouse.click(p.x, p.y));
const tapOn = (s, selector) => s.page.locator(selector).first().click();

// 지도 그릇 안에 실제로 보이는 표식 하나를 누른다(가려졌거나 지도 밖이면 다음 것을 찾는다)
async function pressVisible(s, selector) {
  const p = await s.page.evaluate(sel => {
    const host = document.getElementById('map2d').getBoundingClientRect();
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x < host.left + 6 || x > host.right - 6 || y < host.top + 6 || y > host.bottom - 6) continue;
      const hit = document.elementFromPoint(x, y);
      if (hit && (el.contains(hit) || hit.closest('.leaflet-marker-icon')?.contains(el))) return { x, y };
    }
    return null;
  }, selector);
  if (!p) return false;
  await press(s, p);
  return true;
}

async function switchDistrict(s, id) {
  const before = await s.page.evaluate(() => window.__app.district.id);
  if (before !== id) {
    await tapOn(s, `#district-tabs [data-district="${id}"]`);
    await s.page.waitForFunction(d => window.__app.district?.id === d && (Boolean(window.__app.features) || !window.__app.district.ready) && Boolean(document.getElementById('stage-note').innerText), id, { timeout: 60000 });
  }
  await settle(s.page, 350);
}

// 구 경계 전체가 지도 그릇 안에 들어와 있는가
const fitInfo = page => page.evaluate(() => {
  const app = window.__app, m = app.map.map, size = m.getSize();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = c => { if (typeof c[0] === 'number') { const p = m.latLngToContainerPoint([c[1], c[0]]); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); } else c.forEach(walk); };
  const g = app.district.boundary;
  for (const f of g.features ?? [g]) walk((f.geometry ?? f).coordinates);
  return { w: size.x, h: size.y, box: [x0, y0, x1, y1].map(Math.round), zoom: Math.round(m.getZoom() * 10) / 10 };
});

// 겹침 · 넘침: 눈에 보이는 단추들이 서로 겹치지 않고 화면 밖으로 나가지 않는가
const layoutInfo = page => page.evaluate(() => {
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const groups = { header: '.top button, .top h1', toolbar: '.stage-toolbar button', playbar: '.playbar > *', tabs: '.panel-tabs button' };
  const overlaps = [], outside = [];
  for (const [name, sel] of Object.entries(groups)) {
    const els = [...document.querySelectorAll(sel)].filter(vis);
    const rects = els.map(el => ({ el, r: el.getBoundingClientRect() }));
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i];
      // 가로로 넘겨 보는 자치구 탭 줄은 그 줄 안에서만 넘친다(문서 전체는 넘치지 않는다)
      const scroller = a.el.closest('.districts');
      const limit = scroller ? scroller.getBoundingClientRect() : { left: 0, right: innerWidth };
      if (!scroller && (a.r.left < -0.5 || a.r.right > innerWidth + 0.5)) outside.push(`${name}:${a.el.id || a.el.textContent.trim().slice(0, 12)}`);
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 1 && h > 1) overlaps.push(`${name}:${(a.el.id || a.el.textContent.trim().slice(0, 10))}×${(b.el.id || b.el.textContent.trim().slice(0, 10))}`);
      }
    }
  }
  const rect = id => { const r = document.getElementById(id)?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) } : null; };
  const nav = document.getElementById('district-tabs');
  return {
    overlaps, outside,
    docScrollX: document.documentElement.scrollWidth - innerWidth, docScrollY: document.documentElement.scrollHeight - innerHeight,
    bodyScrollX: document.body.scrollWidth - innerWidth,
    panelScrollX: document.getElementById('panel-body').scrollWidth - document.getElementById('panel-body').clientWidth,
    districtTabsScrollX: nav.scrollWidth - nav.clientWidth,
    toolbarScrollX: document.querySelector('.stage-toolbar').scrollWidth - document.querySelector('.stage-toolbar').clientWidth,
    inner: [innerWidth, innerHeight],
    rects: { header: rect('district-tabs'), map: rect('map2d'), playbar: (() => { const r = document.querySelector('.playbar').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; })(), panel: rect('panel') },
  };
});

// ---------------------------------------------------------------------------------------------------
// 1. 첫 화면(넓은 화면, 기본 자치구)
async function firstScreen(browser) {
  console.log('첫 화면');
  // 휴대폰으로 처음 열었을 때 받는 양(QR로 들어오는 사람이 받는 양). 3D 자료는 한 건도 없어야 한다.
  const phone = await open(browser, { tag: 'first-phone', mobile: true });
  const phoneLoad = loadOf(phone), phone3d = phone.requests.filter(u => HEAVY_3D.test(u));
  add('first.phone_first_load_is_light_and_has_no_3d', phoneLoad.megabytes < 3 && phone3d.length === 0, { ...phoneLoad, requests_3d: phone3d.length });
  info('first.load_phone', phoneLoad);
  await close(phone);

  const s = await open(browser, { tag: 'first' });
  info('first.load_wide', loadOf(s));
  const st = await state(s.page);
  const ui = await s.page.evaluate(() => {
    const vis = el => Boolean(el) && !el.hidden && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
    const sw = document.getElementById('view-switch').getBoundingClientRect(), map = document.getElementById('map2d').getBoundingClientRect(), bar = document.querySelector('.stage-toolbar').getBoundingClientRect();
    const mapObj = window.__app.map.map;
    let mask = null;
    mapObj.eachLayer(l => { if (l.options?.pane === 'mask' && typeof l.getLatLngs === 'function') mask = { opacity: l.options.fillOpacity, color: l.options.fillColor, rings: l.getLatLngs().length, rule: l.options.fillRule }; });
    return {
      map2d: vis(document.getElementById('map2d')), canvas3d: vis(document.getElementById('world-canvas')),
      tabs: [...document.querySelectorAll('.panel-tabs button')].map(b => b.innerText.trim()),
      selects: [...document.querySelectorAll('select')].map(el => el.id || el.name || el.className),
      toolbarSelects: document.querySelectorAll('.stage-toolbar select').length,
      body: document.body.innerText,
      headerButtons: ['open-info', 'open-qr'].map(id => ({ id, visible: vis(document.getElementById(id)), text: document.getElementById(id)?.innerText.replace(/\s+/g, ' ').trim() })),
      viewSwitch: { visible: vis(document.getElementById('view-switch')), labels: [...document.querySelectorAll('#view-switch button')].map(b => b.innerText.trim()), rightGap: Math.round(bar.right - sw.right), aboveMap: sw.bottom <= map.top + 1 },
      legendOpen: document.getElementById('map-legend').open, legendVisible: vis(document.getElementById('map-legend')),
      legendSummary: document.querySelector('#map-legend summary').innerText.trim(),
      pinButtons: [document.getElementById('pin-mode')?.getAttribute('aria-label'), document.querySelector('#pin-card [data-action="pin-mode"]')?.innerText.replace(/\s+/g, ' ').trim()],
      candidateToggle: document.getElementById('candidates-toggle')?.getAttribute('aria-label'),
      mask, policyButtons: [...document.querySelectorAll('button')].filter(b => /^설치 전/.test(b.innerText.trim())).length,
      kpis: [...document.querySelectorAll('.kpi .kpi-name')].map(el => el.innerText.replace(/\s+/g, ' ').trim()),
      kQuick: [...document.querySelectorAll('#plan-card [data-k]')].map(b => b.innerText.trim()),
      kRange: (() => { const r = document.querySelector('#plan-card [data-k-range]'); return r ? [r.min, r.max, r.value] : null; })(),
      chips: [...document.querySelectorAll('#plan-chips [data-plan]')].map(b => b.dataset.plan),
    };
  });
  const fit = await fitInfo(s.page);
  add('first.view_is_2d_map', st.view === '2d' && ui.map2d && !ui.canvas3d, { view: st.view, map2d: ui.map2d, canvas3d: ui.canvas3d });
  add('first.time_is_0800', st.clock === '08:00', st.clock);
  add('first.whole_district_in_view', fit.box[0] >= 0 && fit.box[1] >= 0 && fit.box[2] <= fit.w && fit.box[3] <= fit.h && ((fit.box[2] - fit.box[0]) / fit.w >= 0.5 || (fit.box[3] - fit.box[1]) / fit.h >= 0.5), fit);
  const early3d = s.requests.filter(u => HEAVY_3D.test(u));
  add('first.no_3d_download_before_switch', early3d.length === 0, early3d.slice(0, 4));
  add('first.exactly_three_tabs', JSON.stringify(ui.tabs) === JSON.stringify(['입지 실험 · 비교', 'AI 에이전트 협상', '구 현황']), ui.tabs);
  add('first.no_resident_dropdowns', ui.toolbarSelects === 0 && !/주민 고르기|따릉이 이동\s*\(/.test(ui.body) && ui.selects.every(id => id === 'play-speed'), { selects: ui.selects });
  add('first.no_removed_tabs', !/주민\s*·\s*모형|자료\s*·\s*한계/.test(ui.tabs.join('|')), ui.tabs);
  add('first.header_has_info_and_qr', ui.headerButtons.every(b => b.visible) && /모형·기준/.test(ui.headerButtons[0].text) && /QR 시연/.test(ui.headerButtons[1].text), ui.headerButtons);
  add('first.view_switch_top_right_with_labels', ui.viewSwitch.visible && JSON.stringify(ui.viewSwitch.labels) === JSON.stringify(['2D 지도', '3D 생활세계']) && ui.viewSwitch.rightGap <= 24 && ui.viewSwitch.aboveMap, ui.viewSwitch);
  add('first.starts_with_consensus_k5', st.policy === 'tobe' && st.plan === 'consensus' && st.k === 5 && st.siteDots === 5 && /^AI 에이전트 합의안 · 신규 5곳/.test(st.note), { policy: st.policy, plan: st.plan, k: st.k, dots: st.siteDots, note: st.note });
  add('first.candidates_hidden_by_default', !st.candidatesOn && !st.showCandidates && ui.candidateToggle === '후보 거점 보기', { on: st.candidatesOn });
  add('first.legend_collapsed', ui.legendVisible && !ui.legendOpen && ui.legendSummary === '범례', { open: ui.legendOpen, summary: ui.legendSummary });
  const lum = hex => { const v = parseInt(hex.replace('#', ''), 16); return (0.2126 * (v >> 16 & 255) + 0.7152 * (v >> 8 & 255) + 0.0722 * (v & 255)) / 255; };
  add('first.outside_mask_65_to_75_percent_light', Boolean(ui.mask) && ui.mask.opacity >= 0.65 && ui.mask.opacity <= 0.75 && lum(ui.mask.color) >= 0.85 && ui.mask.rings >= 2, ui.mask);
  add('first.pin_buttons_on_map_and_tab', ui.pinButtons[0] === '지도에 직접 핀 찍기' && /지도에 직접 핀 찍기/.test(ui.pinButtons[1] ?? ''), ui.pinButtons);
  add('first.single_before_after_control', ui.policyButtons === 1, ui.policyButtons);
  add('first.four_kpi_cards', ui.kpis.length === 4 && /추가 이용량/.test(ui.kpis[0]) && /승용차 대체 비중/.test(ui.kpis[1]) && /순 탄소감축/.test(ui.kpis[2]) && /감축 1톤당 비용/.test(ui.kpis[3]), ui.kpis);
  add('first.k_control_quick_3_5_10_and_slider', JSON.stringify(ui.kQuick) === JSON.stringify(['3곳', '5곳', '10곳']) && Boolean(ui.kRange) && ui.kRange[2] === '5' && Number(ui.kRange[0]) === 1 && Number(ui.kRange[1]) === 10, { quick: ui.kQuick, range: ui.kRange });
  add('first.plan_chooser_is_four_ai_plans', JSON.stringify(ui.chips) === JSON.stringify(['consensus', 'A', 'B', 'C']), ui.chips);

  // 지도 바깥이 실제로 흐려졌는가: 가리개를 켰을 때와 껐을 때의 화면을 견준다(경계 밖의 한 점)
  const outside = await pickPoints(s.page, { inside: false, n: 5 });
  if (outside.length) {
    const pixel = async () => {
      const buf = await s.page.screenshot({ clip: { x: Math.round(outside[2 % outside.length].x) - 20, y: Math.round(outside[2 % outside.length].y) - 20, width: 40, height: 40 } });
      return buf.length;
    };
    const withMask = await pixel();
    await s.page.evaluate(() => { window.__app.map.map.getPane('mask').style.display = 'none'; });
    await settle(s.page, 60);
    const noMask = await pixel();
    await s.page.evaluate(() => { window.__app.map.map.getPane('mask').style.display = ''; });
    info('first.mask_pane_toggle_png_bytes', { withMask, noMask });
  }
  await snapshot(s, 'first');
  await shot(s, 'first_desktop');

  // 범례를 펼치면 항목이 나온다
  await tapOn(s, '#map-legend summary');
  const legend = await s.page.evaluate(() => [...document.querySelectorAll('#map-legend-rows .row')].map(r => r.innerText.trim()));
  add('first.legend_opens_with_rows', legend.length >= 6 && legend.some(t => /따릉이로 이동 중/.test(t)), legend);
  await tapOn(s, '#map-legend summary');

  // 후보 거점 보기
  await tapOn(s, '#candidates-toggle');
  const cand = await s.page.evaluate(() => ({ on: document.getElementById('map2d').dataset.candidates === 'true', layers: (() => { let n = 0; window.__app.map.map.eachLayer(l => { if (l.options?.className === 'cand' || l.options?.candidate) n++; }); return n; })(), pressed: document.getElementById('candidates-toggle').getAttribute('aria-pressed') }));
  add('first.candidates_toggle_shows_them', cand.on && cand.pressed === 'true', cand);
  await tapOn(s, '#candidates-toggle');

  // 화면 폭에 따른 3D 전환 단추: 768px 이하에서는 감춘다
  await s.page.setViewportSize({ width: 768, height: 1024 });
  await settle(s.page, 300);
  const narrow = await s.page.evaluate(() => document.getElementById('view-switch').hidden);
  await s.page.setViewportSize({ width: 769, height: 1024 });
  await settle(s.page, 300);
  const wide = await s.page.evaluate(() => document.getElementById('view-switch').hidden);
  add('first.view_switch_hidden_at_768_shown_at_769', narrow === true && wide === false, { at768Hidden: narrow, at769Hidden: wide });
  await close(s);
}

// 2. 창: 모형·기준, QR
async function dialogs(browser) {
  console.log('창(모형·기준, QR)');
  const s = await open(browser, { tag: 'dialogs' });
  const page = s.page;
  await tapOn(s, '#open-info');
  await settle(page, 150);
  const tabs = await page.evaluate(() => ({ open: Boolean(document.querySelector('dialog[open]')), tabs: [...document.querySelectorAll('[data-info-tab]')].map(b => [b.dataset.infoTab, b.getAttribute('aria-label')]) }));
  add('modal.opens_with_five_sections', tabs.open && JSON.stringify(tabs.tabs.map(t => t[0])) === JSON.stringify(['basis', 'model', 'review', 'sources', 'llm']), tabs);
  const texts = {};
  for (const [key] of tabs.tabs) {
    await tapOn(s, `[data-info-tab="${key}"]`);
    await settle(page, 80);
    texts[key] = await page.evaluate(() => document.querySelector('dialog[open] .dialog-body').innerText);
    await snapshot(s, `info-${key}`);
    await shot(s, `info_${key}`);
  }
  add('modal.basis_has_both_toggles', /모형 직접 산출/.test(texts.basis) && /설문 6\.67% 보수 보정/.test(texts.basis) && /공식 경계/.test(texts.basis) && /확장 LCA 경계/.test(texts.basis), texts.basis.slice(0, 160));
  add('modal.model_explains_mode_choice', /로짓|수단 선택|효용/.test(texts.model) && texts.model.length > 150, texts.model.slice(0, 120));
  add('modal.sources_and_limits_present', /자료/.test(texts.sources) && /OpenStreetMap/.test(texts.sources) && /SGIS/.test(texts.sources) && /가상 인물/.test(texts.sources), texts.sources.slice(0, 120));
  add('modal.review_criteria_present', /200\s?m/.test(texts.review) && /손익분기/.test(texts.review), texts.review.slice(0, 160));
  const llm = await page.evaluate(() => ({ key: Boolean(document.querySelector('dialog[open] #llm-key')), type: document.querySelector('dialog[open] #llm-key')?.type, outside: document.querySelectorAll('body > :not(dialog) #llm-key, .panel #llm-key').length }));
  add('modal.llm_key_input_only_inside_dialog', llm.key && llm.type === 'password' && llm.outside === 0, llm);

  // 산정 기준을 바꾸면 화면의 숫자가 따라 바뀐다
  await tapOn(s, '[data-info-tab="basis"]');
  const before = await page.evaluate(() => ({ car: document.querySelector('.kpi[data-kpi="car"] .kpi-value').innerText, er: document.querySelector('.kpi[data-kpi="er"]').innerText, s: window.__store.get() }));
  const controls = await page.evaluate(() => [...document.querySelectorAll('dialog[open] .dialog-body input[type=radio], dialog[open] .dialog-body [data-basis], dialog[open] .dialog-body [data-boundary]')].map(el => [el.tagName, el.name || '', el.value || el.dataset.basis || el.dataset.boundary || '']));
  const choose = async (kind, value) => {
    const el = page.locator(`dialog[open] .dialog-body [data-${kind}="${value}"], dialog[open] .dialog-body input[name="${kind}"][value="${value}"]`).first();
    await el.click({ force: true });
    await settle(page, 120);
  };
  await choose('basis', 'survey');
  await choose('boundary', 'lca');
  const after = await page.evaluate(() => ({ car: document.querySelector('.kpi[data-kpi="car"] .kpi-value').innerText, erName: document.querySelector('.kpi[data-kpi="er"] .kpi-name').innerText, s: window.__store.get(), wf: document.querySelector('#waterfall-card h3').innerText }));
  add('modal.basis_and_boundary_switch_updates_numbers', after.s.basis === 'survey' && after.s.boundary === 'lca' && /6\.7/.test(after.car) && /확장 LCA 경계/.test(after.erName) && /설문 6\.67% 보수 보정/.test(after.wf), { controls: controls.slice(0, 6), before: before.car, after });
  await snapshot(s, 'survey-lca');
  await choose('basis', 'direct');
  await choose('boundary', 'official');
  const restored = await page.evaluate(() => window.__store.get());
  add('modal.defaults_are_direct_and_official', before.s.basis === 'direct' && before.s.boundary === 'official' && restored.basis === 'direct' && restored.boundary === 'official', { before: [before.s.basis, before.s.boundary] });
  await tapOn(s, 'dialog[open] [data-close]');
  await settle(page, 80);
  add('modal.closes', await page.evaluate(() => !document.querySelector('dialog[open]')));

  // QR
  await tapOn(s, '#open-qr');
  await settle(page, 200);
  const qr = await page.evaluate(async () => {
    const d = document.querySelector('dialog[open]'), img = d?.querySelector('img'), link = d?.querySelector('a[href]');
    if (img && !img.complete) await new Promise(r => { img.onload = img.onerror = r; });
    return { open: Boolean(d), title: d?.querySelector('h2, h3')?.innerText ?? '', img: img ? [img.naturalWidth, img.naturalHeight, img.getAttribute('alt')] : null, href: link?.getAttribute('href'), text: link?.innerText.trim(), site: window.__app.config.site_url };
  });
  add('qr.dialog_shows_code_and_link', qr.open && Boolean(qr.img) && qr.img[0] > 0 && qr.href === qr.site && qr.text === qr.site, qr);
  add('qr.link_is_the_deployed_address', qr.site === 'https://rolling-around-team.github.io/bike-station-sim/', qr.site);
  // QR 그림을 실제로 읽어 본다(파이썬 OpenCV가 있을 때)
  const png = path.join(require('os').tmpdir(), `qr_check_${process.pid}.png`);
  await page.locator('dialog[open] img').screenshot({ path: png });
  const decoded = spawnSync('python3', ['-c', 'import sys, cv2\nimg = cv2.imread(sys.argv[1])\nimg = cv2.resize(img, None, fx=3, fy=3, interpolation=cv2.INTER_NEAREST)\nprint(cv2.QRCodeDetector().detectAndDecode(img)[0])', png], { encoding: 'utf-8' });
  try { fs.unlinkSync(png); } catch { /* 지울 것이 없으면 그대로 둔다 */ }
  if (decoded.status === 0) add('qr.image_decodes_to_the_address', decoded.stdout.trim() === qr.site, decoded.stdout.trim());
  else info('qr.decode_skipped', (decoded.stderr || 'python3 · cv2 없음').trim().split('\n').pop());
  await snapshot(s, 'qr');
  await shot(s, 'qr');
  await tapOn(s, 'dialog[open] [data-close]');
  await close(s);
}

// 3. 한 자치구의 전체 흐름
async function districtFlow(s, id) {
  const page = s.page, dev = s.mobile ? 'm' : 'd', P = `${dev}.${id}`;
  const errorsBefore = problems.length;
  console.log(`${s.mobile ? '휴대폰' : '넓은 화면'} · ${id}`);
  const t0 = Date.now();
  await switchDistrict(s, id);
  let st = await state(page);
  add(`${P}.switch_ok`, st.district === id && !st.fatal && st.note.length > 0, { district: st.district, fatal: st.fatal, note: st.note });
  if (!st.ready) { add(`${P}.boundary_only_district_opens`, st.tab === 'overview', st.tab); return; }

  // --- 첫 상태 ---------------------------------------------------------------------------------
  const fit = await fitInfo(page);
  add(`${P}.first_2d_0800_whole_district`, st.view === '2d' && st.clock === '08:00' && fit.box[0] >= 0 && fit.box[1] >= 0 && fit.box[2] <= fit.w && fit.box[3] <= fit.h, { view: st.view, clock: st.clock, fit });
  add(`${P}.first_consensus_k5_on_map`, st.policy === 'tobe' && st.plan === 'consensus' && st.k === 5 && st.siteDots === 5 && st.pinMarks === 0 && /(AI 에이전트 합의안|AI 합의안) · 신규 5곳/.test(st.note), { plan: st.plan, k: st.k, dots: st.siteDots, note: st.note });
  const head = await page.evaluate(() => ({
    banner: document.getElementById('district-banner').hidden ? '' : document.getElementById('district-banner').innerText.trim(),
    switchHidden: document.getElementById('view-switch').hidden, world3d: Boolean(window.__app.district.entry?.world3d),
    tabs: [...document.querySelectorAll('.panel-tabs button')].map(b => b.innerText.trim()),
  }));
  add(`${P}.sample_banner_matches_status`, st.sample ? /샘플 미리보기/.test(head.banner) && head.banner.includes(st.name) : head.banner === '', head.banner);
  add(`${P}.view_switch_only_with_3d_asset_on_wide_screen`, head.switchHidden === !(head.world3d && !s.mobile), { hidden: head.switchHidden, world3d: head.world3d });
  add(`${P}.three_tabs`, head.tabs.length === 3 && (s.mobile ? JSON.stringify(head.tabs) === JSON.stringify(['입지 실험·비교', 'AI 협상', '구 현황']) : JSON.stringify(head.tabs) === JSON.stringify(['입지 실험 · 비교', 'AI 에이전트 협상', '구 현황'])), head.tabs);
  const lay = await layoutInfo(page);
  add(`${P}.no_horizontal_scroll_or_overlap`, lay.docScrollX <= 0 && lay.bodyScrollX <= 0 && lay.panelScrollX <= 0 && lay.toolbarScrollX <= 0 && lay.overlaps.length === 0 && lay.outside.length === 0, { docScrollX: lay.docScrollX, panelScrollX: lay.panelScrollX, toolbarScrollX: lay.toolbarScrollX, overlaps: lay.overlaps, outside: lay.outside });
  if (s.mobile) {
    const r = lay.rects, [w, h] = lay.inner;
    add(`${P}.mobile_order_tabs_map_playbar_panel`, r.header.top < r.map.top && r.map.bottom <= r.playbar.top + 1 && r.playbar.bottom <= r.panel.top + 12 && r.map.top < h * 0.3 && r.map.bottom <= h * 0.62 && r.panel.bottom <= h + 1 && lay.docScrollY <= 0,
      { rects: r, inner: [w, h], docScrollY: lay.docScrollY });
    info(`${P}.district_tab_strip_scroll_px`, lay.districtTabsScrollX);
  }
  await snapshot(s, `${id}-first`);
  await shot(s, `${dev}_${id}_first`);

  // --- 설치 전 / 설치 후 ------------------------------------------------------------------------
  await tapOn(s, '#policy-asis');
  await settle(page, 120);
  st = await state(page);
  const asis = await page.evaluate(() => ({ card: document.querySelector('#asis-card h3')?.innerText ?? '', pressed: [document.getElementById('policy-asis').getAttribute('aria-pressed'), document.getElementById('policy-tobe').getAttribute('aria-pressed')], kpis: document.querySelectorAll('.kpi').length, wf: Boolean(document.getElementById('waterfall-card')), chipsPressed: [...document.querySelectorAll('#plan-chips [aria-pressed="true"]')].length }));
  const wantNote = `현재 운영 기준 · 기존 대여소 ${fmtInt(st.stations)}곳`;
  add(`${P}.before_hides_new_stations_and_rings`, st.policy === 'asis' && st.siteDots === 0 && st.pinMarks === 0 && st.boost === 0, { dots: st.siteDots, pins: st.pinMarks, boost: st.boost });
  add(`${P}.before_banner_is_current_operation`, st.note === wantNote && asis.card === wantNote && !/합의안|신규/.test(st.note), { note: st.note, want: wantNote, card: asis.card });
  add(`${P}.before_panel_follows_single_state`, asis.pressed[0] === 'true' && asis.pressed[1] === 'false' && asis.kpis === 0 && !asis.wf && asis.chipsPressed === 0, asis);
  await snapshot(s, `${id}-asis`);
  await shot(s, `${dev}_${id}_before`);
  await tapOn(s, '#policy-tobe');
  await settle(page, 120);
  st = await state(page);
  add(`${P}.after_restores_plan`, st.policy === 'tobe' && st.siteDots === 5 && st.boost > 0 && /신규 5곳/.test(st.note), { dots: st.siteDots, boost: st.boost, note: st.note });

  // --- 같은 곳수(K) ---------------------------------------------------------------------------
  const readK = () => page.evaluate(() => {
    const sc = window.__app.scenario;
    const rows = Object.fromEntries([...document.querySelectorAll('#cmp-card tbody tr[data-row]')].map(tr => [tr.dataset.row, tr.children[1].innerText.trim()]));
    return {
      k: sc.k, rows, head: document.querySelector('#cmp-card h3')?.innerText.replace(/\s+/g, ' ') ?? '',
      engine: Object.fromEntries(['consensus', 'A', 'B', 'C'].map(key => [key, sc.evaluatePlan(key, sc.k).n_stations])),
      out: document.querySelector('#plan-card [data-k-out]').innerText, range: document.querySelector('#plan-card [data-k-range]').value,
      pressed: [...document.querySelectorAll('#plan-card [data-k][aria-pressed="true"]')].map(b => b.dataset.k),
    };
  });
  const kProblems = [];
  const kSeen = {};
  for (const k of [3, 10, 5]) {
    await tapOn(s, `#plan-card [data-k="${k}"]`);
    await settle(page, 150);
    const r = await readK();
    const same = ['consensus', 'A', 'B', 'C'].every(key => r.rows[key] === `${k}곳` && r.engine[key] === k);
    if (!(same && r.k === k && r.head.includes(`모두 신규 ${k}곳`) && r.out === String(k) && r.range === String(k) && r.pressed.join() === String(k))) kProblems.push({ k, r });
    // 네 입지안을 차례로 지도에 올려 표식 수를 센다
    const dots = {};
    for (const key of ['A', 'B', 'C', 'consensus']) {
      await tapOn(s, `#plan-chips [data-plan="${key}"]`);
      await settle(page, 120);
      const now = await state(page);
      dots[key] = now.siteDots;
      if (!(now.plan === key && now.count === k && now.siteDots === k && now.note.includes(`신규 ${k}곳`))) kProblems.push({ k, key, plan: now.plan, count: now.count, dots: now.siteDots, note: now.note });
    }
    kSeen[k] = { rows: r.rows, dots };
    if (k === 10) { await snapshot(s, `${id}-k10`); await shot(s, `${dev}_${id}_k10`); }
  }
  add(`${P}.same_k_for_all_four_plans_at_3_5_10`, kProblems.length === 0, kProblems.length ? kProblems.slice(0, 3) : kSeen);
  // 슬라이더(7곳)
  await page.evaluate(() => { const r = document.querySelector('#plan-card [data-k-range]'); r.value = '7'; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForFunction(() => window.__app.scenario.k === 7, null, { timeout: 5000 }).catch(() => {});
  await settle(page, 150);
  const k7 = await readK(), st7 = await state(page);
  add(`${P}.slider_sets_same_k_for_all_four`, k7.k === 7 && ['consensus', 'A', 'B', 'C'].every(key => k7.rows[key] === '7곳' && k7.engine[key] === 7) && st7.siteDots === 7, { rows: k7.rows, dots: st7.siteDots });
  // 슬라이더의 아래쪽(1곳 · 2곳): 네 입지안이 모두 그 수로 바뀌고, 지도 · 비교표 · 협상 결과가 같이 따라온다
  const lowProblems = [], lowSeen = {};
  for (const k of [1, 2]) {
    await page.evaluate(v => { const r = document.querySelector('#plan-card [data-k-range]'); r.value = String(v); r.dispatchEvent(new Event('input', { bubbles: true })); }, k);
    await page.waitForFunction(v => window.__app.scenario.k === v, k, { timeout: 5000 }).catch(() => {});
    await settle(page, 150);
    const r = await readK();
    const same = ['consensus', 'A', 'B', 'C'].every(key => r.rows[key] === `${k}곳` && r.engine[key] === k);
    if (!(same && r.k === k && r.head.includes(`모두 신규 ${k}곳`) && r.out === String(k) && r.range === String(k) && r.pressed.length === 0)) lowProblems.push({ k, r });
    const dots = {};
    for (const key of ['A', 'B', 'C', 'consensus']) {
      await tapOn(s, `#plan-chips [data-plan="${key}"]`);
      await settle(page, 120);
      const now = await state(page);
      dots[key] = now.siteDots;
      if (!(now.plan === key && now.count === k && now.siteDots === k && now.note.includes(`신규 ${k}곳`))) lowProblems.push({ k, key, plan: now.plan, count: now.count, dots: now.siteDots, note: now.note });
    }
    const nego = await page.evaluate(() => { const n = window.__app.scenario.negotiation; return { n: n.n, consensus: n.consensus.ids.length, order: n.consensus.order.length, rounds: n.rounds.length }; });
    if (!(nego.n === k && nego.consensus === k && nego.order === k && nego.rounds === 5)) lowProblems.push({ k, nego });
    lowSeen[k] = { rows: r.rows, dots, nego };
  }
  const kEnds = await page.evaluate(() => { const r = document.querySelector('#plan-card [data-k-range]'); return { min: r.min, max: r.max, ends: [...r.parentElement.querySelectorAll('small')].map(el => el.innerText.trim()) }; });
  add(`${P}.k_goes_down_to_1_and_2`, lowProblems.length === 0 && kEnds.min === '1' && kEnds.max === '10' && kEnds.ends.join() === '1,10', lowProblems.length ? lowProblems.slice(0, 3) : { range: kEnds, seen: lowSeen });
  await tapOn(s, '#plan-card [data-k="5"]');
  await settle(page, 150);

  // --- 탄소 감축 5단계 · 핵심 숫자 -------------------------------------------------------------------
  const carbon = () => page.evaluate(() => {
    const sc = window.__app.scenario, a = sc.result.annual, st = window.__store.get();
    const be = st.basis === 'direct' ? a.be_direct_t : a.be_survey_t, official = a[`er_official_${st.basis}_t`], lca = a[`er_lca_${st.basis}_t`];
    const steps = [...document.querySelectorAll('#waterfall-card .wf-steps li')].map(li => ({ no: li.querySelector('b').innerText, name: li.querySelector('span').innerText, value: li.querySelector('em').innerText, cls: li.className, color: li.querySelector('i').style.background }));
    const css = el => { const c = getComputedStyle(el); return { size: parseFloat(c.fontSize), color: c.color, weight: c.fontWeight }; };
    return {
      steps, be, reloc: a.pe_relocation_t, official, lcaOnly: a.e_lca_t - a.pe_relocation_t, lca,
      identity1: Math.abs(be - a.pe_relocation_t - official), identity2: Math.abs(official - (a.e_lca_t - a.pe_relocation_t) - lca),
      flag: document.querySelector('#waterfall-card .flag')?.innerText ?? '', flagBad: Boolean(document.querySelector('#waterfall-card .flag-bad')),
      flagStyle: (() => { const f = document.querySelector('#waterfall-card .flag-bad'); return f ? getComputedStyle(f).backgroundColor : ''; })(),
      insight: document.querySelector('#waterfall-card .insight')?.innerText ?? '',
      bars: document.querySelectorAll('#waterfall-card svg rect[data-step], #waterfall-card svg .wf-bar').length, svg: Boolean(document.querySelector('#waterfall-card svg')),
      kpiValue: css(document.querySelector('.kpi .kpi-value')), kpiSub: css(document.querySelector('.kpi .kpi-sub')),
      kpiTexts: [...document.querySelectorAll('.kpi')].map(k => ({ key: k.dataset.kpi, value: k.querySelector('.kpi-value').innerText.replace(/\s+/g, ' '), sub: k.querySelector('.kpi-sub').innerText.replace(/\s+/g, ' '), tip: k.dataset.tip?.length ?? 0 })),
      trips: sc.result.annual.delta_trips_per_year,
    };
  });
  let c = await carbon();
  const names = c.steps.map(x => `${x.no}${x.name}`);
  add(`${P}.five_step_carbon_flow`, c.svg && c.steps.length === 5 && /①승용차 대체 감축/.test(names[0]) && /②재배치 트럭 연료 차감/.test(names[1]) && /③공식 인정 순감축/.test(names[2]) && /④.*제조·수리 LCA 차감/.test(names[3]) && /⑤전 과정\(LCA\) 최종 순감축/.test(names[4])
    && /^\+/.test(c.steps[0].value) && /^−/.test(c.steps[1].value) && /^=/.test(c.steps[2].value) && /^−/.test(c.steps[3].value) && /^=/.test(c.steps[4].value), c.steps);
  add(`${P}.carbon_steps_add_up`, c.identity1 < 1e-9 && c.identity2 < 1e-9, { be: c.be, reloc: c.reloc, official: c.official, lcaOnly: c.lcaOnly, lca: c.lca });
  add(`${P}.carbon_step_colors_distinct`, new Set([c.steps[0].color, c.steps[1].color, c.steps[2].color]).size === 3 && c.steps[1].color === c.steps[3].color, c.steps.map(x => x.color));
  add(`${P}.kpi_big_number_small_gray_support`, c.kpiValue.size >= 22 && c.kpiSub.size <= 12.5 && c.kpiValue.size / c.kpiSub.size >= 1.9 && c.kpiTexts.length === 4 && c.kpiTexts.every(k => k.tip > 20) && /95% 구간/.test(c.kpiTexts[0].sub), { value: c.kpiValue, sub: c.kpiSub, texts: c.kpiTexts.map(k => [k.key, k.value]) });
  add(`${P}.kpi_matches_engine`, c.kpiTexts[0].value.replace(/[^0-9]/g, '') === String(Math.round(c.trips)), { shown: c.kpiTexts[0].value, engine: c.trips });
  // 순배출이 되는 입지안을 찾아 붉은 표시를 확인한다
  const negative = await page.evaluate(() => { const sc = window.__app.scenario; for (const k of [5, 3, 10, 4, 6, 7, 8, 9, 2, 1]) for (const key of ['B', 'A', 'C', 'consensus']) if (sc.evaluatePlan(key, k).annual.er_lca_direct_t < 0) return { key, k }; return null; });
  if (negative) {
    if (negative.k !== 5) { await page.evaluate(k => { const r = document.querySelector('#plan-card [data-k-range]'); r.value = String(k); r.dispatchEvent(new Event('input', { bubbles: true })); }, negative.k); await page.waitForFunction(k => window.__app.scenario.k === k, negative.k, { timeout: 5000 }).catch(() => {}); }
    await tapOn(s, `#plan-chips [data-plan="${negative.key}"]`);
    await settle(page, 150);
    c = await carbon();
    const rgb = (c.flagStyle.match(/\d+/g) ?? []).map(Number);
    add(`${P}.net_emission_flag_is_red_when_lca_negative`, c.lca < 0 && c.flagBad && c.flag === '순배출 · 탄소 적자' && rgb[0] > 150 && rgb[0] > rgb[1] * 1.8 && /is-neg/.test(c.steps[4].cls) && /순배출/.test(c.insight), { plan: negative, lca: c.lca, flag: c.flag, bg: c.flagStyle, final: c.steps[4] });
    await snapshot(s, `${id}-negative`);
    await shot(s, `${dev}_${id}_net_emission`);
    await tapOn(s, '#plan-card [data-k="5"]');
  } else info(`${P}.no_negative_lca_plan_in_this_district`, true);
  // 반올림하면 0.0으로 보이는 아주 작은 순감축(±0.05 t 미만)이 있으면, 그 입지안에서 "−0.0" 같은 표기가 나오지 않는지 본다
  const tiny = await page.evaluate(() => {
    const sc = window.__app.scenario;
    for (const k of [3, 4, 5, 6, 7, 8, 9, 10, 2, 1]) for (const key of ['A', 'B', 'C', 'consensus']) {
      const a = sc.evaluatePlan(key, k).annual;
      for (const f of ['er_lca_direct_t', 'er_official_direct_t']) if (a[f] !== 0 && Math.abs(a[f]) < 0.05) return { key, k, field: f, value: a[f] };
    }
    return null;
  });
  if (tiny) {
    await page.evaluate(k => { const r = document.querySelector('#plan-card [data-k-range]'); r.value = String(k); r.dispatchEvent(new Event('input', { bubbles: true })); }, tiny.k);
    await page.waitForFunction(k => window.__app.scenario.k === k, tiny.k, { timeout: 5000 }).catch(() => {});
    await tapOn(s, `#plan-chips [data-plan="${tiny.key}"]`);
    await settle(page, 150);
    const shown = await page.evaluate(() => ({
      text: document.getElementById('panel-body').innerText,
      chart: [...document.querySelectorAll('#waterfall-card svg text')].map(t => t.textContent),
      final: document.querySelector('#waterfall-card .wf-steps li:last-child em').innerText,
      third: document.querySelector('#waterfall-card .wf-steps li:nth-child(3) em').innerText,
    }));
    const zero = /[−-]\s?0\.0+(?![0-9])/, bad = [shown.text.match(zero)?.[0], shown.chart.find(t => zero.test(t))].filter(Boolean);
    const own = tiny.field === 'er_lca_direct_t' ? shown.final : shown.third;
    add(`${P}.tiny_net_values_keep_a_visible_digit`, bad.length === 0 && /[1-9]/.test(own) && !/ 0\.0 t 순배출/.test(shown.text), { plan: tiny, shown: own, bad });
    await tapOn(s, '#plan-card [data-k="5"]');
  } else info(`${P}.no_tiny_net_value_in_this_district`, true);
  await tapOn(s, '#plan-chips [data-plan="consensus"]');
  await settle(page, 150);
  c = await carbon();
  if (c.lca >= 0) add(`${P}.positive_lca_shows_green_flag`, !c.flagBad && c.flag === '전 과정 순감축', { lca: c.lca, flag: c.flag });

  // --- 핀 찍기 ---------------------------------------------------------------------------------
  await tapOn(s, '#pin-mode');
  await settle(page, 200);
  st = await state(page);
  add(`${P}.pin_mode_on`, st.pinMode && st.plan === 'pins' && st.candidatesOn && /핀 찍기 모드/.test(st.note) && st.siteDots === 0, { pinMode: st.pinMode, plan: st.plan, candidates: st.candidatesOn, note: st.note });
  await snapshot(s, `${id}-pinmode`);
  // 경계 밖
  const outside = await pickPoints(page, { inside: false, n: 3 });
  if (outside.length) {
    await press(s, outside[outside.length > 1 ? 1 : 0]);
    await settle(page, 150);
    st = await state(page);
    add(`${P}.outside_boundary_blocked_with_toast`, st.pins === 0 && st.toast === '구 경계 밖에는 핀을 놓을 수 없습니다.', { pins: st.pins, toast: st.toast });
  } else info(`${P}.no_outside_point_in_view`, true);
  // 안쪽 세 곳
  const spots = await pickPoints(page, { inside: true, n: 3, minStationM: 220 });
  const pinTimes = [];
  for (let i = 0; i < spots.length; i++) {
    const tick = Date.now();
    await press(s, spots[i]);
    await page.waitForFunction(n => window.__app.scenario.pins.length === n && Boolean(document.querySelector('#review-card')), i + 1, { timeout: 8000 }).catch(() => {});
    pinTimes.push(Date.now() - tick);
    await settle(page, 80);
  }
  st = await state(page);
  const review = await page.evaluate(() => {
    const sc = window.__app.scenario;
    const cards = [...document.querySelectorAll('#review-card article.rv')].map(a => ({ agent: a.dataset.agent, name: a.querySelector('header b').innerText, badge: a.querySelector('.mark, .decision')?.innerText.replace(/\s+/g, ' ').trim(), reason: a.querySelector('p').innerText }));
    return {
      cards, labels: sc.pins.map(p => p.label), marks: sc.reviews.map(r => `${r.marks.carbon}${r.marks.welfare}${r.marks.budget}`), decisions: sc.reviews.map(r => r.mediator.label),
      title: document.querySelector('#review-card h3')?.innerText.replace(/\s+/g, ' ') ?? '', count: document.querySelector('.pin-count')?.innerText.replace(/\s+/g, ' ').trim(),
      rows: document.querySelectorAll('.pin-list li').length, applied: Boolean(document.querySelector('.pin-head .applied')),
      toast: document.getElementById('toast').innerText,
      // 계산 연결: 핀 좌표에서 주민까지의 거리가 실제로 접근 거리에 들어갔는가
      distanceUsed: (() => { const res = sc.result, m = sc.engine.model; let shorter = 0, wrong = 0; for (let i = 0; i < m.n; i++) { if (res.dist.h[i] < m.h0[i] - 1e-9 || res.dist.g[i] < m.g0[i] - 1e-9) shorter++; if (res.dist.h[i] > m.h0[i] + 1e-9 || res.dist.g[i] > m.g0[i] + 1e-9) wrong++; } return { shorter, wrong }; })(),
      mine: sc.mine ? { n: sc.mine.n_stations, trips: sc.mine.annual.delta_trips_per_year, lca: sc.mine.annual.er_lca_direct_t, cost: sc.mine.annual.annual_cost_krw } : null,
      shown: { trips: document.querySelector('.kpi[data-kpi="trips"] .kpi-value')?.innerText.replace(/[^0-9]/g, '') },
    };
  });
  add(`${P}.pins_placed_by_click`, st.pins === spots.length && st.pinMarks === spots.length && review.rows === spots.length && review.count === `${spots.length} / 10곳` && review.applied, { want: spots.length, pins: st.pins, marks: st.pinMarks, count: review.count });
  add(`${P}.pin_labels_use_place_or_dong_names`, review.labels.length === spots.length && review.labels.every(l => /인근 \(.+\)$|^사용자 지정 #\d+ · .+|\(.+\)$/.test(l)), review.labels);
  const badges = ['O 추천', '△ 조건부', 'X 비추천'], finals = ['설치 적극 권장', '위치 미세조정 권고', '재검토 권고'];
  add(`${P}.four_agents_review_with_o_triangle_x`, review.cards.length === 4 && JSON.stringify(review.cards.map(x => x.agent)) === JSON.stringify(['carbon', 'welfare', 'budget', 'mediator'])
    && review.cards.slice(0, 3).every(x => badges.includes(x.badge) && /\d/.test(x.reason) && x.reason.length >= 20) && finals.includes(review.cards[3].badge) && review.cards[3].reason.length >= 20, review.cards.map(x => [x.name, x.badge, x.reason.slice(0, 60)]));
  add(`${P}.pin_toast_reports_verdict`, /^핀 #\d+ · 탄소 [O△X] · 복지 [O△X] · 예산 [O△X] → /.test(review.toast), review.toast);
  add(`${P}.pins_feed_the_engine`, review.mine && review.mine.n === spots.length && review.distanceUsed.wrong === 0 && review.shown.trips === String(Math.round(review.mine.trips)), { mine: review.mine, distance: review.distanceUsed, shown: review.shown });
  info(`${P}.pin_click_to_review_ms`, pinTimes);
  add(`${P}.pin_review_is_immediate`, pinTimes.length > 0 && Math.max(...pinTimes) < 1500, pinTimes);
  await snapshot(s, `${id}-pins`);
  await shot(s, `${dev}_${id}_pins`);

  // 내 배치안(N곳) vs AI 합의안(상위 N곳)
  const duel = () => page.evaluate(() => {
    const sc = window.__app.scenario, n = sc.pins.length, top = n ? sc.aiTop(n) : null;
    const h = document.querySelector('#duel-card h3')?.innerText.replace(/\s+/g, ' ') ?? '';
    const heads = [...document.querySelectorAll('#duel-card thead th')].map(th => th.innerText.replace(/\s+/g, ' ').trim());
    const firstRow = [...document.querySelectorAll('#duel-card tbody tr:first-child td')].map(td => td.innerText.replace(/[^0-9]/g, ''));
    return { n, h, heads, firstRow, mineN: sc.mine?.n_stations, topN: top?.result.n_stations, mineTrips: sc.mine ? Math.round(sc.mine.annual.delta_trips_per_year) : null, topTrips: top ? Math.round(top.result.annual.delta_trips_per_year) : null,
      pinsRow: document.querySelector('#cmp-card tr[data-row="pins"]')?.children[1].innerText.trim() ?? null, aiRows: ['consensus', 'A', 'B', 'C'].map(key => document.querySelector(`#cmp-card tr[data-row="${key}"]`)?.children[1].innerText.trim()), k: sc.k };
  });
  const duelOk = d => d.h.startsWith(`내 배치안(${d.n}곳) vs AI 에이전트 합의안(상위 ${d.n}곳)`) && d.mineN === d.n && d.topN === d.n && d.heads.some(t => t.includes(`내 배치안 ${d.n}곳`) || t.includes(`내 배치안${d.n}곳`)) && d.heads.some(t => t.includes(`상위 ${d.n}곳`))
    && d.firstRow[0] === String(d.mineTrips) && d.firstRow[1] === String(d.topTrips) && d.pinsRow === `${d.n}곳` && d.aiRows.every(t => t === `${d.k}곳`);
  let d = await duel();
  add(`${P}.my_plan_vs_ai_top_n_same_count`, duelOk(d), d);

  // 핀 고르기 · 지우기
  if (st.pins >= 2) {
    await page.locator('.pin-list .pin-row').first().click();
    await settle(page, 400);
    const sel = await page.evaluate(() => ({ selected: window.__store.get().selectedPin, first: window.__app.scenario.pins[0].id, card: document.querySelector('#review-card')?.dataset.pin }));
    add(`${P}.pin_row_selects_its_review`, sel.selected === sel.first && sel.card === sel.first, sel);
    await page.locator('.pin-list .pin-del').first().click();
    await settle(page, 150);
    d = await duel();
    add(`${P}.pin_delete_updates_fair_comparison`, d.n === spots.length - 1 && duelOk(d), d);
  }
  // 핀 찍기 끝내기: 넓은 화면은 Esc, 휴대폰은 완료 단추
  if (s.mobile) await tapOn(s, '#pin-done'); else await page.keyboard.press('Escape');
  await settle(page, 120);
  st = await state(page);
  add(`${P}.pin_mode_off`, !st.pinMode && st.plan === 'pins' && st.pinMarks === st.pins, { pinMode: st.pinMode, marks: st.pinMarks });
  // 설치 전이면 핀도 숨는다
  await tapOn(s, '#policy-asis');
  await settle(page, 120);
  st = await state(page);
  const hiddenPins = { pinMarks: st.pinMarks, boost: st.boost, note: st.note, review: await page.evaluate(() => Boolean(document.querySelector('#review-card'))) };
  await tapOn(s, '#policy-tobe');
  await settle(page, 120);
  st = await state(page);
  add(`${P}.before_hides_my_pins_too`, hiddenPins.pinMarks === 0 && hiddenPins.boost === 0 && hiddenPins.note === wantNote && !hiddenPins.review && st.pinMarks === st.pins && st.pins > 0, { hidden: hiddenPins, backMarks: st.pinMarks });

  // 기존 대여소 가까이(200m 이내)에 놓으면 예산효율이 X(중복 투자 경고)
  await tapOn(s, '#pin-mode');
  await settle(page, 200);
  const dup = await pickPoints(page, { inside: true, n: 1, maxStationM: 110, minPinM: 60 });
  if (dup.length) {
    await press(s, dup[0]);
    await settle(page, 300);
    const rv = await page.evaluate(() => { const sc = window.__app.scenario, r = sc.reviews[sc.reviews.length - 1]; return { budget: r.marks.budget, reason: r.verdicts.budget.reason, hard: r.verdicts.budget.hard ?? null, card: document.querySelector('#review-card article[data-agent="budget"]')?.innerText.replace(/\s+/g, ' ') ?? '' }; });
    add(`${P}.pin_within_200m_of_station_gets_budget_x`, rv.budget === 'X' && /중복 투자 경고/.test(rv.card) && /X 비추천/.test(rv.card), rv);
    await snapshot(s, `${id}-dup`);
  } else info(`${P}.no_free_spot_near_a_station`, true);

  // 최대 10곳
  let guard = 0;
  while ((await page.evaluate(() => window.__app.scenario.pins.length)) < 10 && guard++ < 14) {
    const more = await pickPoints(page, { inside: true, n: 1 + (guard % 5), minPinM: 200 });
    if (!more.length) break;
    await press(s, more[more.length - 1]);
    await settle(page, 220);
  }
  st = await state(page);
  if (st.pins === 10) {
    const extra = await pickPoints(page, { inside: true, n: 3, minPinM: 150 });
    if (extra.length) { await press(s, extra[extra.length - 1]); await settle(page, 200); }
    const full = await state(page);
    d = await duel();
    add(`${P}.pin_limit_is_10`, full.pins === 10 && full.pinMarks === 10 && full.toast === '핀은 최대 10곳까지 놓을 수 있습니다.' && duelOk(d), { pins: full.pins, toast: full.toast, duel: d.h });
    await snapshot(s, `${id}-pins10`);
    await shot(s, `${dev}_${id}_pins10`);
  } else add(`${P}.pin_limit_is_10`, false, { reached: st.pins, guard });
  if (s.mobile) await tapOn(s, '#pin-done'); else await page.keyboard.press('Escape');
  await settle(page, 100);

  // --- 협상 탭 ---------------------------------------------------------------------------------
  await tapOn(s, '#tab-agents');
  await settle(page, 250);
  const withPins = await page.evaluate(() => ({ first: document.querySelector('#panel-agents > *')?.id, pinSummary: Boolean(document.getElementById('pin-summary')), pinRows: document.querySelectorAll('#pin-summary .sum-row').length, order: [...document.querySelectorAll('#summary-body > *')].map(el => el.id) }));
  add(`${P}.agents_tab_leads_with_my_pin_verdicts`, withPins.first === 'agents-summary' && withPins.pinSummary && withPins.pinRows === 10 && withPins.order[0] === 'pin-summary', withPins);
  await snapshot(s, `${id}-agents-pins`);
  // 합의안을 지도에 올리고 본다
  const apply = page.locator('#agents-summary [data-apply="consensus"]');
  if (await apply.count()) await apply.first().click();
  await settle(page, 250);
  const ag = await page.evaluate(() => {
    const sc = window.__app.scenario, body = document.getElementById('panel-body'), sec = document.getElementById('panel-agents');
    return {
      plan: sc.plan, k: sc.k, first: sec.firstElementChild?.id, second: sec.children[1]?.id,
      siteCards: [...document.querySelectorAll('#consensus-summary .site-card')].map(b => b.dataset.site), consensus: sc.planIds('consensus'),
      issues: document.querySelectorAll('#issues-body .msg').length,
      logOpen: document.getElementById('log-fold').open, logSummary: document.querySelector('#log-fold > summary').innerText.replace(/\s+/g, ' '),
      soloOpen: document.getElementById('solo-fold').open, rounds: sc.negotiation.rounds.length,
      ratio: Math.round(100 * sec.scrollHeight / body.clientHeight) / 100, scroll: [sec.scrollHeight, body.clientHeight],
    };
  });
  add(`${P}.agents_summary_first_with_k_site_cards`, ag.first === 'agents-summary' && ag.second === 'issues-card' && ag.plan === 'consensus' && ag.siteCards.length === ag.k && JSON.stringify([...ag.siteCards].sort()) === JSON.stringify([...ag.consensus].sort()), { first: ag.first, second: ag.second, cards: ag.siteCards.length, k: ag.k });
  // 지도의 번호와 협상 탭의 설치 권고 순서: 같은 자리에 같은 번호가 붙는다
  const numbering = await page.evaluate(() => {
    const sc = window.__app.scenario, map = window.__app.map.map, box = map.getContainer().getBoundingClientRect();
    const cards = [...document.querySelectorAll('#consensus-summary .site-card')].map(b => ({ id: b.dataset.site, no: Number(b.querySelector('.site-no')?.textContent) }));
    const dots = [...document.querySelectorAll('#map2d .site-dot')].map(el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top, no: Number(el.querySelector('b')?.textContent) }; });
    const onMap = sc.newStations.map(st => {
      const p = map.latLngToContainerPoint([st.lat, st.lon]);
      let best = null;
      for (const d of dots) { const gap = Math.hypot(d.x - p.x, d.y - p.y); if (!best || gap < best.gap) best = { gap: Math.round(gap), no: d.no }; }
      return { id: st.id, order: st.order, drawn: best && best.gap < 14 ? best.no : null };
    });
    return { policy: window.__store.get().policy, cards, onMap, order: sc.negotiation.consensus.order };
  });
  const sameNumbers = numbering.cards.length === ag.k && numbering.cards.every((c, i) => c.no === i + 1 && c.id === numbering.order[i])
    && numbering.onMap.length === ag.k && numbering.onMap.every(m => m.drawn === m.order && m.order === numbering.cards.find(c => c.id === m.id)?.no);
  add(`${P}.map_numbers_match_install_order_cards`, sameNumbers, sameNumbers ? { k: ag.k, policy: numbering.policy } : numbering);
  add(`${P}.key_issue_bubbles_4_to_5`, ag.issues >= 4 && ag.issues <= 5, ag.issues);
  add(`${P}.full_log_folded_by_default`, !ag.logOpen && !ag.soloOpen && new RegExp(`^전체 ${ag.rounds}라운드 협상 기록 펼쳐보기`).test(ag.logSummary), { open: ag.logOpen, summary: ag.logSummary });
  info(`${P}.agents_tab_height_in_screens`, ag.ratio);
  if (!s.mobile) add(`${P}.agents_tab_under_3_screens`, ag.ratio <= 3, { ratio: ag.ratio, scroll: ag.scroll });
  // 카드를 누르면 지도가 그 자리로 간다
  const target = await page.evaluate(() => { const b = document.querySelector('#consensus-summary .site-card'); const c = window.__app.district.candidateById.get(b.dataset.site); return { id: b.dataset.site, lon: c.lon, lat: c.lat }; });
  await page.locator('#consensus-summary .site-card').first().click();
  await settle(page, 900);
  const center = await page.evaluate(t => { const m = window.__app.map.map, c = m.getCenter(); return { m: Math.round(m.distance(c, [t.lat, t.lon])), zoom: m.getZoom(), view: window.__store.get().view }; }, target);
  add(`${P}.site_card_moves_map_to_that_site`, center.m < 60 && center.zoom >= 14.9 && center.view === '2d', center);
  await shot(s, `${dev}_${id}_agents`);
  // 접어 둔 것을 모두 펼쳐 글자를 모으고, 전체 기록의 라운드 수를 센다
  await page.evaluate(() => { for (const d of document.querySelectorAll('#panel-agents details')) d.open = true; });
  await settle(page, 200);
  const log = await page.evaluate(() => ({ rounds: document.querySelectorAll('#log-body details.round').length, msgs: document.querySelectorAll('#log-body .msg').length, solo: document.querySelectorAll('#solo-body [data-apply]').length }));
  add(`${P}.full_log_has_all_rounds_when_opened`, log.rounds === ag.rounds && log.rounds === 5 && log.msgs >= 10, log);
  await snapshot(s, `${id}-agents-open`);
  // 단독안도 지도에 올려 본다(문구 수집)
  for (const key of ['carbon', 'welfare', 'budget']) {
    const b = page.locator(`#solo-body [data-apply="${key}"]`);
    if (await b.count()) { await b.first().click(); await settle(page, 150); await snapshot(s, `${id}-solo-${key}`); }
  }
  const solo = await state(page);
  add(`${P}.solo_plan_applies_with_same_k`, ['carbon', 'welfare', 'budget'].includes(solo.plan) && solo.siteDots === solo.k, { plan: solo.plan, dots: solo.siteDots, k: solo.k });
  await page.evaluate(() => { for (const d of document.querySelectorAll('#panel-agents details.fold')) d.open = false; });
  // K를 바꿔 가며 협상 문장을 모은다
  for (const k of [3, 10, 5]) {
    const b = page.locator(`#panel-agents [data-k="${k}"]`);
    if (await b.count()) { await b.first().click(); await settle(page, 200); await page.evaluate(() => { for (const d of document.querySelectorAll('#panel-agents details')) d.open = true; }); await settle(page, 120); await snapshot(s, `${id}-agents-k${k}`); await page.evaluate(() => { for (const d of document.querySelectorAll('#panel-agents details.fold')) d.open = false; }); }
  }

  // --- 구 현황 탭 -------------------------------------------------------------------------------
  await tapOn(s, '#tab-overview');
  await settle(page, 200);
  const ov = await page.evaluate(() => ({ text: document.getElementById('panel-overview').innerText, cards: document.querySelectorAll('#panel-overview .card, #panel-overview .stat').length }));
  add(`${P}.overview_uses_this_district_numbers`, ov.text.includes(`${fmtIntInPage(st.stations)}곳`) && ov.text.includes(`${st.residents}명`) && ov.cards >= 3, { stations: st.stations, residents: st.residents, cards: ov.cards });
  await snapshot(s, `${id}-overview`);
  await shot(s, `${dev}_${id}_overview`);

  // --- 재생과 말풍선 -----------------------------------------------------------------------------
  await tapOn(s, '#tab-compare');
  await tapOn(s, '#plan-chips [data-plan="consensus"]');
  await settle(page, 200);
  await page.evaluate(() => { window.__app.map.fit(); });
  const rider = await page.evaluate(() => { const r = window.__app.scenario.days.riders[0]; if (!r) return null; const [h, m] = r.depart.split(':').map(Number); return { id: r.id, t: h * 60 + m + 4 }; });
  const sizes = async () => page.evaluate(() => {
    const w = sel => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().width * 10) / 10 : null; };
    return { moving: w('#map2d .res.is-moving:not(.is-rider)'), rider: w('#map2d .res.is-rider'), staying: w('#map2d .res.is-staying'), riders: document.querySelectorAll('#map2d .res.is-rider').length, movingCount: document.querySelectorAll('#map2d .res.is-moving').length, playing: document.getElementById('map2d').dataset.playing };
  });
  await page.evaluate(t => window.__app.playback.setTime(t), rider ? rider.t : 8 * 60 + 20);
  await settle(page, 150);
  const paused = await sizes();
  const clock0 = await page.evaluate(() => window.__app.playback.time);
  await tapOn(s, '#play');
  await page.waitForTimeout(700);
  const playing = await sizes();
  const riderLine = await page.evaluate(() => { let n = 0; window.__app.map.map.eachLayer(l => { if (l.options && l.options.color === '#12a150' || (l.options?.className ?? '').includes('rider')) n++; }); return n; });
  await tapOn(s, '#play');
  const clock1 = await page.evaluate(() => window.__app.playback.time);
  add(`${P}.playback_advances`, clock1 > clock0 && playing.playing === 'true', { from: clock0, to: clock1 });
  if (playing.moving && paused.moving) add(`${P}.moving_icons_bigger_while_playing`, playing.moving > paused.moving && playing.moving > (playing.staying ?? 0), { paused, playing });
  if (rider) add(`${P}.bike_rider_stands_out`, playing.riders >= 1 && playing.rider > (playing.moving ?? 0), { rider: playing.rider, moving: playing.moving, riders: playing.riders, lines: riderLine });
  await snapshot(s, `${id}-playing`);
  await shot(s, `${dev}_${id}_playing`);
  // 주민 아이콘을 누르면 작은 말풍선만 뜬다
  const rid = await page.evaluate(() => { const el = document.querySelector('#map2d .res.is-moving') ?? document.querySelector('#map2d .res'); return el ? el.closest('[data-resident]')?.dataset.resident ?? null : null; });
  if (rid) {
    await page.locator(`#map2d [data-resident="${rid}"] .res`).click({ force: true });
    await settle(page, 350);
    const pop = await page.evaluate(() => {
      const p = document.querySelector('.leaflet-popup'); if (!p) return null;
      const r = p.getBoundingClientRect(), host = document.getElementById('map2d').getBoundingClientRect();
      const noteEl = document.getElementById('stage-note'), note = noteEl.getBoundingClientRect();
      const noteShown = note.width > 0 && getComputedStyle(noteEl).visibility !== 'hidden';
      const overlap = r.left < note.right && r.right > note.left && r.top < note.bottom && r.bottom > note.top;
      return { text: p.innerText.replace(/\s+/g, ' ').slice(0, 140), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= host.left - 1 && r.right <= host.right + 1 && r.top >= host.top - 1 && r.bottom <= host.bottom + 1, hiddenByBanner: overlap && noteShown, cls: p.querySelector('.pop')?.className };
    });
    add(`${P}.resident_popover_small_and_in_view`, Boolean(pop) && /^주민 /.test(pop.text) && pop.w <= 300 && pop.h <= 260 && pop.inside && !pop.hiddenByBanner, pop);
    await snapshot(s, `${id}-resident-pop`);
    await shot(s, `${dev}_${id}_resident_popover`);
    await page.evaluate(() => window.__app.map.closePopup());
    await page.evaluate(() => window.__store.set({ selectedResident: null }));
  }
  // 만 13세 미만 주민(변환 도구가 계산에서 뺀 주민)이 있으면: 지도에는 보이고, 말풍선이 그 이유를 말해 준다
  const child = await page.evaluate(() => window.__app.district.residents.find(r => r.under_min_age)?.id ?? null);
  if (child) {
    // 구 전체 보기에서는 아이콘끼리 겹칠 수 있어, 사용자처럼 그 주민 쪽으로 확대한 뒤 누른다.
    // 확대해도 다른 주민 아이콘 밑에 깔려 있으면(같은 건물에 사는 경우) 그 아이콘에 직접 누름 사건을 보낸다.
    await page.evaluate(id => { window.__app.map.closePopup(); window.__app.map.focusResident(id); }, child);
    await settle(page, 700);
    const childIcon = `#map2d [data-resident="${child}"] .res`;
    const tapped = await pressVisible(s, childIcon);
    if (!tapped) await page.locator(childIcon).dispatchEvent('click');
    await settle(page, 350);
    const text = await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.innerText.replace(/\s+/g, ' ') ?? '');
    add(`${P}.under13_resident_on_map_with_plain_explanation`, text.includes('만 13세 미만') && !/NaN|undefined/.test(text), { pressed: tapped ? 'tap' : 'event', text: text.slice(0, 160) });
    await snapshot(s, `${id}-under13-pop`);
    await page.evaluate(() => { window.__app.map.closePopup(); window.__store.set({ selectedResident: null }); });
  }
  // 신규 대여소 말풍선
  await page.evaluate(() => { window.__app.map.closePopup(); window.__app.map.fit(); });
  await settle(page, 250);
  if (await pressVisible(s, '#map2d .site-dot')) {
    await settle(page, 350);
    const text = await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.innerText.replace(/\s+/g, ' ') ?? '');
    add(`${P}.new_station_popover`, /^신규 대여소 \d/.test(text), text.slice(0, 120));
    await snapshot(s, `${id}-site-pop`);
    await page.evaluate(() => window.__app.map.closePopup());
  }
  // 내 핀 말풍선과 전체 초기화
  await page.locator('#pin-card [data-plan="pins"]').first().click().catch(() => {});
  await settle(page, 250);
  await page.evaluate(() => { window.__app.map.closePopup(); window.__app.map.fit(); });
  await settle(page, 250);
  if (await pressVisible(s, '#map2d .pin')) {
    await settle(page, 350);
    const text = await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.innerText.replace(/\s+/g, ' ') ?? '');
    add(`${P}.pin_popover_with_review_link`, /^핀 #\d+/.test(text) && /심사 보기/.test(text) && /삭제/.test(text), text.slice(0, 140));
    await snapshot(s, `${id}-pin-pop`);
    await page.evaluate(() => window.__app.map.closePopup());
  }
  await page.locator('#pin-card [data-action="clear-pins"]').click();
  await settle(page, 200);
  st = await state(page);
  const empty = await page.evaluate(() => ({ empty: Boolean(document.getElementById('empty-card')), count: document.querySelector('.pin-count')?.innerText.replace(/\s+/g, ' ').trim(), duel: Boolean(document.getElementById('duel-card')) }));
  add(`${P}.clear_all_pins`, st.pins === 0 && st.pinMarks === 0 && empty.empty && empty.count === '0 / 10곳' && !empty.duel, { pins: st.pins, ...empty });
  await snapshot(s, `${id}-cleared`);
  await tapOn(s, '#empty-card [data-plan="consensus"]');
  await settle(page, 200);

  const fresh = problems.slice(errorsBefore).filter(p => p.tag === s.tag);
  add(`${P}.no_errors_during_flow`, fresh.length === 0, fresh.slice(0, 4));
  timings[P] = Date.now() - t0;
}
// 페이지 안에서 쓰는 천 단위 표기와 같은 것(구 현황 대조용)
const fmtIntInPage = fmtInt;

// 4. 브라우저 안에서의 수식 대조(자료에 든 기준값과)
async function parity(browser, districts) {
  console.log('브라우저 안 수식 대조');
  const s = await open(browser, { tag: 'parity' });
  for (const id of districts) {
    await switchDistrict(s, id);
    const r = await s.page.evaluate(() => { const sc = window.__app.scenario; return sc ? sc.selfTest() : null; });
    if (!r) continue;
    const hasReference = r.probabilities.compared > 0 || r.strategy_metrics.compared > 0;
    if (hasReference) add(`parity.${id}.browser_matches_reference_values`, r.passed, { probabilities: r.probabilities, strategy_metrics: r.strategy_metrics, nearest_distance: r.nearest_distance, tolerance: r.tolerance });
    else { add(`parity.${id}.nearest_distance_recomputed`, r.nearest_distance.max_abs_diff_m <= r.tolerance, r.nearest_distance); info(`parity.${id}.no_reference_values_in_sample_data`, true); }
  }
  await close(s);
}

// 4-2. 다른 사이트(--same-as 주소)의 기본 자치구와 같은 값을 내는가.
//      표준 자료 네 파일만 든 사본(미리 계산한 요약 · 경로 · 행정동 경계가 없다)이 원본과 같은 입지 · 같은 숫자를 내는지 볼 때 쓴다.
async function sameAs(browser) {
  console.log('원본 사이트와 같은 값');
  const read = async (base, tag) => {
    const s = await open(browser, { tag, base });
    const out = await s.page.evaluate(() => {
      const app = window.__app, sc = app.scenario, d = app.district;
      const numbers = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number'));
      const out = { id: d.id, sizes: { residents: d.residents.length, stations: d.stations.length, candidates: d.candidates.length }, precomputed: sc.precomputedStrategies,
        optional: { summary: Boolean(d.summary), routes: Object.keys(d.routes ?? {}).length, dongs: Boolean(d.dongs), zones: Boolean(d.zones) }, plans: {} };
      for (const k of [3, 5, 10]) for (const plan of ['consensus', 'A', 'B', 'C']) out.plans[`${plan}:${k}`] = { ids: sc.planIds(plan, k), annual: numbers(sc.evaluatePlan(plan, k).annual) };
      sc.setK(5); sc.setPlan('consensus');
      out.interval = sc.result.interval;
      // 같은 자리에 핀 하나를 놓았을 때의 심사(후보 거점 세 곳에서 조금 비켜난 자리)
      out.pins = [40, 120, 200].map(i => d.candidates[i % d.candidates.length]).map(c => {
        sc.setPins([{ lon: c.lon + 0.0007, lat: c.lat + 0.0004 }]);
        const r = sc.reviews[0];
        return r ? { marks: r.marks, mediator: r.mediator.key, zone: Boolean(r.place.zone), solo: numbers(r.solo) } : null;
      });
      sc.clearPins(); sc.setPlan('consensus');
      return out;
    });
    await close(s);
    return out;
  };
  const mine = await read(BASE, 'same'), ref = await read(SAME_AS, 'same-ref');
  const near = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
  const sameNumbers = (a, b) => Object.keys(b).length > 0 && Object.keys(b).every(k => near(a?.[k], b[k]));
  const keys = Object.keys(ref.plans);
  info('same.districts_and_optional_files', { here: [mine.id, mine.optional, { precomputed: mine.precomputed }], reference: [ref.id, ref.optional, { precomputed: ref.precomputed }] });
  add('same.data_sizes', JSON.stringify(mine.sizes) === JSON.stringify(ref.sizes), { here: mine.sizes, reference: ref.sizes });
  // 합의안(설치 권고 순서)과 전략 A(주변 시설이 많은 순)는 순서까지, 전략 B · C는 탐색 결과라 고른 곳의 집합이 같으면 된다
  const ordered = k => /^(consensus|A):/.test(k);
  const sorted = ids => [...ids].sort().join();
  const sites = keys.filter(k => (ordered(k) ? mine.plans[k].ids.join() !== ref.plans[k].ids.join() : sorted(mine.plans[k].ids) !== sorted(ref.plans[k].ids)));
  const reordered = keys.filter(k => !ordered(k) && mine.plans[k].ids.join() !== ref.plans[k].ids.join());
  add('same.sites_of_four_plans_at_k_3_5_10', sites.length === 0, sites.length ? sites.map(k => ({ plan: k, here: mine.plans[k].ids, reference: ref.plans[k].ids })).slice(0, 3)
    : { plans: keys.length, computed_here: !mine.precomputed, stored_in_reference: ref.precomputed, same_sites_listed_in_another_order: reordered });
  const numbers = keys.filter(k => !sameNumbers(mine.plans[k].annual, ref.plans[k].annual));
  add('same.yearly_numbers_of_four_plans_at_k_3_5_10', numbers.length === 0, numbers.length ? numbers.slice(0, 4) : { plans: keys.length, values_each: Object.keys(ref.plans[keys[0]].annual).length });
  const spans = Object.keys(ref.interval).filter(k => !near(mine.interval?.[k]?.p2_5, ref.interval[k].p2_5) || !near(mine.interval?.[k]?.p97_5, ref.interval[k].p97_5));
  add('same.bootstrap_95_interval', Object.keys(ref.interval).length > 0 && spans.length === 0, spans.length ? spans : { measures: Object.keys(ref.interval).length });
  // 설치 제한 구역 자료는 선택 파일이라 한쪽에만 있을 수 있다. 그 구역 밖에 놓인 핀만 견준다.
  const pairs = ref.pins.map((r, i) => [mine.pins[i], r]).filter(([m, r]) => m && r && !r.zone && !m.zone);
  const pinDiff = pairs.filter(([m, r]) => JSON.stringify(m.marks) !== JSON.stringify(r.marks) || m.mediator !== r.mediator || !sameNumbers(m.solo, r.solo));
  add('same.pin_review_verdicts_and_numbers', pairs.length >= 1 && pinDiff.length === 0, pinDiff.length ? pinDiff.slice(0, 2).map(([m, r]) => ({ here: [m.marks, m.mediator], reference: [r.marks, r.mediator] })) : { pins_compared: pairs.length, marks: pairs.map(([m]) => Object.values(m.marks).join('')) });
}

// 5. 3D 생활세계(자산이 있는 구, 넓은 화면)
async function threeD(browser) {
  console.log('3D 생활세계');
  // WebGL2가 안 되는 기기: 전환 단추를 감추고 2D 지도로만 동작한다(주소에 view=3d가 있어도). 3D 자료도 받지 않는다.
  const f = await open(browser, { tag: '3d-no-webgl', width: 1440, height: 900, query: 'view=3d', init: NO_WEBGL });
  const flat = await f.page.evaluate(() => ({ switchHidden: document.getElementById('view-switch').hidden, view: window.__store.get().view, can3d: window.__app.can3d, residentsOnMap: document.querySelectorAll('#map2d .res').length, fatal: !document.getElementById('fatal').hidden }));
  const heavy = f.requests.filter(u => HEAVY_3D.test(u));
  add('3d.without_webgl2_stays_on_2d_map', flat.switchHidden && flat.view === '2d' && !flat.can3d && flat.residentsOnMap > 0 && !flat.fatal && heavy.length === 0, { ...flat, requests_3d: heavy.length });
  await close(f);

  const s = await open(browser, { tag: '3d', width: 1440, height: 900 });
  const page = s.page;
  const can = await page.evaluate(() => !document.getElementById('view-switch').hidden);
  if (!can) { info('3d.skipped_no_webgl', true); await close(s); return; }
  await tapOn(s, '#view-3d');
  let opened = true;
  try { await page.waitForFunction(() => window.__store.get().view === '3d' && Boolean(window.__app.host) && document.getElementById('world-status').hidden, null, { timeout: 120000 }); } catch { opened = false; }
  await settle(page, 1200);
  const v = await page.evaluate(() => ({ view: window.__store.get().view, canvas: !document.getElementById('world-canvas').hidden, pinBtn: getComputedStyle(document.getElementById('pin-mode')).display, candBtn: getComputedStyle(document.getElementById('candidates-toggle')).display, pressed: document.getElementById('view-3d').getAttribute('aria-pressed'), note: document.getElementById('stage-note').innerText.replace(/\s+/g, ' ') }));
  add('3d.opens_from_switch', opened && v.view === '3d' && v.canvas && v.pressed === 'true', v);
  add('3d.pin_tools_hidden_in_3d', v.pinBtn === 'none' && v.candBtn === 'none', { pin: v.pinBtn, candidates: v.candBtn });
  await snapshot(s, '3d');
  await shot(s, '3d');
  if (opened) await worldScenes(s);
  await tapOn(s, '#play'); await page.waitForTimeout(1500); await tapOn(s, '#play');
  await tapOn(s, '#policy-asis'); await settle(page, 400);
  const asis = await page.evaluate(() => document.getElementById('stage-note').innerText.replace(/\s+/g, ' '));
  await tapOn(s, '#policy-tobe'); await settle(page, 400);
  add('3d.before_after_works_in_3d', /^현재 운영 기준 · 기존 대여소/.test(asis), asis);
  await tapOn(s, '#pin-card [data-action="pin-mode"]'); await settle(page, 500);
  const back = await page.evaluate(() => ({ view: window.__store.get().view, pinMode: window.__store.get().pinMode }));
  add('3d.pin_mode_returns_to_2d_map', back.view === '2d' && back.pinMode, back);
  await page.keyboard.press('Escape');
  await snapshot(s, '3d-end');
  await close(s);

  // 주소에 view=3d와 주민을 넣어 열면 그 주민을 따라가는 3D로 시작한다(공유 링크)
  const lead = await (async () => { const t = await open(browser, { tag: '3d-probe', width: 1440, height: 900 }); const id = await t.page.evaluate(() => window.__app.scenario.days.riders[0]?.id ?? window.__app.district.residents[0].id); await close(t); return id; })();
  const u = await open(browser, { tag: '3d-url', width: 1440, height: 900, query: `view=3d&resident=${lead}` });
  let direct = true;
  try { await u.page.waitForFunction(() => window.__store.get().view === '3d' && Boolean(window.__app.host) && document.getElementById('world-status').hidden, null, { timeout: 120000 }); } catch { direct = false; }
  await settle(u.page, 600);
  const dv = await u.page.evaluate(() => ({ view: window.__store.get().view, selected: window.__store.get().selectedResident, camera: window.__app.host?.world.cameraMode ?? null, card: !document.getElementById('resident-card').hidden }));
  add('3d.opens_from_address_following_the_resident', direct && dv.view === '3d' && dv.selected === lead && dv.card, dv);
  await close(u);
}

// 5-2. 3D 생활세계의 장면: 방 안의 주민 → 걸어서 대여소 → 빌리기 → 주행 → 끌고 가 반납 → 도착, 대여소 자전거 수, 설치 전의 같은 주민
async function worldScenes(s) {
  const page = s.page;
  await page.waitForFunction(() => ['ready', 'skipped'].includes(window.__app.host?.indoor.state), null, { timeout: 120000 }).catch(() => {});
  await settle(page, 1500);
  info('3d.load_after_opening', loadOf(s));        // 3D를 연 뒤까지 받은 것(첫 화면 + 3D 장면 + 실내 기록)
  const metres = (p, q) => Math.hypot((p[0] - q[0]) * 88160, (p[1] - q[1]) * 111320);
  // 주민을 고르고 시각을 옮겨 따라가게 한 뒤, 그 주민이 어떻게 그려지는지 읽는다
  const at = async (id, time) => {
    await page.evaluate(([rid, t]) => {
      const a = window.__app;
      if (window.__store.get().selectedResident !== rid) window.__store.set({ selectedResident: rid });
      a.playback.setTime(t); a.host.view('follow', rid); a.playback.setTime(t);
    }, [id, time]);
    await page.waitForTimeout(700);
    return page.evaluate(rid => {
      const a = window.__app, actor = a.host.world.actors.find(x => x.id === rid);
      return { ...a.host.describe(rid), coordinate: actor.coordinate, carrying: Boolean(actor.carryingBicycle), time: a.playback.time };
    }, id);
  };
  const start = await page.evaluate(() => {
    const a = window.__app, sc = a.scenario, riders = sc.days.riders;
    // 걷기 → 따릉이 → 걷기 세 구간으로 가는 주민 가운데 확률이 가장 크게 오른 사람
    const shape = x => ({ id: x.id, dp: x.dp, home: x.homeStation, place: x.placeStation });
    const found = riders.find(x => a.days.tobe?.byResident.get(x.id)?.[0]?.segments.length === 3) ?? null;
    const lead = found ? shape(found) : null;
    const trip = lead ? a.days.tobe.byResident.get(lead.id)[0] : null;
    return {
      indoor: a.host.indoor, policy: window.__store.get().policy,
      riders: riders.map(shape), lead,
      segments: trip ? trip.segments.map(g => ({ mode: g.mode, start: g.start_time, end: g.end_time, wait: g.wait_minutes ?? 0, push: g.snap_distances_m?.[1] ?? 0 })) : [],
      departure: trip?.departure_time ?? null,
      stationsTobe: a.days.tobe?.stations.length ?? 0, stationsAsis: a.days.asis.stations.length, existing: a.district.stations.length, picked: sc.count,
      speeds: [...document.getElementById('play-speed').options].map(o => Number(o.value)),
    };
  });
  add('3d.indoor_record_attached', start.indoor?.state === 'ready', start.indoor);
  add('3d.riders_shown_by_display_rule', start.riders.length >= 3 && start.riders.length <= 12 && start.riders.every(r => r.home.id !== r.place.id), start.riders.map(r => [r.id, +(r.dp * 100).toFixed(1)]));
  add('3d.all_stations_stand', start.stationsAsis === start.existing && start.stationsTobe === start.existing + start.picked, { asis: start.stationsAsis, tobe: start.stationsTobe, new: start.picked });
  add('3d.speeds_1x_to_60x', [1, 10, 30, 60].every(v => start.speeds.includes(v)), start.speeds);

  const lead = start.lead, [walk, ride, egress] = start.segments;
  if (lead && start.segments.length === 3) {
    const home = await at(lead.id, start.departure - 2);
    await shot(s, '3d_home');
    add('3d.resident_is_a_person_inside_home', home.phase === 'home' && home.place === 'assigned' && home.place_kind === 'home' && home.body_visible && !home.marker, home);
    const card = await page.evaluate(() => { const c = document.getElementById('resident-card'); return { shown: !c.hidden, text: c.innerText.replace(/\s+/g, ' ').slice(0, 160) }; });
    add('3d.picked_resident_card_shown', card.shown && card.text.length > 20 && !/NaN|undefined/.test(card.text), card);

    const pickup = String(lead.home.id), dropoff = String(lead.place.id);
    // 대여소 자전거 수: 3D가 표시하는 값과, 하루 기록의 대여 · 반납 사건에서 따로 센 값
    const base = st => (st.isNew ? 12 : 6);          // 신규 12대, 기존 6대(표시용)
    const stock = () => page.evaluate(([p, d, baseP, baseD]) => {
      const a = window.__app, w = a.host.world, t = a.playback.time;
      const count = (id, n) => a.days.tobe.events.filter(e => String(e.station_id) === id && e.time_minutes <= t).reduce((m, e) => m + (e.event === 'shared_return' ? 1 : -1), n);
      return { pickup: w.inventory[p], dropoff: w.inventory[d], expectedPickup: count(p, baseP), expectedDropoff: count(d, baseD),
        pickupLabel: w.stationMeshes.get(p)?.userData.number, dropoffLabel: w.stationMeshes.get(d)?.userData.number, meshes: w.stationMeshes.size };
    }, [pickup, dropoff, base(lead.home), base(lead.place)]);
    const walking = await at(lead.id, (walk.start + walk.end) / 2);
    const before = await stock();
    add('3d.walks_to_the_station', walking.mode === 'walk' && walking.phase === 'moving' && walking.body_visible, walking);
    const renting = await at(lead.id, ride.start + ride.wait / 2);
    await shot(s, '3d_rent');
    const afterPickup = await stock();
    add('3d.rents_a_bike_at_the_station', renting.phase === 'waiting' && renting.mode === 'shared_bicycle' && renting.label === '따릉이를 빌리는 중' && renting.carrying && renting.body_visible
      && metres(renting.coordinate, [lead.home.lon, lead.home.lat]) < 1.5, { ...renting, to_station_m: +metres(renting.coordinate, [lead.home.lon, lead.home.lat]).toFixed(2) });
    const rideMid = ride.start + ride.wait + (ride.end - ride.start - ride.wait) / 2;
    const riding = await at(lead.id, rideMid);
    await shot(s, '3d_ride');
    add('3d.rides_the_shared_bike', riding.mode === 'shared_bicycle' && riding.phase === 'moving' && riding.carrying && riding.label === '따릉이 타는 중' && riding.body_visible, riding);
    if (ride.push > 0) {
      const pushing = await at(lead.id, ride.end - Math.min(0.03, ride.push / 75 / 2));
      add('3d.dismounts_and_pushes_to_the_dock', pushing.phase === 'access_walk' && pushing.carrying && pushing.label === '자전거를 끌고 이동' && metres(pushing.coordinate, [lead.place.lon, lead.place.lat]) < ride.push + 1, pushing);
    } else info('3d.no_push_segment_for_this_rider', true);
    const arrived = await at(lead.id, egress.end + 12);
    const afterReturn = await stock();
    add('3d.arrives_and_stays_as_a_person', arrived.phase === 'activity' && arrived.body_visible && !arrived.marker && (arrived.place === 'assigned' || arrived.open_air), arrived);
    const matches = x => x.pickup === x.expectedPickup && x.dropoff === x.expectedDropoff;
    add('3d.station_stock_follows_rent_and_return', matches(before) && matches(afterPickup) && matches(afterReturn) && afterPickup.pickup === before.pickup - 1 && afterReturn.dropoff === afterPickup.dropoff + 1, { before, afterPickup, afterReturn });
    const sign = (st, n) => (st.isNew ? `신규 ${n}대` : '따릉이');
    add('3d.station_signs', afterReturn.dropoffLabel === sign(lead.place, afterReturn.dropoff) && afterReturn.pickupLabel === sign(lead.home, afterReturn.pickup) && afterReturn.meshes === start.stationsTobe,
      { pickup: afterReturn.pickupLabel, dropoff: afterReturn.dropoffLabel, meshes: afterReturn.meshes });
    // 같은 주민, 같은 시각의 설치 전: 평소 수단으로 이동하고, 신규 대여소는 서 있지 않다
    await tapOn(s, '#policy-asis'); await settle(page, 300);
    const asis = await at(lead.id, rideMid);
    const asisMeshes = await page.evaluate(() => window.__app.host.world.stationMeshes.size);
    add('3d.same_resident_before_install_uses_usual_mode', asis.phase === 'moving' && asis.mode !== 'shared_bicycle' && asis.body_visible && asisMeshes === start.stationsAsis, { mode: asis.mode, meshes: asisMeshes });
    await tapOn(s, '#policy-tobe'); await settle(page, 300);
  } else add('3d.rider_trip_has_walk_ride_walk', false, { segments: start.segments.length, riders: start.riders.length });

  // 직장 안의 주민, 야외의 주민, 환승 지점의 주민
  const picks = await page.evaluate(() => {
    const a = window.__app, places = a.host.world.indoorView?.bundle.places ?? {};
    const mins = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
    const mid = r => (mins(r.depart) + mins(r.return_depart)) / 2 + 5;
    const of = test => { const r = a.district.residents.find(test); return r ? { id: r.id, t: mid(r) } : null; };
    return {
      indoor: of(r => r.purpose !== 'leisure' && ['inside', 'ambiguous_resolved'].includes(places[r.id])),
      openAir: of(r => places[r.id] === 'open_air'), gateway: of(r => places[r.id] === 'gateway'),
      counts: Object.values(places).reduce((o, v) => { const k = v.startsWith('snapped') ? 'snapped' : v; o[k] = (o[k] ?? 0) + 1; return o; }, {}),
    };
  });
  if (picks.indoor) {
    const work = await at(picks.indoor.id, picks.indoor.t);
    await shot(s, '3d_workplace');
    add('3d.resident_inside_workplace_room', work.phase === 'activity' && work.place === 'assigned' && Boolean(work.space) && work.place_kind !== 'home' && work.body_visible && !work.marker, work);
  } else add('3d.resident_inside_workplace_room', false, picks.counts);
  if (picks.openAir) {
    const park = await at(picks.openAir.id, picks.openAir.t);
    add('3d.open_air_resident_stands_as_person', park.phase === 'activity' && park.open_air && park.body_visible && !park.marker, park);
  } else add('3d.open_air_resident_stands_as_person', false, picks.counts);
  if (picks.gateway) {
    const gate = await at(picks.gateway.id, picks.gateway.t);
    add('3d.transit_gateway_is_not_drawn_as_person', gate.phase === 'activity' && !gate.open_air && !gate.space, gate);
  }
  info('3d.place_binding', picks.counts);

  // 재생: 60배에서 3초면 약 3분이 흐른다
  await page.selectOption('#play-speed', '60');
  const t0 = await page.evaluate(() => window.__app.playback.time);
  await tapOn(s, '#play'); await page.waitForTimeout(3000); await tapOn(s, '#play');
  const t1 = await page.evaluate(() => window.__app.playback.time);
  add('3d.plays_at_60x', t1 - t0 > 0.8 && t1 - t0 < 4.5, { advanced_min: +(t1 - t0).toFixed(2) });
  // 구 전체 보기: 주민은 표식으로 그린다
  await tapOn(s, '[data-world-view="overview"]'); await page.waitForTimeout(1500);
  const overview = await page.evaluate(() => { const w = window.__app.host.world; return { camera: w.cameraMode, markers: w.markerIds.length, calls: w.renderer.info.render.calls }; });
  await shot(s, '3d_overview');
  add('3d.overview_draws_residents_as_markers', overview.camera === 'overview' && overview.markers >= 60, overview);
  // 카드를 닫으면 고른 주민이 풀린다
  await page.evaluate(() => document.querySelector('#resident-card [data-card-close]')?.click());
  await settle(page, 150);
  const cleared = await page.evaluate(() => ({ selected: window.__store.get().selectedResident, cardHidden: document.getElementById('resident-card').hidden }));
  add('3d.closing_the_card_clears_the_pick', cleared.selected === null && cleared.cardHidden, cleared);
  await snapshot(s, '3d-scenes');
}

// 6. 화면 크기별 배치(겹침 · 가로 스크롤)
async function sizes(browser) {
  console.log('화면 크기별 배치');
  for (const [w, h, mobile] of [[360, 740, true], [390, 844, true], [412, 915, true], [768, 1024, true], [1024, 768, false], [1280, 720, false], [1920, 1080, false]]) {
    const s = await open(browser, { tag: `size-${w}`, width: w, height: h, mobile });
    const page = s.page;
    const res = [];
    for (const tab of ['compare', 'agents', 'overview']) {
      await tapOn(s, `#tab-${tab}`);
      await settle(page, 150);
      const lay = await layoutInfo(page);
      res.push({ tab, docScrollX: lay.docScrollX, panelScrollX: lay.panelScrollX, toolbarScrollX: lay.toolbarScrollX, overlaps: lay.overlaps, outside: lay.outside, tabStrip: lay.districtTabsScrollX });
    }
    // 핀이 있을 때(카드가 가장 넓어지는 상태)
    await tapOn(s, '#tab-compare');
    await tapOn(s, '#pin-mode');
    await settle(page, 150);
    const pts = await pickPoints(page, { inside: true, n: 2, minStationM: 150 });
    for (const p of pts) { await press(s, p); await settle(page, 250); }
    if (w <= 768) await tapOn(s, '#pin-done'); else await page.keyboard.press('Escape');
    await settle(page, 150);
    const lay = await layoutInfo(page);
    res.push({ tab: 'compare+pins', docScrollX: lay.docScrollX, panelScrollX: lay.panelScrollX, toolbarScrollX: lay.toolbarScrollX, overlaps: lay.overlaps, outside: lay.outside, tabStrip: lay.districtTabsScrollX });
    const wide = await page.evaluate(() => { const body = document.getElementById('panel-body'); return [...body.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > body.getBoundingClientRect().right + 1 && !el.closest('.table-scroll') && getComputedStyle(el).position !== 'absolute').slice(0, 4).map(el => `${el.tagName}.${String(el.className).split(' ')[0]}`); });
    const bad = res.filter(r => r.docScrollX > 0 || r.panelScrollX > 0 || r.toolbarScrollX > 0 || r.overlaps.length || r.outside.length);
    add(`size.${w}x${h}.no_horizontal_scroll_or_overlap`, bad.length === 0 && wide.length === 0, bad.length || wide.length ? { bad, wide } : { tabStrip: res[0].tabStrip });
    if (w <= 768) add(`size.${w}x${h}.district_tabs_fit_without_scrolling`, res.every(r => r.tabStrip <= 0), res.map(r => r.tabStrip));
    await shot(s, `size_${w}x${h}`);
    await close(s);
  }
}

// 7. 주소로 넘기는 상태
async function urlState(browser, everyDistrict) {
  console.log('주소 매개변수');
  const other = everyDistrict[everyDistrict.length - 1];        // 설정의 마지막 자치구
  const cases = [
    ['plan=C&k=10', st => st.plan === 'C' && st.k === 10 && st.siteDots === 10],
    ['policy=asis', st => st.policy === 'asis' && st.siteDots === 0 && /^현재 운영 기준/.test(st.note)],
    [`district=${other}&tab=agents`, st => st.district === other && st.tab === 'agents'],
    ['tab=overview&k=3', st => st.tab === 'overview' && st.k === 3 && st.siteDots === 3],
  ];
  for (const [query, test] of cases) {
    const s = await open(browser, { tag: `url:${query}`, query });
    const st = await state(s.page);
    add(`url.${query}`, test(st), { district: st.district, plan: st.plan, k: st.k, policy: st.policy, tab: st.tab, dots: st.siteDots });
    await close(s);
  }
}

// 7-2. LLM 연결(선택 기능). 실제 API는 부르지 않는다. 두 회사 주소로 가는 요청을 가로채 요청 형식 · 수치 지킴이 · 실패 처리를 본다.
async function llmConnection(browser) {
  console.log('LLM 연결(가짜 서버)');
  const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-expose-headers': '*' };
  const s = await open(browser, { tag: 'llm', expected: text => /api\.(anthropic|openai)\.com|status of 401/.test(text) });
  const page = s.page;
  const got = { anthropic: [], openai: [] };
  // 가짜 답: 받은 문장 앞에 표시를 붙여 돌려준다. tamper면 첫 발언에 없던 수를 끼워 넣는다(수치 지킴이가 걸러야 한다).
  const rewrite = (userJson, tamper) => {
    const input = JSON.parse(userJson);
    return JSON.stringify({ messages: input.messages.map((m, i) => ({ id: m.id, text: `[다듬음] ${m.base_text}${tamper && i === 0 ? ' 그리고 99999건이 더 있습니다.' : ''}` })) });
  };
  let anthropicMode = 'ok';
  await page.route('https://api.anthropic.com/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = JSON.parse(req.postData() || '{}');
    got.anthropic.push({ url: req.url(), headers: req.headers(), body });
    if (anthropicMode === '401') return route.fulfill({ status: 401, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: rewrite(body.messages[0].content, got.anthropic.length === 1) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 50 } }) });
  });
  await page.route('https://api.openai.com/**', async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const body = JSON.parse(req.postData() || '{}');
    got.openai.push({ url: req.url(), headers: req.headers(), body });
    return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ id: 'chatcmpl_test', model: body.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: rewrite(body.messages[1].content, false) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }) });
  });

  const logFacts = () => page.evaluate(() => {
    const q = sel => document.querySelectorAll(sel).length, run = document.getElementById('llm-run');
    let stored = 0;
    try { stored = localStorage.length + sessionStorage.length; } catch { /* 저장소가 막힌 곳이면 쓴 것도 없다 */ }
    return { messages: q('#log-body .msg'), tags: q('#log-body .llm-tag'), first: document.querySelector('#log-body .msg p')?.innerText.slice(0, 40) ?? '', status: document.getElementById('llm-status')?.innerText ?? '',
      run: run ? run.innerText.trim() : null, toggle: Boolean(document.getElementById('tl-llm')), consensus: JSON.stringify(window.__app.scenario.negotiation.consensus.ids),
      stored, cookie: document.cookie, keyInAddress: location.href.includes('test-key'), keyInPage: document.body.innerText.includes('test-key') };
  });
  const configure = async (provider, key) => {
    await tapOn(s, '#open-info');
    await tapOn(s, '[data-info-tab="llm"]');
    await page.check(`dialog[open] input[name="llm-provider"][value="${provider}"]`);
    if (provider !== 'none') await page.fill('dialog[open] #llm-key', key);
    const model = await page.inputValue('dialog[open] #llm-model');
    await tapOn(s, 'dialog[open] #llm-save');
    await settle(page, 120);
    const note = await page.evaluate(() => document.querySelector('dialog[open] #llm-note').innerText);
    await snapshot(s, `llm-${provider}`);
    await tapOn(s, 'dialog[open] [data-close]');
    await settle(page, 120);
    return { model, note };
  };
  const polish = async () => {
    await tapOn(s, '#llm-run');
    await page.waitForFunction(() => { const b = document.getElementById('llm-run'); return b && b.innerText.trim() !== '생성 멈추기'; }, null, { timeout: 30000 });
    await settle(page, 150);
    await snapshot(s, 'llm-run');
    return logFacts();
  };

  await tapOn(s, '#tab-agents');
  await settle(page, 200);
  await page.evaluate(() => { document.getElementById('log-fold').open = true; });
  await settle(page, 150);
  const zero = await logFacts();
  const outside = s.requests.filter(u => /api\.(anthropic|openai)\.com/.test(u)).length, sdk = s.requests.some(u => u.includes('/vendor/anthropic/'));
  add('llm.without_key_nothing_is_called_or_stored', outside === 0 && !sdk && zero.run === null && zero.tags === 0 && zero.messages >= 12 && zero.stored === 0 && zero.cookie === '',
    { api_calls: outside, sdk_loaded: sdk, run_button: zero.run, messages: zero.messages, stored: zero.stored });

  // Anthropic
  const a = await configure('anthropic', 'test-key-anthropic');
  add('llm.settings_default_model_and_connected_note', a.model === 'claude-opus-5-5' && /연결했습니다/.test(a.note), a);
  const a1 = await polish();
  const first = got.anthropic[0];
  add('llm.anthropic_request_shape', Boolean(first) && got.anthropic.length === 5 && first.url.includes('/v1/messages') && (first.headers['x-api-key'] === 'test-key-anthropic' || first.headers.authorization === 'Bearer test-key-anthropic')
    && Boolean(first.headers['anthropic-version']) && first.headers['anthropic-dangerous-direct-browser-access'] === 'true' && (first.headers['anthropic-beta'] || '').includes('server-side-fallback-2026-07-01')
    && first.body.model === 'claude-opus-5-5' && first.body.fallbacks === 'default' && first.body.max_tokens === 16000 && first.body.output_config?.effort === 'low' && first.body.output_config?.format?.type === 'json_schema'
    && !('temperature' in first.body) && !('thinking' in first.body) && typeof first.body.system === 'string',
    first ? { requests: got.anthropic.length, url: first.url.replace(/^https:\/\/api\.anthropic\.com/, ''), beta: first.headers['anthropic-beta'], version: first.headers['anthropic-version'], keys: Object.keys(first.body) } : null);
  add('llm.polished_text_shown_with_tag', a1.tags === a1.messages - 1 && a1.toggle && /LLM 문장 \d+건을 만들었습니다/.test(a1.status) && a1.run === 'LLM으로 다시 쓰기', { tags: a1.tags, messages: a1.messages, status: a1.status.slice(0, 90), run: a1.run });
  add('llm.number_guard_keeps_original_sentence', /수치가 달라진 1건/.test(a1.status) && !a1.first.startsWith('[다듬음]'), { first: a1.first, status: a1.status.slice(-40) });
  add('llm.does_not_change_sites_or_keep_key', a1.consensus === zero.consensus && a1.stored === 0 && a1.cookie === '' && !a1.keyInAddress && !a1.keyInPage, { same_sites: a1.consensus === zero.consensus, stored: a1.stored, key_in_address: a1.keyInAddress, key_in_page: a1.keyInPage });
  // 다듬은 문장 보기를 끄면 원래 문장으로 돌아온다
  await page.uncheck('#tl-llm');
  await settle(page, 120);
  const plain = await logFacts();
  await page.check('#tl-llm');
  await settle(page, 120);
  add('llm.toggle_shows_original_sentences', plain.tags === 0 && plain.messages === a1.messages && (await logFacts()).tags === a1.tags, { tags_off: plain.tags });
  await shot(s, 'llm_polished');

  // 키가 틀렸을 때: 알리고 원래 문장으로 남는다
  anthropicMode = '401';
  const a2 = await polish();
  add('llm.wrong_key_is_reported_and_original_text_stays', a2.tags === 0 && /API 키가 맞지 않습니다/.test(a2.status) && /원래 문장으로 보여 줍니다/.test(a2.status) && a2.messages === a1.messages, { status: a2.status.slice(0, 110) });
  anthropicMode = 'ok';

  // OpenAI
  const o = await configure('openai', 'test-key-openai');
  const o1 = await polish();
  const of = got.openai[0];
  add('llm.openai_request_shape', Boolean(of) && got.openai.length === 5 && of.url.endsWith('/v1/chat/completions') && of.headers.authorization === 'Bearer test-key-openai' && of.body.model === o.model && of.body.response_format?.type === 'json_object' && of.body.messages?.length === 2,
    of ? { requests: got.openai.length, model: of.body.model, keys: Object.keys(of.body) } : null);
  add('llm.openai_polished_text_shown', o1.tags === o1.messages && /LLM 문장 \d+건을 만들었습니다/.test(o1.status), { tags: o1.tags, messages: o1.messages });

  // K를 바꾸면 다듬은 문장은 버린다(그 협상의 문장이 아니므로)
  await tapOn(s, '#agents-summary [data-k="3"]');
  await page.waitForFunction(() => window.__app.scenario.k === 3, null, { timeout: 20000 });
  await settle(page, 300);
  const k3 = await logFacts();
  add('llm.changing_k_drops_polished_text', k3.tags === 0 && !k3.toggle && k3.status === '', { tags: k3.tags, status: k3.status });

  // 연결을 끄면 단추가 사라진다
  const off = await configure('none');
  const end = await logFacts();
  add('llm.turning_off_removes_the_button', end.run === null && end.tags === 0 && /연결을 껐습니다/.test(off.note), { run: end.run, note: off.note });
  await close(s);
}

// 8. 금지 문구
function phrases() {
  console.log('금지 문구');
  const texts = [...seen.entries()];
  const hits = [];
  let storeNames = 0;
  for (const [text, where] of texts) {
    storeNames += (text.match(STORE_NAME) ?? []).length;
    for (const [label, re] of FORBIDDEN) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        hits.push({ label, match: m[0], where, around: text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30) });
        if (hits.length > 400) break;
      }
    }
  }
  const byLabel = {};
  for (const h of hits) (byLabel[h.label] ??= []).push(h);
  for (const [label] of FORBIDDEN) add(`phrases.${label}`, !byLabel[label], byLabel[label]?.slice(0, 5).map(h => `${h.where}: …${h.around}…`));
  const chars = texts.reduce((n, [t]) => n + t.length, 0);
  info('phrases.checked', { strings: texts.length, characters: chars, convenience_store_names_not_counted: storeNames });
  return { strings: texts.length, characters: chars, hits: hits.length, storeNames };
}

// 8-2. 배포 폴더의 소스에 든 글자(화면에 아직 한 번도 안 나온 오류 문구 등)도 본다. 주석은 뺀다.
function sourceStrings() {
  const roots = ['app/index.html', 'app/js', 'app/data/app-config.json'];
  const files = [];
  const walk = p => { const st = fs.statSync(p); if (st.isDirectory()) { for (const f of fs.readdirSync(p)) walk(path.join(p, f)); } else if (/\.(js|html|json)$/.test(p)) files.push(p); };
  for (const r of roots) { const p = path.join(REPO, r); if (fs.existsSync(p)) walk(p); }
  const strict = FORBIDDEN.filter(([label]) => !['깨진 값', '검증 로그', '대조 · 오차 문구', '개발 단계 표기', '과학적 표기 오차(예: 2.8e-17)', '지시문 · 프롬프트'].includes(label));
  const hits = [];
  for (const file of files) {
    let code = fs.readFileSync(file, 'utf-8');
    if (file.endsWith('.js')) code = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1');
    else if (file.endsWith('.html')) code = code.replace(/<!--[\s\S]*?-->/g, '');
    for (const [label, re] of strict) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(code))) hits.push({ file: path.relative(REPO, file), label, around: code.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ') });
    }
  }
  add('phrases.source_strings_outside_comments', hits.length === 0, hits.slice(0, 6));
  info('phrases.source_files_checked', files.length);
}

// ---------------------------------------------------------------------------------------------------
(async () => {
  const started = Date.now();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let districts = [];
  try {
    const probe = await open(browser, { tag: 'probe' });
    const everyDistrict = await probe.page.evaluate(() => window.__app.config.districts.map(d => d.id));
    await close(probe);
    districts = ONLY_DISTRICTS ? everyDistrict.filter(d => ONLY_DISTRICTS.includes(d)) : everyDistrict;

    const unknown = [...SKIP, ...(ONLY ?? [])].filter(k => !SECTIONS.includes(k));
    if (unknown.length) throw new Error(`모르는 구간 이름: ${unknown.join(', ')} (쓸 수 있는 이름: ${SECTIONS.join(', ')})`);
    if (!districts.length) throw new Error(`점검할 자치구가 없다(--districts ${arg('districts') ?? ''})`);

    if (runs('first')) await firstScreen(browser);
    if (runs('dialogs')) await dialogs(browser);
    for (const mobile of runs('flow') ? [false, true] : []) {
      const s = await open(browser, { tag: mobile ? 'mobile' : 'desktop', mobile });
      for (const id of districts) {
        try { await districtFlow(s, id); } catch (error) { add(`${mobile ? 'm' : 'd'}.${id}.flow_completed`, false, error.message.split('\n')[0].slice(0, 300)); await shot(s, `error_${mobile ? 'm' : 'd'}_${id}`); }
      }
      // 처음 자치구로 돌아와도 멀쩡한가
      try { await switchDistrict(s, districts[0]); const st = await state(s.page); add(`${mobile ? 'm' : 'd'}.return_to_first_district`, st.district === districts[0] && st.plan === 'consensus' && st.siteDots === st.k && st.pins === 0, { district: st.district, plan: st.plan, dots: st.siteDots, pins: st.pins }); } catch (error) { add(`${mobile ? 'm' : 'd'}.return_to_first_district`, false, error.message.slice(0, 200)); }
      await close(s);
    }
    if (runs('parity')) await parity(browser, districts);
    if (SAME_AS) await sameAs(browser);
    if (runs('3d')) await threeD(browser);
    if (runs('sizes')) await sizes(browser);
    if (runs('url')) await urlState(browser, everyDistrict);
    if (runs('llm')) await llmConnection(browser);
  } finally {
    await browser.close();
  }
  const ph = phrases();
  sourceStrings();
  add('all.no_console_or_page_errors', problems.length === 0, problems.slice(0, 8));

  const real = checks.filter(c => !c.id.startsWith('info.'));
  const failed = real.filter(c => !c.ok);
  const failedRequests = problems.filter(x => x.kind === 'http' || x.kind === 'requestfailed').map(x => x.text);
  const report = { url: BASE, passed: failed.length === 0, checks_total: real.length, checks_failed: failed.length, districts, sections: SECTIONS.filter(runs), phrases: ph,
    pages_opened: totals.pages, requests_total: totals.requests, failed_requests: failedRequests, seconds: Math.round((Date.now() - started) / 1000), timings_ms: timings, problems, checks };
  if (OUT) { fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(report, null, 1) + '\n'); }
  console.log(`\n화면 전수 점검: ${real.length - failed.length}/${real.length} 통과 · 자치구 ${districts.length}곳 · 글자 ${ph.strings.toLocaleString('ko-KR')}개 검사 · ${report.seconds}초`);
  if (failed.length) { console.log('실패: ' + failed.map(c => c.id).join(', ')); process.exitCode = 1; }
})().catch(error => { console.error(error); process.exit(1); });
