// 탭 "AI 에이전트 평가": 첫 탭의 AI 맞춤 추천을 네 에이전트가 어떻게 평가하고 양보해 정했는지만 보여 준다.
//   ① 세 에이전트의 만족도(막대)
//   ② 평가 대화 4~5개. 긴 말은 세 줄까지만 보이고 「더 보기」로 펼친다. 이름과 수치는 지금 조건에서 계산한 값이다.
//   ③ 전체 기록: ②의 제목 옆 단추로 연다(라운드별 전체 발언)
// 목표 곳수를 직접 설치한 대여소로 다 채웠으면 ②에 그 조합 전체에 대한 합동 총평과 개선 권고를 싣는다(③은 없다).
import { esc, fmt, touches, band } from './panels.js';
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

  const LONG = 78;             // 이보다 긴 말은 세 줄로 줄여 두고 「더 보기」를 단다
  function bubble(m, generated = null, { fold = false } = {}) {
    const a = AGENTS[m.agent], text = generated ?? m.text, long = fold && text.length > LONG;
    return `<div class="msg kind-${m.kind}" data-mid="${esc(m.id)}" data-agent="${m.agent}" style="--a:${a.color};--ai:${a.ink}">
      <span class="avatar" aria-hidden="true">${esc(a.initial)}</span>
      <div class="bubble">
        <div class="who"><b>${esc(a.name)}</b><span class="kind">${esc(m.tag ?? KIND_LABEL[m.kind] ?? m.kind)}</span>${m.to ? `<span class="to">${esc(AGENTS[m.to].name)}에게</span>` : ''}${generated ? '<span class="llm-tag">LLM 문장</span>' : ''}</div>
        <p${long ? ' class="is-cut"' : ''}>${linkify(text, m.sites ?? [])}</p>
        ${long ? '<button type="button" class="more-btn" data-more aria-expanded="false">더 보기</button>' : ''}
      </div>
    </div>`;
  }

  const meter = (k, text, share = null) => `<div class="meter" data-agent="${k}"><span>${esc(AGENTS[k].name)}</span><b>${text}</b>${share === null ? '' : `<i class="meter-bar"><s style="width:${100 * Math.max(0, Math.min(1, share))}%;background:${AGENTS[k].color}"></s></i>`}</div>`;

  // --- ① 만족도 -----------------------------------------------------------------------------------
  function renderHead() {
    const nego = scenario.negotiation, joint = scenario.joint, K = scenario.k, M = scenario.pins.length;
    let title = '에이전트 만족도', context = '', rows = '';
    if (nego) {
      context = M ? `직접 설치 ${M}곳 + 추천 ${K - M}곳 기준` : `추천 ${K}곳 기준`;
      if (nego.consensus.ids.length) rows = ADVOCATES.map(k => meter(k, pct(nego.consensus.satisfaction[k]), nego.consensus.satisfaction[k])).join('');
    } else if (joint) {
      title = '에이전트 판정';
      context = `직접 설치한 ${K}곳 기준`;
      rows = ADVOCATES.map(k => meter(k, MARK_OF.filter(([, key]) => joint.tallies[k][key] > 0).map(([mark, key]) => `${mark} ${joint.tallies[k][key]}`).join(' · '))).join('');
    }
    const head = section.querySelector('#nego-head');
    head.dataset.mode = nego ? 'negotiation' : 'joint';
    head.innerHTML = `${band(title, `<span class="band-note" id="nego-context">${esc(context)}</span>`)}${rows}`;
  }

  // --- ② 평가 대화 / 합동 총평 ---------------------------------------------------------------
  function renderTalk() {
    const list = scenario.issues ?? scenario.joint?.bubbles ?? [];
    section.querySelector('#issues-body').innerHTML = list.map(m => bubble(m, null, { fold: true })).join('');
  }

  function syncLogButton() {
    const open = section.querySelector('#log-fold').open, b = section.querySelector('#log-open');
    b.textContent = open ? '기록 닫기' : '전체 기록 ›';
    b.setAttribute('aria-expanded', String(open));
  }
  // --- ③ 라운드별 전체 발언(접어 둔다) -----------------------------------------------------------------
  function renderLog() {
    const fold = section.querySelector('#log-fold'), result = scenario.negotiation;
    fold.hidden = !result;
    section.querySelector('#log-open').hidden = !result;
    if (!result) fold.open = false;
    syncLogButton();
    if (!result) { section.querySelector('#log-body').innerHTML = ''; return; }
    const hasLlm = llm.result === result && llm.texts.size > 0;
    const provider = PROVIDERS[llmConfig.provider];
    const total = result.rounds.reduce((n, r) => n + r.messages.length, 0);
    fold.querySelector('summary').innerHTML = `전체 대화 기록 <span class="muted">· ${result.rounds.length}라운드 · 발언 ${total}건</span>`;
    const tools = llmReady() || hasLlm ? `<div class="tl-tools">
        ${hasLlm ? `<label class="check-inline"><input type="checkbox" id="tl-llm" ${llm.show ? 'checked' : ''}> LLM 문장으로 보기</label>` : ''}
        ${llmReady() ? `<button type="button" class="ghost" id="llm-run">${llm.busy ? '생성 멈추기' : hasLlm ? 'LLM으로 다시 쓰기' : `LLM으로 발언 다듬기 (${esc(provider?.name ?? '')})`}</button>` : ''}
      </div>
      <p class="muted" id="llm-status" role="status" aria-live="polite">${esc(llm.status)}</p>` : '';
    section.querySelector('#log-body').innerHTML = `${tools}
      ${result.rounds.map(r => `<details class="round" open data-round="${esc(r.id)}"><summary><b>${esc(r.title)}</b><span>${esc(r.lead)}</span></summary><div class="msgs">${r.messages.map(m => bubble(m, hasLlm && llm.show ? llm.texts.get(m.id) ?? null : null)).join('')}</div></details>`).join('')}`;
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
      <div class="sec" id="nego-head"></div>
      <div class="sec" id="issues-card">${band('평가 대화', '<button type="button" class="link-btn" id="log-open" aria-controls="log-fold" aria-expanded="false">전체 기록 ›</button>')}<div id="issues-body" class="msgs"></div></div>
      <details class="sec fold" id="log-fold"><summary>전체 대화 기록</summary><div class="fold-body" id="log-body"></div></details>`;
    el.querySelector('#log-fold').addEventListener('toggle', syncLogButton);
    el.addEventListener('click', e => {
      const hit = sel => { const t = e.target.closest(sel); return t && el.contains(t) ? t : null; };
      let t;
      if ((t = hit('[data-site]'))) { actions.focusSites([t.dataset.site]); return; }
      if ((t = hit('[data-more]'))) {
        const cut = t.previousElementSibling.classList.toggle('is-cut');
        t.textContent = cut ? '더 보기' : '접기';
        t.setAttribute('aria-expanded', String(!cut));
        return;
      }
      if (hit('#log-open')) {
        const fold = el.querySelector('#log-fold');
        fold.open = !fold.open;
        if (fold.open) fold.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        return;
      }
      if (hit('#llm-run')) generate();
    });
    el.addEventListener('change', e => {
      if (e.target.id === 'tl-llm') { llm.show = e.target.checked; renderLog(); }
    });
    wired = el;
  }

  return {
    id: 'agents', title: 'AI 에이전트 평가', order: 20,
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
