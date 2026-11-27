// 2D 연구 지도(Leaflet). 모바일과 WebGL2 미지원 기기의 기본 화면이고, 데스크톱에서는 3D와 전환해 쓴다.
// 타일 서버가 닿지 않아도 읽히도록 자체 바탕(주요 도로·수역·녹지·경계)을 타일 아래에 깔아 둔다.
import { residentAt, MODE_LABEL } from '../world/day-builder.js';

const L = globalThis.L;

export const MODE_COLOR = {
  walk: '#7a5cc7', private_bicycle: '#c98500', shared_bicycle: '#12996a', car: '#e2572b', public_transport: '#2a78d6', stationary: '#8b9096',
};
const COLOR = { boundary: '#3f4a45', dong: '#9aa59f', station: '#5d6b66', candidate: '#3d6f8f', selected: '#b0126f', road: '#ffffff', roadEdge: '#c9cfcb', water: '#bcd8e6', green: '#dcebd2' };
const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const latlng = ([lon, lat]) => [lat, lon];

// --- 주민 캐릭터(2D) -------------------------------------------------------------------------------
// 3D 자산 없이도 주민이 무엇으로 이동하는지 한눈에 보이도록, 수단마다 그림이 다른 둥근 배지로 그린다.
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

export function createMap2D(container, district, { onSelectResident, onToggleCandidate, interactiveCandidates = true } = {}) {
  const map = L.map(container, { preferCanvas: true, zoomSnap: 0.25, attributionControl: true, zoomControl: false });
  L.control.zoom({ position: 'topright' }).addTo(map);
  map.attributionControl.setPrefix(false);
  const canvas = L.canvas({ padding: 0.3 });
  map.attributionControl.addAttribution('© OpenStreetMap contributors (ODbL) · 서울특별시');

  // --- 자체 바탕(타일 아래) --------------------------------------------------
  map.createPane('base');
  map.getPane('base').style.zIndex = 150;
  const baseRenderer = L.canvas({ pane: 'base', padding: 0.3 });
  const base = L.layerGroup().addTo(map);
  if (district.basemap) {
    const opt = { pane: 'base', renderer: baseRenderer, interactive: false };
    for (const ring of district.basemap.green) L.polygon(ring.map(latlng), { ...opt, stroke: false, fillColor: COLOR.green, fillOpacity: 1 }).addTo(base);
    for (const ring of district.basemap.water) L.polygon(ring.map(latlng), { ...opt, stroke: false, fillColor: COLOR.water, fillOpacity: 1 }).addTo(base);
    for (const road of district.basemap.roads) {
      L.polyline(road.c.map(latlng), { ...opt, color: COLOR.roadEdge, weight: road.k === 'a' ? 4 : 2.4 }).addTo(base);
    }
    for (const road of district.basemap.roads) {
      L.polyline(road.c.map(latlng), { ...opt, color: COLOR.road, weight: road.k === 'a' ? 2.6 : 1.4 }).addTo(base);
    }
  }

  // --- 온라인 타일(있으면 더 자세히, 없어도 동작) --------------------------------
  let tiles = null, tileErrors = 0;
  function setTiles(on) {
    if (on && !tiles) {
      tiles = L.tileLayer(TILE_URL, { maxZoom: 19, opacity: 0.62 });
      tiles.on('tileerror', () => { tileErrors += 1; });
      tiles.addTo(map);
    } else if (!on && tiles) {
      tiles.remove();
      tiles = null;
    }
  }

  // --- 경계·행정동 ------------------------------------------------------------
  const boundaryLayer = L.geoJSON(district.boundary, { renderer: canvas, interactive: false, style: { color: COLOR.boundary, weight: 2.2, fill: false } }).addTo(map);
  if (district.dongs) {
    L.geoJSON(district.dongs, { renderer: canvas, interactive: false, style: { color: COLOR.dong, weight: 0.8, dashArray: '3 3', fill: false } }).addTo(map);
  }
  const bounds = boundaryLayer.getBounds();
  const fit = () => map.fitBounds(bounds, { padding: [12, 12] });
  fit();
  map.setMaxBounds(bounds.pad(0.6));
  map.setMinZoom(Math.max(9, map.getZoom() - 1));

  // --- 기존 대여소 -------------------------------------------------------------
  const stationLayer = L.layerGroup().addTo(map);
  for (const s of district.stations) {
    L.circleMarker([s.lat, s.lon], { renderer: canvas, radius: 2.8, color: '#ffffff', weight: 0.8, fillColor: COLOR.station, fillOpacity: 0.9 })
      .bindTooltip(`기존 대여소 · ${esc(s.name)}`, { direction: 'top' }).addTo(stationLayer);
  }

  // --- 후보지 ------------------------------------------------------------------
  const candidateLayer = L.layerGroup().addTo(map);
  const candidateMarkers = new Map();
  let selection = new Set();
  // 축척이 작을 때(구 전체가 보일 때)는 후보지 점을 작게 그려 지도가 덮이지 않게 한다
  const small = () => map.getZoom() < 13.5;
  const candidateStyle = selected => selected
    ? { radius: small() ? 6 : 7.5, color: '#ffffff', weight: 2, fillColor: COLOR.selected, fillOpacity: 1 }
    : { radius: small() ? 2.2 : 4, color: COLOR.candidate, weight: small() ? 0.9 : 1.2, fillColor: '#ffffff', fillOpacity: 0.85 };
  for (const c of district.candidates) {
    const marker = L.circleMarker([c.lat, c.lon], { renderer: canvas, ...candidateStyle(false), bubblingMouseEvents: false });
    marker.bindTooltip(() => `${selection.has(c.id) ? '신규 대여소' : '후보지'} · ${esc(c.name)}<br><small>${[c.category, c.admin_dong === '해당없음' ? '' : c.admin_dong].filter(Boolean).map(esc).join(' · ')} · 기존 대여소와 ${Math.round(c.nearest_existing_m)}m</small>`, { direction: 'top' });
    if (interactiveCandidates) marker.on('click', () => onToggleCandidate?.(c.id));
    marker.addTo(candidateLayer);
    candidateMarkers.set(c.id, marker);
  }

  let wasSmall = small();
  map.on('zoomend', () => {
    if (small() === wasSmall) return;
    wasSmall = small();
    for (const [id, marker] of candidateMarkers) { const st = candidateStyle(selection.has(id)); marker.setStyle(st); marker.setRadius(st.radius); }
  });

  // --- 강조 고리(대화에서 후보지 이름을 눌렀을 때) -------------------------------------
  const highlightLayer = L.layerGroup().addTo(map);

  // --- 주민 --------------------------------------------------------------------
  const stationNames = new Map([...district.stations.map(s => [String(s.id), s.name]), ...district.candidates.map(c => [String(c.id), c.name])]);
  const routeLayer = L.layerGroup().addTo(map);
  const residentLayer = L.layerGroup().addTo(map);
  const residentMarkers = new Map();
  let day = null, time = 480, selectedResident = null, emphasis = new Map();
  // 주민은 DOM 표식(그림 배지)이다. 위치는 매 프레임 옮기고, 모습은 상태가 바뀔 때만 다시 그린다.
  const residentIcon = L.divIcon({ className: 'res-anchor', html: residentBadge('stationary'), iconSize: [0, 0], iconAnchor: [0, 0] });
  for (const r of district.residents) {
    const marker = L.marker(latlng(r.home), { icon: residentIcon, keyboard: false, bubblingMouseEvents: false });
    marker.on('click', () => onSelectResident?.(r.id));
    marker.bindTooltip(() => residentTooltip(r), { direction: 'top', offset: [0, -10] });
    marker.addTo(residentLayer);
    residentMarkers.set(r.id, marker);
  }
  map.getContainer().dataset.zoom = small() ? 'far' : 'near';
  map.on('zoomend', () => { map.getContainer().dataset.zoom = small() ? 'far' : 'near'; });

  const PHASE_TEXT = { rent: '대여소에서 따릉이를 빌리는 중', push: '따릉이를 끌고 반납하러 가는 중' };
  function residentTooltip(r) {
    const s = day ? residentAt(day, r, time) : null;
    const where = !s ? '' : s.moving ? (PHASE_TEXT[s.bike ? s.phase : ''] ?? `${MODE_LABEL[s.mode] ?? '이동'} 이동 중`) : s.atHome ? '집' : esc(r.place_name);
    return `<b>${esc(r.id)}</b> · ${esc(r.age_band)} ${esc(r.sex)}<br><small>평소 수단 ${esc(r.baseline_mode)} · ${where}</small>`;
  }

  function drawResidents() {
    if (!day) return;
    for (const r of district.residents) {
      const marker = residentMarkers.get(r.id);
      const s = residentAt(day, r, time);
      const isSelected = r.id === selectedResident;
      const boost = (emphasis.get(r.id) ?? 0) > 0;         // 대여소가 가까워진 주민
      marker.setLatLng(latlng(s.coordinate));
      // 따릉이를 끌고 가는 구간도 자전거 그림으로 보여 준다(수단 색은 따릉이)
      const mode = s.bike && s.phase === 'push' ? 'shared_bicycle' : s.mode;
      const key = `${mode}|${s.moving ? s.phase ?? 'move' : 'stay'}|${isSelected ? 1 : 0}|${boost ? 1 : 0}`;
      if (marker._lookKey !== key) {
        marker._lookKey = key;
        const el = marker.getElement();
        if (el) {
          const cls = [s.moving ? 'is-moving' : 'is-staying', isSelected ? 'is-selected' : '', boost ? 'is-boost' : '', s.bike && s.phase === 'rent' ? 'is-renting' : ''].filter(Boolean).join(' ');
          el.innerHTML = residentBadge(mode, { cls });
          el.dataset.resident = r.id;
          el.dataset.mode = mode;
          el.dataset.phase = s.moving ? s.phase ?? 'move' : 'stay';
        }
        marker.setZIndexOffset(isSelected ? 3000 : s.moving ? 1500 : 0);
      }
    }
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
        if (seg.mode === 'shared_bicycle') {
          const coords = seg.geometry.coordinates, dock = seg.connector_geometries?.[1]?.coordinates;
          const stops = [[coords[0], '대여', seg.pickup_station], [dock ? dock[dock.length - 1] : coords[coords.length - 1], '반납', seg.return_station]];
          for (const [point, label, stationId] of stops) {
            if (dock) L.polyline(dock.map(latlng), { renderer: canvas, interactive: false, color: MODE_COLOR.shared_bicycle, weight: 4, opacity: 0.85 }).addTo(routeLayer);
            const name = stationNames.get(String(stationId)) ?? '';
            L.circleMarker(latlng(point), { renderer: canvas, interactive: false, radius: 7, color: MODE_COLOR.shared_bicycle, weight: 3, fillColor: '#ffffff', fillOpacity: 1 })
              .bindTooltip(`${label}${name ? ` · ${esc(name)}` : ''}`, { permanent: true, direction: label === '대여' ? 'left' : 'right', offset: label === '대여' ? [-8, 0] : [8, 0], className: 'stop-tip' }).addTo(routeLayer);
          }
        }
      }
    }
    L.circleMarker(latlng(r.home), { renderer: canvas, interactive: false, radius: 6, color: '#111', weight: 2, fillColor: '#fff', fillOpacity: 1 }).bindTooltip('집(가상 배정 지점)').addTo(routeLayer);
    L.circleMarker(latlng(r.place), { renderer: canvas, interactive: false, radius: 6, color: '#111', weight: 2, fillColor: '#ffd75e', fillOpacity: 1 }).addTo(routeLayer);
  }

  return {
    map,
    fit,
    invalidate() { map.invalidateSize({ animate: false }); },
    setTiles,
    get tileErrors() { return tileErrors; },
    setSelection(ids) {
      const next = new Set(ids);
      for (const [id, marker] of candidateMarkers) {
        const was = selection.has(id), now = next.has(id);
        if (was !== now) { marker.setStyle(candidateStyle(now)); marker.setRadius(candidateStyle(now).radius); if (now) marker.bringToFront(); }
      }
      selection = next;
    },
    setDay(nextDay) { day = nextDay; drawRoute(); drawResidents(); },
    setTime(t) { time = t; drawResidents(); },
    setSelectedResident(id) { selectedResident = id; drawRoute(); drawResidents(); },
    setEmphasis(map2) { emphasis = map2 ?? new Map(); drawResidents(); },
    focusResident(id) {
      const r = district.residentById.get(id);
      if (r) map.fitBounds(L.latLngBounds([latlng(r.home), latlng(r.place)]).pad(0.45), { maxZoom: 16 });
    },
    setHighlight(ids = []) {
      highlightLayer.clearLayers();
      for (const id of ids) {
        const c = district.candidateById.get(id);
        if (!c) continue;
        L.circleMarker([c.lat, c.lon], { renderer: canvas, interactive: false, radius: 14, color: '#16211d', weight: 3, fill: false, dashArray: '5 4' })
          .bindTooltip(esc(c.name), { permanent: true, direction: 'top', offset: [0, -12], className: 'site-tip' }).addTo(highlightLayer);
      }
    },
    focusCandidates(ids) {
      const pts = [...ids].map(id => district.candidateById.get(id)).filter(Boolean).map(c => [c.lat, c.lon]);
      if (pts.length) map.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 15 });
    },
    destroy() { map.remove(); },
  };
}
