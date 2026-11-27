// 탭 "에이전트 협상": 후보지 가운데 어디에 놓을지를 네 에이전트가 협상하는 과정과 결과.
// 대화 문장은 기본이 규칙 엔진이고(키 없이 동작), 설정에서 키를 넣으면 LLM이 같은 사실로 문장을 새로 쓴다.
import { esc, fmt } from './panels.js';
import { installChartTips } from './charts.js';
import { AGENTS, ADVOCATES, KIND_LABEL, N_MIN, N_MAX } from '../engine/negotiation.js';
import { PROVIDERS, llmConfig, llmReady, rewriteRound } from '../llm/index.js';

const PLAN_ORDER = ['consensus', 'carbon', 'welfare', 'budget', 'A'];
export const PLAN_COLOR = { consensus: '#6250d6', carbon: '#1baf7a', welfare: '#2a78d6', budget: '#eda100', A: '#eb6834' };
const man = v => v / 1e4;
const signed = (v, d = 1) => `${v < 0 ? '−' : ''}${fmt(Math.abs(v), d)}`;
const pct = u => `${u < 0 ? '−' : ''}${fmt(Math.abs(u) * 100)}%`;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function agentsPanel({ nego, scenario, focusSites, openCompare }) {
  let wired = null, section = null, lastCtx = null;
  let timer = null, abort = null;
  // LLM이 쓴 문장: 협상 결과(N)마다 따로 둔다
  const llm = { n: null, texts: new Map(), status: '', busy: false, show: true, model: null };

  const plansOf = result => PLAN_ORDER.map(key => {
    const p = result.plans[key] ?? result.reference[key];
    if (!p) return null;
    const title = key === 'A' ? '전략 A · 현행 입지 기준' : p.title;
    const note = key === 'A' ? '대중교통 거점, 500m 이격, 상권 밀도순(5편)' : key === 'consensus' ? '네 에이전트가 협상으로 정한 안' : p.matches ?? '예산효율 잣대만으로 고른 안';
    return { key, title, note, color: PLAN_COLOR[key], plan: p };
  }).filter(Boolean);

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

  function messageHtml(m, result) {
    const a = AGENTS[m.agent];
    const generated = llm.show && llm.n === result.n ? llm.texts.get(m.id) : null;
    return `<div class="msg kind-${m.kind}" data-mid="${m.id}" style="--a:${a.color};--ai:${a.ink}">
      <span class="avatar" aria-hidden="true">${esc(a.initial)}</span>
      <div class="bubble">
        <div class="who"><b>${esc(a.name)}</b><span class="kind">${esc(KIND_LABEL[m.kind] ?? m.kind)}</span>${m.to ? `<span class="to">${esc(AGENTS[m.to].name)}에게</span>` : ''}${generated ? '<span class="llm-tag" title="문장은 LLM이 썼고 수치는 계산 엔진 값입니다">LLM 문장</span>' : ''}</div>
        <p>${linkify(generated ?? m.text, m.sites, result)}</p>
      </div>
    </div>`;
  }

  function satBars(u) {
    return `<span class="sat">${ADVOCATES.map(k => {
      const a = AGENTS[k], v = u[k];
      return `<span class="sat-row" data-tip="${esc(a.name)} 만족도 ${pct(v)}${v < 0 ? ' (자기 잣대로는 손해)' : ''}"><i class="sat-key" style="background:${a.color};color:${a.ink}">${esc(a.initial)}</i><span class="sat-track"><i style="width:${Math.max(0, Math.min(1, v)) * 100}%;background:${a.color}"></i></span><b class="${v < 0 ? 'neg' : ''}">${pct(v)}</b></span>`;
    }).join('')}</span>`;
  }

  function render(ctx) {
    const result = nego.result;
    const C = result.candidates, cons = result.plans.consensus, u = result.consensus.satisfaction;
    const applied = nego.appliedKey();
    const plans = plansOf(result);
    const provider = PROVIDERS[llmConfig.provider];
    const hasLlm = llm.n === result.n && llm.texts.size > 0;
    const agentScore = k => {
      const s = cons.summary;
      const value = k === 'carbon' ? `${signed(s.lca_t)} t/년` : k === 'welfare' ? `${fmt(man(s.trips), 1)}만 건/년` : `${signed(s.capped_t)} t/년`;
      return `<p class="agent-score"><span>합의안에서 ${esc(AGENTS[k].metric)}</span><b>${value}</b><small>단독안의 ${pct(u[k])}</small></p>`;
    };

    section.querySelector('#agents-body').innerHTML = `
      <div class="agents-grid">
        ${ADVOCATES.map(k => { const a = AGENTS[k]; return `<div class="agent-card" style="--a:${a.color};--ai:${a.ink}"><span class="avatar" aria-hidden="true">${esc(a.initial)}</span><div><b>${esc(a.name)}</b><small>${esc(a.goal)}</small>${agentScore(k)}</div></div>`; }).join('')}
        <div class="agent-card" style="--a:${AGENTS.mediator.color};--ai:${AGENTS.mediator.ink}"><span class="avatar" aria-hidden="true">${esc(AGENTS.mediator.initial)}</span><div><b>${esc(AGENTS.mediator.name)}</b><small>${esc(AGENTS.mediator.goal)}</small>
          <p class="agent-score"><span>합의안의 최저 만족도</span><b>${pct(u.min)}</b><small>단독안 가운데 최고는 ${pct(Math.max(...ADVOCATES.map(k => result.plans[k].satisfaction.min)))}</small></p></div></div>
      </div>

      <div class="card" id="plan-compare">
        <h3>입지안 비교 <span class="muted">· 누르면 지도와 탄소 차트에 바로 적용됩니다</span></h3>
        <div class="plan-list" role="group" aria-label="입지안">
          ${plans.map(p => `<button type="button" class="plan-row" data-apply="${p.key}" aria-pressed="${applied === p.key}">
            <span class="plan-name"><i style="background:${p.color}"></i><b>${esc(p.title)}</b><small>${esc(p.note)} · ${p.plan.ids.length}곳</small></span>
            ${satBars(p.plan.satisfaction)}
          </button>`).join('')}
        </div>
        <p class="muted">막대는 만족도입니다. 각 에이전트가 자기 잣대만으로 고른 단독안을 100%로 놓고 그 입지안이 몇 %를 주는지 잰 값입니다. 음수는 그 잣대로 보면 설치하지 않는 것만 못하다는 뜻입니다.</p>
        <details class="table-view"><summary>표로 보기</summary><div class="table-scroll"><table class="mini cmp"><thead><tr><th>입지안</th><th>곳</th><th>LCA<br>순감축 t</th><th>추가 이용<br>만 건</th><th>상한 적용<br>순감축 t</th><th>상한 적용<br>톤당 만원</th><th>만족도<br>탄·복·예</th></tr></thead><tbody>
          ${plans.map(p => { const s = p.plan.summary, v = p.plan.satisfaction; return `<tr${applied === p.key ? ' class="current"' : ''}><th scope="row"><i style="background:${p.color}"></i>${esc(p.title)}</th><td>${s.n}</td><td>${signed(s.lca_t)}</td><td>${fmt(man(s.trips), 1)}</td><td>${signed(s.capped_t)}</td><td>${s.cost_per_capped_t ? fmt(man(s.cost_per_capped_t)) : '–'}</td><td>${pct(v.carbon)} · ${pct(v.welfare)} · ${pct(v.budget)}</td></tr>`; }).join('')}
        </tbody></table></div></details>
        <p class="plan-actions"><button type="button" id="to-compare" class="ghost">지금 입지안의 탄소 차트 보기(설치 전후 비교 탭)</button></p>
      </div>

      <div class="card" id="timeline">
        <h3>협상 과정 <span class="muted">· ${result.rounds.length}라운드 · 발언 ${result.rounds.reduce((s, r) => s + r.messages.length, 0)}건</span></h3>
        <div class="tl-tools">
          <button type="button" id="tl-play">처음부터 재생</button>
          <button type="button" id="tl-all" class="ghost">전체 보기</button>
          ${hasLlm ? `<label class="check-inline"><input type="checkbox" id="tl-llm" ${llm.show ? 'checked' : ''}> LLM 문장으로 보기</label>` : ''}
        </div>
        ${result.rounds.map(r => `<details class="round" open data-round="${r.id}"><summary><b>${esc(r.title)}</b><span>${esc(r.lead)}</span></summary><div class="msgs">${r.messages.map(m => messageHtml(m, result)).join('')}</div></details>`).join('')}
        <p class="muted">밑줄 친 후보지 이름을 누르면 지도에서 위치를 보여 줍니다. 발언의 수치는 모두 계산 엔진이 낸 값입니다.</p>
      </div>

      <div class="card" id="consensus-card">
        <h3>최종 합의안 ${cons.ids.length}곳 <span class="muted">· 설치 권고 순서</span></h3>
        <ol class="site-list">
          ${result.consensus.sites.map(s => `<li${s.order <= result.consensus.phase1 && result.consensus.phase1 < cons.ids.length ? ' class="phase1"' : ''}>
            <button type="button" class="site" data-site="${esc(s.id)}">${esc(s.label)}</button>
            <span class="site-meta">${esc(s.category ?? '')}${s.transit_hub ? ' · 환승 거점' : ''}${s.nearest_existing_m ? ` · 기존 대여소와 ${fmt(s.nearest_existing_m)}m` : ''}</span>
            <span class="site-tags">${s.supporters.length ? s.supporters.map(k => `<i class="tag-agent" style="background:${AGENTS[k].color};color:${AGENTS[k].ink}" title="${esc(AGENTS[k].name)} 단독안에도 든 곳">${esc(AGENTS[k].initial)}</i>`).join('') : '<i class="tag-agent plain" title="어느 단독안에도 없던 절충지">절충</i>'}</span>
            <span class="site-nums">쓰게 될 주민 ${s.users}명(승용차 ${s.car_users}명) · 빼면 LCA ${signed(-s.marginal.carbon)} t, 이용 ${signed(-man(s.marginal.welfare))}만 건 · 하루 대여·반납 ${fmt(s.load_per_day)}건${s.load_ratio > 1 ? `(상한의 ${fmt(s.load_ratio, 1)}배)` : ''}</span>
          </li>`).join('')}
        </ol>
        ${result.consensus.phase1 < cons.ids.length ? `<p class="muted">굵은 테두리 ${result.consensus.phase1}곳이 예산효율 에이전트가 권한 1단계입니다. 이 ${result.consensus.phase1}곳만으로 상한 적용 순감축의 ${fmt(100 * result.consensus.cumulative_capped_t[result.consensus.phase1 - 1] / cons.summary.capped_t)}%를 얻습니다.</p>` : ''}
        <p class="muted">초안 ${result.starts.length}개에서 출발해 한 곳씩 바꾸는 교환을 되풀이했고, 한 곳을 바꾼 ${fmt(result.consensus.pareto.swaps_checked)}가지 조합 가운데 세 잣대가 모두 더 좋은 안은 ${result.consensus.pareto.dominating}개입니다. 후보지 ${fmt(C)}곳 가운데 주민 ${fmt(ctx.district.residents.length)}명에게 영향을 주는 ${fmt(result.pool_size)}곳을 대상으로, 신규 대여소끼리 ${fmt(result.spacing_m)}m 이상 떨어지게 골랐습니다.</p>
        <p class="plan-actions"><button type="button" data-apply="consensus">합의안을 지도에 적용</button></p>
      </div>`;

    section.querySelector('#n-range').value = String(result.n);
    section.querySelector('#n-out').textContent = String(result.n);
    section.querySelector('#llm-mode').textContent = llmReady() ? `대화 문장 · ${provider.name} (${llmConfig.model || provider.defaultModel})` : '대화 문장 · 규칙 엔진(키 없이 동작)';
    section.querySelector('#llm-run').hidden = !llmReady();
    section.querySelector('#llm-run').textContent = llm.busy ? '생성 멈추기' : hasLlm ? 'LLM으로 다시 생성' : 'LLM으로 대화 생성';
    section.querySelector('#llm-status').textContent = llm.status;
  }

  // --- 재생: 발언을 하나씩 드러낸다 ---------------------------------------------------------
  function stopPlayback() {
    if (timer) { clearTimeout(timer); timer = null; }
    for (const el of section?.querySelectorAll('.msg.pending') ?? []) el.classList.remove('pending');
    const b = section?.querySelector('#tl-play'); if (b) b.textContent = '처음부터 재생';
  }
  function startPlayback() {
    stopPlayback();
    const items = [...section.querySelectorAll('#timeline .msg')];
    if (!items.length) return;
    for (const d of section.querySelectorAll('#timeline details.round')) d.open = true;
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

  // --- LLM으로 문장 생성(선택) ---------------------------------------------------------------
  async function generate() {
    if (llm.busy) { abort?.abort(); return; }
    const result = nego.result;
    llm.busy = true; llm.n = result.n; llm.texts = new Map(); llm.show = true; llm.model = null;
    abort = new AbortController();
    let rejected = 0, done = 0;
    try {
      for (const round of result.rounds) {
        llm.status = `LLM이 ${round.title.split('·')[0].trim()} 발언을 쓰는 중 (${done}/${result.rounds.length})`;
        render(lastCtx);
        const out = await rewriteRound({ round, negotiation: result, districtName: lastCtx.district.name, signal: abort.signal });
        if (nego.result !== result) return;                       // 생성하는 동안 N이 바뀌었다
        for (const [id, text] of out.texts) llm.texts.set(id, text);
        rejected += out.rejected; llm.model = out.model; done += 1;
      }
      llm.status = `LLM 문장 ${llm.texts.size}건을 만들었습니다(${llm.model}). 입지와 수치는 계산 엔진 값 그대로입니다.${rejected ? ` 수치가 원문과 달라진 ${rejected}건은 규칙 엔진 문장을 그대로 둡니다.` : ''}`;
    } catch (error) {
      llm.status = `LLM 호출이 끝나지 않았습니다: ${error.message} ${llm.texts.size ? '받은 데까지만 LLM 문장으로 보여 줍니다.' : '규칙 엔진 문장으로 보여 줍니다.'}`;
    } finally {
      llm.busy = false; abort = null;
      if (section) render(lastCtx);
    }
  }

  // --- 설정 창 -------------------------------------------------------------------------------
  function dialog() {
    let d = document.getElementById('llm-dialog');
    if (d) return d;
    d = document.createElement('dialog');
    d.id = 'llm-dialog';
    d.className = 'dialog';
    d.innerHTML = `<form method="dialog">
      <h3>대화 문장을 누가 쓸까요</h3>
      <p>기본은 규칙 엔진이라 키 없이 그대로 동작합니다. 키를 넣으면 같은 협상 결과를 바탕으로 LLM이 각 에이전트의 발언을 새로 씁니다. 어느 쪽이든 입지와 수치는 계산 엔진이 정하고, 주민의 수단 선택은 수식 모형이 계산합니다.</p>
      <fieldset class="radio-set"><legend>방식</legend>
        <label><input type="radio" name="llm-provider" value="none"> 규칙 엔진(키 없음)</label>
        ${Object.values(PROVIDERS).map(p => `<label><input type="radio" name="llm-provider" value="${p.id}"> ${esc(p.name)}</label>`).join('')}
      </fieldset>
      <label class="field-col">API 키<input type="password" id="llm-key" autocomplete="off" spellcheck="false" placeholder="본인 키"></label>
      <label class="field-col">모델<input type="text" id="llm-model" list="llm-models" autocomplete="off" spellcheck="false"><datalist id="llm-models"></datalist></label>
      <p class="muted">키는 이 탭의 메모리에만 두고 어디에도 저장하지 않습니다. 새로 고치면 지워집니다. 요청은 이 브라우저에서 고른 회사의 API로 바로 가고, 요금은 그 키의 계정에 붙습니다. 여럿이 쓰는 기기에서는 넣지 마세요.</p>
      <menu><button type="submit" value="cancel" class="ghost">닫기</button><button type="submit" value="save" id="llm-save">적용</button></menu>
    </form>`;
    document.body.appendChild(d);
    const sync = () => {
      const id = d.querySelector('input[name="llm-provider"]:checked')?.value ?? 'none', p = PROVIDERS[id];
      d.querySelector('#llm-key').disabled = !p; d.querySelector('#llm-model').disabled = !p;
      d.querySelector('#llm-key').placeholder = p?.keyHint ?? '키 없이 동작';
      d.querySelector('#llm-models').innerHTML = (p?.models ?? []).map(m => `<option value="${esc(m)}"></option>`).join('');
      if (p && !p.models.includes(d.querySelector('#llm-model').value) && d.dataset.provider !== id) d.querySelector('#llm-model').value = p.defaultModel;
      if (!p) d.querySelector('#llm-model').value = '';
      d.dataset.provider = id;
    };
    d.addEventListener('change', e => { if (e.target.name === 'llm-provider') sync(); });
    d.addEventListener('close', () => {
      if (d.returnValue !== 'save') return;
      const id = d.querySelector('input[name="llm-provider"]:checked')?.value ?? 'none';
      llmConfig.provider = PROVIDERS[id] ? id : 'none';
      llmConfig.apiKey = PROVIDERS[id] ? d.querySelector('#llm-key').value : '';
      llmConfig.model = PROVIDERS[id] ? d.querySelector('#llm-model').value.trim() : '';
      if (!llmReady()) { llmConfig.provider = 'none'; llm.texts = new Map(); llm.status = ''; }
      else llm.status = '적용했습니다. "LLM으로 대화 생성"을 누르면 발언을 새로 씁니다.';
      if (section) render(lastCtx);
    });
    d.sync = sync;
    return d;
  }
  function openDialog() {
    const d = dialog();
    for (const r of d.querySelectorAll('input[name="llm-provider"]')) r.checked = r.value === llmConfig.provider;
    d.querySelector('#llm-key').value = llmConfig.apiKey;
    d.querySelector('#llm-model').value = llmConfig.model;
    d.dataset.provider = '';
    d.sync();
    d.returnValue = '';
    d.showModal();
  }

  function wire(el) {
    section = el;
    el.innerHTML = `
      <div class="card" id="agents-head">
        <h3>어디에 놓을지는 네 에이전트가 협상합니다</h3>
        <p><b>주민의 수단 선택은 LLM이 아니라 수식 모형이 계산합니다.</b> 에이전트는 그 계산값을 근거로 후보지 가운데 어디에 놓을지만 정합니다. 탄소감축, 교통복지, 예산효율 에이전트가 각자의 잣대로 다투고 정책조정 에이전트가 타협안을 확정합니다.</p>
        <label class="k-row"><span>추천 입지 수 <b id="n-out">5</b>곳</span>
          <input type="range" id="n-range" min="${N_MIN}" max="${N_MAX}" step="1" value="5" aria-label="추천 입지 수 N"></label>
        <div class="llm-row"><span class="badge" id="llm-mode"></span><button type="button" class="ghost" id="llm-open">문장 생성 설정</button><button type="button" id="llm-run" hidden>LLM으로 대화 생성</button></div>
        <p class="muted" id="llm-status" role="status" aria-live="polite"></p>
      </div>
      <div id="agents-body" class="stack"></div>`;
    el.addEventListener('click', e => {
      const site = e.target.closest('[data-site]');
      if (site) { focusSites([site.dataset.site]); return; }
      const apply = e.target.closest('[data-apply]');
      if (apply) { stopPlayback(); nego.applyPlan(apply.dataset.apply); return; }
      if (e.target.closest('#tl-play')) { if (timer) stopPlayback(); else startPlayback(); return; }
      if (e.target.closest('#tl-all')) { stopPlayback(); for (const d of el.querySelectorAll('details.round')) d.open = true; return; }
      if (e.target.closest('#llm-open')) { openDialog(); return; }
      if (e.target.closest('#llm-run')) { generate(); return; }
      if (e.target.closest('#to-compare')) openCompare();
    });
    el.addEventListener('change', e => {
      if (e.target.id === 'tl-llm') { llm.show = e.target.checked; render(lastCtx); }
    });
    el.querySelector('#n-range').addEventListener('input', e => {
      el.querySelector('#n-out').textContent = e.target.value;
      stopPlayback(); abort?.abort();
      nego.setCount(Number(e.target.value));
    });
    installChartTips(el);
    wired = el;
  }

  return {
    id: 'agents', title: '에이전트 협상', order: 30,
    render(el, ctx, reason) {
      if (wired !== el) wire(el);
      lastCtx = ctx;
      if (reason && !['district', 'scenario', 'negotiation'].includes(reason)) return;
      if (llm.n !== null && llm.n !== nego.result.n && !llm.busy) { llm.texts = new Map(); llm.n = null; llm.status = ''; }
      stopPlayback();
      render(ctx);
    },
    dispose() { stopPlayback(); abort?.abort(); },
  };
}
