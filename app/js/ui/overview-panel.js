// 탭 "구 현황": 선택한 자치구의 지금 모습. 가상 주민 · 기존 대여소 · 설치 후보지, 평소 이동수단, 대여소 접근성, 설치 후보지 유형.
// 이동수단 단추를 누르면 그 수단을 쓰는 주민 목록이 바로 아래에 열리고, 「따라가기」를 누르면 지도가 그 주민을 따라간다.
import { MODE_COLOR } from './map2d.js';
import { CATEGORY_LABEL } from './labels.js';
import { esc, fmt, touches, band } from './panels.js';
import { installChartTips } from './charts.js';

const ALT = {
  car: ['승용차', MODE_COLOR.car], taxi: ['택시', '#b8552f'], bus: ['버스', MODE_COLOR.public_transport], rail: ['지하철', '#5b9be0'],
  walk: ['도보', MODE_COLOR.walk], bike: ['개인 자전거', MODE_COLOR.private_bicycle], tt: ['따릉이', MODE_COLOR.shared_bicycle], fixed: ['화물차 등', '#9aa0a6'],
};
const altOf = r => (ALT[r.base_alt] ? r.base_alt : 'fixed');
const ageOf = r => (Number.isFinite(r.profile?.age) ? `${r.profile.age}세` : r.age_band ?? '–');
const num = (label, value, unit) => `<div class="stat"><span>${esc(label)}</span><b>${value}<small>${esc(unit)}</small></b></div>`;

/**
 * @param scenario () → 지금의 시나리오(없으면 null)
 * @param follow (id | null) 지도가 따라갈 주민을 정한다
 */
export function overviewPanel({ scenario = () => null, follow = () => {} } = {}) {
  let wired = null, openMode = null, district = null, following = null;

  // 이동수단마다의 주민. 인원이 많은 순서로 늘어놓는다(구마다 순서가 다르다)
  const groups = () => {
    const by = new Map();
    for (const r of district.residents) { const k = altOf(r); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
    return [...by].map(([key, list]) => ({ key, list, name: ALT[key][0], color: ALT[key][1] })).sort((a, b) => b.list.length - a.list.length);
  };

  function drawModes(section) {
    const list = groups(), open = list.find(g => g.key === openMode) ?? null;
    const box = section.querySelector('#modes');
    const scroll = box.querySelector('.people')?.scrollTop ?? 0;
    box.innerHTML = `
      <div class="bar" role="img" aria-label="평소 이동수단 구성">${list.map(g => `<span class="${open && open !== g ? 'is-dim' : ''}" style="flex:${g.list.length};background:${g.color}" data-tip="${esc(g.name)} ${g.list.length}명"></span>`).join('')}</div>
      <div class="mode-btns">${list.map(g => `<button type="button" data-mode="${g.key}" aria-expanded="${g === open}" aria-controls="people"><i style="background:${g.color}"></i>${esc(g.name)} <b>${g.list.length}명</b></button>`).join('')}</div>
      ${open ? `<div class="people" id="people" tabindex="0" role="region" aria-label="${esc(open.name)} 주민 목록"><table>
        <thead><tr><th scope="col">주민</th><th scope="col">나이</th><th scope="col">성별</th><th><span class="sr-only">따라가기</span></th></tr></thead>
        <tbody>${open.list.map((r, i) => {
          const no = `주민 ${String(i + 1).padStart(2, '0')}`, on = r.id === following;
          return `<tr><td>${no}</td><td>${esc(ageOf(r))}</td><td>${esc(r.sex ?? '–')}</td><td><button type="button" class="follow-btn" data-follow="${esc(r.id)}" aria-pressed="${on}" aria-label="${no} ${on ? '따라가는 중' : '따라가기'}">${on ? '따라가는 중' : '따라가기'}</button></td></tr>`;
        }).join('')}</tbody></table></div>` : ''}`;
    const people = box.querySelector('.people');
    if (people) people.scrollTop = scroll;
  }

  function accessHtml() {
    const sc = scenario();
    if (!sc) return '';
    const model = sc.engine.model, blindM = sc.reviewer.criteria.blind_m;      // 계산 엔진의 설치 전 값
    let n = 0, blind = 0, sum = 0;
    for (let i = 0; i < model.n; i++) {
      if (!model.residents[i].model) continue;
      n++; sum += model.h0[i] + model.g0[i];
      if (model.h0[i] > blindM || model.g0[i] > blindM) blind++;
    }
    return `<div class="sec" id="access-card">${band('대여소 접근성')}
      <div class="stats stats-2">${num(`${fmt(blindM)}m 넘게 걷는 주민`, fmt(blind), '명')}${num('대여소까지 평균', fmt(n ? sum / (2 * n) : 0), 'm')}</div></div>`;
  }

  function wire(section) {
    section.addEventListener('click', e => {
      const mode = e.target.closest('[data-mode]'), person = e.target.closest('[data-follow]');
      if (mode) {
        openMode = openMode === mode.dataset.mode ? null : mode.dataset.mode;
        if (following) follow(null);
        drawModes(section);
        section.querySelector(`[data-mode="${mode.dataset.mode}"]`)?.focus({ preventScroll: true });
      } else if (person) {
        const id = person.dataset.follow;
        follow(following === id ? null : id);
        section.querySelector(`[data-follow="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
      }
    });
    installChartTips(section);
    wired = section;
  }

  return {
    id: 'overview', title: '구 현황', order: 30,
    render(section, ctx, reason) {
      if (wired !== section) wire(section);
      if (touches(reason, ['following']) && reason) {
        following = ctx.following ?? null;
        if (section.querySelector('#modes')) drawModes(section);
      }
      if (!touches(reason, ['district'])) return;
      const d = district = ctx.district;
      openMode = null; following = null;
      if (!d.ready) {
        section.innerHTML = `<div class="sec">${band(`${d.name} · 자료 연결 준비 중`)}
          <p>아직 경계 지도만 준비되어 있습니다. 주민 · 기존 대여소 · 설치 후보지 자료가 연결되면 다른 자치구와 같은 화면이 열립니다.</p></div>`;
        return;
      }
      const cat = {};
      for (const c of d.candidates) { const k = c.category || '기타'; cat[k] = (cat[k] ?? 0) + 1; }
      const cats = Object.entries(cat).sort((a, b) => b[1] - a[1]);
      const catMax = Math.max(1, ...cats.map(([, v]) => v));
      section.innerHTML = `
        <div class="sec">${band(d.name)}
          <div class="stats">${num('가상 주민', fmt(d.residents.length), '명')}${num('기존 대여소', fmt(d.stations.length), '곳')}${num('설치 후보지', fmt(d.candidates.length), '곳')}</div>
          <p class="sec-note">${d.sample ? '견본 자료라 수치는 실제와 다릅니다.' : `가상 주민은 만 13세 이상 ${fmt(d.population?.population_13_plus ?? 0)}명을 대표해요.`}</p>
        </div>
        <div class="sec">${band('평소 이동수단')}<div id="modes"></div></div>
        ${accessHtml()}
        <div class="sec">${band('설치 후보지 유형')}
          <div class="hbars">${cats.map(([k, v]) => `<div class="hbar"><span>${esc(CATEGORY_LABEL[k] ?? k)}</span><b>${fmt(v)}곳</b><span class="hbar-track"><i style="width:${100 * v / catMax}%"></i></span></div>`).join('')}</div>
        </div>`;
      drawModes(section);
    },
  };
}
