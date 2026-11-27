/* Phase 2 이후의 브라우저 점검. browser_check.cjs가 불러 쓴다. */
module.exports = async function extra({ browser, openPage, pageFacts, requestFacts, check, checks, shot, wants, urlBase, urlStandard }) {
  const args = { browser, openPage, pageFacts, requestFacts, check, checks, shot, urlBase, urlStandard };
  if (wants(2)) await phase2(args);
  if (wants(3)) await require('./browser_check_phase3.cjs')(args);
  if (wants(4)) await require('./browser_check_phase4.cjs')(args);
  if (wants(5)) await require('./browser_check_phase5.cjs')(args);
  if (wants(6)) await require('./browser_check_phase6.cjs')(args);
};

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

async function phase2({ browser, openPage, pageFacts, requestFacts, check, checks, shot }) {
  // 데스크톱 2D: 비교 탭의 수치·토글·K·지도 클릭
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?view=2d&strategy=C&k=10&tab=compare' });
    await page.waitForTimeout(1200);
    const s = await page.evaluate(() => {
      const sc = window.__app.scenario, ref = window.__app.district.summary.reference_metrics['10'].C;
      return {
        tab: window.__app.panels.active, ids: sc.ids.length, source: sc.source,
        er: sc.result.annual.er_official_direct_t, ref_er: ref.er_official_direct_t, trips: sc.result.annual.delta_trips_per_year, ref_trips: ref.delta_trips_per_year,
        interval: sc.result.interval, self: sc.selfTest(),
        text: document.getElementById('panel-compare').innerText, charts: document.querySelectorAll('#panel-compare svg.chart').length,
      };
    });
    await shot(page, 'p2_desktop_compare');
    check('p2.compare_tab_is_default', s.tab === 'compare', s.tab);
    check('p2.strategy_c_k10_from_address', s.ids === 10 && s.source.key === 'C', s.source);
    check('p2.matches_python_reference', near(s.er, s.ref_er) && near(s.trips, s.ref_trips), { er: s.er, ref: s.ref_er });
    check('p2.engine_selftest_in_browser', s.self.passed, s.self);
    check('p2.four_metrics_shown', ['① 추가 이용량', '② 승용차 대체 비중', '③ 순 탄소감축', '④ 손익분기'].every(t => s.text.includes(t)), null);
    check('p2.bootstrap_interval_shown', (s.text.match(/95% 구간/g) || []).length >= 3 && s.interval.er_official_direct_t.p2_5 < s.er && s.er < s.interval.er_official_direct_t.p97_5, s.interval.er_official_direct_t);
    check('p2.charts_rendered', s.charts >= 2, { charts: s.charts });
    checks.push({ id: 'info.p2_headline', ok: true, detail: { er_official_direct_t: s.er, trips: s.trips, ci_er: s.interval.er_official_direct_t, ci_trips: s.interval.delta_trips_per_year } });

    // 기준 토글
    const statEr = () => page.evaluate(() => document.querySelectorAll('#panel-compare .stats .stat b')[2].textContent);
    const before = await statEr();
    await page.click('[data-basis=survey]'); await page.waitForTimeout(300);
    const survey = await statEr();
    await page.click('[data-boundary=lca]'); await page.waitForTimeout(300);
    const lca = await statEr();
    const want = await page.evaluate(() => { const a = window.__app.scenario.result.annual; return { survey: a.er_official_survey_t, lca: a.er_lca_survey_t }; });
    check('p2.toggle_survey_basis', survey !== before && survey.includes(Math.abs(want.survey).toFixed(1)), { before, survey, want: want.survey });
    check('p2.toggle_lca_boundary', lca !== survey && lca.includes(Math.abs(want.lca).toFixed(1)) && lca.includes('−') === (want.lca < 0), { lca, want: want.lca });
    await page.click('[data-basis=direct]'); await page.click('[data-boundary=official]'); await page.waitForTimeout(200);

    // 전략·K 바꾸기
    await page.click('[data-plan=B]'); await page.waitForTimeout(300);
    await page.$eval('#k-range', el => { el.value = '5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(300);
    const k5 = await page.evaluate(() => { const sc = window.__app.scenario; return { ids: sc.ids, want: window.__app.district.summary.strategies.B['5'], src: sc.source }; });
    check('p2.strategy_and_k_selection', k5.src.key === 'B' && k5.src.k === 5 && JSON.stringify(k5.ids) === JSON.stringify(k5.want), k5.src);

    // 지도에서 후보지를 직접 눌러 넣고 빼기
    const pt = await page.evaluate(() => {
      const app = window.__app, c = app.district.candidates.find(x => !app.scenario.ids.includes(x.id));
      app.map.map.setView([c.lat, c.lon], 16, { animate: false });
      const p = app.map.map.latLngToContainerPoint([c.lat, c.lon]), box = document.getElementById('map2d').getBoundingClientRect();
      return { id: c.id, x: box.left + p.x, y: box.top + p.y, n: app.scenario.ids.length };
    });
    await page.waitForTimeout(500);
    await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(400);
    const afterAdd = await page.evaluate(() => ({ ids: window.__app.scenario.ids, src: window.__app.scenario.source.type }));
    check('p2.map_click_adds_candidate', afterAdd.ids.includes(pt.id) && afterAdd.ids.length === pt.n + 1 && afterAdd.src === 'custom', { n: afterAdd.ids.length, src: afterAdd.src });
    await page.mouse.click(pt.x, pt.y); await page.waitForTimeout(400);
    const afterRemove = await page.evaluate(() => window.__app.scenario.ids);
    check('p2.map_click_removes_candidate', !afterRemove.includes(pt.id) && afterRemove.length === pt.n, { n: afterRemove.length });

    // 계산 시간(부트스트랩 1,000회 포함)
    const ms = await page.evaluate(() => {
      const sc = window.__app.scenario, ids = window.__app.district.summary.strategies.C['10'], times = [];
      for (let i = 0; i < 20; i++) { const t = performance.now(); sc.engine.evaluate(ids); times.push(performance.now() - t); }
      return times.sort((a, b) => a - b)[10];
    });
    check('p2.evaluation_under_100ms', ms < 100, { median_ms: Number(ms.toFixed(2)) });

    // 설치 전(신규 0곳)
    await page.click('[data-plan=clear]'); await page.waitForTimeout(300);
    const cleared = await page.evaluate(() => ({ ids: window.__app.scenario.ids.length, policy: document.getElementById('policy-asis').getAttribute('aria-pressed'), tobeDisabled: document.getElementById('policy-tobe').disabled }));
    check('p2.clear_returns_to_asis', cleared.ids === 0 && cleared.policy === 'true' && cleared.tobeDisabled, cleared);

    // 주민·모형 탭
    await page.click('[data-plan=C]'); await page.waitForTimeout(200); await page.click('#tab-model'); await page.waitForTimeout(300);
    const model = await page.evaluate(() => document.getElementById('panel-model').innerText);
    await shot(page, 'p2_desktop_model');
    check('p2.model_tab_states_formula_not_llm', model.includes('LLM이 아니라 수식 모형') && model.includes('확인됨') && model.includes('1.84'), null);
    const r = requestFacts(log);
    check('p2.no_failed_requests', r.failed.length === 0 && r.outside_base.length === 0, r.failed);
    check('p2.no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    check('p2.no_pyodide_or_legacy_engine_requests', !log.requests.some(q => /pyodide|engine_bundle|choice_model|emissions\.json|\.py$/.test(q.path)), null);
    await context.close();
  }
  // 데스크톱 3D: 설치 후 화면에 신규 대여소와 따릉이 이동 예시가 들어간다
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?resident=GS039&t=15:44&strategy=C&k=10' });
    await page.waitForFunction(() => window.__app?.host, null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const s = await page.evaluate(() => {
      const app = window.__app, day = app.days.tobe;
      const actor = app.host?.world.actors.find(a => a.id === 'GS039');
      return { host: Boolean(app.host), newStations: day?.stations.filter(x => x.is_new).length, riders: [...(day?.riders ?? [])], mode: actor?.mode, meshes: app.host?.world.stationMeshes?.size };
    });
    await page.click('[data-world-view=follow]'); await page.waitForTimeout(2500);
    await shot(page, 'p2_desktop_3d_tobe');
    check('p2.3d_tobe_new_stations', s.host && s.newStations === 10 && s.meshes >= 10, s);
    check('p2.3d_tobe_example_rider_on_shared_bike', s.riders.includes('GS039') && (s.mode === 'shared_bicycle' || s.mode === 'walk'), { riders: s.riders, mode: s.mode });
    await page.click('#policy-asis'); await page.waitForTimeout(1500);
    const asis = await page.evaluate(() => window.__app.host.world.actors.find(a => a.id === 'GS039')?.mode);
    check('p2.3d_asis_shows_baseline_mode', asis === 'car', { mode: asis });
    check('p2.3d_no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
  // 모바일: 비교 탭이 넘치지 않고 차트가 보인다
  {
    const { context, page, log } = await openPage(browser, { width: 390, height: 844, mobile: true, query: '?strategy=C&k=10' });
    await page.waitForTimeout(1500);
    const f = await pageFacts(page);
    const charts = await page.evaluate(() => document.querySelectorAll('#panel-compare svg.chart').length);
    await page.evaluate(() => window.scrollTo(0, 900)); await page.waitForTimeout(300);
    await shot(page, 'p2_mobile_compare');
    check('p2.mobile_no_horizontal_overflow', f.overflow_x <= 0, { overflow_x: f.overflow_x });
    check('p2.mobile_compare_charts', charts >= 2 && requestFacts(log).heavy_3d === 0, { charts });
    check('p2.mobile_no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
}
