// 탭 "AI 에이전트 협상": 결론을 먼저 보여 주고, 과정은 접어 둔다.
//   ① 결론 요약: (핀이 있으면) 내 핀 O · △ · X 심사 요약 + AI 최종 합의안 K곳. 누르면 지도에서 그 자리로 간다.
//   ② 핵심 쟁점: 네 에이전트가 무엇을 두고 다퉜는지 말풍선 다섯 개.
//   ③ 접어 둔 것: 에이전트별 단독안과 만족도, 전체 라운드 협상 기록.
import { esc, fmt, touches } from './panels.js';
import { installChartTips } from './charts.js';
import { marksInline, decisionBadge } from './review-cards.js';
import { man, signed, kControl, wireKControl, syncKControl } from './shared.js';
import { AGENTS, ADVOCATES, KIND_LABEL } from '../engine/negotiation.js';
import { DECISION } from '../engine/review.js';
import { keyIssues } from '../engine/briefing.js';
import { PLAN_INFO } from '../scenario.js';
import { PROVIDERS, llmConfig, llmReady, rewriteRound } from '../llm/index.js';

const PLAN_ORDER = ['consensus', 'carbon', 'welfare', 'budget'];
const pct = u => `${u < 0 ? '−' : ''}${fmt(Math.abs(u) * 100)}%`;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function agentsPanel({ scenario, store, actions }) {
  let wired = null, section = null, lastCtx = null;
  let timer = null, abort = null;
  // LLM이 쓴 문장: 협상 결과(K)마다 따로 둔다
  const llm = { n: null, texts: new Map(), status: '', busy: false, show: true, model: null };

  // 문장 속 후보지 이름을 누를 수 있는 단추로 바꾼다
  function linkify(text, siteIds, result) {
    const labels = siteIds.map(id => ({ id, label: result.labelOf(id) })).filter(x => x.label).sort((a, b) => b.label.length - a.label.length);
    if (!labels.length) return esc(text);
    const pattern = new RegExp(labels.map(x => reEsc(x.label)).join('|'), 'g');
    const byLabel = new Map(labels.map(x => [x.label, x.id]));
    let out = '', last = 0;
    for (const m of text.matchAll(pattern)) {
      out += esc(text.slice(last, m.index)) + `<button type="button" class="site" data-site="${esc(byLabel.get(m[0]))}">${esc(m[0])}</button>`;
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  function messageHtml(m, result, { rewritten = true } = {}) {
    const a = AGENTS[m.agent];
    const generated = rewritten && llm.show && llm.n === result.n ? llm.texts.get(m.id) : null;
    return `<div class="msg kind-${m.kind}" data-mid="${esc(m.id)}" style="--a:${a.color};--ai:${a.ink}">
      <span class="avatar" aria-hidden="true">${esc(a.initial)}</span>
      <div class="bubble">
        <div class="who"><b>${esc(a.name)}</b><span class="kind">${esc(KIND_LABEL[m.kind] ?? m.kind)}</span>${m.to ? `<span class="to">${esc(AGENTS[m.to].name)}에게</span>` : ''}${generated ? '<span class="llm-tag" title="문장은 LLM이 다듬었고 수치는 계산값 그대로입니다">LLM 문장</span>' : ''}</div>
        <p>${linkify(generated ?? m.text, m.sites ?? [], result)}</p>
      </div>
    </div>`;
  }

  function satBars(u) {
    return `<span class="sat">${ADVOCATES.map(k => {
      const a = AGENTS[k], v = u[k];
      return `<span class="sat-row" data-tip="${esc(a.name)} 만족도 ${pct(v)}${v < 0 ? ' (자기 잣대로는 손해)' : ''}"><i class="sat-key" style="background:${a.color};color:${a.ink}">${esc(a.initial)}</i><span class="sat-track"><i style="width:${Math.max(0, Math.min(1, v)) * 100}%;background:${a.color}"></i></span><b class="${v < 0 ? 'neg' : ''}">${pct(v)}</b></span>`;
    }).join('')}</span>`;
  }

  // --- ① 결론 요약 -------------------------------------------------------------------------------
  function renderSummary() {
    const result = scenario.negotiation, cons = result.consensus, u = cons.satisfaction;
    const reviews = scenario.reviews, s = store.get();
    const applied = scenario.plan === 'consensus' && s.policy === 'tobe';
    let pinBlock = '';
    if (reviews.length) {
      const tally = { recommend: 0, adjust: 0, reconsider: 0 };
      for (const r of reviews) tally[r.mediator.key] = (tally[r.mediator.key] ?? 0) + 1;
      pinBlock = `<div class="sum-block" id="pin-summary">
        <h4>내 핀 심사 요약 <span class="muted">· ${reviews.length}곳 · 누르면 지도에서 그 핀으로 갑니다</span></h4>
        <ul class="sum-list">${reviews.map(r => `<li><button type="button" class="sum-row" data-pin-select="${esc(r.id)}"><b class="pin-no">${r.order}</b><span class="sum-name">${esc(r.label)}</span>${marksInline(r.marks)}${decisionBadge(r.mediator)}</button></li>`).join('')}</ul>
        <p class="muted">${Object.keys(DECISION).filter(k => tally[k]).map(k => `${DECISION[k].label} ${tally[k]}곳`).join(' · ')}. 심사 근거는 「입지 실험 · 비교」 탭의 심사 카드에 있습니다.</p>
      </div>`;
    }
    const phase1 = cons.phase1 < cons.ids.length ? cons.phase1 : 0;
    section.querySelector('#summary-body').innerHTML = `
      ${pinBlock}
      <div class="sum-block" id="consensus-summary">
        <h4>AI 최종 합의안 ${cons.ids.length}곳 <span class="muted">· ${cons.ids.length > 1 ? '설치 권고 순서 · ' : ''}누르면 지도에서 그 자리로 갑니다</span></h4>
        <ol class="site-cards">${cons.sites.map(st => `<li><button type="button" class="site-card${phase1 && st.order <= phase1 ? ' is-phase1' : ''}" data-site="${esc(st.id)}">
          <b class="site-no">${st.order}</b>
          <span class="site-main"><span class="site-name">${esc(st.label)}</span><small>${esc([st.category, st.transit_hub ? '환승 거점' : '', Number.isFinite(st.nearest_existing_m) ? `기존 대여소와 ${fmt(st.nearest_existing_m)}m` : ''].filter(Boolean).join(' · '))}</small>
            <small>쓰게 될 주민 ${fmt(st.users)}명(승용차 ${fmt(st.car_users)}명)${st.load_ratio > 1 ? ` · 처리 상한의 ${fmt(st.load_ratio, 1)}배` : ''}</small></span>
          <span class="site-tags">${st.supporters.length ? st.supporters.map(k => `<i class="tag-agent" style="background:${AGENTS[k].color};color:${AGENTS[k].ink}" title="${esc(AGENTS[k].name)} 단독안에도 든 곳">${esc(AGENTS[k].initial)}</i>`).join('') : '<i class="tag-agent plain" title="어느 단독안에도 없던 절충지">절충</i>'}</span>
        </button></li>`).join('')}</ol>
        <p class="sat-line">만족도 ${ADVOCATES.map(k => `<span><i class="sat-key" style="background:${AGENTS[k].color};color:${AGENTS[k].ink}">${esc(AGENTS[k].initial)}</i>${esc(AGENTS[k].name)} <b>${pct(u[k])}</b></span>`).join('')}<small class="muted">각자의 단독안을 100%로 본 값</small></p>
        ${phase1 ? `<p class="muted">굵은 테두리 ${phase1}곳이 먼저 설치하도록 권고된 곳입니다.</p>` : ''}
        <p class="plan-actions">${applied ? '<span class="applied">✓ 지도에 적용됨</span>' : '<button type="button" data-apply="consensus">합의안을 지도에 적용</button>'}<button type="button" class="ghost" data-action="open-compare">탄소 · 비용 수치 보기</button></p>
      </div>`;
    syncKControl(section.querySelector('#agents-summary'), scenario.k);
  }

  // --- ② 핵심 쟁점 -------------------------------------------------------------------------------
  function renderIssues() {
    const result = scenario.negotiation;
    section.querySelector('#issues-body').innerHTML = keyIssues(result).map(m => messageHtml(m, result, { rewritten: false })).join('');
  }

  // --- ③ 단독안과 만족도 ---------------------------------------------------------------------------
  function renderSolo() {
    const result = scenario.negotiation, s = store.get();
    const applied = s.policy === 'tobe' ? scenario.plan : null;
    const plans = PLAN_ORDER.map(key => ({ key, plan: result.plans[key], color: PLAN_INFO[key].color, title: key === 'consensus' ? 'AI 에이전트 합의안' : result.plans[key].title,
      note: key === 'consensus' ? '네 에이전트가 협상으로 정한 안' : result.plans[key].matches ?? PLAN_INFO[key].title }));
    section.querySelector('#solo-body').innerHTML = `
      <div class="plan-list" role="group" aria-label="입지안">
        ${plans.map(p => `<button type="button" class="plan-row" data-apply="${p.key}" aria-pressed="${applied === p.key}">
          <span class="plan-name"><i style="background:${p.color}"></i><b>${esc(p.title)}</b><small>${esc(p.note)} · ${p.plan.ids.length}곳</small></span>
          ${satBars(p.plan.satisfaction)}
        </button>`).join('')}
      </div>
      <p class="muted">막대는 만족도입니다. 각 에이전트가 자기 잣대만으로 고른 단독안을 100%로 놓고 그 입지안이 몇 %를 주는지 잰 값입니다. 음수는 그 잣대로 보면 설치하지 않는 것만 못하다는 뜻입니다. 단독안은 자기 잣대에 득이 되는 곳만 고르므로 ${result.n}곳보다 적을 수 있습니다. 줄을 누르면 지도에 적용됩니다.</p>
      <div class="table-scroll"><table class="mini cmp"><thead><tr><th>입지안</th><th>곳</th><th>LCA<br>순감축 t</th><th>추가 이용<br>만 건</th><th>상한 적용<br>순감축 t</th><th>상한 적용<br>톤당 만원</th></tr></thead><tbody>
        ${plans.map(p => { const v = p.plan.summary; return `<tr class="${applied === p.key ? 'current' : ''}"><th scope="row"><i style="background:${p.color}"></i>${esc(p.title)}</th><td>${v.n}</td><td class="${v.lca_t < 0 ? 'neg' : ''}">${signed(v.lca_t)}</td><td>${fmt(man(v.trips), 1)}</td><td>${signed(v.capped_t)}</td><td>${v.cost_per_capped_t ? fmt(man(v.cost_per_capped_t)) : '없음'}</td></tr>`; }).join('')}
      </tbody></table></div>
      <p class="muted">상한 적용: 새 대여소 한 곳이 하루에 처리할 수 있는 대여 · 반납을 기존 대여소 평균(${fmt(result.cap_per_station_per_day)}건)으로 보고, 넘치는 수요는 빼고 센 값입니다. 예산효율 에이전트의 잣대입니다.</p>`;
  }

  // --- ③ 전체 협상 기록 ---------------------------------------------------------------------------
  function renderLog() {
    const result = scenario.negotiation;
    const hasLlm = llm.n === result.n && llm.texts.size > 0;
    const provider = PROVIDERS[llmConfig.provider];
    section.querySelector('#log-fold > summary').innerHTML = `전체 ${result.rounds.length}라운드 협상 기록 펼쳐보기 <span class="muted">· 발언 ${result.rounds.reduce((n, r) => n + r.messages.length, 0)}건</span>`;
    section.querySelector('#log-body').innerHTML = `
      <div class="tl-tools">
        <button type="button" id="tl-play">처음부터 재생</button>
        ${hasLlm ? `<label class="check-inline"><input type="checkbox" id="tl-llm" ${llm.show ? 'checked' : ''}> LLM 문장으로 보기</label>` : ''}
        ${llmReady() ? `<button type="button" class="ghost" id="llm-run">${llm.busy ? '생성 멈추기' : hasLlm ? 'LLM으로 다시 쓰기' : `LLM으로 발언 다듬기 (${esc(provider?.name ?? '')})`}</button>` : ''}
      </div>
      <p class="muted" id="llm-status" role="status" aria-live="polite">${esc(llm.status)}</p>
      ${result.rounds.map(r => `<details class="round" open data-round="${esc(r.id)}"><summary><b>${esc(r.title)}</b><span>${esc(r.lead)}</span></summary><div class="msgs">${r.messages.map(m => messageHtml(m, result)).join('')}</div></details>`).join('')}
      <p class="muted">밑줄 친 이름을 누르면 지도에서 그 자리를 보여 줍니다. 초안 ${result.starts.length}개에서 출발해 한 곳씩 바꾸는 교환을 되풀이했고, 후보 거점 ${fmt(result.candidates)}곳 가운데 주민에게 영향을 주는 ${fmt(result.pool_size)}곳을 대상으로 신규 대여소끼리 ${fmt(result.spacing_m)}m 이상 떨어지게 골랐습니다.</p>`;
  }

  // --- 재생: 발언을 하나씩 드러낸다 ---------------------------------------------------------
  function stopPlayback() {
    if (timer) { clearTimeout(timer); timer = null; }
    for (const el of section?.querySelectorAll('.msg.pending') ?? []) el.classList.remove('pending');
    const b = section?.querySelector('#tl-play'); if (b) b.textContent = '처음부터 재생';
  }
  function startPlayback() {
    stopPlayback();
    const items = [...section.querySelectorAll('#log-body .msg')];
    if (!items.length) return;
    for (const d of section.querySelectorAll('#log-body details.round')) d.open = true;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const el of items) el.classList.add('pending');
    section.querySelector('#tl-play').textContent = '재생 멈추기';
    let i = 0;
    const step = () => {
      if (i >= items.length) { stopPlayback(); return; }
      const el = items[i++];
      el.classList.remove('pending');
      el.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
      timer = setTimeout(step, reduce ? 250 : Math.min(2600, 700 + el.textContent.length * 9));
    };
    step();
  }

  // --- LLM으로 문장 다듬기(선택. 키는 ⓘ 모형·기준 창에서 넣는다) -----------------------------------
  async function generate() {
    if (llm.busy) { abort?.abort(); return; }
    const result = scenario.negotiation;
    llm.busy = true; llm.n = result.n; llm.texts = new Map(); llm.show = true; llm.model = null;
    abort = new AbortController();
    let rejected = 0, done = 0;
    try {
      for (const round of result.rounds) {
        llm.status = `LLM이 ${round.title.split('·')[0].trim()} 발언을 쓰는 중 (${done}/${result.rounds.length})`;
        renderLog();
        const out = await rewriteRound({ round, negotiation: result, districtName: lastCtx.district.name, signal: abort.signal });
        if (scenario.negotiation !== result) return;                       // 쓰는 동안 K가 바뀌었다
        for (const [id, text] of out.texts) llm.texts.set(id, text);
        rejected += out.rejected; llm.model = out.model; done += 1;
      }
      llm.status = `LLM 문장 ${llm.texts.size}건을 만들었습니다(${llm.model}). 입지와 수치는 계산값 그대로입니다.${rejected ? ` 수치가 달라진 ${rejected}건은 원래 문장을 그대로 둡니다.` : ''}`;
    } catch (error) {
      llm.status = `LLM 호출이 끝나지 않았습니다: ${error.message} ${llm.texts.size ? '받은 데까지만 LLM 문장으로 보여 줍니다.' : '원래 문장으로 보여 줍니다.'}`;
    } finally {
      llm.busy = false; abort = null;
      if (section) renderLog();
    }
  }

  function wire(el) {
    section = el;
    el.innerHTML = `
      <div class="card" id="agents-summary">
        <div class="summary-head"><h3>결론 요약</h3>${kControl(scenario.k, { label: '추천 입지 수' })}</div>
        <div id="summary-body"></div>
      </div>
      <div class="card" id="issues-card">
        <h3>핵심 쟁점 <span class="muted">· 네 에이전트가 무엇을 두고 다퉜나</span></h3>
        <div id="issues-body" class="msgs"></div>
        <p class="muted">주민 한 사람 한 사람의 수단 선택은 수식 모형이 계산하고, 에이전트는 그 계산값을 근거로 어디에 놓을지만 다툽니다.</p>
      </div>
      <details class="card fold" id="solo-fold"><summary>에이전트별 단독안과 만족도 비교</summary><div class="fold-body" id="solo-body"></div></details>
      <details class="card fold" id="log-fold"><summary>전체 5라운드 협상 기록 펼쳐보기</summary><div class="fold-body" id="log-body"></div></details>`;
    el.addEventListener('click', e => {
      const hit = sel => { const t = e.target.closest(sel); return t && el.contains(t) ? t : null; };
      let t;
      if ((t = hit('[data-site]'))) { actions.focusSites([t.dataset.site]); return; }
      if ((t = hit('[data-pin-select]'))) { actions.selectPin(t.dataset.pinSelect, { focus: true }); return; }
      if ((t = hit('[data-apply]'))) { stopPlayback(); actions.setPlan(t.dataset.apply); return; }
      if (hit('#tl-play')) { if (timer) stopPlayback(); else startPlayback(); return; }
      if (hit('#llm-run')) { generate(); return; }
      if ((t = hit('[data-action]')) && t.dataset.action === 'open-compare') actions.openTab('compare');
    });
    el.addEventListener('change', e => {
      if (e.target.id === 'tl-llm') { llm.show = e.target.checked; renderLog(); }
    });
    el.querySelector('#log-fold').addEventListener('toggle', e => { if (!e.target.open) stopPlayback(); });
    wireKControl(el.querySelector('#agents-summary'), k => { stopPlayback(); abort?.abort(); actions.setK(k); });
    installChartTips(el);
    wired = el;
  }

  return {
    id: 'agents', title: 'AI 에이전트 협상', short: 'AI 협상', order: 20,
    render(el, ctx, reason) {
      if (wired !== el) wire(el);
      lastCtx = ctx;
      if (!touches(reason, ['district', 'plan', 'k', 'pins', 'policy', 'llm'])) return;
      if (llm.n !== null && llm.n !== scenario.negotiation.n && !llm.busy) { llm.texts = new Map(); llm.n = null; llm.status = ''; }
      renderSummary();
      renderSolo();
      if (touches(reason, ['district', 'k', 'llm'])) { stopPlayback(); renderIssues(); renderLog(); }
    },
    dispose() { stopPlayback(); abort?.abort(); },
  };
}
