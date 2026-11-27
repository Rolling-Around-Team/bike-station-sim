// 기능 모듈 연결 지점: 계산 엔진, 설치 전후 비교, 에이전트 협상, 주민 모형 패널을 화면에 붙인다.
import { createScenario, STRATEGY_INFO, K_MIN, K_MAX, RIDER_MIN_DP } from './scenario.js';
import { toMinutes } from './world/day-builder.js';
import { createNegotiator, N_DEFAULT, N_MIN, N_MAX } from './engine/negotiation.js';
import { comparePanel } from './ui/compare-panel.js';
import { agentsPanel, PLAN_COLOR } from './ui/agents-panel.js';
import { modelPanel } from './ui/model-panel.js';
import { fmt } from './ui/panels.js';

export async function installFeatures({ app, store, ctx, renderFrame, rebuildDays }) {
  const district = app.district;
  const query = new URLSearchParams(location.search);
  const plans = [];                                   // 전략 A·B·C 밖의 입지안(에이전트 합의안)
  if (!store.get().basis) store.set({ basis: query.get('basis') === 'survey' ? 'survey' : 'direct', boundary: query.get('boundary') === 'lca' ? 'lca' : 'official' });

  let negotiator = null;
  const scenario = createScenario({ district, params: app.params, onChange: () => sync('scenario'), strategyFallback: (key, k) => negotiator?.strategy(key, k) ?? [] });
  app.scenario = scenario;

  // --- 에이전트 협상: 추천 입지 수 N마다 결과를 한 번 계산해 둔다 ---------------------------------
  const settings = app.config.negotiation ?? {};
  negotiator = createNegotiator(scenario.engine, district, settings);
  const clampN = n => Math.min(N_MAX, Math.max(N_MIN, Math.round(Number(n)) || N_DEFAULT));
  const nego = {
    n: clampN(query.get('n') ?? settings.default_n ?? N_DEFAULT),
    get result() { return negotiator.negotiate(this.n); },
    // 지금 지도에 적용된 입지안이 협상 탭의 어느 줄인지
    appliedKey() {
      const s = scenario.source;
      if (s.type === 'agents') return 'consensus';
      if (s.type === 'solo') return s.key;
      return s.type === 'strategy' && s.key === 'A' && s.k === this.n ? 'A' : null;
    },
    applyPlan(key = 'consensus') {
      if (key === 'A') { scenario.setStrategy('A', this.n); return; }
      const p = this.result.plans[key];
      if (p) scenario.setPlan(p.ids, { type: key === 'consensus' ? 'agents' : 'solo', key, n: this.n, label: p.title });
    },
    setCount(n) {
      const next = clampN(n);
      if (next === this.n) return;
      const key = this.appliedKey();
      this.n = next;
      if (key) this.applyPlan(key); else sync('negotiation');
    },
  };
  app.negotiation = nego;
  plans.push({
    key: 'agents', label: '합의안', title: '네 에이전트 협상', color: PLAN_COLOR.consensus, sourceType: 'agents',
    available: () => true, apply: () => nego.applyPlan('consensus'), result: () => nego.result.plans.consensus.summary.result,
    count: () => nego.n, setCount: n => nego.setCount(n), min: N_MIN, max: N_MAX,
  });

  // 대화에서 후보지 이름을 눌렀을 때: 지도에서 위치를 보여 준다(3D에서는 세워진 대여소로 간다)
  function focusSites(ids) {
    if (store.get().view === '3d' && app.host) {
      const standing = ids.find(id => scenario.ids.includes(id));
      if (standing && store.get().policy === 'tobe') { app.host.view('station', standing); return; }
      store.set({ view: '2d' });        // 지금 3D에 서 있지 않은 후보지는 2D 지도에서 보여 준다
    }
    app.map?.setHighlight(ids);
    app.map?.focusCandidates(ids);
    if (matchMedia('(max-width: 768px)').matches) document.getElementById('stage-body').scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // --- 따릉이로 이동하는 주민 보기 -------------------------------------------------------------------
  // 목록에서 고르면 그 주민을 선택하고, 집을 나서기 직전 시각으로 옮긴 뒤(3D에서는 가까이 따라가며) 보여 준다.
  const riderField = document.getElementById('rider-field'), riderSelect = document.getElementById('rider-select');
  const shortMode = text => String(text ?? '').split(',')[0];
  function renderRiders() {
    const riders = scenario.ids.length ? scenario.days.riders : [];
    riderField.hidden = !riders.length;
    const head = document.createElement('option');
    head.value = ''; head.textContent = riders.length ? `${riders.length}명 가운데 고르기` : '';
    riderSelect.replaceChildren(head, ...riders.map(x => {
      const o = document.createElement('option');
      o.value = x.id;
      o.textContent = `${x.id} · ${shortMode(x.baselineMode)} → 따릉이 · ${x.depart} 출발 · +${fmt(x.dp * 100, 1)}%p`;
      return o;
    }));
    riderSelect.value = riders.some(x => x.id === store.get().selectedResident) ? store.get().selectedResident : '';
  }
  function watchRider(id, { leg = 'out' } = {}) {
    const info = scenario.days.riders.find(x => x.id === id);
    if (!info) return false;
    app.playback.pause();
    store.set({ policy: 'tobe', selectedResident: id });
    app.playback.setTime(Math.max(0, toMinutes(leg === 'back' ? info.returnDepart : info.depart) - 2));
    if (store.get().view === '3d' && app.host) { renderFrame({ force: true }); app.host.view('follow', id); renderFrame({ force: true }); }
    else app.map?.focusResident?.(id);
    riderSelect.value = id;
    return true;
  }
  const onRiderChange = () => { if (riderSelect.value) watchRider(riderSelect.value); };
  riderSelect.addEventListener('change', onRiderChange);
  // 처음 보여 줄 주민: 따릉이로 바꾸는 주민 가운데 승용차 전환 후보를 먼저(순감축이 생기는 이동이다)
  const leadRider = () => { const top = scenario.days.riders.slice(0, 5); return top.find(x => x.directCar) ?? top[0] ?? null; };

  app.panels.register(comparePanel({ scenario, store, plans }));
  const agents = agentsPanel({ nego, scenario, focusSites, openCompare: () => app.panels.select('compare') });
  app.panels.register(agents);
  app.panels.register(modelPanel({ scenario, store }));

  function sync(reason) {
    const hasPlan = scenario.ids.length > 0;
    // 지도: 고른 후보지와, 따릉이 확률이 오른 주민 강조
    app.map?.setSelection(scenario.ids);
    app.map?.setHighlight([]);
    const res = scenario.result;
    const maxDp = Math.max(1e-9, ...res.dp);
    const emphasis = new Map();
    res.dp.forEach((v, i) => { if (v > 0) emphasis.set(district.residents[i].id, Math.sqrt(v / maxDp)); });
    app.map?.setEmphasis(emphasis);
    // 하루 기록(설치 전·후)과 설치 전후 단추
    rebuildDays({ asis: scenario.days.asis, tobe: scenario.days.tobe });
    document.getElementById('policy-tobe').disabled = !hasPlan;
    store.set({ policy: hasPlan ? 'tobe' : 'asis' });
    const note = document.getElementById('stage-note');
    if (hasPlan) {
      const n = scenario.days.riders.length, src = scenario.source;
      const name = src.type === 'agents' ? '에이전트 합의안 · ' : src.type === 'solo' ? `${src.label} · ` : src.type === 'strategy' ? `${STRATEGY_INFO[src.key].label} · ` : '';
      note.textContent = `${name}신규 ${scenario.ids.length}곳 · 대여소가 가까워진 주민 ${emphasis.size}명` + (n ? ` · 따릉이로 이동 ${n}명` : '');
      // 자세한 설명은 마우스를 올렸을 때만 보인다
      note.title = n ? `재생에서는 따릉이 확률이 1%p 넘게 오른 주민 ${n}명이 따릉이로 이동합니다. 모형이 계산한 기대 전환은 ${district.residents.length}명 중 ${fmt(scenario.days.expectedSwitchersPerDay, 2)}명입니다.` : '';
    } else {
      note.textContent = '';
      note.title = '';
    }
    renderRiders();
    app.panels.update(ctx(), reason);
  }

  const unsubscribe = store.subscribe((state, changed) => {
    if (changed.includes('basis')) app.panels.update(ctx(), 'basis');
    if (changed.includes('boundary')) app.panels.update(ctx(), 'boundary');
    if (changed.includes('selectedResident')) riderSelect.value = scenario.days.riders.some(x => x.id === state.selectedResident) && scenario.ids.length ? state.selectedResident : '';
  });

  // 처음 보여 줄 입지안: 기본은 에이전트 합의안(N곳). 주소의 ?strategy=C&k=10 처럼 전략을 지정할 수도 있다.
  const wanted = query.get('strategy');
  if (wanted === 'none') sync('scenario');
  else if (STRATEGY_INFO[wanted] && scenario.hasStrategies) scenario.setStrategy(wanted, Math.min(K_MAX, Math.max(K_MIN, Number(query.get('k')) || 10)));
  else nego.applyPlan('consensus');

  // 주소에 주민·시각을 지정하지 않았으면, 따릉이로 바꾸는 주민이 집을 나서기 직전부터 보여 준다
  if (!query.get('resident') && !query.get('t') && scenario.ids.length) {
    const lead = leadRider();
    if (lead) { store.set({ selectedResident: lead.id }); app.playback.setTime(Math.max(0, toMinutes(lead.depart) - 2)); }
  }

  return {
    hasScenario: true,
    scenario, plans, sync, negotiation: nego, watchRider, leadRider, riderMinDp: RIDER_MIN_DP,
    toggleCandidate: id => scenario.toggle(id),
    dispose() { unsubscribe(); agents.dispose(); riderSelect.removeEventListener('change', onRiderChange); riderField.hidden = true; },
  };
}
