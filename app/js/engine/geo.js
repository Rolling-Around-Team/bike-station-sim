// 거리 계산. 3·4·5편과 같은 규칙: WGS84 하버사인(지름 12,742,017.6 m), 소수 3자리 반올림(numpy와 같은 짝수 쪽 반올림).
export const EARTH_DIAMETER_M = 12742017.6;
const DEG = Math.PI / 180;      // numpy.radians와 같이 상수 하나를 곱한다

// 가장 가까운 정수로, 정확히 절반이면 짝수 쪽으로(numpy.rint)
export function rint(v) {
  const f = Math.floor(v), d = v - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return f % 2 === 0 ? f : f + 1;
}

// numpy.round(x, dec)와 같은 반올림
export function npRound(x, dec) {
  const scale = 10 ** dec;
  return rint(x * scale) / scale;
}

export function haversineM(lat, lon, lat2, lon2) {
  const a = lat * DEG, b = lon * DEG, c = lat2 * DEG, d = lon2 * DEG;
  const s1 = Math.sin((c - a) / 2), s2 = Math.sin((d - b) / 2);
  const h = Math.min(1, Math.max(0, s1 * s1 + Math.cos(a) * Math.cos(c) * (s2 * s2)));
  return npRound(EARTH_DIAMETER_M * Math.asin(Math.sqrt(h)), 3);
}

// points: [[lon, lat], ...], targets: [{lon, lat}, ...] → 행 우선 Float64Array(points × targets)
export function distanceMatrix(points, targets) {
  const out = new Float64Array(points.length * targets.length);
  let k = 0;
  for (const [lon, lat] of points) for (const t of targets) out[k++] = haversineM(lat, lon, t.lat, t.lon);
  return out;
}

// numpy의 1차원 합과 같은 순서(8개 누산기 pairwise). 큰 값의 합에서 파이썬과 마지막 자리까지 맞추려고 쓴다.
export function pairwiseSum(a, lo = 0, n = a.length) {
  if (n < 8) { let r = 0; for (let i = 0; i < n; i++) r += a[lo + i]; return r; }
  if (n <= 128) {
    const r = [a[lo], a[lo + 1], a[lo + 2], a[lo + 3], a[lo + 4], a[lo + 5], a[lo + 6], a[lo + 7]];
    let i = 8;
    for (; i < n - (n % 8); i += 8) for (let k = 0; k < 8; k++) r[k] += a[lo + i + k];
    let res = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
    for (; i < n; i++) res += a[lo + i];
    return res;
  }
  let half = Math.floor(n / 2);
  half -= half % 8;
  return pairwiseSum(a, lo, half) + pairwiseSum(a, lo + half, n - half);
}
