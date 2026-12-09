// 핀 심사 결과를 그리는 부품: O · △ · X 배지, 세 판정 한 줄 요약, 정책조정의 최종 권고, 에이전트별 심사 카드.
// 판정과 문장은 engine/review.js가 만든 것을 그대로 옮긴다(여기서는 수치를 새로 만들지 않는다).
import { esc, fmt } from './panels.js';
import { tons } from './shared.js';
import { AGENTS, ADVOCATES } from '../engine/negotiation.js';

const TONE = { O: 'o', '△': 't', X: 'x' };
const WORD = { O: '추천', '△': '조건부', X: '비추천' };
// 정책조정의 최종 권고를 지도 핀의 작은 배지로 줄일 때 쓰는 글자
export const DECISION_MARK = { recommend: { mark: 'O', tone: 'o' }, adjust: { mark: '△', tone: 't' }, reconsider: { mark: 'X', tone: 'x' } };

/** 판정 배지. 색만으로 읽지 않게 글자(O · △ · X)와 낱말(추천 · 조건부 · 비추천)을 같이 적는다. */
export const markBadge = (mark, { word = true } = {}) =>
  `<span class="mark mark-${TONE[mark] ?? 't'}"><b>${esc(mark)}</b>${word ? `<small>${WORD[mark] ?? ''}</small>` : ''}</span>`;

/** 세 판정을 한 줄로: 탄 O · 복 △ · 예 X */
export function marksInline(marks) {
  return `<span class="marks">${ADVOCATES.map(k => {
    const a = AGENTS[k], m = marks[k];
    return `<span class="mk mark-${TONE[m] ?? 't'}" title="${esc(a.name)} ${WORD[m] ?? ''}"><i style="background:${a.color};color:${a.ink}">${esc(a.initial)}</i><b>${esc(m)}</b></span>`;
  }).join('')}</span>`;
}

/** 세 판정을 낱말로: 탄소 O · 복지 △ · 예산 X (핀 카드에 쓴다) */
const SHORT_NAME = { carbon: '탄소', welfare: '복지', budget: '예산' };
export function marksWords(marks) {
  return `<span class="marks marks-words">${ADVOCATES.map(k => {
    const a = AGENTS[k], m = marks[k];
    return `<span class="mk mark-${TONE[m] ?? 't'}" data-agent="${k}" data-mark="${esc(m)}" title="${esc(a.name)} ${WORD[m] ?? ''}"><i style="background:${a.color};color:${a.ink}">${SHORT_NAME[k]}</i><b>${esc(m)}</b></span>`;
  }).join('')}</span>`;
}

export const decisionBadge = mediator => `<span class="decision decision-${esc(mediator.key)}">${esc(mediator.label)}</span>`;

/**
 * 핀 하나의 핵심 근거 한 줄. 놓을 수 없는 자리 · 중복 투자면 그 사유를, 아니면 그 자리 한 곳의 계산값을 적는다.
 * @param criteria reviewer.criteria (중복 투자 기준 거리)
 */
export function pinWhy(review, criteria = {}) {
  const budget = review.verdicts.budget, f = budget.facts ?? {}, s = review.solo;
  if (budget.hard === 'zone') return '설치제한구역 안';
  if (budget.hard === 'duplicate') {
    const byStation = Number.isFinite(f.nearest_station_m) && f.nearest_station_m < (criteria.duplicate_m ?? Infinity);
    return byStation ? `기존 대여소와 ${fmt(f.nearest_station_m)}m · 중복 투자` : `다른 핀과 ${fmt(f.nearest_pin_m)}m · 중복 투자`;
  }
  if (!(s.trips > 0)) return '대여소가 가까워지는 표본 주민 없음';
  return `추가 이용 하루 ${fmt(s.trips_per_day, s.trips_per_day < 10 ? 1 : 0)}건 · 승용차 대체 ${fmt(s.car_share_pct, 1)}% · 전 과정 ${tons(s.lca_t)}`;
}

/** 핀 하나의 심사 카드 네 장(탄소감축 · 교통복지 · 예산효율 · 정책조정) */
export function reviewCards(review) {
  const advocate = k => {
    const a = AGENTS[k], v = review.verdicts[k];
    return `<article class="rv rv-${TONE[v.mark] ?? 't'}" data-agent="${k}" style="--a:${a.color};--ai:${a.ink}">
      <header><span class="avatar" aria-hidden="true">${esc(a.initial)}</span><b>${esc(a.name)}</b>${markBadge(v.mark)}</header>
      <p>${esc(v.reason)}</p>
      ${v.warn && v.hard !== 'duplicate' ? `<span class="rv-warn">${esc(v.warn)}</span>` : ''}
    </article>`;
  };
  const m = review.mediator, a = AGENTS.mediator, alt = m.alternative;
  return `<div class="review-list">
    ${ADVOCATES.map(advocate).join('')}
    <article class="rv rv-final decision-${esc(m.key)}" data-agent="mediator" style="--a:${a.color};--ai:${a.ink}">
      <header><span class="avatar" aria-hidden="true">${esc(a.initial)}</span><b>${esc(a.name)}</b>${decisionBadge(m)}</header>
      <p>${esc(m.reason)}</p>
      ${alt ? `<div class="rv-alt"><span><b>대안 거점</b> ${esc(alt.label)} <small>· 약 ${Math.round(alt.dist_m)}m</small></span>${marksInline(alt.marks)}
        <span class="rv-alt-actions"><button type="button" class="ghost" data-alt-view>지도에서 보기</button><button type="button" class="ghost" data-alt-move>핀을 이 자리로 옮기기</button></span></div>` : ''}
    </article>
  </div>`;
}
