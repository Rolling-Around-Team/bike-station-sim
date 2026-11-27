// 주민 단위 부트스트랩: 표본 100명을 복원 추출로 다시 뽑아 합계를 1,000번 다시 내고, 2.5·97.5 백분위를 95% 구간으로 쓴다.
// 난수는 시드가 고정된 mulberry32라서 언제 실행해도 같은 구간이 나온다(파이썬 대조 스크립트도 같은 난수를 쓴다).
// 주의: 이 구간은 "대여소 위치를 그대로 두고 주민 표본만 달랐다면"의 변동이다.
//       입지를 이 표본에 맞춰 골랐기 때문에 생기는 낙관 편향은 담지 않는다.
import { pairwiseSum } from './geo.js';

export const BOOT_SEED = 20261221;
export const BOOT_REPS = 1000;

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cache = new Map();
// 재표집 번호표(reps × n). 같은 n이면 한 번만 만든다 → 어떤 대여소 집합을 비교해도 같은 재표집을 쓴다.
export function bootstrapIndices(n, reps = BOOT_REPS, seed = BOOT_SEED) {
  const key = `${n}|${reps}|${seed}`;
  if (!cache.has(key)) {
    const rnd = mulberry32(seed);
    const idx = new Int32Array(reps * n);
    for (let k = 0; k < idx.length; k++) idx[k] = Math.floor(rnd() * n);
    cache.set(key, idx);
  }
  return cache.get(key);
}

// numpy.percentile(기본 linear)과 같은 보간
export function percentile(sorted, q) {
  const pos = (sorted.length - 1) * q / 100;
  const lo = Math.floor(pos), hi = Math.min(sorted.length - 1, lo + 1), t = pos - lo;
  const a = sorted[lo], b = sorted[hi];
  return t >= 0.5 ? b - (b - a) * (1 - t) : a + (b - a) * t;
}

// values: 주민별 값(길이 n). scale: 합계에 곱할 배수(연간 환산 등)
export function bootstrapInterval(values, scale = 1, { reps = BOOT_REPS, seed = BOOT_SEED } = {}) {
  const n = values.length;
  const idx = bootstrapIndices(n, reps, seed);
  const sums = new Float64Array(reps);
  const row = new Float64Array(n);
  for (let b = 0; b < reps; b++) {
    const off = b * n;
    for (let j = 0; j < n; j++) row[j] = values[idx[off + j]];
    sums[b] = pairwiseSum(row) * scale;
  }
  const mean = pairwiseSum(sums) / reps;
  const sorted = Float64Array.from(sums).sort();
  return { p2_5: percentile(sorted, 2.5), p97_5: percentile(sorted, 97.5), mean };
}

// 두 합의 비율(예: 승용차 전환 후보 비중)의 구간. 분모가 0인 재표집은 0으로 둔다.
export function bootstrapRatioInterval(numer, denom, scale = 100, { reps = BOOT_REPS, seed = BOOT_SEED } = {}) {
  const n = numer.length;
  const idx = bootstrapIndices(n, reps, seed);
  const ratios = new Float64Array(reps);
  for (let b = 0; b < reps; b++) {
    let a = 0, d = 0;
    const off = b * n;
    for (let j = 0; j < n; j++) { const k = idx[off + j]; a += numer[k]; d += denom[k]; }
    ratios[b] = d > 0 ? scale * a / d : 0;
  }
  const sorted = Float64Array.from(ratios).sort();
  return { p2_5: percentile(sorted, 2.5), p97_5: percentile(sorted, 97.5) };
}
