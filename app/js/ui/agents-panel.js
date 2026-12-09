// 탭 "AI 에이전트 협상": 탭 1의 AI 맞춤 추천을 네 에이전트가 어떻게 설득하고 양보해 정했는지만 보여 준다.
//   ① 협상 조건 한 줄과 세 에이전트의 합의 만족도
//   ② 핵심 설득 · 타협 대화(말풍선 4~5개). 이름과 수치는 지금 조건(기존 대여소 + 내 핀)에서 계산한 값이다.
//   ③ 접어 둔 것: 라운드별 전체 발언
// 목표 곳수를 내 핀으로 다 채웠으면 ②에 그 조합 전체에 대한 합동 총평과 개선 권고를 싣는다(③은 없다).
import { esc, fmt, touches } from './panels.js';
import { AGENTS, ADVOCATES, KIND_LABEL } from '../engine/negotiation.js';
import { PROVIDERS, llmConfig, llmReady, rewriteRound } from '../llm/index.js';

const pct = u => `${u < 0 ? '−' : ''}${fmt(Math.abs(u) * 100)}%`;
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MARK_OF = [['O', 'O'], ['△', 'T'], ['X', 'X']];

export function agentsPanel({ scenario, actions }) {
  let wired = null, section = null, lastCtx = null, abort = null;
  // LLM이 다듬은 문장: 협상 결과마다 따로 둔다(조건이 바뀌면 버린다)
  const llm = { result: null, texts: new Map(), status: '', busy: false, show: true, model: null };
  const labelOf = id => scenario.negotiator.labelOf(id);

  // 문장 속 후보지 이름을 지도와 이어지는 단추로 바꾼다
  function linkify(text, siteIds) {
    const labels = siteIds.map(id => ({ id, label: labelOf(id) })).filter(x => x.label).sort((a, b) => b.label.length - a.label.length);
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

  function bubble(m, generated = null) {
    const a = AGENTS[m.agent];
    return `<div class="msg kind-${m.kind}" data-mid="${esc(m.id)}" data-agent="${m.agent}" style="--a:${a.color};--ai:${a.ink}">
      <span class="avatar" aria-hidden="true">${esc(a.initial)}</span>
      <div class="bubble">
        <div class="who"><b>${esc(a.name)}</b><span class="kind">${esc(m.tag ?? KIND_LABEL[m.kind] ?? m.kind)}</span>${m.to ? `<span class="to">${esc(AGENTS[m.to].name)}에게</span>` : ''}${generated ? '<span class="llm-tag">LLM 문장</span>' : ''}</div>
        <p>${linkify(generated ?? m.text, m.sites ?? [])}</p>
      </div>
    </div>`;
  }

  const badge = (k, value) => `<span class="sat-badge" data-agent="${k}"><i class="sat-key" style="background:${AGENTS[k].color};color:${AGENTS[k].ink}">${esc(AGENTS[k].initial)}</i>${esc(AGENTS[k].name)} <b>${value}</b></span>`;

  // --- ① 협상 조건과 만족도 ------------------------------------------------------------------------
  function renderHead() {
    const nego = scenario.negotiation, joint = scenario.joint, K = scenario.k, M = scenario.pins.length;
    let context = '', label = '', badges = '';
    if (nego) {
      context = M ? `내가 지정한 핀 ${M}곳을 반영해 나머지 ${K - M}곳을 도출한 협상 과정` : `신규 대여소 ${K}곳 추천을 위한 4인 에이전트 협상 과정`;
      if (nego.consensus.ids.length) {
        label = '합의 만족도';
        badges = ADVOCATES.map(k => badge(k, pct(nego.consensus.satisfaction[k]))).join('');
      }
    } else if (joint) {
      context = `내가 직접 고른 ${K}곳 조합에 대한 4인 에이전트 합동 총평`;
      label = '핀별 판정';
      badges = ADVOCATES.map(k => badge(k, MARK_OF.filter(([, key]) => joint.tallies[k][key] > 0).map(([mark, key]) => `${mark} ${joint.tallies[k][key]}`).join(' · '))).join('');
    }
    const head = section.querySelector('#nego-head');
    head.dataset.mode = nego ? 'negotiation' : 'joint';
    head.innerHTML = `<p class="nego-context" id="nego-context">${esc(context)}</p>${badges ? `<p class="sat-line"><span class="sat-label">${label}</span>${badges}</p>` : ''}`;
  }

  // --- ② 핵심 설득 · 타협 대화 / 합동 총평 ---------------------------------------------------------------
  function renderTalk() {
    const list = scenario.issues ?? scenario.joint?.bubbles ?? [];
    section.querySelector('#issues-body').innerHTML = list.map(m => bubble(m)).join('');
  }

  // --- ③ 라운드별 전체 발언(접어 둔다) -----------------------------------------------------------------
  function renderLog() {
    const fold = section.querySelector('#log-fold'), result = scenario.negotiation;
    fold.hidden = !result;
    if (!result) { section.querySelector('#log-body').innerHTML = ''; return; }
    const hasLlm = llm.result === result && llm.texts.size > 0;
    const provider = PROVIDERS[llmConfig.provider];
    const total = result.rounds.reduce((n, r) => n + r.messages.length, 0);
    fold.querySelector('summary').innerHTML = `전체 라운드 대화 기록 펼쳐보기 <span class="muted">· ${result.rounds.length}라운드 · 발언 ${total}건</span>`;
    const tools = llmReady() || hasLlm ? `<div class="tl-tools">
        ${hasLlm ? `<label class="check-inline"><input type="checkbox" id="tl-llm" ${llm.show ? 'checked' : ''}> LLM 문장으로 보기</label>` : ''}
        ${llmReady() ? `<button type="button" class="ghost" id="llm-run">${llm.busy ? '생성 멈추기' : hasLlm ? 'LLM으로 다시 쓰기' : `LLM으로 발언 다듬기 (${esc(provider?.name ?? '')})`}</button>` : ''}
      </div>
      <p class="muted" id="llm-status" role="status" aria-live="polite">${esc(llm.status)}</p>` : '';
    section.querySelector('#log-body').innerHTML = `${tools}
      ${result.rounds.map(r => `<details class="round" open data-round="${esc(r.id)}"><summary><b>${esc(r.title)}</b><span>${esc(r.lead)}</span></summary><div class="msgs">${r.messages.map(m => bubble(m, hasLlm && llm.show ? llm.texts.get(m.id) ?? null : null)).join('')}</div></details>`).join('')}
      <p class="muted">후보 거점 ${fmt(result.candidates)}곳 중 ${fmt(result.pool_size)}곳 대상 · 신규 대여소 간 ${fmt(result.spacing_m)}m 이상 · 출발 초안 ${result.starts.length}개</p>`;
  }

  // --- LLM으로 문장 다듬기(선택. 키는 ⓘ 모형·기준 창에서 넣는다) -----------------------------------
  async function generate() {
    if (llm.busy) { abort?.abort(); return; }
    const result = scenario.negotiation;
    if (!result) return;
    llm.busy = true; llm.result = result; llm.texts = new Map(); llm.show = true; llm.model = null;
    abort = new AbortController();
    let rejected = 0, done = 0;
    try {
      for (const round of result.rounds) {
        llm.status = `LLM이 ${round.title.split('·')[0].trim()} 발언을 쓰는 중 (${done}/${result.rounds.length})`;
        renderLog();
        const out = await rewriteRound({ round, negotiation: result, districtName: lastCtx.district.name, signal: abort.signal });
        if (scenario.negotiation !== result) return;                       // 쓰는 동안 조건이 바뀌었다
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
      <div class="card" id="nego-head"></div>
      <div class="card" id="issues-card"><div id="issues-body" class="msgs"></div></div>
      <details class="card fold" id="log-fold"><summary>전체 라운드 대화 기록 펼쳐보기</summary><div class="fold-body" id="log-body"></div></details>`;
    el.addEventListener('click', e => {
      const hit = sel => { const t = e.target.closest(sel); return t && el.contains(t) ? t : null; };
      let t;
      if ((t = hit('[data-site]'))) { actions.focusSites([t.dataset.site]); return; }
      if (hit('#llm-run')) generate();
    });
    el.addEventListener('change', e => {
      if (e.target.id === 'tl-llm') { llm.show = e.target.checked; renderLog(); }
    });
    wired = el;
  }

  return {
    id: 'agents', title: 'AI 에이전트 협상', order: 20,
    render(el, ctx, reason) {
      if (wired !== el) wire(el);
      lastCtx = ctx;
      if (!touches(reason, ['district', 'init', 'k', 'reset', 'pins', 'llm'])) return;
      if (llm.result && llm.result !== scenario.negotiation && !llm.busy) { llm.texts = new Map(); llm.result = null; llm.status = ''; }
      renderHead();
      renderTalk();
      renderLog();
    },
    dispose() { abort?.abort(); },
  };
}
