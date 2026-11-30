/* Phase 6 브라우저 점검: 원클릭 변환 도구(build_district_pack.py)로 새로 만든 자치구가 탭에 올라와 화면에서 그대로 동작하는지.
   3D 장면이 없는(world3d: false) 실제 자료(ready) 자치구를 모두 열어 본다. 평소 저장소에는 그런 구가 없고, verify_phase6.py가 시험용 구를 만들어 둔 동안 이 점검을 부른다. */
module.exports = async function phase6({ browser, openPage, pageFacts, requestFacts, check, checks, shot }) {
  const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?view=2d' });
  await page.waitForTimeout(800);
  const config = await page.evaluate(async () => (await fetch(new URL('data/app-config.json', document.baseURI))).json());
  const targets = config.districts.filter(d => d.status === 'ready' && !d.world3d);
  if (!targets.length) { checks.push({ id: 'info.p6.no_pack_built_district', ok: true, detail: '3D 없는 실제 자료 자치구가 없어 건너뜀' }); await context.close(); return; }
  for (const d of targets) {
    await page.click(`#district-tabs button[data-district="${d.id}"]`);
    await page.waitForFunction(want => window.__app.district?.id === want && window.__app.features, d.id, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1200);
    const f = await page.evaluate(() => {
      const a = window.__app, dist = a.district, s = a.features?.scenario;
      const tab = document.querySelector('#district-tabs button[aria-selected="true"]');
      return {
        id: dist.id, tab: tab?.childNodes[0].textContent, badge: tab?.querySelector('small')?.textContent ?? '', banner: document.getElementById('district-banner').hidden,
        ready: dist.ready, sample: dist.sample, residents: dist.residents.length, stations: dist.stations.length, candidates: dist.candidates.length,
        badges: document.querySelectorAll('#map2d .res').length, view3dDisabled: document.getElementById('view-3d').disabled,
        precomputed: s?.precomputedStrategies, consensus: a.negotiation?.result.consensus.ids.length, riders: s?.days.riders.length,
        stat: document.querySelector('#panel-compare .stats .stat b')?.textContent ?? '', er: s?.result.annual.er_official_direct_t,
        fatal: document.getElementById('fatal').hidden ? null : document.getElementById('fatal').textContent,
      };
    });
    await shot(page, `p6_pack_district_${d.id}`);
    check(`p6.${d.id}.tab_from_config_and_real_data_state`, f.id === d.id && f.tab === d.name && f.badge === '' && f.banner && f.ready && !f.sample && !f.fatal, { tab: f.tab, badge: f.badge, fatal: f.fatal });
    check(`p6.${d.id}.residents_stations_candidates_loaded`, f.residents > 0 && f.badges === f.residents && f.stations > 0 && f.candidates >= 10 && f.view3dDisabled, { residents: f.residents, badges: f.badges, stations: f.stations, candidates: f.candidates });
    // 전략을 미리 계산해 두었는지는 필수가 아니다(Node 없이 변환하면 화면이 직접 계산한다)
    check(`p6.${d.id}.compare_and_negotiation_work`, /\d/.test(f.stat) && f.consensus >= 3 && Number.isFinite(f.er), { stat: f.stat, consensus: f.consensus, precomputed: f.precomputed });
    // 재생하면 캐릭터가 움직인다
    const moved = await page.evaluate(async () => {
      const a = window.__app; a.playback.setTime(485);
      const snap = () => [...document.querySelectorAll('#map2d .leaflet-marker-icon[data-resident]')].map(el => el.style.transform).join('|');
      const before = snap(); a.playback.play(); await new Promise(r => setTimeout(r, 2000)); a.playback.pause();
      return before !== snap();
    });
    check(`p6.${d.id}.characters_move`, moved, null);
    // 만 13세 미만 주민이 있으면: 지도에는 보이고, 카드와 모형 탭이 계산에서 뺀 이유를 말해 준다
    const child = await page.evaluate(() => window.__app.district.residents.find(r => r.under_min_age)?.id ?? null);
    if (child) {
      await page.click('#tab-overview'); await page.waitForTimeout(200);
      await page.selectOption('#resident-select', child); await page.waitForTimeout(300);
      const card = await page.evaluate(() => document.getElementById('resident-card')?.textContent ?? '');
      const onMap = await page.evaluate(id => Boolean(document.querySelector(`#map2d .leaflet-marker-icon[data-resident="${id}"]`)), child);
      await page.click('#tab-model'); await page.waitForTimeout(300);
      const modelText = await page.evaluate(() => document.getElementById('panel-body').textContent);
      await shot(page, `p6_under13_resident_${d.id}`);
      check(`p6.${d.id}.under13_resident_on_map_with_plain_explanation`, onMap && card.includes('만 13세 미만') && modelText.includes('만 13세 미만이어서') && !modelText.includes('NaN'), { child, onMap, card: card.slice(0, 80) });
      await page.click('#tab-overview'); await page.waitForTimeout(150);
    }
  }
  const r = requestFacts(log);
  check('p6.no_errors_no_failed_requests', log.errors.length === 0 && r.failed.length === 0, { errors: log.errors.slice(0, 4), failed: r.failed.slice(0, 4) });
  await context.close();
};
