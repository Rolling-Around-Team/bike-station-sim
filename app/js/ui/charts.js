// 작은 SVG 차트 도구. 외부 라이브러리 없이 그린다.
// 원칙: 얇은 막대, 값은 막대 옆에 직접 표기, 색만으로 구분하지 않기(부호·이름을 글자로 적는다), 표로 보기 제공.
import { esc, fmt, fmtFine } from './panels.js';

const INK = '#16211d', INK2 = '#47544f', GRID = '#e3e8e4';
// 워터폴의 색: 더하는 것(파랑) · 빼는 것(황토) · 합계(초록, 0 아래면 빨강). 색만으로 읽지 않게 번호와 부호를 글자로 같이 적는다.
export const TONE = { gain: '#2a78d6', loss: '#b58900', totalPos: '#15734f', totalNeg: '#c0392b' };

const svg = (w, h, body, label) => `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}" preserveAspectRatio="xMidYMid meet">${body}</svg>`;
const tip = text => ` data-tip="${esc(text)}"`;

// 떠 있는 말풍선 하나를 여러 차트가 같이 쓴다
let tipBox = null;
export function installChartTips(root) {
  if (!tipBox) {
    tipBox = document.createElement('div');
    tipBox.className = 'chart-tip';
    tipBox.hidden = true;
    document.body.appendChild(tipBox);
  }
  const show = e => {
    const el = e.target.closest?.('[data-tip]');
    if (!el || !root.contains(el)) { tipBox.hidden = true; return; }
    tipBox.textContent = el.dataset.tip;
    tipBox.hidden = false;
    const x = Math.min(window.innerWidth - tipBox.offsetWidth - 8, Math.max(8, e.clientX + 12));
    const y = Math.max(8, e.clientY - tipBox.offsetHeight - 10);
    tipBox.style.transform = `translate(${x}px, ${y}px)`;
  };
  root.addEventListener('pointermove', show);
  root.addEventListener('pointerdown', show);
  root.addEventListener('pointerleave', () => { tipBox.hidden = true; });
}

/**
 * 워터폴: steps = [{no, label, value, kind: 'gain' | 'loss' | 'total', final}]
 * gain·loss는 앞 단계의 누계에서 이어지고, total은 0에서 누계까지 그린다(value는 쓰지 않는다).
 * 막대 위에는 부호가 붙은 값(+ − =)을, 아래에는 번호와 이름을 적는다. final인 합계가 0 아래면 굵은 빨강으로 그린다.
 * 단위(unit)는 막대의 설명 상자에만 쓴다. 그림 밖의 카드 제목이 단위를 적는다.
 */
export function waterfallChart(steps, { unit = 't', title = '', compact = false } = {}) {
  // compact: 좁은 화면용. 그림 폭을 줄여 글자가 실제 크기에 가깝게 보이게 한다.
  // 넓은 화면의 그림은 낮게 그린다(옆 패널의 첫 화면에 그래프와 표가 스크롤 없이 다 들어오게).
  const lines = Math.max(...steps.map(s => s.label.split('\n').length));
  const W = compact ? 336 : 480, top = 16, bottom = 20 + lines * 12, H = (compact ? 170 : 122) + bottom, left = compact ? 36 : 44, right = compact ? 6 : 12;
  let running = 0;
  const bars = steps.map(s => {
    if (s.kind === 'total') return { ...s, from: 0, to: running };
    const from = running;
    running += s.value;
    return { ...s, from, to: running };
  });
  const values = bars.flatMap(b => [b.from, b.to]).concat(0);
  let lo = Math.min(...values), hi = Math.max(...values);
  if (hi - lo < 1e-9) { hi = lo + 1; }
  const pad = (hi - lo) * 0.16;
  lo -= lo < 0 ? pad * 1.5 : 0; hi += pad;                       // 0 아래 합계의 값 라벨은 막대 밑에 적으므로 아래 여백을 더 둔다(번호 줄과 붙지 않게)
  const y = v => top + (hi - v) / (hi - lo) * (H - top - bottom);
  const slot = (W - left - right) / bars.length, bw = Math.min(58, slot * 0.6);
  // 눈금선은 막대가 닿는 범위 안에만 긋는다. 맨 위·맨 아래 여백은 값 라벨이 놓이는 자리다.
  const all = niceTicks(lo, hi, 4), digits = tickDigits(all);
  const dataLo = Math.min(...values), dataHi = Math.max(...values);
  const ticks = all.filter(t => t === 0 || (t >= dataLo && t <= dataHi));
  const zeroY = y(0);
  const crossesZero = at => zeroY >= at - 12 && zeroY <= at + 3;   // 기준선(0)이 라벨 글자를 가로지르는가
  let out = '';
  for (const t of ticks) out += `<line x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" stroke="${t === 0 ? '#75817c' : GRID}" stroke-width="${t === 0 ? 1.2 : 1}"/><text x="${left - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="${INK2}">${tickText(t, digits)}</text>`;
  bars.forEach((b, i) => {
    const cx = left + slot * (i + 0.5), x0 = cx - bw / 2;
    const y0 = y(Math.max(b.from, b.to)), y1 = y(Math.min(b.from, b.to));
    const isTotal = b.kind === 'total', shown = isTotal ? b.to : b.value, deficit = isTotal && b.to < 0;
    const color = isTotal ? (deficit ? TONE.totalNeg : TONE.totalPos) : b.kind === 'gain' ? TONE.gain : TONE.loss;
    const sign = isTotal ? '=' : b.kind === 'gain' ? '+' : '−';
    const amount = fmtFine(Math.abs(shown), 1);
    const text = `${sign} ${isTotal && shown < 0 && /[1-9]/.test(amount) ? '−' : ''}${amount}`;
    // 값 라벨은 막대 위에 적는다. 0 아래 합계는 막대 끝(아래)에, 0 바로 밑에서 시작하는 막대는 기준선과 겹치지 않게 아래에 적는다.
    const above = y0 - 6, below = y1 + 15;
    const labelY = deficit || (!isTotal && crossesZero(above) && !crossesZero(below)) ? below : above;
    out += `<rect x="${x0}" y="${y0}" width="${bw}" height="${Math.max(2, y1 - y0)}" rx="4" fill="${color}"${isTotal && !b.final ? ' fill-opacity="0.72"' : ''}${tip(`${b.no ?? ''} ${b.label.replace(/\n/g, ' ')}: ${sign === '−' || shown < 0 ? '−' : ''}${fmt(Math.abs(shown), 2)} ${unit}`)}/>`;
    out += `<text x="${cx}" y="${labelY}" text-anchor="middle" font-size="${b.final ? 14 : 12.5}" font-weight="${b.final ? 750 : 650}" fill="${deficit ? TONE.totalNeg : INK}" stroke="#fff" stroke-width="3.5" stroke-linejoin="round" paint-order="stroke">${esc(text)}</text>`;
    if (i < bars.length - 1) out += `<line x1="${x0 + bw}" x2="${cx + slot - bw / 2}" y1="${y(b.to)}" y2="${y(b.to)}" stroke="#aab3ae" stroke-width="1" stroke-dasharray="2 2"/>`;
    const names = b.label.split('\n');
    out += `<text x="${cx}" y="${H - bottom + 15}" text-anchor="middle" font-size="12" font-weight="750" fill="${color}">${esc(b.no ?? '')}</text>`;
    names.forEach((line, k) => { out += `<text x="${cx}" y="${H - bottom + 28 + k * 12}" text-anchor="middle" font-size="11" fill="${INK2}">${esc(line)}</text>`; });
  });
  return svg(W, H, out, title || '순감축 워터폴');
}

/**
 * 손익분기: 자가용 대체 비중(인km 기준)에 따른 증분 통행 1건당 순감축.
 * lines = [{label, slope, intercept, dashed}], markers = [{x, label, color}], breakeven = [{x, label}]
 */
export function breakevenChart({ lines, markers, breakeven, xMax = 60, compact = false }) {
  const W = compact ? 350 : 520, H = compact ? 250 : 250, left = compact ? 38 : 46, right = compact ? 10 : 14, top = 16, bottom = compact ? 48 : 40;
  const ys = lines.flatMap(l => [l.intercept, l.intercept + l.slope * xMax]).concat(0);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = (hi - lo) * 0.08 || 1;
  lo -= pad; hi += pad;
  const x = v => left + v / xMax * (W - left - right);
  const y = v => top + (hi - v) / (hi - lo) * (H - top - bottom);
  let out = '';
  const yTicks = niceTicks(lo, hi, 5), yDigits = tickDigits(yTicks);
  for (const t of yTicks) out += `<line x1="${left}" x2="${W - right}" y1="${y(t)}" y2="${y(t)}" stroke="${t === 0 ? '#75817c' : GRID}" stroke-width="${t === 0 ? 1.2 : 1}"/><text x="${left - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="${INK2}">${tickText(t, yDigits)}</text>`;
  for (let t = 0; t <= xMax; t += 10) out += `<text x="${x(t)}" y="${H - bottom + 15}" text-anchor="middle" font-size="11" fill="${INK2}">${t}</text>`;
  for (const m of markers) {
    if (m.x > xMax) continue;
    out += `<line x1="${x(m.x)}" x2="${x(m.x)}" y1="${top}" y2="${H - bottom}" stroke="${m.color}" stroke-width="1.4" stroke-dasharray="3 3"/>`;
    const anchor = m.x > xMax * 0.72 ? 'end' : 'start', dx = anchor === 'end' ? -5 : 5;
    out += `<text x="${x(m.x) + dx}" y="${top + 11 + (m.row ?? 0) * 26}" text-anchor="${anchor}" font-size="11.5" font-weight="650" fill="${INK}">${esc(m.label)}</text><text x="${x(m.x) + dx}" y="${top + 24 + (m.row ?? 0) * 26}" text-anchor="${anchor}" font-size="11" fill="${INK2}">${fmt(m.x, 1)}%</text>`;
  }
  for (const l of lines) {
    out += `<line x1="${x(0)}" y1="${y(l.intercept)}" x2="${x(xMax)}" y2="${y(l.intercept + l.slope * xMax)}" stroke="${INK}" stroke-width="2"${l.dashed ? ' stroke-dasharray="7 4"' : ''}/>`;
    for (const m of markers) {
      if (m.x > xMax) continue;
      const v = l.intercept + l.slope * m.x;
      out += `<circle cx="${x(m.x)}" cy="${y(v)}" r="4.5" fill="${m.color}" stroke="#fff" stroke-width="1.6"${tip(`${m.label} ${fmt(m.x, 1)}% · ${l.label}: 1건당 ${v < 0 ? '−' : ''}${fmt(Math.abs(v), 1)} g`)}/>`;
    }
  }
  for (const b of breakeven) {
    if (!(b.x > 0 && b.x <= xMax)) continue;
    out += `<circle cx="${x(b.x)}" cy="${y(0)}" r="4.5" fill="#fff" stroke="${INK}" stroke-width="1.8"${tip(`${b.label}: 자가용 대체 비중 ${fmt(b.x, 1)}%에서 순감축 0`)}/>`;
    const text = `${compact ? (b.short ?? b.label) : b.label} ${fmt(b.x, 1)}%`, tw = textWidth(text, 11) + 10;       // 선이 글자를 지나가지 않게 바탕을 깐다
    out += `<rect x="${x(b.x) + 3}" y="${y(0) + 6}" width="${tw}" height="15" rx="3" fill="#ffffff" fill-opacity="0.94"/><text x="${x(b.x) + 7}" y="${y(0) + 17}" font-size="11" fill="${INK}">${esc(text)}</text>`;
  }
  out += `<text x="${(left + W - right) / 2}" y="${H - 6}" text-anchor="middle" font-size="11.5" fill="${INK2}">${compact ? '승용차를 대체한 비중(인km 기준, %)' : '늘어난 따릉이 통행 가운데 승용차를 대체한 비중(인km 기준, %)'}</text>`;
  out += `<text x="${left - 38}" y="11" font-size="11" fill="${INK2}">g/건</text>`;
  return svg(W, H, out, '자가용 대체 비중과 손익분기');
}

// 대안별 확률 막대(설치 전·후)
export function probabilityBars(labels, before, after, colors) {
  const max = Math.max(0.05, ...before, ...after);
  return `<div class="pbars">${labels.map((label, i) => `
    <div class="pbar-row"${tip(`${label}: 설치 전 ${fmt(before[i] * 100, 2)}% → 설치 후 ${fmt(after[i] * 100, 2)}%`)}>
      <span class="pbar-label">${esc(label)}</span>
      <span class="pbar-track"><i style="width:${before[i] / max * 100}%;background:${colors[i]};opacity:.45"></i><i style="width:${after[i] / max * 100}%;background:${colors[i]}"></i></span>
      <span class="pbar-value">${fmt(before[i] * 100, 1)} → <b>${fmt(after[i] * 100, 1)}</b>%</span>
    </div>`).join('')}</div>`;
}

// 구간 막대: 점 추정과 95% 구간
export function intervalBar(value, lo, hi, { min = null, max = null } = {}) {
  const a = Math.min(min ?? Math.min(lo, value, 0), 0), b = Math.max(max ?? Math.max(hi, value, 0), 1e-9);
  const span = b - a || 1, px = v => (v - a) / span * 100;
  return `<span class="ci" role="img" aria-label="95% 구간"><i class="ci-zero" style="left:${px(0)}%"></i><i class="ci-range" style="left:${px(lo)}%;width:${Math.max(0.8, px(hi) - px(lo))}%"></i><i class="ci-dot" style="left:${px(value)}%"></i></span>`;
}

// 글자 폭 어림: 한글·한자는 글자 크기만큼, 나머지는 그 0.58배
function textWidth(text, size) {
  let w = 0;
  for (const ch of text) w += ch.codePointAt(0) > 0x2e7f ? size : size * 0.58;
  return w;
}

// 눈금 글자: 눈금 간격이 1보다 작으면 소수 자리를 붙여, 서로 다른 눈금이 같은 숫자로 보이지 않게 한다
function tickDigits(ticks) {
  for (let d = 0; d < 3; d++) if (ticks.every(t => Math.abs(t - Number(t.toFixed(d))) < 1e-9)) return d;
  return 3;
}
const tickText = (t, digits) => `${t < 0 ? '−' : ''}${fmt(Math.abs(t), digits)}`;

function niceTicks(lo, hi, count) {
  const span = hi - lo, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => span / s <= count + 1) ?? raw;
  const ticks = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) ticks.push(Math.abs(t) < step * 1e-9 ? 0 : Number(t.toFixed(10)));
  if (lo < 0 && hi > 0 && !ticks.includes(0)) ticks.push(0);
  return ticks.sort((p, q) => p - q);
}
