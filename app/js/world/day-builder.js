// 주민 100명의 평일 왕복 통행을 "하루 기록"으로 만든다.
// 형식은 레거시 3D 세계가 읽는 통행 기록과 같다(trips[].segments[]의 좌표·시각을 보간해 위치를 얻는다).
// 2D 지도도 같은 기록을 써서 두 화면의 주민 위치가 일치한다.
// 경로는 표시용(도로망 최단경로)이며 실제 이동 경로가 아니다.

// 모형 대안 → 3D 세계의 이동 표현
export const DISPLAY_MODE = {
  walk: 'walk', bike: 'private_bicycle', tt: 'shared_bicycle', car: 'car', bus: 'public_transport', rail: 'public_transport', taxi: 'car',
};
export const MODE_LABEL = {
  walk: '걷기', private_bicycle: '개인 자전거', shared_bicycle: '따릉이', car: '승용차', public_transport: '대중교통', stationary: '머무는 중',
};
const WALK_M_PER_MIN = 62.5;      // 접근 도보: 4.5km/h, 우회 1.2 → 직선 1m당 0.016분(4편 정책과 같은 값)
const BIKE_KMH = 12.6;
const BIKE_CIRCUITY = 1.2;
const RENT_WAIT_MIN = 0.5;        // 대여소에서 자전거를 빌려 올라타기까지(표시용)
const DOCK_PUSH_M = 5;            // 반납 직전에 내려서 끌고 가는 거리(표시용)
const PUSH_M_PER_MIN = 75;        // 3D 세계(living-state.js)가 끌고 가는 구간에 쓰는 속도와 같은 값

export const toMinutes = hhmm => {
  const [h, m] = String(hhmm).split(':').map(Number);
  return h * 60 + m;
};
export const formatClock = minutes => {
  const total = Math.max(0, Math.min(1439.999, minutes));
  const h = Math.floor(total / 60), m = Math.floor(total % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

// 평면 근사 거리(m). 표시용 보간에만 쓴다(모형 계산의 거리는 engine/geo.js의 하버사인).
const KX = 88160, KY = 111320;
const flat = ([lon, lat]) => [(lon - 126.83) * KX, (37.565 - lat) * KY];
const dist = (a, b) => { const p = flat(a), q = flat(b); return Math.hypot(p[0] - q[0], p[1] - q[1]); };
const lineLength = coords => { let s = 0; for (let i = 1; i < coords.length; i++) s += dist(coords[i - 1], coords[i]); return s; };

function pointAlong(coords, fraction) {
  if (coords.length < 2) return coords[0];
  const lengths = [0];
  for (let i = 1; i < coords.length; i++) lengths.push(lengths[i - 1] + dist(coords[i - 1], coords[i]));
  const target = Math.max(0, Math.min(1, fraction)) * lengths[lengths.length - 1];
  let i = lengths.findIndex(d => d >= target);
  if (i < 1) return coords[0];
  const span = lengths[i] - lengths[i - 1] || 1;
  const r = (target - lengths[i - 1]) / span;
  return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * r, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * r];
}

// 선의 앞쪽 fraction(0~1)만 남긴다
function cutLine(coords, fraction) {
  const total = lineLength(coords), target = Math.max(0, Math.min(1, fraction)) * total;
  const out = [coords[0]]; let run = 0;
  for (let i = 1; i < coords.length; i++) {
    const step = dist(coords[i - 1], coords[i]);
    if (run + step >= target) { const r = step ? (target - run) / step : 0; out.push([coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * r, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * r]); return out; }
    out.push(coords[i]); run += step;
  }
  return out;
}

const nearestIndex = (coords, point) => {
  let best = 0, bestD = Infinity;
  coords.forEach((c, i) => { const d = dist(c, point); if (d < bestD) { bestD = d; best = i; } });
  return best;
};

function segment(mode, start, minutes, coordinates, extra = {}) {
  return {
    mode, start_time: start, end_time: start + minutes, minutes, wait_minutes: 0, snap_distances_m: [0, 0],
    geometry: { type: 'LineString', coordinates }, ...extra,
  };
}

export function purposeKey(resident) {
  if (resident.purpose === 'commute_transfer') return resident.place_category === '학교' ? 'school' : 'work';
  if (resident.purpose === 'leisure') return 9;       // 여가
  return 8;                                           // 쇼핑·용무
}

// 따릉이 이용 통행: 집 → (도보) → 대여소 A에서 대여 → (자전거, 기본 경로를 따라) → 대여소 B에 반납 → (도보) → 목적지
// 출발·도착 시각은 평소 통행과 같게 둔다(세 구간의 시간을 같은 비율로 맞춘다). 집·목적지에 머무는 시간이 입지안과 무관하게 같아야
// 미리 계산해 둔 실내 기록(집 안·직장 안의 활동)을 어느 입지안에서나 그대로 쓸 수 있다. 화면의 이동 시간은 표시용이다.
//
// 자전거 구간의 연출(3D 세계의 기록 형식 그대로): 대여소에서 잠깐 자전거를 잡고 서 있다가(wait_minutes) 올라타 달리고,
// 반납 대여소 몇 미터 앞에서 내려 끌고 가(connector_geometries[1]) 세운다. 2D 지도도 같은 규칙으로 위치를 잡는다.
function sharedBikeSegments(start, coords, from, to, totalMinutes) {
  const ia = nearestIndex(coords, [from.lon, from.lat]);
  const ib = nearestIndex(coords, [to.lon, to.lat]);
  // 경로의 안쪽 점만 쓴다(양 끝은 집·목적지라서, 넣으면 자전거가 집 앞까지 들어갔다 나온다). 경로 자료가 없으면 대여소 사이 직선이다.
  const lo = Math.max(1, Math.min(ia, ib)), hi = Math.min(coords.length - 2, Math.max(ia, ib));
  const inner = lo <= hi ? coords.slice(lo, hi + 1) : [];
  const middle = ia <= ib ? inner : inner.reverse();
  const path = [[from.lon, from.lat], ...middle, [to.lon, to.lat]];
  const access = [coords[0], [from.lon, from.lat]];
  const egress = [[to.lon, to.lat], coords[coords.length - 1]];
  const raw = [Math.max(0.3, lineLength(access) / WALK_M_PER_MIN), Math.max(1, lineLength(path) / 1000 * BIKE_CIRCUITY / BIKE_KMH * 60), Math.max(0.3, lineLength(egress) / WALK_M_PER_MIN)];
  const scale = totalMinutes / (raw[0] + raw[1] + raw[2]);
  const tAccess = raw[0] * scale, tRide = raw[1] * scale, tEgress = totalMinutes - tAccess - tRide;
  // 대여·반납 연출에 쓸 시간과 거리. 구간이 아주 짧으면 생략한다.
  const length = lineLength(path);
  const wait = Math.min(RENT_WAIT_MIN, tRide * 0.15);
  const push = length > DOCK_PUSH_M * 4 && tRide - wait > DOCK_PUSH_M / PUSH_M_PER_MIN * 3 ? DOCK_PUSH_M : 0;
  const ride = push ? cutLine(path, 1 - push / length) : path;
  const extra = { pickup_station: from.id, return_station: to.id, wait_minutes: wait, snap_distances_m: [0, push] };
  if (push) extra.connector_geometries = [null, { type: 'LineString', coordinates: [ride[ride.length - 1], path[path.length - 1]] }];
  return [
    segment('walk', start, tAccess, access, { network_mode: 'estimated_access_walk' }),
    segment('shared_bicycle', start + tAccess, tRide, ride, extra),
    segment('walk', start + tAccess + tRide, tEgress, egress, { network_mode: 'estimated_access_walk' }),
  ];
}

// 한 구간 안에서의 위치와 모습. 3D 세계(living-state.js)의 규칙과 같다: 끌고 가기(before) → 기다림(wait) → 주행 → 끌고 가기(after).
function segmentState(seg, time) {
  const before = (seg.snap_distances_m?.[0] ?? 0) / PUSH_M_PER_MIN, after = (seg.snap_distances_m?.[1] ?? 0) / PUSH_M_PER_MIN, wait = seg.wait_minutes ?? 0;
  const elapsed = time - seg.start_time, ride = Math.max(0.001, seg.minutes - before - after - wait);
  const coords = seg.geometry.coordinates;
  if (elapsed < before && seg.connector_geometries?.[0]) return { coordinate: pointAlong(seg.connector_geometries[0].coordinates, elapsed / before), mode: 'walk', phase: 'push' };
  if (elapsed < before + wait) return { coordinate: coords[0], mode: seg.mode, phase: 'rent' };
  if (elapsed > before + wait + ride && seg.connector_geometries?.[1]) return { coordinate: pointAlong(seg.connector_geometries[1].coordinates, (elapsed - before - wait - ride) / (after || 1)), mode: 'walk', phase: 'push' };
  return { coordinate: pointAlong(coords, (elapsed - before - wait) / ride), mode: seg.mode, phase: 'move' };
}

/**
 * 하루 기록을 만든다.
 * @param district  loadDistrict()의 결과
 * @param options.sharedBikeRiders  Map(주민 id → {home: 대여소, place: 대여소}). 이 주민은 따릉이로 이동한다.
 * @param options.stations  3D에 세울 대여소 목록 [{id, name, lon, lat, isNew}]
 */
export function buildDay(district, { sharedBikeRiders = new Map(), stations = [], label = 'asis' } = {}) {
  const trips = [], events = [];
  for (const r of district.residents) {
    const route = district.routes[r.id];
    const out = [r.home, ...(route?.path ?? []), r.place];
    const back = [...out].reverse();
    const alt = r.base_alt ?? 'car';                               // 수단 고정 주민(트럭·기타)은 차량으로 표시
    const minutes = Math.max(1, r.travel_min?.[alt] ?? r.travel_min?.car ?? 10);
    const rider = sharedBikeRiders.get(r.id);
    const legs = [
      { id: 'd0_out', start: toMinutes(r.depart), coords: out, origin: r.home, destination: r.place, purpose: purposeKey(r), from: rider?.home, to: rider?.place },
      { id: 'd0_back', start: toMinutes(r.return_depart), coords: back, origin: r.place, destination: r.home, purpose: 'home', from: rider?.place, to: rider?.home },
    ];
    for (const leg of legs) {
      const segments = rider
        ? sharedBikeSegments(leg.start, leg.coords, leg.from, leg.to, minutes)
        : [segment(DISPLAY_MODE[alt] ?? 'car', leg.start, minutes, leg.coords)];
      const arrival = leg.start + minutes;                       // 수단과 무관하게 같은 도착 시각
      segments[segments.length - 1].end_time = arrival;
      if (rider) {
        const ride = segments[1];
        events.push({ event: 'pickup_success', uuid: r.uuid, resident_id: r.id, trip_id: leg.id, station_id: leg.from.id, station: leg.from.id, time_minutes: ride.start_time },
          { event: 'shared_return', uuid: r.uuid, resident_id: r.id, trip_id: leg.id, station_id: leg.to.id, station: leg.to.id, time_minutes: ride.end_time });
      }
      trips.push({
        uuid: r.uuid, resident_id: r.id, trip_id: leg.id, purpose: leg.purpose,
        origin: leg.origin, destination: leg.destination, logical_origin: leg.origin, logical_destination: leg.destination,
        departure_time: leg.start, arrival_time: arrival, travel_minutes: arrival - leg.start,
        realized_main_mode: rider ? 'shared_bicycle' : (DISPLAY_MODE[alt] ?? 'car'), failed_pickup: false, segments,
      });
    }
  }
  const byResident = new Map();
  for (const t of trips) {
    if (!byResident.has(t.resident_id)) byResident.set(t.resident_id, []);
    byResident.get(t.resident_id).push(t);
  }
  return {
    label,
    trips,
    events: events.sort((a, b) => a.time_minutes - b.time_minutes).map((e, i) => ({ ...e, event_index: i })),
    stations: stations.map(s => ({ station_id: s.id, name: s.name, lon: s.lon, lat: s.lat, is_new: Boolean(s.isNew) })),
    byResident,
    riders: new Set(sharedBikeRiders.keys()),
  };
}

// 한 시각의 주민 상태. 3D 세계의 계산(living-state.js)과 같은 규칙: 통행 중이면 구간 좌표를 길이 비율로 보간한다.
export function residentAt(day, resident, time) {
  const trips = day.byResident.get(resident.id) ?? [];
  for (const trip of trips) {
    if (trip.departure_time <= time && trip.arrival_time > time) {
      const seg = trip.segments.find(s => s.start_time <= time && s.end_time > time) ?? trip.segments[trip.segments.length - 1];
      const at = segmentState(seg, time);
      // bike: 따릉이 구간 안(빌리는 중·주행·끌고 가기), phase: move | rent | push
      return { coordinate: at.coordinate, mode: at.mode, phase: at.phase, bike: seg.mode === 'shared_bicycle', moving: true, trip, segment: seg };
    }
  }
  const done = trips.filter(t => t.arrival_time <= time);
  const last = done[done.length - 1];
  return { coordinate: last ? last.destination : resident.home, mode: 'stationary', moving: false, atHome: !last || last.trip_id === 'd0_back', trip: last ?? null };
}

// 한 시각의 대여소별 자전거 수(표시용). 대여하면 한 대 줄고 반납하면 한 대 는다.
export function stationInventory(day, time, baseOf) {
  const counts = {};
  for (const s of day.stations) counts[String(s.station_id)] = baseOf(s);
  for (const e of day.events) {
    if (e.time_minutes > time) break;
    const id = String(e.station_id);
    if (!(id in counts)) continue;
    counts[id] = Math.max(0, counts[id] + (e.event === 'pickup_success' ? -1 : e.event === 'shared_return' ? 1 : 0));
  }
  return counts;
}

// 실내 기록을 만들 때 쓰는 장소 표기. 지하철역·버스정류장은 거기서 대중교통으로 갈아타 구 밖으로 나가는 지점이라 실내를 꾸미지 않는다.
export function placeRecord(resident) {
  const gateway = ['지하철역', '버스정류장'].includes(resident.place_category);
  return { source_place_id: null, source_name: resident.place_name ?? null, source_category: gateway ? 'external_transit_gateway' : (resident.place_category ?? null), facility_coordinate: resident.place };
}

// 하루 기록의 "머무는 시간표" 지문. 주민별 집·목적지와 출발·도착 시각만으로 만든다(수단·경로·대여소와 무관).
// 미리 계산한 실내 기록이 지금 자료와 같은 시간표에서 나온 것인지 확인하는 데 쓴다.
export function daySignature(day) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const eat = text => { for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 + c, 2246822519) ^ (h2 >>> 13); } };
  const rows = day.trips.map(t => [t.resident_id, t.uuid, t.trip_id, String(t.purpose), t.origin.join(','), t.destination.join(','), t.departure_time.toFixed(4), t.arrival_time.toFixed(4)].join('|')).sort();
  for (const row of rows) eat(row + '\n');
  return `${rows.length}:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function movingCount(day, residents, time) {
  let n = 0;
  for (const r of residents) if (residentAt(day, r, time).moving) n++;
  return n;
}

export function dayRange(day) {
  let first = Infinity, last = 0;
  for (const t of day.trips) { first = Math.min(first, t.departure_time); last = Math.max(last, t.arrival_time); }
  return { first: Number.isFinite(first) ? first : 360, last: last || 1320 };
}
