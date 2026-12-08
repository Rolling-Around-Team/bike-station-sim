// 여러 탭과 창이 같이 쓰는 표기와 작은 부품: 산정 기준의 이름, 숫자 표기, 신규 대여소 수(K) 조절기.
import { esc, fmt, fmtFine } from './panels.js';
import { K_MIN, K_MAX, K_QUICK } from '../scenario.js';

// 산정 기준(ⓘ 모형·기준 창에서 바꾼다)
export const BASIS = { direct: '모형 직접 산출', survey: '설문 6.67% 보수 보정' };
export const BASIS_NOTE = {
  direct: '주민별 수단 선택 확률에서 승용차를 타던 사람이 얼마나 갈아타는지를 직접 셉니다. 입지에 따라 달라지고, 값은 상한에 가깝습니다.',
  survey: '따릉이 외부사업 사업계획서의 이용자 설문값(자가용 대체 6.67%)을 어느 입지에나 똑같이 적용합니다. 보수적인 값입니다.',
};
export const BOUNDARY = { official: '공식 경계', lca: '확장 LCA 경계' };
export const BOUNDARY_NOTE = {
  official: '외부사업 방법론이 인정하는 범위입니다. 승용차 대체 감축에서 재배치 트럭 연료만 뺍니다.',
  lca: '자전거와 거치대를 만들고 고치는 데서 나오는 배출까지 뺍니다. 전 과정(LCA) 기준입니다.',
};

export const man = krw => krw / 1e4;
// 부호가 붙는 값. 아주 작은 값은 자릿수를 늘려 적고("−0.04"), 그래도 0으로 보이면 − 를 붙이지 않는다.
const shows = text => /[1-9]/.test(text);
export const signed = (v, d = 1) => { const s = fmtFine(Math.abs(v), d); return `${v < 0 && shows(s) ? '−' : ''}${s}`; };
export const plus = (v, d = 1) => { const s = fmtFine(Math.abs(v), d); return `${v < 0 && shows(s) ? '−' : '+'}${s}`; };
export const range = (iv, d = 1) => `${signed(iv.p2_5, d)} ~ ${signed(iv.p97_5, d)}`;
// 한 자리의 탄소량처럼 작은 값: 0.1톤이 안 되면 kg으로 적는다("0.0 t"로 보이지 않게)
export const tons = v => {
  const a = Math.abs(v), sign = v < 0 ? '−' : '+';
  if (!(a > 0)) return '0 t';
  if (a >= 0.095) return `${sign}${fmt(a, 1)} t`;
  return a * 1000 < 1 ? `${sign}1 kg 미만` : `${sign}${fmt(a * 1000)} kg`;
};
export const won = v => (Math.abs(v) >= 1e8 ? `${fmt(v / 1e8, 2)}억 원` : `${fmt(man(v))}만 원`);
export const isNarrow = () => matchMedia('(max-width: 768px)').matches;

/**
 * 신규 대여소 수(K) 조절기: 빠른 선택(3곳 · 5곳 · 10곳)과 슬라이더(1~10곳, 양 끝에 범위를 적는다).
 * K는 하나뿐이고 AI 입지안 네 가지(합의안, 전략 A·B·C)에 똑같이 적용된다.
 */
export function kControl(k, { label = '신규 대여소 수' } = {}) {
  return `<div class="k-ctl" role="group" aria-label="${esc(label)} K">
    <span class="k-label">${esc(label)} <b data-k-out>${k}</b>곳</span>
    <span class="seg k-quick">${K_QUICK.map(v => `<button type="button" class="seg-btn" data-k="${v}" aria-pressed="${v === k}">${v}곳</button>`).join('')}</span>
    <span class="k-range"><small aria-hidden="true">${K_MIN}</small><input type="range" data-k-range min="${K_MIN}" max="${K_MAX}" step="1" value="${k}" aria-label="${esc(label)} K (${K_MIN}~${K_MAX}곳)"><small aria-hidden="true">${K_MAX}</small></span>
  </div>`;
}

/** 조절기에 동작을 붙인다. 슬라이더를 끄는 동안에는 숫자만 바꾸고, 잠깐 멈추면 계산한다. */
export function wireKControl(root, setK) {
  let timer = 0;
  root.addEventListener('click', e => {
    const b = e.target.closest('[data-k]');
    if (b && root.contains(b)) { clearTimeout(timer); setK(Number(b.dataset.k)); }
  });
  root.addEventListener('input', e => {
    if (!e.target.matches?.('[data-k-range]')) return;
    const v = Number(e.target.value);
    for (const out of root.querySelectorAll('[data-k-out]')) out.textContent = String(v);
    clearTimeout(timer);
    timer = setTimeout(() => setK(v), 90);
  });
}

export function syncKControl(root, k) {
  for (const out of root.querySelectorAll('[data-k-out]')) out.textContent = String(k);
  for (const r of root.querySelectorAll('[data-k-range]')) if (Number(r.value) !== k) r.value = String(k);
  for (const b of root.querySelectorAll('[data-k]')) b.setAttribute('aria-pressed', String(Number(b.dataset.k) === k));
}
