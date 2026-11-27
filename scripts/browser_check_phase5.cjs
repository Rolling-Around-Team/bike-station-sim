/* Phase 5 브라우저 점검
   (가) 강서구 3D 생활세계: 방 안의 주민, 대여소에서 따릉이를 빌려 타고 반납하는 장면, 대여소 자전거 수, 설치 전후 비교
   (나) 3D 자산이 하나도 없고 표준 자료 네 파일만 든 사이트: 2D 지도의 주민 캐릭터 이동, 배속, 비교·모형·협상 기능이 강서구와 같은 값으로 동작 */
module.exports = async function phase5({ browser, openPage, pageFacts, requestFacts, check, checks, shot, urlStandard }) {
  const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
  const selectResident = async (page, id) => { await page.selectOption('#resident-select', id); await page.waitForTimeout(150); };
  // 시각을 옮기고 고른 주민을 따라가게 한 뒤, 그 주민이 어떻게 그려지는지 읽는다
  const at = async (page, time, { follow = true } = {}) => {
    await page.evaluate(([t, f]) => {
      const a = window.__app; a.playback.setTime(t);
      if (f && a.host) { a.host.view('follow', document.getElementById('resident-select').value); a.playback.setTime(t); }
    }, [time, follow]);
    await page.waitForTimeout(700);
    return page.evaluate(() => {
      const a = window.__app, id = document.getElementById('resident-select').value, actor = a.host.world.actors.find(x => x.id === id);
      return { ...a.host.describe(id), coordinate: actor.coordinate, carrying: Boolean(actor.carryingBicycle), time: a.playback.time };
    });
  };
  const metres = (p, q) => Math.hypot((p[0] - q[0]) * 88160, (p[1] - q[1]) * 111320);
  let reference = null;      // 강서구 화면의 합의안과 수치((나)에서 같은지 본다)

  // ---------- (가) 강서구 3D 생활세계 ----------
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, query: '?view=3d' });
    await page.waitForFunction(() => window.__app?.host, null, { timeout: 180000 }).catch(() => {});
    await page.waitForFunction(() => ['ready', 'skipped'].includes(window.__app?.host?.indoor.state), null, { timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(2500);
    const start = await page.evaluate(() => {
      const a = window.__app, s = a.features.scenario, id = document.getElementById('resident-select').value;
      const riders = s.days.riders;
      const trip = a.days.tobe?.byResident.get(id)?.[0];
      return {
        indoor: a.host?.indoor, selected: id, time: a.playback.time, camera: a.host?.cameraMode,
        tobe: document.getElementById('policy-tobe').getAttribute('aria-pressed') === 'true',
        riders: riders.map(x => ({ id: x.id, dp: x.dp, depart: x.depart, home: x.homeStation, place: x.placeStation, directCar: x.directCar })),
        options: [...document.getElementById('rider-select').options].map(o => o.value).filter(Boolean),
        riderFieldHidden: document.getElementById('rider-field').hidden,
        segments: trip ? trip.segments.map(g => ({ mode: g.mode, start: g.start_time, end: g.end_time, wait: g.wait_minutes ?? 0, first: g.geometry.coordinates[0], push: g.snap_distances_m?.[1] ?? 0 })) : [],
        arrival: trip?.arrival_time, departure: trip?.departure_time,
        minDp: a.features.riderMinDp, stationsTobe: a.days.tobe?.stations.length, stationsAsis: a.days.asis.stations.length,
        existing: a.district.stations.length, picked: s.ids.length,
        note: document.getElementById('stage-note').textContent,
        speeds: [...document.getElementById('play-speed').options].map(o => Number(o.value)), speed: Number(document.getElementById('play-speed').value),
        annual: s.result.annual, consensus: a.negotiation.result.consensus.ids, interval: s.result.interval.er_official_direct_t,
      };
    });
    reference = { annual: start.annual, consensus: start.consensus, interval: start.interval };
    check('p5.world.indoor_record_attached', start.indoor?.state === 'ready', start.indoor);
    const lead = start.riders.find(r => r.id === start.selected);
    check('p5.world.riders_follow_display_rule', start.riders.length >= 3 && start.riders.length <= 12 && start.riders.filter(r => r.dp < start.minDp).length <= 3
      && start.riders.every(r => r.home.id !== r.place.id) && start.options.join() === start.riders.map(r => r.id).join() && !start.riderFieldHidden, { riders: start.riders.map(r => [r.id, +(r.dp * 100).toFixed(1)]) });
    check('p5.world.all_stations_stand', start.stationsAsis === start.existing && start.stationsTobe === start.existing + start.picked, { asis: start.stationsAsis, tobe: start.stationsTobe });
    check('p5.world.speeds_1x_to_60x', [1, 10, 30, 60].every(v => start.speeds.includes(v)) && start.speed === 60, start.speeds);

    // 처음 화면: 따릉이로 바꾸는 주민이 집을 나서기 2분 전, 방 안에 사람 모습으로 서 있다
    const home = await page.evaluate(() => window.__app.host.describe(document.getElementById('resident-select').value));
    await shot(page, 'p5_world_home');
    check('p5.world.starts_with_a_rider_followed_in_tobe', Boolean(lead) && start.tobe && start.camera === 'follow' && Math.abs(start.time - (start.departure - 2)) < 1e-6, { selected: start.selected, camera: start.camera, time: start.time });
    check('p5.world.resident_is_a_3d_person_inside_home', home.phase === 'home' && home.place === 'assigned' && home.place_kind === 'home' && home.body_visible && !home.marker, home);

    const [walk, ride, egress] = start.segments;
    if (start.segments.length === 3 && lead) {
      const pickup = String(lead.home.id), dropoff = String(lead.place.id);
      // 대여소 자전거 수: 3D가 표시하는 값과, 하루 기록의 대여·반납 사건에서 따로 센 값
      const base = s => (s.isNew ? 12 : 6);          // 신규 12대(5편 가정), 기존 6대(표시용)
      const stock = () => page.evaluate(([p, d, baseP, baseD]) => {
        const a = window.__app, w = a.host.world, t = a.playback.time;
        const count = (id, base) => a.days.tobe.events.filter(e => String(e.station_id) === id && e.time_minutes <= t).reduce((n, e) => n + (e.event === 'shared_return' ? 1 : -1), base);
        return { pickup: w.inventory[p], dropoff: w.inventory[d], expectedPickup: count(p, baseP), expectedDropoff: count(d, baseD),
          pickupLabel: w.stationMeshes.get(p)?.userData.number, dropoffLabel: w.stationMeshes.get(d)?.userData.number, meshes: w.stationMeshes.size };
      }, [pickup, dropoff, base(lead.home), base(lead.place)]);
      const walking = await at(page, (walk.start + walk.end) / 2);
      const before = await stock();
      check('p5.world.walks_to_the_station', walking.mode === 'walk' && walking.phase === 'moving' && walking.body_visible, walking);
      const renting = await at(page, ride.start + ride.wait / 2);
      await shot(page, 'p5_world_rent');
      const afterPickup = await stock();
      check('p5.world.rents_a_bike_at_the_station', renting.phase === 'waiting' && renting.mode === 'shared_bicycle' && renting.label === '따릉이를 빌리는 중' && renting.carrying && renting.body_visible
        && metres(renting.coordinate, [lead.home.lon, lead.home.lat]) < 1.5, { ...renting, to_station_m: metres(renting.coordinate, [lead.home.lon, lead.home.lat]) });
      const riding = await at(page, ride.start + ride.wait + (ride.end - ride.start - ride.wait) / 2);
      await shot(page, 'p5_world_ride');
      check('p5.world.rides_the_shared_bike', riding.mode === 'shared_bicycle' && riding.phase === 'moving' && riding.carrying && riding.label === '따릉이 타는 중' && riding.body_visible, riding);
      const pushing = await at(page, ride.end - Math.min(0.03, ride.push / 75 / 2));
      check('p5.world.dismounts_and_pushes_to_the_dock', ride.push > 0 && pushing.phase === 'access_walk' && pushing.carrying && pushing.label === '자전거를 끌고 이동' && metres(pushing.coordinate, [lead.place.lon, lead.place.lat]) < ride.push + 1, pushing);
      const arrived = await at(page, egress.end + 12);
      const afterReturn = await stock();
      check('p5.world.arrives_and_stays_as_a_person', arrived.phase === 'activity' && arrived.body_visible && !arrived.marker && (arrived.place === 'assigned' || arrived.open_air), arrived);
      const matches = x => x.pickup === x.expectedPickup && x.dropoff === x.expectedDropoff;
      check('p5.world.station_stock_follows_rent_and_return', matches(before) && matches(afterPickup) && matches(afterReturn) && afterPickup.pickup === before.pickup - 1 && afterReturn.dropoff === afterPickup.dropoff + 1,
        { before, afterPickup, afterReturn });
      const labelOf = (s, n) => (s.isNew ? `신규 ${n}대` : '따릉이');
      check('p5.world.station_signs', afterReturn.dropoffLabel === labelOf(lead.place, afterReturn.dropoff) && afterReturn.pickupLabel === labelOf(lead.home, afterReturn.pickup) && afterReturn.meshes === start.stationsTobe,
        { pickup: afterReturn.pickupLabel, dropoff: afterReturn.dropoffLabel, meshes: afterReturn.meshes });
      // 같은 주민, 같은 시각의 설치 전: 평소 수단으로 이동한다
      await page.click('#policy-asis'); await page.waitForTimeout(300);
      const asis = await at(page, ride.start + ride.wait + (ride.end - ride.start - ride.wait) / 2);
      const asisMeshes = await page.evaluate(() => window.__app.host.world.stationMeshes.size);
      check('p5.world.same_resident_before_install_uses_usual_mode', asis.phase === 'moving' && asis.mode !== 'shared_bicycle' && asis.body_visible && asisMeshes === start.stationsAsis, { mode: asis.mode, meshes: asisMeshes });
      await page.click('#policy-tobe'); await page.waitForTimeout(300);
    } else {
      check('p5.world.rider_trip_has_walk_ride_walk', false, { segments: start.segments.length, lead });
    }

    // 직장 안의 주민, 야외의 주민, 환승 지점의 주민
    const picks = await page.evaluate(() => {
      const a = window.__app, places = a.host.world.indoorView?.bundle.places ?? {};
      const mins = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
      const mid = r => (mins(r.depart) + mins(r.return_depart)) / 2 + 5;
      const of = test => { const r = a.district.residents.find(test); return r ? { id: r.id, t: mid(r), note: places[r.id] } : null; };
      return {
        indoor: of(r => r.purpose !== 'leisure' && ['inside', 'ambiguous_resolved'].includes(places[r.id])),
        openAir: of(r => places[r.id] === 'open_air'),
        gateway: of(r => places[r.id] === 'gateway'),
        counts: Object.values(places).reduce((o, v) => { const k = v.startsWith('snapped') ? 'snapped' : v; o[k] = (o[k] ?? 0) + 1; return o; }, {}),
      };
    });
    if (picks.indoor) {
      await selectResident(page, picks.indoor.id);
      const work = await at(page, picks.indoor.t);
      await shot(page, 'p5_world_workplace');
      check('p5.world.resident_inside_workplace_room', work.phase === 'activity' && work.place === 'assigned' && work.space && work.place_kind !== 'home' && work.body_visible && !work.marker, work);
    } else check('p5.world.resident_inside_workplace_room', false, picks.counts);
    if (picks.openAir) {
      await selectResident(page, picks.openAir.id);
      const park = await at(page, picks.openAir.t);
      check('p5.world.open_air_resident_stands_as_person', park.phase === 'activity' && park.open_air && park.body_visible && !park.marker, park);
    } else check('p5.world.open_air_resident_stands_as_person', false, picks.counts);
    if (picks.gateway) {
      await selectResident(page, picks.gateway.id);
      const gate = await at(page, picks.gateway.t);
      check('p5.world.transit_gateway_is_not_drawn_as_person', gate.phase === 'activity' && !gate.open_air && !gate.space, gate);
    }
    checks.push({ id: 'info.world_place_binding', ok: true, detail: picks.counts });

    // 목록에서 다른 주민을 고르면 그 주민의 출발 직전으로 옮겨 따라간다
    const other = start.riders.find(r => r.id !== start.selected);
    if (other) {
      await page.selectOption('#rider-select', other.id); await page.waitForTimeout(900);
      const s = await page.evaluate(() => ({ selected: document.getElementById('resident-select').value, time: window.__app.playback.time, camera: window.__app.host.cameraMode, playing: window.__app.playback.playing, d: window.__app.host.describe(document.getElementById('resident-select').value) }));
      const [h, m] = other.depart.split(':').map(Number);
      check('p5.world.rider_picker_jumps_and_follows', s.selected === other.id && Math.abs(s.time - (h * 60 + m - 2)) < 1e-6 && s.camera === 'follow' && !s.playing && s.d.phase === 'home' && s.d.body_visible, s);
    }
    // 재생: 60배에서 3초면 약 3분이 흐른다
    const t0 = await page.evaluate(() => window.__app.playback.time);
    await page.click('#play'); await page.waitForTimeout(3000); await page.click('#play');
    const t1 = await page.evaluate(() => window.__app.playback.time);
    check('p5.world.plays_at_60x', t1 - t0 > 0.8 && t1 - t0 < 4.5, { advanced_min: +(t1 - t0).toFixed(2) });
    // 구 전체 보기에서도 오류 없이 그린다
    await page.click('[data-world-view=overview]'); await page.waitForTimeout(1500);
    const overview = await page.evaluate(() => { const w = window.__app.host.world; return { camera: w.cameraMode, markers: w.markerIds.length, calls: w.renderer.info.render.calls }; });
    await shot(page, 'p5_world_overview');
    check('p5.world.overview_draws_residents_as_markers', overview.camera === 'overview' && overview.markers >= 60, overview);
    checks.push({ id: 'info.world_overview_draw_calls', ok: true, detail: overview });
    const f = await pageFacts(page), r = requestFacts(log);
    check('p5.world.no_page_errors_or_failed_requests', log.errors.length === 0 && r.failed.length === 0 && !f.fatal, { errors: log.errors.slice(0, 4), failed: r.failed.slice(0, 4) });
    await context.close();
  }

  // ---------- (나) 3D 자산 없이 표준 자료 네 파일만 ----------
  if (!urlStandard) { checks.push({ id: 'info.standard_only_site', ok: true, detail: '사본 사이트 주소(--url2)가 없어 건너뜀' }); return; }
  {
    const { context, page, log } = await openPage(browser, { width: 1440, height: 900, base: urlStandard });
    await page.waitForTimeout(2500);
    const f = await pageFacts(page);
    const facts = await page.evaluate(() => {
      const a = window.__app, d = a.district, s = a.features?.scenario;
      return {
        id: d.id, ready: d.ready, sample: d.sample, residents: d.residents.length, stations: d.stations.length, candidates: d.candidates.length, summary: d.summary,
        routes: Object.keys(d.routes).length, basemap: Boolean(d.basemap), view3dDisabled: document.getElementById('view-3d').disabled, host: Boolean(a.host),
        badges: document.querySelectorAll('#map2d .res').length, glyphs: document.querySelectorAll('#map2d .res svg').length,
        riders: s ? s.days.riders.map(x => ({ id: x.id, home: x.homeStation, place: x.placeStation })) : [],
        annual: s?.result.annual, interval: s?.result.interval?.er_official_direct_t, consensus: a.negotiation?.result.consensus.ids,
        tabs: [...document.querySelectorAll('.panel-tabs button')].map(b => b.textContent), source: s?.source,
        precomputed: s?.precomputedStrategies, speeds: [...document.getElementById('play-speed').options].map(o => Number(o.value)),
        legend: document.querySelectorAll('#map-legend .legend-res .res').length,
      };
    });
    const r0 = requestFacts(log);
    await shot(page, 'p5_standard_only_2d');
    check('p5.std.loads_with_four_files_only', f.ready && !f.fatal && facts.ready && !facts.sample && facts.summary === null && facts.routes === 0 && !facts.basemap, { fatal: f.fatal, summary: facts.summary });
    check('p5.std.no_3d_assets_requested', r0.heavy_3d === 0 && facts.view3dDisabled && !facts.host && f.map_visible, { heavy: r0.heavy_3d });
    check('p5.std.100_resident_characters_on_2d_map', facts.residents === 100 && facts.badges === 100 && facts.glyphs === 100 && facts.legend >= 6, { residents: facts.residents, badges: facts.badges });
    check('p5.std.same_tabs_as_gangseo', facts.tabs.join('|') === '현황|설치 전후 비교|에이전트 협상|주민·모형|자료·한계' && facts.source?.type === 'agents', facts.tabs);
    // 강서구(미리 계산한 전략·경로·실내 기록까지 있는 원본)와 같은 값
    const sameAnnual = reference && Object.keys(reference.annual).every(k => typeof reference.annual[k] !== 'number' || near(facts.annual[k], reference.annual[k]));
    check('p5.std.same_numbers_as_full_gangseo', Boolean(reference) && facts.consensus.join() === reference.consensus.join() && sameAnnual
      && near(facts.interval.p2_5, reference.interval.p2_5) && near(facts.interval.p97_5, reference.interval.p97_5), { consensus: facts.consensus, er: facts.annual?.er_official_direct_t, ref: reference?.annual.er_official_direct_t, interval: facts.interval, refInterval: reference?.interval });

    // 주민 캐릭터 이동: 집 → 대여소(빌리는 중) → 주행 → 대여소(반납) → 목적지
    const rider = facts.riders[0];
    if (rider) {
      await page.evaluate(id => window.__app.features.watchRider(id), rider.id);
      await page.waitForTimeout(500);
      const probe = (time) => page.evaluate(([id, t]) => {
        const a = window.__app; a.playback.setTime(t);
        const el = document.querySelector(`#map2d .leaflet-marker-icon[data-resident="${id}"]`), badge = el?.querySelector('.res');
        const box = badge?.getBoundingClientRect(), frame = document.getElementById('map2d').getBoundingClientRect();
        const px = ([lon, lat]) => { const p = a.map.map.latLngToContainerPoint([lat, lon]); return [p.x, p.y]; };
        const r = a.district.residentById.get(id);
        return { mode: el?.dataset.mode, phase: el?.dataset.phase, cls: badge?.className, at: box ? [box.left + box.width / 2 - frame.left, box.top + box.height / 2 - frame.top] : null,
          home: px(r.home), place: px(r.place), clock: document.getElementById('clock').value, tip: [...document.querySelectorAll('#map2d .stop-tip')].map(x => x.textContent) };
      }, [rider.id, time]);
      const trip = await page.evaluate(id => { const t = window.__app.days.tobe.byResident.get(id)[0]; return { segs: t.segments.map(g => ({ mode: g.mode, start: g.start_time, end: g.end_time, wait: g.wait_minutes ?? 0, n: g.geometry.coordinates.length })), dep: t.departure_time, arr: t.arrival_time }; }, rider.id);
      const [w, b, e] = trip.segs;
      const px = async ([lon, lat]) => page.evaluate(([lon, lat]) => { const p = window.__app.map.map.latLngToContainerPoint([lat, lon]); return [p.x, p.y]; }, [lon, lat]);
      const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
      const pHome = await probe(trip.dep - 1);
      const pWalk = await probe((w.start + w.end) / 2);
      const pRent = await probe(b.start + b.wait / 2);
      const pRide = await probe(b.start + b.wait + (b.end - b.start - b.wait) / 2);
      const pEnd = await probe(trip.arr + 1);
      const sFrom = await px([rider.home.lon, rider.home.lat]), sTo = await px([rider.place.lon, rider.place.lat]);
      await page.evaluate(([id, t]) => window.__app.playback.setTime(t), [rider.id, b.start + b.wait + (b.end - b.start - b.wait) / 2]);
      await shot(page, 'p5_standard_only_rider');
      check('p5.std.character_starts_at_home', pHome.phase === 'stay' && dist(pHome.at, pHome.home) < 2.5, pHome);
      check('p5.std.character_walks_to_station', pWalk.mode === 'walk' && pWalk.phase === 'move' && dist(pWalk.at, pHome.home) > 1 && pWalk.cls.includes('is-moving'), pWalk);
      check('p5.std.character_rents_at_station', pRent.mode === 'shared_bicycle' && pRent.phase === 'rent' && pRent.cls.includes('is-renting') && dist(pRent.at, sFrom) < 2.5, { ...pRent, station: sFrom });
      check('p5.std.character_rides_between_stations', pRide.mode === 'shared_bicycle' && pRide.phase === 'move' && dist(pRide.at, sFrom) > 2 && dist(pRide.at, sTo) > 2 && b.n >= 2, pRide);
      check('p5.std.character_ends_at_destination', pEnd.phase === 'stay' && dist(pEnd.at, pEnd.place) < 2.5, pEnd);
      check('p5.std.route_shows_rent_and_return_stops', pRide.tip.length === 2 && pRide.tip[0].startsWith('대여') && pRide.tip[1].startsWith('반납'), pRide.tip);
    } else check('p5.std.character_starts_at_home', false, '따릉이로 이동하는 주민이 없다');

    // 시간 슬라이더와 배속(1배~60배)
    const slider = await page.evaluate(() => {
      const el = document.getElementById('time'); el.value = '615'; el.dispatchEvent(new Event('input', { bubbles: true }));
      return { clock: document.getElementById('clock').value, time: window.__app.playback.time };
    });
    check('p5.std.time_slider_moves_the_clock', slider.clock === '10:15' && slider.time === 615, slider);
    check('p5.std.speed_options_1x_to_60x', [1, 10, 30, 60].every(v => facts.speeds.includes(v)), facts.speeds);
    const rate = async speed => {
      await page.selectOption('#play-speed', String(speed));
      await page.evaluate(() => window.__app.playback.setTime(480));
      await page.click('#play'); await page.waitForTimeout(2000);
      const mid = await page.evaluate(() => ({ t: window.__app.playback.time, stamp: performance.now() }));
      await page.waitForTimeout(2000);
      const end = await page.evaluate(() => ({ t: window.__app.playback.time, stamp: performance.now() }));
      await page.click('#play');
      return (end.t - mid.t) * 60 / ((end.stamp - mid.stamp) / 1000);      // 실제 1초에 흐른 기록 시간(초)
    };
    const rates = {};
    for (const speed of [1, 10, 60]) rates[speed] = +(await rate(speed)).toFixed(2);
    check('p5.std.playback_rate_matches_speed', [1, 10, 60].every(v => rates[v] > v * 0.6 && rates[v] < v * 1.15), rates);
    // 재생 중에 캐릭터가 실제로 움직인다(60배, 아침 출근 시간)
    await page.selectOption('#play-speed', '60');
    const moved = await page.evaluate(async () => {
      const a = window.__app; a.playback.setTime(485);
      const snap = () => [...document.querySelectorAll('#map2d .leaflet-marker-icon[data-resident]')].map(el => el.style.transform).join('|');
      const before = snap(); a.playback.play(); await new Promise(r => setTimeout(r, 2500)); a.playback.pause();
      return { changed: before !== snap(), moving: document.querySelectorAll('#map2d .res.is-moving').length, time: a.playback.time };
    });
    check('p5.std.characters_move_while_playing', moved.changed && moved.moving >= 1 && moved.time > 486, moved);

    // 비교(로짓·탄소·부트스트랩), 전략 A·B·C(화면에서 직접 계산), 주민·모형, 에이전트 협상
    await page.click('#tab-compare'); await page.waitForTimeout(300);
    const compare = await page.evaluate(() => {
      const p = document.getElementById('panel-compare');
      return { stats: [...p.querySelectorAll('.stats .stat b')].map(b => b.textContent.trim()), charts: p.querySelectorAll('svg.chart').length, interval: (p.textContent.match(/95% 구간/g) ?? []).length, chips: [...p.querySelectorAll('#plan-chips [data-plan]')].map(b => b.dataset.plan) };
    });
    check('p5.std.compare_panel_metrics_and_bootstrap', compare.stats.length === 4 && compare.stats.every(t => /\d/.test(t)) && compare.charts >= 2 && compare.interval >= 2, compare);
    const strategies = {};
    for (const key of ['A', 'B', 'C']) {
      await page.click(`#plan-chips [data-plan=${key}]`); await page.waitForTimeout(500);
      strategies[key] = await page.evaluate(() => ({ src: window.__app.scenario.source, n: window.__app.scenario.ids.length, er: window.__app.scenario.result.annual.er_official_direct_t }));
    }
    check('p5.std.strategies_computed_in_browser', !facts.precomputed && ['A', 'B', 'C'].every(k => strategies[k].src.type === 'strategy' && strategies[k].src.key === k && strategies[k].n >= 3)
      && strategies.C.er >= strategies.A.er - 1e-9, strategies);
    await page.click('#plan-chips [data-plan=agents]'); await page.waitForTimeout(400);
    await page.click('#tab-model'); await page.waitForTimeout(400);
    const model = await page.evaluate(() => {
      const p = document.getElementById('panel-model');
      return { formulas: p.querySelectorAll('.formula').length, rows: p.querySelectorAll('table.mini tbody tr').length, logit: /로짓/.test(p.textContent), bars: p.querySelectorAll('.pbar-row').length,
        probability: /따릉이 선택 확률\s*[\d.]+% →\s*[\d.]+%/.test(p.textContent.replace(/\s+/g, ' ')), verified: p.querySelector('.check')?.classList.contains('ok') ?? false };
    });
    check('p5.std.resident_model_panel', model.formulas >= 2 && model.rows >= 1 && model.bars === 7 && model.logit && model.probability && model.verified, model);
    await page.click('#tab-agents'); await page.waitForTimeout(500);
    const agents = await page.evaluate(() => { const p = document.getElementById('panel-agents'); return { cards: p.querySelectorAll('.agent-card').length, rounds: p.querySelectorAll('details.round').length, messages: p.querySelectorAll('.msg').length, sites: p.querySelectorAll('#consensus-card .site-list li').length, applied: window.__app.scenario.source.type }; });
    check('p5.std.agent_negotiation', agents.cards === 4 && agents.rounds === 5 && agents.messages >= 12 && agents.sites >= 5 && agents.applied === 'agents', agents);
    const r = requestFacts(log);
    check('p5.std.no_errors_no_failed_requests', log.errors.length === 0 && r.failed.length === 0 && r.heavy_3d === 0, { errors: log.errors.slice(0, 4), failed: r.failed.slice(0, 4), heavy: r.heavy_3d });
    checks.push({ id: 'info.standard_only_requests', ok: true, detail: { count: r.count, megabytes: r.megabytes } });
    await context.close();
  }
  // 휴대폰 크기에서도 같은 자료로 동작한다
  {
    const { context, page, log } = await openPage(browser, { width: 390, height: 844, mobile: true, base: urlStandard });
    await page.waitForTimeout(2000);
    const f = await pageFacts(page);
    const m = await page.evaluate(() => ({ badges: document.querySelectorAll('#map2d .res').length, riders: !document.getElementById('rider-field').hidden, stat: document.querySelector('#panel-compare .stats .stat b')?.textContent ?? '' }));
    await shot(page, 'p5_standard_only_mobile');
    check('p5.std.mobile_works_without_overflow', f.ready && !f.fatal && f.overflow_x <= 0 && m.badges === 100 && /\d/.test(m.stat) && log.errors.length === 0 && requestFacts(log).failed.length === 0, { overflow: f.overflow_x, badges: m.badges, errors: log.errors.slice(0, 3) });
    await context.close();
  }
};
