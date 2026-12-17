#!/usr/bin/env node
// 화면 전수 점검(브라우저). 실제로 눌러 보고 상태와 화면을 대조한다.
//
//   node scripts/browser_check.cjs [--url http://127.0.0.1:8000/] [--out reports/browser_check.json] [--shots reports/screenshots]
//                                     [--districts gangseo,yangcheon] [--only flow,parity | --skip 3d,sizes] [--same-as http://127.0.0.1:8766/]
//
//   구간 이름: first(첫 화면) dialogs(모형·기준 창을 여는 자리가 없는지, 산정 기준 · 배출 경계 주소 인자) flow(자치구마다 넓은 화면 · 휴대폰에서 전체 흐름) parity(계산값 대조)
//             3d(3D 생활세계) sizes(화면 크기별 배치) url(주소 인자) llm(LLM 조작이 화면에 없고 바깥 API를 부르지 않는지)
//   --same-as: 이 주소의 기본 자치구와 입지 · 숫자가 같은지도 본다(표준 자료 네 파일만 든 사본을 원본과 견줄 때)
//
// 보는 것
//   - 첫 화면: 2D 지도 · 08:00 · 구 전체가 한눈에 · 탭 4개 · 접을 수 있는 사이드바 · 3D는 누르기 전에는 받지 않음
//   - 목표 대여소 수(K): 화면에 조절기가 없다(기본 5곳). 주소(?k=)와 동작(setK)으로 바꿔도 화면 전체가 따라온다
//   - 지도 왼쪽 위 한 줄: "대여소 N+X곳", 설치 전에는 "대여소 N곳". 왼쪽 아래에는 늘 보이는 한 줄 범례(따릉이 · 승용차 · 대중교통 · 도보)
//   - 탭 「자전거 배치」: 가상 설치 단추 → 직접 설치한 대여소 → AI 맞춤 추천(한 줄에 한 곳, 설치 · 해제 단추) → 예상 효과, 이 네 구역뿐
//   - 탭 「탄소 감축 효과」: 크게 적은 최종 감축량과 다섯 단계 가로 막대. 막대의 자리와 길이도 엔진 값과 견준다
//   - 후보 설치지는 핀을 찍는 동안에만 지도에 보인다(따로 켜는 단추가 없다)
//   - 핀: 누른 자리에 놓이고(경계 밖은 막힘), 핀 줄에는 번호 · 이름 · ✕뿐. 찍으면 그 핀의 상세 심사(세 에이전트의 O/△/X와 종합 판정)가 펼쳐진다.
//     첫 핀을 찍으면 추천은 꺼진 채 제시된다.
//     목표를 다 채운 뒤 하나 더 찍으면 K가 1 늘고, 입력칸에 핀 수보다 작은 값을 적으면 핀 수로 되돌아온다
//   - 추천 단추: 설치하면 그 동네로 다가가고(확대), 끄면 구 전체 보기로 돌아온다. 「전체 설치」 · 처음 상태로 되돌리기는 구 전체 보기를 유지한다.
//     켜고 끌 때마다 탄소 감축 5단계와 핵심 숫자가 계산 엔진의 값과 글자 그대로 같은지 본다
//   - 탭 「AI 에이전트 평가」: 만족도 막대 · 평가 대화 4~5개(긴 말은 세 줄, 「더 보기」) · 접어 둔 전체 기록뿐(조절기 · 표 없음). 핀으로 다 채우면 합동 총평
//   - 탭 「구 현황」: 이동수단 단추(많은 순서) → 주민 목록 → 「따라가기」
//   - 모든 자치구(견본 포함) × 넓은 화면 · 휴대폰: 오류 0건, 가로 스크롤 · 겹침 · 잘린 글자 없음
//   - 화면에 한 번이라도 그려진 글자 전부(탭 · 창 · 접이식 · 말풍선 · 알림 · title · aria-label)에서 금지 문구 0건.
//     걷어 낸 옛 이름(QR 시연 · 합의 만족도 · 설치 적극 권장 …)과 어려운 계산 용어(LCA · 손익분기 · 처리 상한 · 단독안 · 잣대 …), 주민 번호도 화면에 없다
'use strict';
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// ---------------------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const arg = (name, fallback = null) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const BASE = (arg('url', 'http://127.0.0.1:8000/')).replace(/\/?$/, '/');
const OUT = arg('out');
const SHOTS = arg('shots');
const ONLY_DISTRICTS = arg('districts') ? arg('districts').split(',') : null;
const SKIP = new Set((arg('skip') ?? '').split(',').filter(Boolean));
const ONLY = arg('only') ? new Set(arg('only').split(',').filter(Boolean)) : null;
const SAME_AS = arg('same-as') ? arg('same-as').replace(/\/?$/, '/') : null;
const SECTIONS = ['first', 'dialogs', 'flow', 'parity', '3d', 'sizes', 'url', 'llm'];
const runs = key => (ONLY ? ONLY.has(key) : !SKIP.has(key));
const REPO = path.resolve(__dirname, '..');

const checks = [], problems = [], timings = {};
const totals = { pages: 0, requests: 0 };        // 연 화면 수, 이 사이트로 간 요청 수(보고서용)
const seen = new Map();        // 화면에 그려졌던 글자 → 처음 나온 곳
function add(id, ok, detail) {
  checks.push({ id, ok: Boolean(ok), detail: detail ?? null });
  console.log(`  [${ok ? '통과' : '실패'}] ${id}${ok || detail == null ? '' : '  ' + JSON.stringify(detail).slice(0, 520)}`);
  return Boolean(ok);
}
const info = (id, detail) => { checks.push({ id: `info.${id}`, ok: true, detail }); };

// --- 화면에 그려지는 글자를 모두 모으는 관찰자(페이지가 뜨기 전에 심는다) ----------------------------------
const SEEN_SCRIPT = `(() => {
  const seen = new Map();
  const ATTRS = ['title', 'aria-label', 'data-tip', 'placeholder', 'alt'];
  const put = (text, where) => { const t = String(text ?? '').replace(/\\s+/g, ' ').trim(); if (t && !seen.has(t)) seen.set(t, where); };
  const whereOf = el => { const host = el?.closest?.('[id]'); return host ? '#' + host.id : (el?.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : el?.tagName ?? ''); };
  const scan = node => {
    if (node.nodeType === 3) { const p = node.parentElement; if (p && !/^(SCRIPT|STYLE)$/.test(p.tagName)) put(node.nodeValue, whereOf(p)); return; }
    if (node.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = node; n; n = walker.nextNode()) {
      if (n.nodeType === 3) { const p = n.parentElement; if (p && !/^(SCRIPT|STYLE)$/.test(p.tagName)) put(n.nodeValue, whereOf(p)); }
      else for (const a of ATTRS) if (n.hasAttribute(a)) put(n.getAttribute(a), whereOf(n) + '@' + a);
    }
  };
  new MutationObserver(list => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(scan);
      else if (m.type === 'characterData') scan(m.target);
      else put(m.target.getAttribute(m.attributeName), whereOf(m.target) + '@' + m.attributeName);
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  document.addEventListener('DOMContentLoaded', () => scan(document.documentElement));
  // 눈에 보이는 글을 이어 붙인 것도 남긴다(낱말이 여러 요소에 걸쳐 있을 때를 위해)
  window.__snapshotText = label => { put(document.body.innerText, 'innerText:' + label); put(document.title, 'document.title'); for (const el of document.querySelectorAll('input:not([type=password]):not([type=range]):not([type=checkbox]):not([type=number]), option')) put(el.value || el.textContent, whereOf(el) + '@value'); };
  window.__seenText = () => [...seen.entries()];
})();`;

// 금지 문구. 블로그 편수는 가게 이름 "GS25편의점"처럼 '편의점' 앞의 숫자와 헷갈리지 않게 가린다.
const FORBIDDEN = [
  ['블로그 편수(1~5편)', /(?<![0-9])[1-5]\s?편(?!의)/g],
  ['블로그 편수(범위 표기)', /[0-9]\s?[~·,]\s?[0-9]편(?!의)/g],
  ['과학적 표기 오차(예: 2.8e-17)', /[0-9](?:\.[0-9]+)?e[-+]?[0-9]{1,3}(?![0-9a-z])/gi],
  ['규칙 엔진', /규칙\s*엔진/g],
  ['키 없이 동작', /키\s*없이/g],
  ['파이썬', /파이썬|python|numpy/gi],
  ['대조 · 오차 문구', /최대\s*차|오차|대조/g],
  ['검증 로그', /검증|verif/gi],
  ['발표 대본', /발표\s*모드|발표\s*대본|이 장면에서|할 말/g],
  ['지시문 · 프롬프트', /프롬프트|지시문|prompt/gi],
  ['개발 단계 표기', /phase\s?[0-9]|TODO|FIXME|디버그|debug/gi],
  ['블로그', /블로그/g],
  ['깨진 값', /\bundefined\b|\bNaN\b|\[object |\bnull\b/g],
  // 조작법을 풀어 쓴 안내 글(괄호 속 설명 포함). 단추 · 스위치 · 숫자 · 배지만으로 읽혀야 한다.
  ['조작 설명 문구', /재클릭|클릭\s?(?:해|하면|하여|하세요|으로|시\b|:)|누르면|눌러|누른 뒤|누르세요|누르고|단추를|확대됨|설치 ON|설치 OFF|재생하면|끌어다|드래그/g],
  // 디자인에서 정한 안내 한 문장(DESIGN_HINT)은 빼고 본다
  // 걷어 낸 조작기와 화면의 이름
  ['지워진 조작기 · 비교 화면', /전략\s?[ABC](?![A-Za-z])|입지안|같은 조건|동일 조건|수치 보기|승패|빠른 선택|슬라이더|상위 [0-9]+곳\)/g],
  // 새 화면에서 바꾼 옛 이름(단추 · 제목 · 판정 · 말풍선 이름표)
  ['바꾼 옛 화면 이름', /입지 시뮬레이터|입지 배치 · 효과|AI 에이전트 협상|지도에 핀 찍기|내가 찍은 핀|QR 시연|후보 거점 보기|온라인 배경지도|\(최대 10곳\)|추가할 대여소 수|합의 만족도|설치 적극 권장|위치 미세조정 권고|재검토 권고|중복 투자 경고|가까이 확대하면 건물 안을 볼 수 있어요|가상 배정 지점|따릉이 선택 확률|대여소까지\((?:집|목적지) 쪽\)|주민 표본|후보 거점 유형|대여소 접근 현황|현재 운영 기준|현재 배치 실시간 효과|탄소 감축 5단계|탄소 적자/g],
  // 쉬운 말로 바꾼 계산 용어
  ['어려운 계산 용어', /LCA|손익분기|처리 상한|단독안|순배출|공식 순|실적으로 치지|표본 주민|승용차 대체 비중|전 과정 순감축|tCO₂|잣대/g],
];
const DESIGN_HINT = '위 버튼을 누르고 지도에서 원하는 자리를 골라 보세요.';
const STORE_NAME = /[0-9]편의점/g;      // 금지 문구가 아닌 것으로 따로 세는 것(편의점 이름)

// ---------------------------------------------------------------------------------------------------
const isTile = url => /tile\.openstreetmap\.org/.test(url);
const HEAVY_3D = /\/world3d\/|three(\.module)?(\.min)?\.js|indoor\.json|\/data\/world\//;      // 3D를 켰을 때만 받는 것들
const NO_WEBGL = `(() => { const real = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /^(webgl|experimental-webgl)/.test(kind) ? null : real.call(this, kind, ...rest); }; })();`;
const settle = (page, ms = 0) => page.evaluate(wait => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, wait)))), ms);
const fmtInt = n => Number(n).toLocaleString('ko-KR');
// 화면에 그대로 나와야 하는 문장들
// 지도 왼쪽 위 한 줄: 설치 후에는 기존 + 내 핀 + 켜 둔 추천을 합친 수, 설치 전에는 기존 수만
// 설치 후 새로 놓인 곳(내 핀 + 켠 추천)이 있으면 '대여소 195 → 200곳', 없으면 '대여소 195곳'. 괄호 설명은 붙지 않는다
const bannerAfter = (base, pins, recs) => pins + recs > 0 ? `대여소 ${fmtInt(base)} → ${fmtInt(base + pins + recs)}곳` : `대여소 ${fmtInt(base)}곳`;
const bannerBefore = base => `대여소 ${fmtInt(base)}곳`;
// 내 핀이 없으면 'AI 맞춤 추천 5곳', 한 곳이라도 있으면 '나머지 4곳 AI 맞춤 추천'
const recTitle = (n, pins) => pins > 0 ? `나머지 ${n}곳 AI 맞춤 추천` : `AI 맞춤 추천 ${n}곳`;
const EFFECT_TITLE = '예상 효과';            // 핵심 숫자 두 개의 제목(곳수는 data-count로 본다)
const STEP_NAMES = ['①승용차 대체', '②수거 트럭', '③운행 감축', '④제조·수리', '⑤최종 감축'];
const KPI_NAMES = ['연간 추가 이용', '실제 탄소 감축'];
// 핵심 숫자에 적힌 글자: 연간 추가 이용은 10만 건부터 '+102.6만 건', 그 아래는 '+43,358건'. 실제 탄소 감축은 '57.2톤/년'(늘면 이름이 '실제 탄소 증가')
const tripsTextOk = (text, v) => {
  const m = String(text).match(/^\+([0-9][0-9,]*(?:\.[0-9])?)(만 건|건)$/);
  if (!m) return false;
  const x = Number(m[1].replace(/,/g, ''));
  return m[2] === '만 건' ? Math.abs(v) >= 1e5 && /\.[0-9]$/.test(m[1]) && Math.abs(x * 1e4 - v) <= 500 : Math.abs(v) < 1e5 && !m[1].includes('.') && Math.abs(x - v) <= 0.5;
};
const tonsTextOk = (text, v, name) => {
  const m = String(text).match(/^([0-9][0-9,]*\.[0-9]+)톤\/년$/);
  if (!m) return false;
  const x = Number(m[1].replace(/,/g, '')), up = v < 0 && /[1-9]/.test(m[1]);
  return Math.abs(x - Math.abs(v)) <= 0.051 && name === (up ? '실제 탄소 증가' : KPI_NAMES[1]);
};
// 화면에 짧게 적어야 하는 이동 수단 이름의 옛 꼴(조사 원자료의 긴 이름)
const LONG_MODE = /승용차,승합차\(벤\)|걸어서|전철,지하철|시내,좌석,마을버스|복합수단|통근,통학차량/;
// 핀 심사 카드: 쉬운 말로 바꾼 뒤에는 쓰지 않는 계산 용어, 정책조정의 첫 문장(세 판정 집계)과 경고 꼬리표
const REVIEW_HARD = /전 과정 순감축|승용차 대체 비중|손익분기|표본 주민|주민 표본|처리 상한|LCA|순배출|중복 투자 경고/;
const TALLY_LINE = /^추천 [0-3] · 조건부 [0-3] · 비추천 [0-3](?:으로|로) 의견이 (?:갈립니다|모였습니다)\. [^.]+\.$/;
const WARN_CHIPS = ['설치제한구역', '도보·대중교통 쏠림'];          // 중복 투자는 문장이 말하므로 꼬리표를 따로 달지 않는다
const reviewWordsOk = (reasons, mediator) => reasons.every(x => x.length >= 15 && !REVIEW_HARD.test(x)) && TALLY_LINE.test(mediator);
// 주민 말풍선의 높이 상한(px). 같은 주민을 v1 화면에서 열면 프로필 말풍선은 265~286px, 프로필 없는 말풍선은 151px였다.
// 새 말풍선은 그보다 약 30% 낮다(161~181px · 103~121px). 상한은 v1 최댓값의 약 72% · 90%로 둔다
const POPUP_MAX_H = { profiled: 205, plain: 135 };
// 거점 분류의 자료 값(화면에서는 상점·시장 · 업무시설 · 공원·여가로 적는다)
const RAW_CATEGORY = /쇼핑시설|오피스_업무시설|공원_여가시설/;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function open(browser, { mobile = false, width, height, query = '', tag, expected = null, base = BASE, init = null }) {
  const viewport = { width: width ?? (mobile ? 390 : 1440), height: height ?? (mobile ? 844 : 900) };
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'ko-KR', isMobile: mobile, hasTouch: mobile });
  await context.addInitScript(SEEN_SCRIPT);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const requests = [], sizes = [];
  totals.pages += 1;
  // expected: 일부러 만든 실패를 가려내는 함수. 그런 것은 문제로 세지 않는다.
  const known = text => Boolean(expected?.(text));
  page.on('console', m => { if (m.type() === 'error' && !known(`${m.text()} ${m.location()?.url ?? ''}`)) problems.push({ tag, kind: 'console', text: m.text().slice(0, 300) }); });
  page.on('pageerror', e => problems.push({ tag, kind: 'pageerror', text: `${e.message} ${(e.stack || '').split('\n').slice(1, 3).join(' ')}`.slice(0, 400) }));
  page.on('requestfailed', r => { if (!isTile(r.url()) && !known(r.url())) problems.push({ tag, kind: 'requestfailed', text: `${r.url()} ${r.failure()?.errorText ?? ''}` }); });
  page.on('response', r => { if (r.status() >= 400 && !isTile(r.url()) && !known(r.url())) problems.push({ tag, kind: 'http', text: `${r.status()} ${r.url()}` }); });
  page.on('request', r => requests.push(r.url()));
  page.on('response', r => { if (r.url().startsWith(base)) { totals.requests += 1; sizes.push(Number(r.headers()['content-length'] || 0)); } });
  const sep = query ? `?tiles=0&${query}` : '?tiles=0';
  await page.goto(base + sep, { waitUntil: 'load' });
  await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 60000 });
  await settle(page, 250);
  return { context, page, requests, sizes, mobile, tag, viewport };
}
// 지금까지 이 사이트에서 받은 것(요청 수, 압축 전 크기)
const loadOf = s => ({ requests: s.sizes.length, megabytes: Number((s.sizes.reduce((a, b) => a + b, 0) / 1e6).toFixed(2)) });

async function close(s) {
  try {
    await s.page.evaluate(label => window.__snapshotText(label), 'end');
    for (const [text, where] of await s.page.evaluate(() => window.__seenText())) if (!seen.has(text)) seen.set(text, `${s.tag} ${where}`);
  } catch (error) { problems.push({ tag: s.tag, kind: 'collect', text: error.message.slice(0, 200) }); }
  await s.context.close();
}
const snapshot = (s, label) => s.page.evaluate(l => window.__snapshotText(l), label);
const shot = async (s, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await s.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };

// 지금의 상태(계산 쪽과 화면 쪽을 같이 읽는다)
const state = page => page.evaluate(() => {
  const app = window.__app, sc = app.scenario, st = window.__store.get();
  const q = sel => document.querySelectorAll(sel).length;
  const toast = document.getElementById('toast');
  const recs = sc?.recs ?? [], nego = sc?.negotiation ?? null;
  return {
    district: app.district.id, name: app.district.name, ready: app.district.ready, sample: Boolean(app.district.sample),
    stations: app.district.stations.length, residents: app.district.residents.length, candidates: app.district.candidates.length,
    view: st.view, policy: st.policy, pinMode: st.pinMode, selectedPin: st.selectedPin, basis: st.basis, boundary: st.boundary,
    k: sc?.k ?? null, count: sc?.count ?? null, pins: sc?.pins.length ?? 0, remaining: sc?.remaining ?? null,
    recs: recs.map(r => (r.on ? '1' : '0')).join(''), recCount: recs.length, on: recs.filter(r => r.on).length, allOn: sc?.allOn ?? false,
    nego: nego ? { n: nego.n, ids: nego.consensus.ids.length, order: nego.consensus.order.length, rounds: nego.rounds.length } : null,
    note: document.getElementById('stage-note').innerText.replace(/\s*\n\s*/g, ' | ').trim(),
    siteDots: q('#map2d .site-dot'), pinMarks: q('#map2d .pin'), boost: q('#map2d .res.is-boost'), residentsOnMap: q('#map2d .res'),
    candidatesOn: document.getElementById('map2d').dataset.candidates === 'true', pinning: document.getElementById('map2d').classList.contains('is-pinning'),
    toast: toast.hidden ? '' : toast.innerText.trim(),
    tab: app.panels.active, clock: document.getElementById('clock').value,
    fatal: document.getElementById('fatal').hidden ? '' : document.getElementById('fatal').innerText,
  };
});

const TAB_NAMES = ['자전거 배치', '탄소 감축 효과', 'AI 에이전트 평가', '구 현황'];
const PLACE_ZONES = ['add-card', 'pin-card', 'rec-card', 'effect'];
const PIN_BUTTON = '따릉이 대여소 가상 설치';

// 탭 1(자전거 배치)에 그려진 것
const placeFacts = page => page.evaluate(() => {
  const sc = window.__app.scenario;
  const t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? null;
  const one = sel => t(document.querySelector(sel));
  const parts = el => [...(el?.children ?? [])].map(c => c.className.split(' ')[0]).join(',');
  const all = document.getElementById('rec-all'), addBtn = document.getElementById('pin-add');
  const recs = sc?.recs ?? [], grid = document.querySelector('#rec-body .rec-list');
  return {
    kControls: ['#k-input', '#k-reset', '#k-status', '.k-row'].filter(sel => document.querySelector(sel)),
    pinTitle: one('#pin-card h3'), pinCount: one('#pin-count'), pinAdd: t(addBtn), pinAddPressed: addBtn?.getAttribute('aria-pressed') ?? null, pinAddDisabled: addBtn?.disabled ?? null,
    // 가상 설치 단추의 높이와, 아직 설치한 곳이 없을 때만 보이는 안내 한 줄
    pinAddHeight: addBtn ? Math.round(addBtn.getBoundingClientRect().height * 10) / 10 : null, pinHint: document.getElementById('pin-empty')?.hidden ? '' : one('#pin-empty'),
    pinItems: [...document.querySelectorAll('#pin-list .pin-item')].map(li => {
      const row = li.querySelector('.pin-row'), main = li.querySelector('.pin-main');
      return {
        id: li.dataset.pin, open: li.classList.contains('is-open'), expanded: main?.getAttribute('aria-expanded'),
        no: t(li.querySelector('.pin-no')), name: t(li.querySelector('.pin-name')), del: t(li.querySelector('.pin-del')),
        // 핀 한 줄의 짜임: [번호 · 이름 단추][✕ 단추]. 펼치면 그 아래에 상세 심사가 붙는다
        parts: parts(li), rowParts: parts(row), mainParts: parts(main),
        // 핀 줄(상세 심사 바깥)에 남은 판정 배지 · 종합 판정 · 근거 한 줄의 수
        extra: row ? row.querySelectorAll('.pin-marks, .mk, .mark, .decision, .pin-why').length : -1,
      };
    }),
    recTitle: one('#rec-title'), recAllHidden: all?.hidden ?? null, recAllChecked: all ? String(all.textContent === '전체 해제') : null, recAllText: t(all),
    recCards: [...document.querySelectorAll('#rec-body .rec-row')].map((row, i) => {
      const r = recs[i], b = row.querySelector('.rec-btn');
      return {
        id: b.dataset.rec, on: b.getAttribute('aria-checked') === 'true', role: b.getAttribute('role'), no: t(row.querySelector('.rec-no')), name: t(row.querySelector('.rec-name')),
        action: t(b), tags: [...row.querySelectorAll('.rec-tags .tag-agent')].map(x => x.dataset.agent),
        parts: parts(row), meta: parts(row.querySelector('.rec-text')),
        // 계산 쪽의 같은 자리
        wantId: r?.id ?? null, wantNo: String(r?.order ?? ''), wantName: r?.label ?? null, wantOn: r?.on ?? null,
        wantTags: r ? (r.supporters.length ? r.supporters : ['mediator']) : [],
      };
    }),
    recDone: one('#rec-body .rec-done'), recColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0, recGridWidth: grid ? grid.getBoundingClientRect().width : 0,
    effectTitle: one('#effect .band h3'), basisLink: one('#effect .basis-link'), kpiCount: document.querySelector('#effect .kpis')?.dataset.count ?? null, effectText: one('#effect'),
    kpis: [...document.querySelectorAll('#effect .kpi')].map(k => ({ key: k.dataset.kpi, name: t(k.querySelector('.kpi-name')), value: t(k.querySelector('.kpi-value')), sub: t(k.querySelector('.kpi-sub')), data: k.dataset.value, tip: k.dataset.tip?.length ?? 0 })),
    review: (() => {
      const box = document.getElementById('review-card');
      if (!box) return null;
      return { pin: box.closest('[data-pin]')?.dataset.pin ?? null, title: t(box.querySelector('h4')),
        cards: [...box.querySelectorAll('article.rv')].map(a => ({ agent: a.dataset.agent, name: t(a.querySelector('header b')), badge: t(a.querySelector('.mark, .decision')), reason: t(a.querySelector('p')), warns: [...a.querySelectorAll('.rv-warn')].map(t) })),
        // 대안 거점 상자와 그 단추(「지도에서 보기」 · 「핀을 이 자리로 옮기기」)의 수
        alt: box.querySelectorAll('.rv-alt, [data-alt-view], [data-alt-move]').length };
    })(),
  };
});

// 탄소 감축 5단계와 핵심 숫자: 화면에 실린 값(data-value)과 계산 엔진의 값, 그리고 지금 켜진 배치로 엔진을 따로 다시 돌린 값
const carbonNow = page => page.evaluate(() => {
  const app = window.__app, sc = app.scenario, st = window.__store.get();
  const res = sc.result, a = res.annual, m = res.metrics;
  const pick = (ann, basis) => { const be = basis === 'direct' ? ann.be_direct_t : ann.be_survey_t, official = ann[`er_official_${basis}_t`], lca = ann[`er_lca_${basis}_t`]; return [be, -ann.pe_relocation_t, official, -(ann.e_lca_t - ann.pe_relocation_t), lca]; };
  const want = pick(a, st.basis);
  const lis = [...document.querySelectorAll('#waterfall-card .wf-steps li')];
  const shown = lis.map(li => li.dataset.value);
  // 지금 켜진 추천 + 내 핀으로 엔진을 한 번 더 돌린다(화면이 들고 있는 결과가 지금의 배치와 같은지)
  const onIds = sc.recs.filter(r => r.on).map(r => r.id), extra = sc.pins.map(p => ({ lon: p.lon, lat: p.lat }));
  const again = pick(sc.engine.evaluate(onIds, { extra }).annual, st.basis);
  const near = (x, y) => x === y || Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  const num = text => Number(String(text).replace(/[^0-9.−-]/g, '').replace('−', '-'));
  const texts = lis.map(li => li.querySelector('em').innerText.replace(/\s+/g, ' ').trim());
  const erKey = `er_lca_${st.basis}_t`, hasTrips = m.delta_trips > 0;
  // 핵심 숫자 두 개: 연간 추가 이용과, 지금의 산정 기준으로 센 실제 탄소 감축(배출 경계와 상관없이 제조·수리까지 뺀 최종 감축량)
  const wantKpi = { trips: String(a.delta_trips_per_year), er: String(a[erKey]) };
  const kpi = Object.fromEntries([...document.querySelectorAll('#effect .kpi')].map(k => [k.dataset.kpi, k.dataset.value]));
  // 가로 막대 다섯 개의 자리와 길이(%)를 엔진 값에서 따로 구해 견준다: 더하고 빼는 단계는 앞 누계에서 이어지고, 합계는 0에서 시작한다
  const runs = [[0, want[0]], [want[0], want[2]], [0, want[2]], [want[2], want[4]], [0, want[4]]], lo = Math.min(0, ...runs.flat()), hi = Math.max(0, ...runs.flat()), span = hi - lo || 1;
  const bars = [...document.querySelectorAll('#waterfall-card .wf-bar s')].map(x => [parseFloat(x.style.left), parseFloat(x.style.width)]);
  const card = document.getElementById('waterfall-card'), flag = document.querySelector('#carbon-head .flag');
  return {
    n: sc.count, on: onIds.length, pins: extra.length, shown, want: want.map(String),
    exact: shown.length === 5 && want.every((v, i) => shown[i] === String(v)),
    again: again.every((v, i) => near(v, want[i])),
    // 글자로 적힌 값: 부호(+ − =)와, 화면에 적은 자릿수 안에서 같은 수
    texts, textOk: texts.length === 5 && texts.every((x, i) => /^[+−=] −?[0-9.,]+$/.test(x) && Math.abs(Math.abs(num(x.slice(2))) - Math.abs(want[i])) <= 0.051),
    inChart: bars.length === 5 && runs.every(([x, y], i) => Math.abs(bars[i][0] - 100 * (Math.min(x, y) - lo) / span) < 0.01 && Math.abs(bars[i][1] - 100 * Math.abs(y - x) / span) < 0.01),
    big: document.querySelector('#carbon-head .big-number')?.dataset.value ?? null, bigText: document.querySelector('#carbon-head .big-number')?.textContent.replace(/\s+/g, '') ?? '',
    identity1: Math.abs(want[0] + want[1] - want[2]), identity2: Math.abs(want[2] + want[3] - want[4]),
    kpi, wantKpi, kpiExact: Object.keys(kpi).length === Object.keys(wantKpi).length && Object.keys(wantKpi).every(k => kpi[k] === wantKpi[k]),
    count: document.querySelector('#effect .kpis')?.dataset.count ?? null, title: document.querySelector('#effect .band h3')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
    lca: want[4], official: want[2], trips: a.delta_trips_per_year, hasTrips,
    deficit: card?.dataset.deficit ?? null, flag: flag ? flag.innerText.trim() : '', flagBad: Boolean(flag?.classList.contains('flag-bad')), flagBg: flag ? getComputedStyle(flag).backgroundColor : '',
    finalNeg: lis[4]?.classList.contains('is-neg') ?? false, insight: card?.querySelector('.insight')?.innerText.trim() ?? '',
    // 「실제 탄소 감축」 카드: 탄소가 늘면 붉게(kpi-neg), 이름도 '실제 탄소 증가'로 적는다
    erNeg: Boolean(document.querySelector('#effect .kpi[data-kpi="er"]')?.classList.contains('kpi-neg')),
    erColor: (() => { const v = document.querySelector('#effect .kpi[data-kpi="er"] .kpi-value'); return v ? getComputedStyle(v).color : ''; })(),
    erName: document.querySelector('#effect .kpi[data-kpi="er"] .kpi-name')?.innerText.trim() ?? '',
    erText: document.querySelector('#effect .kpi[data-kpi="er"] .kpi-value')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
  };
});
const carbonOk = c => c.big === String(c.lca) && /^연[0-9,.]+톤(감축|증가)$/.test(c.bigText) && c.exact && c.again && c.textOk && c.inChart && c.kpiExact && Number(c.count) === c.n && c.title === EFFECT_TITLE && c.identity1 < 1e-9 && c.identity2 < 1e-9;
const carbonBrief = c => ({ new: c.n, shown: c.shown, engine: c.want, exact: c.exact, again: c.again, text: c.textOk, chart: c.inChart, kpi: c.kpiExact, kpi_shown: c.kpi, kpi_engine: c.wantKpi, title: c.title });

// 지도가 멈출 때까지 기다린다(다가가기 · 돌아오기의 움직임이 끝난 뒤에 잰다)
const mapIdle = (page, quiet = 260, limit = 7000) => page.evaluate(([q, max]) => new Promise(resolve => {
  const m = window.__app.map?.map;
  if (!m) { resolve(false); return; }
  let timer = 0;
  const done = ok => { clearTimeout(timer); clearTimeout(stop); m.off('move zoom moveend zoomend', bump); resolve(ok); };
  const bump = () => { clearTimeout(timer); timer = setTimeout(() => done(true), q); };
  const stop = setTimeout(() => done(false), max);
  m.on('move zoom moveend zoomend', bump);
  bump();
}), [quiet, limit]);

// 지도 카메라: 구 전체 보기(home)인가, 한 자리(target)로 다가가 있는가
const camera = (page, target = null) => page.evaluate(t => {
  const app = window.__app, m = app.map.map, home = app.map.homeView(), c = m.getCenter(), zoom = m.getZoom();
  const mPerPx = 40075016.686 * Math.cos(c.lat * Math.PI / 180) / (256 * 2 ** zoom);
  const nearZoom = m.getSize().x < 560 ? 15 : 15.5;
  const toHome = m.distance(c, home.center), toTarget = t ? m.distance(c, [t.lat, t.lon]) : null;
  return {
    zoom: Math.round(zoom * 100) / 100, homeZoom: Math.round(home.zoom * 100) / 100, nearZoom, toHomeM: Math.round(toHome), toTargetM: toTarget === null ? null : Math.round(toTarget * 10) / 10,
    atHome: Math.abs(zoom - home.zoom) < 0.011 && toHome <= Math.max(3, 2 * mPerPx),
    atTarget: toTarget !== null && Math.abs(zoom - nearZoom) < 0.011 && toTarget <= Math.max(3, 2 * mPerPx),
    tips: document.querySelectorAll('#map2d .site-tip').length,
  };
}, target);

// 지도에서 누를 자리를 고른다: 안쪽(또는 바깥), 다른 것에 가리지 않은 곳, 기존 대여소 · 후보 거점 · 다른 핀과의 거리 조건.
// 화소 좌표는 정수로 맞춘다(누름 사건의 좌표가 정수라서, 놓인 자리와 정확히 견줄 수 있다).
// lca: 'neg'면 그 자리 한 곳만 놓았을 때 전 과정 순배출이 되는 곳을 먼저 고른다(탄소 적자 표시를 보려는 것).
const pickPoints = (page, opt = {}) => page.evaluate(({ inside = true, n = 3, minStationM = 0, maxStationM = Infinity, minPinM = 260, clearPx = 9, lca = null }) => {
  const app = window.__app, sc = app.scenario, m = app.map.map, el = m.getContainer(), host = el.getBoundingClientRect();
  const rad = Math.PI / 180, R = 6371008.8;
  const dist = (a, b) => Math.hypot((b[0] - a[0]) * rad * Math.cos((a[1] + b[1]) / 2 * rad), (b[1] - a[1]) * rad) * R;
  const nearest = (p, list) => { let d = Infinity; for (const s of list) { const v = dist(p, [s.lon, s.lat]); if (v < d) d = v; } return d; };
  const marks = [...app.district.candidates, ...app.district.stations].map(c => m.latLngToContainerPoint([c.lat, c.lon]));
  // 보통은 30×24 칸에서 고르고, 대여소가 빽빽해 빈 칸이 n개보다 적으면 60×48 칸으로 다시 찾는다(작은 모바일 지도)
  const scan = (cols, rows) => {
  const ok = [], pad = 14;
  for (let iy = 0; iy < rows; iy++) for (let ix = 0; ix < cols; ix++) {
    const x = Math.round(host.left + pad + (host.width - 2 * pad) * (ix + 0.5) / cols), y = Math.round(host.top + pad + (host.height - 2 * pad) * (iy + 0.5) / rows);
    const hit = document.elementFromPoint(x, y);
    if (!hit || !el.contains(hit) || hit.closest('.leaflet-marker-icon, .leaflet-control, .leaflet-popup, .leaflet-tooltip')) continue;
    const ll = m.mouseEventToLatLng({ clientX: x, clientY: y });
    if (sc.reviewer.locate(ll.lng, ll.lat).inside !== inside) continue;
    const item = { x, y, lon: ll.lng, lat: ll.lat };
    if (inside) {
      const d = nearest([ll.lng, ll.lat], app.district.stations);
      if (d < minStationM || d > maxStationM) continue;
      if (sc.pins.length && nearest([ll.lng, ll.lat], sc.pins) < minPinM) continue;
      // 후보 거점 · 기존 대여소의 점 위가 아닌 곳(그 점을 누르면 다른 동작이 된다)
      const px = x - host.left, py = y - host.top;
      if (clearPx > 0 && marks.some(p => Math.hypot(p.x - px, p.y - py) < clearPx)) continue;
      item.stationM = Math.round(d);
      if (lca) { const an = sc.engine.evaluate([], { extra: [{ lon: ll.lng, lat: ll.lat }] }); item.lca = an.annual.er_lca_direct_t; item.trips = an.annual.delta_trips_per_year; }
    }
    ok.push(item);
  }
  return ok;
  };
  let ok = scan(30, 24);
  if (ok.length < n) ok = scan(60, 48);
  let pool = ok;
  if (lca === 'neg') {
    const withTrips = ok.filter(p => p.lca < 0 && p.trips > 0), neg = ok.filter(p => p.lca < 0);
    pool = withTrips.length ? withTrips : neg.length ? neg : ok;
  }
  const out = [];
  for (let k = 0; k < n && pool.length; k++) out.push(pool[Math.floor((k + 0.5) * pool.length / n)]);
  return out;
}, opt);

// 기존 대여소의 점에서 1~2픽셀 비켜난 자리(그 점 위를 누르게 된다). 핀이 대여소 좌표가 아니라 누른 자리에 놓이는지 보려는 것.
const nearStationPoint = page => page.evaluate(() => {
  const app = window.__app, sc = app.scenario, m = app.map.map, el = m.getContainer(), host = el.getBoundingClientRect(), size = m.getSize();
  const cands = app.district.candidates.map(c => m.latLngToContainerPoint([c.lat, c.lon]));
  for (const st of app.district.stations) {
    const p = m.latLngToContainerPoint([st.lat, st.lon]);
    if (p.x < 40 || p.y < 40 || p.x > size.x - 40 || p.y > size.y - 40) continue;
    if (cands.some(c => Math.hypot(c.x - p.x, c.y - p.y) < 12)) continue;
    const fx = host.left + p.x, fy = host.top + p.y;
    for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const x = Math.round(fx) + dx, y = Math.round(fy) + dy, off = Math.hypot(x - fx, y - fy);
      if (off < 1 || off > 2) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || !el.contains(hit) || hit.closest('.leaflet-marker-icon, .leaflet-control, .leaflet-popup, .leaflet-tooltip')) continue;
      const ll = m.mouseEventToLatLng({ clientX: x, clientY: y });
      if (!sc.reviewer.locate(ll.lng, ll.lat).inside) continue;
      if (sc.pins.some(q => m.distance([q.lat, q.lon], ll) < 60)) continue;
      return { x, y, lon: ll.lng, lat: ll.lat, station: { lon: st.lon, lat: st.lat, name: st.name }, offPx: Math.round(off * 100) / 100, toStationM: Math.round(m.distance([st.lat, st.lon], ll)) };
    }
  }
  return null;
});

// 후보 거점의 점 한가운데(핀 찍기 중에 누르면 그 후보 거점 자리에 핀이 놓인다)
const candidatePoint = page => page.evaluate(() => {
  const app = window.__app, sc = app.scenario, m = app.map.map, el = m.getContainer(), host = el.getBoundingClientRect(), size = m.getSize();
  const stations = app.district.stations.map(c => m.latLngToContainerPoint([c.lat, c.lon]));
  const points = app.district.candidates.map(c => ({ c, p: m.latLngToContainerPoint([c.lat, c.lon]) }));
  for (const { c, p } of points) {
    if (p.x < 40 || p.y < 40 || p.x > size.x - 40 || p.y > size.y - 40) continue;
    if (stations.some(q => Math.hypot(q.x - p.x, q.y - p.y) < 10)) continue;
    if (points.some(o => o.c !== c && Math.hypot(o.p.x - p.x, o.p.y - p.y) < 10)) continue;
    if (sc.pins.some(q => m.distance([q.lat, q.lon], [c.lat, c.lon]) < 300)) continue;
    const x = Math.round(host.left + p.x), y = Math.round(host.top + p.y);
    const hit = document.elementFromPoint(x, y);
    if (!hit || !el.contains(hit) || hit.closest('.leaflet-marker-icon, .leaflet-control, .leaflet-popup, .leaflet-tooltip')) continue;
    return { x, y, id: c.id, lon: c.lon, lat: c.lat, name: c.name };
  }
  return null;
});

const press = (s, p) => (s.mobile ? s.page.touchscreen.tap(p.x, p.y) : s.page.mouse.click(p.x, p.y));
const tapOn = (s, selector) => s.page.locator(selector).first().click();
const attr = v => String(v).replace(/["\\]/g, '\\$&');

// 지도 그릇 안에 실제로 보이는 표식 하나를 누른다.
// 표식 사각형 안의 점을 한가운데부터 안쪽 격자점까지 차례로 보고, 그 점에서 맨 위에 있는 것이 그 표식(또는 그 안의 것)인 첫 점을 누른다.
// 어느 점에서도 다른 것에 가려져 있거나 지도 밖이면 다음 표식을 찾는다.
async function pressVisible(s, selector) {
  const p = await s.page.evaluate(sel => {
    const host = document.getElementById('map2d').getBoundingClientRect();
    const steps = [0.5, 0.3, 0.7, 0.14, 0.86], spots = [];
    for (const fy of steps) for (const fx of steps) spots.push([fx, fy]);
    spots.sort((a, b) => Math.hypot(a[0] - 0.5, a[1] - 0.5) - Math.hypot(b[0] - 0.5, b[1] - 0.5));   // 한가운데가 맨 먼저
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0)) continue;
      for (const [fx, fy] of spots) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        if (x < host.left + 6 || x > host.right - 6 || y < host.top + 6 || y > host.bottom - 6) continue;
        const hit = document.elementFromPoint(x, y);
        if (hit && (el.contains(hit) || hit.closest('.leaflet-marker-icon')?.contains(el))) return { x, y };
      }
    }
    return null;
  }, selector);
  if (!p) return false;
  await press(s, p);
  return true;
}

async function switchDistrict(s, id) {
  const before = await s.page.evaluate(() => window.__app.district.id);
  if (before !== id) {
    await tapOn(s, `#district-tabs [data-district="${id}"]`);
    await s.page.waitForFunction(d => window.__app.district?.id === d && (Boolean(window.__app.features) || !window.__app.district.ready) && Boolean(document.getElementById('stage-note').innerText), id, { timeout: 60000 });
  }
  await settle(s.page, 350);
}

// 목표 대여소 수를 바꾼다. 화면에는 조절기가 없어, 화면 코드가 쓰는 동작을 그대로 부른다
const setK = (page, value) => page.evaluate(v => window.__app.features.actions.setK(v), Number(value));
const resetAll = page => page.evaluate(() => window.__app.features.actions.reset());
const waitK = (page, k) => page.waitForFunction(v => window.__app.scenario.k === v, k, { timeout: 8000 }).then(() => true, () => false);
// 구 전체 보기로 맞춰 둔다(누를 자리를 고르기 전에)
const goHome = async page => { await page.evaluate(() => { window.__app.map.closePopup(); window.__app.map.fit(); }); await settle(page, 200); };

// 구 경계 전체가 지도 그릇 안에 들어와 있는가
const fitInfo = page => page.evaluate(() => {
  const app = window.__app, m = app.map.map, size = m.getSize();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const walk = c => { if (typeof c[0] === 'number') { const p = m.latLngToContainerPoint([c[1], c[0]]); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); } else c.forEach(walk); };
  const g = app.district.boundary;
  for (const f of g.features ?? [g]) walk((f.geometry ?? f).coordinates);
  return { w: size.x, h: size.y, box: [x0, y0, x1, y1].map(Math.round), zoom: Math.round(m.getZoom() * 10) / 10 };
});

// 겹침 · 넘침: 눈에 보이는 단추들이 서로 겹치지 않고 화면 밖으로 나가지 않는가
const layoutInfo = page => page.evaluate(() => {
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const groups = { header: '.top button, .top h1', toolbar: '.stage-toolbar button', playbar: '.playbar > *', tabs: '.panel-tabs button' };
  const overlaps = [], outside = [];
  for (const [name, sel] of Object.entries(groups)) {
    const els = [...document.querySelectorAll(sel)].filter(vis);
    const rects = els.map(el => ({ el, r: el.getBoundingClientRect() }));
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i];
      // 가로로 넘겨 보는 자치구 탭 줄은 그 줄 안에서만 넘친다(문서 전체는 넘치지 않는다)
      const scroller = a.el.closest('.districts');
      if (!scroller && (a.r.left < -0.5 || a.r.right > innerWidth + 0.5)) outside.push(`${name}:${a.el.id || a.el.textContent.trim().slice(0, 12)}`);
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 1 && h > 1) overlaps.push(`${name}:${(a.el.id || a.el.textContent.trim().slice(0, 10))}×${(b.el.id || b.el.textContent.trim().slice(0, 10))}`);
      }
    }
  }
  const rect = id => { const r = document.getElementById(id)?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) } : null; };
  const nav = document.getElementById('district-tabs');
  return {
    overlaps, outside,
    docScrollX: document.documentElement.scrollWidth - innerWidth, docScrollY: document.documentElement.scrollHeight - innerHeight,
    bodyScrollX: document.body.scrollWidth - innerWidth,
    panelScrollX: document.getElementById('panel-body').scrollWidth - document.getElementById('panel-body').clientWidth,
    districtTabsScrollX: nav.scrollWidth - nav.clientWidth,
    toolbarScrollX: document.querySelector('.stage-toolbar').scrollWidth - document.querySelector('.stage-toolbar').clientWidth,
    inner: [innerWidth, innerHeight],
    rects: { header: rect('district-tabs'), map: rect('map2d'), playbar: (() => { const r = document.querySelector('.playbar').getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; })(), panel: rect('panel') },
  };
});

// 탭 안쪽: 한 줄에 놓인 것들끼리 겹치지 않는가, 탭 폭을 넘는 것이 없는가, 글자가 잘린 곳(말줄임 · 줄 수 제한 · 넘침)이 없는가.
// 지도 왼쪽 위 한 줄(#stage-note)과 탭 이름도 같이 본다.
const innerLayout = page => page.evaluate(() => {
  const vis = el => { const r = el.getBoundingClientRect(), cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'; };
  const name = el => (el.id ? `#${el.id}` : `.${String(el.className.baseVal ?? el.className).split(' ')[0] || el.tagName.toLowerCase()}`);
  const body = document.getElementById('panel-body'), frame = body.getBoundingClientRect();
  const overlaps = new Set(), outside = new Set(), clipped = new Set();
  const rows = ['.band', '.panel-tabs', '.mode-btns', '.mode-btns button', '.people tr', '#pin-list .pin-row', '#pin-list .pin-main', '#rec-body .rec-row', '#rec-body .rec-tags', '#effect .kpis', '.meter', '.hbar', '.review-list .rv header'];
  for (const sel of rows) for (const box of document.querySelectorAll(sel)) {
    if (!vis(box)) continue;
    const kids = [...box.children].filter(vis), limit = box.getBoundingClientRect();
    kids.forEach((a, i) => {
      const ra = a.getBoundingClientRect();
      if (ra.left < limit.left - 1 || ra.right > limit.right + 1) outside.add(`${sel} > ${name(a)}`);
      for (const b of kids.slice(i + 1)) {
        const rb = b.getBoundingClientRect(), w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left), h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (w > 1 && h > 1) overlaps.add(`${sel}: ${name(a)}×${name(b)}`);
      }
    });
  }
  for (const el of body.querySelectorAll('*')) {
    if (el.closest('svg') || !vis(el) || getComputedStyle(el).position === 'absolute') continue;
    const r = el.getBoundingClientRect();
    if (r.right > frame.right + 1 || r.left < frame.left - 1) outside.add(`탭 폭 밖: ${el.tagName.toLowerCase()}${name(el)}`);
  }
  const texts = '#panel-body .rec-name, #panel-body .pin-name, #panel-body .kpi-name, #panel-body .kpi-value, #panel-body .band-note, #panel-body .meter, #panel-body .link-btn, #panel-body .rec-btn, #panel-body .mode-btns button, #panel-body .follow-btn, #panel-body .hbar, #panel-body h3, #panel-body h4, #panel-body .pin-add, #panel-body .decision, #stage-note, .panel-tabs button';
  for (const el of document.querySelectorAll(texts)) {
    if (!vis(el) || el.clientWidth === 0) continue;
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) clipped.add(`${name(el)}: ${el.innerText.replace(/\s+/g, ' ').trim().slice(0, 28)}`);
  }
  // 지도 왼쪽 위 한 줄: 지도 폭 안에서 한 줄로
  const note = document.getElementById('stage-note'), map = document.getElementById('map2d').getBoundingClientRect(), nr = note.getBoundingClientRect();
  const line = parseFloat(getComputedStyle(note).lineHeight) || parseFloat(getComputedStyle(note).fontSize) * 1.4;
  if (vis(note) && getComputedStyle(document.getElementById('map2d')).display !== 'none') {
    if (nr.right > map.right + 1 || nr.left < map.left - 1) outside.add('#stage-note');
    if (nr.height > line * 1.9 + 14) clipped.add(`#stage-note 두 줄: ${note.innerText.trim().slice(0, 30)}`);
  }
  // 지도 왼쪽 아래 한 줄 범례: 지도 폭 안에서 한 줄로
  const legend = document.getElementById('map-legend');
  if (legend && vis(legend) && getComputedStyle(document.getElementById('map2d')).display !== 'none') {
    const lr = legend.getBoundingClientRect();
    if (lr.right > map.right + 1 || lr.left < map.left - 1 || lr.bottom > map.bottom + 1) outside.add('#map-legend');
    if (new Set([...legend.querySelectorAll('li')].map(li => Math.round(li.getBoundingClientRect().top))).size > 1) clipped.add('#map-legend 두 줄');
  }
  return { overlaps: [...overlaps].slice(0, 8), outside: [...outside].slice(0, 8), clipped: [...clipped].slice(0, 8), noteParts: note.children.length, noteLines: note.innerText.trim().split('\n').length };
});
const innerOk = v => v.overlaps.length === 0 && v.outside.length === 0 && v.clipped.length === 0;

// 지도 위 표식의 번호: 내 핀은 찍은 순서, 추천은 설치 권고 순서(카드의 번호)와 같은 자리에 같은 번호가 붙는다
const mapNumbers = page => page.evaluate(() => {
  const sc = window.__app.scenario, map = window.__app.map.map, box = map.getContainer().getBoundingClientRect();
  const read = sel => [...document.querySelectorAll(sel)].map(el => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top, bottom: r.bottom - box.top, no: Number(el.querySelector('b')?.textContent) }; });
  const dots = read('#map2d .site-dot'), pins = read('#map2d .pin');
  return sc.newStations.map(st => {
    const p = map.latLngToContainerPoint([st.lat, st.lon]);
    let best = null;
    for (const d of (st.pin ? pins : dots)) { const gap = Math.hypot(d.x - p.x, (st.pin ? d.bottom : d.y) - p.y); if (!best || gap < best.gap) best = { gap: Math.round(gap), no: d.no }; }
    return { id: st.id, pin: st.pin, order: st.order, drawn: best && best.gap < 14 ? best.no : null };
  });
});

// 지금 자치구의 주민 번호가 화면에 그려진 글자(관찰자가 모은 것 전부)에 낱말로 들어 있는 곳
const residentIdsOnScreen = page => page.evaluate(() => {
  const ids = window.__app.district.residents.map(r => String(r.id)).filter(Boolean);
  if (!ids.length) return { residents: 0, strings: 0, hits: [] };
  const esc = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![A-Za-z0-9])(?:${ids.map(esc).join('|')})(?![A-Za-z0-9])`);
  const seen = window.__seenText();
  return { residents: ids.length, strings: seen.length, hits: seen.filter(([text]) => re.test(text)).map(([text, where]) => `${where}: ${text.slice(Math.max(0, text.search(re) - 20), text.search(re) + 30)}`) };
});

// 탭 3(AI 에이전트 평가)에 그려진 것
const agentsFacts = page => page.evaluate(() => {
  const sc = window.__app.scenario, sec = document.getElementById('panel-agents'), body = document.getElementById('panel-body');
  const t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '';
  const fold = document.getElementById('log-fold'), nego = sc.negotiation, joint = sc.joint;
  const pct = u => `${u < 0 ? '−' : ''}${(Math.abs(u) * 100).toLocaleString('ko-KR', { maximumFractionDigits: 0 })}%`;
  const labelOf = id => sc.negotiator.labelOf(id);
  return {
    order: [...sec.children].map(el => el.id), mode: document.getElementById('nego-head')?.dataset.mode ?? null,
    context: t(document.getElementById('nego-context')), contextCount: sec.querySelectorAll('#nego-context').length, satLabel: t(sec.querySelector('#nego-head h3')),
    badges: [...sec.querySelectorAll('#nego-head .meter')].map(b => ({ agent: b.dataset.agent, text: t(b), value: t(b.querySelector('b')), bar: b.querySelector('.meter-bar s') ? parseFloat(b.querySelector('.meter-bar s').style.width) : null })),
    wantSat: nego && nego.consensus.ids.length ? ['carbon', 'welfare', 'budget'].map(k => pct(nego.consensus.satisfaction[k])) : null,
    wantTally: joint ? ['carbon', 'welfare', 'budget'].map(k => [['O', 'O'], ['△', 'T'], ['X', 'X']].filter(([, key]) => joint.tallies[k][key] > 0).map(([mark, key]) => `${mark} ${joint.tallies[k][key]}`).join(' · ')) : null,
    bubbles: [...document.querySelectorAll('#issues-body .msg')].map(m => {
      const sites = [...m.querySelectorAll('button.site')].map(b => ({ id: b.dataset.site, text: t(b) }));
      return { id: m.dataset.mid, agent: m.dataset.agent, name: t(m.querySelector('.who b')), tag: t(m.querySelector('.kind')), text: t(m.querySelector('p')), sites: sites.map(x => x.id), namesOk: sites.every(x => x.text === labelOf(x.id)) };
    }),
    foldHidden: fold.hidden, foldOpen: fold.open, foldSummary: t(fold.querySelector('summary')), foldRounds: fold.querySelectorAll('#log-body details.round').length, foldMsgs: fold.querySelectorAll('#log-body .msg').length,
    roundTitles: [...fold.querySelectorAll('#log-body details.round > summary > b')].map(t), logTail: t(fold.querySelector('#log-body > p:last-child')),
    // 접어 둔 것까지 탭 2의 글자 전부(어려운 계산 용어가 남았는지 본다)
    allText: sec.textContent.replace(/\s+/g, ' '),
    controls: {
      inputs: sec.querySelectorAll('input:not(#tl-llm), select, [role="switch"], [role="slider"]').length, tables: sec.querySelectorAll('table').length,
      old: ['[data-k]', '[data-k-range]', '[data-plan]', '[data-apply]', '#agents-summary', '#consensus-summary', '#solo-fold', '#pin-summary'].filter(sel => sec.querySelector(sel)),
      buttons: [...sec.querySelectorAll('button')].filter(b => !b.classList.contains('site') && !b.matches('[data-more], #log-open, #llm-run')).map(t),
    },
    rounds: nego?.rounds.length ?? 0, messages: nego ? nego.rounds.reduce((n, r) => n + r.messages.length, 0) : 0, recIds: nego?.consensus.order ?? [], recLabels: (nego?.consensus.order ?? []).map(labelOf),
    k: sc.k, pins: sc.pins.length, remaining: sc.remaining, blocked: nego?.fixed?.blocked?.length ?? 0, hasJoint: Boolean(joint),
    ratio: Math.round(100 * sec.scrollHeight / body.clientHeight) / 100, scroll: [sec.scrollHeight, body.clientHeight],
  };
});
const AGENT_NAMES = { carbon: '탄소감축', welfare: '교통복지', budget: '예산효율', mediator: '정책조정' };

// ---------------------------------------------------------------------------------------------------
// 1. 첫 화면(넓은 화면, 기본 자치구)
async function firstScreen(browser) {
  console.log('첫 화면');
  // 휴대폰으로 처음 열었을 때 받는 양(QR로 들어오는 사람이 받는 양). 3D 자료는 한 건도 없어야 한다.
  const phone = await open(browser, { tag: 'first-phone', mobile: true });
  const phoneLoad = loadOf(phone), phone3d = phone.requests.filter(u => HEAVY_3D.test(u));
  add('first.phone_first_load_is_light_and_has_no_3d', phoneLoad.megabytes < 3 && phone3d.length === 0, { ...phoneLoad, requests_3d: phone3d.length });
  info('first.load_phone', phoneLoad);
  await close(phone);

  const s = await open(browser, { tag: 'first' });
  info('first.load_wide', loadOf(s));
  const st = await state(s.page), pf = await placeFacts(s.page), cam = await camera(s.page);
  const K0 = await s.page.evaluate(() => Number(window.__app.config.negotiation?.default_n) || 5);
  const ui = await s.page.evaluate(() => {
    const vis = el => Boolean(el) && !el.hidden && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().width > 0;
    const t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '';
    const sw = document.getElementById('view-switch').getBoundingClientRect(), map = document.getElementById('map2d').getBoundingClientRect(), bar = document.querySelector('.stage-toolbar').getBoundingClientRect();
    const mapObj = window.__app.map.map;
    let mask = null;
    mapObj.eachLayer(l => { if (l.options?.pane === 'mask' && typeof l.getLatLngs === 'function') mask = { opacity: l.options.fillOpacity, color: l.options.fillColor, rings: l.getLatLngs().length, rule: l.options.fillRule }; });
    const place = document.getElementById('panel-place');
    return {
      map2d: vis(document.getElementById('map2d')), canvas3d: vis(document.getElementById('world-canvas')),
      tabs: [...document.querySelectorAll('.panel-tabs button')].map(t),
      selects: [...document.querySelectorAll('select')].map(el => el.id || el.name || el.className),
      toolbarSelects: document.querySelectorAll('.stage-toolbar select').length,
      body: document.body.innerText,
      // 머리말: 제목 한 줄과 자치구 단추뿐(모형·기준 단추 · QR 단추 · 부제가 없다)
      header: { buttons: [...document.querySelectorAll('header.top button')].filter(vis).filter(b => !b.dataset.district).map(b => b.id),
        brand: [...document.querySelector('header.top .brand').children].map(el => el.id || el.tagName.toLowerCase()), title: t(document.getElementById('app-title')), docTitle: document.title,
        gone: ['#open-info', '#open-qr', '#app-subtitle', '.basis-link'].filter(sel => document.querySelector(sel)) },
      viewSwitch: { visible: vis(document.getElementById('view-switch')), labels: [...document.querySelectorAll('#view-switch button')].map(t), offCenter: Math.round(Math.abs((bar.left + bar.right) / 2 - (sw.left + sw.right) / 2)), aboveMap: sw.bottom <= map.top + 1 },
      // 범례: 접는 상자가 아니라 늘 보이는 한 줄(이동 수단 네 가지의 색). 배경지도 스위치는 없다
      legend: (() => {
        const el = document.getElementById('map-legend'), r = el.getBoundingClientRect(), items = [...el.querySelectorAll('li')];
        return { tag: el.tagName.toLowerCase(), visible: vis(el), items: items.map(t), colors: items.map(li => getComputedStyle(li.querySelector('i')).backgroundColor),
          height: Math.round(r.height), lines: new Set(items.map(li => Math.round(li.getBoundingClientRect().top))).size, summary: el.querySelectorAll('summary, details').length,
          insideMap: r.left >= map.left - 1 && r.right <= map.right + 1 && r.top >= map.top - 1 && r.bottom <= map.bottom + 1 };
      })(),
      tilesSwitch: document.querySelectorAll('#tiles-toggle, .legend-check').length + (/온라인 배경지도/.test(document.body.innerText) ? 1 : 0),
      candidateToggle: document.querySelectorAll('#candidates-toggle').length,
      // 탭 1의 맨 위는 가상 설치 단추
      pinFirst: place.firstElementChild?.firstElementChild?.id === 'pin-add',
      placeText: place.innerText,
      // 넓은 화면의 탭 1은 스크롤 없이 한 화면에: 가상 설치 단추, AI 추천 목록, 핵심 숫자 두 개
      panelFit: (() => {
        const body = document.getElementById('panel-body'), frame = body.getBoundingClientRect();
        const inside = sel => [...document.querySelectorAll(sel)].map(el => el.getBoundingClientRect()).every(r => r.height > 0 && r.top >= frame.top - 1 && r.bottom <= frame.bottom + 1);
        return { scroll: body.scrollHeight - body.clientHeight, pin: inside('#pin-add'), recs: inside('#rec-body .rec-row'), kpis: inside('#effect .kpi') };
      })(),
      // 재생 배속: 이름과 설명(title)에 괄호 풀이가 없다
      speeds: [...document.getElementById('play-speed').options].map(o => ({ value: Number(o.value), text: o.textContent.trim(), title: o.title })),
      mask, policyButtons: [...document.querySelectorAll('button')].filter(b => /^설치 전/.test(b.innerText.trim())).length,
      // 지도 위 단추 줄에 보이는 단추(3D 보조 단추는 3D에서만 보인다)
      toolbar: [...document.querySelectorAll('.stage-toolbar button')].filter(vis).map(b => b.getAttribute('aria-label') || t(b)),
      pinButtons: [...document.querySelectorAll('button')].filter(b => /가상 설치/.test(`${b.innerText} ${b.getAttribute('aria-label') ?? ''}`)).map(b => `#${b.id}:${t(b)}`),
      ranges: [...document.querySelectorAll('input[type=range]')].map(el => el.id), numbers: [...document.querySelectorAll('input[type=number]')].map(el => el.id),
      removed: ['#plan-card', '#plan-chips', '#cmp-card', '#duel-card', '#asis-card', '#pin-mode', '#pin-done', '#agents-summary', '#consensus-summary', '#solo-fold', '#empty-card', '[data-k]', '[data-k-range]', '[data-plan]', '[data-apply]'].filter(sel => document.querySelector(sel)),
      tables: document.querySelectorAll('#panel-place table, #panel-agents table').length,
      quick: [...document.querySelectorAll('main button')].filter(b => /^\s*[0-9]+\s*곳\s*$/.test(b.innerText)).map(t),
      zones: [...place.children].map(el => el.id), heads: [...place.querySelectorAll('h3')].filter(vis).map(t),
      note: { parts: document.getElementById('stage-note').children.length, small: document.querySelectorAll('#stage-note small, #stage-note br').length },
    };
  });
  const fit = await fitInfo(s.page);
  add('first.view_is_2d_map', st.view === '2d' && ui.map2d && !ui.canvas3d, { view: st.view, map2d: ui.map2d, canvas3d: ui.canvas3d });
  add('first.time_is_0800', st.clock === '08:00', st.clock);
  add('first.whole_district_in_view', cam.atHome && fit.box[0] >= 0 && fit.box[1] >= 0 && fit.box[2] <= fit.w && fit.box[3] <= fit.h && ((fit.box[2] - fit.box[0]) / fit.w >= 0.5 || (fit.box[3] - fit.box[1]) / fit.h >= 0.5), { fit, cam });
  const early3d = s.requests.filter(u => HEAVY_3D.test(u));
  add('first.no_3d_download_before_switch', early3d.length === 0, early3d.slice(0, 4));
  add('first.exactly_four_tabs', same(ui.tabs, TAB_NAMES), ui.tabs);
  add('first.no_resident_dropdowns', ui.toolbarSelects === 0 && !/주민 고르기|따릉이 이동\s*\(/.test(ui.body) && ui.selects.every(id => id === 'play-speed'), { selects: ui.selects });
  add('first.no_removed_tabs', !/주민\s*·\s*모형|자료\s*·\s*한계|입지 실험/.test(ui.tabs.join('|')), ui.tabs);
  add('first.header_has_only_title_and_districts', ui.header.buttons.length === 0 && same(ui.header.brand, ['app-title']) && ui.header.title === '따릉이 배치 시뮬레이터' && ui.header.docTitle === '따릉이 배치 시뮬레이터' && ui.header.gone.length === 0, ui.header);
  add('first.view_switch_centered_above_map', ui.viewSwitch.visible && same(ui.viewSwitch.labels, ['2D', '3D']) && ui.viewSwitch.offCenter <= 2 && ui.viewSwitch.aboveMap, ui.viewSwitch);
  // 처음부터 추천이 모두 켜진 채 구 전체가 보인다
  add('first.starts_with_k_default_and_all_recs_on', st.policy === 'tobe' && st.k === K0 && st.pins === 0 && st.recCount === K0 && st.on === K0 && st.siteDots === K0 && st.count === K0 && st.note === bannerAfter(st.stations, 0, K0) && cam.atHome,
    { policy: st.policy, k: st.k, recs: st.recs, dots: st.siteDots, note: st.note, at_home: cam.atHome });
  // 목표 수를 정하는 조절기는 화면에 없다(기본 5곳. 주소로만 바꾼다)
  add('first.no_target_number_controls', pf.kControls.length === 0 && ui.numbers.length === 0 && !/최대 10곳|배치됨/.test(ui.placeText), { controls: pf.kControls, number_inputs: ui.numbers });
  add('first.no_sliders_or_quick_buttons', same(ui.ranges, ['time']) && ui.quick.length === 0 && ui.removed.length === 0 && ui.tables === 0, { range_inputs: ui.ranges, quick_buttons: ui.quick, removed_still_there: ui.removed, tables: ui.tables });
  // 지도 위 단추 줄: 설치 전/후 · 2D/3D만(후보지를 따로 켜는 단추가 없다). 가상 설치 단추는 탭 1 맨 위의 한 곳뿐이고 40px 이상으로 크다
  add('first.toolbar_has_only_view_controls', same(ui.toolbar, ['설치 전', '설치 후', '2D 지도', '3D 생활세계']), ui.toolbar);
  add('first.single_pin_button', same(ui.pinButtons, [`#pin-add:${PIN_BUTTON}`]) && pf.pinAdd === PIN_BUTTON && pf.pinAddPressed === 'false' && ui.pinFirst && pf.pinAddHeight >= 40,
    { buttons: ui.pinButtons, first_in_panel: ui.pinFirst, height: pf.pinAddHeight });
  add('first.one_line_banner', ui.note.parts === 2 && ui.note.small === 0 && !st.note.includes('|'), { note: st.note, ...ui.note });
  // 네 구역: 가상 설치 단추 → 직접 설치한 대여소(없으면 안내 한 줄) → AI 추천 → 예상 효과
  add('first.four_zones_in_order', same(ui.zones, PLACE_ZONES) && same(ui.heads, ['직접 설치한 대여소', recTitle(K0, 0), EFFECT_TITLE]) && pf.pinHint === DESIGN_HINT && pf.pinCount === '0곳' && pf.recAllText === '전체 해제',
    { zones: ui.zones, heads: ui.heads, hint: pf.pinHint, pin_count: pf.pinCount, all: pf.recAllText });
  add('first.place_panel_fits_without_scrolling', ui.panelFit.scroll <= 1 && ui.panelFit.pin && ui.panelFit.recs && ui.panelFit.kpis, ui.panelFit);
  add('first.speed_options_without_parentheses', same(ui.speeds.map(o => o.value), [1, 10, 20, 30, 60, 300, 900]) && ui.speeds.every(o => o.text === `${o.value}배` && o.title === `${o.value}배`), ui.speeds.map(o => `${o.text}|${o.title}`));
  add('first.rec_rows_one_column_all_on', pf.recCards.length === K0 && pf.recColumns === 1 && pf.recCards.every(c => c.on && c.role === 'switch'), { cards: pf.recCards.length, columns: pf.recColumns });
  add('first.candidates_hidden_by_default', !st.candidatesOn && ui.candidateToggle === 0, { on: st.candidatesOn, toggle_buttons: ui.candidateToggle });
  add('first.legend_one_line_four_modes', ui.legend.visible && ui.legend.tag === 'ul' && same(ui.legend.items, ['따릉이', '승용차', '대중교통', '도보']) && ui.legend.lines === 1 && ui.legend.summary === 0 && ui.legend.insideMap && ui.tilesSwitch === 0,
    { ...ui.legend, tiles_switch: ui.tilesSwitch });
  const lum = hex => { const v = parseInt(hex.replace('#', ''), 16); return (0.2126 * (v >> 16 & 255) + 0.7152 * (v >> 8 & 255) + 0.0722 * (v & 255)) / 255; };
  add('first.outside_mask_85_to_95_percent_light', Boolean(ui.mask) && ui.mask.opacity >= 0.85 && ui.mask.opacity <= 0.95 && lum(ui.mask.color) >= 0.85 && ui.mask.rings >= 2, ui.mask);
  add('first.single_before_after_control', ui.policyButtons === 1, ui.policyButtons);
  // 핵심 숫자는 두 개뿐: 산정 기준 배지 · 보조 줄(95% 구간 등)이 없다
  add('first.two_kpi_cards', same(pf.kpis.map(k => k.key), ['trips', 'er']) && same(pf.kpis.map(k => k.name), KPI_NAMES) && pf.kpiCount === String(K0) && pf.basisLink === null && pf.kpis.every(k => k.sub === null)
    && !/95% 구간/.test(pf.effectText), { kpis: pf.kpis.map(k => [k.key, k.name, k.value]), basis_link: pf.basisLink, subs: pf.kpis.map(k => k.sub) });

  await snapshot(s, 'first');
  await shot(s, 'first_desktop');

  // 범례의 네 색은 지도가 이동 수단을 칠하는 색(MODE_COLOR)과 같다
  const legendColors = await s.page.evaluate(async () => {
    const { MODE_COLOR } = await import(new URL('js/ui/map2d.js', location.href).href);
    const rgb = hex => { const v = parseInt(hex.replace('#', ''), 16); return `rgb(${v >> 16 & 255}, ${v >> 8 & 255}, ${v & 255})`; };
    return { want: ['shared_bicycle', 'car', 'public_transport', 'walk'].map(k => rgb(MODE_COLOR[k])) };
  });
  add('first.legend_colors_match_map_modes', same(ui.legend.colors, legendColors.want) && new Set(ui.legend.colors).size === 4, { shown: ui.legend.colors, map: legendColors.want });

  // 후보지는 핀을 찍는 동안에만 보인다: 핀 찍기를 켜면 나타나고, 그만두면 사라진다
  await tapOn(s, '#pin-add');
  await settle(s.page, 200);
  const candOn = await s.page.evaluate(() => ({ on: document.getElementById('map2d').dataset.candidates === 'true', pinMode: window.__store.get().pinMode }));
  await s.page.keyboard.press('Escape');
  await settle(s.page, 200);
  const candOff = await s.page.evaluate(() => ({ on: document.getElementById('map2d').dataset.candidates === 'true', pinMode: window.__store.get().pinMode }));
  add('first.candidates_show_only_in_pin_mode', candOn.on && candOn.pinMode && !candOff.on && !candOff.pinMode, { pin_mode_on: candOn, after_escape: candOff });

  // 사이드바를 접으면 지도가 화면 폭을 다 쓰고, 다시 누르면 처음 폭으로 돌아온다
  const foldLook = () => s.page.evaluate(() => ({ panel: document.getElementById('panel').getBoundingClientRect().width, map: window.__app.map.map.getSize().x, label: document.getElementById('panel-fold').getAttribute('aria-label'), expanded: document.getElementById('panel-fold').getAttribute('aria-expanded'), w: innerWidth }));
  const wideOpen = await foldLook();
  await tapOn(s, '#panel-fold'); await settle(s.page, 250);
  const folded = await foldLook();
  await tapOn(s, '#panel-fold'); await settle(s.page, 250);
  const reopened = await foldLook();
  add('first.sidebar_folds_and_map_fills_the_screen', wideOpen.panel === 340 && wideOpen.map === wideOpen.w - 340 && folded.panel === 0 && folded.map === folded.w && folded.expanded === 'false' && folded.label === '분석 패널 펼치기' && same(reopened, wideOpen), { wideOpen, folded, reopened });

  // 화면 폭에 따른 3D 전환 단추: 768px 이하에서는 감춘다
  await s.page.setViewportSize({ width: 768, height: 1024 });
  await settle(s.page, 300);
  const narrow = await s.page.evaluate(() => document.getElementById('view-switch').hidden);
  await s.page.setViewportSize({ width: 769, height: 1024 });
  await settle(s.page, 300);
  const wide = await s.page.evaluate(() => document.getElementById('view-switch').hidden);
  add('first.view_switch_hidden_at_768_shown_at_769', narrow === true && wide === false, { at768Hidden: narrow, at769Hidden: wide });
  await close(s);
}

// 2. 모형·기준 창은 화면에서 열 수 없으므로, 산정 기준 · 배출 경계는 주소 인자(basis · boundary)로 바꿔 본다
async function dialogs(browser) {
  console.log('산정 기준 주소 인자');
  const s = await open(browser, { tag: 'dialogs' });
  const page = s.page;
  // 모형·기준 창을 여는 자리(머리말의 ⓘ 단추 · 탭 1의 산정 기준 배지)가 없고, 그 창과 LLM 키 입력칸도 만들어지지 않는다
  const gone = await page.evaluate(() => ({ present: ['#open-info', '.basis-link', '#info-dialog', '[data-info-tab]', '#llm-key'].filter(sel => document.querySelector(sel)), dialogs: [...document.querySelectorAll('dialog')].map(d => d.id) }));
  add('modal.info_window_has_no_entry_point', gone.present.length === 0 && !gone.dialogs.includes('info-dialog'), gone);

  // 산정 기준 · 배출 경계: 기본은 모형 직접 산출 · 공식 경계
  const read = p => p.evaluate(() => ({ erName: document.querySelector('.kpi[data-kpi="er"] .kpi-name')?.innerText.trim() ?? '', s: window.__store.get() }));
  const before = await read(page), c0 = await carbonNow(page);
  add('basis.defaults_are_direct_and_official', before.s.basis === 'direct' && before.s.boundary === 'official' && before.erName === KPI_NAMES[1] && carbonOk(c0),
    { basis: before.s.basis, boundary: before.s.boundary, er_name: before.erName, carbon: carbonBrief(c0) });
  // 주소에 basis=survey&boundary=lca를 넣어 열면 설문 보정으로 센다(탭 1의 핵심 숫자 · 탄소 감축 과정이 따라 바뀐다).
  // 핵심 숫자 「실제 탄소 감축」은 배출 경계와 상관없이 언제나 제조·수리까지 뺀 최종 감축량이다
  const alt = await open(browser, { tag: 'dialogs-survey-lca', query: 'basis=survey&boundary=lca' });
  const after = await read(alt.page), c1 = await carbonNow(alt.page);
  add('basis.survey_and_lca_from_address_update_numbers', after.s.basis === 'survey' && after.s.boundary === 'lca' && after.erName === (Number(c1.kpi.er) < 0 ? '실제 탄소 증가' : KPI_NAMES[1])
    && carbonOk(c0) && carbonOk(c1) && c1.shown[0] !== c0.shown[0] && c1.kpi.er !== c0.kpi.er, { before: [before.s.basis, before.s.boundary, before.erName], after: [after.s.basis, after.s.boundary, after.erName], survey: carbonBrief(c1) });
  await snapshot(alt, 'survey-lca');
  await close(alt);
  // 모르는 값이면 기본값으로 센다(기본으로 연 화면과 같은 숫자)
  const odd = await open(browser, { tag: 'dialogs-basis-unknown', query: 'basis=other&boundary=other' });
  const back = await read(odd.page), c2 = await carbonNow(odd.page);
  add('basis.unknown_address_values_fall_back_to_defaults', back.s.basis === 'direct' && back.s.boundary === 'official' && back.erName === KPI_NAMES[1] && carbonOk(c2) && same(c2.shown, c0.shown) && same(c2.kpi, c0.kpi),
    { basis: back.s.basis, boundary: back.s.boundary, shown: c2.shown, default_shown: c0.shown, kpi: c2.kpi, default_kpi: c0.kpi });
  await close(odd);
  // 배출 경계만 바꿔 열어도(boundary=lca) 화면의 숫자는 기본과 같다(핵심 숫자와 다섯 단계가 경계를 따르지 않는다)
  const lcaOnly = await open(browser, { tag: 'dialogs-boundary-lca', query: 'boundary=lca' });
  const lb = await read(lcaOnly.page), c3 = await carbonNow(lcaOnly.page);
  add('basis.boundary_address_does_not_change_screen_numbers', lb.s.boundary === 'lca' && lb.erName === KPI_NAMES[1] && carbonOk(c3) && same(c3.shown, c0.shown) && same(c3.kpi, c0.kpi),
    { boundary: lb.s.boundary, shown: c3.shown, default_shown: c0.shown, kpi: c3.kpi, default_kpi: c0.kpi });
  await close(lcaOnly);

  // QR 단추와 창은 화면에 없다
  const noQr = await page.evaluate(() => ({ button: Boolean(document.querySelector('#open-qr, .top-btn')), text: /QR/.test(document.body.innerText) }));
  add('qr.no_button_or_window_on_screen', !noQr.button && !noQr.text, noQr);
  await close(s);
}

// 3. 한 자치구의 전체 흐름
async function districtFlow(s, id) {
  const page = s.page, dev = s.mobile ? 'm' : 'd', P = `${dev}.${id}`;
  const errorsBefore = problems.length;
  console.log(`${s.mobile ? '휴대폰' : '넓은 화면'} · ${id}`);
  const t0 = Date.now();
  await switchDistrict(s, id);
  let st = await state(page);
  add(`${P}.switch_ok`, st.district === id && !st.fatal && st.note.length > 0, { district: st.district, fatal: st.fatal, note: st.note });
  if (!st.ready) { add(`${P}.boundary_only_district_opens`, st.tab === 'overview', st.tab); return; }
  const N = st.stations;
  const K0 = await page.evaluate(() => Number(window.__app.config.negotiation?.default_n) || 5);

  // --- 첫 상태 ---------------------------------------------------------------------------------
  const fit = await fitInfo(page);
  let pf = await placeFacts(page), cam = await camera(page);
  add(`${P}.first_2d_0800_whole_district`, st.view === '2d' && st.clock === '08:00' && fit.box[0] >= 0 && fit.box[1] >= 0 && fit.box[2] <= fit.w && fit.box[3] <= fit.h && cam.atHome, { view: st.view, clock: st.clock, fit, at_home: cam.atHome });
  add(`${P}.first_k_default_all_recs_on`, st.policy === 'tobe' && st.k === K0 && st.pins === 0 && st.recCount === K0 && st.on === K0 && st.allOn && st.siteDots === K0 && st.pinMarks === 0 && st.count === K0
    && st.note === bannerAfter(N, 0, K0) && pf.pinCount === '0곳' && pf.pinItems.length === 0 && pf.recTitle === recTitle(K0, 0) && pf.recAllChecked === 'true' && pf.effectTitle === EFFECT_TITLE,
    { k: st.k, recs: st.recs, dots: st.siteDots, note: st.note, title: pf.recTitle, effect: pf.effectTitle });
  const head = await page.evaluate(() => {
    const t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '';
    const place = document.getElementById('panel-place');
    return {
      banner: document.getElementById('district-banner').hidden ? '' : document.getElementById('district-banner').innerText.trim(),
      switchHidden: document.getElementById('view-switch').hidden, world3d: Boolean(window.__app.district.entry?.world3d),
      tabs: [...document.querySelectorAll('.panel-tabs button')].map(t),
      zones: [...place.children].map(el => el.id), heads: [...place.querySelectorAll('h3')].filter(el => el.getClientRects().length > 0).map(t),
      ranges: [...document.querySelectorAll('input[type=range]')].map(el => el.id), numbers: [...document.querySelectorAll('input[type=number]')].map(el => el.id),
      removed: ['#plan-card', '#plan-chips', '#cmp-card', '#duel-card', '#asis-card', '#pin-mode', '#pin-done', '#agents-summary', '#consensus-summary', '#solo-fold', '#empty-card', '[data-k]', '[data-k-range]', '[data-plan]', '[data-apply]'].filter(sel => document.querySelector(sel)),
      tables: document.querySelectorAll('#panel-place table, #panel-agents table').length,
      quick: [...document.querySelectorAll('main button')].filter(b => /^\s*[0-9]+\s*곳\s*$/.test(b.innerText)).length,
      pinButtons: [...document.querySelectorAll('button')].filter(b => /가상 설치/.test(`${b.innerText} ${b.getAttribute('aria-label') ?? ''}`)).map(b => b.id),
    };
  });
  add(`${P}.sample_banner_matches_status`, st.sample ? /샘플 미리보기/.test(head.banner) && head.banner.includes(st.name) : head.banner === '', head.banner);
  add(`${P}.view_switch_only_with_3d_asset_on_wide_screen`, head.switchHidden === !(head.world3d && !s.mobile), { hidden: head.switchHidden, world3d: head.world3d });
  add(`${P}.four_tabs`, same(head.tabs, TAB_NAMES), head.tabs);
  add(`${P}.four_zones_only_in_order`, same(head.zones, PLACE_ZONES) && same(head.heads, ['직접 설치한 대여소', recTitle(K0, 0), EFFECT_TITLE])
    && pf.pinHint === DESIGN_HINT && pf.pinAdd === PIN_BUTTON && pf.pinAddHeight >= (s.mobile ? 44 : 40), { zones: head.zones, heads: head.heads, hint: pf.pinHint, pin_button: [pf.pinAdd, pf.pinAddHeight] });
  add(`${P}.no_sliders_plan_buttons_or_tables`, same(head.ranges, ['time']) && head.numbers.length === 0 && pf.kControls.length === 0 && head.removed.length === 0 && head.tables === 0 && head.quick === 0 && same(head.pinButtons, ['pin-add']),
    { range_inputs: head.ranges, number_inputs: head.numbers, removed_still_there: head.removed, tables: head.tables, quick_buttons: head.quick, pin_buttons: head.pinButtons });
  // 추천 한 줄: 번호 · 이름 · 지지 에이전트 꼬리표 · 설치/해제 단추뿐(기존 대여소와의 거리는 적지 않는다)
  const cardsOk = cards => cards.every(c => c.role === 'switch' && c.id === c.wantId && c.no === c.wantNo && c.name === c.wantName && c.name.length > 0 && c.on === c.wantOn && c.action === (c.on ? '해제' : '설치') && same(c.tags, c.wantTags) && c.tags.length >= 1
    && c.parts === 'rec-no,rec-text,rec-btn' && c.meta === 'rec-name,rec-tags');
  add(`${P}.rec_rows_number_name_tags_and_button_only`, pf.recCards.length === K0 && cardsOk(pf.recCards) && pf.recCards.every((c, i) => c.no === String(i + 1)) && pf.recColumns === 1,
    { columns: pf.recColumns, grid_width: Math.round(pf.recGridWidth), cards: pf.recCards.map(c => [c.no, c.name, c.tags.join('+'), c.parts, c.meta, c.action]) });
  let numbers = await mapNumbers(page);
  add(`${P}.map_numbers_match_rec_cards`, numbers.length === K0 && numbers.every(m => !m.pin && m.drawn === m.order && pf.recCards[m.order - 1]?.id === m.id), numbers);
  const lay = await layoutInfo(page);
  let inner = await innerLayout(page);
  add(`${P}.no_horizontal_scroll_or_overlap`, lay.docScrollX <= 0 && lay.bodyScrollX <= 0 && lay.panelScrollX <= 0 && lay.toolbarScrollX <= 0 && lay.overlaps.length === 0 && lay.outside.length === 0 && innerOk(inner),
    { docScrollX: lay.docScrollX, panelScrollX: lay.panelScrollX, toolbarScrollX: lay.toolbarScrollX, overlaps: lay.overlaps, outside: lay.outside, inner });
  add(`${P}.one_line_banner`, inner.noteParts === 2 && inner.noteLines === 1 && !st.note.includes('|'), { note: st.note, parts: inner.noteParts, lines: inner.noteLines });
  if (s.mobile) {
    const r = lay.rects, [w, h] = lay.inner;
    add(`${P}.mobile_order_tabs_map_playbar_panel`, r.header.top < r.map.top && r.map.bottom <= r.playbar.top + 1 && r.playbar.bottom <= r.panel.top + 12 && r.map.top < h * 0.3 && r.map.bottom <= h * 0.62 && r.panel.bottom <= h + 1 && lay.docScrollY <= 0,
      { rects: r, inner: [w, h], docScrollY: lay.docScrollY });
    info(`${P}.district_tab_strip_scroll_px`, lay.districtTabsScrollX);
    // 휴대폰 첫 화면: 지도 바로 아래에 핵심 숫자 두 개가 먼저 오고, 그 아래 가상 설치 단추(44px 이상)까지 스크롤 없이 보인다
    const fold = await page.evaluate(() => {
      const r = el => { const b = el?.getBoundingClientRect(); return b ? { top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height * 10) / 10 } : null; };
      return { map: r(document.getElementById('map2d')), playbar: r(document.querySelector('.playbar')), kpis: r(document.querySelector('#effect .kpis')), pin: r(document.getElementById('pin-add')), scrollTop: document.getElementById('panel-body').scrollTop, h: innerHeight };
    });
    add(`${P}.mobile_first_screen_kpis_and_pin_button`, Boolean(fold.kpis && fold.pin) && fold.scrollTop === 0 && fold.kpis.top >= fold.playbar.bottom && fold.kpis.bottom <= fold.pin.top && fold.pin.bottom <= fold.h && fold.kpis.top - fold.map.bottom <= 150 && fold.pin.height >= 44, fold);
  }
  await snapshot(s, `${id}-first`);
  await shot(s, `${dev}_${id}_first`);

  // --- 설치 전 / 설치 후 ------------------------------------------------------------------------
  const tripsBefore = pf.kpis[0]?.data;
  await tapOn(s, '#policy-asis');
  await settle(page, 120);
  st = await state(page);
  pf = await placeFacts(page);
  const pressed = await page.evaluate(() => [document.getElementById('policy-asis').getAttribute('aria-pressed'), document.getElementById('policy-tobe').getAttribute('aria-pressed')]);
  add(`${P}.before_hides_new_stations_and_rings`, st.policy === 'asis' && st.siteDots === 0 && st.pinMarks === 0 && st.boost === 0, { dots: st.siteDots, pins: st.pinMarks, boost: st.boost });
  add(`${P}.before_banner_is_current_operation`, st.note === bannerBefore(N) && !/→|AI 추천|내 핀/.test(st.note), { note: st.note, want: bannerBefore(N) });
  // 설치 전/후는 지도가 보여 주는 시점일 뿐이라, 탭 1의 배치와 수치는 그대로 남는다
  add(`${P}.before_keeps_panel_and_numbers`, pressed[0] === 'true' && pressed[1] === 'false' && st.k === K0 && st.on === K0 && pf.kpis.length === 2 && pf.kpis[0].data === tripsBefore && pf.recCards.every(c => c.on), { pressed, trips: pf.kpis[0]?.data });
  await snapshot(s, `${id}-asis`);
  await shot(s, `${dev}_${id}_before`);
  await tapOn(s, '#policy-tobe');
  await settle(page, 120);
  st = await state(page);
  const improved = await page.evaluate(() => window.__app.scenario.days.improvedCount);
  add(`${P}.after_restores_placement`, st.policy === 'tobe' && st.siteDots === K0 && (improved > 0 ? st.boost > 0 : st.boost === 0) && st.note === bannerAfter(N, 0, K0), { dots: st.siteDots, boost: st.boost, improved, note: st.note });
  // 설치 전에서 배치를 바꾸면 설치 후로 넘어간다
  await tapOn(s, '#policy-asis');
  await settle(page, 100);
  await tapOn(s, '#rec-all');
  await mapIdle(page);
  const moved = await state(page);
  await tapOn(s, '#rec-all');
  await mapIdle(page);
  st = await state(page);
  add(`${P}.placement_action_switches_to_after`, moved.policy === 'tobe' && moved.on === 0 && moved.siteDots === 0 && moved.note === bannerAfter(N, 0, 0) && st.on === K0 && st.siteDots === K0, { policy: moved.policy, note: moved.note, back: st.recs });

  // --- 목표 대여소 수(K) -----------------------------------------------------------
  const kProblems = [], kSeen = {};
  for (const k of [3, 10, 1, 7, 4]) {
    await setK(page, k);
    const got = await waitK(page, k);
    await mapIdle(page);
    await settle(page, 60);
    const now = await state(page), facts = await placeFacts(page), view = await camera(page), carbon = await carbonNow(page);
    const context = await page.evaluate(() => document.getElementById('nego-context')?.innerText.replace(/\s+/g, ' ').trim() ?? '');
    const ok = got && now.k === k && now.pins === 0 && now.recCount === k && now.on === k && now.siteDots === k && now.count === k && now.policy === 'tobe'
      && now.note === bannerAfter(N, 0, k) && facts.recTitle === recTitle(k, 0) && facts.recCards.length === k && cardsOk(facts.recCards) && facts.recAllChecked === 'true'
      && facts.effectTitle === EFFECT_TITLE && view.atHome && carbonOk(carbon) && now.nego && now.nego.n === k && now.nego.ids === k && now.nego.order === k && now.nego.rounds === 5
      && context === `추천 ${k}곳 기준`;
    if (!ok) kProblems.push({ k, got, state: { k: now.k, recs: now.recs, dots: now.siteDots, note: now.note }, title: facts.recTitle, at_home: view.atHome, carbon: carbonOk(carbon), nego: now.nego, context });
    kSeen[k] = { note: now.note, at_home: view.atHome, lca: carbon.shown[4] };
    if (k === 10) { await snapshot(s, `${id}-k10`); await shot(s, `${dev}_${id}_k10`); }
  }
  add(`${P}.changing_the_target_updates_everything`, kProblems.length === 0, kProblems.length ? kProblems.slice(0, 3) : kSeen);
  // 범위를 벗어난 값 · 소수: 1~10 안의 정수로 맞춰진다
  const odd = [];
  for (const [typed, want] of [['0', 1], ['11', 10], ['-3', 1], ['2.6', 3], ['25', 10]]) {
    await setK(page, typed);
    await mapIdle(page, 200);
    const now = await page.evaluate(() => ({ k: window.__app.scenario.k, recs: window.__app.scenario.recs.length, text: document.getElementById('panel-place').innerText }));
    odd.push({ typed, want, k: now.k, ok: now.k === want && now.recs === want && !/NaN|undefined/.test(now.text) });
  }
  add(`${P}.target_stays_within_1_to_10`, odd.every(o => o.ok), odd);
  await setK(page, K0);
  await waitK(page, K0);
  await mapIdle(page);

  // --- 탄소 감축 5단계 · 핵심 숫자 -------------------------------------------------------------------
  const lookOf = () => page.evaluate(() => {
    const steps = [...document.querySelectorAll('#waterfall-card .wf-steps li')].map(li => ({ no: li.querySelector('b').innerText, name: li.querySelector('span').innerText, value: li.querySelector('em').innerText, cls: li.className, color: li.querySelector('.wf-bar s').style.background }));
    const css = el => { if (!el) return null; const c = getComputedStyle(el); return { size: parseFloat(c.fontSize), color: c.color, weight: c.fontWeight }; };
    const card = document.getElementById('waterfall-card');
    return { steps, bars: card.querySelectorAll('.wf-bar s').length, title: card.querySelector('.band')?.textContent.replace(/\s+/g, ' ').trim() ?? '', kpiValue: css(document.querySelector('.kpi .kpi-value')), kpiUnit: css(document.querySelector('.kpi .kpi-value small')), kpiSubs: document.querySelectorAll('#effect .kpi-sub').length,
      // 그림 속 글자와 카드의 글자(제목 · 단계 이름 · 값)
      words: card.textContent.replace(/\s+/g, ' ') };
  });
  let c = await carbonNow(page);
  const look = await lookOf();
  pf = await placeFacts(page);
  const stepNames = look.steps.map(x => `${x.no}${x.name}`);
  // 다섯 단계의 이름은 쉬운 말로(승용차 대체 · 수거 트럭 · 운행 감축 · 제조·수리 · 최종 감축), 단위는 톤/년. 카드에 어려운 계산 용어가 없다
  add(`${P}.five_step_carbon_flow`, look.bars === 5 && same(stepNames, STEP_NAMES) && !/LCA|순감축|순배출|tCO₂|재배치/.test(look.words) && /^탄소 감축 과정 ?톤\/년$/.test(look.title)
    && /^\+/.test(look.steps[0].value) && /^−/.test(look.steps[1].value) && /^=/.test(look.steps[2].value) && /^−/.test(look.steps[3].value) && /^=/.test(look.steps[4].value), { steps: look.steps, title: look.title, old_words_in_card: (look.words.match(/.{0,20}(?:LCA|순감축|순배출|tCO₂|재배치).{0,20}/g) ?? []).slice(0, 3) });
  add(`${P}.carbon_steps_add_up`, c.identity1 < 1e-9 && c.identity2 < 1e-9, { steps: c.want });
  add(`${P}.carbon_steps_equal_engine`, carbonOk(c), carbonBrief(c));
  add(`${P}.carbon_step_colors_distinct`, new Set([look.steps[0].color, look.steps[1].color, look.steps[2].color]).size === 3 && look.steps[1].color === look.steps[3].color, look.steps.map(x => x.color));
  // 핵심 숫자 두 개: 큰 숫자와 작은 단위만(보조 줄 없음). 새 화면은 단위를 조금 키웠다(데스크톱 26/14px, 모바일 23/13px)
  add(`${P}.kpi_big_number_small_unit`, Boolean(look.kpiValue && look.kpiUnit) && look.kpiValue.size >= 22 && look.kpiUnit.size <= 14 && look.kpiValue.size / look.kpiUnit.size >= 1.75 && look.kpiSubs === 0
    && pf.kpis.length === 2 && pf.kpis[0].tip > 12 && pf.kpis.every(k => k.sub === null) && !/95% 구간/.test(pf.effectText), { value: look.kpiValue, unit: look.kpiUnit, subs: look.kpiSubs, texts: pf.kpis.map(k => [k.key, k.value]) });
  // 화면의 두 숫자 = 엔진 값: 실린 값(data-value)은 글자 그대로, 적힌 글자는 그 자릿수 안에서
  // 연간 추가 이용은 10만 건부터 '+102.6만 건', 그 아래는 '+43,358건'. 실제 탄소 감축은 '57.2톤/년'(최종 감축량)
  add(`${P}.kpi_matches_engine`, c.kpiExact && pf.kpis[0].name === KPI_NAMES[0] && tripsTextOk(pf.kpis[0].value, c.trips) && tonsTextOk(pf.kpis[1].value, Number(c.wantKpi.er), pf.kpis[1].name)
    && Number(c.wantKpi.er) === c.lca, { shown: c.kpi, engine: c.wantKpi, text: pf.kpis.map(k => k.value) });
  // 탄소가 줄면 그래프 제목에 표시를 달지 않는다(늘 때만 「탄소 증가」)
  if (c.lca >= 0) add(`${P}.positive_lca_shows_no_flag`, c.flag === '' && c.deficit === 'false' && !c.finalNeg && !c.erNeg && c.erName === KPI_NAMES[1], { lca: c.lca, flag: c.flag, er: c.erText });
  // 신규 대여소가 하나도 없는 상태(추천을 모두 끈다): 빈 값이 깨져 보이지 않는다
  await tapOn(s, '#rec-all');
  await mapIdle(page);
  st = await state(page);
  pf = await placeFacts(page);
  c = await carbonNow(page);
  cam = await camera(page);
  const zeroText = await page.evaluate(() => document.getElementById('panel-place').innerText);
  add(`${P}.zero_new_stations_state_is_clean`, st.on === 0 && st.count === 0 && st.siteDots === 0 && st.boost === 0 && st.note === bannerAfter(N, 0, 0) && pf.effectTitle === EFFECT_TITLE && pf.recAllChecked === 'false' && pf.recCards.every(x => !x.on)
    && carbonOk(c) && c.shown.every(v => Number(v) === 0) && c.flag === '' && pf.kpis.length === 2 && pf.kpis[0].value === '+0건' && pf.kpis[1].value === '0.0톤/년' && !c.erNeg && !/NaN|undefined|Infinity|−0\.0 /.test(zeroText) && cam.atHome,
    { note: st.note, steps: c.shown, kpis: pf.kpis.map(k => k.value), flag: c.flag, at_home: cam.atHome });
  await snapshot(s, `${id}-zero`);
  // 반올림하면 0.0으로 보이는 아주 작은 순감축(±0.05 t 미만)이 있으면, 그 배치에서 "−0.0" 같은 표기가 나오지 않는지 본다
  const tiny = await page.evaluate(() => {
    const sc = window.__app.scenario;
    for (const k of [5, 3, 10, 7, 4, 6, 8, 9, 2, 1]) {
      const order = sc.negotiator.negotiate(k, { fixed: [] }).consensus.order;
      for (const id of order) {
        const a = sc.engine.evaluate([id]).annual;
        for (const f of ['er_lca_direct_t', 'er_official_direct_t']) if (a[f] !== 0 && Math.abs(a[f]) < 0.05) return { k, id, field: f, value: a[f] };
      }
    }
    return null;
  });
  if (tiny) {
    await setK(page, tiny.k);
    await mapIdle(page);
    if ((await state(page)).on > 0) { await tapOn(s, '#rec-all'); await mapIdle(page); }
    await page.locator(`#rec-body .rec-btn[data-rec="${attr(tiny.id)}"]`).click();
    await mapIdle(page);
    const shown = await page.evaluate(() => ({
      text: `${document.getElementById('panel-place').innerText} ${document.getElementById('panel-carbon').textContent}`,
      final: document.querySelector('#waterfall-card .wf-steps li:last-child em').innerText,
      third: document.querySelector('#waterfall-card .wf-steps li:nth-child(3) em').innerText,
      er: document.querySelector('#effect .kpi[data-kpi="er"] .kpi-value').innerText.replace(/\s+/g, ' ').trim(),
    }));
    const zero = /[−-]\s?0\.0+(?![0-9])/, bad = [shown.text.match(zero)?.[0]].filter(Boolean);
    const own = tiny.field === 'er_lca_direct_t' ? shown.final : shown.third;
    add(`${P}.tiny_net_values_keep_a_visible_digit`, bad.length === 0 && /[1-9]/.test(own) && !/연\s*0\.0\s*톤 증가/.test(shown.text) && (tiny.field !== 'er_lca_direct_t' || /[1-9]/.test(shown.er)), { case: tiny, shown: own, kpi: shown.er, bad });
    await snapshot(s, `${id}-tiny`);
  } else info(`${P}.no_tiny_net_value_in_this_district`, true);
  await resetAll(page);
  await mapIdle(page);

  // --- 탭 2: 추천을 도출한 설득 · 합의 과정(내 핀이 없을 때) ------------------------------------------------
  // 말풍선 꼬리표: 제안 · 반론(또는 설득 · 양보) · 비용 검토 · 조정 · 합의
  const TAGS = { 'issue-carbon': ['제안'], 'issue-welfare': ['설득', '반론', '양보'], 'issue-budget': ['비용 검토'], 'issue-mediate': ['조정'], 'issue-decide': ['합의'] };
  // 협상 탭의 말풍선과 접어 둔 기록에서 쉬운 말로 바꾼 계산 용어 · 기술 설명 줄
  const HARD_WORDS = /LCA|손익분기|처리 상한|단독안|순배출|공식 순감축|실적으로 치지|순감축|후보 거점 [0-9,]+곳 중|신규 대여소 간 [0-9,]+m 이상|출발 초안 [0-9]+개|잣대/;
  const persuasionOk = (ag, M, n) => {
    const b = Object.fromEntries(ag.bubbles.map(x => [x.id, x]));
    const ids = ag.bubbles.map(x => x.id);
    const order = same(ids, ['issue-carbon', 'issue-welfare', 'issue-budget', 'issue-mediate', 'issue-decide']) || same(ids, ['issue-carbon', 'issue-welfare', 'issue-budget', 'issue-decide']);
    if (!order) return false;
    const shape = ag.bubbles.every(x => TAGS[x.id].includes(x.tag) && x.name === AGENT_NAMES[x.agent] && /[0-9]/.test(x.text) && x.text.length >= 30 && x.namesOk)
      && b['issue-carbon'].agent === 'carbon' && b['issue-welfare'].agent === 'welfare' && b['issue-budget'].agent === 'budget' && b['issue-decide'].agent === 'mediator';
    const words = /승용차 전환/.test(b['issue-carbon'].text) && /(톤 감축됩니다|톤 늘어납니다|감축량)/.test(b['issue-carbon'].text)
      && /주민 [0-9]+명이 새로 쓰게 (됩니다|되고)/.test(b['issue-welfare'].text)
      && /(하루 적정량|하루에 처리하는 대여·반납)/.test(b['issue-budget'].text) && /(1톤당|1톤을 줄이는 데|감축이 늘지 않습니다|줄어드는 탄소가 남지 않)/.test(b['issue-budget'].text)
      && (!b['issue-mediate'] || /만족도/.test(b['issue-mediate'].text))
      && /최종 추천은 .+ [0-9]+곳입니다/.test(b['issue-decide'].text) && /만족도는 탄소감축 −?[0-9]+%, 교통복지 −?[0-9]+%, 예산효율 −?[0-9]+%입니다/.test(b['issue-decide'].text)
      && /연간 [0-9.,]+만 건의 이용이 (늘고, 제조·수리 탄소를 빼고도 연 [0-9.,]+톤의 탄소를 줄입니다|늘지만, 제조·수리 탄소를 포함하면 오히려 연 [0-9.,]+톤 늘어납니다)\.$/.test(b['issue-decide'].text)
      && (M ? b['issue-decide'].text.startsWith(`내 핀 ${M}곳에 더할 최종 추천은`) : b['issue-decide'].text.startsWith('최종 추천은'))
      && ag.bubbles.every(x => !HARD_WORDS.test(x.text));
    // 실제 후보지 이름을 인용한다: 최종 합의 말풍선에는 탭 1의 추천(많으면 앞의 5곳)이 그대로 나온다
    const cited = ag.recLabels.slice(0, 5).every(label => b['issue-decide'].text.includes(label)) && same(b['issue-decide'].sites, ag.recIds.slice(0, 5)) && ag.recIds.length === n
      && b['issue-carbon'].sites.length + b['issue-welfare'].sites.length >= 1;
    return shape && words && cited;
  };
  const headOk = (ag, context) => same(ag.order, ['nego-head', 'issues-card', 'log-fold']) && ag.mode === 'negotiation' && ag.context === context && ag.contextCount === 1 && ag.satLabel === '에이전트 만족도' && ag.badges.every(x => Math.abs(x.bar - Math.max(0, Math.min(100, Number(x.value.replace('−', '-').replace('%', ''))))) <= 0.51)
    && same(ag.badges.map(x => x.agent), ['carbon', 'welfare', 'budget']) && same(ag.badges.map(x => x.value), ag.wantSat) && ag.badges.every(x => x.text.includes(AGENT_NAMES[x.agent]));
  const bare = ag => ag.controls.inputs === 0 && ag.controls.tables === 0 && ag.controls.old.length === 0 && ag.controls.buttons.length === 0;
  await tapOn(s, '#tab-agents');
  await settle(page, 250);
  let ag = await agentsFacts(page);
  add(`${P}.agents_tab_context_and_satisfaction`, headOk(ag, `추천 ${K0}곳 기준`), { order: ag.order, context: ag.context, label: ag.satLabel, badges: ag.badges.map(x => x.text), want: ag.wantSat });
  add(`${P}.agents_tab_persuasion_bubbles`, ag.bubbles.length >= 4 && ag.bubbles.length <= 5 && persuasionOk(ag, 0, K0), ag.bubbles.map(x => [x.id, x.tag, x.sites.length, x.text.slice(0, 70)]));
  add(`${P}.agents_tab_has_no_controls_or_tables`, bare(ag), ag.controls);
  add(`${P}.full_log_folded_by_default`, !ag.foldHidden && !ag.foldOpen && ag.foldSummary === `전체 대화 기록 · ${ag.rounds}라운드 · 발언 ${ag.messages}건`, { open: ag.foldOpen, summary: ag.foldSummary });
  info(`${P}.agents_tab_height_in_screens`, ag.ratio);
  if (!s.mobile) add(`${P}.agents_tab_under_3_screens`, ag.ratio <= 3, { ratio: ag.ratio, scroll: ag.scroll });
  inner = await innerLayout(page);
  add(`${P}.agents_tab_fits_without_overlap`, innerOk(inner), inner);
  await snapshot(s, `${id}-agents`);
  await shot(s, `${dev}_${id}_agents`);
  // 긴 말은 세 줄로 줄여 두고, 「더 보기」로 다 보인다
  const more = await page.evaluate(() => {
    const b = document.querySelector('#issues-body [data-more]'); if (!b) return null;
    const p = b.previousElementSibling, look = () => [p.clientHeight, p.scrollHeight, b.textContent, b.getAttribute('aria-expanded')];
    const cut = look(); b.click(); const open = look(); b.click(); return { cut, open, back: look() };
  });
  add(`${P}.long_talk_cut_to_three_lines_with_more_button`, Boolean(more) && more.cut[2] === '더 보기' && more.cut[3] === 'false' && more.open[2] === '접기' && more.open[3] === 'true' && more.open[0] >= more.open[1] - 1 && same(more.back, more.cut), more);
  // 문장 속 후보지 이름을 누르면 지도가 그 자리로 간다
  const link = await page.evaluate(() => { const b = document.querySelector('#issues-body button.site'); if (!b) return null; const c = window.__app.district.candidateById.get(b.dataset.site); return { id: b.dataset.site, lon: c.lon, lat: c.lat }; });
  if (link) {
    await page.locator('#issues-body button.site').first().click();
    await mapIdle(page);
    const center = await page.evaluate(t => { const m = window.__app.map.map, cc = m.getCenter(); return { m: Math.round(m.distance(cc, [t.lat, t.lon])), zoom: m.getZoom(), view: window.__store.get().view, tips: document.querySelectorAll('#map2d .site-tip').length }; }, link);
    add(`${P}.site_link_moves_map_to_that_site`, center.m < 60 && center.zoom >= 14.9 && center.view === '2d' && center.tips === 1, center);
  } else add(`${P}.site_link_moves_map_to_that_site`, false, 'no site link in the bubbles');
  // 접어 둔 전체 기록을 펼치면 다섯 라운드가 모두 나온다
  await tapOn(s, '#log-open');
  await settle(page, 200);
  ag = await agentsFacts(page);
  // 1라운드는 「각자의 안」, 5라운드는 최종 합의안. 기록 아래의 기술 설명 줄(후보 수 · 간격 · 출발 초안)은 없고, 접어 둔 발언에도 어려운 계산 용어가 없다
  const hardInLog = (ag.allText.match(new RegExp(`.{0,24}(?:${HARD_WORDS.source}).{0,24}`, 'g')) ?? []).slice(0, 4);
  add(`${P}.full_log_has_all_rounds_when_opened`, ag.foldOpen && ag.foldRounds === ag.rounds && ag.rounds === 5 && ag.foldMsgs === ag.messages && ag.messages >= 10 && bare(ag)
    && ag.roundTitles[0] === '1라운드 · 각자의 안' && ag.logTail === '' && /최종 합의안은 /.test(ag.allText) && hardInLog.length === 0,
    { rounds: ag.foldRounds, msgs: ag.foldMsgs, titles: ag.roundTitles, tail: ag.logTail, hard_words: hardInLog, controls: ag.controls });
  // '잣대'는 '기준'으로 바뀌었다: 1라운드는 「자기 기준만으로」 고른 안이고, 지배 판정 문장은 「세 기준이 모두 …」
  const noBetter = ag.allText.match(/.{0,8}모두 이보다 좋은 안은 없습니다/g) ?? [];
  add(`${P}.full_log_says_criteria_not_jatdae`, !/잣대/.test(ag.allText) && /자기 기준만으로/.test(ag.allText) && noBetter.every(x => /세 기준이 모두 이보다/.test(x)),
    { jatdae: (ag.allText.match(/.{0,20}잣대.{0,20}/g) ?? []).slice(0, 3), no_better: noBetter });
  await snapshot(s, `${id}-agents-open`);
  // K를 바꿔 가며 협상 문장을 모은다(금지 문구 검사)
  for (const k of [1, 2, 3, 10]) { await page.evaluate(v => window.__app.features.actions.setK(v), k); await settle(page, 150); await snapshot(s, `${id}-agents-k${k}`); }
  await page.evaluate(() => { document.getElementById('log-fold').open = false; window.__app.features.actions.reset(); });
  await tapOn(s, '#tab-place');
  await mapIdle(page);

  // --- 핀 찍기 ---------------------------------------------------------------------------------
  // 「+ 핀 찍기」를 켜고 지도의 한 자리를 눌러 핀을 놓는다. 놓였으면 걸린 시간(ms), 아니면 null
  const pinModeOn = async () => { if (!(await page.evaluate(() => window.__store.get().pinMode))) { await tapOn(s, '#pin-add'); await settle(page, 150); } };
  const dropPin = async point => {
    const before = await page.evaluate(() => window.__app.scenario.pins.length);
    await pinModeOn();
    const tick = Date.now();
    await press(s, point);
    const ok = await page.waitForFunction(n => window.__app.scenario.pins.length === n && document.querySelectorAll('#pin-list .pin-item').length === n, before + 1, { timeout: 8000 }).then(() => true, () => false);
    const ms = Date.now() - tick;
    await settle(page, 100);
    return ok ? ms : null;
  };
  // 핀이 화면의 어느 자리에 놓였는가(누른 자리와의 차이, 화소)
  const pinOffset = (index, point) => page.evaluate(([i, p]) => {
    const app = window.__app, m = app.map.map, host = m.getContainer().getBoundingClientRect(), pin = app.scenario.pins[i];
    if (!pin) return null;
    const at = m.latLngToContainerPoint([pin.lat, pin.lon]);
    return { px: Math.round(Math.hypot(at.x - (p.x - host.left), at.y - (p.y - host.top)) * 100) / 100, m: Math.round(m.distance([pin.lat, pin.lon], [p.lat, p.lon]) * 10) / 10 };
  }, [index, point]);
  const pinTimes = [];

  await tapOn(s, '#pin-add');
  await settle(page, 200);
  st = await state(page);
  pf = await placeFacts(page);
  const toggle = await page.evaluate(() => document.querySelectorAll('#candidates-toggle').length);
  // 핀 찍기를 켜면 후보지가 저절로 나타난다(따로 켜는 단추가 없다). 배너와 배치는 그대로다(설명 글이 뜨지 않는다)
  add(`${P}.pin_mode_on`, st.pinMode && st.pinning && pf.pinAddPressed === 'true' && st.candidatesOn && toggle === 0 && st.note === bannerAfter(N, 0, K0) && st.on === K0 && st.siteDots === K0 && st.policy === 'tobe' && st.view === '2d',
    { pinMode: st.pinMode, pressed: pf.pinAddPressed, candidates: st.candidatesOn, toggle_buttons: toggle, note: st.note });
  await snapshot(s, `${id}-pinmode`);
  await shot(s, `${dev}_${id}_pinmode`);
  // 후보지 위에 마우스를 올리면 「설치 후보지 · 이름」과 쉬운 분류 이름만(기존 대여소와의 거리 · 자료의 분류 값이 없다). 넓은 화면
  if (!s.mobile) {
    const spot = await candidatePoint(page);
    if (spot) {
      await page.mouse.move(spot.x, spot.y);
      await settle(page, 300);
      const tip = await page.evaluate(() => [...document.querySelectorAll('.leaflet-tooltip')].map(el => el.innerText.replace(/\s+/g, ' ').trim()).find(x => x.startsWith('설치 후보지') || /후보/.test(x)) ?? '');
      add(`${P}.candidate_tooltip_plain_words`, tip.startsWith(`설치 후보지 · ${spot.name}`) && !/기존 대여소와|[0-9]+m/.test(tip) && !RAW_CATEGORY.test(tip), { tip, candidate: spot.name });
      await snapshot(s, `${id}-candidate-tip`);
      await page.mouse.move(5, 5);
      await settle(page, 100);
    } else info(`${P}.no_hoverable_candidate_dot`, true);
  }
  // 그만두기: 넓은 화면은 Esc, 휴대폰은 같은 단추를 한 번 더
  if (s.mobile) await tapOn(s, '#pin-add'); else await page.keyboard.press('Escape');
  await settle(page, 150);
  st = await state(page);
  add(`${P}.pin_mode_cancel`, !st.pinMode && !st.pinning && !st.candidatesOn && st.pins === 0 && (await placeFacts(page)).pinAddPressed === 'false', { pinMode: st.pinMode, candidates: st.candidatesOn });
  await pinModeOn();
  // 경계 밖
  const outsidePts = await pickPoints(page, { inside: false, n: 3 });
  if (outsidePts.length) {
    await press(s, outsidePts[outsidePts.length > 1 ? 1 : 0]);
    await settle(page, 150);
    st = await state(page);
    add(`${P}.outside_boundary_blocked_with_toast`, st.pins === 0 && st.toast === '구 경계 밖에는 핀을 놓을 수 없습니다.' && st.pinMode, { pins: st.pins, toast: st.toast, pinMode: st.pinMode });
  } else info(`${P}.no_outside_point_in_view`, true);
  // 첫 핀: 그 자리 한 곳만 놓으면 전 과정 순배출이 되는 곳을 먼저 고른다(탄소 적자 표시를 같이 본다)
  const firstSpot = (await pickPoints(page, { inside: true, n: 1, minStationM: 60, lca: 'neg' }))[0] ?? null;
  if (!firstSpot) { add(`${P}.first_pin_makes_pins_the_base_and_recs_wait_off`, false, 'no free spot on the map'); return; }
  pinTimes.push(await dropPin(firstSpot));
  await mapIdle(page, 200);
  st = await state(page);
  pf = await placeFacts(page);
  cam = await camera(page);
  c = await carbonNow(page);
  const R1 = K0 - 1;
  add(`${P}.first_pin_makes_pins_the_base_and_recs_wait_off`, st.pins === 1 && !st.pinMode && !st.pinning && st.k === K0 && st.remaining === R1 && st.recCount === R1 && st.on === 0 && st.siteDots === 0 && st.pinMarks === 1 && st.count === 1 && st.policy === 'tobe' && st.tab === 'place'
    && st.note === bannerAfter(N, 1, 0) && pf.pinHint === '' && pf.pinCount === '1곳' && pf.recTitle === recTitle(R1, 1) && pf.recAllChecked === 'false' && pf.recCards.length === R1 && cardsOk(pf.recCards) && pf.recCards.every(x => !x.on)
    && pf.effectTitle === EFFECT_TITLE && carbonOk(c) && cam.atHome,
    { pins: st.pins, pinMode: st.pinMode, k: st.k, recs: st.recs, note: st.note, title: pf.recTitle, effect: pf.effectTitle, at_home: cam.atHome, carbon: carbonOk(c) });
  const off1 = await pinOffset(0, firstSpot);
  add(`${P}.pin_lands_where_pressed`, Boolean(off1) && off1.px <= (s.mobile ? 1.5 : 0.6), { ...off1, pressed: [firstSpot.x, firstSpot.y] });
  const finals = ['추천 입지', '위치 조정 필요', '재검토 필요'];
  const reviews = () => page.evaluate(() => { const sc = window.__app.scenario; return sc.reviews.map(r => ({ id: r.id, order: r.order, label: r.label, marks: r.marks, decision: r.mediator.label, reason: r.mediator.reason, reasons: ['carbon', 'welfare', 'budget'].map(k => r.verdicts[k].reason), warns: ['carbon', 'welfare', 'budget'].map(k => r.verdicts[k].warn ?? null).filter(Boolean), hard: r.verdicts.budget.hard ?? null, alt: r.mediator.alternative ? { lon: r.mediator.alternative.lon, lat: r.mediator.alternative.lat } : null, lca: r.solo.lca_t, trips: r.solo.trips })); });
  let rv = await reviews();
  // 핀을 놓은 뒤의 알림은 한 줄: 「{핀 이름} 심사가 완료되었습니다」(판정은 핀 카드가 보여 준다)
  add(`${P}.pin_toast_says_review_done`, Boolean(rv[0]?.label) && st.toast === `${rv[0].label} 심사가 완료되었습니다` && finals.includes(rv[0].decision), { toast: st.toast, label: rv[0]?.label, decision: rv[0]?.decision });
  // 핀 한 줄: [번호 · 이름][✕]뿐(판정 배지 · 종합 판정 · 근거 한 줄이 없다). 펼쳐 있으면 그 아래에 상세 심사가 붙는다
  const itemOk = (item, r) => Boolean(r) && item.id === r.id && item.no === String(r.order) && item.name === r.label && item.del === '✕'
    && item.rowParts === 'pin-main,pin-del' && item.mainParts === 'pin-no,pin-name' && item.extra === 0 && item.parts === (item.open ? 'pin-row,pin-review' : 'pin-row');
  // 막 찍은 핀은 상세 심사가 펼쳐진 채로 나온다
  add(`${P}.pin_row_number_name_delete_and_review_opens`, pf.pinItems.length === 1 && Boolean(itemOk(pf.pinItems[0], rv[0])) && pf.pinItems[0].open && pf.pinItems[0].expanded === 'true' && st.selectedPin === rv[0]?.id
    && Boolean(pf.review) && pf.review.pin === rv[0]?.id && pf.review.title === '핀 #1 입지 심사', { items: pf.pinItems, selected: st.selectedPin, review: pf.review && { pin: pf.review.pin, title: pf.review.title } });
  add(`${P}.pin_labels_use_place_or_dong_names`, rv.every(r => /인근 \(.+\)$|^사용자 지정 #[0-9]+ · .+|\(.+\)$/.test(r.label)), rv.map(r => r.label));
  // 나머지 추천은 내 핀과 기존 대여소를 피해 잡힌다
  const gaps = await page.evaluate(() => {
    const app = window.__app, sc = app.scenario, m = app.map.map, rule = app.district.candidateRules?.min_gap_existing_m ?? null;
    return { pinGap: sc.negotiator.pin_gap_m, rule, recs: sc.recs.map(r => { const cc = app.district.candidateById.get(r.id); return { id: r.id, toPin: Math.round(Math.min(...sc.pins.map(p => m.distance([p.lat, p.lon], [cc.lat, cc.lon])))), toStation: Number.isFinite(r.nearest_existing_m) ? Math.round(r.nearest_existing_m) : null }; }) };
  });
  add(`${P}.recs_avoid_my_pin_and_existing_stations`, gaps.recs.length === R1 && gaps.recs.every(r => r.toPin >= gaps.pinGap - 1 && (gaps.rule === null || r.toStation === null || r.toStation >= gaps.rule - 1)), gaps);
  numbers = await mapNumbers(page);
  add(`${P}.map_numbers_match_pin_order`, numbers.length === 1 && numbers[0].pin && numbers[0].drawn === 1, numbers);
  if (c.lca < 0) {
    const rgb = (c.flagBg.match(/[0-9]+/g) ?? []).map(Number);
    const ink = (c.erColor.match(/[0-9]+/g) ?? []).map(Number);
    // 붉은 「탄소 증가」 표시만 둔다(그림 아래 결론 한 줄은 없다). 「실제 탄소 감축」 카드도 붉게, 이름은 '실제 탄소 증가'로 적는다
    add(`${P}.net_emission_flag_is_red_when_lca_negative`, c.flagBad && c.flag === '탄소 증가' && c.deficit === 'true' && rgb[0] > 150 && rgb[0] > rgb[1] * 1.8 && c.finalNeg && c.insight === ''
      && c.erNeg && tonsTextOk(c.erText, c.lca, c.erName) && c.erName === '실제 탄소 증가' && /증가$/.test(c.bigText) && ink[0] > 120 && ink[0] > ink[1] * 1.8, { lca: c.lca, trips: c.trips, flag: c.flag, bg: c.flagBg, final: c.texts[4], insight: c.insight, er: [c.erText, c.erNeg, c.erColor] });
    await shot(s, `${dev}_${id}_net_emission`);
  } else info(`${P}.no_single_spot_with_negative_lca`, { lca: c.lca });
  await snapshot(s, `${id}-pin1`);
  await shot(s, `${dev}_${id}_pin1`);

  // 탭 2: 내 핀을 전제로 한 협상
  await tapOn(s, '#tab-agents');
  await settle(page, 200);
  ag = await agentsFacts(page);
  const dupNote = ag.bubbles.find(x => x.id === 'issue-budget')?.text ?? '';
  add(`${P}.agents_tab_follows_my_pin`, headOk(ag, `직접 설치 1곳 + 추천 ${R1}곳 기준`) && ag.bubbles.length >= 4 && ag.bubbles.length <= 5 && persuasionOk(ag, 1, R1) && bare(ag) && !ag.foldOpen
    && (ag.blocked > 0 ? dupNote.includes(`후보지 ${ag.blocked}곳은 중복 투자라 처음부터 뺐습니다.`) : true), { context: ag.context, badges: ag.badges.map(x => x.text), bubbles: ag.bubbles.map(x => [x.id, x.tag, x.text.slice(0, 60)]), blocked: ag.blocked });
  await snapshot(s, `${id}-agents-pin1`);
  await shot(s, `${dev}_${id}_agents_pin1`);
  await page.evaluate(() => { for (const d of document.querySelectorAll('#panel-agents details')) d.open = true; });
  await settle(page, 120);
  await snapshot(s, `${id}-agents-pin1-open`);
  await page.evaluate(() => { document.getElementById('log-fold').open = false; });
  await tapOn(s, '#tab-place');
  await settle(page, 150);

  // --- 추천 단추: 설치하면 그 동네로 다가가고, 끄면 구 전체 보기로 돌아온다. 그때마다 탄소 5단계가 엔진 값과 같다 ---
  const targetOf = rid => page.evaluate(v => { const cc = window.__app.district.candidateById.get(v); return { lon: cc.lon, lat: cc.lat, label: window.__app.scenario.negotiator.labelOf(v) }; }, rid);
  const flip = async rid => { await page.locator(`#rec-body .rec-btn[data-rec="${attr(rid)}"]`).click(); await mapIdle(page); await settle(page, 60); };
  const recIds = pf.recCards.map(x => x.id);
  const trace = [];
  const step = async (rid, i, wantOn, wantCount, pass) => {
    const target = await targetOf(rid);
    await flip(rid);
    const now = await state(page), view = await camera(page, target), carbon = await carbonNow(page);
    const card = await page.evaluate(v => { const b = document.querySelector(`#rec-body .rec-btn[data-rec="${v.replace(/["\\]/g, '\\$&')}"]`); return { on: b?.getAttribute('aria-checked') === 'true', dots: document.querySelectorAll('#map2d .site-dot').length, all: String(document.getElementById('rec-all').textContent === '전체 해제') }; }, rid);
    const ok = card.on === wantOn && now.on === wantCount && now.siteDots === wantCount && now.count === 1 + wantCount && now.pins === 1 && now.note === bannerAfter(N, 1, wantCount)
      && card.all === String(wantCount === recIds.length) && carbonOk(carbon) && (wantOn ? view.atTarget && view.tips === 1 : view.atHome && view.tips === 0) && now.policy === 'tobe';
    trace.push({ pass, card: i + 1, action: wantOn ? 'ON' : 'OFF', ok, on_count: now.on, zoom: view.zoom, near_zoom: view.nearZoom, home_zoom: view.homeZoom, to_site_m: view.toTargetM, at_site: view.atTarget, at_home: view.atHome, banner: now.note,
      steps_shown: carbon.shown, steps_engine: carbon.want, exact: carbon.exact, recomputed: carbon.again, kpi_exact: carbon.kpiExact });
    return carbon;
  };
  // (가) 한 곳씩 켰다가 끈다
  const seenLca = new Set();
  for (const [i, rid] of recIds.entries()) { const on = await step(rid, i, true, 1, '한 곳씩'); seenLca.add(on.shown[4]); if (i === 0) { await snapshot(s, `${id}-rec-on`); await shot(s, `${dev}_${id}_rec_on`); } await step(rid, i, false, 0, '한 곳씩'); }
  add(`${P}.rec_switch_on_zooms_in_off_returns_and_numbers_match`, trace.length === 2 * recIds.length && trace.every(x => x.ok), trace.every(x => x.ok)
    ? { cards: recIds.length, on_zoom: trace[0].zoom, off_zoom: trace[1].zoom, max_distance_to_site_m: Math.max(...trace.filter(x => x.action === 'ON').map(x => x.to_site_m)), distinct_final_values: seenLca.size }
    : trace.filter(x => !x.ok).slice(0, 2));
  // (나) 차례로 모두 켠 뒤 차례로 끈다(여러 곳이 켜진 상태의 수치)
  const before2 = trace.length;
  for (const [i, rid] of recIds.entries()) await step(rid, i, true, i + 1, '차례로 누적');
  await snapshot(s, `${id}-recs-all-on`);
  await shot(s, `${dev}_${id}_recs_all_on`);
  for (const [i, rid] of recIds.entries()) await step(rid, i, false, recIds.length - i - 1, '차례로 누적');
  const second = trace.slice(before2);
  add(`${P}.rec_switches_accumulate_and_numbers_match`, second.length === 2 * recIds.length && second.every(x => x.ok), second.every(x => x.ok) ? { steps: second.length, final_values: second.map(x => x.steps_shown[4]) } : second.filter(x => !x.ok).slice(0, 2));
  info(`${P}.rec_toggle_trace`, trace);
  // 「전체 켜기」: 한꺼번에 켜고 끌 때는 구 전체 보기를 유지한다
  const allTrace = [];
  for (const wantOn of [true, false]) {
    await tapOn(s, '#rec-all');
    await mapIdle(page);
    const now = await state(page), view = await camera(page), carbon = await carbonNow(page), facts = await placeFacts(page);
    allTrace.push({ want: wantOn, ok: now.on === (wantOn ? R1 : 0) && now.siteDots === now.on && now.note === bannerAfter(N, 1, now.on) && facts.recAllChecked === String(wantOn) && facts.recCards.every(x => x.on === wantOn) && view.atHome && view.tips === 0 && carbonOk(carbon),
      recs: now.recs, at_home: view.atHome, zoom: view.zoom, lca: carbon.shown[4], exact: carbon.exact });
  }
  add(`${P}.all_switch_keeps_whole_district`, allTrace.every(x => x.ok), allTrace);

  // --- 핀 카드: 찍은 직후에는 상세 심사가 펼쳐져 있다. 누르면 접히며 구 전체 보기로, 다시 누르면 펼쳐지며 지도가 그 핀으로 간다 ---
  const pin1 = await page.evaluate(() => { const p = window.__app.scenario.pins[0]; return { id: p.id, lon: p.lon, lat: p.lat }; });
  const autoOpen = (await state(page)).selectedPin === pin1.id;
  await page.locator('#pin-list .pin-main').first().click();
  await mapIdle(page);
  st = await state(page);
  cam = await camera(page);
  add(`${P}.pin_card_click_closes_auto_opened_review`, autoOpen && st.selectedPin === null && !(await placeFacts(page)).review && cam.atHome, { auto_open: autoOpen, selected: st.selectedPin, at_home: cam.atHome });
  await page.locator('#pin-list .pin-main').first().click();
  await mapIdle(page);
  st = await state(page);
  pf = await placeFacts(page);
  cam = await camera(page, pin1);
  const badges = ['O 추천', '△ 조건부', 'X 비추천', 'O추천', '△조건부', 'X비추천'];
  const selectedMark = await page.evaluate(() => document.querySelectorAll('#map2d .pin.is-selected').length);
  add(`${P}.pin_card_opens_review_and_camera`, st.selectedPin === pin1.id && pf.pinItems[0].open && pf.pinItems[0].expanded === 'true' && Boolean(pf.review) && pf.review.pin === pin1.id && pf.review.title === '핀 #1 입지 심사'
    && same(pf.review.cards.map(x => x.agent), ['carbon', 'welfare', 'budget', 'mediator']) && pf.review.cards.slice(0, 3).every(x => badges.includes(x.badge) && x.reason.length >= 20) && finals.includes(pf.review.cards[3].badge) && pf.review.cards[3].reason.length >= 20
    && pf.review.alt === 0 && cam.atTarget && selectedMark === 1, { selected: st.selectedPin, title: pf.review?.title, cards: pf.review?.cards.map(x => [x.name, x.badge, x.reason.slice(0, 50)]), alt: pf.review?.alt, zoom: cam.zoom, to_pin_m: cam.toTargetM });
  // 심사 카드 네 장은 쉬운 말: 어려운 계산 용어가 없고, 정책조정은 '추천 n · 조건부 n · 비추천 n으로 의견이 갈립니다(모였습니다).'와 이유 한 문장뿐. 경고 꼬리표는 짧은 이름
  add(`${P}.pin_review_plain_words`, Boolean(pf.review) && reviewWordsOk(pf.review.cards.map(x => x.reason), pf.review.cards[3]?.reason ?? '') && pf.review.cards.every(x => x.warns.every(w => WARN_CHIPS.includes(w))),
    { cards: pf.review?.cards.map(x => [x.agent, x.reason, x.warns.join('+')]) });
  inner = await innerLayout(page);
  add(`${P}.pin_review_fits_without_overlap`, innerOk(inner), inner);
  await snapshot(s, `${id}-pin-review`);
  await shot(s, `${dev}_${id}_pin_review`);
  await page.locator('#pin-list .pin-main').first().click();
  await mapIdle(page);
  st = await state(page);
  cam = await camera(page);
  add(`${P}.pin_card_closes_and_returns_to_whole_district`, st.selectedPin === null && !(await placeFacts(page)).review && cam.atHome, { selected: st.selectedPin, at_home: cam.atHome });
  // 지도 위 핀의 말풍선: 제목(핀 번호 · 이름)과 「심사 보기」 · 「삭제」뿐
  await goHome(page);
  if (await pressVisible(s, '#map2d .pin')) {
    await settle(page, 350);
    const pop = await page.evaluate(() => {
      const c = document.querySelector('.leaflet-popup-content .pop-pin'), t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '';
      if (!c) return { text: t(document.querySelector('.leaflet-popup-content')) };
      const sc = window.__app.scenario, label = sc.reviews.find(r => r.id === sc.pins[0]?.id)?.label ?? '';
      return { parts: [...c.children].map(x => x.className.split(' ')[0]), title: t(c.querySelector('.pop-title')), buttons: [...c.querySelectorAll('button')].map(b => `${b.dataset.pop}:${t(b)}`), label };
    });
    await snapshot(s, `${id}-pin-pop`);
    await page.locator('.leaflet-popup [data-pop="pin-detail"]').click().catch(() => {});
    await settle(page, 300);
    const opened = await page.evaluate(() => ({ selected: window.__store.get().selectedPin, review: Boolean(document.getElementById('review-card')), popup: Boolean(document.querySelector('.leaflet-popup')), tab: window.__app.panels.active }));
    add(`${P}.pin_popover_title_review_and_delete_only`, same(pop.parts, ['pop-title', 'pop-actions']) && pop.title === `핀 #1 ${pop.label}` && pop.label.length > 0 && same(pop.buttons, ['pin-detail:심사 보기', 'pin-remove:삭제'])
      && opened.selected === pin1.id && opened.review && !opened.popup && opened.tab === 'place', { pop, opened });
    await page.locator('#pin-list .pin-main').first().click();
    await mapIdle(page);
  } else add(`${P}.pin_popover_title_review_and_delete_only`, false, 'pin marker not pressable');
  // 핀을 끌어 옮기면 그 자리에서 다시 심사한다(넓은 화면)
  if (!s.mobile) {
    await goHome(page);
    const grab = await page.evaluate(() => {
      const app = window.__app, m = app.map.map, el = document.querySelector('#map2d .pin'), host = m.getContainer().getBoundingClientRect(), pin = app.scenario.pins[0];
      if (!el) return null;
      const r = el.getBoundingClientRect(), at = m.latLngToContainerPoint([pin.lat, pin.lon]);
      for (const [dx, dy] of [[46, 22], [-46, 22], [46, -22], [-46, -22], [30, 0], [-30, 0]]) {
        const ll = m.containerPointToLatLng([at.x + dx, at.y + dy]);
        if (at.x + dx < 20 || at.y + dy < 60 || at.x + dx > host.width - 20 || at.y + dy > host.height - 20) continue;
        if (app.scenario.reviewer.locate(ll.lng, ll.lat).inside) return { x: r.left + r.width / 2, y: r.top + r.height / 2, dx, dy, from: [pin.lon, pin.lat] };
      }
      return null;
    });
    if (grab) {
      await page.mouse.move(grab.x, grab.y);
      await page.mouse.down();
      await page.mouse.move(grab.x + grab.dx / 4, grab.y + grab.dy / 4, { steps: 3 });
      await page.mouse.move(grab.x + grab.dx, grab.y + grab.dy, { steps: 8 });
      await page.mouse.up();
      await settle(page, 300);
      const movedPin = await page.evaluate(g => {
        const app = window.__app, m = app.map.map, pin = app.scenario.pins[0], a = m.latLngToContainerPoint([g.from[1], g.from[0]]), b = m.latLngToContainerPoint([pin.lat, pin.lon]);
        const toast = document.getElementById('toast');
        return { dx: Math.round(b.x - a.x), dy: Math.round(b.y - a.y), pins: app.scenario.pins.length, toast: toast.hidden ? '' : toast.innerText.trim(), items: document.querySelectorAll('#pin-list .pin-item').length, name: document.querySelector('#pin-list .pin-name')?.innerText.trim(), label: pin.label };
      }, grab);
      c = await carbonNow(page);
      add(`${P}.pin_drag_moves_and_rereviews`, Math.abs(movedPin.dx - grab.dx) <= 3 && Math.abs(movedPin.dy - grab.dy) <= 3 && movedPin.pins === 1 && movedPin.items === 1 && movedPin.toast === `${movedPin.label} 심사가 완료되었습니다` && movedPin.name === movedPin.label && carbonOk(c), { want: [grab.dx, grab.dy], moved: movedPin });
      await page.mouse.move(5, 5);
      await page.evaluate(() => window.__app.map.closePopup());
    } else info(`${P}.no_room_to_drag_the_pin`, true);
  }
  // 설치 전이면 핀도 숨는다(탭 1의 핀 목록은 남는다)
  await tapOn(s, '#policy-asis');
  await settle(page, 120);
  st = await state(page);
  const hiddenPins = { pinMarks: st.pinMarks, dots: st.siteDots, boost: st.boost, note: st.note, items: (await placeFacts(page)).pinItems.length };
  await tapOn(s, '#policy-tobe');
  await settle(page, 120);
  st = await state(page);
  add(`${P}.before_hides_my_pins_too`, hiddenPins.pinMarks === 0 && hiddenPins.dots === 0 && hiddenPins.boost === 0 && hiddenPins.note === bannerBefore(N) && hiddenPins.items === 1 && st.pinMarks === 1 && st.pins === 1, { hidden: hiddenPins, backMarks: st.pinMarks });

  // --- 핀을 더 놓는다 ------------------------------------------------------------------------------
  // 「전체 켜기」를 켜 둔 채 핀을 더 찍으면 나머지 추천도 켜진 채로 다시 잡힌다(합계는 목표 수 그대로)
  await tapOn(s, '#rec-all');
  await mapIdle(page);
  await pinModeOn();
  // 두 번째 핀: 기존 대여소의 점 바로 옆(200m 이내) → 예산효율 X(중복 투자). 핀은 대여소 좌표가 아니라 누른 자리에 놓인다
  const dup = await nearStationPoint(page);
  if (dup) {
    pinTimes.push(await dropPin(dup));
    st = await state(page);
    pf = await placeFacts(page);
    rv = await reviews();
    const off2 = await pinOffset(1, dup);
    const spot = await page.evaluate(d => { const app = window.__app, m = app.map.map, pin = app.scenario.pins[1]; if (!pin) return null; const a = m.latLngToContainerPoint([pin.lat, pin.lon]), b = m.latLngToContainerPoint([d.station.lat, d.station.lon]); return { toStationPx: Math.round(Math.hypot(a.x - b.x, a.y - b.y) * 100) / 100, toStationM: Math.round(m.distance([pin.lat, pin.lon], [d.station.lat, d.station.lon])) }; }, dup);
    add(`${P}.all_on_stays_when_pin_added`, st.pins === 2 && st.k === K0 && st.recCount === K0 - 2 && st.on === K0 - 2 && st.count === K0 && st.note === bannerAfter(N, 2, K0 - 2) && pf.recAllChecked === 'true', { pins: st.pins, recs: st.recs, note: st.note });
    add(`${P}.pin_on_station_dot_lands_at_pressed_spot`, Boolean(off2) && off2.px <= (s.mobile ? 1.5 : 0.6) && Boolean(spot) && spot.toStationPx >= 0.5, { off: off2, spot, pressed_px_from_dot: dup.offPx });
    // 막 찍은 둘째 핀의 상세 심사가 펼쳐져 있고, 예산효율 카드가 그 대여소와의 거리로 중복 투자를 알린다
    const budgetCard = pf.review && pf.review.pin === rv[1]?.id ? pf.review.cards.find(x => x.agent === 'budget') ?? null : null;
    // 문장: "기존 대여소 '○○'과(와) 120m로 너무 가까워(기준 200m) 같은 이용자를 나눠 갖게 됩니다."('중복 투자 경고:' 머리말 없음)
    const hit = why => why.match(/^기존 대여소 '(.+)'[과와] ([0-9,]+)m로 너무 가까워\(기준 [0-9,]+m\) /);
    const why = budgetCard?.reason ?? '', m2 = hit(why), said = Number(m2?.[2]?.replace(/,/g, ''));
    add(`${P}.pin_within_200m_of_station_gets_budget_x`, rv[1]?.marks.budget === 'X' && rv[1]?.hard === 'duplicate' && /^X/.test(budgetCard?.badge ?? '')
      && Boolean(m2) && m2[1] === String(dup.station.name).trim() && said > 0 && Math.abs(said - spot.toStationM) <= 2 && (budgetCard?.warns ?? []).length === 0 && rv[1]?.warns.includes('중복 투자')
      && st.toast === `${rv[1]?.label} 심사가 완료되었습니다`,
      { marks: rv[1]?.marks, review_pin: pf.review?.pin ?? null, badge: budgetCard?.badge, why, said, station: dup.station.name, to_station_m: spot?.toStationM, chips: budgetCard?.warns, toast: st.toast });
    await snapshot(s, `${id}-dup`);
    // 대안 거점 상자(「지도에서 보기」 · 「핀을 이 자리로 옮기기」)는 두지 않는다. 대안이 계산된 핀의 심사에서도 없다
    const withAlt = rv.find(r => r.alt) ?? null;
    if (withAlt && (await state(page)).selectedPin !== withAlt.id) { await page.locator(`#pin-list .pin-main[data-pin-open="${attr(withAlt.id)}"]`).click(); await mapIdle(page); }
    pf = await placeFacts(page);
    const altLeft = await page.evaluate(() => document.querySelectorAll('.rv-alt, [data-alt-view], [data-alt-move]').length);
    // 대안이 계산된 핀이라도 정책조정 문장은 집계 한 문장과 이유 한 문장뿐(대안 추천 문장을 붙이지 않는다)
    const medText = pf.review?.cards.find(x => x.agent === 'mediator')?.reason ?? '';
    add(`${P}.pin_review_has_no_alternative_box`, Boolean(pf.review) && pf.review.pin === (withAlt?.id ?? rv[1]?.id) && pf.review.alt === 0 && altLeft === 0 && TALLY_LINE.test(medText) && !/더 낫습니다|떨어진 /.test(medText),
      { pin_with_alternative: withAlt?.id ?? null, review_pin: pf.review?.pin ?? null, alt_elements: altLeft, mediator: medText });
    await snapshot(s, `${id}-alt`);
    if (await page.evaluate(() => Boolean(window.__store.get().selectedPin))) { await page.locator('#pin-list .pin-item.is-open .pin-main').click(); await mapIdle(page); }
  } else info(`${P}.no_free_spot_next_to_a_station`, true);
  // 세 번째 핀: 후보 거점의 점을 누르면 그 후보 거점 자리에 놓인다(그 자리는 추천에서 빠진다)
  await goHome(page);
  await pinModeOn();
  const onCand = await candidatePoint(page);
  if (onCand) {
    const m0 = await page.evaluate(() => window.__app.scenario.pins.length);
    pinTimes.push(await dropPin(onCand));
    const snap = await page.evaluate(([cnd, i]) => { const app = window.__app, sc = app.scenario, pin = sc.pins[i]; return pin ? { m: Math.round(app.map.map.distance([pin.lat, pin.lon], [cnd.lat, cnd.lon]) * 100) / 100, inRecs: sc.recs.some(r => r.id === cnd.id), pins: sc.pins.length, label: pin.label } : null; }, [onCand, m0]);
    add(`${P}.pin_on_candidate_snaps_to_it`, Boolean(snap) && snap.m < 0.05 && !snap.inRecs && snap.pins === m0 + 1, { candidate: onCand.name, ...snap });
  } else info(`${P}.no_pressable_candidate_dot`, true);
  // 목표 수까지 핀으로 채운다
  let guard = 0;
  while ((await page.evaluate(() => window.__app.scenario.pins.length)) < K0 && guard++ < 12) {
    await goHome(page);
    await pinModeOn();
    const more = await pickPoints(page, { inside: true, n: 1 + (guard % 4), minPinM: 300 });
    if (!more.length) break;
    pinTimes.push(await dropPin(more[more.length - 1]));
  }
  st = await state(page);
  pf = await placeFacts(page);
  c = await carbonNow(page);
  rv = await reviews();
  // 마지막에 찍은 핀만 상세 심사가 펼쳐져 있다
  add(`${P}.pins_placed_by_click`, st.pins === K0 && st.pinMarks === K0 && pf.pinItems.length === K0 && pf.pinCount === `${K0}곳` && pf.pinItems.every((item, i) => Boolean(itemOk(item, rv[i]))) && pf.pinItems.every((item, i) => item.no === String(i + 1))
    && pf.pinItems.filter(x => x.open).length === 1 && Boolean(pf.pinItems[K0 - 1]?.open) && st.selectedPin === pf.pinItems[K0 - 1]?.id, { pins: st.pins, marks: st.pinMarks, count: pf.pinCount, items: pf.pinItems.map(x => [x.no, x.name, x.open]), selected: st.selectedPin });
  add(`${P}.my_pins_fill_target_shows_done_line`, st.k === K0 && st.remaining === 0 && st.recCount === 0 && st.nego === null && pf.recTitle === recTitle(0, st.pins) && pf.recDone === `목표 ${K0}곳을 직접 설치한 대여소로 모두 채웠습니다.` && pf.recCards.length === 0 && pf.recAllHidden === true
    && st.note === bannerAfter(N, K0, 0) && pf.effectTitle === EFFECT_TITLE && carbonOk(c), { k: st.k, remaining: st.remaining, title: pf.recTitle, done: pf.recDone, all_hidden: pf.recAllHidden, note: st.note });
  // 찍은 핀 모두의 심사 문장(화면의 카드와 같은 엔진 결과): 어려운 계산 용어 없이, 정책조정은 집계 한 문장 + 이유 한 문장, 경고 꼬리표는 세 가지 이름 가운데
  add(`${P}.all_pin_reviews_plain_words`, rv.length === K0 && rv.every(r => reviewWordsOk(r.reasons, r.reason) && r.warns.every(w => [...WARN_CHIPS, '중복 투자'].includes(w)) && finals.includes(r.decision)),
    rv.filter(r => !(reviewWordsOk(r.reasons, r.reason) && r.warns.every(w => [...WARN_CHIPS, '중복 투자'].includes(w)))).slice(0, 2).map(r => ({ label: r.label, reasons: r.reasons, mediator: r.reason, warns: r.warns })));
  numbers = await mapNumbers(page);
  add(`${P}.map_numbers_match_pin_order_at_target`, numbers.length === K0 && numbers.every((m, i) => m.pin && m.order === i + 1 && m.drawn === m.order), numbers);
  inner = await innerLayout(page);
  add(`${P}.pins_list_fits_without_overlap`, innerOk(inner), inner);
  info(`${P}.pin_click_to_review_ms`, pinTimes);
  add(`${P}.pin_review_is_immediate`, pinTimes.length >= 3 && pinTimes.every(t => t !== null) && Math.max(...pinTimes) < 1500, pinTimes);
  await snapshot(s, `${id}-pins-full`);
  await shot(s, `${dev}_${id}_pins_full`);

  // 탭 2: 목표를 핀으로 다 채웠으면 그 조합 전체에 대한 합동 총평과 개선 권고
  await tapOn(s, '#tab-agents');
  await settle(page, 200);
  ag = await agentsFacts(page);
  const jointIds = ag.bubbles.map(x => x.id);
  add(`${P}.agents_tab_joint_review_when_pins_fill_target`, ag.mode === 'joint' && ag.hasJoint && ag.context === `직접 설치한 ${K0}곳 기준` && ag.satLabel === '에이전트 판정' && same(ag.badges.map(x => x.value), ag.wantTally)
    && same(jointIds, ['joint-carbon', 'joint-welfare', 'joint-budget', 'joint-mediator']) && same(ag.bubbles.map(x => x.tag), ['총평', '총평', '총평', '종합 · 개선 권고']) && same(ag.bubbles.map(x => x.agent), ['carbon', 'welfare', 'budget', 'mediator'])
    && ag.bubbles.every(x => x.text.length >= 30 && /[0-9]/.test(x.text) && x.namesOk) && /핀별 판정은/.test(ag.bubbles[0].text) && new RegExp(`${K0}곳에 연 .+이 듭니다`).test(ag.bubbles[2].text) && new RegExp(`^직접 고른 ${K0}곳의 종합 판정은 `).test(ag.bubbles[3].text) && /추천 입지|위치 조정 필요|재검토 필요/.test(ag.bubbles[3].text) && ag.bubbles.every(x => !HARD_WORDS.test(x.text))
    && ag.foldHidden && bare(ag), { context: ag.context, label: ag.satLabel, badges: ag.badges.map(x => x.text), want: ag.wantTally, bubbles: ag.bubbles.map(x => [x.id, x.tag, x.text.slice(0, 70)]), fold_hidden: ag.foldHidden });
  inner = await innerLayout(page);
  add(`${P}.joint_review_fits_without_overlap`, innerOk(inner), inner);
  await snapshot(s, `${id}-agents-joint`);
  await shot(s, `${dev}_${id}_agents_joint`);
  await tapOn(s, '#tab-place');
  await settle(page, 150);

  // 같은 자리에 또 찍으면 받지 않는다
  const again = await page.evaluate(() => { const app = window.__app, p = app.scenario.pins[0]; const out = app.features.actions.addPin(p.lon, p.lat); const toast = document.getElementById('toast'); return { ok: out.ok, reason: out.reason ?? null, pins: app.scenario.pins.length, k: app.scenario.k, toast: toast.hidden ? '' : toast.innerText.trim() }; });
  add(`${P}.same_spot_pin_is_refused`, !again.ok && again.reason === 'same' && again.pins === K0 && again.k === K0 && again.toast === '이미 핀이 있는 자리입니다.', again);
  // 목표를 다 채운 뒤 하나 더 찍으면 목표가 1 늘어난다
  await goHome(page);
  await pinModeOn();
  const extra = await pickPoints(page, { inside: true, n: 2, minPinM: 300 });
  if (extra.length) {
    pinTimes.push(await dropPin(extra[0]));
    st = await state(page);
    pf = await placeFacts(page);
    add(`${P}.k_grows_when_pin_added_at_target`, st.pins === K0 + 1 && st.k === K0 + 1 && st.remaining === 0 && pf.recDone === `목표 ${K0 + 1}곳을 직접 설치한 대여소로 모두 채웠습니다.` && st.note === bannerAfter(N, K0 + 1, 0),
      { pins: st.pins, k: st.k, note: st.note });
  } else add(`${P}.k_grows_when_pin_added_at_target`, false, 'no free spot');
  // 목표 수는 직접 설치한 수보다 작아지지 않는다
  const M1 = st.pins;
  const lows = [];
  for (const typed of [1, M1 - 1]) {
    await setK(page, typed);
    await settle(page, 150);
    const now = await page.evaluate(() => ({ k: window.__app.scenario.k, pins: window.__app.scenario.pins.length }));
    lows.push({ typed, ...now });
  }
  add(`${P}.k_lower_bound_is_my_pin_count`, lows.every(x => x.k === M1 && x.pins === M1), lows);
  // 목표를 핀 수보다 크게 잡으면 나머지 자리의 추천이 다시 제시된다. 켜짐 · 꺼짐은 「전체 켜기」 스위치를 따른다(앞에서 켜 두었으므로 켜진 채로 나온다).
  if (M1 + 2 <= 10) {
    await setK(page, M1 + 2);
    await waitK(page, M1 + 2);
    await mapIdle(page);
    st = await state(page);
    pf = await placeFacts(page);
    c = await carbonNow(page);
    const context = await page.evaluate(() => document.getElementById('nego-context')?.innerText.replace(/\s+/g, ' ').trim() ?? '');
    const backOn = { k: st.k, recs: st.recs, title: pf.recTitle, note: st.note, context, all: pf.recAllChecked };
    const okOn = st.k === M1 + 2 && st.pins === M1 && st.remaining === 2 && st.recCount === 2 && st.on === 2 && st.siteDots === 2 && pf.recTitle === recTitle(2, M1) && pf.recCards.length === 2 && cardsOk(pf.recCards) && pf.recAllHidden === false && pf.recAllChecked === 'true'
      && st.note === bannerAfter(N, M1, 2) && pf.effectTitle === EFFECT_TITLE && carbonOk(c) && context === `직접 설치 ${M1}곳 + 추천 2곳 기준`;
    // 스위치를 끄면 추천만 꺼지고 내 핀은 남는다
    await tapOn(s, '#rec-all');
    await mapIdle(page);
    st = await state(page);
    pf = await placeFacts(page);
    c = await carbonNow(page);
    cam = await camera(page);
    add(`${P}.k_above_pins_brings_recs_back_following_the_switch`, okOn && st.on === 0 && st.siteDots === 0 && st.pinMarks === M1 && pf.recAllChecked === 'false' && st.note === bannerAfter(N, M1, 0) && pf.effectTitle === EFFECT_TITLE && carbonOk(c) && cam.atHome,
      { came_back: backOn, after_switch_off: { recs: st.recs, note: st.note, at_home: cam.atHome } });
  }
  // 최대 10곳
  guard = 0;
  while ((await page.evaluate(() => window.__app.scenario.pins.length)) < 10 && guard++ < 16) {
    await goHome(page);
    await pinModeOn();
    const more = await pickPoints(page, { inside: true, n: 1 + (guard % 5), minPinM: 220 });
    if (!more.length) break;
    await dropPin(more[more.length - 1]);
  }
  st = await state(page);
  pf = await placeFacts(page);
  if (st.pins === 10) {
    const full = await page.evaluate(() => { const app = window.__app; app.features.actions.setPinMode(true); const toast = document.getElementById('toast'); return { pinMode: window.__store.get().pinMode, toast: toast.hidden ? '' : toast.innerText.trim(), pins: app.scenario.pins.length }; });
    c = await carbonNow(page);
    add(`${P}.pin_limit_is_10`, st.k === 10 && st.pinMarks === 10 && pf.pinAddDisabled === true && pf.pinCount === '10곳' && pf.recDone === '목표 10곳을 직접 설치한 대여소로 모두 채웠습니다.' && st.note === bannerAfter(N, 10, 0)
      && !full.pinMode && full.toast === '핀은 최대 10곳까지 놓을 수 있습니다.' && full.pins === 10 && carbonOk(c), { k: st.k, marks: st.pinMarks, disabled: pf.pinAddDisabled, note: st.note, try_more: full });
    inner = await innerLayout(page);
    add(`${P}.ten_pins_fit_without_overlap`, innerOk(inner), inner);
    await snapshot(s, `${id}-pins10`);
    await shot(s, `${dev}_${id}_pins10`);
    await tapOn(s, '#tab-agents');
    await settle(page, 150);
    await snapshot(s, `${id}-agents-joint10`);
    await tapOn(s, '#tab-place');
    await settle(page, 120);
  } else add(`${P}.pin_limit_is_10`, false, { reached: st.pins, guard });
  // 핀 지우기(✕): 번호가 다시 매겨지고, 목표 수는 그대로라 빈 자리에 추천이 다시 제시된다
  const beforeDel = await page.evaluate(() => window.__app.scenario.pins.map(p => p.id));
  await page.locator('#pin-list .pin-del').first().click();
  await settle(page, 200);
  st = await state(page);
  pf = await placeFacts(page);
  numbers = await mapNumbers(page);
  const leftIds = await page.evaluate(() => window.__app.scenario.pins.map(p => p.id));
  add(`${P}.pin_delete_renumbers_and_reopens_a_slot`, st.pins === beforeDel.length - 1 && same(leftIds, beforeDel.slice(1)) && pf.pinItems.every((x, i) => x.no === String(i + 1)) && pf.pinCount === `${st.pins}곳` && st.k === beforeDel.length && st.remaining === 1 && st.recCount === 1 && st.on === 0
    && pf.recTitle === recTitle(1, st.pins) && numbers.every((m, i) => m.pin && m.drawn === i + 1) && pf.pinAddDisabled === false && st.note === bannerAfter(N, st.pins, 0), { pins: st.pins, k: st.k, title: pf.recTitle, numbers: pf.pinItems.map(x => x.no), note: st.note });
  // 지도 말풍선의 「삭제」
  await goHome(page);
  if (await pressVisible(s, '#map2d .pin')) {
    await settle(page, 350);
    const n0 = st.pins;
    await page.locator('.leaflet-popup [data-pop="pin-remove"]').click().catch(() => {});
    await settle(page, 250);
    const now = await state(page);
    add(`${P}.pin_popover_delete`, now.pins === n0 - 1 && now.pinMarks === n0 - 1 && !(await page.evaluate(() => Boolean(document.querySelector('.leaflet-popup')))), { before: n0, after: now.pins });
  } else add(`${P}.pin_popover_delete`, false, 'pin marker not pressable');

  // --- 초기화: 처음 상태로, 구 전체 보기 --------------------------------------------------------------
  await resetAll(page);
  await mapIdle(page);
  st = await state(page);
  pf = await placeFacts(page);
  cam = await camera(page);
  c = await carbonNow(page);
  add(`${P}.reset_returns_to_first_state`, st.k === K0 && st.pins === 0 && st.pinMarks === 0 && st.recCount === K0 && st.on === K0 && st.siteDots === K0 && !st.pinMode && st.selectedPin === null && st.policy === 'tobe' && st.note === bannerAfter(N, 0, K0)
    && pf.pinCount === '0곳' && pf.pinItems.length === 0 && pf.recAllChecked === 'true' && cam.atHome && carbonOk(c), { k: st.k, pins: st.pins, recs: st.recs, note: st.note, at_home: cam.atHome });

  // --- 구 현황 탭 -------------------------------------------------------------------------------
  await tapOn(s, '#tab-overview');
  await settle(page, 200);
  const ov = await page.evaluate(() => {
    const t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '', sec = document.getElementById('panel-overview');
    return { text: sec.innerText, cards: sec.querySelectorAll('.stat').length,
      stats: [...sec.querySelectorAll('.stat > span')].map(t), heads: [...sec.querySelectorAll('.band h3')].map(t), modes: [...sec.querySelectorAll('.mode-btns button')].map(t), list: Boolean(sec.querySelector('.people')) };
  });
  add(`${P}.overview_uses_this_district_numbers`, ov.text.includes(`${fmtInt(st.stations)}곳`) && ov.text.includes(`${st.residents}명`) && ov.cards >= 3 && !/NaN|undefined/.test(ov.text), { stations: st.stations, residents: st.residents, cards: ov.cards });
  // 구 현황의 이름: 자치구 이름 · 평소 이동수단 · 대여소 접근성 · 설치 후보지 유형. 표본 · 설치 전 꼬리 · 기술 설명 줄이 없고 '도보' · '화물차 등'으로 적는다
  const ovGone = /주민 표본|후보 거점|· 설치 전|기존 대여소와 [0-9,]+m 이상|표본 [0-9,]+명|주민은 통계에 맞춰|걷기|수단 고정/;
  add(`${P}.overview_plain_labels`, same(ov.stats, ['가상 주민', '기존 대여소', '설치 후보지', '300m 넘게 걷는 주민', '대여소까지 평균']) && same(ov.heads, [st.name, '평소 이동수단', '대여소 접근성', '설치 후보지 유형']) && !ovGone.test(ov.text) && !RAW_CATEGORY.test(ov.text) && !ov.list,
    { stats: ov.stats, heads: ov.heads, gone: (ov.text.match(new RegExp(`.{0,16}(?:${ovGone.source}).{0,16}`, 'g')) ?? []).slice(0, 3) });
  // 이동수단 단추: 인원이 많은 순서이고, 합이 주민 수와 같다. 누르면 그 인원만큼의 목록이 열리고 다시 누르면 닫힌다
  const modeCounts = ov.modes.map(x => Number(x.match(/ ([0-9]+)명$/)?.[1]));
  const lists = [];
  for (let i = 0; i < ov.modes.length; i++) {
    const btn = page.locator('.mode-btns button').nth(i);
    await btn.click(); await settle(page, 60);
    const l = await page.evaluate(n => { const b = document.querySelectorAll('.mode-btns button')[n], t = el => el.innerText.replace(/\s+/g, ' ').trim(); return { open: b.getAttribute('aria-expanded'), others: document.querySelectorAll('.mode-btns [aria-expanded="true"]').length, heads: [...document.querySelectorAll('.people th')].slice(0, 3).map(t), rows: document.querySelectorAll('.people tbody tr').length, first: [...document.querySelectorAll('.people tbody tr:first-child td')].map(t) }; }, i);
    lists.push(l);
    if (i === 0) { await snapshot(s, `${id}-people`); inner = await innerLayout(page); add(`${P}.resident_list_fits_without_overlap`, innerOk(inner), inner); await shot(s, `${dev}_${id}_people`); }
  }
  await page.locator('.mode-btns button').last().click(); await settle(page, 60);
  add(`${P}.mode_buttons_largest_first_open_resident_lists`, modeCounts.every((v, i) => v > 0 && (i === 0 || v <= modeCounts[i - 1])) && modeCounts.reduce((x, y) => x + y, 0) === st.residents
    && lists.every((l, i) => l.open === 'true' && l.others === 1 && l.rows === modeCounts[i] && same(l.heads, ['주민', '나이', '성별']) && l.first[0] === '주민 01' && /^([0-9]+세( 이상)?|[0-9]+대.*)$/.test(l.first[1]) && /^(남|여)/.test(l.first[2]) && l.first[3] === '따라가기')
    && (await page.locator('.people').count()) === 0, { modes: ov.modes, lists: lists.slice(0, 2) });
  // 따라가기: 그 주민에게 다가가 가운데에 두고, 시간이 흐르면 따라 움직인다. 다시 누르면 구 전체 보기로 돌아온다
  await page.locator('.mode-btns button').first().click(); await settle(page, 60);
  const goal = await page.evaluate(() => { const ids = [...document.querySelectorAll('.people [data-follow]')].map(b => b.dataset.follow), r = window.__app.district.residentById.get(ids[0]), [h, m] = r.depart.split(':').map(Number); window.__app.playback.setTime(h * 60 + m); return r.id; });
  const followLook = () => page.evaluate(v => { const m = window.__app.map.map, box = m.getContainer().getBoundingClientRect(), r = document.querySelector(`#map2d [data-resident="${CSS.escape(v)}"]`).getBoundingClientRect(), b = document.querySelector(`.people [data-follow="${CSS.escape(v)}"]`), cc = m.getCenter(); return { off: Math.round(Math.hypot(r.left - box.left - box.width / 2, r.top - box.top - box.height / 2)), zoom: m.getZoom(), text: b.innerText.trim(), pressed: b.getAttribute('aria-pressed'), following: window.__store.get().following === v, at: [cc.lat, cc.lng] }; }, goal);
  await page.locator(`.people [data-follow="${attr(goal)}"]`).click();
  await mapIdle(page); await page.waitForTimeout(1100);
  await page.evaluate(() => window.__app.playback.setTime(window.__app.playback.time + 2)); await settle(page, 150);
  const f1 = await followLook();
  await page.evaluate(() => window.__app.playback.setTime(window.__app.playback.time + 4)); await settle(page, 150);
  const f2 = await followLook();
  await snapshot(s, `${id}-follow`); await shot(s, `${dev}_${id}_follow`);
  await page.locator(`.people [data-follow="${attr(goal)}"]`).click(); await mapIdle(page);
  const f3 = await followLook();
  add(`${P}.follow_keeps_the_resident_in_the_middle`, [f1, f2].every(f => f.following && f.off <= 3 && f.zoom >= 14.9 && f.text === '따라가는 중' && f.pressed === 'true') && !same(f1.at, f2.at) && !f3.following && f3.text === '따라가기' && (await camera(page)).atHome, { f1, f2, f3 });
  await page.evaluate(() => window.__app.playback.setTime(480));
  await page.locator('.mode-btns button').first().click(); await settle(page, 60);
  inner = await innerLayout(page);
  add(`${P}.overview_fits_without_overlap`, innerOk(inner), inner);
  await tapOn(s, '#tab-carbon'); await settle(page, 120);
  inner = await innerLayout(page);
  add(`${P}.carbon_tab_fits_without_overlap`, innerOk(inner), inner);
  await snapshot(s, `${id}-carbon`); await shot(s, `${dev}_${id}_carbon`);
  await tapOn(s, '#tab-overview'); await settle(page, 120);
  await snapshot(s, `${id}-overview`);
  await shot(s, `${dev}_${id}_overview`);

  // --- 재생과 말풍선 -----------------------------------------------------------------------------
  await tapOn(s, '#tab-place');
  await settle(page, 150);
  await goHome(page);
  // 따릉이에 올라타는 때는 대여소까지 걷는 시간(경로 자료 유무)에 따라 달라서, 고정된 '출발 + 4분'은 배속에 기대게 된다.
  // 그래서 멈춘 채 30초씩 옮겨 가며 그 주민이 처음 자전거 그림(is-rider)으로 보이는 때를 화면에서 찾고, 그 30초 뒤를 잰다. 30분 안에 없으면 +4분으로 두어 아래 단언이 실패한다
  const rider = await page.evaluate(async () => {
    const app = window.__app, r = app.scenario.days.riders[0]; if (!r) return null;
    const [h, m] = r.depart.split(':').map(Number), dep = h * 60 + m;
    const frame = () => new Promise(res => requestAnimationFrame(() => requestAnimationFrame(res)));
    let found = null;
    for (let k = 0; k <= 60 && found === null; k++) {
      app.playback.setTime(dep + k * 0.5);
      await frame();
      const el = document.querySelector(`#map2d [data-resident="${r.id}"] .res`);
      if (el && el.classList.contains('is-rider')) found = k * 0.5;
    }
    return { id: r.id, depart: r.depart, on_bike_after_min: found, t: found === null ? dep + 4 : dep + found + 0.5 };
  });
  const sizes = async () => page.evaluate(() => {
    const w = sel => { const el = document.querySelector(sel); return el ? Math.round(el.getBoundingClientRect().width * 10) / 10 : null; };
    return { moving: w('#map2d .res.is-moving:not(.is-rider)'), rider: w('#map2d .res.is-rider'), staying: w('#map2d .res.is-staying'), riders: document.querySelectorAll('#map2d .res.is-rider').length, movingCount: document.querySelectorAll('#map2d .res.is-moving').length, playing: document.getElementById('map2d').dataset.playing };
  });
  await page.evaluate(t => window.__app.playback.setTime(t), rider ? rider.t : 8 * 60 + 20);
  await settle(page, 150);
  const paused = await sizes();
  const clock0 = await page.evaluate(() => window.__app.playback.time);
  await tapOn(s, '#play');
  await page.waitForTimeout(700);
  const playing = await sizes();
  await snapshot(s, `${id}-playing`);
  await shot(s, `${dev}_${id}_playing`);
  await tapOn(s, '#play');
  const clock1 = await page.evaluate(() => window.__app.playback.time);
  add(`${P}.playback_advances`, clock1 > clock0 && playing.playing === 'true', { from: clock0, to: clock1 });
  if (playing.moving && paused.moving) add(`${P}.moving_icons_bigger_while_playing`, playing.moving > paused.moving && playing.moving > (playing.staying ?? 0), { paused, playing });
  if (rider) add(`${P}.bike_rider_stands_out`, playing.riders >= 1 && playing.rider > (playing.moving ?? 0), { rider: playing.rider, moving: playing.moving, riders: playing.riders, who: rider, on_bike_after_min: rider.on_bike_after_min, look: await page.evaluate(id => { const el = document.querySelector(`#map2d [data-resident="${id}"]`); return el ? { cls: el.querySelector('.res')?.className ?? '', mode: el.dataset.mode, phase: el.dataset.phase } : null; }, rider.id) });
  // 주민 아이콘을 누르면 작은 말풍선만 뜬다
  const rid = await page.evaluate(() => { const el = document.querySelector('#map2d .res.is-moving') ?? document.querySelector('#map2d .res'); return el ? el.closest('[data-resident]')?.dataset.resident ?? null : null; });
  if (rid) {
    // 이 주민을 배포된 residents.json에서 따로 읽는다(profile이 있으면 나이 · 동이 거기서 온다)
    const file = await page.evaluate(async ([district, v]) => {
      try {
        const r = (await (await fetch(`data/districts/${district}/residents.json`)).json()).residents.find(x => x.id === v);
        return r ? { id: r.id, sex: r.sex ?? '', age: r.profile?.age ?? null, band: r.age_band ?? '', dong: r.profile?.dong ?? '', mode: r.baseline_mode ?? '' } : null;
      } catch { return null; }
    }, [id, rid]);
    const profiled = Boolean(file) && file.age !== null;
    // 주민을 가리키는 말: 프로필이 있으면 '35세 남성', 없으면 '30대 남성'(주민 번호는 적지 않는다)
    const who = file ? (profiled ? `${file.age}세 ${file.sex}` : `${file.band} ${file.sex}`).trim() : '';
    // 마우스를 올렸을 때의 한 줄: '35세 남성 · 공항동'(넓은 화면)
    if (!s.mobile && file) {
      await page.locator(`#map2d [data-resident="${rid}"] .res`).hover({ force: true });
      await settle(page, 250);
      const tip = await page.evaluate(() => [...document.querySelectorAll('.leaflet-tooltip')].map(el => el.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean));
      add(`${P}.resident_hover_tooltip_age_sex_dong_without_number`, tip.length === 1 && tip[0] === [who, file.dong].filter(Boolean).join(' · ') && !tip[0].includes(rid), { tip, want: [who, file.dong].filter(Boolean).join(' · '), id: rid });
      await snapshot(s, `${id}-resident-tip`);
    }
    await page.locator(`#map2d [data-resident="${rid}"] .res`).click({ force: true });
    await settle(page, 350);
    const pop = await page.evaluate(() => {
      const p = document.querySelector('.leaflet-popup'); if (!p) return null;
      const r = p.getBoundingClientRect(), host = document.getElementById('map2d').getBoundingClientRect();
      const noteEl = document.getElementById('stage-note'), note = noteEl.getBoundingClientRect();
      const noteShown = note.width > 0 && getComputedStyle(noteEl).visibility !== 'hidden';
      const overlap = r.left < note.right && r.right > note.left && r.top < note.bottom && r.bottom > note.top;
      const t = el => el?.innerText.replace(/\s+/g, ' ').trim() ?? '', head = p.querySelector('.pop-title');
      return { text: p.innerText.replace(/\s+/g, ' ').slice(0, 220), w: Math.round(r.width), h: Math.round(r.height), inside: r.left >= host.left - 1 && r.right <= host.right + 1 && r.top >= host.top - 1 && r.bottom <= host.bottom + 1, hiddenByBanner: overlap && noteShown, cls: p.querySelector('.pop')?.className,
        // 머리 줄(나이 · 성별 | 동). 주민 번호 칸은 없다
        head: head ? { who: t(head.querySelector('b')), dong: t(head.querySelector('.pf-dong')), idSlots: p.querySelectorAll('.pf-id').length } : null,
        sub: t(p.querySelector('.pop-sub')), labels: [...p.querySelectorAll('.pop-kv dt')].map(t), likes: [...p.querySelectorAll('.pf-likes span')].map(el => getComputedStyle(el).display) };
    });
    // 「출발지」 점: 고른 주민의 경로에 그리는 집 쪽 점의 이름(옛 이름 '집(가상 배정 지점)')
    const routeTips = await page.evaluate(() => { const out = []; window.__app.map.map.eachLayer(l => { const c = l.getTooltip?.()?.getContent?.(); if (typeof c === 'string') out.push(c); }); return out; });
    // 말풍선은 작게, 지도 안에. 넓은 화면에서 프로필 말풍선은 예전(꼬리표 · 목적 · 관심사를 한 줄씩)보다 낮다
    add(`${P}.resident_popover_small_and_in_view`, Boolean(pop) && Boolean(pop.head) && pop.w <= 300 && pop.h <= (profiled ? POPUP_MAX_H.profiled : POPUP_MAX_H.plain) && pop.inside && !pop.hiddenByBanner, { ...pop, profiled });
    add(`${P}.resident_popover_shows_age_sex_and_dong_without_number`, Boolean(pop?.head) && Boolean(file) && pop.head.who === who && who.length > 0 && pop.head.dong === (profiled ? file.dong : '') && pop.head.idSlots === 0 && !pop.text.includes(rid)
      && !/주민 [A-Z]*[0-9]{2,}/.test(pop.text), { shown: pop?.head, want: who, file, id: rid });
    // 평소 수단은 짧은 이름(승용차 · 도보 · 지하철 · 버스 · 대중교통 · 통근차량), 확률 · 거리 이름은 쉬운 말
    add(`${P}.resident_popover_plain_mode_and_labels`, Boolean(pop) && /^평소 \S+ · /.test(pop.sub) && !LONG_MODE.test(pop.text) && (pop.labels.length === 0 || same(pop.labels, ['따릉이 이용 확률', '집 앞 대여소', '목적지 대여소']))
      && !/선택 확률|대여소까지\(/.test(pop.text) && routeTips.includes('출발지') && !routeTips.some(x => /가상 배정/.test(x)),
      { sub: pop?.sub, labels: pop?.labels, file_mode: file?.mode, route_tips: routeTips.slice(0, 6) });
    await snapshot(s, `${id}-resident-pop`);
    await shot(s, `${dev}_${id}_resident_popover`);
    await page.evaluate(() => window.__app.map.closePopup());
    await page.evaluate(() => window.__store.set({ selectedResident: null }));
  }
  // 만 13세 미만 주민(변환 도구가 계산에서 뺀 주민)이 있으면: 지도에는 보이고, 말풍선이 그 이유를 말해 준다
  const child = await page.evaluate(() => window.__app.district.residents.find(r => r.under_min_age)?.id ?? null);
  if (child) {
    // 구 전체 보기에서는 아이콘끼리 겹칠 수 있어, 사용자처럼 그 주민 쪽으로 확대한 뒤 누른다.
    // 확대해도 다른 주민 아이콘 밑에 깔려 있으면(같은 건물에 사는 경우) 그 아이콘에 직접 누름 사건을 보낸다.
    await page.evaluate(v => { window.__app.map.closePopup(); window.__app.map.focusResident(v); }, child);
    await settle(page, 700);
    const childIcon = `#map2d [data-resident="${child}"] .res`;
    const tapped = await pressVisible(s, childIcon);
    if (!tapped) await page.locator(childIcon).dispatchEvent('click');
    await settle(page, 350);
    const text = await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.innerText.replace(/\s+/g, ' ') ?? '');
    add(`${P}.under13_resident_on_map_with_plain_explanation`, text.includes('만 13세 미만') && !/NaN|undefined/.test(text), { pressed: tapped ? 'tap' : 'event', text: text.slice(0, 160) });
    await snapshot(s, `${id}-under13-pop`);
    await page.evaluate(() => { window.__app.map.closePopup(); window.__store.set({ selectedResident: null }); });
  }
  // AI 추천으로 놓인 신규 대여소의 말풍선
  await goHome(page);
  if (await pressVisible(s, '#map2d .site-dot')) {
    await settle(page, 350);
    const text = await page.evaluate(() => document.querySelector('.leaflet-popup-content')?.innerText.replace(/\s+/g, ' ') ?? '');
    // 이름 · 분류(쉬운 이름) · '이용 예상 주민 n명'. 기존 대여소와의 거리와 '표본 주민'은 적지 않는다
    add(`${P}.new_station_popover`, /^AI 추천 [0-9]+ /.test(text) && /이용 예상 주민 [0-9]+명/.test(text) && !/표본 주민|기존 대여소와 [0-9,]+m/.test(text) && !RAW_CATEGORY.test(text), text.slice(0, 120));
    await snapshot(s, `${id}-site-pop`);
    await page.evaluate(() => window.__app.map.closePopup());
  } else add(`${P}.new_station_popover`, false, 'site marker not pressable');
  await page.evaluate(() => { window.__app.playback.setTime(8 * 60); window.__app.features.actions.reset(); });
  await mapIdle(page);

  // 주민 번호(GS039 · S001 등)는 이 자치구를 돌며 화면에 그려진 어느 글자(말풍선 · 꼬리 말풍선 · 카드 · title · aria-label)에도 없다
  await snapshot(s, `${id}-end`);
  const ids = await residentIdsOnScreen(page);
  add(`${P}.resident_numbers_not_on_screen`, ids.residents > 0 && ids.hits.length === 0, ids.hits.length ? ids.hits.slice(0, 4) : { residents: ids.residents, strings: ids.strings });
  const fresh = problems.slice(errorsBefore).filter(p => p.tag === s.tag);
  add(`${P}.no_errors_during_flow`, fresh.length === 0, fresh.slice(0, 4));
  timings[P] = Date.now() - t0;
}

// 4. 브라우저 안에서의 수식 대조(자료에 든 기준값과)
async function parity(browser, districts) {
  console.log('브라우저 안 수식 대조');
  const s = await open(browser, { tag: 'parity' });
  for (const id of districts) {
    await switchDistrict(s, id);
    const r = await s.page.evaluate(() => { const sc = window.__app.scenario; return sc ? sc.selfTest() : null; });
    if (!r) continue;
    const hasReference = r.probabilities.compared > 0 || r.strategy_metrics.compared > 0;
    if (hasReference) add(`parity.${id}.browser_matches_reference_values`, r.passed, { probabilities: r.probabilities, strategy_metrics: r.strategy_metrics, nearest_distance: r.nearest_distance, tolerance: r.tolerance });
    else { add(`parity.${id}.nearest_distance_recomputed`, r.nearest_distance.max_abs_diff_m <= r.tolerance, r.nearest_distance); info(`parity.${id}.no_reference_values_in_sample_data`, true); }
  }
  await close(s);
}

// 4-2. 다른 사이트(--same-as 주소)의 기본 자치구와 같은 값을 내는가.
//      표준 자료 네 파일만 든 사본(미리 계산한 요약 · 경로 · 행정동 경계가 없다)이 원본과 같은 입지 · 같은 숫자를 내는지 볼 때 쓴다.
async function sameAs(browser) {
  console.log('원본 사이트와 같은 값');
  const read = async (base, tag) => {
    const s = await open(browser, { tag, base });
    const out = await s.page.evaluate(() => {
      const app = window.__app, sc = app.scenario, d = app.district;
      const numbers = o => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === 'number'));
      const out = { id: d.id, sizes: { residents: d.residents.length, stations: d.stations.length, candidates: d.candidates.length },
        optional: { summary: Boolean(d.summary), routes: Object.keys(d.routes ?? {}).length, dongs: Boolean(d.dongs), zones: Boolean(d.zones) }, plans: {} };
      // 추천(설치 권고 순서)과 세 에이전트의 단독안
      for (const k of [3, 5, 10]) {
        const n = sc.negotiator.negotiate(k, { fixed: [] });
        for (const key of ['consensus', 'carbon', 'welfare', 'budget']) { const ids = key === 'consensus' ? n.consensus.order : n.plans[key].ids; out.plans[`${key}:${k}`] = { ids, annual: numbers(sc.engine.evaluate(ids).annual) }; }
      }
      sc.reset();
      out.interval = sc.result.interval;
      // 같은 자리에 핀 하나를 놓았을 때의 심사와, 그 핀을 전제로 한 나머지 추천(후보 거점 세 곳에서 조금 비켜난 자리)
      out.pins = [40, 120, 200].map(i => d.candidates[i % d.candidates.length]).map(c => {
        sc.setPins([{ lon: c.lon + 0.0007, lat: c.lat + 0.0004 }]);
        const r = sc.reviews[0];
        return r ? { marks: r.marks, mediator: r.mediator.key, zone: Boolean(r.place.zone), solo: numbers(r.solo), recs: sc.recs.map(x => x.id) } : null;
      });
      sc.reset();
      return out;
    });
    await close(s);
    return out;
  };
  const mine = await read(BASE, 'same'), ref = await read(SAME_AS, 'same-ref');
  const near = (a, b) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)));
  const sameNumbers = (a, b) => Object.keys(b).length > 0 && Object.keys(b).every(k => near(a?.[k], b[k]));
  const keys = Object.keys(ref.plans);
  info('same.districts_and_optional_files', { here: [mine.id, mine.optional], reference: [ref.id, ref.optional] });
  add('same.data_sizes', same(mine.sizes, ref.sizes), { here: mine.sizes, reference: ref.sizes });
  // 추천은 설치 권고 순서까지, 단독안은 탐색 결과라 고른 곳의 집합이 같으면 된다
  const ordered = k => /^consensus:/.test(k);
  const sorted = ids => [...ids].sort().join();
  const sites = keys.filter(k => (ordered(k) ? mine.plans[k].ids.join() !== ref.plans[k].ids.join() : sorted(mine.plans[k].ids) !== sorted(ref.plans[k].ids)));
  const reordered = keys.filter(k => !ordered(k) && mine.plans[k].ids.join() !== ref.plans[k].ids.join());
  add('same.sites_of_four_plans_at_k_3_5_10', sites.length === 0, sites.length ? sites.map(k => ({ plan: k, here: mine.plans[k].ids, reference: ref.plans[k].ids })).slice(0, 3)
    : { plans: keys.length, summary_file_here: mine.optional.summary, summary_file_in_reference: ref.optional.summary, same_sites_listed_in_another_order: reordered });
  const numbers = keys.filter(k => !sameNumbers(mine.plans[k].annual, ref.plans[k].annual));
  add('same.yearly_numbers_of_four_plans_at_k_3_5_10', numbers.length === 0, numbers.length ? numbers.slice(0, 4) : { plans: keys.length, values_each: Object.keys(ref.plans[keys[0]].annual).length });
  const spans = Object.keys(ref.interval).filter(k => !near(mine.interval?.[k]?.p2_5, ref.interval[k].p2_5) || !near(mine.interval?.[k]?.p97_5, ref.interval[k].p97_5));
  add('same.bootstrap_95_interval', Object.keys(ref.interval).length > 0 && spans.length === 0, spans.length ? spans : { measures: Object.keys(ref.interval).length });
  // 설치 제한 구역 자료는 선택 파일이라 한쪽에만 있을 수 있다. 그 구역 밖에 놓인 핀만 견준다.
  const pairs = ref.pins.map((r, i) => [mine.pins[i], r]).filter(([m, r]) => m && r && !r.zone && !m.zone);
  const pinDiff = pairs.filter(([m, r]) => !same(m.marks, r.marks) || m.mediator !== r.mediator || !sameNumbers(m.solo, r.solo));
  add('same.pin_review_verdicts_and_numbers', pairs.length >= 1 && pinDiff.length === 0, pinDiff.length ? pinDiff.slice(0, 2).map(([m, r]) => ({ here: [m.marks, m.mediator], reference: [r.marks, r.mediator] })) : { pins_compared: pairs.length, marks: pairs.map(([m]) => Object.values(m.marks).join('')) });
  const recDiff = pairs.filter(([m, r]) => m.recs.join() !== r.recs.join());
  add('same.recommendations_given_my_pin', pairs.length >= 1 && recDiff.length === 0, recDiff.length ? recDiff.slice(0, 2).map(([m, r]) => ({ here: m.recs, reference: r.recs })) : { pins_compared: pairs.length, recs_each: pairs.map(([m]) => m.recs.length) });
}

// 5. 3D 생활세계(자산이 있는 구, 넓은 화면)
async function threeD(browser) {
  console.log('3D 생활세계');
  // WebGL2가 안 되는 기기: 전환 단추를 감추고 2D 지도로만 동작한다(주소에 view=3d가 있어도). 3D 자료도 받지 않는다.
  const f = await open(browser, { tag: '3d-no-webgl', width: 1440, height: 900, query: 'view=3d', init: NO_WEBGL });
  const flat = await f.page.evaluate(() => ({ switchHidden: document.getElementById('view-switch').hidden, view: window.__store.get().view, can3d: window.__app.can3d, residentsOnMap: document.querySelectorAll('#map2d .res').length, fatal: !document.getElementById('fatal').hidden }));
  const heavy = f.requests.filter(u => HEAVY_3D.test(u));
  add('3d.without_webgl2_stays_on_2d_map', flat.switchHidden && flat.view === '2d' && !flat.can3d && flat.residentsOnMap > 0 && !flat.fatal && heavy.length === 0, { ...flat, requests_3d: heavy.length });
  await close(f);

  const s = await open(browser, { tag: '3d', width: 1440, height: 900 });
  const page = s.page;
  const can = await page.evaluate(() => !document.getElementById('view-switch').hidden);
  if (!can) { info('3d.skipped_no_webgl', true); await close(s); return; }
  await tapOn(s, '#view-3d');
  let opened = true;
  try { await page.waitForFunction(() => window.__store.get().view === '3d' && Boolean(window.__app.host) && document.getElementById('world-status').hidden, null, { timeout: 120000 }); } catch { opened = false; }
  await settle(page, 1200);
  const v = await page.evaluate(() => ({ view: window.__store.get().view, canvas: !document.getElementById('world-canvas').hidden, candBtn: document.querySelectorAll('#candidates-toggle').length, legend: (() => { const el = document.getElementById('map-legend'); return el && getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0; })(), pressed: document.getElementById('view-3d').getAttribute('aria-pressed'), note: document.getElementById('stage-note').innerText.replace(/\s+/g, ' ').trim(),
    tools: [...document.querySelectorAll('#world-tools button')].filter(b => b.getBoundingClientRect().width > 0).map(b => b.innerText.trim()), stations: window.__app.district.stations.length, k: window.__app.scenario.k }));
  add('3d.opens_from_switch', opened && v.view === '3d' && v.canvas && v.pressed === 'true', v);
  add('3d.no_candidate_toggle_and_banner_stays_one_line', v.candBtn === 0 && v.note === bannerAfter(v.stations, 0, v.k) && same(v.tools, ['전체', '동네']), { candidate_toggles: v.candBtn, note: v.note, tools: v.tools, legend_shown: v.legend });
  await snapshot(s, '3d');
  await shot(s, '3d');
  if (opened) await worldScenes(s);
  await tapOn(s, '#play'); await page.waitForTimeout(1500); await tapOn(s, '#play');
  await tapOn(s, '#policy-asis'); await settle(page, 400);
  const asis = await page.evaluate(() => document.getElementById('stage-note').innerText.replace(/\s+/g, ' ').trim());
  await tapOn(s, '#policy-tobe'); await settle(page, 400);
  add('3d.before_after_works_in_3d', asis === bannerBefore(v.stations), asis);
  if (opened) {
    // 3D에서도 추천 카드 스위치가 카메라와 이어진다: 끄면 구 전체, 켜면 그 대여소 앞
    const rec = await page.evaluate(() => window.__app.scenario.recs[0]?.id ?? null);
    const look = () => page.evaluate(id => { const a = window.__app, w = a.host.world; return { view: window.__store.get().view, camera: w.cameraMode, standing: w.stationMeshes.has(String(id)), on: a.scenario.recs.find(r => r.id === id)?.on ?? null, meshes: w.stationMeshes.size, count: a.scenario.count, note: document.getElementById('stage-note').innerText.trim() }; }, rec);
    const card = `#rec-body .rec-btn[data-rec="${attr(rec)}"]`;
    await tapOn(s, card); await settle(page, 900);
    const off = await look();
    await tapOn(s, card); await settle(page, 1200);
    const on = await look();
    await shot(s, '3d_station');
    add('3d.rec_switch_moves_3d_camera', off.view === '3d' && off.camera === 'overview' && off.on === false && !off.standing && off.note === bannerAfter(v.stations, 0, v.k - 1)
      && on.view === '3d' && on.camera === 'station' && on.on === true && on.standing && on.meshes === v.stations + v.k && on.note === bannerAfter(v.stations, 0, v.k), { off, on });
    const cOn = await carbonNow(page);
    add('3d.numbers_follow_switch_in_3d', carbonOk(cOn), carbonBrief(cOn));
    await tapOn(s, '[data-world-view="overview"]'); await settle(page, 500);
  }
  // 3D에서 따라가기는 구 현황의 주민 목록에서만 켜고 끈다. 다시 누르거나 「전체」·「동네」를 누르면 끝난다
  const followNow = () => page.evaluate(() => ({ camera: window.__app.host.world.cameraMode, following: window.__store.get().following ?? null, pressed: document.querySelectorAll('.people [data-follow][aria-pressed="true"]').length }));
  const tabBefore = await page.evaluate(() => document.querySelector('.panel-tabs [aria-selected="true"]').id);
  await tapOn(s, '#tab-overview'); await settle(page, 300);
  if (!(await page.$('.people [data-follow]'))) { await tapOn(s, '.mode-btns [data-mode]'); await settle(page, 300); }
  await tapOn(s, '.people [data-follow]'); await settle(page, 600); const fl1 = await followNow();
  await tapOn(s, '.people [data-follow][aria-pressed="true"]'); await settle(page, 600); const fl2 = await followNow();
  await tapOn(s, '.people [data-follow]'); await settle(page, 600);
  await tapOn(s, '[data-world-view="neighborhood"]'); await settle(page, 600); const fl3 = await followNow();
  await tapOn(s, '[data-world-view="overview"]'); await settle(page, 600);
  add('3d.follow_starts_and_stops_from_the_list', fl1.camera === 'follow' && Boolean(fl1.following) && fl1.pressed === 1 && fl2.camera === 'overview' && !fl2.following && fl2.pressed === 0 && fl3.camera === 'cluster' && !fl3.following && fl3.pressed === 0, { started: fl1, again: fl2, neighborhood: fl3 });
  await tapOn(s, '#' + tabBefore); await settle(page, 300);

  await tapOn(s, '#pin-add'); await settle(page, 500);
  const back = await page.evaluate(() => ({ view: window.__store.get().view, pinMode: window.__store.get().pinMode, map: getComputedStyle(document.getElementById('map2d')).display !== 'none' }));
  add('3d.pin_mode_returns_to_2d_map', back.view === '2d' && back.pinMode && back.map, back);
  await page.keyboard.press('Escape');
  await snapshot(s, '3d-end');
  // 3D의 이름표 · 따라가기 단추 · 고른 주민 카드에도 주민 번호가 없고, 건물 안내 줄에 '가까이 확대하면 …' 안내가 나오지 않는다
  const ids3d = await residentIdsOnScreen(page);
  const hint = await page.evaluate(() => window.__seenText().filter(([text]) => /가까이 확대하면/.test(text)).map(([text, where]) => `${where}: ${text.slice(0, 60)}`));
  add('3d.no_resident_numbers_or_zoom_hint', ids3d.residents > 0 && ids3d.hits.length === 0 && hint.length === 0, { numbers: ids3d.hits.slice(0, 4), hint: hint.slice(0, 2), strings: ids3d.strings });
  await close(s);

  // 주소에 view=3d와 주민을 넣어 열면 그 주민을 따라가는 3D로 시작한다(공유 링크)
  const lead = await (async () => { const t = await open(browser, { tag: '3d-probe', width: 1440, height: 900 }); const id = await t.page.evaluate(() => window.__app.scenario.days.riders[0]?.id ?? window.__app.district.residents[0].id); await close(t); return id; })();
  const u = await open(browser, { tag: '3d-url', width: 1440, height: 900, query: `view=3d&resident=${lead}` });
  let direct = true;
  try { await u.page.waitForFunction(() => window.__store.get().view === '3d' && Boolean(window.__app.host) && document.getElementById('world-status').hidden, null, { timeout: 120000 }); } catch { direct = false; }
  await settle(u.page, 600);
  const dv = await u.page.evaluate(() => ({ view: window.__store.get().view, selected: window.__store.get().selectedResident, camera: window.__app.host?.world.cameraMode ?? null, card: !document.getElementById('resident-card').hidden }));
  add('3d.opens_from_address_following_the_resident', direct && dv.view === '3d' && dv.selected === lead && dv.card, dv);
  await close(u);
}

// 5-2. 3D 생활세계의 장면: 방 안의 주민 → 걸어서 대여소 → 빌리기 → 주행 → 끌고 가 반납 → 도착, 대여소 자전거 수, 설치 전의 같은 주민
async function worldScenes(s) {
  const page = s.page;
  await page.waitForFunction(() => ['ready', 'skipped'].includes(window.__app.host?.indoor.state), null, { timeout: 120000 }).catch(() => {});
  await settle(page, 1500);
  info('3d.load_after_opening', loadOf(s));        // 3D를 연 뒤까지 받은 것(첫 화면 + 3D 장면 + 실내 기록)
  const metres = (p, q) => Math.hypot((p[0] - q[0]) * 88160, (p[1] - q[1]) * 111320);
  // 주민을 고르고 시각을 옮겨 따라가게 한 뒤, 그 주민이 어떻게 그려지는지 읽는다
  const at = async (id, time) => {
    await page.evaluate(([rid, t]) => {
      const a = window.__app;
      if (window.__store.get().selectedResident !== rid) window.__store.set({ selectedResident: rid });
      a.playback.setTime(t); a.host.view('follow', rid); a.playback.setTime(t);
    }, [id, time]);
    await page.waitForTimeout(700);
    return page.evaluate(rid => {
      const a = window.__app, actor = a.host.world.actors.find(x => x.id === rid);
      return { ...a.host.describe(rid), coordinate: actor.coordinate, carrying: Boolean(actor.carryingBicycle), time: a.playback.time };
    }, id);
  };
  const start = await page.evaluate(() => {
    const a = window.__app, sc = a.scenario, riders = sc.days.riders;
    // 걷기 → 따릉이 → 걷기 세 구간으로 가는 주민 가운데 확률이 가장 크게 오른 사람
    const shape = x => ({ id: x.id, dp: x.dp, home: x.homeStation, place: x.placeStation });
    const found = riders.find(x => a.days.tobe?.byResident.get(x.id)?.[0]?.segments.length === 3) ?? null;
    const lead = found ? shape(found) : null;
    const trip = lead ? a.days.tobe.byResident.get(lead.id)[0] : null;
    return {
      indoor: a.host.indoor, policy: window.__store.get().policy,
      riders: riders.map(shape), lead,
      segments: trip ? trip.segments.map(g => ({ mode: g.mode, start: g.start_time, end: g.end_time, wait: g.wait_minutes ?? 0, push: g.snap_distances_m?.[1] ?? 0 })) : [],
      departure: trip?.departure_time ?? null,
      stationsTobe: a.days.tobe?.stations.length ?? 0, stationsAsis: a.days.asis.stations.length, existing: a.district.stations.length, picked: sc.count,
      speeds: [...document.getElementById('play-speed').options].map(o => Number(o.value)), speedValue: document.getElementById('play-speed').value, playbackSpeed: a.playback.speed,
      speedLabels: [...document.getElementById('play-speed').options].map(o => `${o.textContent} ${o.title}`.trim()),
    };
  });
  add('3d.indoor_record_attached', start.indoor?.state === 'ready', start.indoor);
  add('3d.riders_shown_by_display_rule', start.riders.length >= 3 && start.riders.length <= 12 && start.riders.every(r => r.home.id !== r.place.id), start.riders.map(r => [r.id, +(r.dp * 100).toFixed(1)]));
  add('3d.all_stations_stand', start.stationsAsis === start.existing && start.stationsTobe === start.existing + start.picked, { asis: start.stationsAsis, tobe: start.stationsTobe, new: start.picked });
  // 배속: 1 · 10 · 20 · 30 · 60 · 300 · 900배, 처음은 20배. 어느 배속에도 「추천」 표시 · 괄호 풀이가 없다
  add('3d.speeds_1x_to_900x_default_20x', same(start.speeds, [1, 10, 20, 30, 60, 300, 900]) && start.speedValue === '20' && Number(start.playbackSpeed) === 20 && !start.speedLabels.some(x => /추천|[()]/.test(x)),
    { speeds: start.speeds, value: start.speedValue, playback: start.playbackSpeed, labels: start.speedLabels });

  const lead = start.lead, [walk, ride, egress] = start.segments;
  if (lead && start.segments.length === 3) {
    const home = await at(lead.id, start.departure - 2);
    await shot(s, '3d_home');
    add('3d.resident_is_a_person_inside_home', home.phase === 'home' && home.place === 'assigned' && home.place_kind === 'home' && home.body_visible && !home.marker, home);
    const card = await page.evaluate(() => { const c = document.getElementById('resident-card'); return { shown: !c.hidden, text: c.innerText.replace(/\s+/g, ' ').slice(0, 160) }; });
    add('3d.picked_resident_card_shown', card.shown && card.text.length > 20 && !/NaN|undefined/.test(card.text) && !card.text.includes(lead.id), { ...card, id: lead.id });

    const pickup = String(lead.home.id), dropoff = String(lead.place.id);
    // 대여소 자전거 수: 3D가 표시하는 값과, 하루 기록의 대여 · 반납 사건에서 따로 센 값
    const base = st => (st.isNew ? 12 : 6);          // 신규 12대, 기존 6대(표시용)
    const stock = () => page.evaluate(([p, d, baseP, baseD]) => {
      const a = window.__app, w = a.host.world, t = a.playback.time;
      const count = (id, n) => a.days.tobe.events.filter(e => String(e.station_id) === id && e.time_minutes <= t).reduce((m, e) => m + (e.event === 'shared_return' ? 1 : -1), n);
      return { pickup: w.inventory[p], dropoff: w.inventory[d], expectedPickup: count(p, baseP), expectedDropoff: count(d, baseD),
        pickupLabel: w.stationMeshes.get(p)?.userData.number, dropoffLabel: w.stationMeshes.get(d)?.userData.number, meshes: w.stationMeshes.size };
    }, [pickup, dropoff, base(lead.home), base(lead.place)]);
    const walking = await at(lead.id, (walk.start + walk.end) / 2);
    const before = await stock();
    add('3d.walks_to_the_station', walking.mode === 'walk' && walking.phase === 'moving' && walking.body_visible, walking);
    const renting = await at(lead.id, ride.start + ride.wait / 2);
    await shot(s, '3d_rent');
    const afterPickup = await stock();
    add('3d.rents_a_bike_at_the_station', renting.phase === 'waiting' && renting.mode === 'shared_bicycle' && renting.label === '따릉이를 빌리는 중' && renting.carrying && renting.body_visible
      && metres(renting.coordinate, [lead.home.lon, lead.home.lat]) < 1.5, { ...renting, to_station_m: +metres(renting.coordinate, [lead.home.lon, lead.home.lat]).toFixed(2) });
    const rideMid = ride.start + ride.wait + (ride.end - ride.start - ride.wait) / 2;
    const riding = await at(lead.id, rideMid);
    await shot(s, '3d_ride');
    add('3d.rides_the_shared_bike', riding.mode === 'shared_bicycle' && riding.phase === 'moving' && riding.carrying && riding.label === '따릉이 타는 중' && riding.body_visible, riding);
    if (ride.push > 0) {
      const pushing = await at(lead.id, ride.end - Math.min(0.03, ride.push / 75 / 2));
      add('3d.dismounts_and_pushes_to_the_dock', pushing.phase === 'access_walk' && pushing.carrying && pushing.label === '자전거를 끌고 이동' && metres(pushing.coordinate, [lead.place.lon, lead.place.lat]) < ride.push + 1, pushing);
    } else info('3d.no_push_segment_for_this_rider', true);
    const arrived = await at(lead.id, egress.end + 12);
    const afterReturn = await stock();
    add('3d.arrives_and_stays_as_a_person', arrived.phase === 'activity' && arrived.body_visible && !arrived.marker && (arrived.place === 'assigned' || arrived.open_air), arrived);
    const matches = x => x.pickup === x.expectedPickup && x.dropoff === x.expectedDropoff;
    add('3d.station_stock_follows_rent_and_return', matches(before) && matches(afterPickup) && matches(afterReturn) && afterPickup.pickup === before.pickup - 1 && afterReturn.dropoff === afterPickup.dropoff + 1, { before, afterPickup, afterReturn });
    const sign = (st, n) => (st.isNew ? `신규 ${n}대` : '따릉이');
    add('3d.station_signs', afterReturn.dropoffLabel === sign(lead.place, afterReturn.dropoff) && afterReturn.pickupLabel === sign(lead.home, afterReturn.pickup) && afterReturn.meshes === start.stationsTobe,
      { pickup: afterReturn.pickupLabel, dropoff: afterReturn.dropoffLabel, meshes: afterReturn.meshes });
    // 같은 주민, 같은 시각의 설치 전: 평소 수단으로 이동하고, 신규 대여소는 서 있지 않다
    await tapOn(s, '#policy-asis'); await settle(page, 300);
    const asis = await at(lead.id, rideMid);
    const asisMeshes = await page.evaluate(() => window.__app.host.world.stationMeshes.size);
    add('3d.same_resident_before_install_uses_usual_mode', asis.phase === 'moving' && asis.mode !== 'shared_bicycle' && asis.body_visible && asisMeshes === start.stationsAsis, { mode: asis.mode, meshes: asisMeshes });
    await tapOn(s, '#policy-tobe'); await settle(page, 300);
  } else add('3d.rider_trip_has_walk_ride_walk', false, { segments: start.segments.length, riders: start.riders.length });

  // 직장 안의 주민, 야외의 주민, 환승 지점의 주민
  const picks = await page.evaluate(() => {
    const a = window.__app, places = a.host.world.indoorView?.bundle.places ?? {};
    const mins = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
    const mid = r => (mins(r.depart) + mins(r.return_depart)) / 2 + 5;
    const of = test => { const r = a.district.residents.find(test); return r ? { id: r.id, t: mid(r) } : null; };
    return {
      indoor: of(r => r.purpose !== 'leisure' && ['inside', 'ambiguous_resolved'].includes(places[r.id])),
      openAir: of(r => places[r.id] === 'open_air'), gateway: of(r => places[r.id] === 'gateway'),
      counts: Object.values(places).reduce((o, v) => { const k = v.startsWith('snapped') ? 'snapped' : v; o[k] = (o[k] ?? 0) + 1; return o; }, {}),
    };
  });
  if (picks.indoor) {
    const work = await at(picks.indoor.id, picks.indoor.t);
    await shot(s, '3d_workplace');
    add('3d.resident_inside_workplace_room', work.phase === 'activity' && work.place === 'assigned' && Boolean(work.space) && work.place_kind !== 'home' && work.body_visible && !work.marker, work);
  } else add('3d.resident_inside_workplace_room', false, picks.counts);
  if (picks.openAir) {
    const park = await at(picks.openAir.id, picks.openAir.t);
    add('3d.open_air_resident_stands_as_person', park.phase === 'activity' && park.open_air && park.body_visible && !park.marker, park);
  } else add('3d.open_air_resident_stands_as_person', false, picks.counts);
  if (picks.gateway) {
    const gate = await at(picks.gateway.id, picks.gateway.t);
    add('3d.transit_gateway_is_not_drawn_as_person', gate.phase === 'activity' && !gate.open_air && !gate.space, gate);
  }
  info('3d.place_binding', picks.counts);

  // 재생: 60배에서 3초면 약 3분이 흐른다
  await page.selectOption('#play-speed', '60');
  const t0 = await page.evaluate(() => window.__app.playback.time);
  await tapOn(s, '#play'); await page.waitForTimeout(3000); await tapOn(s, '#play');
  const t1 = await page.evaluate(() => window.__app.playback.time);
  add('3d.plays_at_60x', t1 - t0 > 0.8 && t1 - t0 < 4.5, { advanced_min: +(t1 - t0).toFixed(2) });
  // 구 전체 보기: 주민은 표식으로 그린다
  await tapOn(s, '[data-world-view="overview"]'); await page.waitForTimeout(1500);
  const overview = await page.evaluate(() => { const w = window.__app.host.world; return { camera: w.cameraMode, markers: w.markerIds.length, calls: w.renderer.info.render.calls }; });
  await shot(s, '3d_overview');
  add('3d.overview_draws_residents_as_markers', overview.camera === 'overview' && overview.markers >= 60, overview);
  // 카드를 닫으면 고른 주민이 풀린다
  await page.evaluate(() => document.querySelector('#resident-card [data-card-close]')?.click());
  await settle(page, 150);
  const cleared = await page.evaluate(() => ({ selected: window.__store.get().selectedResident, cardHidden: document.getElementById('resident-card').hidden }));
  add('3d.closing_the_card_clears_the_pick', cleared.selected === null && cleared.cardHidden, cleared);
  await snapshot(s, '3d-scenes');
}

// 6. 화면 크기별 배치(겹침 · 가로 스크롤 · 잘린 글자)와, 좁은 화면에서의 핵심 조작
async function sizes(browser) {
  console.log('화면 크기별 배치');
  for (const [w, h, mobile] of [[360, 740, true], [390, 844, true], [412, 915, true], [768, 1024, true], [1024, 768, false], [1280, 720, false], [1920, 1080, false]]) {
    const s = await open(browser, { tag: `size-${w}`, width: w, height: h, mobile });
    const page = s.page;
    const res = [];
    const note = async tab => {
      const lay = await layoutInfo(page), inner = await innerLayout(page);
      res.push({ tab, docScrollX: lay.docScrollX, panelScrollX: lay.panelScrollX, toolbarScrollX: lay.toolbarScrollX, overlaps: [...lay.overlaps, ...inner.overlaps], outside: [...lay.outside, ...inner.outside], clipped: inner.clipped, tabStrip: lay.districtTabsScrollX });
    };
    const N = await page.evaluate(() => window.__app.district.stations.length);
    for (const tab of ['place', 'carbon', 'agents', 'overview']) {
      await tapOn(s, `#tab-${tab}`);
      await settle(page, 150);
      const active = await page.evaluate(() => window.__app.panels.active);
      if (active !== tab) res.push({ tab: `${tab}: not selected`, docScrollX: 1, panelScrollX: 0, toolbarScrollX: 0, overlaps: [], outside: [], clipped: [], tabStrip: 0 });
      await note(tab);
    }
    // 목표 4곳 → 핀 한 곳 → 추천 설치 · 해제(다가가기 · 돌아오기) → 핀 심사 펼치기: 이 상태들에서도 겹침 · 넘침 · 잘림이 없다
    await tapOn(s, '#tab-place');
    await setK(page, 4);
    await waitK(page, 4);
    await mapIdle(page);
    await note('place k=4');
    await tapOn(s, '#pin-add');
    await settle(page, 150);
    const pts = await pickPoints(page, { inside: true, n: 2, minStationM: 150 });
    let acted = { k: null, pins: 0, review: null, on: null, off: null };
    if (pts.length) {
      await press(s, pts[0]);
      await page.waitForFunction(() => window.__app.scenario.pins.length === 1, null, { timeout: 8000 }).catch(() => {});
      await settle(page, 200);
      // 찍은 핀의 상세 심사가 펼쳐진 채로 나온다
      const autoOpen = await page.evaluate(() => { const pin = window.__app.scenario.pins[0]; return Boolean(pin) && window.__store.get().selectedPin === pin.id && document.getElementById('review-card')?.closest('[data-pin]')?.dataset.pin === pin.id; });
      await note('place + pin');
      const rec = await page.evaluate(() => { const r = window.__app.scenario.recs[0]; if (!r) return null; const c = window.__app.district.candidateById.get(r.id); return { id: r.id, lon: c.lon, lat: c.lat }; });
      if (rec) {
        const card = `#rec-body .rec-btn[data-rec="${attr(rec.id)}"]`;
        await tapOn(s, card); await mapIdle(page);
        const on = await camera(page, rec), cOn = await carbonNow(page), stOn = await state(page);
        await note('place + rec on');
        await tapOn(s, card); await mapIdle(page);
        const off = await camera(page), cOff = await carbonNow(page), stOff = await state(page);
        acted = { k: stOff.k, pins: stOff.pins, review: autoOpen, on: on.atTarget && carbonOk(cOn) && stOn.note === bannerAfter(N, 1, 1), off: off.atHome && carbonOk(cOff) && stOff.note === bannerAfter(N, 1, 0), zoom_on: on.zoom, zoom_off: off.zoom };
      }
      await tapOn(s, '#rec-all'); await mapIdle(page);
      // 심사가 접혀 있을 때만 펼친다(펼쳐진 카드를 누르면 접힌다)
      if (!(await page.evaluate(() => Boolean(document.getElementById('review-card'))))) { await page.locator('#pin-list .pin-main').first().click(); await mapIdle(page); }
      await note('place + pin review + all on');
      await shot(s, `size_${w}x${h}`);
      await tapOn(s, '#tab-agents'); await settle(page, 150);
      await note('agents + pin');
      await tapOn(s, '#tab-place'); await settle(page, 120);
    }
    const { recColumns: columns, recGridWidth: gridWidth } = await placeFacts(page);
    const bad = res.filter(r => r.docScrollX > 0 || r.panelScrollX > 0 || r.toolbarScrollX > 0 || r.overlaps.length || r.outside.length || r.clipped.length);
    add(`size.${w}x${h}.no_horizontal_scroll_or_overlap`, bad.length === 0 && gridWidth > 0 && columns === 1, bad.length ? { bad: bad.slice(0, 3) } : { states: res.map(r => r.tab), rec_columns: columns, rec_grid_width: Math.round(gridWidth), tabStrip: res[0].tabStrip });
    add(`size.${w}x${h}.target_pin_and_rec_button_work`, acted.k === 4 && acted.pins === 1 && acted.review === true && acted.on === true && acted.off === true, acted);
    if (w <= 768) add(`size.${w}x${h}.district_tabs_fit_without_scrolling`, res.every(r => r.tabStrip <= 0), res.map(r => r.tabStrip));
    await close(s);
  }
}

// 7. 주소로 넘기는 상태
async function urlState(browser, everyDistrict, spots) {
  console.log('주소 매개변수');
  const other = everyDistrict[everyDistrict.length - 1];        // 설정의 마지막 자치구
  const pins = spots.map(p => `${p.lon.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const cases = [
    ['k=10', st => st.k === 10 && st.pins === 0 && st.on === 10 && st.siteDots === 10 && st.note === bannerAfter(st.stations, 0, 10)],
    ['k=3&recs=off', st => st.k === 3 && st.recCount === 3 && st.on === 0 && st.siteDots === 0 && st.note === bannerAfter(st.stations, 0, 0)],
    ['k=99', st => st.k === 10 && st.on === 10],
    ['policy=asis', st => st.policy === 'asis' && st.siteDots === 0 && st.note === bannerBefore(st.stations)],
    [`district=${other}&tab=agents`, st => st.district === other && st.tab === 'agents'],
    ['tab=carbon', st => st.tab === 'carbon'],
    ['tab=compare', st => st.tab === 'place'],                  // 예전 주소의 탭 이름
    ['tab=overview&k=3', st => st.tab === 'overview' && st.k === 3 && st.siteDots === 3],
    [`pins=${pins}`, st => st.pins === spots.length && st.pinMarks === spots.length && st.k === 5 && st.recCount === 5 - spots.length && st.on === 0 && st.note === bannerAfter(st.stations, spots.length, 0)],
    [`pins=${pins}&recs=on&k=4`, st => st.pins === spots.length && st.k === 4 && st.on === 4 - spots.length && st.siteDots === 4 - spots.length && st.note === bannerAfter(st.stations, spots.length, 4 - spots.length)],
    [`pins=${pins}&k=1`, st => st.pins === spots.length && st.k === spots.length && st.recCount === 0],
  ];
  for (const [query, test] of cases) {
    const s = await open(browser, { tag: `url:${query.slice(0, 24)}`, query });
    const st = await state(s.page), c = st.ready ? await carbonNow(s.page) : null;
    const name = query.startsWith('pins=') ? query.replace(pins, 'two-spots') : query;
    add(`url.${name}`, test(st) && (!c || carbonOk(c)), { district: st.district, k: st.k, pins: st.pins, recs: st.recs, policy: st.policy, tab: st.tab, dots: st.siteDots, note: st.note });
    await close(s);
  }
}

// 7-2. LLM 연결(선택 기능). 설정 창(모형·기준 창)을 화면에서 열 수 없으므로 키를 넣는 길이 없다.
//      협상 탭에 LLM 조작이 없고, 바깥 API로 아무 요청도 나가지 않으며, 아무것도 저장되지 않는지만 본다.
async function llmConnection(browser) {
  console.log('LLM 연결(화면에 없음)');
  const s = await open(browser, { tag: 'llm' });
  const page = s.page;
  await tapOn(s, '#tab-agents');
  await settle(page, 200);
  await page.evaluate(() => { document.getElementById('log-fold').open = true; });
  await settle(page, 150);
  const zero = await page.evaluate(() => {
    const q = sel => document.querySelectorAll(sel).length;
    let stored = 0;
    try { stored = localStorage.length + sessionStorage.length; } catch { /* 저장소가 막힌 곳이면 쓴 것도 없다 */ }
    return { messages: q('#log-body .msg'), tags: q('.llm-tag'), stored, cookie: document.cookie,
      // LLM 조작(다시 쓰기 단추 · 문장 보기 전환 · 상태 줄)과 설정(키 · 모형 입력칸, 설정 창 탭, 그 창을 여는 단추)
      controls: ['#llm-run', '#tl-llm', '#llm-status', '#llm-key', '#llm-model', '#llm-save', '[data-info-tab]', '#open-info'].filter(sel => document.querySelector(sel)) };
  });
  const outside = s.requests.filter(u => /api\.(anthropic|openai)\.com/.test(u)).length, sdk = s.requests.some(u => u.includes('/vendor/anthropic/'));
  add('llm.without_key_nothing_is_called_or_stored', outside === 0 && !sdk && zero.tags === 0 && zero.messages >= 12 && zero.stored === 0 && zero.cookie === '',
    { api_calls: outside, sdk_loaded: sdk, messages: zero.messages, stored: zero.stored });
  add('llm.no_llm_controls_or_settings_on_screen', zero.controls.length === 0, zero.controls);
  info('llm.key_flow_skipped', '설정 창을 화면에서 열 수 없어 키 입력 · 요청 형식 · 수치 지킴이 · 실패 처리는 점검하지 않았다');
  await snapshot(s, 'llm-off');
  await close(s);
}

// 8. 금지 문구
function phrases() {
  console.log('금지 문구');
  const texts = [...seen.entries()].map(([text, where]) => [text.split(DESIGN_HINT).join(''), where]);
  const hits = [];
  let storeNames = 0;
  for (const [text, where] of texts) {
    storeNames += (text.match(STORE_NAME) ?? []).length;
    for (const [label, re] of FORBIDDEN) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text))) {
        hits.push({ label, match: m[0], where, around: text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30) });
        if (hits.length > 400) break;
      }
    }
  }
  const byLabel = {};
  for (const h of hits) (byLabel[h.label] ??= []).push(h);
  for (const [label] of FORBIDDEN) add(`phrases.${label}`, !byLabel[label], byLabel[label]?.slice(0, 5).map(h => `${h.where}: …${h.around}…`));
  const chars = texts.reduce((n, [t]) => n + t.length, 0);
  info('phrases.checked', { strings: texts.length, characters: chars, convenience_store_names_not_counted: storeNames });
  return { strings: texts.length, characters: chars, hits: hits.length, storeNames };
}

// 8-2. 배포 폴더의 소스에 든 글자(화면에 아직 한 번도 안 나온 오류 문구 등)도 본다. 주석은 뺀다.
function sourceStrings() {
  const roots = ['app/index.html', 'app/js', 'app/data/app-config.json'];
  const files = [];
  const walk = p => { const st = fs.statSync(p); if (st.isDirectory()) { for (const f of fs.readdirSync(p)) walk(path.join(p, f)); } else if (/\.(js|html|json)$/.test(p)) files.push(p); };
  for (const r of roots) { const p = path.join(REPO, r); if (fs.existsSync(p)) walk(p); }
  // 코드에는 변수 이름 · 자료 키로 쓰이는 낱말이 있어, 화면 글자에만 해당하는 것은 뺀다
  // 바꾼 옛 이름 · 계산 용어는 열 수 없는 모형·기준 창의 소스와 변수 이름(LCA 등)에 남아 있어 화면 글자로만 본다
  const strict = FORBIDDEN.filter(([label]) => !['깨진 값', '검증 로그', '대조 · 오차 문구', '개발 단계 표기', '과학적 표기 오차(예: 2.8e-17)', '지시문 · 프롬프트', '지워진 조작기 · 비교 화면', '바꾼 옛 화면 이름', '어려운 계산 용어'].includes(label));
  const hits = [];
  for (const file of files) {
    let code = fs.readFileSync(file, 'utf-8');
    if (file.endsWith('.js')) code = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1');
    else if (file.endsWith('.html')) code = code.replace(/<!--[\s\S]*?-->/g, '');
    code = code.split(DESIGN_HINT).join('');
    for (const [label, re] of strict) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(code))) hits.push({ file: path.relative(REPO, file), label, around: code.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ') });
    }
  }
  add('phrases.source_strings_outside_comments', hits.length === 0, hits.slice(0, 6));
  // 걷어 낸 화면의 파일 · 조작기가 소스에 남아 있지 않은가
  const gone = ['app/js/ui/compare-panel.js'].filter(f => fs.existsSync(path.join(REPO, f)));
  const html = fs.readFileSync(path.join(REPO, 'app/index.html'), 'utf-8'), ui = files.filter(f => /app\/js\/(ui|features|main)/.test(f.replace(/\\/g, '/'))).map(f => fs.readFileSync(f, 'utf-8')).join('\n');
  const left = [['pin-mode 단추', /id="pin-mode"/], ['pin-done 단추', /id="pin-done"/], ['곳수 슬라이더', /data-k-range/], ['빠른 선택 단추', /data-k="/], ['입지안 단추', /data-plan="/], ['비교 표', /id="(cmp|duel)-card"/]].filter(([, re]) => re.test(html) || re.test(ui)).map(([name]) => name);
  add('phrases.removed_controls_not_in_source', gone.length === 0 && left.length === 0, { files: gone, controls: left });
  info('phrases.source_files_checked', files.length);
}

// ---------------------------------------------------------------------------------------------------
(async () => {
  const started = Date.now();
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  let districts = [];
  try {
    const probe = await open(browser, { tag: 'probe' });
    const everyDistrict = await probe.page.evaluate(() => window.__app.config.districts.map(d => d.id));
    // 주소로 넘길 핀 자리 두 곳(기본 자치구 안, 서로 떨어진 곳)
    const spots = (await pickPoints(probe.page, { inside: true, n: 2, minStationM: 150, minPinM: 0 })).map(p => ({ lon: p.lon, lat: p.lat }));
    await close(probe);
    districts = ONLY_DISTRICTS ? everyDistrict.filter(d => ONLY_DISTRICTS.includes(d)) : everyDistrict;

    const unknown = [...SKIP, ...(ONLY ?? [])].filter(k => !SECTIONS.includes(k));
    if (unknown.length) throw new Error(`모르는 구간 이름: ${unknown.join(', ')} (쓸 수 있는 이름: ${SECTIONS.join(', ')})`);
    if (!districts.length) throw new Error(`점검할 자치구가 없다(--districts ${arg('districts') ?? ''})`);

    if (runs('first')) await firstScreen(browser);
    if (runs('dialogs')) await dialogs(browser);
    for (const mobile of runs('flow') ? [false, true] : []) {
      const s = await open(browser, { tag: mobile ? 'mobile' : 'desktop', mobile });
      for (const id of districts) {
        try { await districtFlow(s, id); } catch (error) { add(`${mobile ? 'm' : 'd'}.${id}.flow_completed`, false, error.message.split('\n')[0].slice(0, 300)); await shot(s, `error_${mobile ? 'm' : 'd'}_${id}`); await s.page.evaluate(() => { window.__app.features?.actions.reset(); }).catch(() => {}); }
      }
      // 처음 자치구로 돌아와도 멀쩡한가
      try {
        await switchDistrict(s, districts[0]);
        const st = await state(s.page);
        add(`${mobile ? 'm' : 'd'}.return_to_first_district`, st.district === districts[0] && (!st.ready || (st.pins === 0 && st.recCount === st.k && st.on === st.k && st.siteDots === st.k && st.note === bannerAfter(st.stations, 0, st.k))), { district: st.district, k: st.k, recs: st.recs, dots: st.siteDots, pins: st.pins, note: st.note });
      } catch (error) { add(`${mobile ? 'm' : 'd'}.return_to_first_district`, false, error.message.slice(0, 200)); }
      await close(s);
    }
    if (runs('parity')) await parity(browser, districts);
    if (SAME_AS) await sameAs(browser);
    if (runs('3d')) await threeD(browser);
    if (runs('sizes')) await sizes(browser);
    if (runs('url')) await urlState(browser, everyDistrict, spots);
    if (runs('llm')) await llmConnection(browser);
  } finally {
    await browser.close();
  }
  const ph = phrases();
  sourceStrings();
  add('all.no_console_or_page_errors', problems.length === 0, problems.slice(0, 8));

  const real = checks.filter(c => !c.id.startsWith('info.'));
  const failed = real.filter(c => !c.ok);
  const failedRequests = problems.filter(x => x.kind === 'http' || x.kind === 'requestfailed').map(x => x.text);
  const report = { url: BASE, passed: failed.length === 0, checks_total: real.length, checks_failed: failed.length, districts, sections: SECTIONS.filter(runs), phrases: ph,
    pages_opened: totals.pages, requests_total: totals.requests, failed_requests: failedRequests, seconds: Math.round((Date.now() - started) / 1000), timings_ms: timings, problems, checks };
  if (OUT) { fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true }); fs.writeFileSync(OUT, JSON.stringify(report, null, 1) + '\n'); }
  console.log(`\n화면 전수 점검: ${real.length - failed.length}/${real.length} 통과 · 자치구 ${districts.length}곳 · 글자 ${ph.strings.toLocaleString('ko-KR')}개 검사 · ${report.seconds}초`);
  if (failed.length) { console.log('실패: ' + failed.map(c => c.id).join(', ')); process.exitCode = 1; }
})().catch(error => { console.error(error); process.exit(1); });
