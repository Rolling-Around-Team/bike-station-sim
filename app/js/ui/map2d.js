// 2D 지도(Leaflet). 첫 화면이고, 모바일과 3D 자산이 없는 자치구에서는 유일한 지도다.
// - 구 경계 바깥은 밝은 가리개로 덮어 구 안쪽만 또렷하게 보인다.
// - 후보 거점은 평소에는 감추고, "후보 거점 보기"를 켜거나 핀을 찍는 동안에만 그린다.
// - AI 맞춤 추천과 내 핀은 번호가 적힌 표식으로, 주민은 수단마다 그림이 다른 둥근 배지로 그린다.
// - 카메라는 두 가지로 움직인다: 한 자리로 다가가기(flyTo)와 구 전체 보기로 돌아가기(fit).
// - 타일 서버가 닿지 않아도 읽히도록 자체 바탕(주요 도로·수역·녹지·경계)을 타일 아래에 깔아 둔다.
import { residentAt, MODE_LABEL } from '../world/day-builder.js';
import { outerRings, createShapeIndex } from '../engine/shape.js';
import { CATEGORY_LABEL, residentWho } from './labels.js';

const L = globalThis.L;

export const MODE_COLOR = {
  walk: '#7a5cc7', private_bicycle: '#c98500', shared_bicycle: '#12996a', car: '#e2572b', public_transport: '#2a78d6', stationary: '#8b9096',
};
export const MAP_COLOR = { boundary: '#9aa7b4', dong: '#cfd8e1', station: '#8492a0', candidate: '#3d6f8f', pin: '#b0126f', recommend: '#1f4f43', road: '#dbe2e9', roadEdge: '#cbd4dd', water: '#d3dee9', green: '#e7ecec', mask: '#e9edf1' };
const COLOR = MAP_COLOR;
const MASK_OPACITY = 0.9;
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const latlng = ([lon, lat]) => [lat, lon];

// --- 주민 배지 ------------------------------------------------------------------------------------
// 색은 수단, 그림은 모습(걷기·자전거·승용차·버스·머무는 중)이다. 색만으로 구분하지 않는다.
const GLYPH = {
  walk: '<circle cx="12.4" cy="4.6" r="2.1" fill="#fff" stroke="none"/><path d="M12.2 7.6l-1 5.2 2.9 2.6.9 4.6M11.2 12.8l-2.6 6.8M8.2 11l3.6-2.6 2.5 2.8 2.6.9"/>',
  bicycle: '<circle cx="6.4" cy="15.6" r="3.6"/><circle cx="17.6" cy="15.6" r="3.6"/><path d="M6.4 15.6l3.8-7h5.2l2.2 7M10.2 8.6H8M12 15.6l3.4-7M15.4 8.6l-.5-2.2h2.2"/>',
  car: '<path d="M3.8 14.2l1.7-4.4a2.1 2.1 0 0 1 2-1.4h9a2.1 2.1 0 0 1 2 1.4l1.7 4.4v4h-2.3v-1.5H6.1v1.5H3.8z" fill="#fff" stroke="none"/><path d="M7 11.6h10" stroke="var(--res)" stroke-width="2.6"/><circle cx="7.4" cy="14.9" r="1" fill="var(--res)" stroke="none"/><circle cx="16.6" cy="14.9" r="1" fill="var(--res)" stroke="none"/>',
  transit: '<rect x="5" y="4.6" width="14" height="13.4" rx="2.6" fill="#fff" stroke="none"/><rect x="7" y="7" width="10" height="4.8" rx="1" fill="var(--res)" stroke="none"/><circle cx="8.6" cy="14.8" r="1.1" fill="var(--res)" stroke="none"/><circle cx="15.4" cy="14.8" r="1.1" fill="var(--res)" stroke="none"/><path d="M8 20v-1.6M16 20v-1.6"/>',
  stay: '<circle cx="12" cy="7.2" r="3" fill="#fff" stroke="none"/><path d="M6.6 20v-2.6a5.4 5.4 0 0 1 10.8 0V20z" fill="#fff" stroke="none"/>',
};
const GLYPH_OF = { walk: 'walk', shared_bicycle: 'bicycle', private_bicycle: 'bicycle', car: 'car', public_transport: 'transit', stationary: 'stay' };
/** 주민 배지의 HTML. 범례도 같은 그림을 쓴다. */
export function residentBadge(mode, { cls = '' } = {}) {
  const glyph = GLYPH[GLYPH_OF[mode] ?? 'stay'];
  return `<span class="res res--${mode} ${cls}" style="--res:${MODE_COLOR[mode] ?? MODE_COLOR.stationary}"><svg viewBox="0 0 24 24" aria-hidden="true">${glyph}</svg></span>`;
}

// --- 신규 대여소 · 내 핀 표식 ------------------------------------------------------------------------
const PIN_PATH = 'M15 39S28 24.6 28 14.4C28 7.1 22.2 1.5 15 1.5S2 7.1 2 14.4C2 24.6 15 39 15 39z';
/** 표식의 HTML. 범례도 같은 그림을 쓴다. station: {order, pin, badge, tone, selected} */
export function stationBadge(s) {
  if (s.pin) {
    return `<span class="pin${s.selected ? ' is-selected' : ''}"><svg viewBox="0 0 30 40" aria-hidden="true"><path d="${PIN_PATH}"/></svg><b>${esc(s.order)}</b>${s.badge ? `<i class="pin-badge mark-${esc(s.tone)}">${esc(s.badge)}</i>` : ''}</span>`;
  }
  return `<span class="site-dot${s.selected ? ' is-selected' : ''}"><b>${esc(s.order)}</b></span>`;
}

/**
 * @param handlers
 *   onSelectResident(id | null)      주민 아이콘을 눌렀을 때(말풍선을 닫으면 null)
 *   residentInfo(id) → html          주민 말풍선의 내용
 *   onMapClick(lon, lat)             핀을 찍는 동안 지도를 눌렀을 때
 *   onCandidateClick(candidate)      후보 거점을 눌렀을 때
 *   onPinMove(id, lon, lat)          내 핀을 끌어 옮겼을 때
 *   pinInfo(id) · siteInfo(id) → html
 *   onPopupAction(action, id)        말풍선 안의 단추(data-pop="…" data-id="…")
 *   onTilesUnavailable()             온라인 배경지도를 받지 못해 껐을 때
 *   onFollowEnd()                    주민을 따라가는 동안 지도를 손으로 밀었을 때
 *   overlays() → [{side: 'top' | 'bottom', box: {left, top, right, bottom}}]   지도 위에 얹힌 상자(구 전체 보기에서 피한다)
 */
export function createMap2D(container, district, handlers = {}) {
  const map = L.map(container, { preferCanvas: true, zoomSnap: 0.1, zoomDelta: 0.5, attributionControl: true, zoomControl: false });
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.attributionControl.setPosition('bottomleft');
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('© OpenStreetMap contributors (ODbL) · 서울특별시');
  const canvas = L.canvas({ padding: 0.3 });

  // --- 자체 바탕(타일 아래) --------------------------------------------------
  map.createPane('base');
  map.getPane('base').style.zIndex = 150;
  const baseRenderer = L.canvas({ pane: 'base', padding: 0.3 });
  const base = L.layerGroup().addTo(map);
  if (district.basemap) {
    const opt = { pane: 'base', renderer: baseRenderer, interactive: false };
    for (const ring of district.basemap.green) L.polygon(ring.map(latlng), { ...opt, stroke: false, fillColor: COLOR.green, fillOpacity: 1 }).addTo(base);
    for (const ring of district.basemap.water) L.polygon(ring.map(latlng), { ...opt, stroke: false, fillColor: COLOR.water, fillOpacity: 1 }).addTo(base);
    for (const road of district.basemap.roads) L.polyline(road.c.map(latlng), { ...opt, color: COLOR.roadEdge, weight: road.k === 'a' ? 4 : 2.4 }).addTo(base);
    for (const road of district.basemap.roads) L.polyline(road.c.map(latlng), { ...opt, color: COLOR.road, weight: road.k === 'a' ? 2.6 : 1.4 }).addTo(base);
  }

  // --- 온라인 타일(있으면 더 자세히, 없어도 동작) --------------------------------
  let tiles = null, tileErrors = 0, tileLoads = 0;
  function setTiles(on) {
    if (on && !tiles) {
      tiles = L.tileLayer(TILE_URL, { maxZoom: 19, opacity: 0.5 });
      tiles.on('tileload', () => { tileLoads += 1; });
      // 한 장도 받지 못한 채 실패만 이어지면(차단된 환경) 스스로 끄고 자체 바탕만 쓴다
      tiles.on('tileerror', () => { tileErrors += 1; if (!tileLoads && tileErrors >= 6) { setTiles(false); handlers.onTilesUnavailable?.(); } });
      tiles.addTo(map);
    } else if (!on && tiles) {
      tiles.remove();
      tiles = null;
    }
  }

  // --- 경계 · 행정동 · 바깥 가리개 ----------------------------------------------
  const boundaryLayer = L.geoJSON(district.boundary, { renderer: canvas, interactive: false, style: { color: COLOR.boundary, weight: 2, fill: false } }).addTo(map);
  if (district.dongs) {
    L.geoJSON(district.dongs, { renderer: canvas, interactive: false, style: { color: COLOR.dong, weight: 0.8, dashArray: '3 3', fill: false } }).addTo(map);
  }
  const bounds = boundaryLayer.getBounds();
  // 가리개: 아주 큰 네모에서 구 경계를 구멍으로 뚫는다. 타일과 자체 바탕 위, 경계선과 표식 아래에 놓인다.
  map.createPane('mask');
  map.getPane('mask').style.zIndex = 250;
  map.getPane('mask').style.pointerEvents = 'none';
  const holes = outerRings(district.boundary).map(ring => ring.map(latlng));
  if (holes.length) {
    const far = 3, s = bounds.getSouth() - far, n = bounds.getNorth() + far, w = bounds.getWest() - far, e = bounds.getEast() + far;
    L.polygon([[[s, w], [s, e], [n, e], [n, w]], ...holes], {
      pane: 'mask', renderer: L.canvas({ pane: 'mask', padding: 0.3 }), interactive: false, stroke: false, fillColor: COLOR.mask, fillOpacity: MASK_OPACITY, fillRule: 'evenodd',
    }).addTo(map);
  }
  // 구 전체가 한눈에 들어오는 화면(가운데 · 축척)을 지도를 움직이지 않고 계산한다.
  // 지도 위에 얹힌 상자(왼쪽 위 한 줄 띠, 아래쪽 범례 단추)가 구를 가리면 그쪽 여백을 늘려 다시 잡는다.
  const outline = outerRings(district.boundary), shape = createShapeIndex(district.boundary);
  function boundsView(pad) {
    const tl = L.point(pad.left, pad.top), br = L.point(pad.right, pad.bottom);
    const zoom = map.getBoundsZoom(bounds, false, tl.add(br));
    const sw = map.project(bounds.getSouthWest(), zoom), ne = map.project(bounds.getNorthEast(), zoom);
    return { zoom, center: map.unproject(sw.add(ne).divideBy(2).add(br.subtract(tl).divideBy(2)), zoom) };
  }
  function covered(box, view) {       // box: 지도 그릇 기준 픽셀 {left, top, right, bottom} · view: 견줄 화면 {center, zoom}
    const origin = map.project(view.center, view.zoom).subtract(map.getSize().divideBy(2));
    const inside = (x, y) => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    for (const ring of outline) {
      let prev = null;
      for (const [lon, lat] of ring) {
        const p = map.project([lat, lon], view.zoom).subtract(origin);
        if (inside(p.x, p.y)) return true;
        if (prev) {               // 꼭짓점 사이가 멀면 그 사이의 점도 본다
          const d = Math.hypot(p.x - prev.x, p.y - prev.y);
          if (d > 12) { const n = Math.min(40, Math.ceil(d / 8)); for (let k = 1; k < n; k++) if (inside(prev.x + (p.x - prev.x) * k / n, prev.y + (p.y - prev.y) * k / n)) return true; }
        }
        prev = p;
      }
    }
    const c = map.unproject(L.point((box.left + box.right) / 2, (box.top + box.bottom) / 2).add(origin), view.zoom);      // 상자가 통째로 구 안에 든 경우
    return shape.contains(c.lng, c.lat);
  }
  function homeView() {
    const pad = { left: 14, top: 14, right: 14, bottom: 14 };
    const first = boundsView(pad);
    let changed = false;
    for (const o of handlers.overlays?.() ?? []) {
      if (!covered(o.box, first)) continue;
      const need = (o.side === 'top' ? o.box.bottom : map.getSize().y - o.box.top) + 6;
      if (need > pad[o.side]) { pad[o.side] = need; changed = true; }
    }
    return changed ? boundsView(pad) : first;
  }
  // 움직임을 줄이도록 설정한 기기에서는 날아가지 않고 바로 옮긴다
  const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const NEAR_ZOOM = 15.5, NEAR_ZOOM_SMALL = 15;       // 한 자리로 다가갔을 때의 축척(작은 지도에서는 조금 덜 다가간다)
  /** 구 전체 보기. animate: 지금 화면에서 부드럽게 돌아간다 */
  function fit({ animate = false } = {}) {
    const view = homeView();
    if (animate && !calm()) map.flyTo(view.center, view.zoom, { duration: 0.8 });
    else map.setView(view.center, view.zoom, { animate: false });
  }
  /** 한 자리(동네)로 부드럽게 다가간다 */
  function flyTo(point) {
    if (!point) return;
    const zoom = map.getSize().x < 560 ? NEAR_ZOOM_SMALL : NEAR_ZOOM;
    if (calm()) map.setView([point.lat, point.lon], zoom, { animate: false });
    else map.flyTo([point.lat, point.lon], zoom, { duration: 0.9 });
  }
  fit();
  const roam = bounds.pad(0.6);          // 평소에 지도를 밀 수 있는 범위
  map.setMaxBounds(roam);
  map.setMinZoom(Math.max(9, map.getZoom() - 1.5));

  // 축척이 작을 때(구 전체가 보일 때)는 점을 작게 그려 지도가 덮이지 않게 한다.
  // far: 구 전체가 보이는 넓은 화면, tiny: 구 전체가 보이는 작은 지도(모바일)
  const small = () => map.getZoom() < 13.5;
  const tiny = () => map.getZoom() < 12.4;

  // --- 기존 대여소 -------------------------------------------------------------
  const stationLayer = L.layerGroup().addTo(map);
  const stationStyle = () => ({ radius: tiny() ? 2.1 : small() ? 2.8 : 4.2, color: '#ffffff', weight: tiny() ? 0.6 : small() ? 0.8 : 1.2, fillColor: COLOR.station, fillOpacity: 0.92 });
  const stationMarkers = district.stations.map(s =>
    L.circleMarker([s.lat, s.lon], { renderer: canvas, ...stationStyle() }).bindTooltip(`기존 대여소 · ${esc(s.name)}`, { direction: 'top' }).addTo(stationLayer));

  // --- 후보 거점(평소에는 감춘다) -------------------------------------------------
  const candidateLayer = L.layerGroup();
  const candidateMarkers = [];
  let candidatesVisible = false, pinMode = false;
  const candidateStyle = () => ({ radius: (tiny() ? 2.4 : small() ? 3 : 4.6) + (pinMode ? 0.8 : 0), color: COLOR.candidate, weight: tiny() ? 1.1 : 1.4, fillColor: '#ffffff', fillOpacity: 0.96 });
  function buildCandidates() {
    if (candidateMarkers.length) return;
    for (const c of district.candidates) {
      const marker = L.circleMarker([c.lat, c.lon], { renderer: canvas, ...candidateStyle(), bubblingMouseEvents: false });
      marker.bindTooltip(() => {
        const where = [CATEGORY_LABEL[c.category] ?? c.category, !c.admin_dong || c.admin_dong === '해당없음' ? '' : c.admin_dong].filter(Boolean).map(esc).join(' · ');
        return `설치 후보지 · ${esc(c.name)}${where ? `<br><small>${where}</small>` : ''}`;
      }, { direction: 'top' });
      marker.on('click', () => handlers.onCandidateClick?.(c));
      marker.addTo(candidateLayer);
      candidateMarkers.push(marker);
    }
  }
  function restyleDots() {
    const st = stationStyle();
    for (const m of stationMarkers) { m.setStyle(st); m.setRadius(st.radius); }
    const cs = candidateStyle();
    for (const m of candidateMarkers) { m.setStyle(cs); m.setRadius(cs.radius); }
  }
  const zoomTier = () => (tiny() ? 'tiny' : small() ? 'far' : 'near');
  let tier = '';
  function applyZoomTier() {
    const next = zoomTier();
    if (next === tier) return;
    tier = next;
    const el = map.getContainer();
    el.dataset.zoom = tier === 'near' ? 'near' : 'far';     // far: 구 전체가 보이는 축척
    el.dataset.tiny = String(tier === 'tiny');              // tiny: 그 가운데서도 지도가 작을 때
    restyleDots();
  }

  applyZoomTier();
  map.on('zoomend', applyZoomTier);

  // --- 강조 고리(목록에서 자리를 눌렀을 때) -----------------------------------------
  const highlightLayer = L.layerGroup().addTo(map);

  // --- 따릉이로 이동 중인 주민의 경로 강조선 · 고른 주민의 경로 -----------------------------
  const riderLayer = L.layerGroup().addTo(map);
  const routeLayer = L.layerGroup().addTo(map);

  // --- 신규 대여소(켜 둔 AI 맞춤 추천 · 내 핀) -------------------------------------------
  const newLayer = L.layerGroup().addTo(map);
  const newMarkers = new Map();      // id → {marker, key, data}
  const stationIcon = s => L.divIcon({ className: 'mark-anchor', html: stationBadge(s), iconSize: [0, 0], iconAnchor: [0, 0] });
  const lookKey = s => `${s.pin ? 'p' : 'a'}|${s.order}|${s.badge ?? ''}|${s.tone ?? ''}|${s.selected ? 1 : 0}`;
  // 내 핀은 그 자리에서 자전거를 빌리는 주민 아이콘(2800)보다 위에 둔다. 고른 주민(3400)보다는 아래.
  const stackOf = s => (s.selected ? 3300 : s.pin ? 3000 : 1900);
  function setNewStations(list = []) {
    const seen = new Set();
    for (const s of list) {
      seen.add(s.id);
      let entry = newMarkers.get(s.id);
      if (!entry) {
        const id = s.id;
        const data = () => newMarkers.get(id)?.data ?? s;
        const marker = L.marker([s.lat, s.lon], { icon: stationIcon(s), draggable: Boolean(s.pin), autoPan: true, keyboard: true, title: '', zIndexOffset: stackOf(s) });
        marker.bindTooltip(() => (data().pin ? `내 핀 #${esc(data().order)} · ${esc(data().name)}` : `AI 추천 ${esc(data().order)} · ${esc(data().name)}`), { direction: 'top', offset: [0, s.pin ? -40 : -15] });
        marker.bindPopup(() => (data().pin ? handlers.pinInfo?.(id) : handlers.siteInfo?.(id)) || esc(data().name), { className: 'pop-box', maxWidth: 270, minWidth: 190, offset: [0, s.pin ? -34 : -10], autoPan: false });
        marker.on('popupopen', () => marker.closeTooltip());
        if (s.pin) {
          marker.on('dragstart', () => { marker.closeTooltip(); marker.closePopup(); });
          marker.on('dragend', () => { const p = marker.getLatLng(); handlers.onPinMove?.(id, p.lng, p.lat); });
        }
        entry = { marker, key: lookKey(s), data: s };
        newMarkers.set(id, entry);
        marker.addTo(newLayer);
        continue;
      }
      entry.data = s;
      const at = entry.marker.getLatLng();
      if (at.lat !== s.lat || at.lng !== s.lon) entry.marker.setLatLng([s.lat, s.lon]);
      const key = lookKey(s);
      if (entry.key !== key) { entry.key = key; entry.marker.setIcon(stationIcon(s)); entry.marker.setZIndexOffset(stackOf(s)); }
    }
    for (const [id, entry] of newMarkers) if (!seen.has(id)) { entry.marker.remove(); newMarkers.delete(id); }
  }

  // --- 주민 --------------------------------------------------------------------
  const stationNames = new Map([...district.stations.map(s => [String(s.id), s.name]), ...district.candidates.map(c => [String(c.id), c.name])]);
  const residentLayer = L.layerGroup().addTo(map);
  const residentMarkers = new Map();
  let day = null, time = 480, selectedResident = null, emphasis = new Map(), riderKey = '';
  const MOVING_TEXT = { walk: '도보로 이동 중', private_bicycle: '개인 자전거로 이동 중', shared_bicycle: '따릉이로 이동 중', car: '승용차로 이동 중', public_transport: '대중교통으로 이동 중' };
  const PHASE_TEXT = { rent: '대여소에서 따릉이를 빌리는 중', push: '따릉이를 반납하는 중' };
  function stateText(r) {
    const s = day ? residentAt(day, r, time) : null;
    if (!s) return '';
    if (s.moving) return (s.bike && PHASE_TEXT[s.phase]) || MOVING_TEXT[s.mode] || `${MODE_LABEL[s.mode] ?? ''} 이동 중`;
    return s.atHome ? '집에 있음' : `${r.place_name ?? '목적지'}에 머무는 중`;
  }
  // 주민은 DOM 표식(그림 배지)이다. 위치는 매 프레임 옮기고, 모습은 상태가 바뀔 때만 다시 그린다.
  const residentIcon = L.divIcon({ className: 'res-anchor', html: residentBadge('stationary'), iconSize: [0, 0], iconAnchor: [0, 0] });
  for (const r of district.residents) {
    const marker = L.marker(latlng(r.home), { icon: residentIcon, keyboard: false, bubblingMouseEvents: false });
    // 마우스를 올렸을 때의 한 줄: '35세 남성 · 공항동'(프로필이 없으면 '30대 남성')
    const who = [residentWho(r), r.profile?.dong].filter(Boolean).map(esc).join(' · ');
    marker.bindPopup(() => handlers.residentInfo?.(r.id) || `<b>${who}</b><br>${esc(stateText(r))}`, { className: 'pop-box', maxWidth: 275, minWidth: 176, autoPan: false, offset: [0, -12] });
    marker.bindTooltip(who, { direction: 'top', offset: [0, -12] });
    // 말풍선 여닫기는 Leaflet이 먼저 처리한다. 열렸으면 고른 주민으로, 닫혔으면 고르지 않은 상태로 맞춘다.
    marker.on('click', () => { if (marker.isPopupOpen()) handlers.onSelectResident?.(r.id); });
    marker.on('popupopen', () => marker.closeTooltip());
    marker.on('popupclose', () => { if (selectedResident === r.id) handlers.onSelectResident?.(null); });
    marker.on('tooltipopen', () => { if (marker.isPopupOpen()) marker.closeTooltip(); });
    marker.addTo(residentLayer);
    residentMarkers.set(r.id, marker);
  }

  function drawRiders(active) {
    const key = active.map(a => `${a.id}:${a.trip.trip_id}`).join('|');
    if (key === riderKey) return;
    riderKey = key;
    riderLayer.clearLayers();
    const green = MODE_COLOR.shared_bicycle;
    for (const { trip } of active) {
      for (const seg of trip.segments) {
        const pts = seg.geometry.coordinates.map(latlng);
        if (seg.mode !== 'shared_bicycle') {       // 대여소까지 걷는 구간
          L.polyline(pts, { renderer: canvas, interactive: false, color: green, weight: 3, opacity: 0.85, dashArray: '2 7' }).addTo(riderLayer);
          continue;
        }
        const dock = seg.connector_geometries?.[1]?.coordinates;
        const line = dock ? [...pts, ...dock.map(latlng)] : pts;
        L.polyline(line, { renderer: canvas, interactive: false, color: '#ffffff', weight: 9, opacity: 0.92 }).addTo(riderLayer);
        L.polyline(line, { renderer: canvas, interactive: false, color: green, weight: 5, opacity: 0.96 }).addTo(riderLayer);
        for (const p of [line[0], line[line.length - 1]]) L.circleMarker(p, { renderer: canvas, interactive: false, radius: 6, color: green, weight: 3, fillColor: '#ffffff', fillOpacity: 1 }).addTo(riderLayer);
      }
    }
  }

  // 따라가는 주민을 지도 가운데에 둔다(다가가는 움직임이 끝난 뒤부터)
  let followId = null, followFrom = 0;
  function keepFollowing() {
    if (!followId || performance.now() < followFrom) return;
    const at = residentMarkers.get(followId).getLatLng();
    if (map.latLngToContainerPoint(at).distanceTo(map.getSize().divideBy(2)) > 1.5) map.panTo(at, { animate: false });
  }
  map.on('dragstart', () => { if (followId) handlers.onFollowEnd?.(); });

  let openPopup = null;
  function drawResidents() {
    if (!day) return;
    const riding = [];
    for (const r of district.residents) {
      const marker = residentMarkers.get(r.id);
      const s = residentAt(day, r, time);
      const isSelected = r.id === selectedResident;
      const boost = (emphasis.get(r.id) ?? 0) > 0;         // 대여소가 가까워진 주민
      marker.setLatLng(latlng(s.coordinate));
      const onBikeTrip = s.moving && s.trip?.realized_main_mode === 'shared_bicycle';
      if (onBikeTrip) riding.push({ id: r.id, trip: s.trip });
      // 따릉이를 끌고 가는 구간도 자전거 그림으로 보여 준다(수단 색은 따릉이)
      const mode = s.bike && s.phase === 'push' ? 'shared_bicycle' : s.mode;
      const rider = s.moving && (s.bike || mode === 'shared_bicycle');
      const key = `${mode}|${s.moving ? s.phase ?? 'move' : s.atHome ? 'home' : 'stay'}|${isSelected ? 1 : 0}|${boost ? 1 : 0}|${rider ? 1 : 0}|${onBikeTrip ? 1 : 0}`;
      if (marker._lookKey !== key) {
        marker._lookKey = key;
        const el = marker.getElement();
        if (el) {
          const cls = [s.moving ? 'is-moving' : 'is-staying', isSelected ? 'is-selected' : '', boost ? 'is-boost' : '', rider ? 'is-rider' : onBikeTrip ? 'is-rider-walk' : '', s.bike && s.phase === 'rent' ? 'is-renting' : ''].filter(Boolean).join(' ');
          el.innerHTML = residentBadge(mode, { cls });
          el.dataset.resident = r.id;
          el.dataset.mode = mode;
          el.dataset.phase = s.moving ? s.phase ?? 'move' : 'stay';
        }
        marker.setZIndexOffset(isSelected ? 3400 : rider ? 2800 : s.moving ? 1200 : 0);
        if (marker.isPopupOpen()) marker.getPopup().update();
      }
    }
    if (openPopup) markPopupCover(false);       // 말풍선이 주민을 따라 움직인다
    drawRiders(riding);
  }

  function drawRoute() {
    routeLayer.clearLayers();
    if (!selectedResident || !day) return;
    const r = district.residentById.get(selectedResident);
    if (!r) return;
    for (const trip of day.byResident.get(r.id) ?? []) {
      if (trip.trip_id !== 'd0_out') continue;
      for (const seg of trip.segments) {
        L.polyline(seg.geometry.coordinates.map(latlng), {
          renderer: canvas, interactive: false, color: MODE_COLOR[seg.mode] ?? '#333', weight: 4, opacity: 0.85,
          dashArray: seg.mode === 'walk' && trip.segments.length > 1 ? '4 6' : null,
        }).addTo(routeLayer);
        // 따릉이 구간: 빌리는 대여소와 반납하는 대여소를 표시한다(출발지 → 대여소 → 대여소 → 도착지)
        if (seg.mode === 'shared_bicycle' && seg.pickup_station) {
          const coords = seg.geometry.coordinates, dock = seg.connector_geometries?.[1]?.coordinates;
          if (dock) L.polyline(dock.map(latlng), { renderer: canvas, interactive: false, color: MODE_COLOR.shared_bicycle, weight: 4, opacity: 0.85 }).addTo(routeLayer);
          const stops = [[coords[0], '대여', seg.pickup_station], [dock ? dock[dock.length - 1] : coords[coords.length - 1], '반납', seg.return_station]];
          for (const [point, label, stationId] of stops) {
            const name = newMarkers.get(String(stationId))?.data?.name ?? stationNames.get(String(stationId)) ?? '';
            L.circleMarker(latlng(point), { renderer: canvas, interactive: false, radius: 7, color: MODE_COLOR.shared_bicycle, weight: 3, fillColor: '#ffffff', fillOpacity: 1 })
              .bindTooltip(`${label}${name ? ` · ${esc(name)}` : ''}`, { permanent: true, direction: label === '대여' ? 'left' : 'right', offset: label === '대여' ? [-8, 0] : [8, 0], className: 'stop-tip' }).addTo(routeLayer);
          }
        }
      }
    }
    L.circleMarker(latlng(r.home), { renderer: canvas, interactive: false, radius: 6, color: '#111', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip('출발지').addTo(routeLayer);
    L.circleMarker(latlng(r.place), { renderer: canvas, interactive: false, radius: 6, color: '#111', weight: 2, fillColor: '#ffd75e', fillOpacity: 1 }).bindTooltip(esc(r.place_name ?? '목적지')).addTo(routeLayer);
  }

  // --- 지도 누르기 · 말풍선 안의 단추 ------------------------------------------------
  // 핀은 실제로 누른 자리에 놓는다(기존 대여소 점을 눌렀을 때 Leaflet이 주는 좌표는 그 점의 좌표라서 쓰지 않는다)
  map.on('click', e => {
    if (!pinMode) return;
    const at = e.originalEvent ? map.mouseEventToLatLng(e.originalEvent) : e.latlng;
    handlers.onMapClick?.(at.lng, at.lat);
  });
  // 말풍선이 지도 안에 다 보이게 지도를 민다. 왼쪽 위 안내 띠와 겹치면 띠 아래로 내리고,
  // 지도가 작아(휴대폰) 띠 아래에 다 들어가지 않으면 말풍선이 떠 있는 동안 띠를 잠깐 숨긴다(CSS가 data-popup-covers를 본다).
  function keepPopupInView(popup) {
    const el = popup.getElement();
    if (!el) return;
    const host = container.getBoundingClientRect(), r = el.getBoundingClientRect(), size = map.getSize(), edge = 8, tail = 14;
    const box = { left: r.left - host.left, right: r.right - host.left, top: r.top - host.top, bottom: r.bottom - host.top + tail };
    let dx = 0;
    if (box.left < edge) dx = box.left - edge; else if (box.right > size.x - edge) dx = box.right - (size.x - edge);
    const note = (handlers.overlays?.() ?? []).find(o => o.side === 'top')?.box ?? null;
    const under = Boolean(note) && box.left - dx < note.right + 6 && box.right - dx > note.left - 6;      // 가로로 안내 띠와 걸치는가
    const fitsBelow = under && (box.bottom - box.top) + note.bottom + 6 <= size.y - edge;
    const top = fitsBelow ? note.bottom + 6 : edge;
    // 아래쪽에 떠 있는 상자(재생 바 · 범례)에 말풍선이 가리지 않게 그 위까지만 쓴다
    const floor = Math.min(size.y - edge, ...(handlers.overlays?.() ?? []).filter(o => o.side === 'bottom' && box.left - dx < o.box.right && box.right - dx > o.box.left).map(o => o.box.top - 4));
    let dy = 0;
    if (box.top < top) dy = box.top - top; else if (box.bottom > floor) dy = Math.max(box.bottom - floor, box.top - top);
    container.dataset.popupCovers = String(under && !fitsBelow && box.top - dy < note.bottom);
    if (Math.abs(dx) >= 1 || Math.abs(dy) >= 1) map.panBy([dx, dy], { animate: true, duration: 0.22 });
  }
  // 지도가 멈춘 뒤, 내용이 바뀐 뒤, 주민이 움직이는 동안에는 실제로 겹쳤는지를 다시 잰다(예측과 달라질 수 있다).
  let alive = true, coverAt = 0;
  function markPopupCover(force = true) {
    const el = openPopup?.getElement();
    if (!el) return;
    const now = performance.now();
    if (!force && now - coverAt < 180) return;
    coverAt = now;
    const note = (handlers.overlays?.() ?? []).find(o => o.side === 'top')?.box ?? null;
    let over = false;
    if (note) {
      const host = container.getBoundingClientRect(), r = el.getBoundingClientRect();
      over = r.left - host.left < note.right && r.right - host.left > note.left && r.top - host.top < note.bottom && r.bottom - host.top > note.top;
    }
    if (container.dataset.popupCovers !== String(over)) container.dataset.popupCovers = String(over);
  }
  map.on('moveend zoomend', () => markPopupCover());
  map.on('popupopen', e => {
    openPopup = e.popup;
    // 말풍선이 떠 있는 동안에는 구 밖으로도 밀 수 있게 풀어 둔다(구 가장자리의 말풍선이 지도 틀에 잘리지 않게). 닫히면 다시 묶는다.
    map.setMaxBounds(null);
    keepPopupInView(e.popup);
    const el = e.popup.getElement();
    if (!el || el._wired) return;
    el._wired = true;       // 말풍선 틀은 Leaflet이 눌림을 지도에 넘기지 않으므로 틀에 직접 붙인다
    el.addEventListener('click', ev => {
      const b = ev.target.closest('[data-pop]');
      if (b) handlers.onPopupAction?.(b.dataset.pop, b.dataset.id);
    });
  });
  map.on('popupclose', e => {
    if (openPopup !== e.popup) return;
    openPopup = null;
    container.dataset.popupCovers = 'false';
    // 다른 말풍선으로 바로 넘어가는 경우에는 묶지 않는다(새 말풍선이 열린 뒤에 확인)
    setTimeout(() => { if (alive && !openPopup) map.setMaxBounds(roam); }, 0);
  });

  return {
    map,
    fit,
    flyTo,
    /** 구 전체 보기의 화면 {center, zoom}(지도를 움직이지 않고 계산만 한다) */
    homeView,
    invalidate() { map.invalidateSize({ animate: false }); },
    setTiles,
    get tilesOn() { return Boolean(tiles); },
    get tileErrors() { return tileErrors; },
    get newStationCount() { return newMarkers.size; },
    setDay(nextDay) { day = nextDay; riderKey = ''; drawRoute(); drawResidents(); },
    setTime(t) { time = t; drawResidents(); keepFollowing(); },
    /** 주민 따라가기: 그 주민에게 다가간 뒤, 움직이는 동안 지도 가운데에 둔다. null이면 그만둔다 */
    setFollow(id) {
      followId = id && residentMarkers.has(id) ? id : null;
      if (!followId) return;
      const at = residentMarkers.get(followId).getLatLng();
      followFrom = performance.now() + (calm() ? 0 : 1000);
      flyTo({ lat: at.lat, lon: at.lng });
    },
    setPlaying(on) { container.dataset.playing = String(Boolean(on)); },
    setSelectedResident(id) {
      const previous = selectedResident;
      selectedResident = id ?? null;
      if (previous && previous !== selectedResident) residentMarkers.get(previous)?.closePopup();
      const marker = selectedResident ? residentMarkers.get(selectedResident) : null;
      if (marker && !marker.isPopupOpen()) marker.openPopup();
      drawRoute(); drawResidents();
    },
    setEmphasis(next) { emphasis = next ?? new Map(); drawResidents(); },
    setNewStations,
    setCandidatesVisible(on) {
      if (Boolean(on) === candidatesVisible) return;
      candidatesVisible = Boolean(on);
      if (candidatesVisible) { buildCandidates(); restyleDots(); candidateLayer.addTo(map); } else candidateLayer.remove();
      container.dataset.candidates = String(candidatesVisible);
    },
    get candidatesVisible() { return candidatesVisible; },
    setPinMode(on) {
      if (Boolean(on) === pinMode) return;
      pinMode = Boolean(on);
      container.classList.toggle('is-pinning', pinMode);
      // 핀을 연달아 찍다가 두 번 누르기로 읽혀 지도가 확대되지 않게 한다
      if (pinMode) map.doubleClickZoom.disable(); else map.doubleClickZoom.enable();
      if (candidateMarkers.length) restyleDots();
      if (pinMode) map.closePopup();
    },
    // 말풍선이 열려 있으면 내용을 다시 그린다(배치 · 설치 전후가 바뀌었을 때)
    refreshPopup() { openPopup?.update(); markPopupCover(); },
    closePopup() { map.closePopup(); },
    /** 자리 강조: points = [{lon, lat, label}] */
    setHighlight(points = []) {
      highlightLayer.clearLayers();
      for (const p of points) {
        const ring = L.circleMarker([p.lat, p.lon], { renderer: canvas, interactive: false, radius: 17, color: '#16211d', weight: 3, fill: false, dashArray: '5 4' });
        if (p.label) ring.bindTooltip(esc(p.label), { permanent: true, direction: 'top', offset: [0, -16], className: 'site-tip' });
        ring.addTo(highlightLayer);
      }
    },
    focusPoints(points = []) {
      const pts = points.map(p => [p.lat, p.lon]);
      if (pts.length === 1) map.setView(pts[0], Math.max(map.getZoom(), 15), { animate: true });
      else if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.35), { maxZoom: 15.5 });
    },
    focusResident(id) {
      const r = district.residentById.get(id);
      if (r) map.fitBounds(L.latLngBounds([latlng(r.home), latlng(r.place)]).pad(0.45), { maxZoom: 16 });
    },
    destroy() { alive = false; map.remove(); },
  };
}
