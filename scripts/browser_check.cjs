#!/usr/bin/env node
/* 실제 브라우저(헤드리스 크롬)로 화면을 열어 확인한다. 보통은 scripts/verify_phase*.py가 서버를 띄운 뒤 이 파일을 부른다.

   node scripts/browser_check.cjs --url http://127.0.0.1:8000/my-repo/ --phase 1 --out reports/browser_phase1.json [--only 3]

   필요: Node 18 이상, playwright(npm i -D playwright && npx playwright install chromium)
   외부 주소(지도 타일 등)는 막고 같은 서버의 요청만 본다. 타일이 없어도 화면이 떠야 한다.
*/
const fs = require('fs');
const path = require('path');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const URL_BASE = arg('url');
const PHASE = Number(arg('phase', '1'));
const OUT = arg('out', '');
const SHOTS = arg('shots', '');
const URL_STANDARD = arg('url2', '');      // 3D 자산 없이 표준 자료 네 파일만 든 사본 사이트(Phase 5 점검용)
const ONLY = arg('only', '').split(',').map(Number).filter(Boolean);     // 일부 Phase의 점검만 돌릴 때: --only 3 또는 --only 1,4
const wants = n => PHASE >= n && (!ONLY.length || ONLY.includes(n));
if (!URL_BASE) { console.error('--url 이 필요하다'); process.exit(2); }

const REMOVED_IDS = ['world-spacek-provenance', 'world-kolon-provenance', 'world-roof-provenance', 'register-building-inspection',
  'measure-performance', 'render-path-start', 'fixed-input-start', 'short-pipeline-start', 'frame-delivery-start',
  'scene-resource-report', 'world-display-quality', 'world-landmark-note', 'config-form', 'station-layout-editor-host'];
const REMOVED_TEXT = ['스페이스K', '코오롱', '건축물대장', '옥상', '성능 확인', '프레임 전달', '렌더 경로', '외관 검사', '원자료 건물 검사'];
const HEAVY = ['/world3d/', '/vendor/three/', '/data/world/', '/assets/'];
const TOTALS = { pages: 0, requests: 0, failed: [] };      // 열어 본 모든 화면의 같은 서버 요청 합계(4xx·5xx를 따로 모은다)

async function openPage(browser, { width, height, mobile = false, noWebgl2 = false, query = '', base = URL_BASE }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await context.newPage();
  const log = { requests: [], errors: [], external: [] };
  if (noWebgl2) {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : original.call(this, type, ...rest); };
    });
  }
  const origin = new URL(base).origin;
  await page.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    log.external.push(new URL(u).host);
    return route.abort();
  });
  TOTALS.pages += 1;
  page.on('response', r => {
    if (!r.url().startsWith(origin)) return;
    const row = { path: decodeURIComponent(new URL(r.url()).pathname), status: r.status(), bytes: Number(r.headers()['content-length'] || 0) };
    log.requests.push(row);
    TOTALS.requests += 1;
    if (row.status >= 400) TOTALS.failed.push(`${row.status} ${row.path}`);
  });
  page.on('pageerror', e => log.errors.push(String(e.stack || e).slice(0, 500)));
  page.on('console', m => { if (m.type() === 'error' && !/net::ERR_FAILED|Failed to load resource/.test(m.text())) log.errors.push('console: ' + m.text().slice(0, 300)); });
  await page.addInitScript(w => { window.__expectedWidth = w; }, width);
  await page.goto(base + query, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true' || !document.getElementById('fatal').hidden, null, { timeout: 60000 }).catch(() => {});
  return { context, page, log };
}

const basePath = new URL(URL_BASE).pathname;
function requestFacts(log) {
  return {
    count: log.requests.length,
    megabytes: Number((log.requests.reduce((s, r) => s + r.bytes, 0) / 1e6).toFixed(2)),
    failed: log.requests.filter(r => r.status >= 400).map(r => `${r.status} ${r.path}`),
    outside_base: log.requests.filter(r => !r.path.startsWith(basePath)).map(r => r.path),
    heavy_3d: log.requests.filter(r => HEAVY.some(h => r.path.includes(h))).length,
    external_hosts: [...new Set(log.external)],
  };
}

async function pageFacts(page) {
  return page.evaluate(({ ids, words }) => {
    const text = document.body.innerText;
    return {
      ready: document.documentElement.dataset.ready === 'true',
      fatal: document.getElementById('fatal').hidden ? null : document.getElementById('fatal').textContent,
      can3d: Boolean(window.__app?.can3d), host: Boolean(window.__app?.host),
      view3d_pressed: document.getElementById('view-3d').getAttribute('aria-pressed') === 'true',
      view3d_display: getComputedStyle(document.getElementById('view-3d')).display,
      overflow_x: Math.max(document.documentElement.scrollWidth, window.innerWidth) - (window.__expectedWidth ?? window.innerWidth),
      clock: document.getElementById('clock').value,
      note: document.getElementById('stage-note').textContent,
      removed_ids_present: ids.filter(id => document.getElementById(id)),
      removed_text_present: words.filter(w => text.includes(w)),
      map_visible: getComputedStyle(document.getElementById('map2d')).visibility === 'visible',
      canvas_hidden: document.getElementById('world-canvas').hidden,
      tabs: [...document.querySelectorAll('.panel-tabs button')].map(b => b.textContent),
      districts: [...document.querySelectorAll('#district-tabs button')].map(b => b.textContent),
    };
  }, { ids: REMOVED_IDS, words: REMOVED_TEXT });
}

const checks = [];
const check = (id, ok, detail) => { checks.push({ id, ok: Boolean(ok), detail }); console.log(`${ok ? '통과' : '실패'}  ${id}${ok ? '' : '  ' + JSON.stringify(detail)}`); };

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name + '.png') });
}

async function phase1(browser) {
  // 데스크톱: 3D 자동 준비 → 재생 → 따라가기 → 2D 전환
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900 });
    await page.waitForFunction(() => window.__app?.host, null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(1500);
    let f = await pageFacts(page);
    await shot(page, 'p1_desktop_3d');
    check('desktop.ready', f.ready && !f.fatal, f.fatal);
    check('desktop.3d_started', f.host && f.view3d_pressed && !f.canvas_hidden, { host: f.host, pressed: f.view3d_pressed, note: f.note });
    const actors = await page.evaluate(() => window.__app.host?.world.actors.length ?? 0);
    check('desktop.3d_residents_100', actors === 100, { actors });
    const before = f.clock;
    await page.click('#play'); await page.waitForTimeout(3500); await page.click('#play');
    f = await pageFacts(page);
    check('desktop.playback_advances', f.clock !== before, { before, after: f.clock });
    await page.click('[data-world-view=follow]'); await page.waitForTimeout(2500);
    await shot(page, 'p1_desktop_follow');
    await page.click('[data-world-view=overview]'); await page.waitForTimeout(1200);
    await page.click('#view-2d'); await page.waitForTimeout(1200);
    f = await pageFacts(page);
    await shot(page, 'p1_desktop_2d');
    check('desktop.switch_to_2d', f.map_visible && f.canvas_hidden && !f.view3d_pressed, f);
    await page.click('#view-3d'); await page.waitForTimeout(1500);
    f = await pageFacts(page);
    check('desktop.switch_back_to_3d', f.view3d_pressed && !f.canvas_hidden, f);
    const r = requestFacts(log);
    check('desktop.no_failed_requests', r.failed.length === 0, r.failed);
    check('desktop.no_request_outside_base', r.outside_base.length === 0, r.outside_base);
    check('desktop.no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    check('desktop.removed_ui_absent', f.removed_ids_present.length === 0 && f.removed_text_present.length === 0, { ids: f.removed_ids_present, text: f.removed_text_present });
    checks.push({ id: 'info.desktop_requests', ok: true, detail: { count: r.count, megabytes: r.megabytes, external_hosts: r.external_hosts } });
    await context.close();
  }
  // 모바일: 2D만, 3D 자산 요청 0, 가로 넘침 0
  {
    const { context, page, log } = await openPage(browser, { width: 390, height: 844, mobile: true });
    await page.waitForTimeout(2500);
    let f = await pageFacts(page);
    await shot(page, 'p1_mobile');
    const r = requestFacts(log);
    check('mobile.ready', f.ready && !f.fatal, f.fatal);
    check('mobile.no_3d_assets_requested', r.heavy_3d === 0, { heavy: r.heavy_3d });
    check('mobile.3d_button_hidden', f.view3d_display === 'none' && !f.can3d, { display: f.view3d_display, can3d: f.can3d });
    check('mobile.no_horizontal_overflow', f.overflow_x <= 0, { overflow_x: f.overflow_x });
    const before = f.clock;
    await page.click('#play'); await page.waitForTimeout(2500); await page.click('#play');
    f = await pageFacts(page);
    check('mobile.playback_advances', f.clock !== before, { before, after: f.clock });
    check('mobile.no_failed_requests', r.failed.length === 0 && r.outside_base.length === 0, { failed: r.failed, outside: r.outside_base });
    check('mobile.no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    check('mobile.light_payload_under_2mb', r.megabytes < 2, { megabytes: r.megabytes });
    // 좁은 폭에서도 넘침이 없는지
    for (const width of [320, 360, 414, 768]) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(400);
      const o = await page.evaluate(w => Math.max(document.documentElement.scrollWidth, window.innerWidth) - w, width);
      check(`mobile.no_overflow_at_${width}px`, o <= 0, { overflow_x: o });
    }
    checks.push({ id: 'info.mobile_requests', ok: true, detail: { count: r.count, megabytes: r.megabytes } });
    await context.close();
  }
  // WebGL2가 없는 데스크톱: 2D로 내려오고 안내가 뜬다
  {
    const { context, page, log } = await openPage(browser, { width: 1280, height: 800, noWebgl2: true });
    await page.waitForTimeout(2500);
    const f = await pageFacts(page);
    const r = requestFacts(log);
    check('no_webgl2.falls_back_to_2d', f.ready && !f.can3d && f.map_visible && r.heavy_3d === 0, { can3d: f.can3d, heavy: r.heavy_3d });
    check('no_webgl2.shows_notice', /WebGL2/.test(f.note), { note: f.note });
    check('no_webgl2.no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
}

(async () => {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (error) {
    console.error('playwright를 찾지 못했다: npm i -D playwright && npx playwright install chromium');
    process.exit(3);
  }
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  try {
    if (wants(1)) await phase1(browser);
    const extra = path.join(__dirname, 'browser_check_extra.cjs');   // Phase 2 이후의 점검
    if (PHASE >= 2 && fs.existsSync(extra)) await require(extra)({ browser, openPage, pageFacts, requestFacts, check, checks, shot, wants, urlBase: URL_BASE, urlStandard: URL_STANDARD });
  } finally {
    await browser.close();
  }
  const failed = checks.filter(c => !c.ok);
  const report = { url: URL_BASE, phase: PHASE, only: ONLY, passed: failed.length === 0, total: checks.filter(c => !c.id.startsWith('info.')).length, failed: failed.length,
    pages_opened: TOTALS.pages, requests_total: TOTALS.requests, failed_requests: TOTALS.failed, checks };
  if (OUT) { fs.mkdirSync(path.dirname(OUT), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(report, null, 1) + '\n'); }
  console.log(`브라우저 점검: ${report.total - report.failed}/${report.total} 통과`);
  process.exit(failed.length ? 1 : 0);
})().catch(error => { console.error(error); process.exit(1); });
