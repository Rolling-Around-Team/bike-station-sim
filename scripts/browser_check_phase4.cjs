/* Phase 4 브라우저 점검: 자치구 탭 4개, 상태별 화면(실제·샘플·준비 중), 설정으로 이름 바꾸기, 자치구별 모바일 화면. */
module.exports = async function phase4({ browser, openPage, pageFacts, requestFacts, check, checks, shot }) {
  const districtFacts = page => page.evaluate(() => {
    const app = window.__app, d = app.district, banner = document.getElementById('district-banner');
    return {
      id: d.id, name: d.name, status: d.status, ready: d.ready, sample: d.sample,
      banner: banner.hidden ? '' : banner.textContent, tabs: [...document.querySelectorAll('.panel-tabs button')].map(b => b.textContent), active: app.panels.active,
      selectedTab: document.querySelector('#district-tabs button[aria-selected="true"]')?.dataset.district,
      boundaryDrawn: Boolean(app.map) && document.querySelectorAll('#map2d canvas').length > 0,
      residents: d.residents.length, stations: d.stations.length, candidates: d.candidates.length,
      source: app.scenario && app.features ? app.scenario.source : null, consensus: app.features ? app.negotiation.result.consensus.ids.length : null,
      selected: app.features ? app.scenario.ids.length : 0, view3dDisabled: document.getElementById('view-3d').disabled, tobeDisabled: document.getElementById('policy-tobe').disabled,
      residentSelectDisabled: document.getElementById('resident-select').disabled, url: location.search, fatal: document.getElementById('fatal').hidden ? null : document.getElementById('fatal').textContent,
      stat: document.querySelector('#panel-compare .stats .stat b')?.textContent ?? null, messages: document.querySelectorAll('#panel-agents .msg').length,
    };
  });
  const goTo = async (page, id) => {
    await page.click(`#district-tabs button[data-district="${id}"]`);
    await page.waitForFunction(want => window.__app.district?.id === want && document.querySelector('#district-tabs button[aria-selected="true"]')?.dataset.district === want, id, { timeout: 30000 });
    await page.waitForTimeout(700);
  };
  // 화면에서 잘린 글자가 없는지: 가로로 넘치는데 스크롤도 안 되는 요소를 찾는다
  const clipped = page => page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.top, #district-tabs button, .district-banner, .stage-toolbar, .playbar, .stat, .stat b, .chips button, .card h3, .agent-card, .plan-row, .bubble p, .seg-btn, .k-row')) {
      const st = getComputedStyle(el);
      if (st.display === 'none' || el.closest('[hidden]') || !el.getClientRects().length) continue;
      if (el.scrollWidth > el.clientWidth + 2 && !['auto', 'scroll'].includes(st.overflowX)) out.push(`${el.tagName.toLowerCase()}.${el.className || el.id}`.slice(0, 60));
      const r = el.getBoundingClientRect();
      if (r.right > (window.__expectedWidth ?? innerWidth) + 1 && !el.closest('.table-scroll, .panel-tabs')) out.push(`오른쪽 밖: ${el.tagName.toLowerCase()}.${el.className || el.id}`.slice(0, 60));
    }
    return [...new Set(out)];
  });

  // ---------- 데스크톱: 탭 4개와 상태별 화면 ----------
  let config;
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?view=2d' });
    await page.waitForTimeout(800);
    config = await page.evaluate(async () => (await fetch(new URL('data/app-config.json', document.baseURI))).json());
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#district-tabs button')].map(b => ({ id: b.dataset.district, text: b.childNodes[0].textContent, badge: b.querySelector('small')?.textContent ?? '' })));
    const badgeOf = st => (st === 'ready' ? '' : st === 'sample' ? '샘플' : '준비 중');
    check('p4.four_district_tabs', tabs.length === 4 && config.districts.length === 4, tabs.map(t => t.text + (t.badge ? `(${t.badge})` : '')));
    check('p4.tab_names_and_badges_from_config', tabs.every((t, i) => t.id === config.districts[i].id && t.text === config.districts[i].name && t.badge === badgeOf(config.districts[i].status)), config.districts.map(d => `${d.name}:${d.status}`));
    const statuses = config.districts.map(d => d.status);
    check('p4.first_district_ready_and_states_valid', statuses[0] === 'ready' && statuses.every(s => ['ready', 'sample', 'pending'].includes(s)), statuses);

    const seen = {};
    seen[config.districts[0].id] = await districtFacts(page);
    for (const d of config.districts.slice(1)) {
      await goTo(page, d.id);
      seen[d.id] = await districtFacts(page);
      await shot(page, `p4_desktop_${d.id}`);
      if (d.status !== 'pending') {
        // 견본이든 실제 자료든 자료가 있는 구에서는 같은 조작이 된다: 전략 B, 협상 탭
        await page.click('#tab-compare'); await page.waitForTimeout(200);
        await page.click('#plan-chips [data-plan=B]'); await page.waitForTimeout(500);
        const b = await page.evaluate(() => ({ src: window.__app.scenario.source, ids: window.__app.scenario.ids.length, charts: document.querySelectorAll('#panel-compare svg.chart').length }));
        await page.click('#plan-chips [data-plan=agents]'); await page.waitForTimeout(400);
        seen[d.id].strategyB = b;
      }
    }
    await goTo(page, config.districts[0].id);
    const back = await districtFacts(page);
    for (const d of config.districts) {
      const f = seen[d.id];
      if (d.status === 'ready') {
        // 강서구는 알려진 개수(주민 100명, 후보지 307곳)까지, 다른 구의 실제 자료는 자료가 있고 협상이 도는지를 본다
        const counts = d.id === 'gangseo' ? f.residents === 100 && f.candidates === 307 && f.consensus === 5 : f.residents > 0 && f.candidates >= 10 && f.consensus >= 3;
        check(`p4.${d.id}.ready_real_data`, f.ready && !f.sample && f.banner === '' && f.tabs.includes('에이전트 협상') && counts, { banner: f.banner, residents: f.residents, candidates: f.candidates });
      } else if (d.status === 'sample') {
        check(`p4.${d.id}.sample_preview_banner`, f.sample && f.banner.includes('샘플 미리보기') && f.banner.includes(d.name), { banner: f.banner.slice(0, 60) });
      } else {
        check(`p4.${d.id}.pending_boundary_only`, !f.ready && f.banner.includes('데이터 연동 준비 중') && f.tabs.join('|') === '현황|자료·한계' && f.tobeDisabled && f.residentSelectDisabled && f.boundaryDrawn && f.residents === 0, { banner: f.banner.slice(0, 60), tabs: f.tabs });
      }
      if (d !== config.districts[0] && d.status !== 'pending') {
        // 표준 파일만 있는 구(견본, 팀원이 올린 실제 자료)도 첫 번째 구와 같은 화면과 같은 계산으로 움직인다
        check(`p4.${d.id}.same_ui_and_engine_on_standard_files`, f.tabs.join('|') === seen[config.districts[0].id].tabs.join('|') && f.source?.type === 'agents' && f.consensus >= 3 && f.selected === f.consensus && f.messages >= 12 && f.residents > 0 && f.boundaryDrawn
          && f.strategyB.src.type === 'strategy' && f.strategyB.ids >= 3 && f.strategyB.charts >= 2, { tabs: f.tabs, consensus: f.consensus, messages: f.messages, strategyB: f.strategyB.ids });
        if (!d.world3d) check(`p4.${d.id}.2d_only`, f.view3dDisabled === true, null);
      }
      check(`p4.${d.id}.tab_selected_and_no_fatal`, f.selectedTab === d.id && !f.fatal, f.fatal);
      if (d !== config.districts[0]) check(`p4.${d.id}.address_carries_district`, f.url.includes(`district=${d.id}`), f.url);
    }
    check('p4.back_to_first_district_restores', back.id === config.districts[0].id && back.ready && back.banner === '' && back.consensus === 5 && !back.view3dDisabled, { id: back.id, tabs: back.tabs });
    const r = requestFacts(log);
    check('p4.no_404_while_switching_districts', r.failed.length === 0 && r.outside_base.length === 0, r.failed);
    check('p4.no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
  // ---------- 설정 파일에서 이름을 바꾸면 탭 이름이 바뀐다 ----------
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const base = arguments[0].urlBase;
    const origin = new URL(base).origin;
    await page.route('**/*', route => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    await page.route('**/data/app-config.json', async route => {
      const res = await route.fetch();
      const cfg = await res.json();
      cfg.districts[2].name = '마포구'; cfg.districts[3].name = '은평구';
      await route.fulfill({ response: res, body: JSON.stringify(cfg), headers: { ...res.headers(), 'content-type': 'application/json' } });
    });
    await page.goto(base + '?view=2d', { waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    const names = await page.evaluate(() => [...document.querySelectorAll('#district-tabs button')].map(b => b.childNodes[0].textContent));
    check('p4.district_names_editable_in_config', names[2] === '마포구' && names[3] === '은평구', names);
    await context.close();
  }
  // ---------- 상태별 화면: 설정을 가로채 시험용 자치구 두 곳(준비 중, 샘플)을 끼워 넣는다 ----------
  // 실제 자치구가 모두 ready가 된 뒤에도 "데이터 연동 준비 중"과 "샘플 미리보기" 화면을 계속 확인하려는 것이다.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const base = arguments[0].urlBase;
    const origin = new URL(base).origin;
    const donor = config.districts.find(d => d !== config.districts[0] && d.status !== 'pending') ?? config.districts[0];      // 파일을 빌려 올 자치구
    const errors = [];
    page.on('pageerror', e => errors.push(String(e).slice(0, 200)));
    await page.route('**/*', route => (route.request().url().startsWith(origin) ? route.continue() : route.abort()));
    await page.route('**/data/app-config.json', async route => {
      const res = await route.fetch();
      const cfg = await res.json();
      cfg.districts.push({ id: 'zz_pending', name: '준비구', status: 'pending', world3d: false }, { id: 'zz_sample', name: '견본구', status: 'sample', world3d: false });
      await route.fulfill({ response: res, body: JSON.stringify(cfg), headers: { ...res.headers(), 'content-type': 'application/json' } });
    });
    await page.route(/\/data\/districts\/zz_(pending|sample)\//, async route => {
      const url = route.request().url().replace(/zz_(pending|sample)/, donor.id);
      const res = await route.fetch({ url });
      if (!url.includes('precomputed_summary.json') || !res.ok()) return route.fulfill({ response: res });
      const summary = await res.json();
      summary.status = 'sample';
      await route.fulfill({ response: res, body: JSON.stringify(summary), headers: { ...res.headers(), 'content-type': 'application/json' } });
    });
    await page.goto(base + '?view=2d', { waitUntil: 'load' });
    await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
    const firstTabs = (await districtFacts(page)).tabs.join('|');
    const badges = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#district-tabs button')].map(b => [b.dataset.district, b.querySelector('small')?.textContent ?? ''])));
    await goTo(page, 'zz_pending');
    const pending = await districtFacts(page);
    await goTo(page, 'zz_sample');
    const sample = await districtFacts(page);
    check('p4.state_pending_shows_boundary_only', !pending.ready && pending.banner.includes('데이터 연동 준비 중') && pending.tabs.join('|') === '현황|자료·한계' && pending.tobeDisabled && pending.residentSelectDisabled
      && pending.boundaryDrawn && pending.residents === 0 && badges.zz_pending === '준비 중', { banner: pending.banner.slice(0, 50), tabs: pending.tabs, badge: badges.zz_pending });
    check('p4.state_sample_shows_preview_banner_and_full_ui', sample.sample && sample.banner.includes('샘플 미리보기') && sample.tabs.join('|') === firstTabs && sample.consensus >= 3 && sample.view3dDisabled
      && badges.zz_sample === '샘플' && errors.length === 0, { banner: sample.banner.slice(0, 50), tabs: sample.tabs, consensus: sample.consensus, errors: errors.slice(0, 3) });
    await context.close();
  }
  // ---------- 주소로 바로 열기 ----------
  {
    const sample = config.districts.find(d => d.status === 'sample') ?? config.districts.find(d => d !== config.districts[0] && d.status === 'ready') ?? config.districts[0];
    const { context, page, log } = await openPage(browser, { width: 1280, height: 800, query: `?district=${sample.id}&tab=agents` });
    await page.waitForTimeout(800);
    const f = await districtFacts(page);
    check('p4.direct_link_to_district_and_tab', f.id === sample.id && f.active === 'agents' && f.messages >= 12 && log.errors.length === 0, { id: f.id, tab: f.active });
    await context.close();
  }
  // ---------- 모바일: 자치구마다 넘침·잘림 없음 ----------
  for (const width of [360, 390, 430]) {
    const { context, page, log } = await openPage(browser, { width, height: 800, mobile: true });
    await page.waitForTimeout(1000);
    const rows = [];
    for (const d of config.districts) {
      if (d !== config.districts[0]) await goTo(page, d.id);
      const tabsToTry = d.status === 'pending' ? ['overview'] : ['compare', 'agents', 'model', 'overview'];
      for (const tab of tabsToTry) {
        await page.click(`#tab-${tab}`); await page.waitForTimeout(250);
        const f = await pageFacts(page);
        const c = await clipped(page);
        rows.push({ district: d.id, tab, overflow_x: f.overflow_x, clipped: c });
      }
      if (width === 390) { await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(200); await shot(page, `p4_mobile_${d.id}`); }
    }
    const bad = rows.filter(x => x.overflow_x > 0 || x.clipped.length);
    check(`p4.mobile_${width}px_no_overflow_or_clipping_in_any_district`, bad.length === 0, bad.length ? bad.slice(0, 4) : { screens_checked: rows.length });
    const r = requestFacts(log);
    check(`p4.mobile_${width}px_no_404_no_3d_no_errors`, r.failed.length === 0 && r.heavy_3d === 0 && log.errors.length === 0, { failed: r.failed, errors: log.errors.slice(0, 3) });
    await context.close();
  }
};
