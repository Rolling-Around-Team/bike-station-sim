// 도형 판정(순수 함수). 지도에 찍은 점이 구 경계 안인지, 어느 행정동·제한구역에 드는지를 본다.
// 좌표는 GeoJSON과 같은 [경도, 위도]다. 자치구 크기에서는 평면으로 보고 판정해도 차이가 없다.

// 한 고리(닫힌 선) 안에 점이 있는지: 반직선 교차 수(홀짝)
function inRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// 다각형(바깥 고리 + 구멍들)
function inPolygon(rings, lon, lat) {
  if (!rings.length || !inRing(rings[0], lon, lat)) return false;
  for (let k = 1; k < rings.length; k++) if (inRing(rings[k], lon, lat)) return false;
  return true;
}

function boxOf(ring) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

/** GeoJSON(Feature·FeatureCollection·Geometry)에서 다각형을 꺼낸다 → [{rings, box, properties}] */
export function polygonsOf(geojson) {
  const out = [];
  const add = (geometry, properties) => {
    if (!geometry) return;
    if (geometry.type === 'Polygon') out.push({ rings: geometry.coordinates, box: boxOf(geometry.coordinates[0] ?? []), properties });
    else if (geometry.type === 'MultiPolygon') for (const rings of geometry.coordinates) out.push({ rings, box: boxOf(rings[0] ?? []), properties });
    else if (geometry.type === 'GeometryCollection') for (const g of geometry.geometries ?? []) add(g, properties);
  };
  const walk = node => {
    if (!node) return;
    if (node.type === 'FeatureCollection') for (const f of node.features ?? []) walk(f);
    else if (node.type === 'Feature') add(node.geometry, node.properties ?? {});
    else add(node, {});
  };
  walk(geojson);
  return out;
}

/**
 * 점 판정기. 다각형마다 테두리 상자를 먼저 봐서 빠르게 거른다.
 * @returns {contains(lon, lat), find(lon, lat) → properties | null, polygons}
 */
export function createShapeIndex(geojson) {
  const polygons = polygonsOf(geojson);
  const find = (lon, lat) => {
    for (const p of polygons) {
      const b = p.box;
      if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) continue;
      if (inPolygon(p.rings, lon, lat)) return p.properties;
    }
    return null;
  };
  return { polygons, find, contains: (lon, lat) => find(lon, lat) !== null };
}

/** 지도 바깥 가리개용: 경계의 바깥 고리들(구멍으로 쓴다) */
export function outerRings(geojson) {
  return polygonsOf(geojson).map(p => p.rings[0]).filter(r => r && r.length >= 4);
}
