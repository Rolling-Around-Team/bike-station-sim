// 분석 패널의 탭 틀과 여러 탭이 같이 쓰는 표기. 탭의 내용은 각 모듈이 register()로 끼워 넣는다.

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (value, digits = 0) => Number.isFinite(value) ? value.toLocaleString('ko-KR', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '–';
/** 0은 아닌데 그 자릿수로 반올림하면 0으로 보이는 작은 값은 자릿수를 두 자리까지 늘려 적는다(−0.04 t가 "−0.0 t"로 보이지 않게). */
export const fmtFine = (value, digits = 1) => {
  if (!Number.isFinite(value)) return '–';
  let d = digits;
  while (d < digits + 2 && value !== 0 && Math.abs(value) < 0.5 * 10 ** -d) d += 1;
  return fmt(value, d);
};
/** reason(바뀐 것의 이름 또는 그 목록)에 keys 가운데 하나라도 있으면 참. reason이 없으면(처음 그릴 때) 언제나 참. */
export const touches = (reason, keys) => !reason || [].concat(reason).some(r => keys.includes(r));

/** 구역 제목 띠. right: 오른쪽에 붙일 HTML(수 · 단추 · 단위) */
export const band = (title, right = '', attrs = '') => `<div class="band"><h3${attrs ? ` ${attrs}` : ''}>${esc(title)}</h3>${right}</div>`;

export function createPanels(tabsEl, bodyEl) {
  const panels = [];
  const scrollOf = new Map();      // 탭마다 보던 자리를 기억한다(탭을 바꾸면 다른 탭의 스크롤 위치가 딸려 오지 않게)
  let active = null;

  function select(id) {
    if (!panels.some(p => p.id === id)) return;
    const changed = active !== id;
    if (changed && active) scrollOf.set(active, bodyEl.scrollTop);
    active = id;
    for (const p of panels) {
      p.button.setAttribute('aria-selected', String(p.id === id));
      p.section.hidden = p.id !== id;
    }
    if (changed) bodyEl.scrollTop = scrollOf.get(id) ?? 0;
  }

  return {
    /** title: 넓은 화면의 탭 이름, short: 좁은 화면(모바일)의 탭 이름 */
    register({ id, title, short = title, order = 50, render }) {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'tab';
      button.id = `tab-${id}`;
      button.setAttribute('aria-label', title);
      button.innerHTML = short === title ? esc(title) : `<span class="w-wide">${esc(title)}</span><span class="w-narrow">${esc(short)}</span>`;
      button.addEventListener('click', () => select(id));
      const section = document.createElement('section');
      section.id = `panel-${id}`;
      section.setAttribute('role', 'tabpanel');
      section.setAttribute('aria-labelledby', button.id);
      section.hidden = true;
      const panel = { id, order, button, section, render };
      panels.push(panel);
      panels.sort((a, b) => a.order - b.order);
      tabsEl.replaceChildren(...panels.map(p => p.button));
      bodyEl.replaceChildren(...panels.map(p => p.section));
      if (!active) select(id); else select(active);
      return panel;
    },
    select,
    has: id => panels.some(p => p.id === id),
    get active() { return active; },
    get ids() { return panels.map(p => p.id); },
    // 상태가 바뀌면 각 탭을 다시 그린다. reason: 바뀐 것의 이름(들). 탭이 골라서 반응한다.
    update(ctx, reason) {
      for (const p of panels) {
        try { p.render(p.section, ctx, reason); } catch (error) { p.section.innerHTML = `<p class="notice">이 탭을 그리지 못했습니다: ${esc(error.message)}</p>`; console.error(error); }
      }
    },
    clear() { panels.length = 0; active = null; scrollOf.clear(); tabsEl.replaceChildren(); bodyEl.replaceChildren(); },
  };
}
