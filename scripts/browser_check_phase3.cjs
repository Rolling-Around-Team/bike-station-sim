/* Phase 3 브라우저 점검: 에이전트 협상 탭, 한 번에 바꾸는 입지안 비교, 키 없는 실행, LLM 연결(가짜 서버로). */
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-expose-headers': '*' };

module.exports = async function phase3({ browser, openPage, pageFacts, requestFacts, check, checks, shot }) {
  // ---------- 데스크톱 2D: 기본 화면이 합의안인지, 협상 탭 내용과 조작 ----------
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?view=2d' });
    await page.waitForTimeout(1000);
    const s = await page.evaluate(() => {
      const app = window.__app, r = app.negotiation.result, panel = document.getElementById('panel-agents');
      return {
        tabs: [...document.querySelectorAll('.panel-tabs button')].map(b => b.textContent), source: app.scenario.source, ids: app.scenario.ids,
        consensus: r.consensus.ids, rounds: r.rounds.length, engineMessages: r.rounds.reduce((n, x) => n + x.messages.length, 0),
        domRounds: panel.querySelectorAll('details.round').length, domMessages: panel.querySelectorAll('.msg').length,
        speakers: [...new Set([...panel.querySelectorAll('.msg .who b')].map(b => b.textContent))],
        kinds: [...new Set([...panel.querySelectorAll('.msg .kind')].map(b => b.textContent))],
        siteButtons: panel.querySelectorAll('#timeline button.site').length,
        withNumbers: [...panel.querySelectorAll('.msg p')].filter(p => /\d/.test(p.textContent)).length,
        text: panel.innerText, planRows: [...panel.querySelectorAll('.plan-row')].map(b => b.dataset.apply),
        note: document.getElementById('stage-note').textContent, selected: app.scenario.ids.length,
        storage: localStorage.length + sessionStorage.length, cookie: document.cookie,
      };
    });
    check('p3.agents_tab_present', s.tabs.includes('에이전트 협상'), s.tabs);
    check('p3.default_plan_is_consensus_of_5', s.source.type === 'agents' && s.ids.length === 5 && JSON.stringify(s.ids) === JSON.stringify(s.consensus), s.source);
    check('p3.statement_formula_not_llm', s.text.includes('주민의 수단 선택은 LLM이 아니라 수식 모형이 계산합니다'), null);
    check('p3.four_agents_speak', ['탄소감축', '교통복지', '예산효율', '정책조정'].every(n => s.speakers.includes(n)), s.speakers);
    check('p3.timeline_rounds_and_messages', s.domRounds === 5 && s.rounds === 5 && s.domMessages === s.engineMessages && s.domMessages >= 15, { rounds: s.domRounds, messages: s.domMessages });
    check('p3.dialogue_has_rebuttal_concession_ruling', ['제안', '반박', '양보', '기각', '결정'].every(k => s.kinds.includes(k)), s.kinds);
    check('p3.dialogue_cites_sites_and_numbers', s.siteButtons >= 10 && s.withNumbers >= s.domMessages - 3, { site_names: s.siteButtons, messages_with_numbers: s.withNumbers });
    check('p3.plan_rows_solo_and_consensus', ['consensus', 'carbon', 'welfare', 'budget', 'A'].every(k => s.planRows.includes(k)), s.planRows);
    await page.click('#tab-agents'); await page.waitForTimeout(300);
    await shot(page, 'p3_desktop_agents');

    // 한 번 눌러 입지안 바꾸기: 지도 선택과 비교 탭 수치가 그 안의 엔진 값이 된다
    const applied = {};
    for (const key of ['carbon', 'welfare', 'budget', 'A', 'consensus']) {
      await page.click(`#panel-agents .plan-row[data-apply="${key}"]`); await page.waitForTimeout(350);
      applied[key] = await page.evaluate(k => {
        const app = window.__app, r = app.negotiation.result, plan = r.plans[k] ?? r.reference[k];
        const stat = document.querySelectorAll('#panel-compare .stats .stat b')[2]?.textContent ?? '';
        return { same: JSON.stringify([...app.scenario.ids].sort()) === JSON.stringify([...plan.ids].sort()), type: app.scenario.source.type, er: app.scenario.result.annual.er_official_direct_t,
          want: plan.summary.official_t, stat, pressed: document.querySelector(`#panel-agents .plan-row[data-apply="${k}"]`).getAttribute('aria-pressed') };
      }, key);
    }
    const okApply = Object.values(applied).every(a => a.same && near(a.er, a.want) && a.pressed === 'true' && a.stat.includes(Math.abs(a.want).toFixed(1)));
    check('p3.one_click_plan_updates_map_and_carbon_numbers', okApply, Object.fromEntries(Object.entries(applied).map(([k, a]) => [k, `${a.type} ${a.er.toFixed(1)}t ${a.stat}`])));

    // 비교 탭: 합의안 단추와 곳수 조절
    await page.click('#to-compare'); await page.waitForTimeout(300);
    const c1 = await page.evaluate(() => ({ tab: window.__app.panels.active, pressed: document.querySelector('#plan-chips [data-plan=agents]').getAttribute('aria-pressed'), min: document.getElementById('k-range').min, max: document.getElementById('k-range').max, value: document.getElementById('k-range').value, charts: document.querySelectorAll('#panel-compare svg.chart').length }));
    check('p3.compare_tab_shows_consensus_chip_and_charts', c1.tab === 'compare' && c1.pressed === 'true' && c1.min === '3' && c1.max === '10' && c1.value === '5' && c1.charts >= 2, c1);
    await shot(page, 'p3_desktop_compare_consensus');
    await page.$eval('#k-range', el => { el.value = '7'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(500);
    const c2 = await page.evaluate(() => ({ n: window.__app.negotiation.n, ids: window.__app.scenario.ids.length, type: window.__app.scenario.source.type, same: JSON.stringify(window.__app.scenario.ids) === JSON.stringify(window.__app.negotiation.result.consensus.ids) }));
    check('p3.compare_slider_renegotiates', c2.n === 7 && c2.ids === 7 && c2.type === 'agents' && c2.same, c2);
    await page.click('#plan-chips [data-plan=B]'); await page.waitForTimeout(300);
    const c3 = await page.evaluate(() => window.__app.scenario.source);
    await page.click('#plan-chips [data-plan=agents]'); await page.waitForTimeout(300);
    const c4 = await page.evaluate(() => ({ src: window.__app.scenario.source, n: window.__app.negotiation.n }));
    check('p3.switch_between_strategy_and_consensus_keeps_count', c3.type === 'strategy' && c3.key === 'B' && c3.k === 7 && c4.src.type === 'agents' && c4.n === 7, { strategy: c3, consensus: c4 });

    // 협상 탭: N 조절, 후보지 이름 누르기, 재생
    await page.click('#tab-agents'); await page.waitForTimeout(200);
    await page.$eval('#n-range', el => { el.value = '4'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(500);
    const n4 = await page.evaluate(() => ({ n: window.__app.negotiation.n, ids: window.__app.scenario.ids.length, title: document.querySelector('#consensus-card h3').textContent, out: document.getElementById('n-out').textContent }));
    check('p3.n_slider_3_to_10', n4.n === 4 && n4.ids === 4 && n4.title.includes('4곳') && n4.out === '4', n4);
    await page.$eval('#n-range', el => { el.value = '5'; el.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(400);
    await page.click('#timeline button.site'); await page.waitForTimeout(600);
    const tip = await page.evaluate(() => document.querySelectorAll('.site-tip').length);
    check('p3.site_name_click_shows_on_map', tip >= 1, { highlighted: tip });
    await shot(page, 'p3_desktop_site_focus');
    await page.click('#tl-play'); await page.waitForTimeout(300);
    const pending1 = await page.evaluate(() => document.querySelectorAll('#timeline .msg.pending').length);
    await page.waitForTimeout(2600);
    const pending2 = await page.evaluate(() => document.querySelectorAll('#timeline .msg.pending').length);
    await page.click('#tl-play'); await page.waitForTimeout(200);
    const pending3 = await page.evaluate(() => document.querySelectorAll('#timeline .msg.pending').length);
    check('p3.timeline_playback', pending1 > 5 && pending2 < pending1 && pending3 === 0, { start: pending1, later: pending2, stopped: pending3 });

    // 키 없이: 외부 API와 SDK 묶음을 부르지 않았다. 저장소도 비어 있다.
    const zero = { api_calls: log.external.filter(h => /anthropic|openai/.test(h)).length, sdk_loaded: log.requests.some(r => r.path.includes('/vendor/anthropic/')), storage: s.storage, cookie: s.cookie };
    check('p3.zero_key_no_llm_requests', zero.api_calls === 0 && !zero.sdk_loaded && zero.storage === 0 && zero.cookie === '', zero);

    // ---------- LLM 연결(가짜 서버): Anthropic ----------
    const seen = { anthropic: [], openai: [] };
    const rewrite = (userJson, tamperFirst) => {
      const input = JSON.parse(userJson);
      return JSON.stringify({ messages: input.messages.map((m, i) => ({ id: m.id, text: `[LLM] ${m.base_text}${tamperFirst && i === 0 ? ' 그리고 99999건이 더 있습니다.' : ''}` })) });
    };
    let anthropicMode = 'ok';
    await page.route('https://api.anthropic.com/**', async route => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const body = JSON.parse(req.postData() || '{}');
      seen.anthropic.push({ url: req.url(), headers: req.headers(), body });
      if (anthropicMode === '401') return route.fulfill({ status: 401, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }) });
      const text = rewrite(body.messages[0].content, seen.anthropic.length === 1);
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 100, output_tokens: 50 } }) });
    });
    await page.route('https://api.openai.com/**', async route => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const body = JSON.parse(req.postData() || '{}');
      seen.openai.push({ url: req.url(), headers: req.headers(), body });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' },
        body: JSON.stringify({ id: 'chatcmpl_test', model: body.model, choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: rewrite(body.messages[1].content, false) } }], usage: { prompt_tokens: 100, completion_tokens: 50 } }) });
    });
    const configure = async (provider, key) => {
      await page.click('#llm-open'); await page.waitForTimeout(200);
      await page.check(`#llm-dialog input[name="llm-provider"][value="${provider}"]`);
      if (provider !== 'none') await page.fill('#llm-key', key);
      const model = await page.inputValue('#llm-model');
      await page.click('#llm-save'); await page.waitForTimeout(200);
      return model;
    };
    const runLlm = async () => {
      await page.click('#llm-run');
      await page.waitForFunction(() => document.getElementById('llm-run').textContent !== '생성 멈추기', null, { timeout: 30000 });
      await page.waitForTimeout(200);
      return page.evaluate(() => ({ tags: document.querySelectorAll('#timeline .llm-tag').length, first: document.querySelector('#timeline .msg p').textContent.slice(0, 40), status: document.getElementById('llm-status').textContent, mode: document.getElementById('llm-mode').textContent, messages: document.querySelectorAll('#timeline .msg').length,
        consensus: JSON.stringify(window.__app.negotiation.result.consensus.ids), storage: localStorage.length + sessionStorage.length, inUrl: location.href.includes('test-key') }));
    };
    const beforeConsensus = await page.evaluate(() => JSON.stringify(window.__app.negotiation.result.consensus.ids));
    const defaultModel = await configure('anthropic', 'test-key-anthropic');
    const a1 = await runLlm();
    const first = seen.anthropic[0];
    check('p3.llm_dialog_default_model', defaultModel === 'claude-opus-5-5', { model: defaultModel });
    check('p3.anthropic_request_shape', Boolean(first) && seen.anthropic.length === 5 && first.url.includes('/v1/messages') && (first.headers['x-api-key'] === 'test-key-anthropic' || first.headers.authorization === 'Bearer test-key-anthropic') && Boolean(first.headers['anthropic-version'])
      && first.headers['anthropic-dangerous-direct-browser-access'] === 'true' && (first.headers['anthropic-beta'] || '').includes('server-side-fallback-2026-07-01')
      && first.body.model === 'claude-opus-5-5' && first.body.fallbacks === 'default' && first.body.max_tokens === 16000 && first.body.output_config?.effort === 'low' && first.body.output_config?.format?.type === 'json_schema'
      && !('temperature' in first.body) && !('thinking' in first.body) && typeof first.body.system === 'string',
      first ? { requests: seen.anthropic.length, url: first.url.replace(/^https:\/\/api\.anthropic\.com/, ''), beta: first.headers['anthropic-beta'], version: first.headers['anthropic-version'], sdk: first.headers['x-stainless-package-version'], keys: Object.keys(first.body) } : null);
    check('p3.anthropic_llm_text_shown', a1.tags === a1.messages - 1 && a1.mode.includes('Anthropic') && a1.status.includes('LLM 문장'), { tags: a1.tags, messages: a1.messages, status: a1.status.slice(0, 90) });
    check('p3.llm_number_guard_keeps_engine_text', a1.status.includes('수치가 원문과 달라진 1건') && !a1.first.startsWith('[LLM]'), { first: a1.first });
    check('p3.llm_does_not_change_sites_or_store_key', a1.consensus === beforeConsensus && a1.storage === 0 && !a1.inUrl, { storage: a1.storage });
    await shot(page, 'p3_desktop_llm');
    // 키가 틀렸을 때: 알리고 규칙 엔진 문장으로 남는다
    anthropicMode = '401';
    const a2 = await runLlm();
    check('p3.llm_failure_falls_back_to_rule_text', a2.tags === 0 && a2.status.includes('API 키가 맞지 않습니다') && a2.messages === a1.messages, { status: a2.status.slice(0, 80) });
    // ---------- OpenAI ----------
    const openaiModel = await configure('openai', 'test-key-openai');
    const o1 = await runLlm();
    const of = seen.openai[0];
    check('p3.openai_request_shape', Boolean(of) && seen.openai.length === 5 && of.url.endsWith('/v1/chat/completions') && of.headers.authorization === 'Bearer test-key-openai' && of.body.model === openaiModel && of.body.response_format?.type === 'json_object' && of.body.messages?.length === 2,
      of ? { requests: seen.openai.length, model: of.body.model, keys: Object.keys(of.body) } : null);
    check('p3.openai_llm_text_shown', o1.tags === o1.messages && o1.mode.includes('OpenAI'), { tags: o1.tags, messages: o1.messages });
    // 다시 규칙 엔진으로
    await configure('none');
    const off = await page.evaluate(() => ({ tags: document.querySelectorAll('#timeline .llm-tag').length, mode: document.getElementById('llm-mode').textContent, runHidden: document.getElementById('llm-run').hidden }));
    check('p3.back_to_rule_engine', off.tags === 0 && off.mode.includes('규칙 엔진') && off.runHidden, off);
    const r = requestFacts(log);
    check('p3.no_failed_requests', r.failed.length === 0 && r.outside_base.length === 0, r.failed);
    check('p3.no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
  // ---------- 데스크톱 3D: 합의안이 3D에 서고, 후보지 이름을 누르면 그리로 간다 ----------
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?tab=agents' });
    await page.waitForFunction(() => window.__app?.host, null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(1500);
    const s = await page.evaluate(() => { const app = window.__app; return { host: Boolean(app.host), newStations: app.days.tobe?.stations.filter(x => x.is_new).length, view: document.getElementById('view-3d').getAttribute('aria-pressed') }; });
    check('p3.3d_shows_consensus_stations', s.host && s.newStations === 5 && s.view === 'true', s);
    await page.click('#consensus-card button.site'); await page.waitForTimeout(1800);
    const still3d = await page.evaluate(() => document.getElementById('view-3d').getAttribute('aria-pressed'));
    await shot(page, 'p3_desktop_3d_station');
    // 합의안에 없는 후보지(교통복지 단독안에만 있는 곳)를 누르면 2D 지도로 바꿔 보여 준다
    const other = await page.evaluate(() => { const r = window.__app.negotiation.result; return r.plans.welfare.ids.find(id => !r.consensus.ids.includes(id)); });
    await page.evaluate(id => { [...document.querySelectorAll('#timeline button.site')].find(b => b.dataset.site === id).click(); }, other);
    await page.waitForTimeout(900);
    const after = await page.evaluate(() => ({ view3d: document.getElementById('view-3d').getAttribute('aria-pressed'), tips: document.querySelectorAll('.site-tip').length }));
    check('p3.3d_site_click_station_view_or_map', still3d === 'true' && after.view3d === 'false' && after.tips >= 1, { still3d, after });
    check('p3.3d_no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
  // ---------- 모바일: 협상 탭이 넘치지 않고 설정 창이 화면 안에 든다 ----------
  {
    const { context, page, log } = await openPage(browser, { width: 390, height: 844, mobile: true, query: '?tab=agents' });
    await page.waitForTimeout(1200);
    const f = await pageFacts(page);
    const m = await page.evaluate(() => ({ rows: document.querySelectorAll('#panel-agents .plan-row').length, messages: document.querySelectorAll('#timeline .msg').length, cards: document.querySelectorAll('.agent-card').length }));
    await page.evaluate(() => document.getElementById('panel').scrollIntoView()); await page.waitForTimeout(300);
    await shot(page, 'p3_mobile_agents');
    await page.click('#llm-open'); await page.waitForTimeout(300);
    const box = await page.evaluate(() => { const b = document.getElementById('llm-dialog').getBoundingClientRect(); return { open: document.getElementById('llm-dialog').open, left: b.left, right: b.right, width: innerWidth }; });
    await shot(page, 'p3_mobile_dialog');
    check('p3.mobile_agents_tab', f.overflow_x <= 0 && m.rows === 5 && m.messages >= 15 && m.cards === 4, { overflow_x: f.overflow_x, ...m });
    check('p3.mobile_dialog_fits', box.open && box.left >= 0 && box.right <= 390.5, box);
    check('p3.mobile_no_3d_and_no_llm_requests', requestFacts(log).heavy_3d === 0 && !log.requests.some(r => r.path.includes('/vendor/anthropic/')), null);
    check('p3.mobile_no_page_errors', log.errors.length === 0, log.errors.slice(0, 5));
    await context.close();
  }
};
